use std::{future::Future, ops::RangeInclusive, time::Duration};

use tokio::{
	sync::oneshot,
	time::{Instant, sleep_until},
};

use crate::Error;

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
	) -> impl Future<Output = Result<Attempt, Error>> + Send;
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

	fn deadline(&mut self, attempt: Attempt, enabled: &mut bool) -> Option<Instant> {
		match attempt {
			Attempt::Cancelled => None,
			Attempt::OpenFailed if !*enabled => None,
			Attempt::OpenFailed => Some(Instant::now() + self.next_delay()),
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

	fn after_interruption(&mut self, reason: Interruption, opened_at: Instant, interrupted_at: Instant) -> Instant {
		if interrupted_at - opened_at >= HEALTHY_FOR {
			self.step = 0;
		}
		match reason {
			Interruption::ContactLost => interrupted_at + self.next_delay(),
			Interruption::HistoryWriteFailed => Instant::now() + STORAGE_RETRY_DELAY,
		}
	}
}

pub(super) async fn run(
	mut stopped: oneshot::Receiver<()>,
	mut enabled: bool,
	watcher: &impl MailboxWatcher,
) -> Result<(), Error> {
	let mut backoff = Backoff::default();
	while let Some(deadline) = backoff.deadline(watcher.attempt(&mut stopped, enabled).await?, &mut enabled) {
		if until_stopped(&mut stopped, sleep_until(deadline)).await.is_none() {
			break;
		}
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
