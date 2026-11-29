use axum::{Json, extract::rejection::JsonRejection};
use serde::Serialize;
use serde_json::{Map, Value};

use crate::{
	imap::Security,
	model::{ConnectionDraft, DraftCredentials, normalize_host},
};

pub(super) type Payload = Result<Json<Value>, JsonRejection>;
type Object = Map<String, Value>;

#[derive(Serialize)]
pub(super) struct Issue {
	path: String,
	message: &'static str,
}

impl Issue {
	pub(super) fn new(path: impl Into<String>, message: &'static str) -> Self {
		Self {
			path: path.into(),
			message,
		}
	}
}

const SETTINGS_FIELDS: [&str; 7] = [
	"displayName",
	"serverAddress",
	"port",
	"security",
	"useLogin",
	"username",
	"password",
];

pub(super) fn connection_draft(payload: Payload) -> Result<ConnectionDraft, Issue> {
	let object = allowed_object(payload, &SETTINGS_FIELDS)?;
	Ok(ConnectionDraft {
		display_name: required_text(&object, "/displayName", "Enter a display name.")?,
		server_address: server_address(&object)?,
		port: port(&object)?,
		security: security(&object)?,
		credentials: credentials(&object)?,
	})
}

pub(super) fn connection_activity(payload: Payload) -> Result<bool, Issue> {
	let object = allowed_object(payload, &["active"])?;
	object.get("active").and_then(Value::as_bool).ok_or(Issue::new(
		"/active",
		"Specify whether the connection should be active.",
	))
}

pub(super) fn dry_run_setting(payload: Payload) -> Result<bool, Issue> {
	let object = allowed_object(payload, &["enabled"])?;
	object
		.get("enabled")
		.and_then(Value::as_bool)
		.ok_or(Issue::new("/enabled", "Specify whether dry run should be enabled."))
}

fn allowed_object(payload: Payload, fields: &[&str]) -> Result<Object, Issue> {
	let Ok(Json(Value::Object(object))) = payload else {
		return Err(Issue::new("", "Send a JSON object."));
	};
	if object.keys().any(|key| !fields.contains(&key.as_str())) {
		return Err(Issue::new("", "Remove unrecognized fields."));
	}
	Ok(object)
}

fn server_address(object: &Object) -> Result<String, Issue> {
	let address = required_text(object, "/serverAddress", "Enter a server address.")?;
	if normalize_host(&address).is_some() {
		return Ok(address);
	}
	Err(Issue::new("/serverAddress", "Enter a hostname or IP address."))
}

fn port(object: &Object) -> Result<u16, Issue> {
	object
		.get("port")
		.and_then(Value::as_f64)
		.filter(|port| port.fract() == 0.0 && (1.0..=65535.0).contains(port))
		.map(|port| port as u16)
		.ok_or(Issue::new("/port", "Enter a whole number from 1 to 65535."))
}

fn security(object: &Object) -> Result<Security, Issue> {
	object
		.get("security")
		.and_then(Value::as_str)
		.and_then(Security::from_code)
		.ok_or(Issue::new("/security", "Choose a connection security option."))
}

fn credentials(object: &Object) -> Result<Option<DraftCredentials>, Issue> {
	match object.get("useLogin").and_then(Value::as_bool) {
		Some(true) => read_login(object).map(Some),
		Some(false) => {
			if object.contains_key("username") {
				return Err(Issue::new("/username", "Remove the username when login is disabled."));
			}
			if object.contains_key("password") {
				return Err(Issue::new("/password", "Remove the password when login is disabled."));
			}
			Ok(None)
		}
		None => Err(Issue::new("/useLogin", "Specify whether to use login.")),
	}
}

fn read_login(object: &Object) -> Result<DraftCredentials, Issue> {
	let username = required_string(object, "/username", "Enter a username.")?.to_owned();
	let password = object
		.contains_key("password")
		.then(|| required_string(object, "/password", "Enter a password.").map(str::to_owned))
		.transpose()?;
	Ok(DraftCredentials { username, password })
}

fn required_text(object: &Object, path: &'static str, message: &'static str) -> Result<String, Issue> {
	let text = required_string(object, path, message)?;
	if text.trim().is_empty() {
		return Err(Issue::new(path, message));
	}
	Ok(text.to_owned())
}

fn required_string<'a>(object: &'a Object, path: &'static str, message: &'static str) -> Result<&'a str, Issue> {
	object
		.get(&path[1..])
		.and_then(Value::as_str)
		.filter(|text| !text.is_empty() && !text.contains('\0'))
		.ok_or(Issue::new(path, message))
}
