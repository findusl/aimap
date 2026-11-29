use std::{
	io::{self, Write},
	sync::atomic::Ordering,
	thread,
	time::Duration,
};

use serde::Deserialize;
use serde_json::json;
use tokio::runtime::Handle;

use super::{RetryClock, SYSTEM_WALL_TIME, WALL_TIME, wall_time_millis};

#[derive(Deserialize)]
#[serde(tag = "command", rename_all = "camelCase", deny_unknown_fields)]
enum Command {
	WallTime,
	SetWallTime { millis: Option<i64> },
	WaitForRetry,
	AdvanceRetries { millis: u32 },
}

pub(crate) fn start() -> Option<RetryClock> {
	if std::env::var("AIMAP_E2E_CLOCK").as_deref() != Ok("1") {
		return None;
	}
	let retries = RetryClock::default();
	let control = retries.clone();
	let runtime = Handle::current();
	thread::spawn(move || serve(&runtime, &control));
	Some(retries)
}

fn serve(runtime: &Handle, retries: &RetryClock) {
	for line in io::stdin().lines() {
		let Ok(line) = line else { break };
		let response = match serde_json::from_str::<Command>(&line) {
			Ok(command) => json!({ "result": runtime.block_on(run(command, retries)) }),
			Err(error) => json!({ "error": error.to_string() }),
		};
		if writeln!(io::stdout(), "{response}").is_err() {
			break;
		}
	}
}

async fn run(command: Command, retries: &RetryClock) -> Option<i64> {
	match command {
		Command::WallTime => return Some(wall_time_millis()),
		Command::SetWallTime { millis } => {
			WALL_TIME.store(millis.unwrap_or(SYSTEM_WALL_TIME), Ordering::Relaxed);
			return Some(wall_time_millis());
		}
		Command::WaitForRetry => retries.wait_for_retry().await,
		Command::AdvanceRetries { millis } => retries.advance(Duration::from_millis(millis.into())).await,
	}
	None
}
