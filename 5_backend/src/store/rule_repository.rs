mod replays;
mod saves;

use rusqlite::{Connection, OptionalExtension, Row, params, types::Type};
use serde::{Serialize, de::DeserializeOwned};
use uuid::Uuid;

use crate::{
	Error,
	rules::{RuleDefinition, RuleSave, SavedRule},
};

use super::ConnectionStore;

pub(super) use self::replays::{current_revision, delete_candidate as retire_saved_rule_preview};
pub(super) use self::saves::reset_rule_save_barrier;
pub(crate) use self::{replays::RuleReplay, saves::SubmittedRuleSave};

type Query<T> = rusqlite::Result<Result<T, RuleStoreError>>;

#[derive(Debug)]
pub(crate) enum RuleStoreError {
	ConnectionNotFound,
	RuleNotFound,
	SaveNotFound,
	InvalidPosition,
	ReorderUnavailable,
	ReplayUnavailable,
	Internal,
}

impl From<Error> for RuleStoreError {
	fn from(_: Error) -> Self {
		Self::Internal
	}
}

impl ConnectionStore {
	pub(crate) async fn list_rules(&self, id: &str) -> Result<Vec<SavedRule>, RuleStoreError> {
		let id = id.to_owned();
		self.run(move |database| list_rules(database, &id)).await?
	}

	pub(crate) async fn delete_rule(&self, id: String, rule_id: String) -> Result<(), RuleStoreError> {
		self.run(move |database| delete_rule(database, &id, &rule_id)).await?
	}

	pub(crate) async fn move_rule(&self, id: String, rule_id: String, position: usize) -> Result<(), RuleStoreError> {
		self.run(move |database| move_rule(database, &id, &rule_id, position))
			.await?
	}
}

fn list_rules(database: &Connection, id: &str) -> Query<Vec<SavedRule>> {
	if !connection_exists(database, id)? {
		return Ok(Err(RuleStoreError::ConnectionNotFound));
	}
	let mut statement =
		database.prepare("SELECT id, position, filter FROM rules WHERE connection_id = ?1 ORDER BY position")?;
	let rules = statement.query_map([id], read_rule)?.collect::<rusqlite::Result<_>>()?;
	Ok(Ok(rules))
}

fn delete_rule(database: &mut Connection, id: &str, rule_id: &str) -> Query<()> {
	let transaction = database.transaction()?;
	let deleted = transaction.execute(
		"DELETE FROM rules WHERE connection_id = ?1 AND id = ?2",
		params![id, rule_id],
	)?;
	if deleted == 0 {
		return Ok(Err(RuleStoreError::RuleNotFound));
	}
	write_order(&transaction, id, &rule_order(&transaction, id)?)?;
	transaction.commit()?;
	Ok(Ok(()))
}

fn move_rule(database: &mut Connection, id: &str, rule_id: &str, position: usize) -> Query<()> {
	let transaction = database.transaction()?;
	let mut order = rule_order(&transaction, id)?;
	let index = match reorder_index(&order, rule_id, position) {
		Ok(index) => index,
		Err(error) => return Ok(Err(error)),
	};
	if index != position - 1 {
		order.remove(index);
		order.insert(position - 1, rule_id.to_owned());
		write_order(&transaction, id, &order)?;
	}
	transaction.commit()?;
	Ok(Ok(()))
}

fn reorder_index(order: &[String], rule_id: &str, position: usize) -> Result<usize, RuleStoreError> {
	let index = index_of(order, rule_id).ok_or(RuleStoreError::RuleNotFound)?;
	if order.len() < 2 {
		return Err(RuleStoreError::ReorderUnavailable);
	}
	if !(1..=order.len()).contains(&position) {
		return Err(RuleStoreError::InvalidPosition);
	}
	Ok(index)
}

fn validate_save(order: &[String], save: &RuleSave) -> Result<Option<usize>, RuleStoreError> {
	let index = save
		.target_rule_id
		.as_ref()
		.map(|rule_id| index_of(order, rule_id).ok_or(RuleStoreError::RuleNotFound))
		.transpose()?;
	let last = order.len() + usize::from(index.is_none());
	if !(1..=last).contains(&save.rule.position) {
		return Err(RuleStoreError::InvalidPosition);
	}
	Ok(index)
}

fn write_rule(
	database: &Connection,
	id: &str,
	mut order: Vec<String>,
	index: Option<usize>,
	save: RuleSave,
) -> rusqlite::Result<SavedRule> {
	let filter = encode(&save.rule.filter)?;
	let rule_id = match index {
		Some(index) => update_rule(database, id, order.remove(index), filter)?,
		None => insert_rule(database, id, order.len() + 1, filter)?,
	};
	let position = save.rule.position - 1;
	let previous = index.unwrap_or(order.len());
	order.insert(position, rule_id.clone());
	if previous != position {
		write_order(database, id, &order)?;
	}
	Ok(SavedRule {
		id: rule_id,
		rule: save.rule,
	})
}

fn insert_rule(database: &Connection, id: &str, position: usize, filter: String) -> rusqlite::Result<String> {
	let rule_id = Uuid::new_v4().to_string();
	database.execute(
		"INSERT INTO rules (connection_id, id, position, filter) VALUES (?1, ?2, ?3, ?4)",
		params![id, rule_id, position as i64, filter],
	)?;
	Ok(rule_id)
}

fn update_rule(database: &Connection, id: &str, rule_id: String, filter: String) -> rusqlite::Result<String> {
	database.execute(
		"UPDATE rules SET filter = ?3 WHERE connection_id = ?1 AND id = ?2",
		params![id, rule_id, filter],
	)?;
	Ok(rule_id)
}

fn rule_order(database: &Connection, id: &str) -> rusqlite::Result<Vec<String>> {
	let mut statement = database.prepare("SELECT id FROM rules WHERE connection_id = ?1 ORDER BY position")?;
	statement.query_map([id], |row| row.get(0))?.collect()
}

fn index_of(order: &[String], rule_id: &str) -> Option<usize> {
	order.iter().position(|id| id == rule_id)
}

fn write_order(database: &Connection, id: &str, order: &[String]) -> rusqlite::Result<()> {
	// Stage every old position above the final range so the unique index remains valid throughout the rewrite.
	database.execute(
		"UPDATE rules SET position = position + ?2 WHERE connection_id = ?1",
		params![id, order.len() as i64 + 1],
	)?;
	let mut statement = database.prepare("UPDATE rules SET position = ?3 WHERE connection_id = ?1 AND id = ?2")?;
	for (index, rule_id) in order.iter().enumerate() {
		statement.execute(params![id, rule_id, index as i64 + 1])?;
	}
	Ok(())
}

fn read_rule(row: &Row<'_>) -> rusqlite::Result<SavedRule> {
	let position = row.get::<_, i64>(1)?;
	Ok(SavedRule {
		id: row.get(0)?,
		rule: RuleDefinition {
			position: position
				.try_into()
				.map_err(|_| rusqlite::Error::IntegralValueOutOfRange(1, position))?,
			filter: decode(row, 2)?,
		},
	})
}

fn connection_exists(database: &Connection, id: &str) -> rusqlite::Result<bool> {
	Ok(database
		.query_row("SELECT 1 FROM connections WHERE id = ?1", [id], |row| {
			row.get::<_, i64>(0)
		})
		.optional()?
		.is_some())
}

pub(super) fn encode<T: Serialize>(value: &T) -> rusqlite::Result<String> {
	serde_json::to_string(value).map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))
}

pub(super) fn decode<T: DeserializeOwned>(row: &Row<'_>, field: usize) -> rusqlite::Result<T> {
	serde_json::from_str(&row.get::<_, String>(field)?)
		.map_err(|error| rusqlite::Error::FromSqlConversionFailure(field, Type::Text, Box::new(error)))
}
