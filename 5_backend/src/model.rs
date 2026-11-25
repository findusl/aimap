use std::{borrow::Cow, net::IpAddr};

use crate::imap::{self, Security};

pub(crate) struct ConnectionSettings {
	pub(crate) display_name: String,
	pub(crate) mailbox: MailboxSettings,
}

#[derive(PartialEq, Eq)]
pub(crate) struct MailboxSettings {
	pub(crate) server_address: String,
	pub(crate) port: u16,
	pub(crate) security: Security,
	pub(crate) credentials: Option<Credentials>,
}

#[derive(PartialEq, Eq)]
pub(crate) struct Credentials {
	pub(crate) username: String,
	pub(crate) password: String,
}

pub(crate) struct ConnectionDraft {
	pub(crate) display_name: String,
	pub(crate) server_address: String,
	pub(crate) port: u16,
	pub(crate) security: Security,
	pub(crate) credentials: Option<DraftCredentials>,
}

pub(crate) struct DraftCredentials {
	pub(crate) username: String,
	pub(crate) password: Option<String>,
}

pub(crate) struct MissingPassword;

impl ConnectionDraft {
	pub(crate) fn resolve(self, stored_password: Option<&str>) -> Result<ConnectionSettings, MissingPassword> {
		let credentials = self
			.credentials
			.map(|draft| draft.resolve(stored_password))
			.transpose()?;
		Ok(ConnectionSettings {
			display_name: self.display_name,
			mailbox: MailboxSettings {
				server_address: self.server_address,
				port: self.port,
				security: self.security,
				credentials,
			},
		})
	}
}

impl DraftCredentials {
	fn resolve(self, stored_password: Option<&str>) -> Result<Credentials, MissingPassword> {
		Ok(Credentials {
			username: self.username,
			password: self
				.password
				.or_else(|| stored_password.map(str::to_owned))
				.ok_or(MissingPassword)?,
		})
	}
}

impl MailboxSettings {
	pub(crate) fn same_target(&self, other: &Self) -> bool {
		self.imap_host() == other.imap_host()
			&& self.port == other.port
			&& self.security == other.security
			&& self.credentials.as_ref().map(|credentials| &credentials.username)
				== other.credentials.as_ref().map(|credentials| &credentials.username)
	}

	pub(crate) fn password(&self) -> Option<&str> {
		self.credentials
			.as_ref()
			.map(|credentials| credentials.password.as_str())
	}

	pub(crate) fn imap_host(&self) -> Cow<'_, str> {
		normalize_host(&self.server_address).unwrap_or(Cow::Borrowed(&self.server_address))
	}

	pub(crate) fn imap_settings<'a>(&'a self, host: &'a str) -> imap::Settings<'a> {
		imap::Settings {
			host,
			port: self.port,
			security: self.security,
			credentials: self.credentials.as_ref().map(|credentials| imap::Credentials {
				username: &credentials.username,
				password: &credentials.password,
			}),
		}
	}

	pub(crate) async fn test(&self) -> Result<(), imap::Failure> {
		imap::test(&self.imap_settings(&self.imap_host())).await
	}
}

pub(crate) fn normalize_host(host: &str) -> Option<Cow<'_, str>> {
	if let Some(ipv6) = host.strip_prefix('[').and_then(|host| host.strip_suffix(']')) {
		return ipv6.parse::<std::net::Ipv6Addr>().ok().map(|_| Cow::Borrowed(ipv6));
	}
	if host.parse::<IpAddr>().is_ok() {
		return Some(Cow::Borrowed(host));
	}
	let ascii = idna::domain_to_ascii_strict(host).ok()?;
	let hostname = ascii.strip_suffix('.').unwrap_or(&ascii);
	hostname.split('.').all(valid_dns_label).then_some(Cow::Owned(ascii))
}

fn valid_dns_label(label: &str) -> bool {
	!label.is_empty()
		&& label.len() <= 63
		&& !label.starts_with('-')
		&& !label.ends_with('-')
		&& label.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

impl Security {
	pub(crate) fn from_code(code: &str) -> Option<Self> {
		match code {
			"implicitTls" => Some(Self::ImplicitTls),
			"startTls" => Some(Self::StartTls),
			"unencrypted" => Some(Self::Unencrypted),
			_ => None,
		}
	}

	pub(crate) fn code(self) -> &'static str {
		match self {
			Self::ImplicitTls => "implicitTls",
			Self::StartTls => "startTls",
			Self::Unencrypted => "unencrypted",
		}
	}
}

pub(crate) struct SavedConnection {
	pub(crate) id: String,
	pub(crate) display_name: String,
	pub(crate) server_address: String,
	pub(crate) port: u16,
	pub(crate) security: Security,
	pub(crate) username: Option<String>,
	pub(crate) state: State,
	pub(crate) start_failure: Option<StartFailure>,
}

impl SavedConnection {
	pub(crate) fn into_settings(self, password: Option<String>) -> ConnectionSettings {
		ConnectionSettings {
			display_name: self.display_name,
			mailbox: MailboxSettings {
				server_address: self.server_address,
				port: self.port,
				security: self.security,
				credentials: self
					.username
					.zip(password)
					.map(|(username, password)| Credentials { username, password }),
			},
		}
	}
}

pub(crate) struct StartFailure {
	pub(crate) code: String,
	pub(crate) message: String,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum State {
	Stopped,
	Starting,
	Failed,
	Connected,
	Reconnecting,
}

impl State {
	pub(crate) fn needs_worker(self) -> bool {
		self.enabled() || self == Self::Starting
	}

	pub(crate) fn enabled(self) -> bool {
		matches!(self, Self::Connected | Self::Reconnecting)
	}

	pub(crate) fn code(self) -> &'static str {
		match self {
			Self::Stopped => "stopped",
			Self::Starting => "starting",
			Self::Failed => "failed",
			Self::Connected => "connected",
			Self::Reconnecting => "reconnecting",
		}
	}

	pub(crate) fn from_code(code: &str) -> Option<Self> {
		match code {
			"stopped" => Some(Self::Stopped),
			"starting" => Some(Self::Starting),
			"failed" => Some(Self::Failed),
			"connected" => Some(Self::Connected),
			"reconnecting" => Some(Self::Reconnecting),
			_ => None,
		}
	}

	pub(crate) fn status(self) -> &'static str {
		match self {
			Self::Connected => "connected",
			Self::Reconnecting => "reconnecting",
			_ => "notConnected",
		}
	}
}
