const listPath = '/rule/conditions';
const fieldLabels = {
  field: 'Field',
  comparison: 'Comparison',
  value: 'Value',
  question: 'Question',
  minimumConfidencePercent: 'Minimum confidence (%)',
  options: 'Answer options',
  checkedOption: 'Option to check',
};

function template(name) {
  return document.getElementById(name).content.cloneNode(true);
}

function isGroup(kind) {
  return kind === 'all' || kind === 'any';
}

function newCondition(kind = 'text', previous = {}) {
  const base = { kind, negated: previous.negated ?? false };
  if (kind === 'text') return { ...base, field: 'subject', comparison: 'contains', value: '' };
  if (isGroup(kind)) return { ...base, conditions: previous.conditions ?? [] };

  const ai = {
    ...base,
    question: previous.question ?? '',
    minimumConfidencePercent: previous.minimumConfidencePercent ?? '',
  };
  return kind === 'multipleChoice' ? { ...ai, options: [], checkedOption: '' } : ai;
}

function answerOptions(options) {
  return options.filter((option) => option.trim());
}

function canBeRegex(value) {
  // The server makes the final check because its regex engine has additional syntax.
  try {
    new RegExp(value);
    return true;
  } catch {
    const engineSpecific = /\(\?(?:[-imsRUux]|P?<)|\[[^\]]*(?:\[|&&|--|~~)|(?:[?*+]|\{\d+(?:,\d*)?\})[?*+{]/u;
    const repeatedAssertion = /(?:\^|\$|\\[bB])(?:[?*+]|\{\d+(?:,\d*)?\})/u;
    return engineSpecific.test(value) || repeatedAssertion.test(value);
  }
}

export function validateConditions(conditions, problems, path = listPath) {
  if (!conditions.length) problems.set(path, 'Add at least one condition.');

  conditions.forEach((condition, index) => {
    const { kind, value, comparison, question, minimumConfidencePercent, options, checkedOption } = condition;
    const issue = (field, message) => problems.set(`${path}/${index}/${field}`, message);
    if (isGroup(kind)) {
      validateConditions(condition.conditions, problems, `${path}/${index}/conditions`);
    } else if (kind === 'text') {
      if (!value) issue('value', 'Enter a comparison value.');
      else if (comparison === 'matchesRegex' && !canBeRegex(value)) issue('value', 'Enter a valid regular expression.');
    } else {
      if (!question.trim()) issue('question', 'Enter a question.');
      const confidence = Number(minimumConfidencePercent);
      if (minimumConfidencePercent === '' || !Number.isFinite(confidence) || confidence < 0 || confidence > 100) {
        issue('minimumConfidencePercent', 'Enter a confidence from 0 to 100.');
      }
      if (kind === 'multipleChoice') {
        const answers = answerOptions(options);
        if (new Set(answers).size !== answers.length || answers.length < 2) {
          issue('options', 'Enter at least two distinct answer options.');
        }
        if (!answers.includes(checkedOption)) issue('checkedOption', 'Select the answer to check.');
      }
    }
  });
}

export function serializeConditions(conditions) {
  return conditions.map((condition) => {
    if (isGroup(condition.kind)) return { ...condition, conditions: serializeConditions(condition.conditions) };
    if (condition.kind === 'text') return condition;

    const ai = { ...condition, minimumConfidencePercent: Number(condition.minimumConfidencePercent) };
    if (ai.kind === 'multipleChoice') ai.options = answerOptions(ai.options);
    return ai;
  });
}

export function activateRuleConditions(container, addButton, conditions, onChange) {
  function renderList(items, target, add, path, positionPrefix = '') {
    const children = items.map((condition, index) => {
      const position = `${positionPrefix}${index + 1}`;
      const conditionPath = `${path}/${index}`;
      const fieldset = template('rule-condition').firstElementChild;
      const branch = document.createElement('div');
      branch.append(fieldset);
      const typeLabel = fieldset.querySelector('[data-condition-type]');
      const negateLabel = fieldset.querySelector('[data-negate-condition]');
      const fields = fieldset.querySelector('[data-condition-fields]');
      const type = typeLabel.querySelector('select');
      fieldset.querySelector('legend').textContent = `Condition ${position}`;
      typeLabel.querySelector('span').textContent = `Condition type ${position}`;
      negateLabel.querySelector('span').textContent = `Negate condition ${position}`;

      if (condition.kind === 'text') {
        fields.append(template('rule-condition-text'));
      } else if (isGroup(condition.kind)) {
        fields.append(template('rule-condition-group'));
      } else {
        fields.append(template('rule-condition-ai'));
      }

      let refreshCheckedOption;
      if (condition.kind === 'multipleChoice') {
        fields.querySelector('[data-choice-fields]').append(template('rule-condition-choices'));
        const answers = fields.querySelector('[name="options"]');
        const note = fields.querySelector('[data-options-note]');
        const checked = fields.querySelector('[name="checkedOption"]');
        note.id = `answer-options-help-${position}`;
        answers.setAttribute('aria-describedby', note.id);
        refreshCheckedOption = () => {
          const names = [...new Set(answerOptions(condition.options))];
          if (!names.includes(condition.checkedOption)) condition.checkedOption = '';
          checked.replaceChildren(new Option('No option selected', ''), ...names.map((name) => new Option(name, name)));
          checked.value = condition.checkedOption;
        };
        refreshCheckedOption();
      }

      for (const input of fieldset.querySelectorAll('[data-rule-field]')) {
        const { name } = input;
        const label = input.closest('label');
        const errorLabel = fieldLabels[name] ?? label.querySelector('span').textContent;
        const alert = document.createElement('p');
        input.dataset.ruleField = alert.dataset.ruleError = `${conditionPath}/${name}`;
        alert.className = 'field-error';
        alert.setAttribute('role', 'alert');
        alert.setAttribute('aria-label', `${errorLabel} error`);
        alert.hidden = true;
        label.after(alert);

        if (input.type === 'checkbox') input.checked = Boolean(condition[name]);
        else input.value = name === 'options' ? condition.options.join('\n') : condition[name];

        if (input === type) {
          input.addEventListener('change', () => {
            items[index] = newCondition(type.value, condition);
            renderConditionTree(conditionPath, `${conditionPath}/kind`);
          });
        } else {
          input.addEventListener('input', () => {
            if (name === 'options') {
              condition.options = input.value.split('\n');
              refreshCheckedOption();
            } else {
              condition[name] = input.type === 'checkbox' ? input.checked : input.value;
            }
            const relatedField = name === 'options' ? 'checkedOption' : name === 'comparison' ? 'value' : null;
            onChange(input.dataset.ruleField, relatedField && `${conditionPath}/${relatedField}`);
          });
        }
      }

      if (isGroup(condition.kind)) {
        const addChild = fields.querySelector('[data-add-condition]');
        const childPath = `${conditionPath}/conditions`;
        const childTarget = document.createElement('div');
        childTarget.className = 'condition-list condition-children';
        branch.append(childTarget);
        addChild.textContent = `Add condition to ${position}`;
        fields.querySelector('[data-rule-error="conditions"]').dataset.ruleError = childPath;
        renderList(condition.conditions, childTarget, addChild, childPath, `${position}.`);
      }

      fieldset.querySelector('[data-remove-condition]').onclick = () => {
        items.splice(index, 1);
        const next = Math.min(index, items.length - 1);
        renderConditionTree(path, next < 0 ? path : `${path}/${next}/kind`);
      };
      return branch;
    });
    target.replaceChildren(...children);
    add.dataset.addCondition = path;
    add.onclick = () => {
      items.push(newCondition());
      renderConditionTree(path, `${path}/${items.length - 1}/kind`);
    };
  }

  function renderConditionTree(changedPath, focusPath) {
    renderList(conditions, container, addButton, listPath);
    if (changedPath) onChange(changedPath);
    if (focusPath) {
      const focusSelector = `[data-rule-field="${focusPath}"], [data-add-condition="${focusPath}"]`;
      const target = container.querySelector(focusSelector) ?? addButton;
      target.focus();
    }
  }

  renderConditionTree();
}
