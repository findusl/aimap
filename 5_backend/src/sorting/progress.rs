use crate::{
	Error,
	action_history::{Action, ActionOutcome, RecordedAction},
	clock::wall_time_millis,
	imap::{ActionFailure, Failure, INBOX, Mailbox, MessageLocation, MoveResult, ReadResult},
	rules::Filter,
};

use super::message::Headers;

#[derive(Clone, Copy)]
struct IntendedAction<'a> {
	rule_title: &'a str,
	destination: Option<&'a str>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum ActionBlock {
	ContactLost,
	Deletion,
	Stop,
}

#[derive(Default)]
pub(crate) struct SortingProgress<'a> {
	pub(super) headers: Option<Headers>,
	pub(super) unanswered_question: Option<String>,
	pub(super) dry_run: bool,
	planned: Vec<IntendedAction<'a>>,
	pub(crate) recorded: Vec<RecordedAction>,
}

impl<'a> SortingProgress<'a> {
	pub(crate) fn new(dry_run: bool) -> Self {
		Self {
			dry_run,
			..Self::default()
		}
	}

	pub(super) fn collect(&mut self, filter: &'a Filter) {
		let actions = &filter.actions;
		let mark_read = actions.mark_as_read.then_some(None);
		self.planned.extend(
			actions
				.move_to_folder
				.as_deref()
				.map(Some)
				.into_iter()
				.chain(mark_read)
				.map(|destination| IntendedAction {
					rule_title: &filter.title,
					destination,
				}),
		);
	}

	pub(crate) fn has_actions(&self) -> bool {
		self.next().is_some()
	}

	fn next(&self) -> Option<IntendedAction<'a>> {
		self.planned.get(self.recorded.len()).copied()
	}

	fn record(&mut self, outcome: ActionOutcome, reason: Option<String>) {
		let intended = self.next().expect("record one outcome per intended action");
		let action = intended.destination.map_or(Action::MarkAsRead, |folder| Action::Move {
			destination_folder: folder.to_owned(),
		});
		let headers = self.headers.as_ref();
		self.recorded.push(RecordedAction {
			rule_title: intended.rule_title.to_owned(),
			subject: headers.and_then(|headers| headers.subject.clone()),
			sender_address: headers.and_then(Headers::sender_address).map(str::to_owned),
			action,
			outcome,
			dry_run: self.dry_run,
			determined_at: wall_time_millis(),
			reason,
		});
	}

	pub(crate) fn skip_remaining(&mut self, reason: &str) {
		while self.has_actions() {
			self.record(ActionOutcome::Skipped, Some(reason.to_owned()));
		}
	}

	pub(crate) fn skip_blocked(&mut self, block: ActionBlock) {
		self.skip_remaining(match block {
			ActionBlock::ContactLost => "The mailbox connection was interrupted before the action was attempted.",
			ActionBlock::Deletion => "The message was marked for deletion.",
			ActionBlock::Stop => "Sorting stopped before the action was attempted.",
		});
	}

	pub(super) fn skip_evaluation_failure(&mut self, error: &Error) {
		let reason = self.unanswered_question.as_ref().map_or_else(
			|| format!("Rule evaluation failed. {error}"),
			|question| format!("The AI service could not answer “{question}”. {error}"),
		);
		self.skip_remaining(&reason);
	}

	pub(super) async fn preview(
		&mut self,
		mailbox: &mut Mailbox,
		location: &MessageLocation,
		blocked: &impl Fn() -> Option<ActionBlock>,
	) -> Result<bool, Error> {
		let available = match mailbox.flags(location).await {
			Ok(flags) => flags.is_some(),
			Err(error) => {
				self.skip_remaining(&format!("A mailbox check failed. {error}"));
				return Err(error.into());
			}
		};
		if !available || blocked().is_some() {
			return self.settle_missing(mailbox, location, blocked).await;
		}
		while self.has_actions() {
			self.record(ActionOutcome::WouldPerform, None);
		}
		Ok(true)
	}

	fn fail_action(&mut self, error: Failure) -> Error {
		let action = if self.next().expect("current action").destination.is_some() {
			"move"
		} else {
			"mark-as-read action"
		};
		self.record(ActionOutcome::Failed, Some(error.message().to_owned()));
		self.skip_remaining(&format!("An earlier {action} failed."));
		error.into()
	}

	fn mailbox_failure(&mut self, error: ActionFailure) -> Error {
		if error.attempted {
			return self.fail_action(error.failure);
		}
		self.skip_remaining(&format!("A mailbox check failed. {}", error.failure));
		error.failure.into()
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Record every action while tracking successful moves across folders"
	)]
	pub(crate) async fn apply(
		&mut self,
		mailbox: &mut Mailbox,
		location: &MessageLocation,
		mut on_move: impl FnMut(&MessageLocation),
		blocked: impl Fn() -> Option<ActionBlock>,
	) -> Result<bool, Error> {
		let mut location = location.clone();
		while let Some(action) = self.next() {
			if let Some(block) = blocked() {
				self.skip_blocked(block);
				return Ok(false);
			}
			let result = match action.destination {
				Some(folder) => {
					self.apply_move(mailbox, &mut location, folder, &mut on_move, &blocked)
						.await
				}
				None => self.apply_read(mailbox, &location, || blocked().is_some()).await,
			};
			match result? {
				true => (),
				false if self.has_actions() => return self.settle_missing(mailbox, &location, &blocked).await,
				false => return Ok(false),
			}
		}
		Ok(true)
	}

	async fn apply_read(
		&mut self,
		mailbox: &mut Mailbox,
		location: &MessageLocation,
		blocked: impl Fn() -> bool,
	) -> Result<bool, Error> {
		match mailbox.mark_read(location, blocked).await {
			Ok(ReadResult::Missing) => return Ok(false),
			Ok(ReadResult::AlreadyRead) => self.record(ActionOutcome::AlreadyDone, None),
			Ok(ReadResult::MarkedRead) => self.record(ActionOutcome::Performed, None),
			Err(error) => return Err(self.mailbox_failure(error)),
		}
		Ok(true)
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Distinguish successful, concurrent, refused and unlocated moves"
	)]
	async fn apply_move(
		&mut self,
		mailbox: &mut Mailbox,
		location: &mut MessageLocation,
		folder: &str,
		on_move: &mut impl FnMut(&MessageLocation),
		blocked: &impl Fn() -> Option<ActionBlock>,
	) -> Result<bool, Error> {
		match mailbox.move_message(location, folder, || blocked().is_some()).await {
			Ok(MoveResult::Missing) => return Ok(false),
			Ok(MoveResult::AlreadyThere) => self.record(ActionOutcome::AlreadyDone, None),
			Ok(MoveResult::Moved(moved)) => {
				self.record(ActionOutcome::Performed, None);
				on_move(&moved);
				*location = moved;
			}
			Ok(result @ (MoveResult::Unlocated | MoveResult::SourceDisappeared)) => {
				return self
					.resolve_unmapped_move(mailbox, location, folder, result, || {
						blocked() == Some(ActionBlock::Deletion)
					})
					.await;
			}
			Err(error) => return Err(self.mailbox_failure(error)),
		}
		Ok(true)
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Separate confirmed destination state from confirmation that AIMAP made the change"
	)]
	async fn resolve_unmapped_move(
		&mut self,
		mailbox: &mut Mailbox,
		location: &MessageLocation,
		folder: &str,
		result: MoveResult,
		is_marked: impl Fn() -> bool,
	) -> Result<bool, Error> {
		let acknowledged = result == MoveResult::Unlocated;
		let failure = if acknowledged {
			Failure::MoveUnconfirmed
		} else {
			Failure::MessageDisappeared
		};
		if !is_marked() {
			match self.in_destination(mailbox, location, folder).await {
				Ok(true) => {
					let marked_during_confirmation = is_marked();
					let reason = marked_during_confirmation.then(|| {
						"A matching message was found in the destination folder, and the inbox copy was marked for deletion during confirmation. Check both folders."
							.to_owned()
					});
					self.record(ActionOutcome::AlreadyDone, reason);
					if marked_during_confirmation {
						self.skip_blocked(ActionBlock::Deletion);
						return Ok(false);
					}
					if acknowledged && self.has_actions() {
						let unavailable = Failure::MovedLocationUnknown;
						self.skip_remaining(unavailable.message());
						return Err(unavailable.into());
					}
					self.skip_remaining(unavailable_reason(location));
					return Ok(acknowledged);
				}
				Err(error) if error.connection_lost() => {
					self.fail_action(failure);
					return Err(error.into());
				}
				_ => (),
			}
		}
		Err(self.fail_action(failure))
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Determine what prevented the remaining actions and verify concurrent moves"
	)]
	pub(super) async fn settle_missing(
		&mut self,
		mailbox: &mut Mailbox,
		location: &MessageLocation,
		blocked: &impl Fn() -> Option<ActionBlock>,
	) -> Result<bool, Error> {
		let reason = unavailable_reason(location);
		if let Some(block) = blocked() {
			self.skip_blocked(block);
			return Ok(false);
		}
		let source = match mailbox.message_flags(location).await {
			Ok(flags) => flags,
			Err(error) => {
				self.skip_remaining(reason);
				return Err(error.into());
			}
		};
		if source.is_some_and(|flags| flags.deleted) {
			self.skip_blocked(ActionBlock::Deletion);
			return Ok(false);
		}
		while let Some(action) = self.next() {
			if let Some(block) = blocked() {
				self.skip_blocked(block);
				break;
			}
			if let (None, Some(folder)) = (source, action.destination) {
				match self.in_destination(mailbox, location, folder).await {
					Ok(true) if blocked().is_none() => {
						self.record(ActionOutcome::AlreadyDone, None);
						continue;
					}
					Err(error) if error.connection_lost() => {
						self.skip_remaining(reason);
						return Err(error.into());
					}
					_ => (),
				}
			}
			if let Some(block) = blocked() {
				self.skip_blocked(block);
				break;
			}
			self.record(ActionOutcome::Skipped, Some(reason.to_owned()));
		}
		Ok(false)
	}

	async fn in_destination(
		&self,
		mailbox: &mut Mailbox,
		location: &MessageLocation,
		folder: &str,
	) -> Result<bool, Failure> {
		let folder = if folder.eq_ignore_ascii_case(INBOX) {
			INBOX
		} else {
			folder
		};
		if let Some(id) = self.headers.as_ref().and_then(|headers| headers.message_id.as_deref())
			&& location.folder != folder
		{
			return mailbox.contains_message_id(folder, id).await;
		}
		Ok(false)
	}
}

fn unavailable_reason(location: &MessageLocation) -> &'static str {
	if location.folder == INBOX {
		"The message was no longer available in the inbox."
	} else {
		"The message was no longer available in its last known folder."
	}
}
