mod input;
mod rules;

use axum::{
	Json, Router,
	extract::{Path, State},
	http::{StatusCode, header},
	response::{IntoResponse, Response},
	routing::{get, post, put},
};
use serde::Serialize;
use tower_http::services::ServeDir;

use crate::{
	imap,
	model::{SavedConnection, StartFailure},
	store::ConnectionStore,
	supervisor::{ActionError, Connections, complete_mutation},
};

use self::input::{Issue, Payload};

pub(crate) fn router(connections: Connections, store: ConnectionStore) -> Router {
	let frontend_root = concat!(env!("CARGO_MANIFEST_DIR"), "/../6_frontend");
	let api = Router::new()
		.route("/connections", get(list_connections).post(create_connection))
		.route("/connections/{id}", put(update_connection).delete(delete_connection))
		.route("/connections/{id}/activity", put(set_connection_activity))
		.route("/connections/{id}/dry-run", put(set_connection_dry_run))
		.route(
			"/connections/{id}/dry-run/reprocess",
			post(reprocess_connection_dry_run),
		)
		.route("/connections/{id}/test", post(test_edited_connection))
		.route("/connection-tests", post(test_new_connection))
		.with_state(connections)
		.merge(
			Router::new()
				.route("/connections/{id}/action-history", get(list_action_history))
				.with_state(store.clone()),
		)
		.merge(rules::routes(store))
		.fallback(StatusCode::NOT_FOUND);
	Router::new()
		.nest("/api", api)
		.fallback_service(ServeDir::new(frontend_root))
}

async fn list_action_history(
	State(store): State<ConnectionStore>,
	Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
	let actions = store
		.action_history(id)
		.await
		.map_err(|_| ApiError::message(StatusCode::INTERNAL_SERVER_ERROR, "Could not load the action history."))?
		.ok_or(ActionError::NotFound)?;
	Ok(([(header::CACHE_CONTROL, "no-store")], Json(actions)))
}

async fn list_connections(State(connections): State<Connections>) -> Result<impl IntoResponse, ApiError> {
	let body: Vec<_> = connections
		.list()
		.await?
		.into_iter()
		.map(ConnectionResponse::from)
		.collect();
	Ok(([(header::CACHE_CONTROL, "no-store")], Json(body)))
}

async fn create_connection(
	State(connections): State<Connections>,
	payload: Payload,
) -> Result<(StatusCode, Json<ConnectionResponse>), ApiError> {
	let draft = input::connection_draft(payload)?;
	let saved = complete_mutation(async move { connections.create(draft).await }).await?;
	Ok((StatusCode::CREATED, Json(saved.into())))
}

async fn update_connection(
	State(connections): State<Connections>,
	Path(id): Path<String>,
	payload: Payload,
) -> Result<Json<ConnectionResponse>, ApiError> {
	let draft = input::connection_draft(payload)?;
	let saved = complete_mutation(async move { connections.update(id, draft).await }).await?;
	Ok(Json(saved.into()))
}

async fn set_connection_activity(
	State(connections): State<Connections>,
	Path(id): Path<String>,
	payload: Payload,
) -> Result<Json<ConnectionResponse>, ApiError> {
	let active = input::connection_activity(payload)?;
	let saved = complete_mutation(async move { connections.set_active(&id, active).await }).await?;
	Ok(Json(saved.into()))
}

async fn delete_connection(
	State(connections): State<Connections>,
	Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
	complete_mutation(async move { connections.delete(id).await }).await?;
	Ok(StatusCode::NO_CONTENT)
}

async fn set_connection_dry_run(
	State(connections): State<Connections>,
	Path(id): Path<String>,
	payload: Payload,
) -> Result<Json<ConnectionResponse>, ApiError> {
	let enabled = input::dry_run_setting(payload)?;
	let saved = complete_mutation(async move { connections.set_dry_run(&id, enabled).await })
		.await
		.map_err(dry_run_error)?;
	Ok(Json(saved.into()))
}

async fn reprocess_connection_dry_run(
	State(connections): State<Connections>,
	Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
	complete_mutation(async move { connections.reprocess_dry_run(&id).await })
		.await
		.map_err(dry_run_error)?;
	Ok(StatusCode::ACCEPTED)
}

fn dry_run_error(error: ActionError) -> ApiError {
	match error {
		ActionError::Internal => {
			eprintln!("Could not save the IMAP connection's dry-run request.");
			ApiError::message(
				StatusCode::SERVICE_UNAVAILABLE,
				"Could not save the dry-run request. Try again.",
			)
		}
		_ => error.into(),
	}
}

async fn test_new_connection(payload: Payload) -> Result<Json<TestResponse>, ApiError> {
	let draft = input::connection_draft(payload)?;
	let settings = draft.resolve(None).map_err(ActionError::from)?;
	Ok(Json(settings.mailbox.test().await.into()))
}

async fn test_edited_connection(
	State(connections): State<Connections>,
	Path(id): Path<String>,
	payload: Payload,
) -> Result<Json<TestResponse>, ApiError> {
	let draft = input::connection_draft(payload)?;
	Ok(Json(connections.test_saved(&id, draft).await?.into()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionResponse {
	id: String,
	display_name: String,
	server_address: String,
	port: u16,
	security: &'static str,
	use_login: bool,
	#[serde(skip_serializing_if = "Option::is_none")]
	username: Option<String>,
	has_stored_password: bool,
	status: &'static str,
	dry_run: bool,
	#[serde(skip_serializing_if = "Option::is_none")]
	start_failure: Option<FailureResponse>,
}

impl From<SavedConnection> for ConnectionResponse {
	fn from(connection: SavedConnection) -> Self {
		let use_login = connection.username.is_some();
		Self {
			id: connection.id,
			display_name: connection.display_name,
			server_address: connection.server_address,
			port: connection.port,
			security: connection.security.code(),
			use_login,
			username: connection.username,
			has_stored_password: use_login,
			status: connection.state.status(),
			dry_run: connection.preview_revision.is_some(),
			start_failure: connection.start_failure.map(FailureResponse::from),
		}
	}
}

#[derive(Serialize)]
struct FailureResponse {
	code: String,
	message: String,
}

impl From<StartFailure> for FailureResponse {
	fn from(failure: StartFailure) -> Self {
		Self {
			code: failure.code,
			message: failure.message,
		}
	}
}

#[derive(Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
enum TestResponse {
	Passed,
	Failed { failure: FailureResponse },
}

impl From<Result<(), imap::Failure>> for TestResponse {
	fn from(result: Result<(), imap::Failure>) -> Self {
		match result {
			Ok(()) => Self::Passed,
			Err(failure) => Self::Failed {
				failure: FailureResponse {
					code: failure.code().to_owned(),
					message: failure.message().to_owned(),
				},
			},
		}
	}
}

struct ApiError {
	status: StatusCode,
	body: ErrorResponse,
}

#[derive(Serialize)]
struct ErrorResponse {
	message: &'static str,
	#[serde(skip_serializing_if = "Vec::is_empty")]
	issues: Vec<Issue>,
}

impl ApiError {
	fn message(status: StatusCode, message: &'static str) -> Self {
		Self {
			status,
			body: ErrorResponse {
				message,
				issues: Vec::new(),
			},
		}
	}
}

impl From<Issue> for ApiError {
	fn from(issue: Issue) -> Self {
		let mut error = Self::message(StatusCode::UNPROCESSABLE_ENTITY, "Correct the connection settings.");
		error.body.issues.push(issue);
		error
	}
}

impl From<ActionError> for ApiError {
	fn from(error: ActionError) -> Self {
		match error {
			ActionError::NotFound => Self::message(StatusCode::NOT_FOUND, "Connection not found."),
			ActionError::DryRunDisabled => Self::message(StatusCode::CONFLICT, "Turn on dry run before reprocessing."),
			ActionError::MissingPassword => Issue::new("/password", "Enter a password.").into(),
			ActionError::Internal => {
				eprintln!("Could not complete a saved connection operation.");
				Self::message(
					StatusCode::INTERNAL_SERVER_ERROR,
					"Could not complete the connection operation.",
				)
			}
		}
	}
}

impl IntoResponse for ApiError {
	fn into_response(self) -> Response {
		(self.status, Json(self.body)).into_response()
	}
}
