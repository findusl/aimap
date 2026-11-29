use std::{future::Future, ops::RangeInclusive, time::Duration};

use tokio::{
	sync::oneshot,
	time::{Instant, sleep_until},
};

use crate::{
	Error,
	clock::{RetryClock, RetryWait},
};

#[cfg(test)]
mod tests;

pub(super) const STORAGE_RETRY_DELAY: Duration = Duration::from_millis(500);
const HEALTHY_FOR: Duration = Duration::from_secs(60);
const RETRY_RANGES_MS: [RangeInclusive<u64>; 6] = [
	1000..=2000,
	2000..=4000,
	4000..=8000,
	8000..=16000,
	16000..=32000,
	30000..=60000,
];

pub(super) enum Attempt {
	Cancelled,
	OpenFailed,
	Interrupted {
		reason: Interruption,
		opened_at: Instant,
		interrupted_at: Instant,
	},
}

pub(super) enum Interruption {
	ContactLost,
	HistoryWriteFailed,
}

pub(super) trait MailboxWatcher {
	fn attempt(
		&self,
		stopped: &mut oneshot::Receiver<()>,
		enabled: bool,
		retry: Option<RetryWait>,
	) -> impl Future<Output = Result<Attempt, Error>> + Send;
}

enum Wait {
	Reconnect(Instant),
	Storage(Instant),
}

impl Wait {
	async fn sleep(self, clock: Option<&RetryClock>) -> Option<RetryWait> {
		match (self, clock) {
			(Self::Reconnect(deadline), Some(clock)) => Some(clock.wait(deadline).await),
			(Self::Reconnect(deadline) | Self::Storage(deadline), _) => {
				sleep_until(deadline).await;
				None
			}
		}
	}
}

#[derive(Default)]
struct Backoff {
	step: usize,
	random: fastrand::Rng,
}

impl Backoff {
	fn next_delay(&mut self) -> Duration {
		let delay = self.random.u64(RETRY_RANGES_MS[self.step].clone());
		self.step = (self.step + 1).min(RETRY_RANGES_MS.len() - 1);
		Duration::from_millis(delay)
	}

	fn deadline(&mut self, attempt: Attempt, enabled: &mut bool) -> Option<Wait> {
		match attempt {
			Attempt::Cancelled => None,
			Attempt::OpenFailed if !*enabled => None,
			Attempt::OpenFailed => Some(Wait::Reconnect(Instant::now() + self.next_delay())),
			Attempt::Interrupted {
				reason,
				opened_at,
				interrupted_at,
			} => {
				*enabled = true;
				Some(self.after_interruption(reason, opened_at, interrupted_at))
			}
		}
	}

	fn after_interruption(&mut self, reason: Interruption, opened_at: Instant, interrupted_at: Instant) -> Wait {
		if interrupted_at - opened_at >= HEALTHY_FOR {
			self.step = 0;
		}
		match reason {
			Interruption::ContactLost => Wait::Reconnect(interrupted_at + self.next_delay()),
			Interruption::HistoryWriteFailed => Wait::Storage(Instant::now() + STORAGE_RETRY_DELAY),
		}
	}
}

pub(super) async fn run(
	mut stopped: oneshot::Receiver<()>,
	mut enabled: bool,
	watcher: &impl MailboxWatcher,
	clock: Option<&RetryClock>,
) -> Result<(), Error> {
	let mut backoff = Backoff::default();
	let mut retry = None;
	while let Some(wait) = backoff.deadline(watcher.attempt(&mut stopped, enabled, retry).await?, &mut enabled) {
		let Some(next) = until_stopped(&mut stopped, wait.sleep(clock)).await else {
			break;
		};
		retry = next;
	}
	Ok(())
}

pub(super) async fn until_stopped<T>(
	stopped: &mut oneshot::Receiver<()>,
	operation: impl Future<Output = T>,
) -> Option<T> {
	tokio::select! {
		biased;
		_ = stopped => None,
		result = operation => Some(result),
	}
}
