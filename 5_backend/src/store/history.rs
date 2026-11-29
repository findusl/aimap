use std::{collections::HashSet, sync::Arc};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::{
	Error,
	action_history::RecordedAction,
	imap::{INBOX, InboxSnapshot, MessageLocation},
};

use super::{
	ConnectionStore,
	action_history::write_actions,
	dry_run,
	rule_repository::{current_revision, decode, encode, retire_saved_rule_preview},
};

#[derive(Clone, Copy, Deserialize, PartialEq, Eq, Serialize)]
pub(crate) enum Outcome {
	Processed,
	Failed,
}

#[derive(Deserialize, Serialize)]
pub(crate) struct SortingOutcome {
	pub(crate) message: MessageLocation,
	pub(crate) aliases: Vec<MessageLocation>,
	pub(crate) outcome: Option<Outcome>,
	pub(crate) actions: Vec<RecordedAction>,
	#[serde(default)]
	pub(crate) preview_revision: Option<i64>,
	#[serde(default)]
	pub(crate) reprocessing: Option<Reprocessing>,
}

#[derive(Deserialize, Serialize)]
pub(crate) enum Reprocessing {
	Pass(i64),
	SavedRule(i64),
}

impl Outcome {
	pub(super) fn code(self) -> &'static str {
		match self {
			Self::Processed => "processed",
			Self::Failed => "failed",
		}
	}
}

impl ConnectionStore {
	pub(crate) async fn unprocessed_inbox(
		&self,
		id: &str,
		mut snapshot: InboxSnapshot,
	) -> Result<InboxSnapshot, Error> {
		let id = id.to_owned();
		self.run(move |database| {
			if let (Some(first), Some(last)) = (snapshot.uids.first(), snapshot.uids.last()) {
				let known = known_inbox_uids(database, &id, snapshot.uid_validity, *first, *last)?;
				snapshot.uids.retain(|uid| !known.contains(uid));
			}
			Ok(snapshot)
		})
		.await
	}

	pub(crate) async fn record_processed(&self, id: &str, snapshot: InboxSnapshot, dry_run: bool) -> Result<(), Error> {
		let id = id.to_owned();
		self.run(move |database| {
			let transaction = database.transaction()?;
			if dry_run {
				for uid in snapshot.uids {
					let message = MessageLocation::inbox(snapshot.uid_validity, uid);
					dry_run::write_preview_outcome(&transaction, &id, &message, Some(Outcome::Processed))?;
				}
			} else {
				write_processed(&transaction, &id, snapshot)?;
			}
			transaction.commit()
		})
		.await
	}

	pub(crate) fn queue_sorting_outcome(&self, id: &str, outcome: SortingOutcome) {
		// Keep the settled effects available even if Stop interrupts a failed SQLite write.
		self.pending_sorting
			.lock()
			.expect("pending sorting outcomes")
			.entry(id.to_owned())
			.or_default()
			.push(outcome);
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Commit the queued action and processing records together before dropping them"
	)]
	pub(crate) async fn flush_sorting_outcomes(&self, id: &str) -> Result<(), Error> {
		let id = id.to_owned();
		let pending = Arc::clone(&self.pending_sorting);
		self.run(move |database| {
			let mut pending = pending.lock().expect("pending sorting outcomes");
			let durable = read_pending_outcomes(database, &id)?;
			let buffered = pending.get(&id).map_or(&[][..], Vec::as_slice);
			if durable.is_empty() && buffered.is_empty() {
				return Ok(());
			}
			let result = settle_outcomes(database, &id, &durable, buffered);
			// Preserve finalized outcomes across process restarts if SQLite can still accept other writes.
			if result.is_ok() || (!buffered.is_empty() && stage_outcomes(database, &id, buffered).is_ok()) {
				pending.remove(&id);
			}
			result
		})
		.await
	}
}

pub(super) fn read_pending_outcomes(database: &Connection, id: &str) -> rusqlite::Result<Vec<SortingOutcome>> {
	let mut query =
		database.prepare("SELECT details FROM pending_sorting_outcomes WHERE connection_id = ?1 ORDER BY sequence")?;
	query.query_map([id], |row| decode(row, 0))?.collect()
}

fn settle_outcomes(
	database: &mut Connection,
	id: &str,
	durable: &[SortingOutcome],
	buffered: &[SortingOutcome],
) -> rusqlite::Result<()> {
	let transaction = database.transaction()?;
	for sorted in durable.iter().chain(buffered) {
		let writes_to_current_target = if let Some(revision) = sorted.preview_revision {
			current_revision(&transaction, id, revision)?
		} else {
			true
		};
		if writes_to_current_target {
			write_processing_result(&transaction, id, sorted)?;
		}
		write_actions(&transaction, id, &sorted.actions)?;
	}
	if !durable.is_empty() {
		transaction.execute("DELETE FROM pending_sorting_outcomes WHERE connection_id = ?1", [id])?;
	}
	transaction.commit()
}

fn write_processing_result(database: &Connection, id: &str, sorted: &SortingOutcome) -> rusqlite::Result<()> {
	if sorted.preview_revision.is_some() {
		dry_run::write_preview_outcome(database, id, &sorted.message, sorted.outcome)?;
	} else if let Some(outcome) = sorted.outcome {
		write_sorting_outcome(database, id, &sorted.message, &sorted.aliases, outcome)?;
	}
	match sorted.reprocessing {
		Some(Reprocessing::Pass(pass)) => dry_run::retire_candidate(database, pass, &sorted.message)?,
		Some(Reprocessing::SavedRule(sequence)) => {
			retire_saved_rule_preview(database, id, sequence, &sorted.message)?;
		}
		None => (),
	}
	Ok(())
}

fn stage_outcomes(database: &mut Connection, id: &str, buffered: &[SortingOutcome]) -> rusqlite::Result<()> {
	let transaction = database.transaction()?;
	for sorted in buffered {
		transaction.execute(
			"INSERT INTO pending_sorting_outcomes (connection_id, details) VALUES (?1, ?2)",
			params![id, encode(sorted)?],
		)?;
	}
	transaction.commit()
}

pub(super) fn write_sorting_outcome(
	database: &Connection,
	id: &str,
	message: &MessageLocation,
	aliases: &[MessageLocation],
	outcome: Outcome,
) -> rusqlite::Result<()> {
	let (original_validity, original_uid) = original_inbox_key(database, id, message)?;
	database.execute(
		"INSERT INTO processing_history (connection_id, mailbox, uid_validity, uid, outcome)
		 VALUES (?1, ?2, ?3, ?4, ?5)
		 ON CONFLICT (connection_id, mailbox, uid_validity, uid) DO UPDATE SET outcome = 'failed'
		 WHERE excluded.outcome = 'failed'",
		params![id, message.folder, original_validity, original_uid, outcome.code()],
	)?;
	if !aliases.is_empty() {
		write_aliases(database, id, (original_validity, original_uid), aliases)?;
	}
	Ok(())
}

fn known_inbox_uids(
	database: &Connection,
	id: &str,
	validity: u32,
	first: u32,
	last: u32,
) -> rusqlite::Result<HashSet<u32>> {
	let mut query = database.prepare(
		"SELECT uid FROM processing_history WHERE connection_id = ?1 AND mailbox = ?2
		 AND uid_validity = ?3 AND uid BETWEEN ?4 AND ?5
		 UNION ALL
		 SELECT uid FROM processing_history_aliases WHERE connection_id = ?1 AND mailbox = ?2
		 AND uid_validity = ?3 AND uid BETWEEN ?4 AND ?5
		 UNION ALL
		 SELECT uid FROM dry_run_messages WHERE connection_id = ?1 AND outcome IS NOT NULL
		 AND uid_validity = ?3 AND uid BETWEEN ?4 AND ?5
		 UNION ALL
		 SELECT m.uid FROM dry_run_passes p JOIN dry_run_pass_messages m ON m.pass = p.sequence
		 WHERE p.connection_id = ?1 AND m.uid_validity = ?3 AND m.uid BETWEEN ?4 AND ?5",
	)?;
	query
		.query_map(params![id, INBOX, validity, first, last], |row| row.get(0))?
		.collect()
}

fn write_processed(database: &Connection, id: &str, snapshot: InboxSnapshot) -> rusqlite::Result<()> {
	let mut insert = database.prepare(
		"INSERT INTO processing_history (connection_id, mailbox, uid_validity, uid, outcome)
		 VALUES (?1, ?2, ?3, ?4, 'processed')
		 ON CONFLICT (connection_id, mailbox, uid_validity, uid) DO NOTHING",
	)?;
	for uid in snapshot.uids {
		insert.execute(params![id, INBOX, snapshot.uid_validity, uid])?;
	}
	Ok(())
}

fn original_inbox_key(database: &Connection, id: &str, message: &MessageLocation) -> rusqlite::Result<(u32, u32)> {
	let alias = database
		.query_row(
			"SELECT original_uid_validity, original_uid FROM processing_history_aliases
		 WHERE connection_id = ?1 AND mailbox = ?2 AND uid_validity = ?3 AND uid = ?4",
			params![id, message.folder, message.uid_validity, message.uid],
			|row| Ok((row.get(0)?, row.get(1)?)),
		)
		.optional()?;
	Ok(alias.unwrap_or((message.uid_validity, message.uid)))
}

#[expect(
	clippy::too_many_lines,
	reason = "Map each inbox UID to the original arrival's history record"
)]
fn write_aliases(
	database: &Connection,
	id: &str,
	(original_validity, original_uid): (u32, u32),
	aliases: &[MessageLocation],
) -> rusqlite::Result<()> {
	let mut insert = database.prepare(
		"INSERT INTO processing_history_aliases
		 (connection_id, mailbox, uid_validity, uid, original_uid_validity, original_uid)
		 VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT DO NOTHING",
	)?;
	for alias in aliases {
		insert.execute(params![
			id,
			INBOX,
			alias.uid_validity,
			alias.uid,
			original_validity,
			original_uid
		])?;
	}
	Ok(())
}
