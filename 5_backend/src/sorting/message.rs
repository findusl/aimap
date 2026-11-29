use std::{fmt::Write, sync::LazyLock};

use mail_parser::{Address, Message, MessageParser, MimeHeaders};
use regex::Regex;

use crate::rules::{Comparison, TextField};

static PARSER: LazyLock<MessageParser> = LazyLock::new(MessageParser::default);

#[derive(Default)]
pub(super) struct Headers {
	from: Vec<Sender>,
	pub(super) subject: Option<String>,
	pub(super) message_id: Option<String>,
}

struct Sender {
	name: Option<String>,
	address: Option<String>,
}

impl Headers {
	pub(super) fn parse(raw: &[u8]) -> Self {
		PARSER
			.parse_headers(raw)
			.as_ref()
			.map_or_else(Self::default, Self::from)
	}

	fn from(message: &Message<'_>) -> Self {
		let from = message.from().into_iter().flat_map(Address::iter).map(|sender| Sender {
			name: sender.name().map(str::to_owned),
			address: sender.address().map(str::to_owned),
		});
		Self {
			from: from.collect(),
			subject: message.subject().map(str::to_owned),
			message_id: message.message_id().filter(|id| !id.is_empty()).map(str::to_owned),
		}
	}

	pub(super) fn sender_address(&self) -> Option<&str> {
		self.from.iter().find_map(|sender| sender.address.as_deref())
	}

	pub(super) fn compare(&self, field: TextField, comparison: Comparison, value: &str) -> Result<bool, &'static str> {
		Ok(match comparison {
			Comparison::Contains => self.matches(field, |text| text.contains(value)),
			Comparison::StartsWith => self.matches(field, |text| text.starts_with(value)),
			Comparison::EndsWith => self.matches(field, |text| text.ends_with(value)),
			Comparison::MatchesRegex => {
				let regex = Regex::new(value).map_err(|_| "Could not compile the saved regular expression.")?;
				self.matches(field, |text| regex.is_match(text))
			}
		})
	}

	fn matches(&self, field: TextField, matches: impl Fn(&str) -> bool) -> bool {
		match field {
			TextField::SenderName => self
				.from
				.iter()
				.filter_map(|sender| sender.name.as_deref())
				.any(matches),
			TextField::SenderAddress => self
				.from
				.iter()
				.filter_map(|sender| sender.address.as_deref())
				.any(matches),
			TextField::Subject => self.subject.as_deref().is_some_and(matches),
		}
	}
}

pub(super) struct Email {
	pub(super) headers: Headers,
	pub(super) state: String,
}

impl Email {
	pub(super) fn parse(raw: &[u8]) -> Result<Self, &'static str> {
		let message = PARSER
			.parse(raw)
			.ok_or("Could not decode the email for the AI decision.")?;
		let headers = Headers::from(&message);
		let mut state = String::new();
		for (field, addresses) in [("From", message.from()), ("To", message.to()), ("Cc", message.cc())] {
			append_addresses(&mut state, field, addresses);
		}
		let date = message.date().map(|date| date.to_rfc3339());
		append_header(&mut state, "Date", date.as_deref());
		append_header(&mut state, "Subject", headers.subject.as_deref());
		append_body(&mut state, &message);
		Ok(Self { headers, state })
	}
}

fn append_header(state: &mut String, field: &str, value: Option<&str>) {
	if let Some(value) = value {
		writeln!(state, "{field}: {value}").expect("writing to a String cannot fail");
	}
}

fn append_addresses(state: &mut String, field: &str, addresses: Option<&Address<'_>>) {
	for address in addresses.into_iter().flat_map(Address::iter) {
		let name = address.name().unwrap_or_default();
		let email = address.address().unwrap_or_default();
		writeln!(state, "{field}: {name} <{email}>").expect("writing to a String cannot fail");
	}
}

fn append_body(state: &mut String, message: &Message<'_>) {
	for index in 0..message.text_body_count() {
		let part = message
			.text_part(index as u32)
			.expect("body list refers to a message part");
		if part
			.content_disposition()
			.is_some_and(|disposition| disposition.is_attachment())
		{
			continue;
		}
		if let Some(body) = message.body_text(index) {
			state.push('\n');
			state.push_str(&body);
		}
	}
}
