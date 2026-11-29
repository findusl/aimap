use rusqlite::{Connection, OptionalExtension, params};

use crate::{Error, imap::MessageLocation, model::SavedConnection};

use super::{ConnectionStore, Outcome, SUMMARY_FIELDS, read_summary};

pub(crate) struct DryRunCandidate {
	pub(crate) pass: i64,
	pub(crate) location: MessageLocation,
}

impl ConnectionStore {
	pub(crate) async fn set_dry_run(&self, id: &str, enabled: bool) -> Result<SavedConnection, Error> {
		let id = id.to_owned();
		self.run(move |database| {
			let transaction = database.transaction()?;
			if enabled {
				// Preserve work that still needed enforcement when the user turned previews back on.
				transaction.execute(
					"INSERT INTO dry_run_messages (connection_id, uid_validity, uid)
					 SELECT p.connection_id, m.uid_validity, m.uid FROM dry_run_passes p
					 JOIN dry_run_pass_messages m ON m.pass = p.sequence WHERE p.connection_id = ?1
					 ON CONFLICT DO NOTHING",
					[&id],
				)?;
			}
			transaction.execute("DELETE FROM dry_run_passes WHERE connection_id = ?1", [&id])?;
			if !enabled {
				schedule_pass(&transaction, &id)?;
				transaction.execute(
					"DELETE FROM rule_replay_messages WHERE preview_started = 1 AND replay_sequence IN
					 (SELECT sequence FROM rule_replays WHERE connection_id = ?1)",
					[&id],
				)?;
				transaction.execute(
					"DELETE FROM rule_replays WHERE connection_id = ?1 AND NOT EXISTS
					 (SELECT 1 FROM rule_replay_messages WHERE replay_sequence = rule_replays.sequence)",
					[&id],
				)?;
				transaction.execute("DELETE FROM dry_run_messages WHERE connection_id = ?1", [&id])?;
			}
			let sql = format!(
				"UPDATE connections SET dry_run = ?2,
				 state = CASE WHEN state = 'connected' THEN 'reconnecting' ELSE state END
				 WHERE id = ?1 RETURNING {SUMMARY_FIELDS}"
			);
			let updated = transaction.query_row(&sql, params![id, enabled], read_summary)?;
			transaction.commit()?;
			Ok(updated)
		})
		.await
	}

	pub(crate) async fn schedule_preview(&self, id: &str) -> Result<(), Error> {
		let id = id.to_owned();
		self.run(move |database| {
			let transaction = database.transaction()?;
			schedule_pass(&transaction, &id)?;
			transaction.commit()
		})
		.await
	}

	pub(crate) async fn next_dry_run_candidate(&self, id: &str) -> Result<Option<DryRunCandidate>, Error> {
		let id = id.to_owned();
		self.run(move |database| {
			database
				.query_row(
					"SELECT p.sequence, m.uid_validity, m.uid FROM dry_run_passes p
					 JOIN dry_run_pass_messages m ON m.pass = p.sequence WHERE p.connection_id = ?1
					 ORDER BY p.sequence, m.uid_validity, m.uid LIMIT 1",
					[id],
					|row| {
						Ok(DryRunCandidate {
							pass: row.get(0)?,
							location: MessageLocation::inbox(row.get(1)?, row.get(2)?),
						})
					},
				)
				.optional()
		})
		.await
	}

	pub(crate) async fn discard_dry_run_candidate(&self, candidate: DryRunCandidate) -> Result<(), Error> {
		self.run(move |database| {
			let transaction = database.transaction()?;
			retire_candidate(&transaction, candidate.pass, &candidate.location)?;
			transaction.commit()
		})
		.await
	}
}

fn schedule_pass(database: &Connection, id: &str) -> rusqlite::Result<()> {
	database.execute("INSERT INTO dry_run_passes (connection_id) VALUES (?1)", [id])?;
	let pass = database.last_insert_rowid();
	let count = database.execute(
		"INSERT INTO dry_run_pass_messages (pass, uid_validity, uid)
		 SELECT ?2, uid_validity, uid FROM dry_run_messages WHERE connection_id = ?1",
		params![id, pass],
	)?;
	if count == 0 {
		database.execute("DELETE FROM dry_run_passes WHERE sequence = ?1", [pass])?;
	}
	Ok(())
}

pub(super) fn retire_candidate(database: &Connection, pass: i64, location: &MessageLocation) -> rusqlite::Result<()> {
	database.execute(
		"DELETE FROM dry_run_pass_messages WHERE pass = ?1 AND uid_validity = ?2 AND uid = ?3",
		params![pass, location.uid_validity, location.uid],
	)?;
	database.execute(
		"DELETE FROM dry_run_passes WHERE sequence = ?1
		 AND NOT EXISTS (SELECT 1 FROM dry_run_pass_messages WHERE pass = ?1)",
		[pass],
	)?;
	Ok(())
}

pub(super) fn write_preview_outcome(
	database: &Connection,
	id: &str,
	message: &MessageLocation,
	outcome: Option<Outcome>,
) -> rusqlite::Result<()> {
	database.execute(
		"INSERT INTO dry_run_messages (connection_id, uid_validity, uid, outcome) VALUES (?1, ?2, ?3, ?4)
		 ON CONFLICT (connection_id, uid_validity, uid) DO UPDATE
		 SET outcome = coalesce(excluded.outcome, dry_run_messages.outcome)",
		params![id, message.uid_validity, message.uid, outcome.map(Outcome::code)],
	)?;
	Ok(())
}

pub(super) fn clear_mailbox(database: &Connection, id: &str) -> rusqlite::Result<()> {
	database.execute("DELETE FROM dry_run_messages WHERE connection_id = ?1", [id])?;
	database.execute("DELETE FROM dry_run_passes WHERE connection_id = ?1", [id])?;
	Ok(())
}
