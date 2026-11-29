mod dry_run;

#[cfg(test)]
mod tests;

use std::{
	collections::VecDeque,
	future::{Future, pending},
	pin::pin,
	slice,
	sync::{
		Arc,
		atomic::{AtomicBool, AtomicU32, Ordering},
	},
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
	sorting::{ActionBlock, SortingProgress, evaluate_message, sort_message_with_moves},
	store::{Outcome, RuleReplay, SortingOutcome},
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
	outcome: SortingOutcome,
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
			Box::pin(self.process_reprocessing(&snapshot, &mut session, &mut mailbox, stopped)).await?;
			self.process_arrivals(snapshot, &mut session, &mut mailbox, stopped)
				.await?;
			let changed = async {
				tokio::select! {
					result = session.wait_for_change() => result,
					() = self.reprocess.notified() => Ok(()),
				}
			};
			Halt::imap(until_stopped(stopped, changed).await)?;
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
			if session.is_marked(uid) {
				continue;
			}
			let filters = self.arrival_filters().await?;
			if filters.is_empty() {
				waiting.push_front(uid);
				let uids = waiting.into_iter().filter(|uid| !session.is_marked(*uid)).collect();
				return Halt::storage(
					self.store
						.record_processed(
							&self.id,
							InboxSnapshot { uid_validity, uids },
							self.preview_revision.is_some(),
						)
						.await,
				);
			}
			let location = MessageLocation::inbox(uid_validity, uid);
			if let Some(sorted) = self.sort(mailbox, location, &filters, session, stopped).await? {
				self.persist_sorting(sorted, stopped).await?;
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

	async fn process_replays(&self, stopped: &mut oneshot::Receiver<()>) -> Result<(), Halt> {
		let mut mailbox = None;
		while let Some(replay) = Halt::storage(self.store.next_rule_replay(&self.id).await)? {
			let command_session = self.command_session(&mut mailbox, stopped).await?;
			self.process_replay(command_session, &replay, stopped).await?;
		}
		Ok(())
	}

	async fn process_replay(
		&self,
		mailbox: &mut Mailbox,
		replay: &RuleReplay,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(), Halt> {
		if let Some(revision) = self.preview_revision {
			return Box::pin(self.preview_rule_replay(mailbox, replay, revision, stopped)).await;
		}
		let mut progress = SortingProgress::default();
		let evaluation = evaluate_message(
			mailbox,
			&replay.location,
			slice::from_ref(&replay.filter),
			&mut progress,
		);
		// Evaluation can be abandoned safely. Keep its candidate durable until it settles.
		match until_stopped(stopped, evaluation).await.ok_or(Halt::Cancelled)? {
			Ok(true) if progress.has_actions() => self.apply_replay_actions(mailbox, replay, progress, stopped).await,
			Err(error) if evaluation_interrupted(&error) => Err(Halt::interrupted(Interruption::ContactLost)),
			result => self.finish_replay_evaluation(replay, result.map(drop), stopped).await,
		}
	}

	async fn finish_replay_evaluation(
		&self,
		replay: &RuleReplay,
		result: Result<(), Error>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(), Halt> {
		let (outcome, interruption) = self.sorting_outcome(&replay.location, result, None);
		retry_outcome_write(
			|| self.store.retire_rule_replay(&self.id, replay, outcome, None),
			stopped,
			false,
		)
		.await?;
		interruption.map_or(Ok(()), Err)
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Retire the candidate before its action plan and settle any failure"
	)]
	async fn apply_replay_actions(
		&self,
		mailbox: &mut Mailbox,
		replay: &RuleReplay,
		mut progress: SortingProgress<'_>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(), Halt> {
		match self.claim_replay_actions(replay, stopped).await {
			Ok(true) => (),
			Ok(false) if !self.stop_requested.load(Ordering::Acquire) => return Ok(()),
			Ok(false) | Err(Halt::Cancelled) => {
				progress.skip_blocked(self.interruption_block().unwrap_or(ActionBlock::Stop));
				return self
					.persist_replay_actions(replay, progress, None, Some(Halt::Cancelled), stopped)
					.await;
			}
			Err(halt) => return Err(halt),
		}
		let operation = progress.apply(mailbox, &replay.location, |_| {}, || self.interruption_block());
		let (result, interruption) = self.await_sorting(operation, || true, pending(), stopped).await?;
		let (outcome, interruption) = self.sorting_outcome(&replay.location, result.map(drop), interruption);
		self.persist_replay_actions(
			replay,
			progress,
			(outcome == Outcome::Failed).then_some(outcome),
			interruption,
			stopped,
		)
		.await
	}

	async fn persist_replay_actions(
		&self,
		replay: &RuleReplay,
		progress: SortingProgress<'_>,
		outcome: Option<Outcome>,
		interruption: Option<Halt>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(), Halt> {
		let sorted = SortedMessage {
			outcome: SortingOutcome {
				message: replay.location.clone(),
				aliases: Vec::new(),
				outcome,
				actions: progress.recorded,
				preview_revision: None,
				reprocessing: None,
			},
			interruption,
		};
		self.persist_sorting(sorted, stopped).await
	}

	async fn claim_replay_actions(
		&self,
		replay: &RuleReplay,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<bool, Halt> {
		check_stopped(stopped)?;
		// Once claimed, finish the plan on a clean stop. After a crash its effects may be ambiguous.
		Halt::storage(
			self.store
				.retire_rule_replay(
					&self.id,
					replay,
					Outcome::Processed,
					Some(Arc::clone(&self.stop_requested)),
				)
				.await,
		)
	}

	fn interruption_block(&self) -> Option<ActionBlock> {
		if self.stop_requested.load(Ordering::Acquire) {
			Some(ActionBlock::Stop)
		} else {
			self.contact_lost
				.load(Ordering::Relaxed)
				.then_some(ActionBlock::ContactLost)
		}
	}

	async fn command_session<'a>(
		&self,
		mailbox: &'a mut Option<Mailbox>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<&'a mut Mailbox, Halt> {
		check_stopped(stopped)?;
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
		mailbox: &mut Option<Mailbox>,
		location: MessageLocation,
		filters: &[Filter],
		watcher: &mut Session,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<Option<SortedMessage>, Halt> {
		let command_session = self.command_session(mailbox, stopped).await?;
		let mut aliases = Vec::new();
		let mut progress = SortingProgress::new(self.preview_revision.is_some());
		let actions_started = AtomicBool::new(false);
		let deletion_observed = AtomicBool::new(false);
		let inbox_uid = AtomicU32::new(location.uid);
		let is_marked = || deletion_observed.load(Ordering::Relaxed);
		let in_action_phase = || actions_started.load(Ordering::Relaxed);
		let operation = sort_message_with_moves(
			command_session,
			&location,
			filters,
			&mut progress,
			|new_location: &MessageLocation| {
				let in_inbox = new_location.folder == INBOX;
				inbox_uid.store(if in_inbox { new_location.uid } else { 0 }, Ordering::Relaxed);
				if in_inbox && *new_location != location {
					aliases.push(new_location.clone());
				}
			},
			|| actions_started.store(true, Ordering::Relaxed),
			|| {
				self.interruption_block()
					.or_else(|| is_marked().then_some(ActionBlock::Deletion))
			},
		);
		let watch = async {
			let result = watcher
				.wait_during_sorting(|session| {
					if session.is_marked(inbox_uid.load(Ordering::Relaxed)) {
						deletion_observed.store(true, Ordering::Relaxed);
					}
					is_marked() && !in_action_phase()
				})
				.await;
			if result.is_err() {
				self.contact_lost.store(true, Ordering::Relaxed);
			}
			result
		};
		let (mut result, mut interruption) = match self.await_sorting(operation, in_action_phase, watch, stopped).await
		{
			Ok(settled) => settled,
			Err(halt) => {
				let block = if matches!(halt, Halt::Cancelled) {
					ActionBlock::Stop
				} else {
					ActionBlock::ContactLost
				};
				progress.skip_blocked(block);
				(Ok(false), Some(halt))
			}
		};
		if is_marked() && !in_action_phase() {
			// Evaluation may have been cancelled in the middle of an IMAP command.
			*mailbox = None;
			progress.skip_blocked(ActionBlock::Deletion);
		}

		if !actions_started.load(Ordering::Relaxed) && result.as_ref().is_err_and(evaluation_interrupted) {
			// Re-evaluate on reconnect; the outcomes of the interrupted plan still belong in history.
			result = Ok(false);
			interruption = Some(Halt::interrupted(Interruption::ContactLost));
		}
		let (outcome, interruption) = if matches!(result, Ok(false)) {
			if progress.recorded.is_empty() && self.preview_revision.is_none() {
				return interruption.map_or(Ok(None), Err);
			}
			(None, interruption)
		} else {
			let (outcome, interruption) = self.sorting_outcome(&location, result.map(drop), interruption);
			(Some(outcome), interruption)
		};
		Ok(Some(SortedMessage {
			outcome: SortingOutcome {
				message: location,
				aliases,
				outcome,
				actions: progress.recorded,
				preview_revision: self.preview_revision,
				reprocessing: None,
			},
			interruption,
		}))
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Settle issued IMAP actions before acknowledging an interruption"
	)]
	async fn await_sorting(
		&self,
		operation: impl Future<Output = Result<bool, Error>>,
		actions_started: impl FnOnce() -> bool,
		watch: impl Future<Output = Result<(), Failure>>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(Result<bool, Error>, Option<Halt>), Halt> {
		let mut operation = pin!(operation);
		let interrupted = tokio::select! {
			biased;
			_ = stopped => Halt::Cancelled,
			update = watch => match update {
				Ok(()) => return Ok((Ok(false), None)),
				Err(_) => Halt::interrupted(Interruption::ContactLost),
			},
			result = &mut operation => return Ok((result, None)),
		};
		if !actions_started() {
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

	async fn persist_sorting(&self, sorted: SortedMessage, stopped: &mut oneshot::Receiver<()>) -> Result<(), Halt> {
		self.store.queue_sorting_outcome(&self.id, sorted.outcome);
		retry_outcome_write(
			|| self.store.flush_sorting_outcomes(&self.id),
			stopped,
			matches!(sorted.interruption, Some(Halt::Cancelled)),
		)
		.await?;
		sorted.interruption.map_or(Ok(()), Err)
	}
}

fn evaluation_interrupted(error: &Error) -> bool {
	matches!(
		error.downcast_ref::<Failure>(),
		Some(Failure::LostContact | Failure::Timeout | Failure::InboxIdentity)
	)
}

fn check_stopped(stopped: &mut oneshot::Receiver<()>) -> Result<(), Halt> {
	if matches!(stopped.try_recv(), Err(oneshot::error::TryRecvError::Empty)) {
		Ok(())
	} else {
		Err(Halt::Cancelled)
	}
}

async fn retry_outcome_write<T, Operation: Future<Output = Result<T, Error>>>(
	write: impl Fn() -> Operation,
	stopped: &mut oneshot::Receiver<()>,
	already_stopped: bool,
) -> Result<T, Halt> {
	loop {
		if let Ok(result) = write().await {
			return Ok(result);
		}
		eprintln!("Could not record IMAP processing history. Retrying the sorting outcome write.");
		if already_stopped {
			return Err(Halt::Cancelled);
		}
		until_stopped(stopped, sleep(STORAGE_RETRY_DELAY))
			.await
			.ok_or(Halt::Cancelled)?;
	}
}
