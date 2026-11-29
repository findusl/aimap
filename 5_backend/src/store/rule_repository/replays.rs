use std::{
	collections::HashSet,
	sync::{
		Arc,
		atomic::{AtomicBool, Ordering},
	},
};

use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};

use crate::{
	Error,
	action_history::RecordedAction,
	imap::{INBOX, InboxSnapshot, MessageLocation},
	model::MailboxSettings,
	rules::{Filter, ReplayCapture},
	store::{Outcome, action_history::write_actions, dry_run::write_preview_outcome, history::write_sorting_outcome},
};

use super::{ConnectionStore, decode, encode};

const ELIGIBLE_INBOX: &str = "
	SELECT uid_validity, uid FROM processing_history
	WHERE connection_id = ?1 AND mailbox = ?2 AND outcome = 'processed'
	UNION ALL
	SELECT a.uid_validity, a.uid FROM processing_history_aliases a
	JOIN processing_history h ON h.connection_id = a.connection_id AND h.mailbox = a.mailbox
	AND h.uid_validity = a.original_uid_validity AND h.uid = a.original_uid
	WHERE a.connection_id = ?1 AND a.mailbox = ?2 AND h.outcome = 'processed'
	UNION
	SELECT uid_validity, uid FROM dry_run_messages WHERE connection_id = ?1 AND outcome = 'processed'";

pub(crate) struct RuleReplay {
	sequence: i64,
	pub(crate) filter: Filter,
	pub(crate) location: MessageLocation,
}

pub(crate) struct ReplayBasis {
	pub(crate) mailbox: MailboxSettings,
	pub(crate) mailbox_revision: i64,
	pub(crate) processed: HashSet<(u32, u32)>,
}

impl ConnectionStore {
	pub(crate) async fn replay_basis(&self, id: &str) -> Result<ReplayBasis, Error> {
		let id = id.to_owned();
		self.run(move |database| replay_basis(database, &id)).await
	}

	pub(crate) fn replay_wakeups(&self) -> tokio::sync::broadcast::Receiver<String> {
		self.replay_wakeup.subscribe()
	}

	pub(crate) async fn next_rule_replay(&self, id: &str) -> Result<Option<RuleReplay>, Error> {
		let id = id.to_owned();
		self.run(move |database| next_candidate(database, &id)).await
	}

	/// Retire a settled candidate or claim its upcoming action plan before any IMAP write.
	pub(crate) async fn retire_rule_replay(
		&self,
		id: &str,
		replay: &RuleReplay,
		outcome: Outcome,
		stop_requested: Option<Arc<AtomicBool>>,
	) -> Result<bool, Error> {
		let id = id.to_owned();
		let sequence = replay.sequence;
		let location = replay.location.clone();
		self.run(move |database| {
			retire_candidate(database, &id, sequence, &location, outcome, stop_requested.as_deref())
		})
		.await
	}

	pub(crate) async fn begin_rule_preview(&self, id: &str, replay: &RuleReplay) -> Result<(), Error> {
		let id = id.to_owned();
		let sequence = replay.sequence;
		let location = replay.location.clone();
		self.run(move |database| {
			let transaction = database.transaction()?;
			transaction.execute(
				"UPDATE rule_replay_messages SET preview_started = 1 WHERE replay_sequence = ?1 AND uid = ?2",
				params![sequence, location.uid],
			)?;
			write_preview_outcome(&transaction, &id, &location, None)?;
			transaction.commit()
		})
		.await
	}

	pub(crate) async fn finish_rule_preview(
		&self,
		id: &str,
		replay: &RuleReplay,
		outcome: Option<Outcome>,
		actions: &[RecordedAction],
	) -> Result<(), Error> {
		let id = id.to_owned();
		let sequence = replay.sequence;
		let location = replay.location.clone();
		let actions = actions.to_vec();
		self.run(move |database| {
			let transaction = database.transaction()?;
			if delete_candidate(&transaction, &id, sequence, &location)? {
				write_preview_outcome(&transaction, &id, &location, outcome)?;
				write_actions(&transaction, &id, &actions)?;
			}
			transaction.commit()
		})
		.await
	}
}

fn replay_basis(database: &Connection, id: &str) -> rusqlite::Result<ReplayBasis> {
	use crate::store::{SUMMARY_FIELDS, read_settings};
	let sql = format!("SELECT {SUMMARY_FIELDS}, password, mailbox_revision FROM connections WHERE id = ?1");
	let (mailbox, mailbox_revision) = database.query_row(&sql, [id], |row| {
		Ok((read_settings(row)?.0.mailbox, row.get("mailbox_revision")?))
	})?;
	let mut statement = database.prepare(ELIGIBLE_INBOX)?;
	let processed = statement
		.query_map(params![id, INBOX], |row| Ok((row.get(0)?, row.get(1)?)))?
		.collect::<rusqlite::Result<_>>()?;
	Ok(ReplayBasis {
		mailbox,
		mailbox_revision,
		processed,
	})
}

pub(super) fn record_replay(
	database: &Connection,
	id: &str,
	filter: &Filter,
	capture: ReplayCapture,
) -> rusqlite::Result<()> {
	let ReplayCapture::Captured(_, Some(InboxSnapshot { uid_validity, uids })) = capture else {
		return Ok(());
	};
	if uids.is_empty() {
		return Ok(());
	}
	database.execute(
		"INSERT INTO rule_replays (connection_id, filter, uid_validity) VALUES (?1, ?2, ?3)",
		params![id, encode(filter)?, uid_validity],
	)?;
	write_candidates(database, id, database.last_insert_rowid(), uid_validity, &uids)
}

pub(super) fn current_revision(database: &Connection, id: &str, revision: i64) -> rusqlite::Result<bool> {
	database.query_row(
		"SELECT mailbox_revision = ?2 FROM connections WHERE id = ?1",
		params![id, revision],
		|row| row.get(0),
	)
}

fn write_candidates(
	database: &Connection,
	id: &str,
	sequence: i64,
	uid_validity: u32,
	uids: &[u32],
) -> rusqlite::Result<()> {
	let sql = format!(
		"INSERT INTO rule_replay_messages (replay_sequence, uid)
		 SELECT ?3, uid FROM ({ELIGIBLE_INBOX}) WHERE uid_validity = ?4
		 AND uid IN (SELECT value FROM json_each(?5))"
	);
	let count = database.execute(&sql, params![id, INBOX, sequence, uid_validity, encode(&uids)?])?;
	if count == 0 {
		database.execute("DELETE FROM rule_replays WHERE sequence = ?1", [sequence])?;
	}
	Ok(())
}

fn retire_candidate(
	database: &mut Connection,
	id: &str,
	sequence: i64,
	location: &MessageLocation,
	outcome: Outcome,
	stop_requested: Option<&AtomicBool>,
) -> rusqlite::Result<bool> {
	let transaction = database.transaction_with_behavior(TransactionBehavior::Immediate)?;
	if stop_requested.is_some_and(|stopped| stopped.load(Ordering::Acquire)) {
		return Ok(false);
	}
	let retired = delete_candidate(&transaction, id, sequence, location)?;
	if retired && outcome == Outcome::Failed {
		write_sorting_outcome(&transaction, id, location, &[], outcome)?;
	}
	transaction.commit()?;
	Ok(retired)
}

fn delete_candidate(
	database: &Connection,
	id: &str,
	sequence: i64,
	location: &MessageLocation,
) -> rusqlite::Result<bool> {
	let retired = database.execute(
		"DELETE FROM rule_replay_messages WHERE replay_sequence = ?1 AND uid = ?2 AND EXISTS
		 (SELECT 1 FROM rule_replays WHERE sequence = ?1 AND connection_id = ?3 AND uid_validity = ?4)",
		params![sequence, location.uid, id, location.uid_validity],
	)? == 1;
	database.execute(
		"DELETE FROM rule_replays WHERE sequence = ?1
		 AND NOT EXISTS (SELECT 1 FROM rule_replay_messages WHERE replay_sequence = ?1)",
		[sequence],
	)?;
	Ok(retired)
}

fn next_candidate(database: &Connection, id: &str) -> rusqlite::Result<Option<RuleReplay>> {
	database
		.query_row(
			"SELECT r.sequence, r.filter, r.uid_validity, m.uid
		 FROM rule_replays r JOIN rule_replay_messages m ON m.replay_sequence = r.sequence
		 WHERE r.connection_id = ?1 ORDER BY r.sequence, m.uid LIMIT 1",
			[id],
			read_candidate,
		)
		.optional()
}

fn read_candidate(row: &Row<'_>) -> rusqlite::Result<RuleReplay> {
	Ok(RuleReplay {
		sequence: row.get(0)?,
		filter: decode(row, 1)?,
		location: MessageLocation::inbox(row.get(2)?, row.get(3)?),
	})
}
