use std::{future::pending, slice};

use tokio::sync::oneshot;

use crate::{
	imap::{InboxSnapshot, Mailbox, Session},
	sorting::{ActionBlock, SortingProgress, sort_message_with_moves},
	store::{Reprocessing, RuleReplay, SortingOutcome},
};

use super::{Halt, SortedMessage, Watcher, evaluation_interrupted};
use crate::supervisor::reconnect::Interruption;

impl Watcher {
	pub(super) async fn process_reprocessing(
		&self,
		snapshot: &InboxSnapshot,
		session: &mut Session,
		mailbox: &mut Option<Mailbox>,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(), Halt> {
		while let Some(candidate) = Halt::storage(self.store.next_dry_run_candidate(&self.id).await)? {
			let location = &candidate.location;
			if location.uid_validity != snapshot.uid_validity
				|| snapshot.uids.binary_search(&location.uid).is_err()
				|| session.is_marked(location.uid)
			{
				Halt::storage(self.store.discard_dry_run_candidate(candidate).await)?;
				continue;
			}
			let filters = self.arrival_filters().await?;
			let mut sorted = match self.sort(mailbox, location.clone(), &filters, session, stopped).await? {
				Some(sorted) => sorted,
				None => {
					Halt::storage(self.store.discard_dry_run_candidate(candidate).await)?;
					continue;
				}
			};
			if sorted.interruption.is_none() || sorted.outcome.outcome.is_some() {
				sorted.outcome.reprocessing = Some(Reprocessing::Pass(candidate.pass));
			}
			self.persist_sorting(sorted, stopped).await?;
		}
		Ok(())
	}

	pub(super) async fn preview_rule_replay(
		&self,
		mailbox: &mut Mailbox,
		replay: &RuleReplay,
		revision: i64,
		stopped: &mut oneshot::Receiver<()>,
	) -> Result<(), Halt> {
		Halt::storage(self.store.begin_rule_preview(&self.id, replay).await)?;
		let mut progress = SortingProgress::new(true);
		let operation = sort_message_with_moves(
			mailbox,
			&replay.location,
			slice::from_ref(&replay.filter),
			&mut progress,
			|_| {},
			|| {},
			|| self.interruption_block(),
		);
		let retired = Some(Reprocessing::SavedRule(replay.sequence));
		let (outcome, interruption, reprocessing) =
			match self.await_sorting(operation, || false, pending(), stopped).await {
				Ok((Ok(false), _)) => (None, None, retired),
				Ok((Err(error), _)) if evaluation_interrupted(&error) => {
					(None, Some(Halt::interrupted(Interruption::ContactLost)), None)
				}
				Ok((result, _)) => {
					let (outcome, interruption) = self.sorting_outcome(&replay.location, result.map(drop), None);
					(Some(outcome), interruption, retired)
				}
				Err(halt) => {
					let block = self.interruption_block().unwrap_or(ActionBlock::ContactLost);
					progress.skip_blocked(block);
					(None, Some(halt), None)
				}
			};
		let sorted = SortedMessage {
			outcome: SortingOutcome {
				message: replay.location.clone(),
				aliases: Vec::new(),
				outcome,
				actions: progress.recorded,
				preview_revision: Some(revision),
				reprocessing,
			},
			interruption,
		};
		self.persist_sorting(sorted, stopped).await
	}
}
