use std::{collections::BTreeMap, str};

use imap_next::{
	client::Event,
	imap_types::{command::CommandBody, flag::FlagNameAttribute, mailbox::Mailbox, response::Data},
};
use tokio::time::timeout;

use super::{CONNECT_TIMEOUT, Failure, INBOX, Protocol, Settings, active_rev2};

const MODIFIED_BASE64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,";

pub(crate) async fn list_folders(settings: &Settings<'_>) -> Result<Vec<String>, Failure> {
	timeout(CONNECT_TIMEOUT, async {
		let mut protocol = Protocol::connect(settings).await?;
		let utf8 = active_rev2(&protocol.capabilities().await?);
		Ok(list_mailboxes(&mut protocol, utf8).await?.into_keys().collect())
	})
	.await
	.map_err(|_| Failure::Timeout)?
}

pub(super) async fn list_mailboxes(
	protocol: &mut Protocol,
	utf8: bool,
) -> Result<BTreeMap<String, Mailbox<'static>>, Failure> {
	let mut mailboxes = Vec::new();
	let list = CommandBody::list("", "*").expect("valid LIST arguments");
	protocol
		.command(list, Failure::ListFolders, |event| {
			mailboxes.extend(selectable_mailbox(event));
		})
		.await?;
	folder_paths(mailboxes, utf8)
}

fn selectable_mailbox(event: Event) -> Option<Mailbox<'static>> {
	let Event::DataReceived {
		data: Data::List { items, mailbox, .. },
	} = event
	else {
		return None;
	};
	let excluded = items.iter().any(|attribute| {
		matches!(attribute, FlagNameAttribute::Noselect)
			|| matches!(attribute, FlagNameAttribute::Extension(_))
				&& attribute.to_string().eq_ignore_ascii_case("\\nonexistent")
	});
	(!excluded).then_some(mailbox)
}

fn folder_paths(mailboxes: Vec<Mailbox<'static>>, utf8: bool) -> Result<BTreeMap<String, Mailbox<'static>>, Failure> {
	let mut folders = BTreeMap::new();
	for mailbox in mailboxes {
		let path = folder_path(&mailbox, utf8)?;
		// A display name must resolve to exactly one wire name before using it in a command.
		if folders
			.insert(path, mailbox.clone())
			.is_some_and(|previous| previous != mailbox)
		{
			return Err(Failure::ListFolders);
		}
	}
	Ok(folders)
}

fn folder_path(mailbox: &Mailbox<'_>, utf8: bool) -> Result<String, Failure> {
	let Mailbox::Other(name) = mailbox else {
		return Ok(INBOX.to_owned());
	};
	let name = str::from_utf8(name.as_ref()).map_err(|_| Failure::ListFolders)?;
	if utf8 {
		Ok(name.to_owned())
	} else {
		Ok(decode_modified_utf7(name).unwrap_or_else(|| name.to_owned()))
	}
}

fn decode_modified_utf7(name: &str) -> Option<String> {
	let mut decoded = String::with_capacity(name.len());
	let mut remaining = name;
	while let Some((ascii, shifted)) = remaining.split_once('&') {
		decoded.push_str(ascii);
		let (encoded, suffix) = shifted.split_once('-')?;
		if encoded.is_empty() {
			decoded.push('&');
		} else {
			decoded.push_str(&decode_utf16(encoded)?);
		}
		remaining = suffix;
	}
	decoded.push_str(remaining);
	Some(decoded)
}

#[expect(clippy::too_many_lines, reason = "Decode and validate a single modified UTF-7 shift")]
fn decode_utf16(encoded: &str) -> Option<String> {
	let mut accumulator = 0_u32;
	let mut bits = 0;
	let mut units = Vec::new();
	for byte in encoded.bytes() {
		let value = MODIFIED_BASE64.iter().position(|digit| *digit == byte)? as u32;
		accumulator = (accumulator << 6) | value;
		bits += 6;
		if bits >= 16 {
			bits -= 16;
			units.push((accumulator >> bits) as u16);
		}
	}
	if bits >= 6 || accumulator & ((1 << bits) - 1) != 0 {
		return None;
	}
	let decoded = String::from_utf16(&units).ok()?;
	if decoded.is_empty() || decoded.bytes().any(|byte| matches!(byte, b' '..=b'~')) {
		return None;
	}
	Some(decoded)
}

#[cfg(test)]
mod tests {
	use std::time::Duration;

	use tokio::{
		io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
		net::{TcpListener, TcpStream},
		time::timeout,
	};

	use super::{Failure, Settings, decode_modified_utf7, list_folders};
	use crate::imap::Security;

	#[test]
	fn decodes_folder_paths_with_ampersands_and_non_ascii_segments() {
		assert_eq!(
			decode_modified_utf7("Invoices &- Receipts/&U,BTFw-/&ZeVnLIqe-").as_deref(),
			Some("Invoices & Receipts/台北/日本語")
		);
		assert_eq!(decode_modified_utf7("Family & Friends"), None);
	}

	// BT 004 — 2_backend-tests/bt-004-imap-rev2-quoted-folder-paths.md
	#[tokio::test]
	async fn lists_ascii_and_utf8_folder_paths_from_an_imap4rev2_peer() {
		let literal = "Personal/日本語";
		let responses = format!(
			"{}{}{}* LIST () \"/\" {{{}}}\r\n{literal}\r\n",
			"* LIST () \"/\" \"Archive\"\r\n",
			"* LIST (\\Noselect) \"/\" \"Work\"\r\n",
			"* LIST () \"/\" \"Work/R&-D/日本語 \\\"2026\\\" \\\\ receipts\"\r\n",
			literal.len(),
		);
		assert_eq!(
			list_from_peer("IMAP4rev2", responses.as_bytes()).await.unwrap(),
			["Archive", literal, "Work/R&-D/日本語 \"2026\" \\ receipts"],
		);
	}

	// BT 004 — 2_backend-tests/bt-004-imap-rev2-quoted-folder-paths.md
	#[tokio::test]
	async fn rejects_malformed_utf8_in_an_imap4rev2_folder_path() {
		let responses = b"* LIST () \"/\" \"Work/\xc0\xaf\"\r\n";
		assert_eq!(list_from_peer("IMAP4rev2", responses).await, Err(Failure::Protocol));
	}

	// BT 004 — 2_backend-tests/bt-004-imap-rev2-quoted-folder-paths.md
	#[tokio::test]
	async fn decodes_legacy_folder_paths_in_a_dual_revision_session() {
		let capabilities = "IMAP4rev1 IMAP4rev2 IDLE ENABLE UIDPLUS MOVE";
		let responses = b"* LIST () \"/\" Work/R&-D/&ZeVnLIqe-\r\n";
		assert_eq!(
			list_from_peer(capabilities, responses).await.unwrap(),
			["Work/R&D/日本語"]
		);
	}

	// BT 024 — 2_backend-tests/bt-024-imap-repeated-folder-list-row.md
	#[tokio::test]
	async fn lists_a_repeated_wire_mailbox_once() {
		let rows = b"* LIST () \"/\" Archive\r\n* LIST () \"/\" Archive\r\n* LIST () \"/\" Receipts\r\n";
		assert_eq!(
			list_from_peer("IMAP4rev1", rows).await,
			Ok(vec!["Archive".into(), "Receipts".into()])
		);
	}

	// BT 025 — 2_backend-tests/bt-025-imap-modified-utf7-invalid-shifts.md
	#[tokio::test]
	async fn preserves_wire_spelling_for_invalid_modified_utf7_shifts() {
		for (wire, display) in [
			("Work/&ZeVnLIqe-", "Work/日本語"),
			("Work/&U,B-", "Work/&U,B-"),
			("Work/&ZeVnLIqeA-", "Work/&ZeVnLIqeA-"),
			("Work/&AEE-", "Work/&AEE-"),
		] {
			let row = format!("* LIST () \"/\" {wire}\r\n");
			assert_eq!(
				list_from_peer("IMAP4rev1", row.as_bytes()).await,
				Ok(vec![display.into()]),
				"{wire}"
			);
		}
	}

	// BT 007 — 2_backend-tests/bt-007-imap-command-completion-tag.md
	#[tokio::test]
	async fn folder_lookup_uses_the_matching_completion_tag() {
		let mut results = Vec::new();
		for (unrelated, matching) in [(Some("OK"), "NO"), (Some("NO"), "OK"), (None, "NO"), (None, "OK")] {
			let rows = if matching == "OK" {
				b"* LIST () \"/\" Archive\r\n".as_slice()
			} else {
				b""
			};
			results.push(list_with_completion("IMAP4rev1", rows, Completion { unrelated, matching }).await);
		}
		let rejected = Err(Failure::ListFolders);
		let archive = Ok(vec![String::from("Archive")]);
		assert_eq!(results, [rejected.clone(), archive.clone(), rejected, archive]);
	}

	struct Completion {
		unrelated: Option<&'static str>,
		matching: &'static str,
	}

	impl Completion {
		const OK: Self = Self {
			unrelated: None,
			matching: "OK",
		};
	}

	async fn list_from_peer(capabilities: &str, responses: &[u8]) -> Result<Vec<String>, Failure> {
		list_with_completion(capabilities, responses, Completion::OK).await
	}

	async fn list_with_completion(
		capabilities: &str,
		responses: &[u8],
		completion: Completion,
	) -> Result<Vec<String>, Failure> {
		let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
		let settings = Settings {
			host: "127.0.0.1",
			port: listener.local_addr().unwrap().port(),
			security: Security::Unencrypted,
			credentials: None,
		};
		let capability_data = format!("* CAPABILITY {capabilities}\r\n");
		let peer = tokio::spawn(serve_peer(listener, capability_data, responses.to_vec(), completion));
		let result = list_folders(&settings).await;
		timeout(Duration::from_secs(5), peer).await.unwrap().unwrap();
		result
	}

	async fn serve_peer(listener: TcpListener, capabilities: String, responses: Vec<u8>, completion: Completion) {
		let (socket, _) = listener.accept().await.unwrap();
		let mut stream = BufReader::new(socket);
		stream.write_all(b"* PREAUTH Test IMAP peer ready\r\n").await.unwrap();
		reply_to(&mut stream, "CAPABILITY", capabilities.as_bytes(), Completion::OK).await;
		reply_to(&mut stream, "LIST \"\" *", &responses, completion).await;
	}

	async fn reply_to(stream: &mut BufReader<TcpStream>, expected: &str, responses: &[u8], completion: Completion) {
		let mut request = String::new();
		stream.read_line(&mut request).await.unwrap();
		let (tag, command) = request.trim_end().split_once(' ').unwrap();
		assert_eq!(command, expected);
		let mut reply = Vec::new();
		if let Some(status) = completion.unrelated {
			let other_tag = if tag == "Z999" { "Z998" } else { "Z999" };
			reply.extend_from_slice(format!("{other_tag} {status} Unrelated completion\r\n").as_bytes());
		}
		reply.extend_from_slice(responses);
		reply.extend_from_slice(format!("{tag} {} Completed\r\n", completion.matching).as_bytes());
		stream.write_all(&reply).await.unwrap();
	}
}
