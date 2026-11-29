use std::{borrow::Cow, collections::BTreeSet, io, time::Duration};

use chrono::Utc;
use imap_next::{
	imap_types::{
		auth::{AuthMechanism, AuthenticateData},
		command::{Command, CommandBody},
		core::Tag,
		extensions::binary::LiteralOrLiteral8,
		fetch::MessageDataItemName,
		flag::{Flag, StoreResponse, StoreType},
		mailbox::{ListMailbox, Mailbox as MailboxName},
		response::{CommandContinuationRequest, Greeting, Status},
		sequence::{Sequence, SequenceSet},
		status::StatusDataItemName,
	},
	server::{Error as ProtocolError, Event, Options, Server},
	Interrupt, Io, State as ProtocolState,
};
use tokio::{
	io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
	net::TcpStream,
	sync::watch,
	time::timeout,
};
use tokio_rustls::{server::TlsStream, TlsAcceptor};

use crate::{
	fetch::{self, Frame, Response},
	folder_names,
	mailbox::{Action, Flags, Folder, Mailbox, Message, DELETED, FLAGS, MAX_MESSAGE_SIZE, SEEN},
	search, Config, ConnectionEvent, Revision, Security, SessionGuard,
};

const READ_ONLY: &str = "NO [READ-ONLY] Mailbox is read-only";
const REFUSED_MOVE: &str = "NO [CANNOT] Fixture refused the move";
const REFUSED_READ: &str = "NO [CANNOT] Fixture refused the read flag";

trait Socket: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Socket for T {}

enum Transport {
	Plain(TcpStream),
	Tls(Box<TlsStream<TcpStream>>),
}

impl Transport {
	fn stream(&mut self) -> &mut dyn Socket {
		match self {
			Self::Plain(socket) => socket,
			Self::Tls(socket) => socket,
		}
	}

	fn encrypted(&self) -> bool {
		matches!(self, Self::Tls(_))
	}

	async fn encrypt(self, acceptor: &TlsAcceptor, guard: &SessionGuard) -> io::Result<Self> {
		let Self::Plain(socket) = self else {
			return Err(io::Error::other("Already using TLS"));
		};
		let stream = timeout(Duration::from_secs(15), acceptor.accept(socket))
			.await
			.map_err(io::Error::from)
			.and_then(|result| result)
			.inspect(|_| guard.update(|connection| connection.events.push(ConnectionEvent::TlsEstablished)))
			.inspect_err(|_| guard.update(|connection| connection.events.push(ConnectionEvent::TlsFailed)))?;
		Ok(Self::Tls(Box::new(stream)))
	}
}

struct Protocol {
	server: Server,
	input: Box<[u8; 16 * 1024]>,
	awaiting_upgrade: bool,
}

impl Protocol {
	fn new(awaiting_upgrade: bool) -> Self {
		let mut options = Options::default();
		options.max_literal_size = MAX_MESSAGE_SIZE as u32;
		options.max_command_size = options.max_literal_size + 64 * 1024;
		Self {
			server: Server::new(options, Greeting::ok(None, "AIMAP IMAP fixture ready").unwrap()),
			input: Box::new([0; 16 * 1024]),
			awaiting_upgrade,
		}
	}

	fn reset_after_tls(&mut self) {
		// Start a fresh parser and consume its greeting locally.
		*self = Self::new(false);
		assert!(matches!(self.server.next(), Err(Interrupt::Io(Io::Output(_)))));
		assert!(matches!(self.server.next(), Ok(Event::GreetingSent { .. })));
	}

	async fn next(
		&mut self,
		socket: &mut Transport,
		mut notify: Option<&mut watch::Receiver<()>>,
	) -> io::Result<Option<Event>> {
		let io = socket.stream();
		// Leave bytes after STARTTLS on the socket so pipelined plaintext fails the handshake.
		let input = if self.awaiting_upgrade {
			&mut self.input[..1]
		} else {
			&mut self.input[..]
		};
		loop {
			match self.server.next() {
				Ok(event) => return Ok(Some(event)),
				Err(Interrupt::Io(Io::Output(bytes))) => {
					io.write_all(&bytes).await?;
					io.flush().await?;
				}
				Err(Interrupt::Io(Io::NeedMoreInput)) => {
					let received = if let Some(notify) = notify.as_deref_mut() {
						// Only reads are cancellable so an IDLE notification cannot interrupt a reply.
						tokio::select! {
							result = io.read(input) => result?,
							_ = notify.changed() => return Ok(None),
						}
					} else {
						io.read(input).await?
					};
					if received == 0 {
						return Err(io::ErrorKind::UnexpectedEof.into());
					}
					self.server.enqueue_input(&input[..received]);
				}
				Err(Interrupt::Error(error)) => {
					let bad_line = match error {
						ProtocolError::MalformedMessage { discarded_bytes }
						| ProtocolError::ExpectedCrlfGotLf { discarded_bytes } => discarded_bytes,
						ProtocolError::LiteralTooLong { .. } => continue,
						ProtocolError::CommandTooLong { .. } => return Err(io::Error::other(error)),
					};
					let tag = bad_line.declassify().split(|byte| byte.is_ascii_whitespace()).next();
					if let Some(tag) = tag
						.and_then(|tag| std::str::from_utf8(tag).ok())
						.and_then(|tag| Tag::try_from(tag).ok())
					{
						let tag = tag.as_ref();
						io.write_all(format!("{tag} BAD Invalid or unsupported command\r\n").as_bytes())
							.await?;
					} else {
						io.write_all(b"* BAD Invalid command\r\n").await?;
					}
					io.flush().await?;
				}
			}
		}
	}
}

async fn send(socket: &mut Transport, response: Response) -> io::Result<()> {
	let io = socket.stream();
	for frame in response.0 {
		match frame {
			Frame::Text(text) => io.write_all(text.as_bytes()).await?,
			Frame::Raw(raw, range) => io.write_all(&raw[range]).await?,
		}
	}
	io.flush().await
}

fn capabilities(config: &Config, encrypted: bool) -> String {
	let mut caps = match config.revision {
		Revision::Rev1 => "IMAP4rev1 UIDPLUS MOVE NAMESPACE UNSELECT LITERAL+ ID",
		Revision::Rev2 => "IMAP4rev2 LITERAL+ ID",
	}
	.to_owned();
	if config.push && config.revision == Revision::Rev1 {
		caps.push_str(" IDLE");
	}
	if config.security == Security::StartTls && !encrypted {
		caps.push_str(" STARTTLS LOGINDISABLED");
	} else {
		caps.push_str(" AUTH=PLAIN SASL-IR");
		if config.sasl_plain_only {
			caps.push_str(" LOGINDISABLED");
		}
	}
	caps
}

#[derive(Default)]
struct Session {
	revision: Revision,
	authenticated: bool,
	selection: Option<Selection>,
	idle: Option<Tag<'static>>,
	auth_tag: Option<Tag<'static>>,
}

struct Selection {
	folder: String,
	read_only: bool,
	known: Vec<(u32, Flags)>,
}

impl Selection {
	fn new(folder: String, read_only: bool, state: &Folder) -> Self {
		Self {
			folder,
			read_only,
			known: current_messages(state),
		}
	}

	fn updates(&mut self, mailbox: &Mailbox, response: &mut Response) {
		let folder = &mailbox.folders[&self.folder];
		let current = current_messages(folder);
		let previous_len = self.known.len();
		let mut removed = 0;
		for (index, (uid, _)) in self.known.iter().enumerate() {
			if current.binary_search_by_key(uid, |(uid, _)| *uid).is_err() {
				response.text(format!("* {} EXPUNGE\r\n", index + 1 - removed));
				removed += 1;
			}
		}
		if current.len() != previous_len - removed {
			response.text(format!("* {} EXISTS\r\n", current.len()));
		}
		for (index, (uid, flags)) in current.iter().enumerate() {
			if let Ok(previous) = self.known.binary_search_by_key(uid, |(uid, _)| *uid) {
				if &self.known[previous].1 != flags {
					fetch::flag_data(response, index + 1, *uid, flags);
				}
			}
		}
		self.known = current;
	}
}

fn current_messages(folder: &Folder) -> Vec<(u32, Flags)> {
	folder.messages.iter().map(|msg| (msg.uid, msg.flags.clone())).collect()
}

pub async fn serve(
	socket: TcpStream,
	guard: &SessionGuard,
	config: &Config,
	tls: Option<TlsAcceptor>,
	changes: watch::Sender<()>,
) -> io::Result<()> {
	let mut socket = Transport::Plain(socket);
	if config.security == Security::ImplicitTls {
		socket = socket.encrypt(tls.as_ref().unwrap(), guard).await?;
	}
	if config.refuse_greeting {
		let stream = socket.stream();
		stream.write_all(b"* BYE Fixture refused the connection\r\n").await?;
		stream.flush().await?;
		guard.update(|connection| connection.events.push(ConnectionEvent::GreetingRefused));
		return stream.shutdown().await;
	}
	let mut protocol = Protocol::new(config.security == Security::StartTls);
	let mut session = Session {
		revision: config.revision,
		..Session::default()
	};
	let mut notify = changes.subscribe();
	loop {
		let encrypted = socket.encrypted();
		let mut response = Response::default();
		let Some(event) = protocol
			.next(&mut socket, session.idle.is_some().then_some(&mut notify))
			.await?
		else {
			if let Some(selection) = &mut session.selection {
				selection.updates(&guard.state.lock().unwrap().mailbox, &mut response);
			}
			send(&mut socket, response).await?;
			continue;
		};
		match event {
			Event::GreetingSent { .. } | Event::ResponseSent { .. } => {}
			Event::CommandAuthenticateReceived {
				command_authenticate: command,
			} => {
				let status = if session.authenticated {
					session.log_login(guard, encrypted, false);
					Some(Status::bad(Some(command.tag.clone()), None, "Already authenticated").unwrap())
				} else if !authentication_allowed(config, encrypted) || command.mechanism != AuthMechanism::Plain {
					Some(authenticate(
						&mut session,
						guard,
						config,
						encrypted,
						command.tag.clone(),
						None,
					))
				} else {
					command.initial_response.map(|data| {
						authenticate(
							&mut session,
							guard,
							config,
							encrypted,
							command.tag.clone(),
							Some(data.declassify().as_ref()),
						)
					})
				};
				if let Some(status) = status {
					protocol.server.authenticate_finish(status).unwrap();
				} else {
					session.auth_tag = Some(command.tag);
					protocol
						.server
						.authenticate_continue(CommandContinuationRequest::Base64(Vec::new().into()))
						.unwrap();
				}
			}
			Event::AuthenticateDataReceived { authenticate_data } => {
				let tag = session.auth_tag.take().expect("AUTHENTICATE was started");
				let status = match authenticate_data {
					AuthenticateData::Continue(data) => authenticate(
						&mut session,
						guard,
						config,
						encrypted,
						tag,
						Some(data.declassify().as_ref()),
					),
					AuthenticateData::Cancel => {
						session.log_login(guard, encrypted, false);
						Status::bad(Some(tag), None, "Authentication cancelled").unwrap()
					}
				};
				protocol.server.authenticate_finish(status).unwrap();
			}
			Event::IdleCommandReceived { tag } => {
				if config.refuse_idle && config.push && session.authenticated {
					response.text(format!("{} BAD IDLE is unavailable\r\n", tag.as_ref()));
					send(&mut socket, response).await?;
					guard.update(|connection| connection.events.push(ConnectionEvent::IdleRefused));
					return socket.stream().shutdown().await;
				}
				if config.push && session.authenticated {
					let watches_inbox = session
						.selection
						.as_ref()
						.is_some_and(|selection| selection.folder == "INBOX");
					guard.update(|connection| connection.watching_inbox = watches_inbox);
					session.idle = Some(tag);
					protocol
						.server
						.idle_accept(CommandContinuationRequest::basic(None, "Idling").unwrap())
						.unwrap();
				} else {
					protocol
						.server
						.idle_reject(Status::bad(Some(tag), None, "IDLE is unavailable").unwrap())
						.unwrap();
				}
			}
			Event::IdleDoneReceived => {
				guard.update(|connection| connection.watching_inbox = false);
				let idle_tag = session.idle.take().expect("IDLE was started");
				let tag = idle_tag.as_ref();
				if let Some(selection) = &mut session.selection {
					selection.updates(&guard.state.lock().unwrap().mailbox, &mut response);
				}
				response.text(format!("{tag} OK IDLE completed\r\n"));
			}
			Event::CommandReceived {
				command: Command { tag, body },
			} => {
				let tag = tag.as_ref();
				match body {
					CommandBody::Capability => {
						response.text(format!(
							"* CAPABILITY {}\r\n{tag} OK CAPABILITY completed\r\n",
							capabilities(config, encrypted)
						));
					}
					CommandBody::Id { .. } => {
						response.text(format!(
							"* ID (\"name\" \"AIMAP IMAP fixture\")\r\n{tag} OK ID completed\r\n"
						));
					}
					CommandBody::Logout => {
						response.text(format!("* BYE Logging out\r\n{tag} OK LOGOUT completed\r\n"));
						send(&mut socket, response).await?;
						socket.stream().shutdown().await?;
						break;
					}
					CommandBody::StartTLS => {
						guard.update(|connection| connection.events.push(ConnectionEvent::StartTls));
						if config.security == Security::StartTls && !encrypted && !session.authenticated {
							response.text(format!("{tag} OK Start TLS\r\n"));
							send(&mut socket, response).await?;
							socket = socket.encrypt(tls.as_ref().unwrap(), guard).await?;
							protocol.reset_after_tls();
							continue;
						}
						response.text(format!("{tag} BAD STARTTLS is unavailable\r\n"));
					}
					CommandBody::Login { username, password } => {
						if session.authenticated {
							session.log_login(guard, encrypted, false);
							response.text(format!("{tag} BAD Already authenticated\r\n"));
						} else {
							let transport_allows_authentication = authentication_allowed(config, encrypted);
							let valid = transport_allows_authentication
								&& !config.sasl_plain_only
								&& username.as_ref() == config.username.as_bytes()
								&& password.declassify().as_ref() == config.password.as_bytes();
							session.log_login(guard, encrypted, valid);
							if valid {
								response.text(format!(
									"{tag} OK [CAPABILITY {}] LOGIN completed\r\n",
									capabilities(config, encrypted)
								));
							} else if !transport_allows_authentication {
								response.text(format!("{tag} NO [PRIVACYREQUIRED] STARTTLS is required\r\n"));
							} else if config.sasl_plain_only {
								response.text(format!("{tag} NO LOGIN is disabled, use AUTHENTICATE PLAIN\r\n"));
							} else {
								response.text(format!("{tag} NO [AUTHENTICATIONFAILED] Login failed\r\n"));
							}
						}
					}
					CommandBody::Noop if !session.authenticated => {
						response.text(format!("{tag} OK NOOP completed\r\n"))
					}
					_ if !session.authenticated => response.text(format!("{tag} BAD Authenticate first\r\n")),
					body => {
						let reply = session.command(&mut guard.state.lock().unwrap().mailbox, body, tag, &mut response);
						if reply.changed {
							changes.send_replace(());
						}
						response.text(format!("{tag} {}\r\n", reply.status));
					}
				}
			}
		}
		send(&mut socket, response).await?;
	}
	Ok(())
}

fn authentication_allowed(config: &Config, encrypted: bool) -> bool {
	config.security != Security::StartTls || encrypted
}

fn authenticate(
	session: &mut Session,
	guard: &SessionGuard,
	config: &Config,
	encrypted: bool,
	tag: Tag<'static>,
	data: Option<&[u8]>,
) -> Status<'static> {
	let valid = authentication_allowed(config, encrypted)
		&& data.is_some_and(|data| {
			let mut fields = data.split(|byte| *byte == 0);
			let username = config.username.as_bytes();
			matches!(fields.next(), Some(authzid) if authzid.is_empty() || authzid == username)
				&& fields.next() == Some(username)
				&& fields.next() == Some(config.password.as_bytes())
				&& fields.next().is_none()
		});
	session.log_login(guard, encrypted, valid);
	if valid {
		Status::ok(Some(tag), None, "AUTHENTICATE completed").unwrap()
	} else {
		Status::no(Some(tag), None, "Authentication rejected").unwrap()
	}
}

struct Completion {
	status: String,
	changed: bool,
}

impl Completion {
	fn new(status: impl Into<String>, changed: bool) -> Self {
		Self {
			status: status.into(),
			changed,
		}
	}

	fn status(status: impl Into<String>) -> Self {
		Self::new(status, false)
	}
}

impl Session {
	fn log_login(&mut self, guard: &SessionGuard, tls: bool, succeeded: bool) {
		self.authenticated |= succeeded;
		guard.update(|connection| {
			connection.authenticated |= succeeded;
			connection.events.push(ConnectionEvent::Login { tls, succeeded });
		});
	}

	fn deselect(&mut self, response: &mut Response) {
		if self.selection.take().is_some() && self.revision == Revision::Rev2 {
			response.text("* OK [CLOSED] Previous mailbox closed\r\n");
		}
	}

	fn command(
		&mut self,
		mailbox: &mut Mailbox,
		body: CommandBody<'static>,
		tag: &str,
		response: &mut Response,
	) -> Completion {
		use CommandBody::*;
		let revision = self.revision;
		// Sequence-number FETCH, STORE and SEARCH cannot carry expunges because
		// the sequence numbers they use must stay stable until they complete.
		if !matches!(
			body,
			Select { .. }
				| Examine { .. }
				| Unselect | Close
				| Fetch { uid: false, .. }
				| Store { uid: false, .. }
				| Search { uid: false, .. }
		) {
			if let Some(selection) = &mut self.selection {
				selection.updates(mailbox, response);
			}
		}
		match body {
			Noop => return Completion::status("OK NOOP completed"),
			Namespace => {
				response.text("* NAMESPACE ((\"\" \"/\")) NIL NIL\r\n");
				return Completion::status("OK NAMESPACE completed");
			}
			Enable { .. } if revision == Revision::Rev2 && self.selection.is_none() => {
				response.text("* ENABLED\r\n");
				return Completion::status("OK ENABLE completed");
			}
			List {
				ref reference,
				ref mailbox_wildcard,
			}
			| Lsub {
				ref reference,
				ref mailbox_wildcard,
			} => {
				list(
					mailbox,
					reference,
					mailbox_wildcard,
					matches!(body, Lsub { .. }),
					revision,
					response,
				);
				return Completion::status("OK Folder list completed");
			}
			Select { mailbox: ref name } | Examine { mailbox: ref name } => {
				self.deselect(response);
				let Some(name) = folder_name(name, revision) else {
					return Completion::status("NO Invalid mailbox name");
				};
				let Some(folder) = mailbox.folders.get(&name).filter(|folder| folder.selectable) else {
					return Completion::status("NO Mailbox does not exist");
				};
				let uid_validity = mailbox.uid_validity(&name);
				let read_only = matches!(body, Examine { .. });
				response.text(format!("* FLAGS {FLAGS}\r\n* {} EXISTS\r\n", folder.messages.len()));
				if revision == Revision::Rev2 {
					response.text(format!("* LIST () \"/\" {}\r\n", fetch::quoted(&name)));
				} else {
					response.text("* 0 RECENT\r\n");
					if let Some(index) = folder.messages.iter().position(|message| !message.flags.contains(SEEN)) {
						response.text(format!("* OK [UNSEEN {}] First unseen message\r\n", index + 1));
					}
				}
				self.selection = Some(Selection::new(name, read_only, folder));
				response.text(format!(
					"* OK [UIDVALIDITY {uid_validity}] UIDs valid\r\n* OK [UIDNEXT {}] Next UID\r\n",
					folder.next_uid
				));
				if read_only {
					response.text("* OK [PERMANENTFLAGS ()] No permanent flags\r\n");
					return Completion::status("OK [READ-ONLY] EXAMINE completed");
				}
				response.text(
					"* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] Permanent flags\r\n",
				);
				return Completion::status("OK [READ-WRITE] SELECT completed");
			}
			Status {
				mailbox: name,
				item_names,
			} => {
				let Some(name) = folder_name(&name, revision) else {
					return Completion::status("NO Invalid mailbox name");
				};
				return folder_status(mailbox, &name, &item_names, revision, response);
			}
			Create { mailbox: name } => {
				let Some(name) = folder_name(&name, revision) else {
					return Completion::status("NO Invalid mailbox name");
				};
				let name = name.trim_end_matches('/');
				if name.is_empty() || mailbox.folders.get(name).is_some_and(|folder| folder.selectable) {
					return Completion::status("NO Mailbox already exists or has no name");
				}
				mailbox.add_folder(name);
				return Completion::new("OK CREATE completed", true);
			}
			Subscribe { mailbox: ref name } | Unsubscribe { mailbox: ref name } => {
				let Some(name) = folder_name(name, revision) else {
					return Completion::status("NO Invalid mailbox name");
				};
				if matches!(body, Subscribe { .. }) {
					mailbox.subscribed.insert(name);
				} else {
					mailbox.subscribed.remove(&name);
				}
				return Completion::status("OK Subscription updated");
			}
			Append {
				mailbox: name,
				flags,
				date,
				message,
			} => {
				let Some(folder) = folder_name(&name, revision) else {
					return Completion::status("NO Invalid mailbox name");
				};
				let raw = match message {
					LiteralOrLiteral8::Literal(text) => text.into_inner().into_owned(),
					LiteralOrLiteral8::Literal8(bytes) => bytes.data.into_owned(),
				};
				let message = Message::new(
					raw,
					flag_set(flags),
					date.map(|date| *date.as_ref())
						.unwrap_or_else(|| Utc::now().fixed_offset()),
				);
				if mailbox.refuses(&message, Action::Move) {
					return Completion::status(REFUSED_MOVE);
				}
				if message.flags.contains(SEEN) && mailbox.refuses(&message, Action::Read) {
					return Completion::status(REFUSED_READ);
				}
				let Some(target) = mailbox.folders.get_mut(&folder).filter(|folder| folder.selectable) else {
					return Completion::status("NO [TRYCREATE] Mailbox does not exist");
				};
				let uid = target.append(message);
				if let Some(selection) = &mut self.selection {
					selection.updates(mailbox, response);
				}
				let uid_validity = mailbox.uid_validity(&folder);
				return Completion::new(format!("OK [APPENDUID {uid_validity} {uid}] APPEND completed"), true);
			}
			_ => {}
		}
		let Some(selection) = &mut self.selection else {
			return Completion::status("BAD Select a mailbox first");
		};
		let folder = &mailbox.folders[&selection.folder];
		match body {
			Unselect => {
				self.deselect(response);
				Completion::status("OK UNSELECT completed")
			}
			Close => {
				let changed = if !selection.read_only {
					expunge(mailbox, selection, None)
				} else {
					false
				};
				self.deselect(response);
				Completion::new("OK CLOSE completed", changed)
			}
			Check => Completion::status("OK CHECK completed"),
			Expunge | ExpungeUid { .. } => {
				if selection.read_only {
					return Completion::status(READ_ONLY);
				}
				let set = match &body {
					ExpungeUid { sequence_set } => Some(sequence_set),
					_ => None,
				};
				let changed = expunge(mailbox, selection, set);
				selection.updates(mailbox, response);
				Completion::new("OK EXPUNGE completed", changed)
			}
			Search { charset, criteria, uid } => {
				if charset.as_ref().is_some_and(|charset| {
					!["US-ASCII", "UTF-8"]
						.iter()
						.any(|name| name.eq_ignore_ascii_case(charset.as_ref()))
				}) {
					return Completion::status("NO [BADCHARSET (US-ASCII UTF-8)] Unsupported charset");
				}
				let set = SequenceSet::try_from("1:*").expect("valid full sequence set");
				let matches: Vec<_> = search::select(folder, &selection.known, &set, uid)
					.into_iter()
					.filter(|(index, message)| search::matches(message, *index as u32, folder, criteria.as_ref()))
					.map(|(index, message)| {
						if uid {
							message.uid.to_string()
						} else {
							index.to_string()
						}
					})
					.collect();
				if revision == Revision::Rev2 {
					let uid = if uid { " UID" } else { "" };
					response.text(format!(
						"* ESEARCH (TAG {}){uid} COUNT {}",
						fetch::quoted(tag),
						matches.len()
					));
					if !matches.is_empty() {
						response.text(format!(" ALL {}", matches.join(",")));
					}
				} else {
					response.text("* SEARCH");
					if !matches.is_empty() {
						response.text(format!(" {}", matches.join(" ")));
					}
				}
				response.text("\r\n");
				Completion::status("OK SEARCH completed")
			}
			Fetch {
				sequence_set,
				macro_or_item_names,
				uid,
			} => {
				let items = fetch::items(macro_or_item_names, uid);
				if items.is_empty() || !items.iter().all(fetch::supported_item) {
					return Completion::status("BAD Unsupported FETCH item");
				}
				let mut messages = search::select(folder, &selection.known, &sequence_set, uid);
				if uid
					&& matches!(sequence_set.0.as_ref(), [Sequence::Single(_)])
					&& items.len() == 2
					&& items.contains(&MessageDataItemName::Flags)
					&& messages
						.first()
						.is_some_and(|(_, message)| mailbox.refuses(message, Action::Flags))
				{
					return Completion::status("NO [CANNOT] Flag fetch refused");
				}
				if !messages
					.iter()
					.all(|(_, message)| fetch::supports_shape(message, &items))
				{
					return Completion::status("NO [CANNOT] Nested MIME sections are unavailable");
				}
				let mut changed = false;
				if !selection.read_only && fetch::sets_read(&items) {
					if messages
						.iter()
						.any(|(_, message)| !message.flags.contains(SEEN) && mailbox.refuses(message, Action::Read))
					{
						return Completion::status(REFUSED_READ);
					}
					for (index, message) in &mut messages {
						if message.flags.insert(SEEN.to_owned()) {
							set_flags(mailbox, selection, *index, message);
							if !items.contains(&MessageDataItemName::Flags) {
								fetch::flag_data(response, *index, message.uid, &message.flags);
							}
							changed = true;
						}
					}
				}
				let full_body = items.iter().any(|item| {
					matches!(
						item,
						MessageDataItemName::BodyExt {
							section: None,
							partial: None,
							peek: true
						}
					)
				});
				for (index, mut message) in messages {
					fetch::message_data(response, index, &message, &items);
					if full_body
						&& mailbox.take_deleted_after_body(&message)
						&& message.flags.insert(DELETED.to_owned())
					{
						set_flags(mailbox, selection, index, &message);
						changed = true;
					}
				}
				Completion::new("OK FETCH completed", changed)
			}
			Store {
				sequence_set,
				kind,
				response: store_response,
				flags,
				uid,
			} => {
				if selection.read_only {
					return Completion::status(READ_ONLY);
				}
				store(
					mailbox,
					selection,
					&sequence_set,
					kind,
					&flag_set(flags),
					uid,
					(store_response == StoreResponse::Answer).then_some(response),
				)
			}
			Copy {
				ref sequence_set,
				mailbox: ref target,
				uid,
			}
			| Move {
				ref sequence_set,
				mailbox: ref target,
				uid,
			} => {
				let is_move = matches!(body, Move { .. });
				if is_move && selection.read_only {
					return Completion::status(READ_ONLY);
				}
				let Some(target) = folder_name(target, revision) else {
					return Completion::status("NO Invalid mailbox name");
				};
				copy(mailbox, selection, sequence_set, uid, &target, is_move, response)
			}
			_ => Completion::status("BAD Unsupported command"),
		}
	}
}

fn flag_set(flags: Vec<Flag<'_>>) -> Flags {
	flags
		.into_iter()
		.map(|flag| flag.to_string())
		.filter(|flag| !flag.eq_ignore_ascii_case("\\Recent"))
		.collect()
}

fn set_flags(mailbox: &mut Mailbox, selection: &mut Selection, sequence: usize, message: &Message) {
	let folder = mailbox.folders.get_mut(&selection.folder).unwrap();
	let index = folder
		.messages
		.binary_search_by_key(&message.uid, |message| message.uid)
		.unwrap();
	folder.messages[index].flags = message.flags.clone();
	selection.known[sequence - 1].1 = message.flags.clone();
}

fn store(
	mailbox: &mut Mailbox,
	selection: &mut Selection,
	set: &SequenceSet,
	kind: StoreType,
	flags: &Flags,
	uid: bool,
	mut response: Option<&mut Response>,
) -> Completion {
	let messages = search::select(&mailbox.folders[&selection.folder], &selection.known, set, uid);
	let mut updates = Vec::with_capacity(messages.len());
	for (sequence, mut message) in messages {
		let next = match kind {
			StoreType::Add => message.flags.union(flags).cloned().collect(),
			StoreType::Remove => message.flags.difference(flags).cloned().collect(),
			StoreType::Replace => flags.clone(),
		};
		if !message.flags.contains(SEEN) && next.contains(SEEN) && mailbox.remove_during_store(&message) {
			return Completion::new("NO [NONEXISTENT] Message no longer exists", true);
		}
		if !message.flags.contains(SEEN) && next.contains(SEEN) && mailbox.take_read_before_refusal(&message) {
			message.flags.insert(SEEN.to_owned());
			set_flags(mailbox, selection, sequence, &message);
			return Completion::new(REFUSED_READ, true);
		}
		if message.flags.contains(SEEN) != next.contains(SEEN) && mailbox.refuses(&message, Action::Read) {
			return Completion::status(REFUSED_READ);
		}
		let changed = message.flags != next;
		message.flags = next;
		updates.push((sequence, message, changed));
	}
	let mut changed = false;
	for (sequence, mut message, update) in updates {
		let marks_read = message.flags.contains(SEEN) && !selection.known[sequence - 1].1.contains(SEEN);
		if update {
			set_flags(mailbox, selection, sequence, &message);
			changed = true;
		}
		if let Some(response) = response.as_deref_mut() {
			fetch::flag_data(response, sequence, message.uid, &message.flags);
			if marks_read && mailbox.take_unread_during_store(&message) {
				message.flags.remove(SEEN);
				set_flags(mailbox, selection, sequence, &message);
				fetch::flag_data(response, sequence, message.uid, &message.flags);
			}
		}
	}
	Completion::new("OK STORE completed", changed)
}

fn copy(
	mailbox: &mut Mailbox,
	selection: &mut Selection,
	set: &SequenceSet,
	uid: bool,
	target: &str,
	is_move: bool,
	response: &mut Response,
) -> Completion {
	if !mailbox.folders.get(target).is_some_and(|folder| folder.selectable) {
		return Completion::status("NO [TRYCREATE] Mailbox does not exist");
	}
	if is_move && selection.folder == target {
		return Completion::status("OK MOVE completed");
	}
	let messages = search::select(&mailbox.folders[&selection.folder], &selection.known, set, uid);
	if is_move && uid && matches!(messages.as_slice(), [(_, message)] if mailbox.move_during_move(message)) {
		selection.updates(mailbox, response);
		return Completion::new("OK MOVE completed", true);
	}
	if messages.is_empty() {
		return Completion::status(if is_move {
			"OK MOVE completed"
		} else {
			"OK COPY completed"
		});
	}
	if messages
		.iter()
		.any(|(_, message)| mailbox.refuses(message, Action::Move))
	{
		return Completion::status(REFUSED_MOVE);
	}
	let (source_uids, target_uids): (Vec<_>, Vec<_>) = messages
		.into_iter()
		.map(|(_, message)| {
			let source_uid = message.uid;
			let destination_uid = mailbox.folders.get_mut(target).unwrap().append(message);
			(source_uid, destination_uid)
		})
		.unzip();
	let list = |uids: &[u32]| uids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
	let code = format!(
		"[COPYUID {} {} {}]",
		mailbox.uid_validity(target),
		list(&source_uids),
		list(&target_uids)
	);
	if is_move {
		response.text(format!("* OK {code} MOVE UID mapping\r\n"));
		mailbox.folders.get_mut(&selection.folder).unwrap().remove(&source_uids);
		selection.updates(mailbox, response);
		Completion::new("OK MOVE completed", true)
	} else {
		selection.updates(mailbox, response);
		Completion::new(format!("OK {code} COPY completed"), true)
	}
}

fn expunge(mailbox: &mut Mailbox, selection: &Selection, set: Option<&SequenceSet>) -> bool {
	let folder = mailbox.folders.get_mut(&selection.folder).unwrap();
	let largest = folder.messages.last().map_or(0, |message| message.uid);
	let count = folder.messages.len();
	folder.messages.retain(|message| {
		!message.flags.contains(DELETED) || set.is_some_and(|set| !search::contains(set, message.uid, largest))
	});
	count != folder.messages.len()
}

fn folder_name(name: &MailboxName<'_>, revision: Revision) -> Option<String> {
	let wire = std::str::from_utf8(wire_name(name)).ok()?;
	match revision {
		Revision::Rev1 => folder_names::decode(wire),
		Revision::Rev2 => Some(wire.to_owned()),
	}
}

fn encode_folder(path: &str, revision: Revision) -> Cow<'_, str> {
	match revision {
		Revision::Rev1 => Cow::Owned(folder_names::encode(path)),
		Revision::Rev2 => Cow::Borrowed(path),
	}
}

fn wire_name<'a>(name: &'a MailboxName<'_>) -> &'a [u8] {
	match name {
		MailboxName::Inbox => b"INBOX",
		MailboxName::Other(name) => name.as_ref(),
	}
}

fn list(
	mailbox: &Mailbox,
	reference: &MailboxName<'_>,
	wildcard: &ListMailbox<'_>,
	subscribed: bool,
	revision: Revision,
	response: &mut Response,
) {
	let reply = if subscribed { "LSUB" } else { "LIST" };
	let pattern = String::from_utf8_lossy(match wildcard {
		ListMailbox::Token(token) => token.as_ref(),
		ListMailbox::String(text) => text.as_ref(),
	});
	if pattern.is_empty() {
		response.text(format!("* {reply} (\\Noselect) \"/\" \"\"\r\n"));
		return;
	}
	let reference = String::from_utf8_lossy(wire_name(reference));
	let prefix = if pattern.starts_with('/') { "" } else { &reference };
	let pattern = format!("{prefix}{pattern}");
	let names: BTreeSet<_> = if subscribed {
		mailbox.subscribed.iter().collect()
	} else {
		mailbox.folders.keys().collect()
	};
	for path in names {
		let wire = encode_folder(path, revision);
		if list_matches(pattern.as_bytes(), wire.as_bytes()) {
			let attributes = match mailbox.folders.get(path) {
				Some(folder) if folder.selectable => {
					if !subscribed && revision == Revision::Rev2 && !has_children(mailbox, path) {
						"\\HasNoChildren"
					} else {
						""
					}
				}
				_ => "\\Noselect",
			};
			response.text(format!("* {reply} ({attributes}) \"/\" {}\r\n", fetch::quoted(&wire)));
		}
	}
}

fn has_children(mailbox: &Mailbox, path: &str) -> bool {
	let prefix = format!("{path}/");
	mailbox
		.folders
		.range(prefix.clone()..)
		.next()
		.is_some_and(|(candidate, _)| candidate.starts_with(&prefix))
}

fn list_matches(pattern: &[u8], path: &[u8]) -> bool {
	let mut matches = vec![false; path.len() + 1];
	matches[0] = true;
	for &symbol in pattern {
		let mut next = vec![false; path.len() + 1];
		next[0] = matches[0] && matches!(symbol, b'*' | b'%');
		for (index, &character) in path.iter().enumerate() {
			next[index + 1] = match symbol {
				b'*' => matches[index + 1] || next[index],
				b'%' => matches[index + 1] || (character != b'/' && next[index]),
				_ => {
					matches[index]
						&& (character == symbol || (path == b"INBOX" && symbol.eq_ignore_ascii_case(&character)))
				}
			};
		}
		matches = next;
	}
	matches[path.len()]
}

fn folder_status(
	mailbox: &Mailbox,
	name: &str,
	items: &[StatusDataItemName],
	revision: Revision,
	response: &mut Response,
) -> Completion {
	let Some(folder) = mailbox.folders.get(name).filter(|folder| folder.selectable) else {
		return Completion::status("NO Mailbox does not exist");
	};
	if revision == Revision::Rev2 && items.contains(&StatusDataItemName::Recent) {
		return Completion::status("BAD RECENT is unavailable in IMAP4rev2");
	}
	let items: Vec<_> = items
		.iter()
		.map(|item| match item {
			StatusDataItemName::Messages => format!("MESSAGES {}", folder.messages.len()),
			StatusDataItemName::Recent => "RECENT 0".to_owned(),
			StatusDataItemName::UidNext => format!("UIDNEXT {}", folder.next_uid),
			StatusDataItemName::UidValidity => format!("UIDVALIDITY {}", mailbox.uid_validity(name)),
			StatusDataItemName::Unseen => format!(
				"UNSEEN {}",
				folder
					.messages
					.iter()
					.filter(|message| !message.flags.contains(SEEN))
					.count()
			),
			StatusDataItemName::Deleted => format!(
				"DELETED {}",
				folder
					.messages
					.iter()
					.filter(|message| message.flags.contains(DELETED))
					.count()
			),
			StatusDataItemName::DeletedStorage => format!(
				"DELETED-STORAGE {}",
				folder
					.messages
					.iter()
					.filter(|message| message.flags.contains(DELETED))
					.map(|message| message.raw.len())
					.sum::<usize>()
			),
		})
		.collect();
	response.text(format!(
		"* STATUS {} ({})\r\n",
		fetch::quoted(&encode_folder(name, revision)),
		items.join(" ")
	));
	Completion::status("OK STATUS completed")
}
