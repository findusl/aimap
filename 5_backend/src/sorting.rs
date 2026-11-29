mod decision;
mod message;

use crate::{
	Error,
	imap::{self, Mailbox, MessageLocation, MoveResult},
	rules::{Actions, Comparison, Condition, Filter, MatchMode, TextField},
};

use self::{
	decision::{DecisionClient, Question},
	message::{Email, Headers},
};

/// Return whether the message finished evaluation and any applicable actions.
pub(crate) async fn sort_message_with_moves(
	mailbox: &mut Mailbox,
	location: &MessageLocation,
	filters: &[Filter],
	on_move: impl FnMut(&MessageLocation),
	on_actions: impl FnOnce(),
	is_marked: impl Fn() -> bool,
) -> Result<bool, Error> {
	let Some(actions) = evaluate_message(mailbox, location, filters).await? else {
		return Ok(false);
	};
	if actions.is_empty() {
		return Ok(true);
	}
	on_actions();
	apply_actions(mailbox, location, &actions, on_move, is_marked).await
}

pub(crate) async fn evaluate_message<'a>(
	mailbox: &mut Mailbox,
	location: &MessageLocation,
	filters: &'a [Filter],
) -> Result<Option<Vec<&'a Actions>>, Error> {
	let mut evaluation = Evaluation {
		mailbox,
		location,
		headers: None,
		state: None,
	};
	evaluation.matching_actions(filters).await
}

struct Evaluation<'a> {
	mailbox: &'a mut Mailbox,
	location: &'a MessageLocation,
	headers: Option<Headers>,
	state: Option<String>,
}

impl Evaluation<'_> {
	async fn matching_actions<'a>(&mut self, filters: &'a [Filter]) -> Result<Option<Vec<&'a Actions>>, Error> {
		let mut actions = Vec::new();
		for filter in filters {
			match self.group(filter.match_mode, &filter.conditions).await? {
				Some(true) => actions.push(&filter.actions),
				Some(false) => continue,
				None => return Ok(None),
			}
			if !filter.continue_after_match {
				break;
			}
		}
		Ok(Some(actions))
	}

	async fn group(&mut self, mode: MatchMode, conditions: &[Condition]) -> Result<Option<bool>, Error> {
		// A missing message stops evaluation, including inside a negated group.
		let short_circuit = matches!(mode, MatchMode::Any);
		for condition in conditions {
			let result = self.condition(condition).await?;
			if result.is_none_or(|matched| matched == short_circuit) {
				return Ok(result);
			}
		}
		Ok(Some(!short_circuit))
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Dispatch all condition types and apply each condition's negation"
	)]
	async fn condition(&mut self, condition: &Condition) -> Result<Option<bool>, Error> {
		let (negated, matched) = match condition {
			Condition::Text {
				negated,
				field,
				comparison,
				value,
			} => (negated, self.text(*field, *comparison, value).await?),
			Condition::TrueOrFalse {
				negated,
				question,
				minimum_confidence_percent,
			} => {
				let request = Question::Noul { instructions: question };
				(negated, self.ask(request, *minimum_confidence_percent).await?)
			}
			Condition::MultipleChoice {
				negated,
				question,
				options,
				checked_option,
				minimum_confidence_percent,
			} => {
				let request = Question::Choice {
					instructions: question,
					criteria: options.iter().map(|option| (option.as_str(), ())).collect(),
					checked_option,
				};
				(negated, self.ask(request, *minimum_confidence_percent).await?)
			}
			Condition::All { negated, conditions } => {
				(negated, Box::pin(self.group(MatchMode::All, conditions)).await?)
			}
			Condition::Any { negated, conditions } => {
				(negated, Box::pin(self.group(MatchMode::Any, conditions)).await?)
			}
		};
		Ok(matched.map(|matched| matched ^ negated))
	}

	async fn text(&mut self, field: TextField, comparison: Comparison, value: &str) -> Result<Option<bool>, Error> {
		if self.headers.is_none() {
			let Some(raw) = self.mailbox.fetch_headers(self.location).await? else {
				return Ok(None);
			};
			self.headers = Some(Headers::parse(&raw));
		}
		let headers = self.headers.as_ref().expect("headers were fetched");
		Ok(Some(headers.compare(field, comparison, value)?))
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Fetch the body once and check the message before and after each remote decision"
	)]
	async fn ask(&mut self, question: Question<'_>, minimum_confidence_percent: f64) -> Result<Option<bool>, Error> {
		if self.state.is_none() {
			let Some(raw) = self.mailbox.fetch_message(self.location).await? else {
				return Ok(None);
			};
			let Email { headers, state } = tokio::task::spawn_blocking(move || Email::parse(&raw)).await??;
			self.headers = Some(headers);
			self.state = Some(state);
		}
		if self.mailbox.flags(self.location).await?.is_none() {
			return Ok(None);
		}
		let state = self.state.as_ref().expect("the email was fetched");
		let probability = DecisionClient::configured()?.probability(state, question).await;
		if self.mailbox.flags(self.location).await?.is_none() {
			return Ok(None);
		}
		Ok(Some(probability? >= as_probability(minimum_confidence_percent)))
	}
}

fn as_probability(percent: f64) -> f64 {
	// Shift the decimal point before conversion so a reply of 0.0007 meets a minimum of 0.07% exactly.
	format!("{percent}e-2").parse().expect("a finite decimal percentage")
}

enum Action<'a> {
	Move(&'a str),
	MarkRead,
}

fn ordered_actions<'a>(actions: &[&'a Actions]) -> impl Iterator<Item = Action<'a>> {
	actions.iter().flat_map(|actions| {
		actions
			.move_to_folder
			.as_deref()
			.map(Action::Move)
			.into_iter()
			.chain(actions.mark_as_read.then_some(Action::MarkRead))
	})
}

#[expect(
	clippy::too_many_lines,
	reason = "Preserve action order while tracking the message across folders"
)]
pub(crate) async fn apply_actions(
	mailbox: &mut Mailbox,
	location: &MessageLocation,
	actions: &[&Actions],
	mut on_move: impl FnMut(&MessageLocation),
	is_marked: impl Fn() -> bool,
) -> Result<bool, Error> {
	let mut location = location.clone();
	let mut actions = ordered_actions(actions).peekable();
	while let Some(action) = actions.next() {
		if is_marked() {
			return Ok(false);
		}
		match action {
			Action::Move(destination) => match mailbox.move_message(&location, destination, &is_marked).await? {
				MoveResult::Moved(moved) => {
					if moved != location {
						on_move(&moved);
					}
					location = moved;
				}
				MoveResult::Unlocated if actions.peek().is_some() => return Err(imap::Failure::MoveMessage.into()),
				MoveResult::Missing => return Ok(false),
				MoveResult::Unlocated => return Ok(true),
			},
			Action::MarkRead if !mailbox.mark_read(&location, &is_marked).await? => return Ok(false),
			Action::MarkRead => {}
		}
	}
	Ok(true)
}
