use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, params};

use crate::{
	Error,
	imap::{INBOX, InboxSnapshot, MessageLocation},
};

use super::ConnectionStore;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Outcome {
	Processed,
	Failed,
}

impl Outcome {
	fn code(self) -> &'static str {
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

	pub(crate) async fn record_processed(&self, id: &str, snapshot: InboxSnapshot) -> Result<(), Error> {
		let id = id.to_owned();
		self.run(move |database| {
			let transaction = database.transaction()?;
			write_processed(&transaction, &id, snapshot)?;
			transaction.commit()
		})
		.await
	}

	pub(crate) async fn record_sorting_outcome(
		&self,
		id: &str,
		message: MessageLocation,
		aliases: Vec<MessageLocation>,
		outcome: Outcome,
	) -> Result<(), Error> {
		let id = id.to_owned();
		self.run(move |database| {
			let transaction = database.transaction()?;
			write_sorting_outcome(&transaction, &id, &message, aliases, outcome)?;
			transaction.commit()
		})
		.await
	}
}

pub(super) fn write_sorting_outcome(
	database: &Connection,
	id: &str,
	message: &MessageLocation,
	aliases: Vec<MessageLocation>,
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
		 AND uid_validity = ?3 AND uid BETWEEN ?4 AND ?5",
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
	aliases: Vec<MessageLocation>,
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
