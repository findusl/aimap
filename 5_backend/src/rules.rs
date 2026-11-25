use serde::{Deserialize, Serialize};

use crate::{
	Error,
	imap::{self, InboxSnapshot},
	model::MailboxSettings,
	store::ConnectionStore,
};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct SavedRule {
	pub(crate) id: String,
	pub(crate) rule: RuleDefinition,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct RuleDefinition {
	pub(crate) position: usize,
	#[serde(flatten)]
	pub(crate) filter: Filter,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Filter {
	pub(crate) title: String,
	pub(crate) continue_after_match: bool,
	#[serde(rename = "match")]
	pub(crate) match_mode: MatchMode,
	pub(crate) conditions: Vec<Condition>,
	pub(crate) actions: Actions,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum MatchMode {
	All,
	Any,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", rename_all_fields = "camelCase")]
pub(crate) enum Condition {
	Text {
		#[serde(default, skip_serializing_if = "is_false")]
		negated: bool,
		field: TextField,
		comparison: Comparison,
		value: String,
	},
	TrueOrFalse {
		#[serde(default, skip_serializing_if = "is_false")]
		negated: bool,
		question: String,
		minimum_confidence_percent: f64,
	},
	MultipleChoice {
		#[serde(default, skip_serializing_if = "is_false")]
		negated: bool,
		question: String,
		minimum_confidence_percent: f64,
		options: Vec<String>,
		checked_option: String,
	},
	All {
		#[serde(default, skip_serializing_if = "is_false")]
		negated: bool,
		conditions: Vec<Condition>,
	},
	Any {
		#[serde(default, skip_serializing_if = "is_false")]
		negated: bool,
		conditions: Vec<Condition>,
	},
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TextField {
	SenderName,
	SenderAddress,
	Subject,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Comparison {
	Contains,
	StartsWith,
	EndsWith,
	MatchesRegex,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Actions {
	#[serde(skip_serializing_if = "Option::is_none")]
	pub(crate) move_to_folder: Option<String>,
	#[serde(default, skip_serializing_if = "is_false")]
	pub(crate) mark_as_read: bool,
}

fn is_false(value: &bool) -> bool {
	!*value
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct RuleSave {
	pub(crate) target_rule_id: Option<String>,
	pub(crate) rule: RuleDefinition,
	pub(crate) apply_to_existing_inbox_mail: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", tag = "status")]
pub(crate) enum RuleSaveStatus {
	Queued,
	Saved { rule: SavedRule },
	Failed { error: RuleSaveError },
}

#[derive(Deserialize, Serialize)]
pub(crate) struct RuleSaveError {
	pub(crate) message: String,
}

impl RuleSaveStatus {
	pub(crate) fn failed(message: &str) -> Self {
		Self::Failed {
			error: RuleSaveError {
				message: message.to_owned(),
			},
		}
	}
}

pub(crate) enum ReplayCapture {
	Needed,
	Captured(Option<InboxSnapshot>),
}

#[expect(
	clippy::too_many_lines,
	reason = "Keep history selection, mailbox identity, and the replay snapshot together"
)]
pub(crate) async fn capture_rule_replay(
	store: &ConnectionStore,
	id: &str,
	mailbox: &MailboxSettings,
) -> Result<ReplayCapture, Error> {
	// Take the history cut first, so an ordinary decision pending at save time cannot enter this replay.
	let processed = store.processed_inbox_keys(id).await?;
	if processed.is_empty() {
		return Ok(ReplayCapture::Captured(None));
	}
	let mut snapshot = match imap::inbox_snapshot(&mailbox.imap_settings(&mailbox.imap_host())).await {
		Ok(snapshot) => snapshot,
		Err(failure) => {
			eprintln!("Could not identify previously processed inbox mail for a rule save ({id}): {failure}");
			return Ok(ReplayCapture::Captured(None));
		}
	};
	let validity = snapshot.uid_validity;
	snapshot.uids.retain(|uid| processed.contains(&(validity, *uid)));
	Ok(ReplayCapture::Captured(Some(snapshot)))
}
