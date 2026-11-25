use tokio::{
	sync::{oneshot, watch},
	task::JoinHandle,
	time::{Instant, sleep},
};

use crate::{
	Error,
	imap::{Failure, InboxSnapshot, Session},
	model::{MailboxSettings, State},
	store::ConnectionStore,
};

use super::reconnect::{self, Attempt, Interruption, MailboxWatcher, STORAGE_RETRY_DELAY, until_stopped};

pub(super) struct Worker {
	cancel: oneshot::Sender<()>,
	task: JoinHandle<()>,
	pub(super) readiness: watch::Receiver<Readiness>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Readiness {
	Pending,
	Ready,
	StorageFailed,
}

impl Worker {
	pub(super) fn spawn(store: ConnectionStore, id: String, mailbox: MailboxSettings, enabled: bool) -> Self {
		let (cancel, stopped) = oneshot::channel();
		let (ready, readiness) = watch::channel(Readiness::Pending);
		let watcher = Watcher {
			store,
			id,
			ready,
			mailbox,
		};
		let task = tokio::spawn(watcher.supervise(enabled, stopped));
		Self {
			cancel,
			task,
			readiness,
		}
	}

	pub(super) fn running(&self) -> bool {
		!self.task.is_finished()
	}

	pub(super) async fn stop(self) -> Result<(), Error> {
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
}

impl MailboxWatcher for Watcher {
	async fn attempt(&self, stopped: &mut oneshot::Receiver<()>, enabled: bool) -> Result<Attempt, Error> {
		let host = self.mailbox.imap_host();
		let settings = self.mailbox.imap_settings(&host);
		match until_stopped(stopped, Session::connect(&settings)).await {
			Some(Ok(session)) if self.connected(stopped, enabled).await? => Ok(self.monitor(session, stopped).await),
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
	async fn supervise(self, enabled: bool, stopped: oneshot::Receiver<()>) {
		if reconnect::run(stopped, enabled, &self).await.is_err() {
			eprintln!("Could not update IMAP connection state or processing history.");
			self.ready.send_replace(Readiness::StorageFailed);
		}
	}

	async fn monitor(&self, session: Session, stopped: &mut oneshot::Receiver<()>) -> Attempt {
		let opened_at = Instant::now();
		let Some(reason) = self.watch(session, stopped).await else {
			return Attempt::Cancelled;
		};
		let interrupted_at = Instant::now();
		if !self.persist_active_state(stopped, State::Reconnecting).await {
			return Attempt::Cancelled;
		}
		Attempt::Interrupted {
			reason,
			opened_at,
			interrupted_at,
		}
	}

	async fn connected(&self, stopped: &mut oneshot::Receiver<()>, enabled: bool) -> Result<bool, Error> {
		if enabled {
			if !self.persist_active_state(stopped, State::Connected).await {
				return Ok(false);
			}
		} else {
			self.store.set_state(&self.id, State::Connected, None).await?;
		}
		self.ready.send_replace(Readiness::Ready);
		Ok(true)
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

	async fn watch(&self, mut session: Session, stopped: &mut oneshot::Receiver<()>) -> Option<Interruption> {
		while let Some(result) = until_stopped(stopped, session.scan_inbox()).await {
			let Ok(snapshot) = result else {
				return Some(Interruption::ContactLost);
			};
			if !self.record_history(snapshot).await {
				return Some(Interruption::HistoryWriteFailed);
			}
			if until_stopped(stopped, session.wait_for_change()).await?.is_err() {
				return Some(Interruption::ContactLost);
			}
		}
		None
	}

	async fn record_history(&self, snapshot: InboxSnapshot) -> bool {
		if self.store.record_processed(&self.id, snapshot).await.is_ok() {
			return true;
		}
		eprintln!("Could not record IMAP processing history. Reopening INBOX to catch up.");
		false
	}
}
