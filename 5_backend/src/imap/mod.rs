mod protocol;
mod tls;

use std::{fmt, num::NonZeroU32, time::Duration};

use imap_next::{
	client::Event,
	imap_types::{
		command::CommandBody,
		core::Tag,
		fetch::{MessageDataItem, MessageDataItemName},
		response::{Capability, Code, Data, Status},
	},
};
use tokio::time::{Instant, timeout, timeout_at};

use self::protocol::Protocol;

pub(crate) const INBOX: &str = "INBOX";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(10);
const RENEW_IDLE_AFTER: Duration = Duration::from_secs(25 * 60);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Security {
	ImplicitTls,
	StartTls,
	Unencrypted,
}

pub(crate) struct Credentials<'a> {
	pub(crate) username: &'a str,
	pub(crate) password: &'a str,
}

pub(crate) struct Settings<'a> {
	pub(crate) host: &'a str,
	pub(crate) port: u16,
	pub(crate) security: Security,
	pub(crate) credentials: Option<Credentials<'a>>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Failure {
	Unreachable,
	Tls,
	StartTls,
	LoginFailed,
	Mailbox,
	NoNotifications,
	InboxIdentity,
	Scan,
	Protocol,
	LostContact,
	Timeout,
}

impl Failure {
	pub(crate) fn code(self) -> &'static str {
		match self {
			Self::Unreachable => "unreachable",
			Self::LoginFailed => "loginFailed",
			Self::NoNotifications => "noNewMailNotifications",
			_ => "other",
		}
	}

	pub(crate) fn message(self) -> &'static str {
		match self {
			Self::Unreachable => "Could not reach the IMAP server.",
			Self::Tls => "Could not establish a trusted TLS connection to the IMAP server.",
			Self::StartTls => "The IMAP server refused to secure the connection with STARTTLS.",
			Self::LoginFailed => "The IMAP server could not log in with these credentials.",
			Self::Mailbox => "Could not open INBOX. Check the login settings and mailbox access.",
			Self::NoNotifications => {
				"This server cannot notify the service when new mail arrives, so automatic sorting is unavailable."
			}
			Self::InboxIdentity => "Could not confirm the identity of the selected INBOX.",
			Self::Scan => "Could not list the messages in INBOX.",
			Self::Protocol => "The IMAP server sent an unexpected response.",
			Self::LostContact => "The connection to the IMAP server was interrupted.",
			Self::Timeout => "The IMAP server did not respond in time.",
		}
	}
}

impl fmt::Display for Failure {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		f.write_str(self.message())
	}
}

impl std::error::Error for Failure {}

/// Test the same authentication, mailbox and notification requirements as a start.
pub(crate) async fn test(settings: &Settings<'_>) -> Result<(), Failure> {
	Session::connect(settings).await.map(drop)
}

pub(crate) struct InboxSnapshot {
	pub(crate) uid_validity: u32,
	pub(crate) uids: Vec<u32>,
}

/// A selected INBOX and its dedicated IDLE session. Dropping it closes the socket.
pub(crate) struct Session {
	protocol: Protocol,
	idle: Idle,
}

struct Idle {
	tag: Tag<'static>,
	renew_at: Instant,
}

impl Session {
	/// Return only after the server has acknowledged IDLE on the selected INBOX.
	pub(crate) async fn connect(settings: &Settings<'_>) -> Result<Self, Failure> {
		timeout(CONNECT_TIMEOUT, Self::open(settings))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	async fn open(settings: &Settings<'_>) -> Result<Self, Failure> {
		let mut protocol = Protocol::connect(settings).await?;
		if !protocol.capabilities().await?.iter().any(has_idle) {
			return Err(Failure::NoNotifications);
		}
		select_inbox(&mut protocol).await?;
		protocol.inbox_changed = false;
		let idle = enter_idle(&mut protocol).await?;
		Ok(Self { protocol, idle })
	}

	/// Read the current UIDs and reenter IDLE. Drop the session after an error or cancellation.
	pub(crate) async fn scan_inbox(&mut self) -> Result<InboxSnapshot, Failure> {
		timeout(COMMAND_TIMEOUT, self.scan())
			.await
			.map_err(|_| Failure::Timeout)?
	}

	async fn scan(&mut self) -> Result<InboxSnapshot, Failure> {
		self.protocol.finish_idle(&self.idle.tag).await?;
		self.protocol.inbox_changed = false;
		let uids = fetch_uids(&mut self.protocol).await?;
		self.idle = enter_idle(&mut self.protocol).await?;
		let uid_validity = self.protocol.uid_validity.ok_or(Failure::InboxIdentity)?.get();
		Ok(InboxSnapshot { uid_validity, uids })
	}

	/// Wake on an inbox change or when IDLE needs renewal. Follow either wakeup with a scan.
	pub(crate) async fn wait_for_change(&mut self) -> Result<(), Failure> {
		while !self.protocol.inbox_changed {
			let Ok(event) = timeout_at(self.idle.renew_at, self.protocol.next()).await else {
				break;
			};
			if let Event::IdleRejected { .. }
			| Event::StatusReceived {
				status: Status::Tagged(_),
			} = event?
			{
				return Err(Failure::LostContact);
			}
		}
		Ok(())
	}
}

fn has_idle(capability: &Capability<'_>) -> bool {
	matches!(capability, Capability::Idle)
		|| matches!(capability, Capability::Other(_)) && capability.to_string().eq_ignore_ascii_case("IMAP4rev2")
}

async fn select_inbox(protocol: &mut Protocol) -> Result<(), Failure> {
	let mut uid_validity = None::<NonZeroU32>;
	let select = CommandBody::select(INBOX).expect("INBOX is a valid mailbox name");
	protocol
		.command(select, Failure::Mailbox, |event| {
			if let Event::StatusReceived { status } = event
				&& let Some(Code::UidValidity(uid)) = status.code()
			{
				uid_validity = Some(*uid);
			}
		})
		.await?;
	protocol.uid_validity = Some(uid_validity.ok_or(Failure::InboxIdentity)?);
	Ok(())
}

async fn enter_idle(protocol: &mut Protocol) -> Result<Idle, Failure> {
	let (tag, command) = protocol.enqueue(CommandBody::Idle);
	loop {
		match protocol.next().await? {
			Event::IdleAccepted { handle, .. } if handle == command => {
				return Ok(Idle {
					tag,
					renew_at: Instant::now() + RENEW_IDLE_AFTER,
				});
			}
			Event::IdleRejected { .. } => return Err(Failure::NoNotifications),
			_ => {}
		}
	}
}

async fn fetch_uids(protocol: &mut Protocol) -> Result<Vec<u32>, Failure> {
	let mut uids = Vec::new();
	let fetch = CommandBody::fetch("1:*", vec![MessageDataItemName::Uid], true).expect("valid UID range");
	protocol
		.command(fetch, Failure::Scan, |event| collect_uids(&mut uids, event))
		.await?;
	uids.sort_unstable();
	uids.dedup();
	Ok(uids)
}

fn collect_uids(uids: &mut Vec<u32>, event: Event) {
	if let Event::DataReceived {
		data: Data::Fetch { items, .. },
	} = event
	{
		uids.extend(items.as_ref().iter().filter_map(|item| match item {
			MessageDataItem::Uid(uid) => Some(uid.get()),
			_ => None,
		}));
	}
}
