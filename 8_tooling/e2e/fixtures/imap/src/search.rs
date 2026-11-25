use std::{cell::OnceCell, num::NonZeroU32};

use chrono::NaiveDate;
use imap_next::imap_types::{
	search::SearchKey,
	sequence::{Sequence, SequenceSet},
};
use mail_parser::MessageParser;

use crate::{
	fetch::body_offset,
	mailbox::{Folder, Message},
};

pub fn contains(set: &SequenceSet, value: u32, largest: u32) -> bool {
	let Some(largest) = NonZeroU32::new(largest) else {
		return false;
	};
	set.0.as_ref().iter().any(|sequence| match sequence {
		Sequence::Single(n) => n.expand(largest).get() == value,
		Sequence::Range(a, b) => {
			let (a, b) = (a.expand(largest).get(), b.expand(largest).get());
			(a.min(b)..=a.max(b)).contains(&value)
		}
	})
}

pub fn select(
	folder: &Folder,
	known: &[(u32, crate::mailbox::Flags)],
	set: &SequenceSet,
	uid: bool,
) -> Vec<(usize, Message)> {
	let largest = if uid {
		folder.messages.last().map_or(0, |message| message.uid)
	} else {
		known.len() as u32
	};
	let mut known = known.iter().enumerate().peekable();
	let mut matches = Vec::new();
	for message in &folder.messages {
		while known.peek().is_some_and(|(_, (uid, _))| *uid < message.uid) {
			known.next();
		}
		let Some(&(index, (known_uid, _))) = known.peek() else {
			break;
		};
		if *known_uid == message.uid {
			let sequence = index + 1;
			let value = if uid { message.uid } else { sequence as u32 };
			if contains(set, value, largest) {
				matches.push((sequence, message.clone()));
			}
		}
	}
	matches
}

pub fn matches(message: &Message, sequence: u32, folder: &Folder, criteria: &[SearchKey<'_>]) -> bool {
	let search = Search {
		message,
		sequence,
		folder,
		headers: OnceCell::new(),
	};
	criteria.iter().all(|key| search.matches(key))
}

struct Search<'a> {
	message: &'a Message,
	sequence: u32,
	folder: &'a Folder,
	headers: OnceCell<Option<mail_parser::Message<'a>>>,
}

impl Search<'_> {
	fn headers(&self) -> Option<&mail_parser::Message<'_>> {
		self.headers
			.get_or_init(|| MessageParser::default().parse_headers(self.message.raw.as_slice()))
			.as_ref()
	}

	fn flag(&self, name: &str) -> bool {
		self.message.flags.iter().any(|flag| flag.eq_ignore_ascii_case(name))
	}

	fn header(&self, name: &[u8], value: &[u8]) -> bool {
		self.headers().is_some_and(|mail| {
			mail.headers_raw().any(|(field, contents)| {
				field.as_bytes().eq_ignore_ascii_case(name) && includes(contents.as_bytes(), value)
			})
		})
	}

	fn sent_date(&self) -> Option<NaiveDate> {
		let date = self.headers()?.date()?;
		NaiveDate::from_ymd_opt(date.year.into(), date.month.into(), date.day.into())
	}

	fn matches(&self, key: &SearchKey<'_>) -> bool {
		use SearchKey::*;
		let date = self.message.date.date_naive();
		match key {
			All | Old => true,
			Recent | New => false,
			And(keys) => keys.as_ref().iter().all(|key| self.matches(key)),
			Or(first, second) => self.matches(first) || self.matches(second),
			Not(key) => !self.matches(key),
			SequenceSet(set) => contains(set, self.sequence, self.folder.messages.len() as u32),
			Uid(set) => contains(
				set,
				self.message.uid,
				self.folder.messages.last().map_or(0, |message| message.uid),
			),
			Answered => self.flag("\\Answered"),
			Unanswered => !self.flag("\\Answered"),
			Deleted => self.flag("\\Deleted"),
			Undeleted => !self.flag("\\Deleted"),
			Draft => self.flag("\\Draft"),
			Undraft => !self.flag("\\Draft"),
			Flagged => self.flag("\\Flagged"),
			Unflagged => !self.flag("\\Flagged"),
			Seen => self.flag("\\Seen"),
			Unseen => !self.flag("\\Seen"),
			Keyword(flag) => self.flag(flag.as_ref()),
			Unkeyword(flag) => !self.flag(flag.as_ref()),
			Larger(size) => self.message.raw.len() > *size as usize,
			Smaller(size) => self.message.raw.len() < *size as usize,
			Before(day) => date < *day.as_ref(),
			On(day) => date == *day.as_ref(),
			Since(day) => date >= *day.as_ref(),
			SentBefore(day) => self.sent_date().is_some_and(|date| date < *day.as_ref()),
			SentOn(day) => self.sent_date() == Some(*day.as_ref()),
			SentSince(day) => self.sent_date().is_some_and(|date| date >= *day.as_ref()),
			Header(name, value) => self.header(name.as_ref(), value.as_ref()),
			Bcc(value) => self.header(b"Bcc", value.as_ref()),
			Cc(value) => self.header(b"Cc", value.as_ref()),
			From(value) => self.header(b"From", value.as_ref()),
			Subject(value) => self.header(b"Subject", value.as_ref()),
			To(value) => self.header(b"To", value.as_ref()),
			Text(value) => includes(&self.message.raw, value.as_ref()),
			Body(value) => {
				let offset = body_offset(self.headers(), self.message.raw.len());
				includes(&self.message.raw[offset..], value.as_ref())
			}
		}
	}
}

fn includes(contents: &[u8], pattern: &[u8]) -> bool {
	pattern.is_empty()
		|| contents
			.windows(pattern.len())
			.any(|part| part.eq_ignore_ascii_case(pattern))
}
