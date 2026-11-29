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
use mail_parser::MessageParser;
use serde::{Deserialize, Serialize};
use tokio::time::timeout;

use super::{
	COMMAND_TIMEOUT, CONNECT_TIMEOUT, Failure, INBOX, InboxSnapshot, Settings, active_rev2, fetch_uids,
	folders::list_mailboxes, protocol::Protocol, select_mailbox,
};

const BODY_TIMEOUT: Duration = Duration::from_secs(60);
const RULE_HEADERS: [&str; 3] = ["From", "Subject", "Message-ID"];
const ID_HEADER: [&str; 1] = ["Message-ID"];

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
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
	AlreadyThere,
	Moved(MessageLocation),
	/// The source disappeared and the server did not supply a destination UID.
	Unlocated,
	/// The source disappeared while the server was refusing the move.
	SourceDisappeared,
}

#[derive(Debug, Eq, PartialEq)]
pub(crate) enum ReadResult {
	Missing,
	AlreadyRead,
	MarkedRead,
}

#[derive(Debug, Eq, PartialEq)]
pub(crate) struct ActionFailure {
	pub(crate) failure: Failure,
	pub(crate) attempted: bool,
}

#[derive(Clone, Copy)]
pub(crate) struct MessageFlags {
	pub(crate) read: bool,
	pub(crate) deleted: bool,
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
		timeout(
			COMMAND_TIMEOUT,
			self.fetch_body(message, Some(header_fields(&RULE_HEADERS))),
		)
		.await
		.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn fetch_message(&mut self, message: &MessageLocation) -> Result<Option<Vec<u8>>, Failure> {
		timeout(BODY_TIMEOUT, self.fetch_body(message, None))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn flags(&mut self, message: &MessageLocation) -> Result<Option<MessageFlags>, Failure> {
		Ok(self.message_flags(message).await?.filter(|flags| !flags.deleted))
	}

	pub(crate) async fn message_flags(&mut self, message: &MessageLocation) -> Result<Option<MessageFlags>, Failure> {
		timeout(COMMAND_TIMEOUT, self.read_flags(message))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn mark_read(
		&mut self,
		message: &MessageLocation,
		is_marked: impl Fn() -> bool,
	) -> Result<ReadResult, ActionFailure> {
		let mut attempted = false;
		timeout(COMMAND_TIMEOUT, self.apply_read(message, is_marked, &mut attempted))
			.await
			.unwrap_or(Err(Failure::Timeout))
			.map_err(|failure| ActionFailure { failure, attempted })
	}

	pub(crate) async fn contains_message_id(&mut self, folder: &str, id: &str) -> Result<bool, Failure> {
		timeout(COMMAND_TIMEOUT, self.find_message_id(folder, id))
			.await
			.map_err(|_| Failure::Timeout)?
	}

	pub(crate) async fn move_message(
		&mut self,
		message: &MessageLocation,
		destination: &str,
		is_marked: impl Fn() -> bool,
	) -> Result<MoveResult, ActionFailure> {
		let mut attempted = false;
		timeout(
			COMMAND_TIMEOUT,
			self.apply_move(message, destination, is_marked, &mut attempted),
		)
		.await
		.unwrap_or(Err(Failure::Timeout))
		.map_err(|failure| ActionFailure { failure, attempted })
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
		Ok(self.select_folder(&message.folder).await? == message.uid_validity)
	}

	async fn select_folder(&mut self, folder: &str) -> Result<u32, Failure> {
		if self.selected.as_deref() != Some(folder) {
			let mailbox = self.mailbox_name(folder).await?;
			self.selected = None;
			select_mailbox(&mut self.protocol, CommandBody::Select { mailbox }).await?;
			self.selected = Some(folder.to_owned());
		}
		self.protocol
			.uid_validity
			.map(NonZeroU32::get)
			.ok_or(Failure::InboxIdentity)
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
		let fetch = uid_fetch(
			message.uid,
			vec![
				MessageDataItemName::Uid,
				MessageDataItemName::Flags,
				MessageDataItemName::BodyExt {
					section: section.clone(),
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
						} if matching_section(received.as_ref(), section.as_ref()) => {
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

	#[expect(
		clippy::too_many_lines,
		reason = "Match exact Message-IDs from the requested destination header section"
	)]
	async fn find_message_id(&mut self, folder: &str, id: &str) -> Result<bool, Failure> {
		let validity = self.select_folder(folder).await?;
		let section = header_fields(&ID_HEADER);
		let fetch = CommandBody::fetch(
			"1:*",
			vec![
				MessageDataItemName::Uid,
				MessageDataItemName::BodyExt {
					section: Some(section.clone()),
					partial: None,
					peek: true,
				},
			],
			true,
		)
		.expect("valid UID range");
		let parser = MessageParser::default();
		let mut candidates = Vec::new();
		self.protocol
			.command(fetch, Failure::FetchMessage, |event| {
				let Event::DataReceived {
					data: Data::Fetch { items, .. },
				} = event
				else {
					return;
				};
				let mut uid = None;
				let mut matched = false;
				for item in items.into_inner() {
					match item {
						MessageDataItem::Uid(value) => uid = Some(value.get()),
						MessageDataItem::BodyExt {
							section: received,
							origin: None,
							data,
						} if matching_section(received.as_ref(), Some(&section)) => {
							matched = data
								.into_option()
								.and_then(|body| {
									parser
										.parse_headers(body.as_ref())
										.map(|headers| headers.message_id() == Some(id))
								})
								.unwrap_or(false);
						}
						_ => {}
					}
				}
				if matched && let Some(uid) = uid {
					candidates.push(uid);
				}
			})
			.await?;
		for uid in candidates {
			let candidate = MessageLocation {
				folder: folder.to_owned(),
				uid_validity: validity,
				uid,
			};
			if self.read_flags(&candidate).await?.is_some_and(|flags| !flags.deleted) {
				return Ok(true);
			}
		}
		Ok(false)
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
		Ok(flags)
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Verify the current location, preserve flags and reconcile concurrent reads"
	)]
	async fn apply_read(
		&mut self,
		message: &MessageLocation,
		is_marked: impl Fn() -> bool,
		attempted: &mut bool,
	) -> Result<ReadResult, Failure> {
		let Some(current) = self.read_flags(message).await?.filter(|flags| !flags.deleted) else {
			return Ok(ReadResult::Missing);
		};
		if is_marked() {
			return Ok(ReadResult::Missing);
		}
		if current.read {
			return Ok(ReadResult::AlreadyRead);
		}
		let store = CommandBody::store(
			message.uid,
			StoreType::Add,
			StoreResponse::Answer,
			vec![Flag::Seen],
			true,
		)
		.map_err(|_| Failure::MarkRead)?;
		*attempted = true;
		let accepted = match self.request_flags(store, message.uid, Failure::MarkRead).await {
			Ok(Some(flags)) if flags.read => return Ok(ReadResult::MarkedRead),
			Err(failure) if failure.connection_lost() => return Err(failure),
			result => result.is_ok(),
		};
		match self.read_flags(message).await?.filter(|flags| !flags.deleted) {
			Some(flags) if flags.read => Ok(if accepted {
				ReadResult::MarkedRead
			} else {
				ReadResult::AlreadyRead
			}),
			Some(_) if accepted => Err(Failure::ReadFlagUnchanged),
			Some(_) => Err(Failure::MarkRead),
			None => Err(Failure::MessageDisappeared),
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
		attempted: &mut bool,
	) -> Result<MoveResult, Failure> {
		if self.read_flags(message).await?.is_none_or(|flags| flags.deleted) || is_marked() {
			return Ok(MoveResult::Missing);
		}
		let destination = if destination.eq_ignore_ascii_case(INBOX) {
			INBOX
		} else {
			destination
		};
		if destination == message.folder {
			return Ok(MoveResult::AlreadyThere);
		}
		if !self.supports_move {
			// Native MOVE is required. An unsupported action fails without changing the mailbox.
			*attempted = true;
			return Err(Failure::MoveUnsupported);
		}
		let mailbox = self.mailbox_name(destination).await?;
		if is_marked() {
			return Ok(MoveResult::Missing);
		}
		let command = CommandBody::r#move(message.uid, mailbox, true).map_err(|_| Failure::MoveMessage)?;
		let mut moved = None;
		*attempted = true;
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
		if self.read_flags(message).await?.is_some_and(|flags| !flags.deleted) {
			return Err(if result.is_ok() {
				Failure::MoveNotApplied
			} else {
				Failure::MoveMessage
			});
		}
		Ok(if result.is_ok() {
			MoveResult::Unlocated
		} else {
			MoveResult::SourceDisappeared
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

fn header_fields(names: &[&'static str]) -> Section<'static> {
	let names = names
		.iter()
		.map(|name| AString::try_from(*name).expect("valid header name"))
		.collect::<Vec<_>>();
	Section::HeaderFields(None, Vec1::try_from(names).expect("nonempty header list"))
}

fn matching_section(section: Option<&Section<'_>>, expected: Option<&Section<'_>>) -> bool {
	match (section, expected) {
		(None, None) => true,
		(Some(Section::HeaderFields(None, names)), Some(Section::HeaderFields(None, expected))) => {
			let names = names.as_ref();
			let expected = expected.as_ref();
			names.len() == expected.len()
				&& expected.iter().all(|expected| {
					names
						.iter()
						.any(|name| name.as_ref().eq_ignore_ascii_case(expected.as_ref()))
				})
		}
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
