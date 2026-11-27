#[cfg(test)]
mod tests;

use std::{
	collections::BTreeMap,
	env, fmt,
	marker::PhantomData,
	num::NonZeroU32,
	sync::{Arc, OnceLock},
	time::Duration,
};

use reqwest::{Client, StatusCode, Url, redirect::Policy, retry};
use rustls_platform_verifier::BuilderVerifierExt;
use serde::{
	Deserialize, Deserializer, Serialize,
	de::{self, MapAccess, Visitor},
};
use tokio_rustls::rustls::{ClientConfig, crypto::ring};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
static DECIDER: OnceLock<Result<DecisionClient, Failure>> = OnceLock::new();

#[derive(Debug, Clone, Copy)]
pub(super) enum Failure {
	Configuration,
	Request,
	Timeout,
	Status(StatusCode),
	InvalidAnswer,
}

impl fmt::Display for Failure {
	fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
		match self {
			Self::Configuration => formatter.write_str("The AI decision service configuration is missing or invalid."),
			Self::Request => formatter.write_str("Could not send or receive an AI decision request."),
			Self::Timeout => formatter.write_str("The AI decision service did not respond in time."),
			Self::Status(status) => write!(formatter, "The AI decision service returned HTTP {}.", status.as_u16()),
			Self::InvalidAnswer => formatter.write_str("The AI decision service returned an invalid answer."),
		}
	}
}

impl std::error::Error for Failure {}

impl From<reqwest::Error> for Failure {
	fn from(error: reqwest::Error) -> Self {
		if error.is_timeout() {
			Self::Timeout
		} else {
			Self::Request
		}
	}
}

pub(super) struct DecisionClient {
	http: Client,
	url: Url,
}

impl DecisionClient {
	pub(super) fn configured() -> Result<&'static Self, Failure> {
		DECIDER.get_or_init(Self::from_env).as_ref().map_err(|failure| *failure)
	}

	fn from_env() -> Result<Self, Failure> {
		let url = env::var("AIMAP_DECIDER_URL").map_err(|_| Failure::Configuration)?;
		let timeout = match env::var("AIMAP_DECIDER_TIMEOUT_MS") {
			Ok(value) => Duration::from_millis(
				value
					.parse::<NonZeroU32>()
					.map_err(|_| Failure::Configuration)?
					.get()
					.into(),
			),
			Err(env::VarError::NotPresent) => REQUEST_TIMEOUT,
			Err(env::VarError::NotUnicode(_)) => return Err(Failure::Configuration),
		};
		Self::new(&url, timeout)
	}

	#[expect(clippy::too_many_lines, reason = "Configure one bounded private request client")]
	fn new(url: &str, timeout: Duration) -> Result<Self, Failure> {
		let url = Url::parse(url).map_err(|_| Failure::Configuration)?;
		if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
			return Err(Failure::Configuration);
		}
		let tls = ClientConfig::builder_with_provider(Arc::new(ring::default_provider()))
			.with_safe_default_protocol_versions()
			.and_then(|builder| builder.with_platform_verifier())
			.map_err(|_| Failure::Configuration)?
			.with_no_client_auth();
		let http = Client::builder()
			.tls_backend_preconfigured(tls)
			.redirect(Policy::none())
			.retry(retry::never())
			.timeout(timeout)
			.build()
			.map_err(|_| Failure::Configuration)?;
		Ok(Self { http, url })
	}

	pub(super) async fn probability(&self, state: &str, question: Question<'_>) -> Result<f64, Failure> {
		self.decide(state, &[question]).await.map(|answers| answers[0])
	}

	async fn decide(&self, state: &str, questions: &[Question<'_>]) -> Result<Vec<f64>, Failure> {
		let request = Request::new(state, questions);
		let response = self.http.post(self.url.clone()).json(&request).send().await?;
		if !response.status().is_success() {
			return Err(Failure::Status(response.status()));
		}
		request.probabilities(&read_body(response).await?)
	}
}

async fn read_body(mut response: reqwest::Response) -> Result<Vec<u8>, Failure> {
	let mut body = Vec::new();
	while let Some(chunk) = response.chunk().await? {
		if chunk.len() > MAX_RESPONSE_BYTES - body.len() {
			return Err(Failure::InvalidAnswer);
		}
		body.extend_from_slice(&chunk);
	}
	Ok(body)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase", tag = "type")]
pub(super) enum Question<'a> {
	Noul {
		instructions: &'a str,
	},
	Choice {
		instructions: &'a str,
		criteria: BTreeMap<&'a str, ()>,
		#[serde(skip)]
		checked_option: &'a str,
	},
}

#[derive(Serialize)]
struct Request<'a> {
	state: &'a str,
	questions: BTreeMap<String, &'a Question<'a>>,
}

#[derive(Deserialize)]
struct Response {
	#[serde(deserialize_with = "unique_keys")]
	answers: BTreeMap<String, Answer>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "type")]
enum Answer {
	Noul {
		noul: f64,
	},
	Choice {
		choice: String,
		confidence: f64,
		#[serde(deserialize_with = "unique_keys")]
		probabilities: BTreeMap<String, f64>,
	},
}

impl<'a> Request<'a> {
	fn new(state: &'a str, questions: &'a [Question<'a>]) -> Self {
		let questions = questions
			.iter()
			.enumerate()
			.map(|(index, question)| (index.to_string(), question));
		Self {
			state,
			questions: questions.collect(),
		}
	}

	fn probabilities(&self, body: &[u8]) -> Result<Vec<f64>, Failure> {
		let response: Response = serde_json::from_slice(body).map_err(|_| Failure::InvalidAnswer)?;
		if response.answers.len() != self.questions.len() {
			return Err(Failure::InvalidAnswer);
		}
		(0..self.questions.len())
			.map(|index| {
				let id = index.to_string();
				let answer = response.answers.get(&id).ok_or(Failure::InvalidAnswer)?;
				self.questions[&id].probability(answer)
			})
			.collect()
	}
}

impl Question<'_> {
	#[expect(
		clippy::too_many_lines,
		reason = "Check the expected type and extract the checked option's probability"
	)]
	fn probability(&self, answer: &Answer) -> Result<f64, Failure> {
		match (self, answer) {
			(Self::Noul { .. }, Answer::Noul { noul }) if valid_probability(noul) => Ok(*noul),
			(
				Self::Choice {
					criteria,
					checked_option,
					..
				},
				Answer::Choice {
					choice,
					confidence,
					probabilities,
				},
			) if valid_probability(confidence) && valid_distribution(criteria, probabilities, choice) => probabilities
				.get(*checked_option)
				.copied()
				.ok_or(Failure::InvalidAnswer),
			_ => Err(Failure::InvalidAnswer),
		}
	}
}

fn valid_probability(probability: &f64) -> bool {
	(0.0..=1.0).contains(probability)
}

fn valid_distribution(criteria: &BTreeMap<&str, ()>, probabilities: &BTreeMap<String, f64>, winner: &str) -> bool {
	let Some(winning_probability) = probabilities.get(winner) else {
		return false;
	};
	// Mapika rounds each returned probability to four decimal places before serializing it.
	let rounding_error = probabilities.len() as f64 * 0.00005 + 1e-12;
	criteria.len() == probabilities.len()
		&& probabilities.iter().all(|(option, value)| {
			criteria.contains_key(option.as_str()) && valid_probability(value) && value <= winning_probability
		}) && (probabilities.values().sum::<f64>() - 1.0).abs() <= rounding_error
}

struct Unique<T>(PhantomData<T>);

impl<'de, T: Deserialize<'de>> Visitor<'de> for Unique<T> {
	type Value = BTreeMap<String, T>;
	fn expecting(&self, description: &mut fmt::Formatter<'_>) -> fmt::Result {
		description.write_str("an object with unique IDs")
	}
	fn visit_map<M: MapAccess<'de>>(self, mut entries: M) -> Result<Self::Value, M::Error> {
		let mut values = BTreeMap::new();
		while let Some((key, value)) = entries.next_entry()? {
			if values.insert(key, value).is_some() {
				return Err(de::Error::custom("duplicate ID"));
			}
		}
		Ok(values)
	}
}

fn unique_keys<'de, D: Deserializer<'de>, T: Deserialize<'de>>(value: D) -> Result<BTreeMap<String, T>, D::Error> {
	value.deserialize_map(Unique(PhantomData))
}
