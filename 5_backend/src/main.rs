mod action_history;
mod clock;
mod http;
mod imap;
mod model;
mod rules;
mod sorting;
mod store;
mod supervisor;

#[cfg(aimap_fallow_coverage)]
mod fallow_coverage {
	include!("../../8_tooling/e2e/chain/fallow_coverage.rs");
}

use std::{env, path::PathBuf};

use tokio::net::TcpListener;

type Error = Box<dyn std::error::Error + Send + Sync>;

#[tokio::main]
async fn main() -> Result<(), Error> {
	let bind = env::var_os("AIMAP_BIND").unwrap_or_else(|| "127.0.0.1:8080".into());
	let database_path = env::var_os("AIMAP_DB_PATH")
		.map(PathBuf::from)
		.unwrap_or_else(|| PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/aimap.sqlite3")));
	let listener = TcpListener::bind(bind.to_str().ok_or("AIMAP_BIND must be a UTF-8 address")?).await?;
	let store = store::ConnectionStore::open(&database_path)?;
	let connections = supervisor::Connections::restore(store.clone(), clock::start_fixture()).await?;
	let address = listener.local_addr()?;
	let router = http::router(connections, store);
	#[cfg(aimap_fallow_coverage)]
	let router = fallow_coverage::attach(router, address)?;
	println!("AIMAP listening on http://{address}");
	axum::serve(listener, router).await?;
	Ok(())
}
