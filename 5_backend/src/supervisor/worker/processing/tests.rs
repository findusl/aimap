//! Verifies BT 033, BT 035 and BT 059 in 2_backend-tests/.

use std::{path::Path, sync::atomic::Ordering, time::Duration};

use tokio::{
	io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
	net::{TcpListener, TcpStream},
	sync::watch,
	time::timeout,
};

use crate::{
	action_history::{Action, ActionOutcome},
	imap::{InboxSnapshot, Mailbox, Security, Session, Settings},
	model::{ConnectionSettings, MailboxSettings, State},
	rules::{ReplayCapture, RuleSave},
	store::{ConnectionStore, SubmittedRuleSave},
};

use super::{Halt, Watcher, oneshot};

const ACCOUNT: &str = "replay-account";
const PEER_TIMEOUT: Duration = Duration::from_secs(5);

fn settings(port: u16) -> ConnectionSettings {
	ConnectionSettings {
		display_name: "Invoices".to_owned(),
		preview_revision: None,
		mailbox: MailboxSettings {
			server_address: "localhost".to_owned(),
			port,
			security: Security::Unencrypted,
			credentials: None,
		},
	}
}

fn inbox() -> InboxSnapshot {
	InboxSnapshot {
		uid_validity: 83,
		uids: vec![9],
	}
}

fn rule_save() -> RuleSave {
	RuleSave {
		target_rule_id: None,
		apply_to_existing_inbox_mail: true,
		rule: serde_json::from_value(serde_json::json!({
			"title": "Read invoices", "position": 1, "continueAfterMatch": false, "match": "all",
			"conditions": [{"kind": "text", "field": "subject", "comparison": "contains", "value": "Invoice"}],
			"actions": {"markAsRead": true}
		}))
		.unwrap(),
	}
}

async fn connected_store() -> (ConnectionStore, MailboxSettings) {
	let store = ConnectionStore::open(Path::new(":memory:")).unwrap();
	let connection = store.insert(ACCOUNT.to_owned(), settings(143)).await.unwrap();
	store.set_state(ACCOUNT, State::Connected, None).await.unwrap();
	store.record_processed(ACCOUNT, inbox(), false).await.unwrap();
	(store, connection.mailbox)
}

#[expect(
	clippy::too_many_lines,
	reason = "Create the pending replay using the normal store operations"
)]
async fn replay_watcher() -> Watcher {
	let (store, mailbox) = connected_store().await;
	let id = ACCOUNT.to_owned();
	let revision = store.replay_basis(&id).await.unwrap().mailbox_revision;
	assert!(matches!(
		store
			.submit_rule_save(
				id.clone(),
				rule_save(),
				ReplayCapture::Captured(revision, Some(inbox()))
			)
			.await,
		Ok(SubmittedRuleSave::Saved(_))
	));
	let (ready, _) = watch::channel(super::super::Readiness::Pending);
	Watcher {
		contact_lost: std::sync::atomic::AtomicBool::new(false),
		stop_requested: std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
		store,
		id,
		ready,
		mailbox,
		preview_revision: None,
		reprocess: std::sync::Arc::new(tokio::sync::Notify::new()),
	}
}

#[tokio::test]
#[expect(
	clippy::too_many_lines,
	reason = "Exercise both Stop signals and then claim the same durable replay"
)]
async fn replay_claim_respects_pending_stop_or_a_closed_channel() {
	let watcher = replay_watcher().await;
	let replay = watcher.store.next_rule_replay(&watcher.id).await.unwrap().unwrap();
	for signal in [true, false] {
		let (stop, mut stopped) = oneshot::channel();
		if signal {
			stop.send(()).unwrap();
		} else {
			drop(stop);
		}
		assert!(matches!(
			watcher.claim_replay_actions(&replay, &mut stopped).await,
			Err(Halt::Cancelled)
		));
		let pending = watcher.store.next_rule_replay(&watcher.id).await.unwrap().unwrap();
		assert_eq!(pending.location, replay.location);
	}
	let (_stop, mut stopped) = oneshot::channel();
	watcher.stop_requested.store(true, std::sync::atomic::Ordering::Release);
	assert!(matches!(
		watcher.claim_replay_actions(&replay, &mut stopped).await,
		Ok(false)
	));
	assert!(watcher.store.next_rule_replay(&watcher.id).await.unwrap().is_some());
	watcher
		.stop_requested
		.store(false, std::sync::atomic::Ordering::Release);
	assert!(matches!(
		watcher.claim_replay_actions(&replay, &mut stopped).await,
		Ok(true)
	));
	assert!(watcher.store.next_rule_replay(&watcher.id).await.unwrap().is_none());
}

#[tokio::test]
async fn a_replay_claim_blocked_by_stop_records_the_collected_action() {
	let (watcher, settled) = replay_with_a_recorded_stop("Invoice for replay").await;
	assert!(watcher.store.next_rule_replay(ACCOUNT).await.unwrap().is_some());
	let entries = watcher.store.action_history(ACCOUNT.to_owned()).await.unwrap().unwrap();
	let [entry] = entries.as_slice() else {
		panic!("expected one collected action in history, found {}", entries.len());
	};
	assert!(matches!(entry.action, Action::MarkAsRead));
	assert!(matches!(entry.outcome, ActionOutcome::Skipped));
	assert!(
		entry
			.reason
			.as_deref()
			.is_some_and(|reason| reason.contains("Sorting stopped"))
	);
	assert!(matches!(settled, Err(Halt::Cancelled)));
}

#[tokio::test]
async fn a_finished_replay_without_actions_retires_during_stop() {
	let (watcher, settled) = replay_with_a_recorded_stop("Unrelated message").await;
	assert!(
		watcher.store.next_rule_replay(ACCOUNT).await.unwrap().is_none(),
		"the finished replay should not be evaluated again"
	);
	let entries = watcher.store.action_history(ACCOUNT.to_owned()).await.unwrap().unwrap();
	assert!(entries.is_empty());
	assert!(settled.is_ok());
}

#[expect(
	clippy::too_many_lines,
	reason = "Let a replay evaluate while the Stop flag is set and cancellation remains pending"
)]
async fn replay_with_a_recorded_stop(subject: &'static str) -> (Watcher, Result<(), Halt>) {
	let watcher = replay_watcher().await;
	let replay = watcher.store.next_rule_replay(ACCOUNT).await.unwrap().unwrap();
	let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
	let settings = Settings {
		host: "127.0.0.1",
		port: listener.local_addr().unwrap().port(),
		security: Security::Unencrypted,
		credentials: None,
	};
	let peer = tokio::spawn(serve_replay_headers(listener, subject));
	let mut mailbox = Mailbox::connect(&settings).await.unwrap();
	let (_stop, mut stopped) = oneshot::channel();
	watcher.stop_requested.store(true, Ordering::Release);
	let settled = timeout(
		PEER_TIMEOUT,
		watcher.process_replay(&mut mailbox, &replay, &mut stopped),
	)
	.await
	.unwrap();
	drop(mailbox);
	timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
	(watcher, settled)
}

#[expect(
	clippy::too_many_lines,
	reason = "Script a header-only evaluation before the claim fence"
)]
async fn serve_replay_headers(listener: TcpListener, subject: &str) {
	let (stream, _) = listener.accept().await.unwrap();
	let mut stream = BufReader::new(stream);
	stream.write_all(b"* PREAUTH Test peer ready\r\n").await.unwrap();
	let headers = format!("Subject: {subject}\r\n\r\n");
	let fetched = format!(
		"* 1 FETCH (UID 9 FLAGS () BODY[HEADER.FIELDS (From Subject Message-ID)] {{{}}}\r\n{headers})\r\n",
		headers.len()
	);
	let commands = [
		("CAPABILITY", "* CAPABILITY IMAP4rev1 IDLE MOVE\r\n"),
		("SELECT INBOX", "* 1 EXISTS\r\n* OK [UIDVALIDITY 83] UIDs valid\r\n"),
		(
			"UID FETCH 9 (UID FLAGS BODY.PEEK[HEADER.FIELDS (From Subject Message-ID)])",
			fetched.as_str(),
		),
	];
	reply_to_commands(&mut stream, commands).await;
	let mut line = String::new();
	assert_eq!(
		stream.read_line(&mut line).await.unwrap(),
		0,
		"Unexpected mailbox write {line:?}"
	);
}

async fn reply_to_commands<'a>(
	stream: &mut BufReader<TcpStream>,
	commands: impl IntoIterator<Item = (&'a str, &'a str)>,
) {
	let mut line = String::new();
	for (command, data) in commands {
		stream.read_line(&mut line).await.unwrap();
		let (tag, actual) = line.trim_end().split_once(' ').unwrap();
		assert_eq!(actual, command);
		stream
			.write_all(format!("{data}{tag} OK Complete\r\n").as_bytes())
			.await
			.unwrap();
		line.clear();
	}
}

#[tokio::test]
async fn an_ineligible_reprocessing_candidate_needs_no_command_session() {
	for (uid_validity, marked) in [(84, false), (83, true)] {
		let mut watcher = replay_watcher().await;
		watcher.store.set_dry_run(ACCOUNT, true).await.unwrap();
		watcher.store.record_processed(ACCOUNT, inbox(), true).await.unwrap();
		watcher.store.set_dry_run(ACCOUNT, false).await.unwrap();
		let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
		watcher.mailbox = settings(listener.local_addr().unwrap().port()).mailbox;
		let peer = tokio::spawn(serve_watcher_only(listener, uid_validity, marked));
		let host = watcher.mailbox.imap_host();
		let mut session = Session::connect(&watcher.mailbox.imap_settings(&host)).await.unwrap();
		assert_eq!(session.is_marked(9), marked);

		let last_scan = InboxSnapshot {
			uid_validity,
			uids: vec![9],
		};
		let mut mailbox = None;
		let (_stop, mut stopped) = oneshot::channel();
		let result = timeout(
			PEER_TIMEOUT,
			watcher.process_reprocessing(&last_scan, &mut session, &mut mailbox, &mut stopped),
		)
		.await
		.unwrap();
		assert!(
			result.is_ok(),
			"reprocessing opened a command session for an ineligible message"
		);
		assert!(watcher.store.next_dry_run_candidate(ACCOUNT).await.unwrap().is_none());
		drop(session);
		timeout(PEER_TIMEOUT, peer).await.unwrap().unwrap();
	}
}

async fn serve_watcher_only(listener: TcpListener, uid_validity: u32, marked: bool) {
	let (stream, _) = listener.accept().await.unwrap();
	drop(listener);
	let mut stream = BufReader::new(stream);
	stream.write_all(b"* PREAUTH Test peer ready\r\n").await.unwrap();
	let selected = format!("* 1 EXISTS\r\n* OK [UIDVALIDITY {uid_validity}] UIDs valid\r\n");
	reply_to_commands(
		&mut stream,
		[
			("CAPABILITY", "* CAPABILITY IMAP4rev1 IDLE MOVE\r\n"),
			("SELECT INBOX", selected.as_str()),
		],
	)
	.await;
	let mut line = String::new();
	stream.read_line(&mut line).await.unwrap();
	assert!(line.ends_with(" IDLE\r\n"));
	if marked {
		stream
			.write_all(b"* 1 FETCH (UID 9 FLAGS (\\Deleted))\r\n")
			.await
			.unwrap();
	}
	stream.write_all(b"+ idling\r\n").await.unwrap();
	line.clear();
	assert_eq!(stream.read_line(&mut line).await.unwrap(), 0);
}

#[tokio::test]
#[expect(
	clippy::too_many_lines,
	reason = "Compare old and fresh captures of otherwise identical inbox IDs"
)]
async fn a_replaced_mailbox_cannot_inherit_an_older_capture_with_the_same_uid() {
	let (store, _) = connected_store().await;
	let old = store.replay_basis(ACCOUNT).await.unwrap().mailbox_revision;
	store.update(ACCOUNT.to_owned(), settings(1143), true).await.unwrap();
	store.set_state(ACCOUNT, State::Connected, None).await.unwrap();
	store.record_processed(ACCOUNT, inbox(), false).await.unwrap();
	let current = store.replay_basis(ACCOUNT).await.unwrap().mailbox_revision;

	store
		.submit_rule_save(
			ACCOUNT.to_owned(),
			rule_save(),
			ReplayCapture::Captured(old, Some(inbox())),
		)
		.await
		.ok();
	assert!(store.list_rules(ACCOUNT).await.unwrap().is_empty());
	assert!(store.next_rule_replay(ACCOUNT).await.unwrap().is_none());

	let result = store
		.submit_rule_save(
			ACCOUNT.to_owned(),
			rule_save(),
			ReplayCapture::Captured(current, Some(inbox())),
		)
		.await;
	assert!(matches!(result, Ok(SubmittedRuleSave::Saved(_))));
	let candidate = store.next_rule_replay(ACCOUNT).await.unwrap().unwrap();
	assert_eq!((candidate.location.uid_validity, candidate.location.uid), (83, 9));
}
