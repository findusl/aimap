use std::{env, error::Error, ffi::OsStr, io};

use rusqlite::{Connection, OpenFlags, TransactionBehavior, params};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn main() -> Result<()> {
	let arguments: Vec<_> = env::args().skip(1).collect();
	let [command, token, endpoint @ ..] = arguments.as_slice() else {
		return Err(io::Error::other("Storage fault command and token are required").into());
	};
	validate_token(token)?;
	let mut database = open_test_storage()?;
	let trigger = format!("aimap_e2e_reject_stop_{token}");
	match (command.as_str(), endpoint) {
		("arm", [name, address, port]) => arm(&mut database, &trigger, token, name, address, port.parse()?),
		("disarm", []) => {
			database.execute(&format!("DROP TRIGGER IF EXISTS {trigger}"), [])?;
			Ok(())
		}
		_ => Err(io::Error::other("Unknown storage fault command").into()),
	}
}

fn validate_token(token: &str) -> Result<()> {
	if token.len() != 32 || !token.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')) {
		return Err(io::Error::other("Invalid storage fault token").into());
	}
	Ok(())
}

fn open_test_storage() -> Result<Connection> {
	// The runner sets the working directory to its fresh private deployment.
	// The controller takes no database path and can only open an existing file.
	let scratch = env::current_dir()?;
	let database = scratch.join("aimap.sqlite3");
	let temporary_name = scratch
		.file_name()
		.and_then(OsStr::to_str)
		.is_some_and(|name| name.starts_with("aimap-e2e-"));
	if !temporary_name || !database.symlink_metadata().is_ok_and(|metadata| metadata.is_file()) {
		return Err(io::Error::other("Storage faults require a runner-owned database").into());
	}
	Ok(Connection::open_with_flags(
		database,
		OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
	)?)
}

fn arm(database: &mut Connection, trigger: &str, token: &str, name: &str, address: &str, port: u16) -> Result<()> {
	let transaction = database.transaction_with_behavior(TransactionBehavior::Immediate)?;
	let connection = active_connection(&transaction, name, address, port)?;
	transaction.execute(
		&format!(
			"CREATE TRIGGER {trigger} BEFORE UPDATE OF state ON connections
			 WHEN OLD.id = {connection} AND NEW.state = 'stopped' AND OLD.state != 'stopped'
			 BEGIN SELECT RAISE(ABORT, 'AIMAP test storage fault: reject Stop {token}'); END"
		),
		[],
	)?;
	transaction.commit()?;
	Ok(())
}

fn active_connection(database: &Connection, name: &str, address: &str, port: u16) -> Result<String> {
	let (connection, state): (String, String) = database
		.query_one(
			"SELECT quote(id), state FROM connections WHERE display_name = ?1 AND server_address = ?2 AND port = ?3",
			params![name, address, port],
			|row| Ok((row.get(0)?, row.get(1)?)),
		)
		.map_err(endpoint_match_error)?;
	if !matches!(state.as_str(), "connected" | "reconnecting" | "starting") {
		return Err(io::Error::other("A Stop fault requires an active saved connection").into());
	}
	Ok(connection)
}

fn endpoint_match_error(error: rusqlite::Error) -> Box<dyn Error> {
	match error {
		rusqlite::Error::QueryReturnedNoRows | rusqlite::Error::QueryReturnedMoreThanOneRow => {
			io::Error::other("A Stop fault requires exactly one saved connection at the selected endpoint").into()
		}
		error => error.into(),
	}
}
