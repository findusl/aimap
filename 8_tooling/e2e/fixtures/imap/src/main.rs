mod fetch;
mod folder_names;
mod imap;
mod mailbox;
mod search;

use std::{
	collections::BTreeMap,
	env,
	error::Error,
	io::{self, BufWriter, Write},
	num::NonZeroU32,
	sync::{Arc, Mutex},
};

use mailbox::{Action, Delivery, Mailbox};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::{
	io::{AsyncBufReadExt, BufReader},
	net::TcpListener,
	sync::watch,
	task::JoinSet,
};
use tokio_rustls::{
	rustls::{
		pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer},
		ServerConfig,
	},
	TlsAcceptor,
};

#[derive(Clone, Copy, Deserialize, PartialEq)]
enum Security {
	#[serde(rename = "Implicit TLS")]
	ImplicitTls,
	#[serde(rename = "STARTTLS")]
	StartTls,
	Unencrypted,
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
enum Revision {
	#[default]
	#[serde(rename = "IMAP4rev1")]
	Rev1,
	#[serde(rename = "IMAP4rev2")]
	Rev2,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Config {
	bind_host: String,
	port: u16,
	online: bool,
	security: Security,
	#[serde(default)]
	refuse_greeting: bool,
	#[serde(default)]
	refuse_idle: bool,
	#[serde(default)]
	sasl_plain_only: bool,
	username: String,
	password: String,
	push: bool,
	#[serde(default)]
	revision: Revision,
	folders: Vec<String>,
	#[serde(default = "default_uid_validity")]
	uid_validity: NonZeroU32,
	#[serde(default)]
	folder_uid_validity: BTreeMap<String, NonZeroU32>,
}

fn default_uid_validity() -> NonZeroU32 {
	NonZeroU32::MIN
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ConnectionEvent {
	GreetingRefused,
	IdleRefused,
	StartTls,
	TlsEstablished,
	TlsFailed,
	Login { tls: bool, succeeded: bool },
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Connection {
	events: Vec<ConnectionEvent>,
	authenticated: bool,
	watching_inbox: bool,
	disconnected: bool,
}

struct State {
	mailbox: Mailbox,
	connections: Vec<Connection>,
}
type SharedState = Arc<Mutex<State>>;

struct SessionGuard {
	state: SharedState,
	index: usize,
}

impl SessionGuard {
	fn accept(state: SharedState) -> Self {
		let index = {
			let mut state = state.lock().unwrap();
			let index = state.connections.len();
			state.connections.push(Connection::default());
			index
		};
		Self { state, index }
	}

	fn update(&self, update: impl FnOnce(&mut Connection)) {
		update(&mut self.state.lock().unwrap().connections[self.index]);
	}
}

impl Drop for SessionGuard {
	fn drop(&mut self) {
		self.update(|connection| {
			connection.disconnected = true;
			connection.watching_inbox = false;
		});
	}
}

#[derive(Deserialize)]
struct Request {
	id: u64,
	#[serde(flatten)]
	command: Command,
}

#[derive(Deserialize)]
#[serde(tag = "command", rename_all = "camelCase")]
enum Command {
	SetOnline {
		online: bool,
	},
	Connections,
	Counters,
	AddFolder {
		folder: String,
	},
	Deliver {
		messages: Vec<Delivery>,
	},
	Inspect {
		ids: Vec<String>,
	},
	SetRead {
		message: String,
		read: bool,
	},
	SetDeleted {
		message: String,
		deleted: bool,
	},
	MarkDeletedAfterBody {
		message: String,
	},
	Move {
		message: String,
		folder: String,
	},
	Remove {
		message: String,
	},
	Reject {
		message: String,
		action: Action,
		reject: bool,
	},
	ReadBeforeRefusal {
		message: String,
	},
	RemoveDuringStore {
		message: String,
	},
	MoveDuringMove {
		message: String,
		folder: String,
	},
	UnreadDuringStore {
		message: String,
	},
	ClearedReadDuringStore {
		message: String,
	},
	Rejections {
		message: String,
		action: Action,
	},
}

fn control(state: &mut State, command: Command, changes: &watch::Sender<()>) -> Result<Value, String> {
	let mailbox = &mut state.mailbox;
	match command {
		Command::Connections => return Ok(json!(state.connections)),
		Command::Counters => {
			let active = state.connections.iter().filter(|connection| !connection.disconnected);
			let sessions = active.clone().filter(|connection| connection.authenticated).count();
			let watchers = active.filter(|connection| connection.watching_inbox).count();
			let outcomes = state
				.connections
				.iter()
				.flat_map(|connection| &connection.events)
				.filter_map(|event| match event {
					ConnectionEvent::Login { succeeded, .. } => Some(*succeeded),
					_ => None,
				});
			let (successful_logins, failed_logins) = outcomes.fold((0, 0), |(succeeded, failed), success| {
				if success {
					(succeeded + 1, failed)
				} else {
					(succeeded, failed + 1)
				}
			});
			return Ok(json!({
				"attempts": state.connections.len(), "sessions": sessions, "watchers": watchers,
				"successfulLogins": successful_logins, "failedLogins": failed_logins,
			}));
		}
		Command::Inspect { ids } => return Ok(json!(mailbox.inspect(&ids))),
		Command::Rejections { message, action } => return Ok(json!(mailbox.rejections(message, action))),
		Command::AddFolder { folder } => mailbox.add_folder(&folder),
		Command::SetRead { message, read } => mailbox.set_read(&message, read)?,
		Command::SetDeleted { message, deleted } => mailbox.set_deleted(&message, deleted)?,
		Command::MarkDeletedAfterBody { message } => mailbox.schedule_deleted_after_body(message),
		Command::Move { message, folder } => mailbox.move_message(&message, &folder)?,
		Command::Remove { message } => mailbox.remove(&message)?,
		Command::Reject {
			message,
			action,
			reject,
		} => mailbox.reject(message, action, reject),
		Command::ReadBeforeRefusal { message } => mailbox.schedule_read_before_refusal(message),
		Command::RemoveDuringStore { message } => mailbox.schedule_remove_during_store(message),
		Command::MoveDuringMove { message, folder } => mailbox.schedule_move_during_move(message, folder)?,
		Command::UnreadDuringStore { message } => mailbox.schedule_unread_during_store(message),
		Command::ClearedReadDuringStore { message } => return Ok(json!(mailbox.cleared_read_during_store(&message))),
		Command::Deliver { messages } => {
			let ids = mailbox.deliver(messages)?;
			changes.send_replace(());
			return Ok(json!(ids));
		}
		Command::SetOnline { .. } => unreachable!(),
	}
	changes.send_replace(());
	Ok(Value::Null)
}

async fn accept(listener: &Option<TcpListener>) -> io::Result<tokio::net::TcpStream> {
	match listener {
		Some(listener) => listener.accept().await.map(|(stream, _)| stream),
		None => std::future::pending().await,
	}
}

fn tls_config(security: Security) -> Result<Option<TlsAcceptor>, Box<dyn Error>> {
	if security == Security::Unencrypted {
		return Ok(None);
	}
	let certificate = env::var_os("AIMAP_IMAP_TLS_CERT").ok_or("AIMAP_IMAP_TLS_CERT is required for TLS")?;
	let key = env::var_os("AIMAP_IMAP_TLS_KEY").ok_or("AIMAP_IMAP_TLS_KEY is required for TLS")?;
	let certificate_chain = CertificateDer::pem_file_iter(certificate)?.collect::<Result<Vec<_>, _>>()?;
	let private_key = PrivateKeyDer::from_pem_file(key)?;
	let config = ServerConfig::builder()
		.with_no_client_auth()
		.with_single_cert(certificate_chain, private_key)?;
	Ok(Some(TlsAcceptor::from(Arc::new(config))))
}

fn reply(output: &mut impl Write, value: &Value) -> Result<(), Box<dyn Error>> {
	serde_json::to_writer(&mut *output, value)?;
	output.write_all(b"\n")?;
	output.flush()?;
	Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
	let config: Arc<Config> = Arc::new(serde_json::from_str(&env::var("AIMAP_IMAP_CONFIG")?)?);
	if config.revision == Revision::Rev2 && !config.push {
		return Err("The IMAP4rev2 fixture requires IDLE".into());
	}
	let tls = tls_config(config.security)?;
	let mut mailbox = Mailbox::new(config.uid_validity, config.folder_uid_validity.clone());
	for folder in &config.folders {
		mailbox.add_folder(folder);
	}
	let state = Arc::new(Mutex::new(State {
		mailbox,
		connections: Vec::new(),
	}));
	let (changes, _) = watch::channel(());
	let mut sessions = JoinSet::new();
	let listener = TcpListener::bind((config.bind_host.as_str(), config.port)).await?;
	let bound_addr = listener.local_addr()?;
	let mut listener = config.online.then_some(listener);
	let mut input = BufReader::new(tokio::io::stdin()).lines();
	let mut output = BufWriter::new(io::stdout().lock());
	reply(&mut output, &json!({"ready": {"port": bound_addr.port()}}))?;

	loop {
		tokio::select! {
			command = input.next_line() => {
				let Some(line) = command? else { break };
				let value: Value = serde_json::from_str(&line)?;
				let id = value.get("id").and_then(Value::as_u64).ok_or("Missing fixture request ID")?;
				let result = match serde_json::from_value::<Request>(value) {
					Ok(Request { id: request_id, command: Command::SetOnline { online } }) => {
						debug_assert_eq!(request_id, id);
						match (online, listener.is_some()) {
							(true, false) => match TcpListener::bind(bound_addr).await {
								Ok(bound) => { listener = Some(bound); Ok(Value::Null) }
								Err(error) => Err(error.to_string()),
							},
							(false, true) => {
								listener = None;
								sessions.shutdown().await;
								Ok(Value::Null)
							}
							_ => Ok(Value::Null),
						}
					}
					Ok(request) => control(&mut state.lock().unwrap(), request.command, &changes),
					Err(error) => Err(error.to_string()),
				};
				let response = match result {
					Ok(value) => json!({"id": id, "result": value}),
					Err(error) => json!({"id": id, "error": error}),
				};
				reply(&mut output, &response)?;
			}
			socket = accept(&listener) => {
				let socket = socket?;
				socket.set_nodelay(true)?;
				let guard = SessionGuard::accept(state.clone());
				let config = config.clone();
				let tls = tls.clone();
				let changes = changes.clone();
				sessions.spawn(async move {
					let result = imap::serve(socket, &guard, &config, tls, changes).await;
					if let Err(error) = result {
						if !matches!(error.kind(), io::ErrorKind::UnexpectedEof | io::ErrorKind::ConnectionReset | io::ErrorKind::BrokenPipe) {
							eprintln!("IMAP fixture session ended: {error}");
						}
					}
				});
			}
			_ = sessions.join_next(), if !sessions.is_empty() => {}
		}
	}
	sessions.shutdown().await;
	Ok(())
}
