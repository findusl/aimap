mod action_history;
mod dry_run;
mod history;
mod rule_repository;

use std::{
	collections::HashMap,
	io,
	path::Path,
	sync::{Arc, Mutex},
};

use rusqlite::{Connection, OpenFlags, OptionalExtension, Row, TransactionBehavior, params};
use tokio::sync::broadcast;

pub(crate) use self::{
	history::{Outcome, Reprocessing, SortingOutcome},
	rule_repository::{RuleReplay, RuleStoreError, SubmittedRuleSave},
};

use crate::{
	Error,
	imap::{self, Security},
	model::{ConnectionSettings, SavedConnection, StartFailure, State},
};

const SUMMARY_FIELDS: &str = "id, display_name, server_address, port, security, username, state, start_failure_code,
	start_failure_message, dry_run, mailbox_revision";
const MIGRATIONS: &[&str] = &[
	include_str!("../migrations/001_connections.sql"),
	include_str!("../migrations/002_activity_and_history.sql"),
	include_str!("../migrations/003_rules.sql"),
	include_str!("../migrations/004_catchup_boundary.sql"),
	include_str!("../migrations/005_action_history.sql"),
	include_str!("../migrations/006_dry_run.sql"),
];

#[derive(Clone)]
pub(crate) struct ConnectionStore {
	database: Arc<Mutex<Connection>>,
	pending_sorting: Arc<Mutex<HashMap<String, Vec<SortingOutcome>>>>,
	replay_wakeup: broadcast::Sender<String>,
}

impl ConnectionStore {
	pub(crate) fn open(path: &Path) -> Result<Self, Error> {
		#[cfg(unix)]
		protect_database(path)?;
		let mut database = Connection::open_with_flags(path, OpenFlags::default() & !OpenFlags::SQLITE_OPEN_URI)?;
		database.pragma_update(None, "foreign_keys", true)?;
		migrate(&mut database)?;
		Ok(Self {
			database: Arc::new(Mutex::new(database)),
			pending_sorting: Arc::default(),
			replay_wakeup: broadcast::channel(64).0,
		})
	}

	pub(crate) async fn list(&self) -> Result<Vec<SavedConnection>, Error> {
		self.run(|database| {
			let mut query = database.prepare(&format!("SELECT {SUMMARY_FIELDS} FROM connections ORDER BY id"))?;
			query.query_map([], read_summary)?.collect()
		})
		.await
	}

	pub(crate) async fn summary(&self, id: &str) -> Result<Option<SavedConnection>, Error> {
		let id = id.to_owned();
		self.run(move |database| {
			let sql = format!("SELECT {SUMMARY_FIELDS} FROM connections WHERE id = ?1");
			database.query_row(&sql, [id], read_summary).optional()
		})
		.await
	}

	pub(crate) async fn settings(&self, id: &str) -> Result<Option<(ConnectionSettings, State)>, Error> {
		let id = id.to_owned();
		self.run(move |database| {
			let sql = format!("SELECT {SUMMARY_FIELDS}, password FROM connections WHERE id = ?1");
			database.query_row(&sql, [id], read_settings).optional()
		})
		.await
	}

	pub(crate) async fn insert(&self, id: String, settings: ConnectionSettings) -> Result<ConnectionSettings, Error> {
		self.run(move |database| {
			write_settings(database, &id, &settings)?;
			Ok(settings)
		})
		.await
	}

	pub(crate) async fn update(
		&self,
		id: String,
		mut settings: ConnectionSettings,
		restart: bool,
	) -> Result<ConnectionSettings, Error> {
		self.run(move |database| {
			settings.preview_revision = update_settings(database, &id, &settings, restart)?;
			Ok(settings)
		})
		.await
	}

	pub(crate) async fn delete(&self, id: String) -> Result<(), Error> {
		let pending = Arc::clone(&self.pending_sorting);
		self.run(move |database| {
			database.execute("DELETE FROM connections WHERE id = ?1", [&id])?;
			pending.lock().expect("pending sorting outcomes").remove(&id);
			Ok(())
		})
		.await
	}

	pub(crate) async fn set_state(&self, id: &str, state: State, failure: Option<imap::Failure>) -> Result<(), Error> {
		let id = id.to_owned();
		self.run(move |database| write_state(database, &id, state, failure))
			.await
	}

	pub(crate) async fn mark_recovering(&self) -> Result<(), Error> {
		self.run(|database| {
			database.execute(
				"UPDATE connections SET state = 'reconnecting' WHERE state = 'connected'",
				[],
			)?;
			Ok(())
		})
		.await
	}

	async fn run<T: Send + 'static>(
		&self,
		operation: impl FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
	) -> Result<T, Error> {
		let database = Arc::clone(&self.database);
		tokio::task::spawn_blocking(move || {
			let mut database = database
				.lock()
				.map_err(|_| io::Error::other("SQLite connection lock poisoned"))?;
			Ok(operation(&mut database)?)
		})
		.await?
	}
}

fn write_state(
	database: &mut Connection,
	id: &str,
	state: State,
	failure: Option<imap::Failure>,
) -> rusqlite::Result<()> {
	let code = failure.map(imap::Failure::code);
	let message = failure.map(imap::Failure::message);
	let transaction = database.transaction()?;
	transaction.execute(
		"UPDATE connections SET state = ?1, start_failure_code = ?2, start_failure_message = ?3 WHERE id = ?4",
		params![state.code(), code, message, id],
	)?;
	if !state.needs_worker() {
		rule_repository::reset_rule_save_barrier(&transaction, id)?;
	}
	transaction.commit()
}

fn read_settings(row: &Row<'_>) -> rusqlite::Result<(ConnectionSettings, State)> {
	let summary = read_summary(row)?;
	let state = summary.state;
	Ok((summary.into_settings(row.get("password")?), state))
}

fn read_summary(row: &Row<'_>) -> rusqlite::Result<SavedConnection> {
	let dry_run: bool = row.get("dry_run")?;
	Ok(SavedConnection {
		id: row.get("id")?,
		display_name: row.get("display_name")?,
		server_address: row.get("server_address")?,
		port: row.get("port")?,
		security: Security::from_code(&row.get::<_, String>("security")?).ok_or(rusqlite::Error::InvalidQuery)?,
		username: row.get("username")?,
		state: State::from_code(&row.get::<_, String>("state")?).ok_or(rusqlite::Error::InvalidQuery)?,
		preview_revision: dry_run.then_some(row.get("mailbox_revision")?),
		start_failure: read_failure(row)?,
	})
}

fn read_failure(row: &Row<'_>) -> rusqlite::Result<Option<StartFailure>> {
	Ok(row
		.get::<_, Option<String>>("start_failure_code")?
		.zip(row.get("start_failure_message")?)
		.map(|(code, message)| StartFailure { code, message }))
}

fn write_settings(database: &Connection, id: &str, settings: &ConnectionSettings) -> rusqlite::Result<()> {
	settings_statement(
		database,
		"INSERT INTO connections (id, display_name, server_address, port, security, username, password, state)
		 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
		id,
		settings,
		State::Starting.code(),
	)
}

#[expect(
	clippy::too_many_lines,
	reason = "Invalidate replay capture and replace mailbox settings atomically"
)]
fn update_settings(
	database: &mut Connection,
	id: &str,
	settings: &ConnectionSettings,
	restart: bool,
) -> rusqlite::Result<Option<i64>> {
	let transaction = database.transaction()?;
	let sql = format!("SELECT {SUMMARY_FIELDS}, password FROM connections WHERE id = ?1");
	let (old, _) = transaction.query_row(&sql, [id], read_settings)?;
	let target_changed = !old.mailbox.same_target(&settings.mailbox);
	if target_changed {
		replace_replay_mailbox(&transaction, id)?;
	}
	settings_statement(
		&transaction,
		"UPDATE connections SET display_name = ?2, server_address = ?3, port = ?4, security = ?5,
		 username = ?6, password = ?7, state = coalesce(?8, state),
		 start_failure_code = CASE WHEN ?8 IS NULL THEN start_failure_code END,
		 start_failure_message = CASE WHEN ?8 IS NULL THEN start_failure_message END
		 WHERE id = ?1",
		id,
		settings,
		restart.then_some(State::Starting.code()),
	)?;
	transaction.commit()?;
	Ok(old
		.preview_revision
		.map(|revision| revision + i64::from(target_changed)))
}

fn replace_replay_mailbox(database: &Connection, id: &str) -> rusqlite::Result<()> {
	database.execute(
		"UPDATE connections SET mailbox_revision = mailbox_revision + 1, catchup_uid_validity = NULL,
		 catchup_through_uid = NULL WHERE id = ?1",
		[id],
	)?;
	database.execute("DELETE FROM rule_replays WHERE connection_id = ?1", [id])?;
	dry_run::clear_mailbox(database, id)?;
	Ok(())
}

fn settings_statement(
	database: &Connection,
	sql: &str,
	id: &str,
	settings: &ConnectionSettings,
	state: impl rusqlite::ToSql,
) -> rusqlite::Result<()> {
	let mailbox = &settings.mailbox;
	let credentials = mailbox.credentials.as_ref();
	let parameters = params![
		id,
		settings.display_name,
		mailbox.server_address,
		mailbox.port,
		mailbox.security.code(),
		credentials.map(|value| &value.username),
		credentials.map(|value| &value.password),
		state,
	];
	database.execute(sql, parameters).map(drop)
}

fn migrate(database: &mut Connection) -> Result<(), Error> {
	let transaction = database.transaction_with_behavior(TransactionBehavior::Immediate)?;
	let version = transaction.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))? as usize;
	if version > MIGRATIONS.len() {
		return Err(format!("Unsupported SQLite schema version {version}").into());
	}
	for migration in &MIGRATIONS[version..] {
		transaction.execute_batch(migration)?;
	}
	transaction.pragma_update(None, "user_version", MIGRATIONS.len() as u32)?;
	transaction.commit()?;
	Ok(())
}

#[cfg(unix)]
fn protect_database(path: &Path) -> io::Result<()> {
	use std::{
		fs::{OpenOptions, Permissions},
		os::unix::fs::{OpenOptionsExt, PermissionsExt},
	};
	if path == Path::new(":memory:") {
		return Ok(());
	}
	let file = OpenOptions::new()
		.read(true)
		.write(true)
		.create(true)
		.truncate(false)
		.mode(0o600)
		.open(path)?;
	file.set_permissions(Permissions::from_mode(0o600))
}
