use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RecordedAction {
	pub(crate) rule_title: String,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub(crate) subject: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub(crate) sender_address: Option<String>,
	#[serde(flatten)]
	pub(crate) action: Action,
	pub(crate) outcome: ActionOutcome,
	#[serde(default)]
	pub(crate) dry_run: bool,
	pub(crate) determined_at: i64,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub(crate) reason: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub(crate) enum Action {
	MarkAsRead,
	Move { destination_folder: String },
}

impl Action {
	pub(crate) fn destination_folder(&self) -> Option<&str> {
		match self {
			Self::MarkAsRead => None,
			Self::Move { destination_folder } => Some(destination_folder),
		}
	}
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ActionOutcome {
	Performed,
	AlreadyDone,
	Failed,
	Skipped,
	WouldPerform,
}
