mod processing;

use std::sync::{
	Arc,
	atomic::{AtomicBool, Ordering},
};

use tokio::{
	sync::{Notify, oneshot, watch},
	task::JoinHandle,
	time::{Instant, sleep},
};

use crate::{
	Error,
	clock::{RetryClock, RetryWait},
	imap::{Failure, InboxSnapshot, Session},
	model::{MailboxSettings, State},
	store::ConnectionStore,
};

use super::reconnect::{self, Attempt, Interruption, MailboxWatcher, STORAGE_RETRY_DELAY, until_stopped};

pub(super) struct Worker {
	cancel: oneshot::Sender<()>,
	stop_requested: Arc<AtomicBool>,
	task: JoinHandle<()>,
	reprocess: Arc<Notify>,
	pub(super) readiness: watch::Receiver<Readiness>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Readiness {
	Pending,
	Ready,
	StorageFailed,
}

impl Worker {
	pub(super) fn spawn(
		store: ConnectionStore,
		id: String,
		mailbox: MailboxSettings,
		preview_revision: Option<i64>,
		enabled: bool,
		retries: Option<RetryClock>,
	) -> Self {
		let (cancel, stopped) = oneshot::channel();
		let stop_requested = Arc::new(AtomicBool::new(false));
		let reprocess = Arc::new(Notify::new());
		let (ready, readiness) = watch::channel(Readiness::Pending);
		let watcher = Watcher {
			store,
			id,
			ready,
			mailbox,
			preview_revision,
			reprocess: Arc::clone(&reprocess),
			stop_requested: Arc::clone(&stop_requested),
			contact_lost: AtomicBool::new(false),
		};
		let task = tokio::spawn(watcher.supervise(enabled, stopped, retries));
		Self {
			cancel,
			stop_requested,
			task,
			reprocess,
			readiness,
		}
	}

	pub(super) fn running(&self) -> bool {
		!self.task.is_finished()
	}

	pub(super) fn reprocess(&self) {
		self.reprocess.notify_one();
	}

	pub(super) async fn stop(self) -> Result<(), Error> {
		self.stop_requested.store(true, Ordering::Release);
		let _ = self.cancel.send(());
		self.task.await?;
		Ok(())
	}
}

struct Watcher {
	store: ConnectionStore,
	id: String,
	ready: watch::Sender<Readiness>,
	mailbox: MailboxSettings,
	preview_revision: Option<i64>,
	reprocess: Arc<Notify>,
	stop_requested: Arc<AtomicBool>,
	contact_lost: AtomicBool,
}

impl MailboxWatcher for Watcher {
	#[expect(
		clippy::too_many_lines,
		reason = "Distinguish deliberate startup failure from an automatic retry"
	)]
	async fn attempt(
		&self,
		stopped: &mut oneshot::Receiver<()>,
		enabled: bool,
		retry: Option<RetryWait>,
	) -> Result<Attempt, Error> {
		let replays = self.store.replay_wakeups();
		let opened = until_stopped(stopped, self.open()).await;
		drop(retry);
		match opened {
			Some(Ok((session, mut snapshot))) => {
				if !self.connected(stopped, enabled, &mut snapshot).await? {
					return Ok(Attempt::Cancelled);
				}
				Ok(self.monitor(session, snapshot, replays, stopped).await)
			}
			Some(Err(failure)) if !enabled => {
				self.failed_start(failure).await?;
				Ok(Attempt::OpenFailed)
			}
			Some(Err(_)) => Ok(Attempt::OpenFailed),
			_ => Ok(Attempt::Cancelled),
		}
	}
}

impl Watcher {
	async fn open(&self) -> Result<(Session, InboxSnapshot), Failure> {
		let host = self.mailbox.imap_host();
		let mut session = Session::connect(&self.mailbox.imap_settings(&host)).await?;
		let snapshot = session.scan_inbox().await?;
		Ok((session, snapshot))
	}

	async fn supervise(self, enabled: bool, stopped: oneshot::Receiver<()>, retries: Option<RetryClock>) {
		if reconnect::run(stopped, enabled, &self, retries.as_ref()).await.is_err() {
			eprintln!("Could not update IMAP connection state or processing history.");
			self.ready.send_replace(Readiness::StorageFailed);
		}
	}

	async fn monitor(
		&self,
		session: Session,
		snapshot: InboxSnapshot,
		replays: tokio::sync::broadcast::Receiver<String>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Attempt {
		let opened_at = Instant::now();
		match self.watch_session(session, snapshot, replays, stopped).await {
			Some((reason, interrupted_at)) => Attempt::Interrupted {
				reason,
				opened_at,
				interrupted_at,
			},
			None => Attempt::Cancelled,
		}
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Fan out Stop before either worker drains an already issued action"
	)]
	async fn watch_session(
		&self,
		session: Session,
		snapshot: InboxSnapshot,
		replays: tokio::sync::broadcast::Receiver<String>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Option<(Interruption, Instant)> {
		self.contact_lost.store(false, Ordering::Relaxed);
		let (cancel_arrivals, mut arrival_stopped) = oneshot::channel();
		let (cancel_replays, replay_stopped) = oneshot::channel();
		let (reason, ()) = tokio::join!(
			async {
				let mut arrivals = Box::pin(self.watch_arrivals(session, snapshot, &mut arrival_stopped));
				let reason = tokio::select! {
					biased;
					_ = &mut *stopped => {
						let _ = cancel_arrivals.send(());
						let _ = cancel_replays.send(());
						arrivals.await;
						return None;
					}
					reason = &mut arrivals => reason,
				};
				if reason.is_some() {
					self.contact_lost.store(true, Ordering::Relaxed);
				}
				let _ = cancel_replays.send(());
				let reason = reason?;
				self.persist_active_state(stopped, State::Reconnecting)
					.await
					.then_some(reason)
			},
			Box::pin(self.watch_replays(replays, replay_stopped))
		);
		reason
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Commit the catch-up bound before publishing readiness"
	)]
	async fn connected(
		&self,
		stopped: &mut oneshot::Receiver<()>,
		enabled: bool,
		snapshot: &mut InboxSnapshot,
	) -> Result<bool, Error> {
		let through_uid = snapshot.uids.last().copied().unwrap_or(0);
		loop {
			let catchup = async {
				self.store.flush_sorting_outcomes(&self.id).await?;
				self.store
					.begin_rule_save_catchup(&self.id, snapshot.uid_validity, through_uid)
					.await
			};
			match catchup.await {
				Ok(boundary) => {
					snapshot
						.uids
						.truncate(snapshot.uids.partition_point(|uid| *uid <= boundary));
					self.ready.send_replace(Readiness::Ready);
					return Ok(true);
				}
				Err(error) if !enabled => return Err(error),
				Err(_) => eprintln!("Could not record the inbox catch-up boundary. Retrying."),
			}
			if until_stopped(stopped, sleep(STORAGE_RETRY_DELAY)).await.is_none() {
				return Ok(false);
			}
		}
	}

	async fn failed_start(&self, failure: Failure) -> Result<(), Error> {
		self.store.set_state(&self.id, State::Failed, Some(failure)).await?;
		self.ready.send_replace(Readiness::Ready);
		Ok(())
	}

	async fn persist_active_state(&self, stopped: &mut oneshot::Receiver<()>, state: State) -> bool {
		if self.store.set_state(&self.id, state, None).await.is_ok() {
			return true;
		}
		eprintln!("Could not update the active IMAP connection state. Retrying.");
		while until_stopped(stopped, sleep(STORAGE_RETRY_DELAY)).await.is_some() {
			if self.store.set_state(&self.id, state, None).await.is_ok() {
				return true;
			}
		}
		false
	}
}
