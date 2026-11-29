mod decision;
mod message;
mod progress;

use crate::{
	Error,
	imap::{Mailbox, MessageLocation},
	rules::{Comparison, Condition, Filter, MatchMode, TextField},
};

pub(crate) use self::progress::{ActionBlock, SortingProgress};

use self::{
	decision::{DecisionClient, Question},
	message::{Email, Headers},
};

/// Return whether the message finished evaluation and any applicable actions.
#[expect(
	clippy::too_many_lines,
	reason = "Settle collected actions on every evaluation result"
)]
pub(crate) async fn sort_message_with_moves<'a>(
	mailbox: &mut Mailbox,
	location: &MessageLocation,
	filters: &'a [Filter],
	progress: &mut SortingProgress<'a>,
	on_move: impl FnMut(&MessageLocation),
	on_actions: impl FnOnce(),
	blocked: impl Fn() -> Option<ActionBlock>,
) -> Result<bool, Error> {
	match evaluate_message(mailbox, location, filters, progress).await {
		Ok(true) if progress.dry_run && progress.has_actions() => progress.preview(mailbox, location, &blocked).await,
		Ok(true) if progress.has_actions() => {
			on_actions();
			progress.apply(mailbox, location, on_move, blocked).await
		}
		Ok(true) => Ok(true),
		Ok(false) if progress.has_actions() => {
			if !progress.dry_run {
				on_actions();
			}
			progress.settle_missing(mailbox, location, &blocked).await
		}
		Ok(false) => Ok(false),
		Err(error) => {
			progress.skip_evaluation_failure(&error);
			Err(error)
		}
	}
}

pub(crate) async fn evaluate_message<'a>(
	mailbox: &mut Mailbox,
	location: &MessageLocation,
	filters: &'a [Filter],
	progress: &mut SortingProgress<'a>,
) -> Result<bool, Error> {
	let mut evaluation = Evaluation {
		mailbox,
		location,
		progress,
		state: None,
	};
	evaluation.matching_actions(filters).await
}

struct Evaluation<'a, 'filter> {
	mailbox: &'a mut Mailbox,
	location: &'a MessageLocation,
	progress: &'a mut SortingProgress<'filter>,
	state: Option<String>,
}

impl<'filter> Evaluation<'_, 'filter> {
	async fn matching_actions(&mut self, filters: &'filter [Filter]) -> Result<bool, Error> {
		for filter in filters {
			match self.group(filter.match_mode, &filter.conditions).await? {
				Some(true) => self.progress.collect(filter),
				Some(false) => continue,
				None => return Ok(false),
			}
			if !filter.continue_after_match {
				break;
			}
		}
		Ok(true)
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
				(negated, self.ask(request, question, *minimum_confidence_percent).await?)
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
				(negated, self.ask(request, question, *minimum_confidence_percent).await?)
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
		if self.progress.headers.is_none() {
			let Some(raw) = self.mailbox.fetch_headers(self.location).await? else {
				return Ok(None);
			};
			self.progress.headers = Some(Headers::parse(&raw));
		}
		let headers = self.progress.headers.as_ref().expect("headers were fetched");
		Ok(Some(headers.compare(field, comparison, value)?))
	}

	#[expect(
		clippy::too_many_lines,
		reason = "Fetch the body once and check the message before and after each remote decision"
	)]
	async fn ask(
		&mut self,
		request: Question<'_>,
		question: &str,
		minimum_confidence_percent: f64,
	) -> Result<Option<bool>, Error> {
		if self.state.is_none() {
			let Some(raw) = self.mailbox.fetch_message(self.location).await? else {
				return Ok(None);
			};
			let Email { headers, state } = tokio::task::spawn_blocking(move || Email::parse(&raw)).await??;
			self.progress.headers = Some(headers);
			self.state = Some(state);
		}
		if self.mailbox.flags(self.location).await?.is_none() {
			return Ok(None);
		}
		let state = self.state.as_ref().expect("the email was fetched");
		let probability = match DecisionClient::configured() {
			Ok(client) => client.probability(state, request).await,
			Err(error) => Err(error),
		};
		if self.mailbox.flags(self.location).await?.is_none() {
			return Ok(None);
		}
		if probability.is_err() {
			self.progress.unanswered_question = Some(question.to_owned());
		}
		Ok(Some(probability? >= as_probability(minimum_confidence_percent)))
	}
}

fn as_probability(percent: f64) -> f64 {
	// Shift the decimal point before conversion so a reply of 0.0007 meets a minimum of 0.07% exactly.
	format!("{percent}e-2").parse().expect("a finite decimal percentage")
}
