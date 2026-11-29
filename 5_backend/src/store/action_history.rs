use std::{cmp::Reverse, sync::Arc};

use rusqlite::{Connection, Row, params};

use crate::{
	Error,
	action_history::{Action, ActionOutcome, RecordedAction},
};

use super::{ConnectionStore, history::read_pending_outcomes};

impl ConnectionStore {
	#[expect(
		clippy::too_many_lines,
		reason = "Read recorded and still-pending outcomes in most-recent order"
	)]
	pub(crate) async fn action_history(&self, id: String) -> Result<Option<Vec<RecordedAction>>, Error> {
		let _ = self.flush_sorting_outcomes(&id).await;
		let pending = Arc::clone(&self.pending_sorting);
		self.run(move |database| {
			let exists: bool = database.query_row(
				"SELECT EXISTS (SELECT 1 FROM connections WHERE id = ?1)",
				[&id],
				|row| row.get(0),
			)?;
			if !exists {
				return Ok(None);
			}
			let mut actions: Vec<_> = pending
				.lock()
				.expect("pending sorting outcomes")
				.get(&id)
				.iter()
				.flat_map(|outcomes| outcomes.iter().rev())
				.flat_map(|outcome| outcome.actions.iter().rev().cloned())
				.collect();
			actions.extend(
				read_pending_outcomes(database, &id)?
					.into_iter()
					.rev()
					.flat_map(|outcome| outcome.actions.into_iter().rev()),
			);
			let mut query = database.prepare(
				"SELECT rule_title, subject, sender_address, destination_folder, outcome, determined_at, reason, dry_run
				 FROM action_history WHERE connection_id = ?1 ORDER BY determined_at DESC, sequence DESC",
			)?;
			for action in query.query_map([id], read_action)? {
				actions.push(action?);
			}
			actions.sort_by_key(|action| Reverse(action.determined_at));
			Ok(Some(actions))
		})
		.await
	}
}

pub(super) fn write_actions(database: &Connection, id: &str, actions: &[RecordedAction]) -> rusqlite::Result<()> {
	if actions.is_empty() {
		return Ok(());
	}
	let mut insert = database.prepare(
		"INSERT INTO action_history
		 (connection_id, rule_title, subject, sender_address, destination_folder, outcome, determined_at, reason, dry_run)
		 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
	)?;
	for action in actions {
		insert.execute(params![
			id,
			action.rule_title,
			action.subject,
			action.sender_address,
			action.action.destination_folder(),
			outcome_code(action.outcome),
			action.determined_at,
			action.reason,
			action.dry_run,
		])?;
	}
	Ok(())
}

fn read_action(row: &Row<'_>) -> rusqlite::Result<RecordedAction> {
	let outcome = match row.get_ref(4)?.as_str()? {
		"performed" => ActionOutcome::Performed,
		"alreadyDone" => ActionOutcome::AlreadyDone,
		"failed" => ActionOutcome::Failed,
		"skipped" => ActionOutcome::Skipped,
		"wouldPerform" => ActionOutcome::WouldPerform,
		_ => return Err(rusqlite::Error::InvalidQuery),
	};
	let action = match row.get(3)? {
		Some(destination_folder) => Action::Move { destination_folder },
		None => Action::MarkAsRead,
	};
	Ok(RecordedAction {
		rule_title: row.get(0)?,
		subject: row.get(1)?,
		sender_address: row.get(2)?,
		action,
		outcome,
		determined_at: row.get(5)?,
		reason: row.get(6)?,
		dry_run: row.get(7)?,
	})
}

fn outcome_code(outcome: ActionOutcome) -> &'static str {
	match outcome {
		ActionOutcome::Performed => "performed",
		ActionOutcome::AlreadyDone => "alreadyDone",
		ActionOutcome::Failed => "failed",
		ActionOutcome::Skipped => "skipped",
		ActionOutcome::WouldPerform => "wouldPerform",
	}
}
