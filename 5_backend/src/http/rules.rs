mod input;

use axum::{
	Json, Router,
	extract::{Path, Query, State},
	http::{StatusCode, header},
	response::{IntoResponse, Response},
	routing::{get, post, put},
};
use serde::Deserialize;

use crate::{
	imap,
	model::MailboxSettings,
	rules::{INBOX_CHECK_FAILED, ReplayCapture, RuleSave, RuleSaveStatus, SavedRule, capture_rule_replay},
	store::{ConnectionStore, RuleStoreError, SubmittedRuleSave},
};

use super::{
	ApiError,
	input::{Issue, Payload},
};

pub(super) fn routes(store: ConnectionStore) -> Router {
	Router::new()
		.route("/rule-regex-validation", post(validate_regex))
		.route("/connections/{id}/folders", get(suggest_folders))
		.route("/connections/{id}/rules", get(list_rules).post(create_rule))
		.route("/connections/{id}/rules/{rule_id}", post(edit_rule).delete(delete_rule))
		.route("/connections/{id}/rules/{rule_id}/position", put(move_rule))
		.route("/connections/{id}/rule-saves/{save_id}", get(rule_save_status))
		.with_state(store)
}

async fn validate_regex(payload: Payload) -> Result<StatusCode, ApiError> {
	tokio::task::spawn_blocking(move || input::rule_regex(payload))
		.await
		.map_err(|_| internal_error())?
		.map_err(invalid_rule)?;
	Ok(StatusCode::NO_CONTENT)
}

async fn list_rules(
	State(store): State<ConnectionStore>,
	Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
	let rules: Vec<SavedRule> = store.list_rules(&id).await.map_err(save_error)?;
	Ok(([(header::CACHE_CONTROL, "no-store")], Json(rules)))
}

async fn create_rule(
	State(store): State<ConnectionStore>,
	Path(id): Path<String>,
	payload: Payload,
) -> Result<Response, ApiError> {
	let save = input::rule_save(payload, None).map_err(invalid_rule)?;
	submit(store, id, save, StatusCode::CREATED).await
}

async fn edit_rule(
	State(store): State<ConnectionStore>,
	Path((id, rule_id)): Path<(String, String)>,
	payload: Payload,
) -> Result<Response, ApiError> {
	let save = input::rule_save(payload, Some(rule_id)).map_err(invalid_rule)?;
	submit(store, id, save, StatusCode::OK).await
}

async fn submit(store: ConnectionStore, id: String, save: RuleSave, saved: StatusCode) -> Result<Response, ApiError> {
	let result = tokio::spawn(submit_rule_save(store, id.clone(), save))
		.await
		.map_err(|_| internal_error())?
		.map_err(save_error)?;
	match result {
		SubmittedRuleSave::Saved(rule) => Ok((saved, Json(rule)).into_response()),
		SubmittedRuleSave::Queued(save_id) => {
			let location = format!("/api/connections/{id}/rule-saves/{save_id}");
			Ok((StatusCode::ACCEPTED, [(header::LOCATION, location)]).into_response())
		}
		SubmittedRuleSave::NeedsReplayCapture(_) => Err(internal_error()),
	}
}

async fn submit_rule_save(
	store: ConnectionStore,
	id: String,
	save: RuleSave,
) -> Result<SubmittedRuleSave, RuleStoreError> {
	let first = store.submit_rule_save(id.clone(), save, ReplayCapture::Needed).await?;
	let SubmittedRuleSave::NeedsReplayCapture(save) = first else {
		return Ok(first);
	};
	let replay = capture_rule_replay(&store, &id).await?;
	store.submit_rule_save(id, save, replay).await
}

async fn saved_mailbox(store: &ConnectionStore, id: &str) -> Result<MailboxSettings, RuleStoreError> {
	let (settings, _) = store.settings(id).await?.ok_or(RuleStoreError::ConnectionNotFound)?;
	Ok(settings.mailbox)
}

async fn delete_rule(
	State(store): State<ConnectionStore>,
	Path((id, rule_id)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
	store.delete_rule(id, rule_id).await.map_err(save_error)?;
	Ok(StatusCode::NO_CONTENT)
}

async fn move_rule(
	State(store): State<ConnectionStore>,
	Path((id, rule_id)): Path<(String, String)>,
	payload: Payload,
) -> Result<StatusCode, ApiError> {
	let position = input::rule_position(payload).map_err(invalid_rule)?;
	store.move_rule(id, rule_id, position).await.map_err(move_error)?;
	Ok(StatusCode::NO_CONTENT)
}

async fn rule_save_status(
	State(store): State<ConnectionStore>,
	Path((id, save_id)): Path<(String, String)>,
) -> Result<impl IntoResponse, ApiError> {
	let result: RuleSaveStatus = store.rule_save_status(id, save_id).await.map_err(save_error)?;
	Ok(([(header::CACHE_CONTROL, "no-store")], Json(result)))
}

#[derive(Deserialize)]
struct FolderQuery {
	query: String,
}

async fn suggest_folders(
	State(store): State<ConnectionStore>,
	Path(id): Path<String>,
	Query(query): Query<FolderQuery>,
) -> Result<impl IntoResponse, ApiError> {
	let mailbox = saved_mailbox(&store, &id).await.map_err(save_error)?;
	let mut folders = imap::list_folders(&mailbox.imap_settings(&mailbox.imap_host()))
		.await
		.map_err(|failure| ApiError::message(StatusCode::SERVICE_UNAVAILABLE, failure.message()))?;
	let query = query.query.to_lowercase();
	folders.retain(|folder| folder.to_lowercase().contains(&query));
	folders.sort_unstable();
	folders.dedup();
	Ok(([(header::CACHE_CONTROL, "no-store")], Json(folders)))
}

fn save_error(error: RuleStoreError) -> ApiError {
	match error {
		RuleStoreError::InvalidPosition => invalid_rule(Issue::new(
			"/rule/position",
			"Choose a position in the resulting rule list.",
		)),
		RuleStoreError::ReorderUnavailable => {
			invalid_rule(Issue::new("/position", "Add at least two rules to reorder them."))
		}
		RuleStoreError::ConnectionNotFound => ApiError::message(StatusCode::NOT_FOUND, "Connection not found."),
		RuleStoreError::RuleNotFound => ApiError::message(StatusCode::NOT_FOUND, "Rule not found."),
		RuleStoreError::SaveNotFound => ApiError::message(StatusCode::NOT_FOUND, "Rule save not found."),
		RuleStoreError::ReplayUnavailable => ApiError::message(StatusCode::SERVICE_UNAVAILABLE, INBOX_CHECK_FAILED),
		RuleStoreError::Internal => internal_error(),
	}
}

fn move_error(error: RuleStoreError) -> ApiError {
	match error {
		RuleStoreError::InvalidPosition => {
			invalid_rule(Issue::new("/position", "Choose a position in the resulting rule list."))
		}
		_ => save_error(error),
	}
}

fn invalid_rule(issue: Issue) -> ApiError {
	let mut error = ApiError::message(StatusCode::UNPROCESSABLE_ENTITY, "Correct the rule settings.");
	error.body.issues.push(issue);
	error
}

fn internal_error() -> ApiError {
	eprintln!("Could not complete a saved rule operation.");
	ApiError::message(
		StatusCode::INTERNAL_SERVER_ERROR,
		"Could not complete the rule operation.",
	)
}
