use std::{
	collections::{BTreeMap, BTreeSet},
	num::NonZeroU32,
	sync::Arc,
};

use chrono::{DateTime, FixedOffset, Utc};
use mail_parser::MessageParser;
use serde::{Deserialize, Serialize};

pub const MAX_MESSAGE_SIZE: usize = 100 * 1024 * 1024;
pub const SEEN: &str = "\\Seen";
pub const DELETED: &str = "\\Deleted";
pub const FLAGS: &str = "(\\Answered \\Flagged \\Deleted \\Seen \\Draft)";
pub type Flags = BTreeSet<String>;

#[derive(Clone)]
pub struct Message {
	pub uid: u32,
	pub raw: Arc<Vec<u8>>,
	pub id: Option<String>,
	pub flags: Flags,
	pub date: DateTime<FixedOffset>,
}

impl Message {
	pub fn new(raw: Vec<u8>, flags: Flags, date: DateTime<FixedOffset>) -> Self {
		let id = MessageParser::default()
			.parse_headers(&raw)
			.and_then(|mail| mail.message_id().map(str::to_owned));
		Self {
			uid: 0,
			raw: Arc::new(raw),
			id,
			flags,
			date,
		}
	}
}

pub struct Folder {
	pub messages: Vec<Message>,
	pub next_uid: u32,
	pub selectable: bool,
}

impl Folder {
	pub fn append(&mut self, mut message: Message) -> u32 {
		let uid = self.next_uid;
		self.next_uid += 1;
		message.uid = uid;
		self.messages.push(message);
		uid
	}

	pub fn remove(&mut self, uids: &[u32]) {
		self.messages.retain(|message| !uids.contains(&message.uid));
	}
}

#[derive(Clone, Copy, Ord, PartialOrd, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
	Flags,
	Move,
	Read,
}

pub struct Mailbox {
	default_uid_validity: NonZeroU32,
	folder_uid_validity: BTreeMap<String, NonZeroU32>,
	pub folders: BTreeMap<String, Folder>,
	pub subscribed: BTreeSet<String>,
	delivered: BTreeSet<String>,
	refusals: BTreeSet<(String, Action)>,
	read_before_refusal: BTreeSet<String>,
	deleted_after_body: BTreeSet<String>,
	unread_during_store: BTreeMap<String, bool>,
	remove_during_store: BTreeSet<String>,
	move_during_move: BTreeMap<String, String>,
	rejections: BTreeMap<(String, Action), Vec<Vec<String>>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Delivery {
	pub id: String,
	subject: String,
	sender_name: Option<String>,
	sender_address: Option<String>,
	body: Option<String>,
	folder: Option<String>,
	read: Option<bool>,
	deleted: Option<bool>,
	size_bytes: Option<usize>,
	#[serde(default)]
	pad_with_attachment: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredMessage<'a> {
	pub folder: &'a str,
	pub read: bool,
	pub deleted: bool,
	pub size_bytes: usize,
}

impl Mailbox {
	pub fn new(default_uid_validity: NonZeroU32, folder_uid_validity: BTreeMap<String, NonZeroU32>) -> Self {
		let mut mailbox = Self {
			default_uid_validity,
			folder_uid_validity,
			folders: BTreeMap::new(),
			subscribed: BTreeSet::new(),
			delivered: BTreeSet::new(),
			refusals: BTreeSet::new(),
			read_before_refusal: BTreeSet::new(),
			deleted_after_body: BTreeSet::new(),
			unread_during_store: BTreeMap::new(),
			remove_during_store: BTreeSet::new(),
			move_during_move: BTreeMap::new(),
			rejections: BTreeMap::new(),
		};
		mailbox.add_folder("INBOX");
		mailbox
	}

	pub fn uid_validity(&self, folder: &str) -> NonZeroU32 {
		self.folder_uid_validity
			.get(folder)
			.copied()
			.unwrap_or(self.default_uid_validity)
	}

	pub fn add_folder(&mut self, path: &str) {
		let mut prefix = path;
		loop {
			let selectable = path == prefix;
			let folder = self.folders.entry(prefix.to_owned()).or_insert_with(|| Folder {
				messages: Vec::new(),
				next_uid: 1,
				selectable,
			});
			if selectable {
				folder.selectable = true;
			}
			match prefix.rsplit_once('/') {
				Some((parent, _)) if !parent.is_empty() => prefix = parent,
				_ => break,
			}
		}
	}

	pub fn deliver(&mut self, messages: Vec<Delivery>) -> Result<Vec<String>, String> {
		let mut new_ids = BTreeSet::new();
		let mut prepared = Vec::with_capacity(messages.len());
		for delivery in messages {
			if self.delivered.contains(&delivery.id) || !new_ids.insert(delivery.id.clone()) {
				return Err(format!("Message ID already delivered: {}", delivery.id));
			}
			let folder = delivery.folder.as_deref().unwrap_or("INBOX");
			if !self.folders.get(folder).is_some_and(|folder| folder.selectable) {
				return Err(format!("Unknown mailbox {folder}"));
			}
			let message = delivery.encode()?;
			prepared.push((delivery.id, folder.to_owned(), message));
		}
		let ids = prepared
			.into_iter()
			.map(|(id, folder, message)| {
				self.folders.get_mut(&folder).unwrap().append(message);
				id
			})
			.collect();
		self.delivered.append(&mut new_ids);
		Ok(ids)
	}

	pub fn inspect<'a>(&'a self, ids: &[String]) -> BTreeMap<&'a str, Vec<StoredMessage<'a>>> {
		let ids: BTreeSet<&str> = ids.iter().map(String::as_str).collect();
		let mut locations = BTreeMap::<_, Vec<_>>::new();
		for (path, folder) in &self.folders {
			for message in &folder.messages {
				if let Some(id) = message.id.as_deref().filter(|id| ids.contains(id)) {
					locations.entry(id).or_default().push(StoredMessage {
						folder: path,
						read: message.flags.contains(SEEN),
						deleted: message.flags.contains(DELETED),
						size_bytes: message.raw.len(),
					});
				}
			}
		}
		locations
	}

	fn locate(&self, id: &str) -> Result<(String, usize), String> {
		let mut locations = self.folders.iter().flat_map(|(path, folder)| {
			folder
				.messages
				.iter()
				.enumerate()
				.filter_map(move |(index, message)| (message.id.as_deref() == Some(id)).then_some((path, index)))
		});
		match (locations.next(), locations.next()) {
			(Some((path, index)), None) => Ok((path.clone(), index)),
			_ => Err(format!("Expected one copy of {id}")),
		}
	}

	pub fn set_read(&mut self, id: &str, read: bool) -> Result<(), String> {
		self.set_flag(id, SEEN, read)
	}

	pub fn set_deleted(&mut self, id: &str, deleted: bool) -> Result<(), String> {
		self.set_flag(id, DELETED, deleted)
	}

	fn set_flag(&mut self, id: &str, flag: &str, enabled: bool) -> Result<(), String> {
		let (path, index) = self.locate(id)?;
		let flags = &mut self.folders.get_mut(&path).unwrap().messages[index].flags;
		if enabled {
			flags.insert(flag.to_owned());
		} else {
			flags.remove(flag);
		}
		Ok(())
	}

	pub fn schedule_deleted_after_body(&mut self, id: String) {
		self.deleted_after_body.insert(id);
	}

	pub fn take_deleted_after_body(&mut self, message: &Message) -> bool {
		message.id.as_ref().is_some_and(|id| self.deleted_after_body.remove(id))
	}

	pub fn move_message(&mut self, id: &str, target: &str) -> Result<(), String> {
		let (path, index) = self.locate(id)?;
		if !self.folders.get(target).is_some_and(|folder| folder.selectable) {
			return Err(format!("Unknown mailbox {target}"));
		}
		if path != target {
			let message = self.folders.get_mut(&path).unwrap().messages.remove(index);
			self.folders.get_mut(target).unwrap().append(message);
		}
		Ok(())
	}

	pub fn schedule_move_during_move(&mut self, id: String, folder: String) -> Result<(), String> {
		if !self.folders.get(&folder).is_some_and(|folder| folder.selectable) {
			return Err(format!("Unknown mailbox {folder}"));
		}
		self.move_during_move.insert(id, folder);
		Ok(())
	}

	pub fn move_during_move(&mut self, message: &Message) -> bool {
		let Some(id) = message.id.as_deref() else { return false };
		let Some(folder) = self.move_during_move.remove(id) else {
			return false;
		};
		self.move_message(id, &folder).is_ok()
	}

	pub fn remove(&mut self, id: &str) -> Result<(), String> {
		let (path, index) = self.locate(id)?;
		self.folders.get_mut(&path).unwrap().messages.remove(index);
		Ok(())
	}

	pub fn reject(&mut self, id: String, action: Action, reject: bool) {
		if reject {
			self.refusals.insert((id, action));
		} else {
			self.refusals.remove(&(id, action));
		}
	}

	pub fn rejections(&self, id: String, action: Action) -> &[Vec<String>] {
		self.rejections.get(&(id, action)).map_or(&[], Vec::as_slice)
	}

	pub fn schedule_read_before_refusal(&mut self, id: String) {
		self.read_before_refusal.insert(id);
	}

	pub fn take_read_before_refusal(&mut self, message: &Message) -> bool {
		let Some(id) = message.id.as_ref().filter(|id| self.read_before_refusal.remove(*id)) else {
			return false;
		};
		self.record_rejection((id.clone(), Action::Read));
		true
	}

	pub fn schedule_remove_during_store(&mut self, id: String) {
		self.remove_during_store.insert(id);
	}

	pub fn remove_during_store(&mut self, message: &Message) -> bool {
		let Some(id) = message.id.as_ref().filter(|id| self.remove_during_store.remove(*id)) else {
			return false;
		};
		let Ok((folder, index)) = self.locate(id) else {
			return false;
		};
		self.folders.get_mut(&folder).unwrap().messages.remove(index);
		self.rejections
			.entry((id.clone(), Action::Read))
			.or_default()
			.push(vec![folder]);
		true
	}

	pub fn schedule_unread_during_store(&mut self, id: String) {
		self.unread_during_store.insert(id, false);
	}

	pub fn take_unread_during_store(&mut self, message: &Message) -> bool {
		let Some(applied) = message.id.as_ref().and_then(|id| self.unread_during_store.get_mut(id)) else {
			return false;
		};
		!std::mem::replace(applied, true)
	}

	pub fn cleared_read_during_store(&self, id: &str) -> bool {
		self.unread_during_store.get(id) == Some(&true)
	}

	pub fn refuses(&mut self, message: &Message, action: Action) -> bool {
		let Some(id) = message.id.as_ref() else {
			return false;
		};
		let key = (id.clone(), action);
		if !self.refusals.contains(&key) {
			return false;
		}
		self.record_rejection(key);
		true
	}

	fn record_rejection(&mut self, key: (String, Action)) {
		let id = &key.0;
		let mut locations = self.inspect(std::slice::from_ref(id));
		let folders = locations
			.remove(id.as_str())
			.unwrap_or_default()
			.into_iter()
			.map(|copy| copy.folder.to_owned())
			.collect();
		self.rejections.entry(key).or_default().push(folders);
	}
}

impl Delivery {
	fn encode(&self) -> Result<Message, String> {
		let name = self
			.sender_name
			.as_deref()
			.unwrap_or("Sender")
			.replace('\\', "\\\\")
			.replace('"', "\\\"");
		let address = self.sender_address.as_deref().unwrap_or("sender@example.test");
		if [&*self.id, &*name, address, &*self.subject]
			.iter()
			.any(|value| value.contains(['\r', '\n']))
		{
			return Err("Message headers must be on a single line".to_owned());
		}
		let date = Utc::now().fixed_offset();
		let mut raw = format!(
			"Message-ID: <{}>\r\nDate: {}\r\nFrom: \"{name}\" <{address}>\r\nTo: inbox@example.test\r\nSubject: {}\r\n",
			self.id,
			date.to_rfc2822(),
			self.subject,
		)
		.into_bytes();
		let text_part = b"Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n";
		let body = self.body.as_deref().unwrap_or("Test message").as_bytes();
		let ending: &[u8] = if self.pad_with_attachment {
			if self.size_bytes.is_none() {
				return Err("Attachment padding requires a message size".to_owned());
			}
			raw.extend_from_slice(b"MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=\"fixture-attachment\"\r\n\r\n--fixture-attachment\r\n");
			raw.extend_from_slice(text_part);
			raw.extend_from_slice(body);
			raw.extend_from_slice(b"\r\n--fixture-attachment\r\nContent-Type: text/csv; name=\"data.csv\"\r\nContent-Transfer-Encoding: 7bit\r\nContent-Disposition: attachment; filename=\"data.csv\"\r\n\r\nvalue\r\n");
			b"\r\n--fixture-attachment--\r\n"
		} else {
			raw.extend_from_slice(text_part);
			b"\r\n"
		};
		if let Some(size) = self.size_bytes {
			let length = size
				.checked_sub(raw.len() + ending.len())
				.ok_or("Message size is too small for its headers and MIME parts")?;
			if size > MAX_MESSAGE_SIZE {
				return Err("Message exceeds the 100 MiB limit".to_owned());
			}
			raw.reserve_exact(length + ending.len());
			let mut line = [b'x'; 80];
			line[78..].copy_from_slice(b"\r\n");
			for _ in 0..length / line.len() {
				raw.extend_from_slice(&line);
			}
			raw.resize(raw.len() + length % line.len(), b'x');
		} else {
			raw.extend_from_slice(body);
		}
		raw.extend_from_slice(ending);
		let flags = [(self.read, SEEN), (self.deleted, DELETED)]
			.into_iter()
			.filter(|(enabled, _)| enabled.unwrap_or(false))
			.map(|(_, flag)| flag.to_owned())
			.collect();
		let mut message = Message::new(raw, flags, date);
		message.id = Some(self.id.clone());
		Ok(message)
	}
}
