use rusqlite::{Connection, OptionalExtension, Row, params, types::ValueRef};
use uuid::Uuid;

use crate::{
	Error,
	model::State,
	rules::{INBOX_CHECK_FAILED, ReplayCapture, RuleSave, RuleSaveStatus, SavedRule},
};

use super::{
	ConnectionStore, Query, RuleStoreError, decode, encode,
	replays::{current_revision, record_replay},
	rule_order, validate_save, write_rule,
};

pub(crate) enum SubmittedRuleSave {
	Saved(SavedRule),
	Queued(String),
	NeedsReplayCapture(RuleSave),
}

pub(crate) struct QueuedRuleSave {
	pub(crate) id: String,
	pub(crate) apply_to_existing_inbox_mail: bool,
}

impl ConnectionStore {
	pub(crate) async fn submit_rule_save(
		&self,
		id: String,
		save: RuleSave,
		replay: ReplayCapture,
	) -> Result<SubmittedRuleSave, RuleStoreError> {
		let wake = save.apply_to_existing_inbox_mail.then(|| id.clone());
		let result = self.run(move |database| submit(database, &id, save, replay)).await??;
		if let Some(id) = wake
			&& matches!(result, SubmittedRuleSave::Saved(_))
		{
			let _ = self.replay_wakeup.send(id);
		}
		Ok(result)
	}

	pub(crate) async fn rule_save_status(&self, id: String, save_id: String) -> Result<RuleSaveStatus, RuleStoreError> {
		self.run(move |database| {
			database
				.query_row(
					"SELECT result FROM rule_saves WHERE connection_id = ?1 AND id = ?2",
					params![id, save_id],
					read_save_status,
				)
				.optional()
		})
		.await?
		.ok_or(RuleStoreError::SaveNotFound)
	}

	/// Start the barrier before publishing readiness for a newly selected INBOX.
	#[expect(
		clippy::too_many_lines,
		reason = "Set the initial catch-up boundary and connection readiness atomically"
	)]
	pub(crate) async fn begin_rule_save_catchup(
		&self,
		id: &str,
		uid_validity: u32,
		through_uid: u32,
	) -> Result<u32, Error> {
		let id = id.to_owned();
		self.run(move |database| {
			database.query_row(
				"UPDATE connections SET
				 catchup_through_uid = CASE WHEN rule_save_barrier AND catchup_uid_validity = ?2
				 THEN coalesce(catchup_through_uid, ?3) ELSE ?3 END,
				 catchup_uid_validity = ?2, rule_save_barrier = 1,
				 state = ?4, start_failure_code = NULL, start_failure_message = NULL
				 WHERE id = ?1 RETURNING catchup_through_uid",
				params![id, uid_validity, through_uid, State::Connected.code()],
				|row| row.get(0),
			)
		})
		.await
	}

	/// Drain submissions in order after the waiting inbox set is processed. Returning None releases the barrier.
	pub(crate) async fn next_queued_rule_save(&self, id: &str) -> Result<Option<QueuedRuleSave>, Error> {
		let id = id.to_owned();
		self.run(move |database| next_queued_rule_save(database, &id)).await
	}

	pub(crate) async fn finish_queued_rule_save(
		&self,
		id: &str,
		save_id: String,
		replay: ReplayCapture,
	) -> Result<(), Error> {
		let wake = matches!(replay, ReplayCapture::Captured(_, Some(_))).then(|| id.to_owned());
		let id = id.to_owned();
		self.run(move |database| finish_queued_rule_save(database, &id, &save_id, replay))
			.await?;
		if let Some(id) = wake {
			let _ = self.replay_wakeup.send(id);
		}
		Ok(())
	}
}

fn read_save_status(row: &Row<'_>) -> rusqlite::Result<RuleSaveStatus> {
	match row.get_ref(0)? {
		ValueRef::Null => Ok(RuleSaveStatus::Queued),
		_ => decode(row, 0),
	}
}

#[expect(
	clippy::too_many_lines,
	reason = "Check the saved rule and barrier in the same transaction that accepts it"
)]
fn submit(database: &mut Connection, id: &str, save: RuleSave, replay: ReplayCapture) -> Query<SubmittedRuleSave> {
	let transaction = database.transaction()?;
	let Some(held) = barrier(&transaction, id)? else {
		return Ok(Err(RuleStoreError::ConnectionNotFound));
	};
	let order = rule_order(&transaction, id)?;
	let index = match validate_save(&order, &save) {
		Ok(index) => index,
		Err(error) => return Ok(Err(error)),
	};
	let outcome = if held {
		SubmittedRuleSave::Queued(enqueue_save(&transaction, id, &save)?)
	} else if save.apply_to_existing_inbox_mail && matches!(replay, ReplayCapture::Needed) {
		return Ok(Ok(SubmittedRuleSave::NeedsReplayCapture(save)));
	} else if !replay_available(&transaction, id, &save, &replay)? {
		return Ok(Err(RuleStoreError::ReplayUnavailable));
	} else {
		SubmittedRuleSave::Saved(save_with_replay(&transaction, id, order, index, save, replay)?)
	};
	transaction.commit()?;
	Ok(Ok(outcome))
}

fn replay_available(
	database: &Connection,
	id: &str,
	save: &RuleSave,
	replay: &ReplayCapture,
) -> rusqlite::Result<bool> {
	if !save.apply_to_existing_inbox_mail {
		return Ok(true);
	}
	match replay {
		ReplayCapture::Captured(mailbox_revision, _) => current_revision(database, id, *mailbox_revision),
		ReplayCapture::Unavailable => Ok(false),
		ReplayCapture::Needed => Err(rusqlite::Error::InvalidQuery),
	}
}

fn save_with_replay(
	database: &Connection,
	id: &str,
	order: Vec<String>,
	index: Option<usize>,
	save: RuleSave,
	replay: ReplayCapture,
) -> rusqlite::Result<SavedRule> {
	let apply = save.apply_to_existing_inbox_mail;
	let saved = write_rule(database, id, order, index, save)?;
	if apply {
		record_replay(database, id, &saved.rule.filter, replay)?;
	}
	Ok(saved)
}

fn enqueue_save(database: &Connection, id: &str, save: &RuleSave) -> rusqlite::Result<String> {
	let save_id = Uuid::new_v4().to_string();
	database.execute(
		"INSERT INTO rule_saves (connection_id, id, submission) VALUES (?1, ?2, ?3)",
		params![id, save_id, encode(save)?],
	)?;
	Ok(save_id)
}

fn next_queued_rule_save(database: &mut Connection, id: &str) -> rusqlite::Result<Option<QueuedRuleSave>> {
	let transaction = database.transaction()?;
	let next = transaction
		.query_row(
			"SELECT id, submission FROM rule_saves WHERE connection_id = ?1 AND submission IS NOT NULL
		 ORDER BY sequence LIMIT 1",
			[id],
			read_queued_save,
		)
		.optional()?;
	if next.is_none() {
		clear_barrier(&transaction, id)?;
	}
	transaction.commit()?;
	Ok(next)
}

fn read_queued_save(row: &Row<'_>) -> rusqlite::Result<QueuedRuleSave> {
	let save: RuleSave = decode(row, 1)?;
	Ok(QueuedRuleSave {
		id: row.get(0)?,
		apply_to_existing_inbox_mail: save.apply_to_existing_inbox_mail,
	})
}

fn finish_queued_rule_save(
	database: &mut Connection,
	id: &str,
	save_id: &str,
	replay: ReplayCapture,
) -> rusqlite::Result<()> {
	let transaction = database.transaction()?;
	let save = transaction
		.query_row(
			"SELECT submission FROM rule_saves WHERE connection_id = ?1 AND id = ?2 AND submission IS NOT NULL",
			params![id, save_id],
			|row| decode::<RuleSave>(row, 0),
		)
		.optional()?;
	let Some(save) = save else { return Ok(()) };
	let result = queued_save_result(&transaction, id, save, replay)?;
	transaction.execute(
		"UPDATE rule_saves SET submission = NULL, result = ?3 WHERE connection_id = ?1 AND id = ?2",
		params![id, save_id, encode(&result)?],
	)?;
	transaction.commit()
}

fn queued_save_result(
	database: &Connection,
	id: &str,
	save: RuleSave,
	replay: ReplayCapture,
) -> rusqlite::Result<RuleSaveStatus> {
	if !replay_available(database, id, &save, &replay)? {
		return Ok(RuleSaveStatus::failed(INBOX_CHECK_FAILED));
	}
	let order = rule_order(database, id)?;
	let message = match validate_save(&order, &save) {
		Ok(index) => {
			return save_with_replay(database, id, order, index, save, replay)
				.map(|rule| RuleSaveStatus::Saved { rule });
		}
		Err(RuleStoreError::RuleNotFound) => "The rule was removed before this save could finish.",
		Err(RuleStoreError::InvalidPosition) => "The submitted rule position is no longer available.",
		Err(_) => return Err(rusqlite::Error::InvalidQuery),
	};
	Ok(RuleSaveStatus::failed(message))
}

fn barrier(database: &Connection, id: &str) -> rusqlite::Result<Option<bool>> {
	database
		.query_row("SELECT rule_save_barrier FROM connections WHERE id = ?1", [id], |row| {
			row.get(0)
		})
		.optional()
}

fn clear_barrier(database: &Connection, id: &str) -> rusqlite::Result<()> {
	database.execute(
		"UPDATE connections SET rule_save_barrier = 0, catchup_uid_validity = NULL, catchup_through_uid = NULL
		 WHERE id = ?1",
		[id],
	)?;
	Ok(())
}

pub(in crate::store) fn reset_rule_save_barrier(database: &Connection, id: &str) -> rusqlite::Result<()> {
	let result = RuleSaveStatus::failed("Inbox catch-up ended before the rule could be saved.");
	database.execute(
		"UPDATE rule_saves SET submission = NULL, result = ?2 WHERE connection_id = ?1 AND submission IS NOT NULL",
		params![id, encode(&result)?],
	)?;
	clear_barrier(database, id)
}
