use std::collections::{BTreeMap, HashSet};

use imap_next::{
	client::Event,
	imap_types::{
		fetch::MessageDataItem,
		flag::{Flag, FlagFetch},
		response::Data,
	},
};

#[derive(Default)]
pub(super) struct Inbox {
	messages: BTreeMap<u32, Message>,
	deleted: HashSet<u32>,
}

#[derive(Clone, Copy, Default, PartialEq)]
struct Message {
	uid: Option<u32>,
	deleted: Option<bool>,
}

impl Inbox {
	pub(super) fn observe(&mut self, event: &Event) -> bool {
		let Event::DataReceived { data } = event else {
			return false;
		};
		match data {
			Data::Fetch { seq, items } => self.update_flags(seq.get(), items.as_ref()),
			Data::Expunge(seq) => {
				self.expunge(seq.get());
				false
			}
			_ => false,
		}
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Keep the sequence and UID indexes synchronized as FETCH updates arrive"
	)]
	fn update_flags(&mut self, sequence: u32, items: &[MessageDataItem<'_>]) -> bool {
		let entry = self.messages.entry(sequence).or_default();
		let previous = *entry;
		for item in items {
			match item {
				MessageDataItem::Uid(uid) => entry.uid = Some(uid.get()),
				MessageDataItem::Flags(flags) => entry.deleted = Some(flags.contains(&FlagFetch::Flag(Flag::Deleted))),
				_ => {}
			}
		}
		if previous != *entry {
			if let Some(uid) = previous.uid {
				self.deleted.remove(&uid);
			}
			if let Some(uid) = entry.uid
				&& entry.deleted == Some(true)
			{
				self.deleted.insert(uid);
			}
		}
		entry.deleted != previous.deleted
	}

	fn expunge(&mut self, sequence: u32) {
		if let Some(uid) = self.messages.remove(&sequence).and_then(|entry| entry.uid) {
			self.deleted.remove(&uid);
		}
		// The remaining sequence numbers shift even when the expunged UID was unknown.
		let shifted = self.messages.split_off(&sequence);
		self.messages
			.extend(shifted.into_iter().map(|(seq, entry)| (seq - 1, entry)));
	}

	pub(super) fn is_marked(&self, uid: u32) -> bool {
		self.deleted.contains(&uid)
	}

	pub(super) fn eligible_uids(&self) -> Vec<u32> {
		let mut uids = self
			.messages
			.values()
			.filter(|entry| entry.deleted == Some(false))
			.filter_map(|entry| entry.uid)
			.collect::<Vec<_>>();
		uids.sort_unstable();
		uids.dedup();
		uids
	}
}
