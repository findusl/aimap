use std::collections::HashSet;

use axum::Json;
use regex::Regex;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value};

use crate::rules::{Actions, Comparison, Condition, Filter, RuleDefinition, RuleSave};

use super::super::input::{Issue, Payload};

const RULE_FIELDS: &[&str] = &[
	"title",
	"position",
	"continueAfterMatch",
	"match",
	"conditions",
	"actions",
];
const MULTIPLE_CHOICE_FIELDS: &[&str] = &[
	"kind",
	"negated",
	"question",
	"minimumConfidencePercent",
	"options",
	"checkedOption",
];

pub(super) fn rule_save(payload: Payload, target_rule_id: Option<String>) -> Result<RuleSave, Issue> {
	let Json(value) = payload.map_err(|_| Issue::new("", "Send a JSON object."))?;
	let input = Input::new(&value, "")?;
	input.allow(&["rule", "applyToExistingInboxMail"])?;
	Ok(RuleSave {
		target_rule_id,
		rule: rule_definition(&input.object("rule")?)?,
		apply_to_existing_inbox_mail: input.optional_bool("applyToExistingInboxMail")?,
	})
}

pub(super) fn rule_position(payload: Payload) -> Result<usize, Issue> {
	let Json(value) = payload.map_err(|_| Issue::new("", "Send a JSON object."))?;
	let input = Input::new(&value, "")?;
	input.allow(&["position"])?;
	input.position()
}

pub(super) fn rule_regex(payload: Payload) -> Result<(), Issue> {
	let Json(value) = payload.map_err(|_| Issue::new("", "Send a JSON object."))?;
	let input = Input::new(&value, "")?;
	input.allow(&["value"])?;
	let value = input.nonempty("value", "Enter a comparison value.")?;
	validate_regex(&input, &value)
}

fn rule_definition(input: &Input<'_>) -> Result<RuleDefinition, Issue> {
	input.allow(RULE_FIELDS)?;
	Ok(RuleDefinition {
		position: input.position()?,
		filter: Filter {
			title: input.nonblank("title", "Enter a title.")?,
			continue_after_match: input.field("continueAfterMatch", "Specify whether to continue after a match.")?,
			match_mode: input.field("match", "Choose whether all or any conditions must match.")?,
			conditions: conditions(input)?,
			actions: actions(&input.object("actions")?)?,
		},
	})
}

fn conditions(input: &Input<'_>) -> Result<Vec<Condition>, Issue> {
	let list = input
		.get("conditions")
		.and_then(Value::as_array)
		.filter(|list| !list.is_empty())
		.ok_or_else(|| input.issue("conditions", "Add at least one condition."))?;
	let path = input.path("conditions");
	list.iter()
		.enumerate()
		.map(|(index, value)| condition(&Input::new(value, format!("{path}/{index}"))?))
		.collect()
}

fn condition(input: &Input<'_>) -> Result<Condition, Issue> {
	let negated = input.optional_bool("negated")?;
	match input.get("kind").and_then(Value::as_str) {
		Some("text") => text(input, negated),
		Some("trueOrFalse") => true_or_false(input, negated),
		Some("multipleChoice") => multiple_choice(input, negated),
		Some(kind @ ("all" | "any")) => group(input, kind, negated),
		_ => Err(input.issue("kind", "Choose a condition type.")),
	}
}

fn group(input: &Input<'_>, kind: &str, negated: bool) -> Result<Condition, Issue> {
	input.allow(&["kind", "negated", "conditions"])?;
	let conditions = conditions(input)?;
	if kind == "all" {
		Ok(Condition::All { negated, conditions })
	} else {
		Ok(Condition::Any { negated, conditions })
	}
}

fn text(input: &Input<'_>, negated: bool) -> Result<Condition, Issue> {
	input.allow(&["kind", "negated", "field", "comparison", "value"])?;
	let field = input.field("field", "Choose a text field.")?;
	let comparison = input.field("comparison", "Choose a text comparison.")?;
	let value = input.nonempty("value", "Enter a comparison value.")?;
	if matches!(comparison, Comparison::MatchesRegex) {
		validate_regex(input, &value)?;
	}
	Ok(Condition::Text {
		negated,
		field,
		comparison,
		value,
	})
}

fn validate_regex(input: &Input<'_>, value: &str) -> Result<(), Issue> {
	Regex::new(value)
		.map(drop)
		.map_err(|_| input.issue("value", "Enter a valid regular expression."))
}

fn true_or_false(input: &Input<'_>, negated: bool) -> Result<Condition, Issue> {
	input.allow(&["kind", "negated", "question", "minimumConfidencePercent"])?;
	Ok(Condition::TrueOrFalse {
		negated,
		question: input.nonblank("question", "Enter a question.")?,
		minimum_confidence_percent: confidence(input)?,
	})
}

fn multiple_choice(input: &Input<'_>, negated: bool) -> Result<Condition, Issue> {
	input.allow(MULTIPLE_CHOICE_FIELDS)?;
	let question = input.nonblank("question", "Enter a question.")?;
	let options = options(input)?;
	let checked_option = input.nonempty("checkedOption", "Choose one of the answer options.")?;
	if !options.contains(&checked_option) {
		return Err(input.issue("checkedOption", "Choose one of the answer options."));
	}
	Ok(Condition::MultipleChoice {
		negated,
		question,
		options,
		checked_option,
		minimum_confidence_percent: confidence(input)?,
	})
}

fn options(input: &Input<'_>) -> Result<Vec<String>, Issue> {
	let message = "Enter at least two distinct, nonblank answer options.";
	let options: Vec<String> = input.field("options", message)?;
	let unique: HashSet<_> = options.iter().collect();
	if options.len() < 2 || unique.len() != options.len() || options.iter().any(|option| option.trim().is_empty()) {
		return Err(input.issue("options", message));
	}
	Ok(options)
}

fn confidence(input: &Input<'_>) -> Result<f64, Issue> {
	input
		.get("minimumConfidencePercent")
		.and_then(Value::as_f64)
		.filter(|value| (0.0..=100.0).contains(value))
		.ok_or_else(|| input.issue("minimumConfidencePercent", "Enter a confidence from 0 to 100 percent."))
}

#[expect(
	clippy::too_many_lines,
	reason = "Validate the allowed values and presence of both actions together"
)]
fn actions(input: &Input<'_>) -> Result<Actions, Issue> {
	input.allow(&["moveToFolder", "markAsRead"])?;
	let move_to_folder = input
		.get("moveToFolder")
		.map(|_| input.nonempty("moveToFolder", "Enter a destination folder."))
		.transpose()?;
	let mark_as_read = match input.get("markAsRead") {
		None => false,
		Some(Value::Bool(true)) => true,
		Some(_) => return Err(input.issue("markAsRead", "Select mark as read or remove the action.")),
	};
	if move_to_folder.is_none() && !mark_as_read {
		return Err(Issue::new(&input.path, "Choose at least one action."));
	}
	Ok(Actions {
		move_to_folder,
		mark_as_read,
	})
}

struct Input<'a> {
	value: &'a Map<String, Value>,
	path: String,
}

impl<'a> Input<'a> {
	fn new(value: &'a Value, path: impl Into<String>) -> Result<Self, Issue> {
		let path = path.into();
		match value.as_object() {
			Some(value) => Ok(Self { value, path }),
			None => Err(Issue::new(path, "Send a JSON object.")),
		}
	}

	fn allow(&self, fields: &[&str]) -> Result<(), Issue> {
		if let Some(field) = self.value.keys().find(|key| !fields.contains(&key.as_str())) {
			let key = field.replace('~', "~0").replace('/', "~1");
			return Err(self.issue(&key, "Remove the unrecognized field."));
		}
		Ok(())
	}

	fn position(&self) -> Result<usize, Issue> {
		self.get("position")
			.and_then(Value::as_f64)
			.filter(|value| value.fract() == 0.0 && *value >= 1.0 && *value < usize::MAX as f64)
			.map(|value| value as usize)
			.ok_or_else(|| self.issue("position", "Enter a whole-number position of 1 or more."))
	}

	fn object(&self, name: &str) -> Result<Self, Issue> {
		Self::new(self.get(name).unwrap_or(&Value::Null), self.path(name))
	}

	fn field<T: DeserializeOwned>(&self, name: &str, message: &'static str) -> Result<T, Issue> {
		self.get(name)
			.and_then(|value| T::deserialize(value).ok())
			.ok_or_else(|| self.issue(name, message))
	}

	fn optional_bool(&self, name: &str) -> Result<bool, Issue> {
		match self.get(name) {
			None => Ok(false),
			Some(Value::Bool(value)) => Ok(*value),
			Some(_) => Err(self.issue(name, "Specify true or false.")),
		}
	}

	fn nonblank(&self, name: &str, message: &'static str) -> Result<String, Issue> {
		let value = self.nonempty(name, message)?;
		if value.trim().is_empty() {
			return Err(self.issue(name, message));
		}
		Ok(value)
	}

	fn nonempty(&self, name: &str, message: &'static str) -> Result<String, Issue> {
		self.get(name)
			.and_then(Value::as_str)
			.filter(|value| !value.is_empty())
			.map(str::to_owned)
			.ok_or_else(|| self.issue(name, message))
	}

	fn get(&self, name: &str) -> Option<&'a Value> {
		self.value.get(name)
	}

	fn path(&self, name: &str) -> String {
		format!("{}/{name}", self.path)
	}

	fn issue(&self, name: &str, message: &'static str) -> Issue {
		Issue::new(self.path(name), message)
	}
}
