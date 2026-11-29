#[cfg(test)]
mod tests;

use std::{num::NonZeroU32, time::Duration};

use imap_next::{
	client::Event,
	imap_types::{
		command::CommandBody,
		core::{AString, Vec1},
		extensions::uidplus::{UidElement, UidSet},
		fetch::{MessageDataItem, MessageDataItemName, Section},
		flag::{Flag, FlagFetch, StoreResponse, StoreType},
		mailbox::Mailbox as MailboxName,
		response::{Capability, Code, Data},
	},
};
use tokio::time::timeout;

use super::{
	COMMAND_TIMEOUT, CONNECT_TIMEOUT, Failure, INBOX, InboxSnapshot, Settings, active_rev2, fetch_uids,
	folders::list_mailboxes, protocol::Protocol, select_mailbox,
};

const BODY_TIMEOUT: Duration = Duration::from_secs(60);
const TEXT_RULE_HEADERS: [&str; 2] = ["From", "Subject"];

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct MessageLocation {
	pub(crate) folder: String,
	pub(crate) uid_validity: u32,
	pub(crate) uid: u32,
}

impl MessageLocation {
	pub(crate) fn inbox(uid_validity: u32, uid: u32) -> Self {
		Self {
			folder: INBOX.to_owned(),
			uid_validity,
			uid,
		}
	}
}

#[derive(Debug, Eq, PartialEq)]
pub(crate) enum MoveResult {
	Missing,
	Moved(MessageLocation),
	/// The source disappeared and the server did not supply a destination UID.
	Unlocated,
}

#[derive(Clone, Copy)]
pub(crate) struct MessageFlags {
	pub(crate) read: bool,
	deleted: bool,
}

/// Performs commands on its own socket, leaving the notification session in IDLE.
/// Drop it after command cancellation or a failure that indicates connection loss.
pub(crate) struct Mailbox {
	protocol: Protocol,
	selected: Option<String>,
	supports_move: bool,
	utf8: bool,
}

impl Mailbox {
	pub(crate) async fn connect(settings: &Settings<'_>) -> Result<Self, Failure> {
		timeout(CONNECT_TIMEOUT, async {
			let mut protocol = Protocol::connect(settings).await?;
			let capabilities = protocol.capabilities().await?;
			let utf8 = active_rev2(&capabilities);
			Ok(Self {
				protocol,
				selected: None,
				supports_move: capabilities.contains(&Capability::Move) || utf8,
				utf8,
			})
		})
		.await
		.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn fetch_headers(&mut self, message: &MessageLocation) -> Result<Option<Vec<u8>>, Failure> {
		let names = TEXT_RULE_HEADERS.map(|name| AString::try_from(name).expect("valid header name"));
		let headers = Section::HeaderFields(None, Vec1::try_from(names.to_vec()).expect("nonempty header list"));
		timeout(COMMAND_TIMEOUT, self.fetch_body(message, Some(headers)))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn fetch_message(&mut self, message: &MessageLocation) -> Result<Option<Vec<u8>>, Failure> {
		timeout(BODY_TIMEOUT, self.fetch_body(message, None))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn flags(&mut self, message: &MessageLocation) -> Result<Option<MessageFlags>, Failure> {
		timeout(COMMAND_TIMEOUT, self.read_flags(message))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn mark_read(
		&mut self,
		message: &MessageLocation,
		is_marked: impl Fn() -> bool,
	) -> Result<bool, Failure> {
		timeout(COMMAND_TIMEOUT, self.apply_read(message, is_marked))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn move_message(
		&mut self,
		message: &MessageLocation,
		destination: &str,
		is_marked: impl Fn() -> bool,
	) -> Result<MoveResult, Failure> {
		timeout(COMMAND_TIMEOUT, self.apply_move(message, destination, is_marked))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	async fn mailbox_name(&mut self, folder: &str) -> Result<MailboxName<'static>, Failure> {
		if !self.utf8 && (!folder.is_ascii() || folder.contains('&')) {
			return list_mailboxes(&mut self.protocol, false)
				.await?
				.remove(folder)
				.ok_or(Failure::Mailbox);
		}
		MailboxName::try_from(folder.to_owned()).map_err(|_| Failure::Mailbox)
	}

	async fn select(&mut self, message: &MessageLocation) -> Result<bool, Failure> {
		if self.selected.as_deref() != Some(&message.folder) {
			let mailbox = self.mailbox_name(&message.folder).await?;
			self.selected = None;
			select_mailbox(&mut self.protocol, CommandBody::Select { mailbox }).await?;
			self.selected = Some(message.folder.clone());
		}
		Ok(self.protocol.uid_validity.map(NonZeroU32::get) == Some(message.uid_validity))
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Request one PEEK section and correlate its payload and flags by UID"
	)]
	async fn fetch_body(
		&mut self,
		message: &MessageLocation,
		section: Option<Section<'static>>,
	) -> Result<Option<Vec<u8>>, Failure> {
		if !self.select(message).await? {
			return Ok(None);
		}
		let headers_only = section.is_some();
		let fetch = uid_fetch(
			message.uid,
			vec![
				MessageDataItemName::Uid,
				MessageDataItemName::Flags,
				MessageDataItemName::BodyExt {
					section,
					partial: None,
					peek: true,
				},
			],
		)?;
		let mut data = None;
		let mut flags = None;
		self.protocol
			.command(fetch, Failure::FetchMessage, |event| {
				for item in fetch_items(event, message.uid) {
					match item {
						MessageDataItem::BodyExt {
							section: received,
							origin: None,
							data: body,
						} if matching_section(received.as_ref(), headers_only) => {
							data = body.into_option().map(|bytes| bytes.into_owned());
						}
						MessageDataItem::Flags(value) => flags = Some(MessageFlags::from(value)),
						_ => {}
					}
				}
			})
			.await?;
		match flags {
			Some(flags) if !flags.deleted => data.map(Some).ok_or(Failure::FetchMessage),
			_ => Ok(None),
		}
	}

	async fn read_flags(&mut self, message: &MessageLocation) -> Result<Option<MessageFlags>, Failure> {
		if !self.select(message).await? {
			return Ok(None);
		}
		let fetch = uid_fetch(message.uid, vec![MessageDataItemName::Uid, MessageDataItemName::Flags])?;
		self.request_flags(fetch, message.uid, Failure::FetchMessage).await
	}

	async fn request_flags(
		&mut self,
		command: CommandBody<'static>,
		uid: u32,
		rejected: Failure,
	) -> Result<Option<MessageFlags>, Failure> {
		let mut flags = None;
		self.protocol
			.command(command, rejected, |event| {
				for item in fetch_items(event, uid) {
					if let MessageDataItem::Flags(value) = item {
						flags = Some(MessageFlags::from(value));
					}
				}
			})
			.await?;
		Ok(flags.filter(|flags| !flags.deleted))
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Verify the current location, preserve flags and reconcile concurrent reads"
	)]
	async fn apply_read(&mut self, message: &MessageLocation, is_marked: impl Fn() -> bool) -> Result<bool, Failure> {
		let Some(current) = self.read_flags(message).await? else {
			return Ok(false);
		};
		if is_marked() {
			return Ok(false);
		}
		if current.read {
			return Ok(true);
		}
		let store = CommandBody::store(
			message.uid,
			StoreType::Add,
			StoreResponse::Answer,
			vec![Flag::Seen],
			true,
		)
		.map_err(|_| Failure::MarkRead)?;
		match self.request_flags(store, message.uid, Failure::MarkRead).await {
			Ok(Some(flags)) if flags.read => return Ok(true),
			Err(failure) if failure.connection_lost() => return Err(failure),
			_ => {}
		}
		match self.read_flags(message).await? {
			Some(flags) if flags.read => Ok(true),
			Some(_) => Err(Failure::MarkRead),
			None => Ok(false),
		}
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Validate source, execute one atomic move and handle possible outcomes"
	)]
	async fn apply_move(
		&mut self,
		message: &MessageLocation,
		destination: &str,
		is_marked: impl Fn() -> bool,
	) -> Result<MoveResult, Failure> {
		if self.read_flags(message).await?.is_none() || is_marked() {
			return Ok(MoveResult::Missing);
		}
		let destination = if destination.eq_ignore_ascii_case(INBOX) {
			INBOX
		} else {
			destination
		};
		if destination == message.folder {
			return Ok(MoveResult::Moved(message.clone()));
		}
		if !self.supports_move {
			return Err(Failure::MoveUnsupported);
		}
		let mailbox = self.mailbox_name(destination).await?;
		if is_marked() {
			return Ok(MoveResult::Missing);
		}
		let command = CommandBody::r#move(message.uid, mailbox, true).map_err(|_| Failure::MoveMessage)?;
		let mut moved = None;
		let result = self
			.protocol
			.command(command, Failure::MoveMessage, |event| {
				moved = copied_uid(event, message.uid).or(moved);
			})
			.await;
		if let Some((uid_validity, uid)) = moved {
			result?;
			return Ok(MoveResult::Moved(MessageLocation {
				folder: destination.to_owned(),
				uid_validity,
				uid,
			}));
		}
		if let Err(failure) = result
			&& failure.connection_lost()
		{
			return Err(failure);
		}
		if self.read_flags(message).await?.is_some() {
			return Err(Failure::MoveMessage);
		}
		Ok(if result.is_ok() {
			MoveResult::Unlocated
		} else {
			MoveResult::Missing
		})
	}
}

pub(crate) async fn inbox_snapshot(settings: &Settings<'_>) -> Result<InboxSnapshot, Failure> {
	let mut protocol = timeout(CONNECT_TIMEOUT, Protocol::connect(settings))
		.await
		.map_err(|_| Failure::Timeout)??;
	timeout(COMMAND_TIMEOUT, async {
		let examine = CommandBody::examine(INBOX).expect("INBOX is a valid mailbox name");
		let uid_validity = select_mailbox(&mut protocol, examine).await?;
		let uids = fetch_uids(&mut protocol).await?;
		Ok(InboxSnapshot { uid_validity, uids })
	})
	.await
	.map_err(|_| Failure::Timeout)?
}

fn uid_fetch(uid: u32, items: Vec<MessageDataItemName<'static>>) -> Result<CommandBody<'static>, Failure> {
	CommandBody::fetch(uid, items, true).map_err(|_| Failure::FetchMessage)
}

fn matching_section(section: Option<&Section<'_>>, headers_only: bool) -> bool {
	match section {
		None => !headers_only,
		Some(Section::HeaderFields(None, names)) if headers_only => TEXT_RULE_HEADERS.iter().all(|expected| {
			names
				.as_ref()
				.iter()
				.any(|name| name.as_ref().eq_ignore_ascii_case(expected.as_bytes()))
		}),
		_ => false,
	}
}

fn fetch_items(event: Event, uid: u32) -> Vec<MessageDataItem<'static>> {
	if let Event::DataReceived {
		data: Data::Fetch { items, .. },
	} = event
		&& items
			.as_ref()
			.iter()
			.any(|item| matches!(item, MessageDataItem::Uid(reported) if reported.get() == uid))
	{
		return items.into_inner();
	}
	Vec::new()
}

impl From<Vec<FlagFetch<'_>>> for MessageFlags {
	fn from(value: Vec<FlagFetch<'_>>) -> Self {
		Self {
			read: value.contains(&FlagFetch::Flag(Flag::Seen)),
			deleted: value.contains(&FlagFetch::Flag(Flag::Deleted)),
		}
	}
}

fn copied_uid(event: Event, uid: u32) -> Option<(u32, u32)> {
	let Event::StatusReceived { status } = event else {
		return None;
	};
	let Code::CopyUid {
		uid_validity,
		source,
		destination,
	} = status.code()?
	else {
		return None;
	};
	(single_uid(source) == Some(uid)).then_some((uid_validity.get(), single_uid(destination)?))
}

fn single_uid(set: &UidSet) -> Option<u32> {
	match set.0.as_ref() {
		[UidElement::Single(uid)] => Some(uid.get()),
		[UidElement::Range(first, last)] if first == last => Some(first.get()),
		_ => None,
	}
}
