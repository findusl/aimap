use std::{
	collections::HashMap,
	sync::atomic::{AtomicI64, Ordering},
	time::{Duration, SystemTime, UNIX_EPOCH},
};

use tokio::{
	sync::watch,
	time::{Instant, sleep_until},
};

mod fixture;

pub(crate) use fixture::start as start_fixture;

const SYSTEM_WALL_TIME: i64 = i64::MIN;

static WALL_TIME: AtomicI64 = AtomicI64::new(SYSTEM_WALL_TIME);

// Recorded outcomes use wall time. Elapsed-time decisions use Instant.
pub(crate) fn wall_time_millis() -> i64 {
	let time = WALL_TIME.load(Ordering::Relaxed);
	if time != SYSTEM_WALL_TIME {
		return time;
	}
	match SystemTime::now().duration_since(UNIX_EPOCH) {
		Ok(elapsed) => i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX),
		Err(error) => -i64::try_from(error.duration().as_millis()).unwrap_or(i64::MAX),
	}
}

#[derive(Clone, Default)]
pub(crate) struct RetryClock(watch::Sender<RetryState>);

#[derive(Default)]
struct RetryState {
	offset: Duration,
	next_id: u64,
	// A due wait stays registered until the subsequent mailbox open completes.
	retries: HashMap<u64, Instant>,
}

pub(crate) struct RetryWait {
	clock: RetryClock,
	id: u64,
}

impl RetryClock {
	pub(crate) async fn wait(&self, deadline: Instant) -> RetryWait {
		let mut changes = self.0.subscribe();
		let (wait, logical_deadline) = self.register(deadline);
		loop {
			let offset = changes.borrow_and_update().offset;
			let due = logical_deadline.checked_sub(offset).unwrap_or_else(Instant::now);
			tokio::select! {
				_ = sleep_until(due) => return wait,
				_ = changes.changed() => {}
			}
		}
	}

	fn register(&self, deadline: Instant) -> (RetryWait, Instant) {
		let mut id = 0;
		let mut logical_deadline = deadline;
		self.0.send_modify(|state| {
			id = state.next_id;
			state.next_id += 1;
			logical_deadline += state.offset;
			state.retries.insert(id, logical_deadline);
		});
		(
			RetryWait {
				clock: self.clone(),
				id,
			},
			logical_deadline,
		)
	}

	async fn wait_for_retry(&self) {
		let _ = self
			.0
			.subscribe()
			.wait_for(|state| {
				let now = Instant::now() + state.offset;
				state.retries.values().any(|deadline| *deadline > now)
			})
			.await;
	}

	async fn advance(&self, delta: Duration) {
		let mut changes = self.0.subscribe();
		self.0.send_modify(|state| state.offset += delta);
		let _ = changes
			.wait_for(|state| {
				let now = Instant::now() + state.offset;
				state.retries.values().all(|deadline| *deadline > now)
			})
			.await;
	}
}

impl Drop for RetryWait {
	fn drop(&mut self) {
		self.clock.0.send_modify(|state| {
			state.retries.remove(&self.id);
		});
	}
}
