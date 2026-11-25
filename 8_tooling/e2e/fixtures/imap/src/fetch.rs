use std::{borrow::Cow, ops::Range, sync::Arc};

use imap_next::imap_types::fetch::{Macro, MacroOrMessageDataItemNames, MessageDataItemName as Item, Part, Section};
use mail_parser::{Address, ContentType, MessageParser, MimeHeaders};

use crate::mailbox::Message;

pub enum Frame {
	Text(String),
	Raw(Arc<Vec<u8>>, Range<usize>),
}

#[derive(Default)]
pub struct Response(pub Vec<Frame>);

impl Response {
	pub fn text(&mut self, text: impl AsRef<str>) {
		let text = text.as_ref();
		match self.0.last_mut() {
			Some(Frame::Text(pending)) => pending.push_str(text),
			_ => self.0.push(Frame::Text(text.to_owned())),
		}
	}

	fn section(&mut self, name: &str, raw: &Arc<Vec<u8>>, range: Range<usize>) {
		self.text(format!("{name} {{{}}}\r\n", range.len()));
		self.0.push(Frame::Raw(raw.clone(), range));
	}
}

pub fn quoted(value: &str) -> String {
	if !value.is_ascii() || value.contains(['\r', '\n']) {
		return format!("{{{}}}\r\n{value}", value.len());
	}
	format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

fn nstring(value: Option<&str>) -> String {
	value.map_or_else(|| "NIL".to_owned(), quoted)
}

fn addresses(value: Option<&Address<'_>>) -> String {
	let Some(value) = value else {
		return "NIL".to_owned();
	};
	let values: Vec<_> = value
		.iter()
		.map(|address| {
			let (mailbox, host) = address
				.address
				.as_deref()
				.unwrap_or_default()
				.rsplit_once('@')
				.unwrap_or(("", ""));
			format!(
				"({} NIL {} {})",
				nstring(address.name.as_deref()),
				nstring(Some(mailbox)),
				nstring(Some(host))
			)
		})
		.collect();
	if values.is_empty() {
		"NIL".to_owned()
	} else {
		format!("({})", values.join(""))
	}
}

fn envelope(mail: Option<&mail_parser::Message<'_>>) -> String {
	let Some(mail) = mail else {
		return "(NIL NIL NIL NIL NIL NIL NIL NIL NIL NIL)".to_owned();
	};
	let reference = |id: Option<&str>| nstring(id.map(|id| format!("<{id}>")).as_deref());
	let date = mail.date().map(|date| date.to_rfc822());
	let from = mail.from();
	format!(
		"({} {} {} {} {} {} {} {} {} {})",
		nstring(date.as_deref()),
		nstring(mail.subject()),
		addresses(from),
		addresses(mail.sender().or(from)),
		addresses(mail.reply_to().or(from)),
		addresses(mail.to()),
		addresses(mail.cc()),
		addresses(mail.bcc()),
		reference(mail.in_reply_to().as_text()),
		reference(mail.message_id())
	)
}

pub fn items(request: MacroOrMessageDataItemNames<'_>, uid: bool) -> Vec<Item<'_>> {
	let mut items = match request {
		MacroOrMessageDataItemNames::MessageDataItemNames(items) => items,
		MacroOrMessageDataItemNames::Macro(mac) => {
			let mut items = vec![Item::Flags, Item::InternalDate, Item::Rfc822Size];
			if mac != Macro::Fast {
				items.push(Item::Envelope);
			}
			if mac == Macro::Full {
				items.push(Item::Body);
			}
			items
		}
	};
	if uid && !items.contains(&Item::Uid) {
		items.push(Item::Uid);
	}
	items
}

pub fn sets_read(items: &[Item<'_>]) -> bool {
	items.iter().any(|item| {
		matches!(
			item,
			Item::Rfc822 | Item::Rfc822Text | Item::BodyExt { peek: false, .. }
		)
	})
}

pub fn flag_data(response: &mut Response, sequence: usize, uid: u32, flags: &crate::mailbox::Flags) {
	response.text(format!(
		"* {sequence} FETCH (UID {uid} FLAGS ({}))\r\n",
		flag_list(flags)
	));
}

fn flag_list(flags: &crate::mailbox::Flags) -> String {
	flags.iter().map(String::as_str).collect::<Vec<_>>().join(" ")
}

pub fn supported_item(item: &Item<'_>) -> bool {
	matches!(
		item,
		Item::Uid
			| Item::Flags
			| Item::Rfc822Size
			| Item::InternalDate
			| Item::Envelope
			| Item::Body
			| Item::BodyStructure
			| Item::Rfc822
			| Item::Rfc822Header
			| Item::Rfc822Text
			| Item::BodyExt { .. }
	)
}

pub fn supports_shape(message: &Message, items: &[Item<'_>]) -> bool {
	let needs_single_part_metadata = items.iter().any(|item| {
		matches!(
			item,
			Item::Body
				| Item::BodyStructure
				| Item::BodyExt {
					section: Some(
						Section::Part(_)
							| Section::Mime(_) | Section::Text(Some(_))
							| Section::Header(Some(_))
							| Section::HeaderFields(Some(_), _)
							| Section::HeaderFieldsNot(Some(_), _)
					),
					..
				}
		)
	});
	!needs_single_part_metadata
		|| MessageParser::default()
			.parse_headers(message.raw.as_slice())
			.and_then(|mail| {
				mail.content_type().map(|kind| {
					kind.c_type.eq_ignore_ascii_case("multipart")
						|| (kind.c_type.eq_ignore_ascii_case("message")
							&& kind
								.c_subtype
								.as_deref()
								.is_some_and(|typ| typ.eq_ignore_ascii_case("rfc822")))
				})
			})
			.is_none_or(|requires_tree| !requires_tree)
}

fn mime_parameters(kind: Option<&ContentType<'_>>) -> String {
	let Some(attributes) = kind
		.and_then(|kind| kind.attributes.as_ref())
		.filter(|attr| !attr.is_empty())
	else {
		return "NIL".to_owned();
	};
	let fields = attributes
		.iter()
		.map(|attr| format!("{} {}", quoted(&attr.name.to_ascii_uppercase()), quoted(&attr.value)))
		.collect::<Vec<_>>()
		.join(" ");
	format!("({fields})")
}

fn body_structure(raw: &[u8], mail: Option<&mail_parser::Message<'_>>, extended: bool) -> String {
	let content_type = mail.and_then(|mail| mail.content_type());
	let ty = content_type.map_or("TEXT", |kind| &kind.c_type).to_ascii_uppercase();
	let subtype = content_type
		.and_then(|kind| kind.c_subtype.as_deref())
		.unwrap_or("PLAIN")
		.to_ascii_uppercase();
	let parameters = if content_type.is_none() {
		"(\"CHARSET\" \"US-ASCII\")".to_owned()
	} else {
		mime_parameters(content_type)
	};
	let id = mail.and_then(|mail| mail.content_id()).map(|id| format!("<{id}>"));
	let description = mail.and_then(|mail| mail.content_description());
	let encoding = mail
		.and_then(|mail| mail.content_transfer_encoding())
		.unwrap_or("7BIT")
		.to_ascii_uppercase();
	let body = &raw[body_offset(mail, raw.len())..];
	let mut metadata = format!(
		"{} {} {parameters} {} {} {} {}",
		quoted(&ty),
		quoted(&subtype),
		nstring(id.as_deref()),
		nstring(description),
		quoted(&encoding),
		body.len()
	);
	if ty == "TEXT" {
		let lines = body.iter().filter(|byte| **byte == b'\n').count();
		metadata.push_str(&format!(" {lines}"));
	}
	if extended {
		let disposition = mail.and_then(|mail| mail.content_disposition()).map_or_else(
			|| "NIL".to_owned(),
			|value| {
				format!(
					"({} {})",
					quoted(&value.c_type.to_ascii_uppercase()),
					mime_parameters(Some(value))
				)
			},
		);
		let language = mail.and_then(|mail| mail.content_language().as_text());
		let location = mail.and_then(|mail| mail.content_location());
		metadata.push_str(&format!(
			" NIL {disposition} {} {}",
			nstring(language),
			nstring(location)
		));
	}
	format!("({metadata})")
}

pub fn message_data(response: &mut Response, sequence: usize, message: &Message, items: &[Item<'_>]) {
	let raw = &message.raw;
	let mut parsed = None;
	response.text(format!("* {sequence} FETCH ("));
	for (index, item) in items.iter().enumerate() {
		if index != 0 {
			response.text(" ");
		}
		match item {
			Item::Uid => response.text(format!("UID {}", message.uid)),
			Item::Flags => response.text(format!("FLAGS ({})", flag_list(&message.flags))),
			Item::Rfc822Size => response.text(format!("RFC822.SIZE {}", raw.len())),
			Item::InternalDate => response.text(format!(
				"INTERNALDATE \"{}\"",
				message.date.format("%d-%b-%Y %H:%M:%S %z")
			)),
			Item::Envelope => {
				let mail = parsed
					.get_or_insert_with(|| MessageParser::default().parse_headers(raw.as_slice()))
					.as_ref();
				response.text(format!("ENVELOPE {}", envelope(mail)));
			}
			Item::Body | Item::BodyStructure => {
				let mail = parsed
					.get_or_insert_with(|| MessageParser::default().parse_headers(raw.as_slice()))
					.as_ref();
				let extended = item == &Item::BodyStructure;
				let name = if extended { "BODYSTRUCTURE" } else { "BODY" };
				response.text(format!("{name} {}", body_structure(raw, mail, extended)));
			}
			Item::Rfc822 => response.section("RFC822", raw, 0..raw.len()),
			Item::Rfc822Header | Item::Rfc822Text => {
				let mail = parsed
					.get_or_insert_with(|| MessageParser::default().parse_headers(raw.as_slice()))
					.as_ref();
				let offset = body_offset(mail, raw.len());
				if item == &Item::Rfc822Header {
					response.section("RFC822.HEADER", raw, 0..offset);
				} else {
					response.section("RFC822.TEXT", raw, offset..raw.len());
				}
			}
			Item::BodyExt { section, partial, .. } => {
				let mail = parsed
					.get_or_insert_with(|| MessageParser::default().parse_headers(raw.as_slice()))
					.as_ref();
				body_section(response, raw, mail, section.as_ref(), *partial);
			}
			_ => unreachable!("unsupported FETCH item was checked before preparing a response"),
		}
	}
	response.text(")\r\n");
}

pub fn body_offset(mail: Option<&mail_parser::Message<'_>>, end: usize) -> usize {
	mail.map_or(end, |mail| mail.parts[0].raw_body_offset() as usize)
}

fn part_name(part: Option<&Part>, suffix: &str) -> String {
	let number = part.map(|part| {
		part.0
			.as_ref()
			.iter()
			.map(ToString::to_string)
			.collect::<Vec<_>>()
			.join(".")
	});
	match number {
		Some(number) if !suffix.is_empty() => format!("{number}.{suffix}"),
		Some(number) => number,
		None => suffix.to_owned(),
	}
}

fn body_section(
	response: &mut Response,
	raw: &Arc<Vec<u8>>,
	mail: Option<&mail_parser::Message<'_>>,
	section: Option<&Section<'_>>,
	partial: Option<(u32, std::num::NonZeroU32)>,
) {
	let header_end = body_offset(mail, raw.len());
	let (name, range, fields) = match section {
		None => (String::new(), Some(0..raw.len()), None),
		Some(Section::Part(part)) => (
			part_name(Some(part), ""),
			(part_name(Some(part), "") == "1").then_some(header_end..raw.len()),
			None,
		),
		Some(Section::Text(part)) => (
			part_name(part.as_ref(), "TEXT"),
			part.is_none().then_some(header_end..raw.len()),
			None,
		),
		Some(Section::Mime(part)) => (
			part_name(Some(part), "MIME"),
			(part_name(Some(part), "") == "1").then_some(0..header_end),
			None,
		),
		Some(Section::Header(part)) => (
			part_name(part.as_ref(), "HEADER"),
			part.is_none().then_some(0..header_end),
			None,
		),
		Some(Section::HeaderFields(part, names)) | Some(Section::HeaderFieldsNot(part, names)) => {
			let exclude = matches!(section, Some(Section::HeaderFieldsNot(..)));
			let suffix = if exclude { "HEADER.FIELDS.NOT" } else { "HEADER.FIELDS" };
			let list = names
				.as_ref()
				.iter()
				.map(|name| {
					let name = String::from_utf8_lossy(name.as_ref());
					if name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
						name.into_owned()
					} else {
						quoted(&name)
					}
				})
				.collect::<Vec<_>>()
				.join(" ");
			let name = format!("{} ({list})", part_name(part.as_ref(), suffix));
			(
				name,
				part.is_none().then_some(0..header_end),
				Some((names.as_ref(), exclude)),
			)
		}
	};
	let origin = partial.map_or(String::new(), |(start, _)| format!("<{start}>"));
	let name = format!("BODY[{name}]{origin}");
	let Some(mut range) = range else {
		response.text(format!("{name} NIL"));
		return;
	};
	let mut source = Cow::Borrowed(raw);
	if let Some((names, exclude)) = fields {
		let mut selected = Vec::new();
		if let Some(mail) = mail {
			for (key, value) in mail.headers_raw() {
				if names
					.iter()
					.any(|name| key.as_bytes().eq_ignore_ascii_case(name.as_ref()))
					!= exclude
				{
					selected.extend_from_slice(key.as_bytes());
					selected.push(b':');
					selected.extend_from_slice(value.trim_end_matches(['\r', '\n']).as_bytes());
					selected.extend_from_slice(b"\r\n");
				}
			}
		}
		selected.extend_from_slice(b"\r\n");
		range = 0..selected.len();
		source = Cow::Owned(Arc::new(selected));
	}
	if let Some((start, length)) = partial {
		range.start = range.start.saturating_add(start as usize).min(range.end);
		range.end = range.start.saturating_add(length.get() as usize).min(range.end);
	}
	response.section(&name, &source, range);
}
