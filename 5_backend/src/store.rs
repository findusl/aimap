use std::{
	io,
	path::Path,
	sync::{Arc, Mutex},
};

use rusqlite::{Connection, Row, TransactionBehavior};

use crate::Error;

#[derive(Clone)]
pub(crate) struct ConnectionStore {
	database: Arc<Mutex<Connection>>,
}

pub(crate) struct SavedConnection {
	pub(crate) id: String,
	pub(crate) display_name: String,
	pub(crate) server_address: String,
	pub(crate) port: u16,
	pub(crate) security: String,
	pub(crate) username: Option<String>,
	pub(crate) has_stored_password: bool,
}

impl ConnectionStore {
	pub(crate) fn open(path: &Path) -> Result<Self, Error> {
		let mut database = Connection::open(path)?;
		database.pragma_update(None, "foreign_keys", true)?;
		migrate(&mut database)?;
		Ok(Self {
			database: Arc::new(Mutex::new(database)),
		})
	}

	pub(crate) async fn list(&self) -> Result<Vec<SavedConnection>, Error> {
		let database = Arc::clone(&self.database);
		tokio::task::spawn_blocking(move || {
			let database = database
				.lock()
				.map_err(|_| io::Error::other("SQLite connection lock poisoned"))?;
			Ok(load_connections(&database)?)
		})
		.await?
	}
}

fn load_connections(database: &Connection) -> rusqlite::Result<Vec<SavedConnection>> {
	let mut statement = database.prepare(
		"SELECT id, display_name, server_address, port, security, username, password IS NOT NULL
		 FROM connections
		 ORDER BY id",
	)?;
	statement.query_map([], read_connection)?.collect()
}

fn read_connection(row: &Row<'_>) -> rusqlite::Result<SavedConnection> {
	Ok(SavedConnection {
		id: row.get(0)?,
		display_name: row.get(1)?,
		server_address: row.get(2)?,
		port: row.get(3)?,
		security: row.get(4)?,
		username: row.get(5)?,
		has_stored_password: row.get(6)?,
	})
}

fn migrate(database: &mut Connection) -> Result<(), Error> {
	let transaction = database.transaction_with_behavior(TransactionBehavior::Immediate)?;
	let version: u32 = transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
	match version {
		0 => {
			transaction.execute_batch(include_str!("../migrations/001_connections.sql"))?;
			transaction.pragma_update(None, "user_version", 1)?;
		}
		1 => {}
		_ => return Err(format!("Unsupported SQLite schema version {version}").into()),
	}
	transaction.commit()?;
	Ok(())
}
