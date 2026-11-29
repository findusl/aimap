use std::{
	sync::{
		Arc,
		atomic::{AtomicBool, Ordering},
	},
	time::Duration,
};

use tokio::{
	io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
	net::{TcpListener, TcpStream},
	sync::oneshot,
	task::JoinHandle,
	time::timeout,
};

use super::{Failure, Mailbox, MessageLocation, MoveResult, ReadResult, Settings};
use crate::{
	action_history::{Action, ActionOutcome, RecordedAction},
	imap::{Credentials, Security, Session},
	rules::Filter,
	sorting::{ActionBlock, SortingProgress, sort_message_with_moves},
};

const FLAGS: (&str, &str) = ("UID FETCH 9 (UID FLAGS)", "* 1 FETCH (UID 9 FLAGS ())\r\n");
const READ_FLAGS: &str = "* 1 FETCH (UID 9 FLAGS (\\Seen))\r\n";
const MOVED: &str = "* OK [COPYUID 17 9 22] Moved\r\n* 1 EXPUNGE\r\n";
const BASIC_CAPABILITIES: &str = "* CAPABILITY IMAP4rev1 IDLE UIDPLUS MOVE\r\n";
const PEER_TIMEOUT: Duration = Duration::from_secs(5);
const SELECT_INBOX: (&str, &str) = (
	"SELECT INBOX",
	concat!(
		"* 2 EXISTS\r\n",
		"* OK [UIDVALIDITY 7] UIDs valid\r\n",
		"* 2 FETCH (UID 10 FLAGS (\\Deleted))\r\n",
	),
);
const SELECT_ARCHIVE: (&str, &str) = ("SELECT Archive", "* 1 EXISTS\r\n* OK [UIDVALIDITY 17] UIDs valid\r\n");
const DESTINATION_HEADERS: &str = "UID FETCH 1:* (UID BODY.PEEK[HEADER.FIELDS (Message-ID)])";

// BT 005 — 2_backend-tests/bt-005-imap-move-capability.md
#[tokio::test]
async fn uidplus_without_native_move_leaves_the_mailbox_untouched() {
	let mark_read = ("UID STORE 9 +FLAGS (\\Seen)", "* 1 FETCH (UID 9 FLAGS (\\Seen))\r\n");
	for capabilities in ["IMAP4rev1 IDLE UIDPLUS", "IMAP4rev1 IMAP4rev2 IDLE UIDPLUS ENABLE"] {
		let (mut mailbox, peer) = connect_peer(capabilities, &[FLAGS, mark_read]).await;
		let source = MessageLocation::inbox(7, 9);
		let moved = mailbox.move_message(&source, "Archive", || false).await;
		let read = mailbox.mark_read(&source, || false).await;
		peer.await.unwrap();
		assert_eq!(
			moved,
			Err(super::ActionFailure {
				failure: Failure::MoveUnsupported,
				attempted: true
			}),
			"{capabilities}"
		);
		assert_eq!(read, Ok(ReadResult::MarkedRead));
	}
}

// BT 005 — 2_backend-tests/bt-005-imap-move-capability.md
#[tokio::test]
async fn uses_native_move_when_the_active_protocol_provides_it() {
	let move_uid = ("UID MOVE 9 Archive", MOVED);
	for capabilities in ["IMAP4rev1 IDLE UIDPLUS MOVE", "IMAP4rev2"] {
		let (mut mailbox, peer) = connect_peer(capabilities, &[move_uid]).await;
		let source = MessageLocation::inbox(7, 9);
		let moved = mailbox.move_message(&source, "Archive", || false).await;
		peer.await.unwrap();
		assert_eq!(
			moved.unwrap(),
			MoveResult::Moved(MessageLocation {
				folder: "Archive".into(),
				uid_validity: 17,
				uid: 22
			}),
		);
	}
}

// BT 004 — 2_backend-tests/bt-004-imap-rev2-quoted-folder-paths.md
#[tokio::test]
#[expect(
	clippy::too_many_lines,
	reason = "Check both the native command and returned legacy destination"
)]
async fn moves_to_a_legacy_folder_in_a_dual_revision_session() {
	let capabilities = "IMAP4rev1 IMAP4rev2 IDLE ENABLE UIDPLUS MOVE";
	let list = ("LIST \"\" *", "* LIST () \"/\" Work/R&-D/&ZeVnLIqe-\r\n");
	let move_uid = ("UID MOVE 9 Work/R&-D/&ZeVnLIqe-", MOVED);
	let (mut mailbox, peer) = connect_peer(capabilities, &[list, move_uid]).await;
	let destination = "Work/R&D/日本語";
	let source = MessageLocation::inbox(7, 9);
	let moved = mailbox.move_message(&source, destination, || false).await;
	peer.await.unwrap();
	assert_eq!(
		moved.unwrap(),
		MoveResult::Moved(MessageLocation {
			folder: destination.into(),
			uid_validity: 17,
			uid: 22,
		})
	);
}

// BT 026 — 2_backend-tests/bt-026-imap-fetch-body-selection.md
#[tokio::test]
async fn reads_the_requested_body_only_for_an_eligible_message() {
	const HEADERS: &str = "From: sender@example.test\r\nSubject: Receipt\r\n\r\n";
	let full = format!("{HEADERS}Payment received.\r\n");
	let source = MessageLocation::inbox(7, 9);
	for (flags, expected) in [("", Some(full.as_bytes())), ("\\Deleted", None)] {
		let response = format!(
			"* 1 FETCH (UID 9 FLAGS ({flags}) BODY[] {{{}}}\r\n{full})\r\n* 1 FETCH (UID 9 BODY[HEADER.FIELDS (FROM SUBJECT)] {{{}}}\r\n{HEADERS})\r\n",
			full.len(),
			HEADERS.len()
		);
		let (listener, settings) = listen_loopback(None).await;
		let peer = tokio::spawn(serve_full_fetch(listener, response));
		let mut mailbox = Mailbox::connect(&settings).await.unwrap();
		let body = timeout(PEER_TIMEOUT, mailbox.fetch_message(&source))
			.await
			.unwrap()
			.unwrap();
		timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
		assert_eq!(body.as_deref(), expected, "FETCH flags: {flags}");
	}
}

async fn serve_full_fetch(listener: TcpListener, response: String) {
	let mut stream = selected_peer(listener).await;
	reply_to(&mut stream, "UID FETCH 9 (UID FLAGS BODY.PEEK[])", &response).await;
}

// BT 058 — 2_backend-tests/bt-058-preview-skips-unavailable-source.md
#[tokio::test]
async fn preview_skips_a_message_unavailable_at_preflight() {
	let filters = [serde_json::from_value::<Filter>(serde_json::json!({
		"title": "Read invoices", "continueAfterMatch": false, "match": "all",
		"conditions": [{"kind": "text", "field": "subject", "comparison": "contains", "value": "Invoice"}],
		"actions": {"markAsRead": true}
	}))
	.unwrap()];
	let source = MessageLocation::inbox(7, 9);
	for (flags, reason) in [
		("", "The message was no longer available in the inbox."),
		(
			"* 1 FETCH (UID 9 FLAGS (\\Deleted))\r\n",
			"The message was marked for deletion.",
		),
	] {
		let (listener, settings) = listen_loopback(None).await;
		let peer = tokio::spawn(serve_preview_preflight(listener, flags));
		let mut mailbox = Mailbox::connect(&settings).await.unwrap();
		let mut progress = SortingProgress::new(true);
		let sorted = timeout(
			PEER_TIMEOUT,
			sort_message_with_moves(&mut mailbox, &source, &filters, &mut progress, |_| {}, || {}, || None),
		)
		.await
		.unwrap()
		.unwrap();
		let [entry] = progress.recorded.as_slice() else {
			panic!("expected one proposed action");
		};
		assert!(matches!(entry.action, Action::MarkAsRead));
		assert!(matches!(entry.outcome, ActionOutcome::Skipped), "{reason}");
		assert_eq!(entry.reason.as_deref(), Some(reason));
		assert!(!sorted);
		drop(mailbox);
		timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
	}
}

async fn serve_preview_preflight(listener: TcpListener, flags: &str) {
	const HEADERS: &str = "Subject: Invoice\r\n\r\n";
	let mut stream = selected_peer(listener).await;
	let response = format!(
		"* 1 FETCH (UID 9 FLAGS () BODY[HEADER.FIELDS (FROM SUBJECT MESSAGE-ID)] {{{}}}\r\n{HEADERS})\r\n",
		HEADERS.len()
	);
	reply_to(
		&mut stream,
		"UID FETCH 9 (UID FLAGS BODY.PEEK[HEADER.FIELDS (From Subject Message-ID)])",
		&response,
	)
	.await;
	for _ in 0..2 {
		reply_to(&mut stream, FLAGS.0, flags).await;
	}
	assert!(
		next_command(&mut stream).await.is_none(),
		"preview must send no sorting write"
	);
}

// BT 049 — 2_backend-tests/bt-049-move-confirmation-fetch-section.md
#[tokio::test]
async fn unsolicited_fetch_sections_cannot_confirm_the_move_destination() {
	for (section, data) in [
		(
			"",
			"Message-ID: <sought@example.test>\r\n\r\nBody of a different message.\r\n",
		),
		(
			"HEADER.FIELDS (MESSAGE-ID SUBJECT)",
			"Message-ID: <sought@example.test>\r\nSubject: Another invoice\r\n\r\n",
		),
	] {
		verify_destination_fetch_ignores_extra_section(section, data).await;
	}
}

async fn verify_destination_fetch_ignores_extra_section(section: &'static str, data: &'static str) {
	let (listener, settings) = listen_loopback(None).await;
	let peer = tokio::spawn(serve_destination_fetch(listener, section, data));
	let mut mailbox = Mailbox::connect(&settings).await.unwrap();
	let found = timeout(
		PEER_TIMEOUT,
		mailbox.contains_message_id("Archive", "sought@example.test"),
	)
	.await
	.unwrap();
	drop(mailbox);
	timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
	assert_eq!(found, Ok(false), "extra BODY[{section}]");
}

async fn serve_destination_fetch(listener: TcpListener, section: &str, data: &str) {
	const REQUESTED_HEADERS: &str = "Message-ID: <other@example.test>\r\n\r\n";
	let mut stream = preauthenticated_peer(listener, BASIC_CAPABILITIES).await;
	reply_to(&mut stream, SELECT_ARCHIVE.0, SELECT_ARCHIVE.1).await;
	let response = format!(
		"* 1 FETCH (UID 9 BODY[HEADER.FIELDS (MESSAGE-ID)] {{{}}}\r\n{REQUESTED_HEADERS} BODY[{section}] {{{}}}\r\n{data})\r\n",
		REQUESTED_HEADERS.len(),
		data.len()
	);
	reply_to(&mut stream, DESTINATION_HEADERS, &response).await;
	answer_optional_flag_recheck(&mut stream, FLAGS.1).await;
}

// BT 051 — 2_backend-tests/bt-051-deletion-during-move-confirmation.md
#[tokio::test]
async fn a_confirmed_destination_with_inbox_deletion_keeps_an_advisory() {
	let (sorted, actions) = sort_with_destination_reply(true, "invoice@example.test").await;
	let [moved, read] = actions.as_slice() else {
		panic!("expected two action outcomes")
	};
	assert!(matches!(&moved.action, Action::Move { destination_folder } if destination_folder == "Archive"));
	assert!(
		matches!(moved.outcome, ActionOutcome::AlreadyDone),
		"the move needs Already done"
	);
	assert_eq!(
		moved.reason.as_deref(),
		Some(concat!(
			"A matching message was found in the destination folder, and the inbox copy was marked for deletion during confirmation. ",
			"Check both folders."
		))
	);
	assert!(matches!(read.action, Action::MarkAsRead));
	assert!(matches!(read.outcome, ActionOutcome::Skipped));
	assert_eq!(read.reason.as_deref(), Some("The message was marked for deletion."));
	assert!(
		!sorted.unwrap(),
		"the flagged inbox copy must remain eligible for sorting"
	);
}

#[tokio::test]
async fn only_a_confirmed_destination_with_concurrent_deletion_gets_the_advisory() {
	let (ordinary_result, ordinary) = sort_with_destination_reply(false, "invoice@example.test").await;
	assert!(matches!(ordinary[0].outcome, ActionOutcome::AlreadyDone));
	assert_eq!(ordinary[0].reason, None);
	assert_eq!(
		ordinary_result.unwrap_err().downcast_ref(),
		Some(&Failure::MovedLocationUnknown)
	);
	let (missing_result, missing) = sort_with_destination_reply(true, "different@example.test").await;
	assert!(matches!(missing[0].outcome, ActionOutcome::Failed));
	assert_eq!(missing[0].reason.as_deref(), Some(Failure::MoveUnconfirmed.message()));
	assert_eq!(
		missing_result.unwrap_err().downcast_ref(),
		Some(&Failure::MoveUnconfirmed)
	);
}

#[expect(
	clippy::too_many_lines,
	reason = "Sort a matching invoice against the scripted confirmation exchange"
)]
async fn sort_with_destination_reply(
	marked_during_lookup: bool,
	id: &'static str,
) -> (Result<bool, crate::Error>, Vec<RecordedAction>) {
	let (listener, settings) = listen_loopback(None).await;
	let deleted = Arc::new(AtomicBool::new(false));
	let peer = tokio::spawn(serve_move_confirmation(
		listener,
		Arc::clone(&deleted),
		marked_during_lookup,
		id,
	));
	let mut mailbox = Mailbox::connect(&settings).await.unwrap();
	let source = MessageLocation::inbox(7, 9);
	let filters = [serde_json::from_value::<Filter>(serde_json::json!({
		"title": "File invoices", "continueAfterMatch": false, "match": "all",
		"conditions": [{"kind": "text", "field": "subject", "comparison": "contains", "value": "Invoice"}],
		"actions": {"moveToFolder": "Archive", "markAsRead": true}
	}))
	.unwrap()];
	let mut progress = SortingProgress::default();
	let sorted = timeout(
		PEER_TIMEOUT,
		sort_message_with_moves(
			&mut mailbox,
			&source,
			&filters,
			&mut progress,
			|_| {},
			|| {},
			|| deleted.load(Ordering::Acquire).then_some(ActionBlock::Deletion),
		),
	)
	.await
	.unwrap();
	drop(mailbox);
	timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
	(sorted, progress.recorded)
}

#[expect(
	clippy::too_many_lines,
	reason = "Coordinate the late deletion with the actual destination lookup"
)]
async fn serve_move_confirmation(
	listener: TcpListener,
	deleted: Arc<AtomicBool>,
	marked_during_lookup: bool,
	id: &str,
) {
	const SOURCE_HEADERS: &str = "Message-ID: <invoice@example.test>\r\nSubject: Invoice\r\n\r\n";
	let mut stream = selected_peer(listener).await;
	let source = format!(
		"* 1 FETCH (UID 9 FLAGS () BODY[HEADER.FIELDS (FROM SUBJECT MESSAGE-ID)] {{{}}}\r\n{SOURCE_HEADERS})\r\n",
		SOURCE_HEADERS.len()
	);
	reply_to(
		&mut stream,
		"UID FETCH 9 (UID FLAGS BODY.PEEK[HEADER.FIELDS (From Subject Message-ID)])",
		&source,
	)
	.await;
	reply_to(&mut stream, FLAGS.0, FLAGS.1).await;
	reply_to(&mut stream, "UID MOVE 9 Archive", "").await;
	reply_to(&mut stream, FLAGS.0, "").await;
	reply_to(&mut stream, SELECT_ARCHIVE.0, SELECT_ARCHIVE.1).await;
	let tag = read_command(&mut stream, DESTINATION_HEADERS).await;
	deleted.store(marked_during_lookup, Ordering::Release);
	let headers = format!("Message-ID: <{id}>\r\n\r\n");
	let response = format!(
		"* 1 FETCH (UID 9 BODY[HEADER.FIELDS (MESSAGE-ID)] {{{}}}\r\n{headers})\r\n{tag} OK Completed\r\n",
		headers.len()
	);
	stream.write_all(response.as_bytes()).await.unwrap();
	if id == "invoice@example.test" {
		reply_to(&mut stream, FLAGS.0, FLAGS.1).await;
	}
	assert!(
		next_command(&mut stream).await.is_none(),
		"unexpected command after the destination check"
	);
}

// BT 027 — 2_backend-tests/bt-027-imap-move-result-mapping.md
#[tokio::test]
async fn move_result_uses_only_a_single_uid_mapping_and_preserves_completion() {
	let location = MessageLocation {
		folder: "Archive".to_owned(),
		uid_validity: 17,
		uid: 22,
	};
	for (mapping, status, expected, recheck) in [
		(Some("9 22"), "OK", MoveResult::Moved(location.clone()), false),
		(Some("9:9 22:22"), "OK", MoveResult::Moved(location), false),
		(Some("9:10 22:23"), "OK", MoveResult::Unlocated, true),
		(None, "OK", MoveResult::Unlocated, true),
		(None, "NO", MoveResult::SourceDisappeared, true),
	] {
		let response = mapping.map_or_else(String::new, |mapping| format!("* OK [COPYUID 17 {mapping}] Moved\r\n"));
		let actual = move_with_reply(response, status, "").await;
		assert_eq!(actual, (Ok(expected), recheck), "{mapping:?} {status}");
	}
}

#[tokio::test]
async fn ignores_copyuid_from_another_tag() {
	let response = "A999 OK [COPYUID 81 9 22] Unrelated command\r\n".to_owned();
	assert_eq!(
		move_with_reply(response, "OK", "").await,
		(Ok(MoveResult::Unlocated), true)
	);
}

// BT 027 — 2_backend-tests/bt-027-imap-move-result-mapping.md
#[tokio::test]
async fn an_unmapped_move_with_the_source_still_present_reports_the_failure_reason() {
	for (status, failure) in [("OK", Failure::MoveNotApplied), ("NO", Failure::MoveMessage)] {
		let actual = move_with_reply(String::new(), status, FLAGS.1).await;
		assert_eq!(actual, (Err(failure), true), "MOVE completion {status}");
	}
}

async fn move_with_reply(
	response: String,
	status: &'static str,
	rechecked_flags: &'static str,
) -> (Result<MoveResult, Failure>, bool) {
	let (listener, settings) = listen_loopback(None).await;
	let peer = tokio::spawn(serve_move_reply(listener, response, status, rechecked_flags));
	let mut mailbox = Mailbox::connect(&settings).await.unwrap();
	let source = MessageLocation::inbox(7, 9);
	let result = timeout(PEER_TIMEOUT, mailbox.move_message(&source, "Archive", || false))
		.await
		.unwrap();
	drop(mailbox);
	let rechecked = timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
	(result.map_err(|error| error.failure), rechecked)
}

async fn serve_move_reply(listener: TcpListener, response: String, status: &str, rechecked_flags: &str) -> bool {
	let mut stream = selected_peer(listener).await;
	reply_to(&mut stream, FLAGS.0, FLAGS.1).await;
	reply_with_status(&mut stream, "UID MOVE 9 Archive", &response, status).await;
	answer_optional_flag_recheck(&mut stream, rechecked_flags).await
}

// BT 028 — 2_backend-tests/bt-028-imap-selected-identity-during-read.md
#[tokio::test]
async fn selected_validity_change_stops_mark_read_without_rechecking_flags() {
	for (validity, flags, expected) in [
		(7, READ_FLAGS, Ok(ReadResult::MarkedRead)),
		(17, "", Err(Failure::InboxIdentity)),
	] {
		let response = format!("* OK [UIDVALIDITY {validity}] Selected identity\r\n{flags}");
		let (listener, settings) = listen_loopback(None).await;
		let peer = tokio::spawn(serve_read_reply(listener, response, READ_FLAGS));
		let mut mailbox = Mailbox::connect(&settings).await.unwrap();
		let source = MessageLocation::inbox(7, 9);
		let result = timeout(PEER_TIMEOUT, mailbox.mark_read(&source, || false))
			.await
			.unwrap();
		drop(mailbox);
		let rechecked = timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
		assert_eq!(
			(result.map_err(|error| error.failure), rechecked),
			(expected, false),
			"UIDVALIDITY {validity}"
		);
	}
}

// BT 050 — 2_backend-tests/bt-050-confirmed-read-before-later-change.md
#[tokio::test]
async fn a_confirmed_read_stays_performed_after_a_later_flag_change() {
	let (listener, settings) = listen_loopback(None).await;
	let peer = tokio::spawn(serve_read_reply(listener, READ_FLAGS.to_owned(), FLAGS.1));
	let mut mailbox = Mailbox::connect(&settings).await.unwrap();
	let source = MessageLocation::inbox(7, 9);
	let result = timeout(PEER_TIMEOUT, mailbox.mark_read(&source, || false))
		.await
		.unwrap();
	drop(mailbox);
	timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
	assert_eq!(result, Ok(ReadResult::MarkedRead));
}

async fn serve_read_reply(listener: TcpListener, response: String, rechecked_flags: &str) -> bool {
	let mut stream = selected_peer(listener).await;
	reply_to(&mut stream, FLAGS.0, FLAGS.1).await;
	reply_to(&mut stream, "UID STORE 9 +FLAGS (\\Seen)", &response).await;
	answer_optional_flag_recheck(&mut stream, rechecked_flags).await
}

// BT 029 — 2_backend-tests/bt-029-imap-idle-capability.md
#[tokio::test]
async fn rev1_peer_without_idle_gets_no_notification_commands() {
	let (listener, settings) = listen_loopback(None).await;
	let peer = tokio::spawn(serve_without_idle(listener));
	let failure = timeout(PEER_TIMEOUT, Session::connect(&settings)).await.unwrap().err();
	let commands = timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
	assert_eq!(failure, Some(Failure::NoNotifications));
	assert_eq!(commands, Vec::<String>::new());
}

async fn serve_without_idle(listener: TcpListener) -> Vec<String> {
	let mut stream = preauthenticated_peer(listener, "* CAPABILITY IMAP4rev1 UIDPLUS X-SCRIPTED\r\n").await;
	let mut commands = Vec::new();
	while let Some((tag, command)) = next_command(&mut stream).await {
		let reply = if command == SELECT_INBOX.0 {
			format!("{}{tag} OK Selected\r\n", SELECT_INBOX.1)
		} else {
			format!("{tag} BAD Unsupported command\r\n")
		};
		commands.push(command);
		stream.write_all(reply.as_bytes()).await.unwrap();
	}
	commands
}

// BT 029 — 2_backend-tests/bt-029-imap-idle-capability.md
#[tokio::test]
async fn supported_peers_acknowledge_idle_again_after_an_inbox_scan() {
	for capabilities in ["* CAPABILITY IMAP4rev1 IDLE\r\n", "* CAPABILITY IMAP4rev2\r\n"] {
		let (listener, settings) = listen_loopback(None).await;
		let peer = tokio::spawn(serve_idle_scan(listener, capabilities));
		let mut session = timeout(PEER_TIMEOUT, Session::connect(&settings))
			.await
			.unwrap()
			.unwrap();
		let snapshot = timeout(PEER_TIMEOUT, session.scan_inbox()).await.unwrap().unwrap();
		timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
		assert_eq!(snapshot.uid_validity, 7);
		assert_eq!(snapshot.uids, [9]);
	}
}

#[expect(
	clippy::too_many_lines,
	reason = "Verify the scan runs between two different IDLE commands"
)]
async fn serve_idle_scan(listener: TcpListener, capabilities: &str) {
	let mut stream = preauthenticated_peer(listener, capabilities).await;
	reply_to(&mut stream, SELECT_INBOX.0, SELECT_INBOX.1).await;
	let first = read_command(&mut stream, "IDLE").await;
	stream.write_all(b"+ Idling\r\n").await.unwrap();
	let mut done = String::new();
	stream.read_line(&mut done).await.unwrap();
	assert_eq!(done, "DONE\r\n");
	let completed = format!("{first} OK Idle finished\r\n");
	stream.write_all(completed.as_bytes()).await.unwrap();
	reply_to(
		&mut stream,
		"UID FETCH 1:* (UID FLAGS)",
		"* 1 FETCH (UID 9 FLAGS ())\r\n",
	)
	.await;
	let second = read_command(&mut stream, "IDLE").await;
	assert_ne!(first, second);
	stream.write_all(b"+ Idling again\r\n").await.unwrap();
}

enum LiteralReply {
	Reject,
	Continue,
	ContinueAfterUnrelatedBad,
}

const LOGIN_USERNAME: &str = "test-user";
const LOGIN_PASSWORD: &str = "café";
const LOGIN_CAPABILITIES: &str = "* CAPABILITY IMAP4rev1\r\n";

// BT 008 — 2_backend-tests/bt-008-imap-synchronizing-literal-rejection.md
#[tokio::test]
async fn login_waits_for_literal_continuation_or_matching_rejection() {
	let results = [
		connect_literal_peer(LiteralReply::Reject).await,
		connect_literal_peer(LiteralReply::Continue).await,
		connect_literal_peer(LiteralReply::ContinueAfterUnrelatedBad).await,
	];
	assert_eq!(results, [Err(Failure::LoginFailed), Ok(()), Ok(())]);
}

async fn connect_literal_peer(reply: LiteralReply) -> Result<(), Failure> {
	let credentials = Credentials {
		username: LOGIN_USERNAME,
		password: LOGIN_PASSWORD,
	};
	let (listener, settings) = listen_loopback(Some(credentials)).await;
	let peer = tokio::spawn(serve_literal_peer(listener, reply));
	let result = Mailbox::connect(&settings).await.map(drop);
	peer.await.unwrap();
	result
}

async fn serve_literal_peer(listener: TcpListener, reply: LiteralReply) {
	let (stream, _) = listener.accept().await.unwrap();
	let mut stream = BufReader::new(stream);
	stream.write_all(b"* OK Test IMAP peer ready\r\n").await.unwrap();
	reply_to(&mut stream, "CAPABILITY", LOGIN_CAPABILITIES).await;
	let prefix = format!("LOGIN {LOGIN_USERNAME} {{{}}}", LOGIN_PASSWORD.len());
	let tag = read_command(&mut stream, &prefix).await;
	match reply {
		LiteralReply::Reject => reject_literal(&mut stream, &tag).await,
		LiteralReply::Continue => accept_literal(&mut stream, &tag, false).await,
		LiteralReply::ContinueAfterUnrelatedBad => accept_literal(&mut stream, &tag, true).await,
	}
}

async fn reject_literal(stream: &mut BufReader<TcpStream>, tag: &str) {
	let refusal = format!("{tag} BAD Literal refused\r\n");
	stream.write_all(refusal.as_bytes()).await.unwrap();
	stream.shutdown().await.unwrap();
	assert_eq!(
		stream.read(&mut [0]).await.unwrap(),
		0,
		"Client sent bytes without continuation"
	);
}

async fn accept_literal(stream: &mut BufReader<TcpStream>, tag: &str, unrelated_bad: bool) {
	if unrelated_bad {
		let other_tag = if tag == "Z999" { "Z998" } else { "Z999" };
		let unrelated_reply = format!("{other_tag} BAD Unrelated completion\r\n");
		stream.write_all(unrelated_reply.as_bytes()).await.unwrap();
	}
	stream.write_all(b"+ Send literal\r\n").await.unwrap();
	expect_login_literal(stream).await;
	let completed = format!("{tag} OK LOGIN completed\r\n");
	stream.write_all(completed.as_bytes()).await.unwrap();
	reply_to(stream, "CAPABILITY", LOGIN_CAPABILITIES).await;
}

async fn expect_login_literal(stream: &mut BufReader<TcpStream>) {
	let expected = format!("{LOGIN_PASSWORD}\r\n");
	let mut literal = vec![0; expected.len()];
	stream.read_exact(&mut literal).await.unwrap();
	assert!(
		literal == expected.as_bytes(),
		"Client sent incorrect literal bytes or command terminator"
	);
}

async fn listen_loopback(credentials: Option<Credentials<'static>>) -> (TcpListener, Settings<'static>) {
	let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
	let settings = Settings {
		host: "127.0.0.1",
		port: listener.local_addr().unwrap().port(),
		security: Security::Unencrypted,
		credentials,
	};
	(listener, settings)
}

async fn connect_peer(capabilities: &str, actions: &[(&'static str, &'static str)]) -> (Mailbox, JoinHandle<()>) {
	let (listener, settings) = listen_loopback(None).await;
	let capability_data = format!("* CAPABILITY {capabilities}\r\n");
	let peer = tokio::spawn(serve_peer(listener, capability_data, actions.to_vec()));
	(Mailbox::connect(&settings).await.unwrap(), peer)
}

async fn serve_peer(listener: TcpListener, capabilities: String, actions: Vec<(&str, &str)>) {
	let mut stream = preauthenticated_peer(listener, &capabilities).await;
	for (command, response) in [SELECT_INBOX, FLAGS].into_iter().chain(actions) {
		reply_to(&mut stream, command, response).await;
	}
}

async fn preauthenticated_peer(listener: TcpListener, capabilities: &str) -> BufReader<TcpStream> {
	let (stream, _) = listener.accept().await.unwrap();
	let mut stream = BufReader::new(stream);
	stream.write_all(b"* PREAUTH Test IMAP peer ready\r\n").await.unwrap();
	reply_to(&mut stream, "CAPABILITY", capabilities).await;
	stream
}

async fn selected_peer(listener: TcpListener) -> BufReader<TcpStream> {
	let mut stream = preauthenticated_peer(listener, BASIC_CAPABILITIES).await;
	reply_to(&mut stream, SELECT_INBOX.0, SELECT_INBOX.1).await;
	stream
}

async fn reply_to(stream: &mut BufReader<TcpStream>, expected: &str, responses: &str) {
	reply_with_status(stream, expected, responses, "OK").await;
}

async fn reply_with_status(stream: &mut BufReader<TcpStream>, expected: &str, responses: &str, status: &str) {
	let tag = read_command(stream, expected).await;
	let reply = format!("{responses}{tag} {status} Completed\r\n");
	stream.write_all(reply.as_bytes()).await.unwrap();
}

async fn read_command(stream: &mut BufReader<TcpStream>, expected: &str) -> String {
	let (tag, command) = next_command(stream).await.expect("peer should receive a command");
	assert_eq!(command, expected);
	tag
}

async fn next_command(stream: &mut BufReader<TcpStream>) -> Option<(String, String)> {
	let mut request = String::new();
	if stream.read_line(&mut request).await.unwrap() == 0 {
		return None;
	}
	let (tag, command) = request.strip_suffix("\r\n").unwrap().split_once(' ').unwrap();
	Some((tag.to_owned(), command.to_owned()))
}

async fn answer_optional_flag_recheck(stream: &mut BufReader<TcpStream>, flags: &str) -> bool {
	let Some((tag, command)) = next_command(stream).await else {
		return false;
	};
	assert_eq!(command, FLAGS.0);
	stream
		.write_all(format!("{flags}{tag} OK Completed\r\n").as_bytes())
		.await
		.unwrap();
	true
}

// BT 044 — 2_backend-tests/bt-044-imap-deletion-before-mailbox-action.md
#[tokio::test]
async fn a_deleted_or_missing_message_stops_the_pending_write() {
	let deleted = "* 1 FETCH (UID 9 FLAGS (\\Deleted))\r\n";
	for move_action in [false, true] {
		for (reply, deleted_on_watch) in [(FLAGS.1, true), (deleted, false), ("", false)] {
			verify_deletion_during_action_preflight(move_action, reply, deleted_on_watch).await;
		}
	}
}

#[expect(
	clippy::too_many_lines,
	reason = "Coordinate the command reply with a deletion learned from the notification session"
)]
async fn verify_deletion_during_action_preflight(move_action: bool, flags: &'static str, deleted_on_watch: bool) {
	let (listener, settings) = listen_loopback(None).await;
	let (requested, preflight_started) = oneshot::channel();
	let (release_reply, held_reply) = oneshot::channel();
	let peer = tokio::spawn(serve_preflight_flags(listener, requested, held_reply, flags));
	let mut mailbox = Mailbox::connect(&settings).await.unwrap();
	let source = MessageLocation::inbox(7, 9);
	let marked = AtomicBool::new(false);
	let is_marked = || marked.load(Ordering::Relaxed);
	timeout(PEER_TIMEOUT, async {
		tokio::join!(
			async {
				preflight_started.await.unwrap();
				marked.store(deleted_on_watch, Ordering::Relaxed);
				release_reply.send(()).unwrap();
			},
			async {
				if move_action {
					assert_eq!(
						mailbox.move_message(&source, "Archive", is_marked).await,
						Ok(MoveResult::Missing)
					);
				} else {
					assert_eq!(mailbox.mark_read(&source, is_marked).await, Ok(ReadResult::Missing));
				}
			},
		);
		drop(mailbox);
		peer.await.unwrap();
	})
	.await
	.unwrap();
}

async fn serve_preflight_flags(
	listener: TcpListener,
	requested: oneshot::Sender<()>,
	held_reply: oneshot::Receiver<()>,
	flags: &str,
) {
	let mut stream = preauthenticated_peer(listener, BASIC_CAPABILITIES).await;
	reply_to(&mut stream, SELECT_INBOX.0, SELECT_INBOX.1).await;
	let tag = read_command(&mut stream, FLAGS.0).await;
	requested.send(()).unwrap();
	held_reply.await.unwrap();
	let reply = format!("{flags}{tag} OK Flags read\r\n");
	stream.write_all(reply.as_bytes()).await.unwrap();
	let mut command = String::new();
	assert_eq!(
		stream.read_line(&mut command).await.unwrap(),
		0,
		"Unexpected mailbox write {command:?}"
	);
}
