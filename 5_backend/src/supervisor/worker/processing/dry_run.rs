use std::{future::pending, slice};

use tokio::sync::oneshot;

use crate::{
	imap::{InboxSnapshot, Mailbox, Session},
	sorting::{ActionBlock, SortingProgress, sort_message_with_moves},
	store::{RuleReplay, SortingOutcome},
};

use super::{Halt, SortedMessage, Watcher, evaluation_interrupted, retry_outcome_write};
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
				sorted.outcome.reprocessed_pass = Some(candidate.pass);
			}
			self.persist_sorting(sorted, stopped).await?;
		}
		Ok(())
	}

	pub(super) async fn preview_rule_replay(
		&self,
		mailbox: &mut Mailbox,
		replay: &RuleReplay,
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
		let result = match self.await_sorting(operation, || false, pending(), stopped).await {
			Ok((Err(error), _)) if evaluation_interrupted(&error) => Err(Halt::interrupted(Interruption::ContactLost)),
			Ok((result, _)) => Ok(result),
			Err(halt) => Err(halt),
		};
		let result = match result {
			Ok(result) => result,
			Err(halt) => {
				let block = self.interruption_block().unwrap_or(ActionBlock::ContactLost);
				progress.skip_blocked(block);
				let sorted = SortedMessage {
					outcome: SortingOutcome {
						message: replay.location.clone(),
						aliases: Vec::new(),
						outcome: None,
						actions: progress.recorded,
						dry_run: true,
						reprocessed_pass: None,
					},
					interruption: Some(halt),
				};
				return self.persist_sorting(sorted, stopped).await;
			}
		};
		let (outcome, interruption) = if matches!(result, Ok(false)) {
			(None, None)
		} else {
			let (outcome, interruption) = self.sorting_outcome(&replay.location, result.map(drop), None);
			(Some(outcome), interruption)
		};
		retry_outcome_write(
			|| {
				self.store
					.finish_rule_preview(&self.id, replay, outcome, &progress.recorded)
			},
			stopped,
			false,
		)
		.await?;
		interruption.map_or(Ok(()), Err)
	}
}
