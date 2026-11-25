use std::{future::Future, time::Duration};

use tokio::{
	sync::{oneshot, watch},
	task::JoinHandle,
	time::sleep,
};

use crate::{
	Error,
	imap::{Failure, InboxSnapshot, Session, Settings},
	model::{MailboxSettings, State},
	store::ConnectionStore,
};

const RETRY_DELAY: Duration = Duration::from_millis(500);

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
			stopped,
			ready,
		};
		let task = tokio::spawn(watcher.supervise(mailbox, enabled));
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
	stopped: oneshot::Receiver<()>,
	ready: watch::Sender<Readiness>,
}

impl Watcher {
	async fn supervise(mut self, mailbox: MailboxSettings, enabled: bool) {
		if self.run(mailbox, enabled).await.is_err() {
			eprintln!("Could not update IMAP connection state or processing history.");
			self.ready.send_replace(Readiness::StorageFailed);
		}
	}

	async fn run(&mut self, mailbox: MailboxSettings, mut enabled: bool) -> Result<(), Error> {
		let host = mailbox.imap_host();
		let settings = mailbox.imap_settings(&host);
		while let Some(session) = self.open(&settings, enabled).await? {
			enabled = true;
			if !self.watch(session).await
				|| !self.persist_active_state(State::Reconnecting).await
				|| until_stopped(&mut self.stopped, sleep(RETRY_DELAY)).await.is_none()
			{
				break;
			}
		}
		Ok(())
	}

	async fn open(&mut self, settings: &Settings<'_>, enabled: bool) -> Result<Option<Session>, Error> {
		while let Some(result) = until_stopped(&mut self.stopped, Session::connect(settings)).await {
			match result {
				Ok(session) => return self.connected(session, enabled).await,
				Err(failure) if !enabled => return self.failed_start(failure).await,
				Err(_) => {
					if until_stopped(&mut self.stopped, sleep(RETRY_DELAY)).await.is_none() {
						break;
					}
				}
			}
		}
		Ok(None)
	}

	async fn connected(&mut self, session: Session, enabled: bool) -> Result<Option<Session>, Error> {
		if enabled {
			if !self.persist_active_state(State::Connected).await {
				return Ok(None);
			}
		} else {
			self.store.set_state(&self.id, State::Connected, None).await?;
		}
		self.ready.send_replace(Readiness::Ready);
		Ok(Some(session))
	}

	async fn failed_start(&self, failure: Failure) -> Result<Option<Session>, Error> {
		self.store.set_state(&self.id, State::Failed, Some(failure)).await?;
		self.ready.send_replace(Readiness::Ready);
		Ok(None)
	}

	async fn persist_active_state(&mut self, state: State) -> bool {
		if self.store.set_state(&self.id, state, None).await.is_ok() {
			return true;
		}
		eprintln!("Could not update the active IMAP connection state. Retrying.");
		while until_stopped(&mut self.stopped, sleep(RETRY_DELAY)).await.is_some() {
			if self.store.set_state(&self.id, state, None).await.is_ok() {
				return true;
			}
		}
		false
	}

	/// Return true when the inbox needs to be reopened and false when explicitly cancelled.
	async fn watch(&mut self, mut session: Session) -> bool {
		while let Some(result) = until_stopped(&mut self.stopped, session.scan_inbox()).await {
			let Ok(snapshot) = result else {
				return true;
			};
			if !self.record_history(snapshot).await {
				return true;
			}
			match until_stopped(&mut self.stopped, session.wait_for_change()).await {
				Some(Ok(())) => {}
				result => return result.is_some(),
			}
		}
		false
	}

	async fn record_history(&self, snapshot: InboxSnapshot) -> bool {
		if self.store.record_processed(&self.id, snapshot).await.is_ok() {
			return true;
		}
		eprintln!("Could not record IMAP processing history. Reopening INBOX to catch up.");
		false
	}
}

async fn until_stopped<T>(stopped: &mut oneshot::Receiver<()>, operation: impl Future<Output = T>) -> Option<T> {
	tokio::select! {
		biased;
		_ = stopped => None,
		result = operation => Some(result),
	}
}
