use std::num::NonZeroU32;

use imap_next::{
	Interrupt, Io, State,
	client::{Client, Event, Options},
	imap_types::{
		auth::{AuthMechanism, AuthenticateData},
		command::{Command, CommandBody},
		core::Tag,
		response::{Capability, Code, Data, GreetingKind, Status, StatusKind},
	},
};
use tokio::{
	io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
	net::TcpStream,
};
use tokio_rustls::client::TlsStream;

use super::{Credentials, Failure, Security, Settings, tls};

trait Socket: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Socket for T {}

enum Wire {
	Plain(TcpStream),
	Tls(Box<TlsStream<TcpStream>>),
}

impl Wire {
	async fn connect(settings: &Settings<'_>) -> Result<Self, Failure> {
		let socket = TcpStream::connect((settings.host, settings.port))
			.await
			.map_err(|_| Failure::Unreachable)?;
		match settings.security {
			Security::ImplicitTls => Ok(Self::Tls(Box::new(tls::connect(settings.host, socket).await?))),
			_ => Ok(Self::Plain(socket)),
		}
	}

	fn socket(&mut self) -> &mut dyn Socket {
		match self {
			Self::Plain(socket) => socket,
			Self::Tls(socket) => socket,
		}
	}
}

pub(super) struct Protocol {
	wire: Wire,
	client: Client,
	sequence: u64,
	exists: Option<u32>,
	pub(super) inbox_changed: bool,
	pub(super) uid_validity: Option<NonZeroU32>,
}

impl Protocol {
	pub(super) async fn connect(settings: &Settings<'_>) -> Result<Self, Failure> {
		let mut protocol = Self::new(Wire::connect(settings).await?);
		let greeting = protocol.greeting().await?;
		if settings.security == Security::StartTls {
			protocol = protocol.starttls(settings.host, greeting).await?;
		}
		protocol.login(greeting, settings.credentials.as_ref()).await?;
		Ok(protocol)
	}

	fn new(wire: Wire) -> Self {
		Self {
			wire,
			client: Client::new(client_options()),
			sequence: 0,
			exists: None,
			inbox_changed: false,
			uid_validity: None,
		}
	}

	async fn greeting(&mut self) -> Result<GreetingKind, Failure> {
		match self.next().await? {
			Event::GreetingReceived { greeting } if greeting.kind != GreetingKind::Bye => Ok(greeting.kind),
			Event::GreetingReceived { .. } => Err(Failure::LostContact),
			_ => Err(Failure::Protocol),
		}
	}

	async fn starttls(mut self, host: &str, greeting: GreetingKind) -> Result<Self, Failure> {
		if greeting != GreetingKind::Ok {
			return Err(Failure::StartTls);
		}
		self.command(CommandBody::StartTLS, Failure::StartTls, |_| {}).await?;
		let Wire::Plain(socket) = self.wire else {
			return Err(Failure::Protocol);
		};
		let mut options = client_options();
		// Discard buffered plaintext and expect a response instead of a second greeting.
		options.discard_greeting = true;
		self.client = Client::new(options);
		self.wire = Wire::Tls(Box::new(tls::connect(host, socket).await?));
		Ok(self)
	}

	async fn login(&mut self, greeting: GreetingKind, credentials: Option<&Credentials<'_>>) -> Result<(), Failure> {
		let Some(credentials) = credentials else {
			return Ok(());
		};
		if greeting == GreetingKind::PreAuth {
			return Err(Failure::LoginFailed);
		}
		let capabilities = self.capabilities().await?;
		if capabilities.contains(&Capability::LoginDisabled) {
			return self.login_with_plain_sasl(credentials, &capabilities).await;
		}
		let login = CommandBody::login(credentials.username.to_owned(), credentials.password.to_owned())
			.map_err(|_| Failure::LoginFailed)?;
		self.command(login, Failure::LoginFailed, |_| {}).await
	}

	async fn login_with_plain_sasl(
		&mut self,
		credentials: &Credentials<'_>,
		capabilities: &[Capability<'_>],
	) -> Result<(), Failure> {
		if !capabilities.contains(&Capability::Auth(AuthMechanism::Plain)) {
			return Err(Failure::LoginFailed);
		}
		self.authenticate_plain(plain_sasl_response(credentials)?).await
	}

	async fn authenticate_plain(&mut self, response: AuthenticateData<'static>) -> Result<(), Failure> {
		let mut response = Some(response);
		self.enqueue(CommandBody::authenticate(AuthMechanism::Plain));
		loop {
			match self.next().await? {
				Event::AuthenticateContinuationRequestReceived { .. } => {
					let data = response.take().ok_or(Failure::LoginFailed)?;
					self.client.set_authenticate_data(data).map_err(|_| Failure::Protocol)?;
				}
				Event::AuthenticateStatusReceived { status, .. } => break finish_auth(status, response.is_none()),
				_ => {}
			}
		}
	}

	pub(super) async fn capabilities(&mut self) -> Result<Vec<Capability<'static>>, Failure> {
		let mut result = Vec::new();
		self.command(CommandBody::Capability, Failure::Protocol, |event| {
			if let Event::DataReceived {
				data: Data::Capability(capabilities),
			} = event
			{
				result.extend(capabilities.into_inner());
			}
		})
		.await?;
		Ok(result)
	}

	pub(super) fn clear_selection(&mut self) {
		self.exists = None;
		self.inbox_changed = false;
		self.uid_validity = None;
	}

	pub(super) fn enqueue(&mut self, body: CommandBody<'static>) -> Tag<'static> {
		self.sequence += 1;
		let tag = Tag::try_from(format!("A{}", self.sequence)).expect("valid generated command tag");
		self.client.enqueue_command(Command { tag: tag.clone(), body });
		tag
	}

	pub(super) async fn command(
		&mut self,
		body: CommandBody<'static>,
		rejected: Failure,
		observe: impl FnMut(Event),
	) -> Result<(), Failure> {
		let tag = self.enqueue(body);
		self.completion(&tag, rejected, observe).await
	}

	pub(super) async fn finish_idle(&mut self, tag: &Tag<'_>) -> Result<(), Failure> {
		self.client.set_idle_done().ok_or(Failure::Protocol)?;
		self.completion(tag, Failure::LostContact, |_| {}).await
	}

	async fn completion(
		&mut self,
		tag: &Tag<'_>,
		rejected: Failure,
		mut observe: impl FnMut(Event),
	) -> Result<(), Failure> {
		loop {
			let event = self.next().await?;
			if matches!(&event, Event::StatusReceived { status: Status::Tagged(status) } if &status.tag != tag) {
				continue;
			}
			let result = command_result(&event, tag, rejected);
			observe(event);
			if let Some(result) = result {
				return result;
			}
		}
	}

	pub(super) async fn next(&mut self) -> Result<Event, Failure> {
		let mut input = [0; 8192];
		loop {
			match self.client.next() {
				Ok(event) => {
					self.observe(&event)?;
					return Ok(event);
				}
				Err(Interrupt::Io(Io::Output(bytes))) => self.send(&bytes).await?,
				Err(Interrupt::Io(Io::NeedMoreInput)) => self.receive(&mut input).await?,
				Err(Interrupt::Error(_)) => return Err(Failure::Protocol),
			}
		}
	}

	async fn send(&mut self, bytes: &[u8]) -> Result<(), Failure> {
		let socket = self.wire.socket();
		socket.write_all(bytes).await.map_err(|_| Failure::LostContact)?;
		socket.flush().await.map_err(|_| Failure::LostContact)
	}

	async fn receive(&mut self, input: &mut [u8]) -> Result<(), Failure> {
		let received = self.wire.socket().read(input).await.map_err(|_| Failure::LostContact)?;
		if received == 0 {
			return Err(Failure::LostContact);
		}
		self.client.enqueue_input(&input[..received]);
		Ok(())
	}

	fn observe(&mut self, event: &Event) -> Result<(), Failure> {
		match event {
			Event::DataReceived { data } => self.observe_mailbox(data),
			Event::StatusReceived { status } => return self.observe_status(status),
			_ => {}
		}
		Ok(())
	}

	fn observe_mailbox(&mut self, data: &Data<'_>) {
		match data {
			Data::Exists(count) => {
				self.inbox_changed |= self.exists.replace(*count) != Some(*count);
			}
			Data::Expunge(_) => {
				self.inbox_changed = true;
				self.exists = self.exists.map(|count| count.saturating_sub(1));
			}
			_ => {}
		}
	}

	fn observe_status(&self, status: &Status<'_>) -> Result<(), Failure> {
		if matches!(status, Status::Bye(_)) {
			return Err(Failure::LostContact);
		}
		if let (Some(current), Some(Code::UidValidity(reported))) = (self.uid_validity, status.code())
			&& current != *reported
		{
			return Err(Failure::InboxIdentity);
		}
		Ok(())
	}
}

fn client_options() -> Options {
	let mut options = Options::default();
	// Make room for FETCH framing around a 100 MiB raw message.
	options.max_response_size += 64 * 1024;
	options
}

fn command_result(event: &Event, tag: &Tag<'_>, rejected: Failure) -> Option<Result<(), Failure>> {
	match event {
		Event::StatusReceived {
			status: Status::Tagged(reply),
		} if &reply.tag == tag => Some(if reply.body.kind == StatusKind::Ok {
			Ok(())
		} else {
			Err(rejected)
		}),
		Event::CommandRejected { .. } => Some(Err(rejected)),
		_ => None,
	}
}

fn plain_sasl_response(credentials: &Credentials<'_>) -> Result<AuthenticateData<'static>, Failure> {
	if credentials.username.contains('\0') || credentials.password.contains('\0') {
		return Err(Failure::LoginFailed);
	}
	let data = format!("\0{}\0{}", credentials.username, credentials.password);
	Ok(AuthenticateData::r#continue(data.into_bytes()))
}

fn finish_auth(status: Status<'_>, credentials_sent: bool) -> Result<(), Failure> {
	match status {
		Status::Tagged(reply) if credentials_sent && reply.body.kind == StatusKind::Ok => Ok(()),
		_ => Err(Failure::LoginFailed),
	}
}

#[cfg(test)]
mod plain_sasl_tests {
	//! Verifies BT 034 in 2_backend-tests/bt-034-sasl-plain-delimiters.md.

	use super::{AuthenticateData, Credentials, Failure, plain_sasl_response};

	#[test]
	fn requires_unambiguous_plain_credential_fields() {
		for (username, password) in [("first\0second", "password"), ("username", "first\0second")] {
			let credentials = Credentials { username, password };
			assert!(matches!(plain_sasl_response(&credentials), Err(Failure::LoginFailed)));
		}
		let credentials = Credentials {
			username: "jörn",
			password: "päss",
		};
		let AuthenticateData::Continue(payload) = plain_sasl_response(&credentials).unwrap() else {
			panic!("expected the SASL PLAIN payload");
		};
		assert_eq!(payload.declassify().as_ref(), "\0jörn\0päss".as_bytes());
	}
}
