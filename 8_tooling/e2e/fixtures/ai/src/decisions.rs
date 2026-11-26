use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Mutex;
use std::time::SystemTime;

use futures_util::future::try_join_all;
use hyper::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tokio::sync::oneshot;

#[derive(Clone, Deserialize)]
#[serde(untagged)]
pub enum Decision {
	Failure(Failure),
	Boolean(bool),
	Probability(f64),
	Malformed { malformed: MalformedAnswer },
	Options(BTreeMap<String, f64>),
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum MalformedAnswer {
	Noul {
		noul: f64,
	},
	Choice {
		choice: String,
		confidence: f64,
		probabilities: BTreeMap<String, f64>,
	},
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Failure {
	CannotAnswer,
	Unavailable,
}

#[derive(Deserialize)]
#[serde(tag = "command", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
	Answer {
		marker: String,
		question: String,
		decision: Decision,
		expected_passage: Option<String>,
	},
	Hold {
		marker: String,
		question: String,
	},
	Pending {
		hold: u64,
	},
	Release {
		hold: u64,
		decision: Decision,
	},
	Observe {
		marker: String,
		question: String,
	},
	Errors,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Observation {
	count: usize,
	first_seen: Option<u128>,
	last_status: Option<u16>,
	passage_mismatches: usize,
}

#[derive(Default)]
struct Script {
	answer: Option<Decision>,
	expected_passage: Option<String>,
	hold: Option<u64>,
	observations: Observation,
}

enum Hold {
	Queued,
	Pending(oneshot::Sender<Decision>),
	Released(Decision),
}

#[derive(Default)]
pub struct Fixture {
	scripts: HashMap<String, HashMap<String, Script>>,
	holds: HashMap<u64, Hold>,
	next_hold: u64,
	errors: Vec<String>,
}

impl Fixture {
	fn script(&mut self, marker: String, question: String) -> &mut Script {
		self.scripts.entry(marker).or_default().entry(question).or_default()
	}

	pub fn command(&mut self, command: Command) -> Value {
		match command {
			Command::Answer {
				marker,
				question,
				decision,
				expected_passage,
			} => {
				let script = self.script(marker, question);
				script.answer = Some(decision);
				script.expected_passage = expected_passage;
				Value::Null
			}
			Command::Hold { marker, question } => {
				self.next_hold += 1;
				let id = self.next_hold;
				if let Some(old) = self.script(marker, question).hold.replace(id) {
					self.holds.remove(&old);
				}
				self.holds.insert(id, Hold::Queued);
				json!(id)
			}
			Command::Pending { hold } => {
				let pending = self.holds.get(&hold);
				json!(matches!(pending, Some(Hold::Pending(sender)) if !sender.is_closed()))
			}
			Command::Release { hold, decision } => {
				match self.holds.remove(&hold) {
					Some(Hold::Queued) => {
						self.holds.insert(hold, Hold::Released(decision));
					}
					Some(Hold::Pending(sender)) => {
						let _ = sender.send(decision);
					}
					Some(released @ Hold::Released(_)) => {
						self.holds.insert(hold, released);
					}
					None => {}
				}
				Value::Null
			}
			Command::Observe { marker, question } => {
				let observed = self
					.scripts
					.get(&marker)
					.and_then(|questions| questions.get(&question))
					.map(|script| &script.observations);
				json!(observed.unwrap_or(&Observation::default()))
			}
			Command::Errors => json!(self.errors),
		}
	}

	pub fn record_error(&mut self, detail: String) {
		self.errors.push(detail);
	}

	pub fn prepare(&mut self, payload: Value) -> Result<PreparedRequest, String> {
		let questions = payload["questions"]
			.as_object()
			.filter(|questions| !questions.is_empty())
			.ok_or("Expected a state with one or more System One questions")?;
		let state = normalized_value(&payload["state"]);
		let (marker, scripts) = exactly_one(
			self.scripts
				.iter_mut()
				.filter(|(marker, _)| state.contains(&normalize(marker))),
		)
		.ok_or("Expected exactly one scripted email marker in the submitted state")?;
		let matched = questions
			.iter()
			.map(|(id, question)| {
				let question = question.as_object().ok_or("Expected a typed decision question")?;
				let (_, instructions) = question
					.get_key_value("instructions")
					.ok_or_else(|| format!("Received a question with no instructions for {marker}"))?;
				let instructions = normalized_value(instructions);
				let name = exactly_one(scripts.keys().filter(|name| instructions.contains(&normalize(name))))
					.ok_or_else(|| format!("Received an unscripted or ambiguous question for {marker}"))?;
				Ok::<_, String>((id.clone(), name.clone(), question.clone()))
			})
			.collect::<Result<Vec<_>, _>>()?;

		let mut missing_passage = false;
		let received = SystemTime::UNIX_EPOCH.elapsed().unwrap().as_millis();
		for (_, name, _) in &matched {
			let script = scripts.get_mut(name).unwrap();
			script.observations.count += 1;
			script.observations.first_seen.get_or_insert(received);
			if script
				.expected_passage
				.as_ref()
				.is_some_and(|passage| !state.contains(&normalize(passage)))
			{
				script.observations.passage_mismatches += 1;
				missing_passage = true;
			}
		}

		let names = matched.iter().map(|(_, name, _)| name.clone()).collect();
		let work = if missing_passage {
			None
		} else {
			Some(
				matched
					.into_iter()
					.map(|(id, name, question)| {
						let script = scripts.get_mut(&name).unwrap();
						let reply = match script.hold.take().and_then(|hold| self.holds.remove_entry(&hold)) {
							Some((hold, Hold::Queued)) => {
								let (sender, receiver) = oneshot::channel();
								self.holds.insert(hold, Hold::Pending(sender));
								ScriptedReply::Waiting(receiver)
							}
							Some((_, Hold::Released(decision))) => ScriptedReply::Ready(decision),
							Some((_, Hold::Pending(_))) => unreachable!("a hold is consumed once"),
							None => script
								.answer
								.clone()
								.map_or(ScriptedReply::Missing, ScriptedReply::Ready),
						};
						(id, name, question, reply)
					})
					.collect(),
			)
		};
		Ok(PreparedRequest {
			marker: marker.clone(),
			names,
			work,
		})
	}
}

enum ScriptedReply {
	Ready(Decision),
	Waiting(oneshot::Receiver<Decision>),
	Missing,
}

type QuestionReply = (String, String, Map<String, Value>, ScriptedReply);

pub struct PreparedRequest {
	marker: String,
	names: Vec<String>,
	work: Option<Vec<QuestionReply>>,
}

impl PreparedRequest {
	pub async fn reply(self, fixture: &Mutex<Fixture>) -> Result<(StatusCode, Value), String> {
		let result = match self.work {
			Some(work) => answer_questions(work).await,
			None => Ok((
				StatusCode::UNPROCESSABLE_ENTITY,
				json!({
					"detail": "The submitted state omitted the expected body passage"
				}),
			)),
		};
		let status = result.as_ref().map_or(StatusCode::BAD_REQUEST, |(status, _)| *status);
		let mut fixture = fixture.lock().unwrap();
		for name in self.names {
			fixture
				.scripts
				.get_mut(&self.marker)
				.unwrap()
				.get_mut(&name)
				.unwrap()
				.observations
				.last_status = Some(status.as_u16());
		}
		result
	}
}

enum Answer {
	Success(Value),
	Failure(Failure),
}

async fn answer_questions(work: Vec<QuestionReply>) -> Result<(StatusCode, Value), String> {
	let answers = try_join_all(work.into_iter().map(|(id, name, question, reply)| async move {
		let decision = match reply {
			ScriptedReply::Ready(decision) => decision,
			ScriptedReply::Waiting(receiver) => receiver.await.map_err(|_| "The held reply was dropped")?,
			ScriptedReply::Missing => return Err(format!("No reply arranged for {name}")),
		};
		Ok((id, format_answer(&question, decision)?))
	}))
	.await?;
	if answers
		.iter()
		.any(|(_, answer)| matches!(answer, Answer::Failure(Failure::Unavailable)))
	{
		return Ok((
			StatusCode::SERVICE_UNAVAILABLE,
			json!({"detail": "Decision service unavailable"}),
		));
	}
	if answers
		.iter()
		.any(|(_, answer)| matches!(answer, Answer::Failure(Failure::CannotAnswer)))
	{
		return Ok((
			StatusCode::UNPROCESSABLE_ENTITY,
			json!({"detail": "Unable to supply a decision for this request"}),
		));
	}
	let answers = answers
		.into_iter()
		.filter_map(|(id, answer)| match answer {
			Answer::Success(value) => Some((id, value)),
			Answer::Failure(_) => None,
		})
		.collect::<Map<String, Value>>();
	Ok((
		StatusCode::OK,
		json!({
			"model": "decider-4b-v2.1", "answers": answers,
			"usage": {"input_tokens": 1, "output_tokens": 0}
		}),
	))
}

fn format_answer(question: &Map<String, Value>, decision: Decision) -> Result<Answer, String> {
	let kind = question.get("type").and_then(Value::as_str);
	match decision {
		Decision::Failure(failure) => Ok(Answer::Failure(failure)),
		Decision::Boolean(value) => noul(kind, u8::from(value).into()),
		Decision::Probability(value) => noul(kind, value),
		Decision::Malformed { malformed } => {
			if !matches!(
				(kind, &malformed),
				(Some("noul"), MalformedAnswer::Noul { .. }) | (Some("choice"), MalformedAnswer::Choice { .. })
			) {
				return Err("Expected a question matching the scripted malformed reply".into());
			}
			Ok(Answer::Success(json!(malformed)))
		}
		Decision::Options(options) => {
			if kind != Some("choice") {
				return Err("Expected a choice question".into());
			}
			let criteria = question
				.get("criteria")
				.and_then(Value::as_object)
				.ok_or("Expected named criteria for a choice question")?;
			choice(criteria, &options)
		}
	}
}

fn noul(kind: Option<&str>, probability: f64) -> Result<Answer, String> {
	if kind != Some("noul") || !(0.0..=1.0).contains(&probability) {
		return Err("Expected a noul question and a probability in [0, 1]".into());
	}
	Ok(Answer::Success(json!({"type": "noul", "noul": probability})))
}

fn choice(criteria: &Map<String, Value>, scripted: &BTreeMap<String, f64>) -> Result<Answer, String> {
	if scripted.len() < 2 || scripted.len() != criteria.len() {
		return Err("The number of requested choices differs from the scripted options".into());
	}
	if scripted.values().any(|value| !(0.0..=1.0).contains(value))
		|| (scripted.values().sum::<f64>() - 1.0).abs() > 1e-8
	{
		return Err("A scripted choice distribution must sum to 1".into());
	}

	let mut used = HashSet::new();
	let mut probabilities = Map::new();
	let mut winner = None;
	for (id, description) in criteria {
		let label = scripted.get_key_value(id).map(|(label, _)| label).or_else(|| {
			let description = normalized_value(description);
			exactly_one(scripted.keys().filter(|label| description.contains(&normalize(label))))
		});
		let label = label
			.filter(|label| used.insert(*label))
			.ok_or_else(|| format!("Could not identify a unique scripted option for criterion {id}"))?;
		let probability = scripted[label];
		probabilities.insert(id.clone(), json!(rounded_probability(probability)));
		if winner.is_none_or(|(_, best)| probability > best) {
			winner = Some((id, probability));
		}
	}
	let (id, probability) = winner.unwrap();
	let options = probabilities.len() as f64;
	Ok(Answer::Success(json!({
		"type": "choice", "choice": id, "probabilities": probabilities,
		"confidence": rounded_probability((options * probability - 1.0) / (options - 1.0))
	})))
}

fn rounded_probability(probability: f64) -> f64 {
	format!("{probability:.4}")
		.parse()
		.expect("a rounded finite probability")
}

fn exactly_one<T>(mut matches: impl Iterator<Item = T>) -> Option<T> {
	let first = matches.next()?;
	matches.next().is_none().then_some(first)
}

fn normalized_value(value: &Value) -> String {
	match value.as_str() {
		Some(text) => normalize(text),
		None => normalize(&value.to_string()),
	}
}

fn normalize(text: &str) -> String {
	text.split_whitespace().collect::<Vec<_>>().join(" ")
}
