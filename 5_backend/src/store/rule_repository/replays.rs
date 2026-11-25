use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::{
	Error,
	imap::{INBOX, InboxSnapshot},
	model::MailboxSettings,
	rules::{Filter, ReplayCapture},
};

use super::{ConnectionStore, decode, encode};

const ELIGIBLE_INBOX: &str = "
	SELECT uid_validity, uid FROM processing_history
	WHERE connection_id = ?1 AND mailbox = ?2 AND outcome = 'processed'
	UNION ALL
	SELECT a.uid_validity, a.uid FROM processing_history_aliases a
	JOIN processing_history h ON h.connection_id = a.connection_id AND h.mailbox = a.mailbox
	AND h.uid_validity = a.original_uid_validity AND h.uid = a.original_uid
	WHERE a.connection_id = ?1 AND a.mailbox = ?2 AND h.outcome = 'processed'";

pub(crate) struct RuleReplay {
	pub(crate) filter: Filter,
	pub(crate) uid_validity: u32,
	pub(crate) uid: u32,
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

	pub(crate) async fn has_rule_replay(&self, id: &str) -> Result<bool, Error> {
		let id = id.to_owned();
		self.run(move |database| {
			database.query_row(
				"SELECT EXISTS(SELECT 1 FROM rule_replays WHERE connection_id = ?1)",
				[id],
				|row| row.get(0),
			)
		})
		.await
	}

	/// Claim one candidate before any external effects so it can't be applied twice.
	pub(crate) async fn take_rule_replay(&self, id: &str) -> Result<Option<RuleReplay>, Error> {
		let id = id.to_owned();
		self.run(move |database| take_rule_replay(database, &id)).await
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
	let ReplayCapture::Captured(Some((mailbox_revision, InboxSnapshot { uid_validity, uids }))) = capture else {
		return Ok(());
	};
	if uids.is_empty() || !current_revision(database, id, mailbox_revision)? {
		return Ok(());
	}
	database.execute(
		"INSERT INTO rule_replays (connection_id, filter, uid_validity) VALUES (?1, ?2, ?3)",
		params![id, encode(filter)?, uid_validity],
	)?;
	write_candidates(database, id, database.last_insert_rowid(), uid_validity, &uids)
}

fn current_revision(database: &Connection, id: &str, revision: i64) -> rusqlite::Result<bool> {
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

fn take_rule_replay(database: &mut Connection, id: &str) -> rusqlite::Result<Option<RuleReplay>> {
	let transaction = database.transaction()?;
	let Some((sequence, candidate)) = next_candidate(&transaction, id)? else {
		return Ok(None);
	};
	transaction.execute(
		"DELETE FROM rule_replay_messages WHERE replay_sequence = ?1 AND uid = ?2",
		params![sequence, candidate.uid],
	)?;
	transaction.execute(
		"DELETE FROM rule_replays WHERE sequence = ?1
		 AND NOT EXISTS (SELECT 1 FROM rule_replay_messages WHERE replay_sequence = ?1)",
		[sequence],
	)?;
	transaction.commit()?;
	Ok(Some(candidate))
}

fn next_candidate(database: &Connection, id: &str) -> rusqlite::Result<Option<(i64, RuleReplay)>> {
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

fn read_candidate(row: &Row<'_>) -> rusqlite::Result<(i64, RuleReplay)> {
	Ok((
		row.get(0)?,
		RuleReplay {
			filter: decode(row, 1)?,
			uid_validity: row.get(2)?,
			uid: row.get(3)?,
		},
	))
}
