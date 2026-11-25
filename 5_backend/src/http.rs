use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use serde::Serialize;
use tower_http::services::ServeDir;

use crate::store::{ConnectionStore, SavedConnection};

pub(crate) fn router(store: ConnectionStore) -> Router {
	let frontend_root = concat!(env!("CARGO_MANIFEST_DIR"), "/../6_frontend");
	let api = Router::new()
		.route("/connections", get(list_connections))
		.fallback(StatusCode::NOT_FOUND)
		.with_state(store);
	Router::new()
		.nest("/api", api)
		.fallback_service(ServeDir::new(frontend_root))
}

async fn list_connections(
	State(store): State<ConnectionStore>,
) -> Result<Json<Vec<ConnectionResponse>>, (StatusCode, Json<ErrorResponse>)> {
	store
		.list()
		.await
		.map(|connections| Json(connections.into_iter().map(ConnectionResponse::from).collect()))
		.map_err(|error| {
			eprintln!("Could not read saved connections: {error}");
			let response = ErrorResponse {
				message: "Could not read saved connections.",
			};
			(StatusCode::INTERNAL_SERVER_ERROR, Json(response))
		})
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionResponse {
	id: String,
	display_name: String,
	server_address: String,
	port: u16,
	security: String,
	use_login: bool,
	#[serde(skip_serializing_if = "Option::is_none")]
	username: Option<String>,
	has_stored_password: bool,
	status: &'static str,
}

impl From<SavedConnection> for ConnectionResponse {
	fn from(connection: SavedConnection) -> Self {
		Self {
			id: connection.id,
			display_name: connection.display_name,
			server_address: connection.server_address,
			port: connection.port,
			security: connection.security,
			use_login: connection.username.is_some(),
			username: connection.username,
			has_stored_password: connection.has_stored_password,
			status: "notConnected",
		}
	}
}

#[derive(Serialize)]
struct ErrorResponse {
	message: &'static str,
}
