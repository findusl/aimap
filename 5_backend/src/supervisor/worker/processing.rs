use std::{
	collections::VecDeque,
	future::{Future, pending},
	pin::pin,
	slice,
	sync::atomic::{AtomicBool, Ordering},
};

use tokio::{
	sync::{broadcast, oneshot},
	time::{Instant, sleep},
};

use crate::{
	Error,
	imap::{Failure, INBOX, InboxSnapshot, Mailbox, MessageLocation, Session},
	model::State,
	rules::{Filter, ReplayCapture, capture_rule_replay},
	sorting::sort_message_with_moves,
	store::Outcome,
};

use super::{Interruption, STORAGE_RETRY_DELAY, Watcher, until_stopped};

enum Halt {
	Cancelled,
	Interrupted(Interruption, Instant),
}

impl Halt {
	fn interrupted(reason: Interruption) -> Self {
		Self::Interrupted(reason, Instant::now())
	}

	fn imap<T>(result: Option<Result<T, Failure>>) -> Result<T, Self> {
		result
			.ok_or(Self::Cancelled)?
			.map_err(|_| Self::interrupted(Interruption::ContactLost))
	}

	fn storage<T>(result: Result<T, Error>) -> Result<T, Self> {
		result.map_err(|_| {
			eprintln!("Could not record IMAP processing history. Reopening INBOX to catch up.");
			Self::interrupted(Interruption::HistoryWriteFailed)
		})
	}

	fn reason(self) -> Option<(Interruption, Instant)> {
		match self {
			Self::Cancelled => None,
			Self::Interrupted(reason, detected_at) => Some((reason, detected_at)),
		}
	}
}

struct SortedMessage {
	location: MessageLocation,
	aliases: Vec<MessageLocation>,
	outcome: Outcome,
	interruption: Option<Halt>,
}

impl Watcher {
	pub(super) async fn watch_arrivals(
		&self,
		session: Session,
		catchup: InboxSnapshot,
		stopped: &mut oneshot::Receiver<()>,
	) -> Option<(Interruption, Instant)> {
		self.arrivals(session, catchup, stopped)
			.await
			.err()
			.and_then(Halt::reason)
	}

	async fn arrivals(
		&self,
		mut session: Session,
		catchup: InboxSnapshot,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(), Halt> {
		let mut mailbox = None;
		self.process_arrivals(catchup, &mut session, &mut mailbox, stopped)
			.await?;
		self.drain_rule_saves(stopped).await?;
		// Scan again after catch-up. Arrivals beyond its boundary use the newly saved rules.
		loop {
			let snapshot = Halt::imap(until_stopped(stopped, session.scan_inbox()).await)?;
			self.process_arrivals(snapshot, &mut session, &mut mailbox, stopped)
				.await?;
			Halt::imap(until_stopped(stopped, session.wait_for_change()).await)?;
		}
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Keep the no-rule batch and ordered per-message sorting paths together"
	)]
	async fn process_arrivals(
		&self,
		snapshot: InboxSnapshot,
		session: &mut Session,
		mailbox: &mut Option<Mailbox>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(), Halt> {
		if snapshot.uids.is_empty() {
			return Ok(());
		}
		let InboxSnapshot { uid_validity, uids } =
			Halt::storage(self.store.unprocessed_inbox(&self.id, snapshot).await)?;
		let mut waiting = VecDeque::from(uids);
		while let Some(uid) = waiting.pop_front() {
			let filters = self.arrival_filters().await?;
			if filters.is_empty() {
				waiting.push_front(uid);
				return Halt::storage(
					self.store
						.record_processed(
							&self.id,
							InboxSnapshot {
								uid_validity,
								uids: waiting.into(),
							},
						)
						.await,
				);
			}
			let command_session = self.command_session(mailbox, stopped).await?;
			let location = MessageLocation::inbox(uid_validity, uid);
			let sorted = self
				.sort(command_session, location, &filters, Some(session), stopped)
				.await?;
			self.persist_sorting(&sorted, stopped).await?;
			if let Some(halt) = sorted.interruption {
				return Err(halt);
			}
		}
		Ok(())
	}

	async fn arrival_filters(&self) -> Result<Vec<Filter>, Halt> {
		let rules = self.store.list_rules(&self.id).await.map_err(|error| {
			eprintln!("Could not load filtering rules for connection {}: {error:?}", self.id);
			Halt::interrupted(Interruption::HistoryWriteFailed)
		})?;
		Ok(rules.into_iter().map(|saved| saved.rule.filter).collect())
	}

	async fn drain_rule_saves(&self, stopped: &mut oneshot::Receiver<()>) -> Result<(), Halt> {
		while let Some(save) = Halt::storage(self.store.next_queued_rule_save(&self.id).await)? {
			let capture = if save.apply_to_existing_inbox_mail {
				self.capture_queued_replay(stopped).await?
			} else {
				ReplayCapture::Needed
			};
			Halt::storage(self.store.finish_queued_rule_save(&self.id, save.id, capture).await)?;
		}
		Ok(())
	}

	async fn capture_queued_replay(&self, stopped: &mut oneshot::Receiver<()>) -> Result<ReplayCapture, Halt> {
		let result = until_stopped(stopped, capture_rule_replay(&self.store, &self.id))
			.await
			.ok_or(Halt::Cancelled)?;
		if result.as_ref().is_err_and(|error| error.is::<Failure>()) {
			return Err(Halt::interrupted(Interruption::ContactLost));
		}
		Halt::storage(result)
	}

	pub(super) async fn watch_replays(
		&self,
		mut wakeups: broadcast::Receiver<String>,
		mut stopped: oneshot::Receiver<()>,
	) {
		loop {
			let again = match self.process_replays(&mut stopped).await {
				Ok(()) => self.wait_for_replay(&mut wakeups, &mut stopped).await,
				Err(Halt::Cancelled) => false,
				Err(Halt::Interrupted(..)) => until_stopped(&mut stopped, sleep(STORAGE_RETRY_DELAY)).await.is_some(),
			};
			if !again {
				return;
			}
		}
	}

	async fn wait_for_replay(
		&self,
		wakeups: &mut broadcast::Receiver<String>,
		stopped: &mut oneshot::Receiver<()>,
	) -> bool {
		loop {
			match until_stopped(stopped, wakeups.recv()).await {
				Some(Ok(id)) if id == self.id => return true,
				Some(Ok(_)) => (),
				Some(Err(broadcast::error::RecvError::Lagged(_))) => return true,
				Some(Err(broadcast::error::RecvError::Closed)) | None => return false,
			}
		}
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Connect before claiming a replay and settle each claimed candidate"
	)]
	async fn process_replays(&self, stopped: &mut oneshot::Receiver<()>) -> Result<(), Halt> {
		let mut mailbox = None;
		while Halt::storage(self.store.has_rule_replay(&self.id).await)? {
			// Establish contact before claiming a candidate. A failed connect has no message-level result.
			let command_session = self.command_session(&mut mailbox, stopped).await?;
			let Some(replay) = Halt::storage(self.store.take_rule_replay(&self.id).await)? else {
				break;
			};
			let location = MessageLocation::inbox(replay.uid_validity, replay.uid);
			let sorted = self
				.sort(
					command_session,
					location,
					slice::from_ref(&replay.filter),
					None,
					stopped,
				)
				.await?;
			// A replay already has a processed outcome. Only a failure changes it.
			if sorted.outcome == Outcome::Failed {
				self.persist_sorting(&sorted, stopped).await?;
			}
			if let Some(halt) = sorted.interruption {
				return Err(halt);
			}
		}
		Ok(())
	}

	async fn command_session<'a>(
		&self,
		mailbox: &'a mut Option<Mailbox>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<&'a mut Mailbox, Halt> {
		if !matches!(stopped.try_recv(), Err(oneshot::error::TryRecvError::Empty)) {
			return Err(Halt::Cancelled);
		}
		match mailbox {
			Some(session) => Ok(session),
			None => Ok(mailbox.insert(self.open_command_session(stopped).await?)),
		}
	}

	async fn open_command_session(&self, stopped: &mut oneshot::Receiver<()>) -> Result<Mailbox, Halt> {
		let host = self.mailbox.imap_host();
		let settings = self.mailbox.imap_settings(&host);
		let opened = until_stopped(stopped, Mailbox::connect(&settings)).await;
		if let Some(Err(failure)) = opened {
			eprintln!(
				"Could not open an IMAP sorting session for connection {}: {failure}",
				self.id
			);
		}
		Halt::imap(opened)
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Keep the action phase and all inbox aliases attached to the outcome"
	)]
	async fn sort(
		&self,
		mailbox: &mut Mailbox,
		location: MessageLocation,
		filters: &[Filter],
		watcher: Option<&mut Session>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<SortedMessage, Halt> {
		let mut aliases = Vec::new();
		let actions_started = AtomicBool::new(false);
		let operation = sort_message_with_moves(
			mailbox,
			&location,
			filters,
			|new_location: &MessageLocation| {
				if new_location.folder == INBOX && *new_location != location {
					aliases.push(new_location.clone());
				}
			},
			|| actions_started.store(true, Ordering::Relaxed),
		);
		let (result, interruption) = self
			.await_sorting(operation, &actions_started, watcher, stopped)
			.await?;
		let (outcome, interruption) = self.sorting_outcome(&location, result, interruption);
		Ok(SortedMessage {
			location,
			aliases,
			outcome,
			interruption,
		})
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Settle issued IMAP actions before acknowledging an interruption"
	)]
	async fn await_sorting(
		&self,
		operation: impl Future<Output = Result<(), Error>>,
		actions_started: &AtomicBool,
		watcher: Option<&mut Session>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(Result<(), Error>, Option<Halt>), Halt> {
		let mut operation = pin!(operation);
		let interrupted = tokio::select! {
			biased;
			_ = stopped => Halt::Cancelled,
			() = watch_contact(watcher) => Halt::interrupted(Interruption::ContactLost),
			result = &mut operation => return Ok((result, None)),
		};
		if !actions_started.load(Ordering::Relaxed) {
			return Err(interrupted);
		}
		if matches!(interrupted, Halt::Interrupted(..)) {
			let _ = self.store.set_state(&self.id, State::Reconnecting, None).await;
		}
		Ok((operation.await, Some(interrupted)))
	}

	fn sorting_outcome(
		&self,
		location: &MessageLocation,
		result: Result<(), Error>,
		mut interruption: Option<Halt>,
	) -> (Outcome, Option<Halt>) {
		let Err(error) = result else {
			return (Outcome::Processed, interruption);
		};
		eprintln!(
			"Could not sort IMAP message {} on connection {}: {error}",
			location.uid, self.id
		);
		if error
			.downcast_ref::<Failure>()
			.is_some_and(|failure| failure.connection_lost())
		{
			interruption.get_or_insert_with(|| Halt::interrupted(Interruption::ContactLost));
		}
		(Outcome::Failed, interruption)
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Retry the completed outcome until storage recovers or the worker stops"
	)]
	async fn persist_sorting(&self, sorted: &SortedMessage, stopped: &mut oneshot::Receiver<()>) -> Result<(), Halt> {
		loop {
			let result = self
				.store
				.record_sorting_outcome(
					&self.id,
					sorted.location.clone(),
					sorted.aliases.clone(),
					sorted.outcome,
				)
				.await;
			if result.is_ok() {
				return Ok(());
			}
			// An IMAP side effect may already have happened. Retry the write without sorting again.
			eprintln!("Could not record IMAP processing history. Retrying the sorting outcome write.");
			if matches!(sorted.interruption, Some(Halt::Cancelled)) {
				return Err(Halt::Cancelled);
			}
			until_stopped(stopped, sleep(STORAGE_RETRY_DELAY))
				.await
				.ok_or(Halt::Cancelled)?;
		}
	}
}

async fn watch_contact(watcher: Option<&mut Session>) {
	match watcher {
		Some(watcher) => watcher.wait_for_contact_loss().await,
		None => pending().await,
	}
}
