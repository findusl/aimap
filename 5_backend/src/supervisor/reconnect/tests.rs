//! Verifies BT 002 in 2_backend-tests/bt-002-automatic-imap-reconnect-backoff.md.

use std::{ops::RangeInclusive, time::Duration};

use tokio::{
	sync::{mpsc, oneshot},
	task::{JoinHandle, yield_now},
	time::{Instant, sleep},
};

use super::{Attempt, Error, Interruption, MailboxWatcher, RetryWait, run, until_stopped};

struct StartedAttempt {
	started_at: Instant,
	enabled: bool,
	finish: oneshot::Sender<Attempt>,
}

impl StartedAttempt {
	async fn fail_after(self, duration: Duration) -> Instant {
		sleep(duration).await;
		let failed_at = Instant::now();
		self.finish.send(Attempt::OpenFailed).ok().unwrap();
		failed_at
	}

	async fn lose_contact_after(self, duration: Duration) -> Instant {
		self.interrupt_after(duration, Interruption::ContactLost).await
	}

	async fn interrupt_after(self, duration: Duration, reason: Interruption) -> Instant {
		sleep(duration).await;
		let interrupted_at = Instant::now();
		self.finish
			.send(Attempt::Interrupted {
				reason,
				opened_at: self.started_at,
				interrupted_at,
			})
			.ok()
			.unwrap();
		interrupted_at
	}
}

struct ObservedMailbox(mpsc::UnboundedSender<StartedAttempt>);

impl MailboxWatcher for ObservedMailbox {
	async fn attempt(
		&self,
		stopped: &mut oneshot::Receiver<()>,
		enabled: bool,
		_retry: Option<RetryWait>,
	) -> Result<Attempt, Error> {
		let (finish, result) = oneshot::channel();
		self.0
			.send(StartedAttempt {
				started_at: Instant::now(),
				enabled,
				finish,
			})
			.ok()
			.unwrap();
		Ok(until_stopped(stopped, result)
			.await
			.map_or(Attempt::Cancelled, Result::unwrap))
	}
}

struct RetryLoop {
	stop: Option<oneshot::Sender<()>>,
	task: JoinHandle<Result<(), Error>>,
	attempts: mpsc::UnboundedReceiver<StartedAttempt>,
}

impl RetryLoop {
	fn start() -> Self {
		let (stop, stopped) = oneshot::channel();
		let (events, attempts) = mpsc::unbounded_channel();
		let task = tokio::spawn(async move { run(stopped, false, &ObservedMailbox(events), None).await });
		Self {
			stop: Some(stop),
			task,
			attempts,
		}
	}

	fn stop(&mut self) {
		self.stop.take().unwrap().send(()).unwrap();
	}

	async fn expect_attempt(&mut self, at: Instant, enabled: bool) -> StartedAttempt {
		let attempt = self
			.attempts
			.recv()
			.await
			.expect("the connection should attempt to open");
		assert_eq!(attempt.started_at, at);
		assert_eq!(attempt.enabled, enabled);
		attempt
	}

	async fn verify_no_retry(mut self) {
		sleep(Duration::from_secs(61)).await;
		assert!(self.attempts.recv().await.is_none());
		self.task.await.unwrap().unwrap();
	}
}

fn expected_draws() -> fastrand::Rng {
	const SEED: u64 = 13;
	fastrand::seed(SEED);
	let expected = fastrand::Rng::new();
	fastrand::seed(SEED);
	expected
}

fn draw(expected: &mut fastrand::Rng, seconds: RangeInclusive<u64>) -> Duration {
	Duration::from_millis(expected.u64(seconds.start() * 1000..=seconds.end() * 1000))
}

#[tokio::test(start_paused = true)]
async fn retry_waits_grow_and_vary_within_the_cap() {
	let mut random = expected_draws();
	let mut connection = RetryLoop::start();
	let first = connection.expect_attempt(Instant::now(), false).await;
	let mut ended_at = first.lose_contact_after(Duration::ZERO).await;
	for range in [1..=2, 2..=4, 4..=8, 8..=16, 16..=32, 30..=60, 30..=60, 30..=60] {
		let at = ended_at + draw(&mut random, range);
		let attempt = connection.expect_attempt(at, true).await;
		ended_at = attempt.fail_after(Duration::from_secs(3)).await;
	}
	connection.stop();
	connection.task.await.unwrap().unwrap();
}

#[tokio::test(start_paused = true)]
async fn retry_resets_only_after_a_continuously_healthy_minute() {
	let mut random = expected_draws();
	let mut connection = RetryLoop::start();
	let first = connection.expect_attempt(Instant::now(), false).await;
	let mut ended_at = first.lose_contact_after(Duration::ZERO).await;
	for (range, healthy_ms) in [(1..=2, 59_999), (2..=4, 1), (4..=8, 60_000)] {
		let at = ended_at + draw(&mut random, range);
		let attempt = connection.expect_attempt(at, true).await;
		ended_at = attempt.lose_contact_after(Duration::from_millis(healthy_ms)).await;
	}
	let at = ended_at + draw(&mut random, 1..=2);
	let _attempt = connection.expect_attempt(at, true).await;
	connection.stop();
	connection.task.await.unwrap().unwrap();
}

#[tokio::test(start_paused = true)]
async fn stop_cancels_wait_and_a_failed_explicit_start_stays_inactive() {
	let mut connection = RetryLoop::start();
	let first = connection.expect_attempt(Instant::now(), false).await;
	let lost_at = first.lose_contact_after(Duration::ZERO).await;
	yield_now().await;
	assert_eq!(Instant::now(), lost_at);
	connection.stop();
	connection.verify_no_retry().await;

	let mut connection = RetryLoop::start();
	let first = connection.expect_attempt(Instant::now(), false).await;
	first.fail_after(Duration::from_secs(3)).await;
	connection.verify_no_retry().await;
}

#[tokio::test(start_paused = true)]
async fn history_write_failure_waits_before_retrying_and_allows_stop() {
	let mut connection = RetryLoop::start();
	let first = connection.expect_attempt(Instant::now(), false).await;
	let ended_at = first
		.interrupt_after(Duration::from_secs(3), Interruption::HistoryWriteFailed)
		.await;
	let second = connection
		.expect_attempt(ended_at + Duration::from_millis(500), true)
		.await;
	second
		.interrupt_after(Duration::ZERO, Interruption::HistoryWriteFailed)
		.await;
	sleep(Duration::from_millis(499)).await;
	connection.stop();
	connection.verify_no_retry().await;
}
