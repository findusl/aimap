mod folders;
#[cfg(test)]
mod idle_notification_tests;
mod inbox;
mod mailbox;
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

pub(crate) use self::{
	folders::list_folders,
	mailbox::{ActionFailure, Mailbox, MessageLocation, MoveResult, ReadResult, inbox_snapshot},
};
use self::{inbox::Inbox, protocol::Protocol};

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
	FetchMessage,
	MarkRead,
	ReadFlagUnchanged,
	MoveMessage,
	MoveNotApplied,
	MoveUnconfirmed,
	MovedLocationUnknown,
	MoveUnsupported,
	MessageDisappeared,
	ListFolders,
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

	#[expect(
		clippy::too_many_lines,
		reason = "Keep the user-facing error message for each failure in one match"
	)]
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
			Self::FetchMessage => "Could not read the message from the IMAP server.",
			Self::MarkRead => "The mail server refused to mark the message as read.",
			Self::ReadFlagUnchanged => "The message remained unread.",
			Self::MoveMessage => "The mail server refused the move.",
			Self::MoveNotApplied => "The message remained in its original folder.",
			Self::MoveUnconfirmed => "Could not confirm the move to the requested folder.",
			Self::MovedLocationUnknown => {
				"The server moved the message without identifying its location for later actions."
			}
			Self::MoveUnsupported => "The IMAP server does not support UID MOVE.",
			Self::MessageDisappeared => "The message disappeared during the action.",
			Self::ListFolders => "Could not list the folders on the IMAP server.",
			Self::Protocol => "The IMAP server sent an unexpected response.",
			Self::LostContact => "The connection to the IMAP server was interrupted.",
			Self::Timeout => "The IMAP server did not respond in time.",
		}
	}

	pub(crate) fn connection_lost(self) -> bool {
		matches!(
			self,
			Self::InboxIdentity | Self::Protocol | Self::LostContact | Self::Timeout
		)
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
	inbox: Inbox,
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
		let mut inbox = Inbox::default();
		let idle = enter_idle(&mut protocol, &mut inbox).await?;
		Ok(Self { protocol, idle, inbox })
	}

	/// Read eligible UIDs and reenter IDLE. Drop the session after an error or cancellation.
	pub(crate) async fn scan_inbox(&mut self) -> Result<InboxSnapshot, Failure> {
		timeout(COMMAND_TIMEOUT, self.scan())
			.await
			.map_err(|_| Failure::Timeout)?
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Include flag updates through IDLE acknowledgement in the live snapshot"
	)]
	async fn scan(&mut self) -> Result<InboxSnapshot, Failure> {
		self.protocol.finish_idle(&self.idle.tag).await?;
		self.protocol.inbox_changed = false;
		self.inbox = Inbox::default();
		let fetch = CommandBody::fetch("1:*", vec![MessageDataItemName::Uid, MessageDataItemName::Flags], true)
			.expect("valid UID range");
		self.protocol
			.command(fetch, Failure::Scan, |event| {
				self.inbox.observe(&event);
			})
			.await?;
		self.idle = enter_idle(&mut self.protocol, &mut self.inbox).await?;
		let uid_validity = self.protocol.uid_validity.ok_or(Failure::InboxIdentity)?.get();
		Ok(InboxSnapshot {
			uid_validity,
			uids: self.inbox.eligible_uids(),
		})
	}

	pub(crate) fn is_marked(&self, uid: u32) -> bool {
		self.inbox.is_marked(uid)
	}

	/// Wake on an inbox change or when IDLE needs renewal. Follow either wakeup with a scan.
	pub(crate) async fn wait_for_change(&mut self) -> Result<(), Failure> {
		while !self.protocol.inbox_changed {
			let Ok(update) = timeout_at(self.idle.renew_at, self.read_update()).await else {
				break;
			};
			update?;
		}
		Ok(())
	}

	/// Observe the inbox while a separate command session sorts one email.
	pub(crate) async fn wait_during_sorting(&mut self, mut skip: impl FnMut(&Self) -> bool) -> Result<(), Failure> {
		while !skip(self) {
			self.read_update().await?;
		}
		Ok(())
	}

	async fn read_update(&mut self) -> Result<(), Failure> {
		match idle_event(&mut self.protocol, &mut self.inbox).await? {
			Event::IdleRejected { .. }
			| Event::StatusReceived {
				status: Status::Tagged(_),
			} => Err(Failure::LostContact),
			_ => Ok(()),
		}
	}
}

fn has_idle(capability: &Capability<'_>) -> bool {
	matches!(capability, Capability::Idle) || is_rev2(capability)
}

fn is_rev2(capability: &Capability<'_>) -> bool {
	matches!(capability, Capability::Other(_)) && capability.to_string().eq_ignore_ascii_case("IMAP4rev2")
}

fn active_rev2(capabilities: &[Capability<'_>]) -> bool {
	// A dual-revision server starts in rev1 compatibility mode until explicitly enabled.
	!capabilities.contains(&Capability::Imap4Rev1) && capabilities.iter().any(is_rev2)
}

async fn select_inbox(protocol: &mut Protocol) -> Result<(), Failure> {
	let select = CommandBody::select(INBOX).expect("INBOX is a valid mailbox name");
	select_mailbox(protocol, select).await.map(drop)
}

async fn select_mailbox(protocol: &mut Protocol, select: CommandBody<'static>) -> Result<u32, Failure> {
	protocol.clear_selection();
	let mut uid_validity = None::<NonZeroU32>;
	protocol
		.command(select, Failure::Mailbox, |event| {
			uid_validity = reported_uid_validity(event).or(uid_validity);
		})
		.await?;
	let uid_validity = uid_validity.ok_or(Failure::InboxIdentity)?;
	protocol.uid_validity = Some(uid_validity);
	Ok(uid_validity.get())
}

fn reported_uid_validity(event: Event) -> Option<NonZeroU32> {
	if let Event::StatusReceived { status } = event
		&& let Some(Code::UidValidity(uid)) = status.code()
	{
		Some(*uid)
	} else {
		None
	}
}

async fn enter_idle(protocol: &mut Protocol, inbox: &mut Inbox) -> Result<Idle, Failure> {
	let tag = protocol.enqueue(CommandBody::Idle);
	loop {
		match idle_event(protocol, inbox).await? {
			Event::IdleAccepted { .. } => {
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

async fn idle_event(protocol: &mut Protocol, inbox: &mut Inbox) -> Result<Event, Failure> {
	let event = protocol.next().await?;
	protocol.inbox_changed |= inbox.observe(&event);
	Ok(event)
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
