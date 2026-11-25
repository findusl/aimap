import { ApiError, connectionPath, errorMessage, request, rulePath } from './api.js';
import { activateFolderPicker } from './folder-picker.js';
import { activateRuleConditions, serializeConditions, validateConditions } from './rule-conditions.js';
import { activateRegexValidation } from './rule-regex-validation.js';

const folderPath = '/rule/actions/moveToFolder';
const queuePollDelay = 500;

async function waitForSave(path, signal) {
  while (!signal.aborted) {
    let result;
    try {
      result = await request(path, { signal });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ApiError && error.status < 500) throw error;
    }

    if (result?.status === 'saved') return;
    if (result?.status === 'failed') throw new ApiError(422, result.error);
    if (result && result.status !== 'queued') throw new Error('The save status was not recognized.');
    await new Promise((resolve) => setTimeout(resolve, queuePollDelay));
  }
}

export function activateRuleEditor(form, { connectionId, saved, maximumPosition, signal, onSaved }) {
  const settings = form.querySelector('.settings');
  const conditionsContainer = form.querySelector('[data-rule-conditions]');
  const folderContainer = form.querySelector('[data-folder-field]');
  const save = form.querySelector('[type="submit"]');
  const regexStatus = form.querySelector('[data-regex-validation-status]');
  const regexFailure = form.querySelector('[data-regex-validation-failure]');
  const saveStatus = form.querySelector('[data-rule-save-status]');
  const requestError = form.querySelector('[data-rule-save-error]');
  const { title, position, match, continueAfterMatch, move, markAsRead, applyToExistingInboxMail } = form.elements;
  const rule = saved?.rule;
  const conditions = rule?.conditions ?? [];
  const serverErrors = new Map();
  const regexValidation = activateRegexValidation(signal, renderValidation);
  let saving = false;

  title.value = rule?.title ?? '';
  position.max = maximumPosition;
  position.value = rule?.position ?? maximumPosition;
  match.value = rule?.match ?? 'all';
  continueAfterMatch.checked = rule?.continueAfterMatch ?? false;
  move.checked = rule?.actions.moveToFolder !== undefined;
  markAsRead.checked = rule?.actions.markAsRead ?? false;
  applyToExistingInboxMail.checked = false;

  const folder = activateFolderPicker(folderContainer, {
    connectionPath: connectionPath(connectionId),
    value: rule?.actions.moveToFolder,
    signal,
    onChange: () => onChange(folderPath),
  });
  folder.setVisible(move.checked);
  activateRuleConditions(conditionsContainer, form.querySelector('[data-add-condition]'), conditions, onChange);

  function validate() {
    const problems = new Map();
    const patterns = new Map();
    if (!title.value.trim()) problems.set('/rule/title', 'Enter a rule title.');

    const rank = position.valueAsNumber;
    if (!Number.isInteger(rank) || rank < 1 || rank > maximumPosition) {
      const message = maximumPosition === 1 ? 'Enter 1.' : `Enter a whole number from 1 to ${maximumPosition}.`;
      problems.set('/rule/position', message);
    }
    validateConditions(conditions, problems, patterns);
    if (!move.checked && !markAsRead.checked) problems.set('/rule/actions', 'Choose at least one action.');
    if (move.checked && !folder.value) problems.set(folderPath, folder.error || 'Select a destination folder.');
    const regex = regexValidation.check(patterns, problems);
    for (const [path, message] of serverErrors) problems.set(path, message);
    return { problems, regex };
  }

  function renderValidation() {
    const { problems, regex } = validate();
    const fields = new Map([...form.querySelectorAll('[data-rule-field]')].map((input) => [input.dataset.ruleField, input]));
    for (const alert of form.querySelectorAll('[data-rule-error]')) {
      const path = alert.dataset.ruleError;
      const message = problems.get(path) ?? '';
      if (alert.textContent !== message) alert.textContent = message;
      alert.hidden = !message;

      const input = fields.get(path);
      if (!input) continue;
      alert.id = `rule-error${path.replaceAll('/', '-')}`;
      const descriptions = new Set((input.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean));
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        descriptions.add(alert.id);
      } else {
        input.removeAttribute('aria-invalid');
        descriptions.delete(alert.id);
      }
      if (descriptions.size) input.setAttribute('aria-describedby', [...descriptions].join(' '));
      else input.removeAttribute('aria-describedby');
    }
    regexStatus.hidden = !regex.pending;
    regexFailure.hidden = !regex.failed;
    settings.disabled = saving;
    const valid = !regex.pending && !regex.failed && problems.size === 0;
    save.disabled = saving || !valid;
    return valid;
  }

  function onChange(...paths) {
    for (const path of paths.filter(Boolean)) {
      for (const key of serverErrors.keys()) {
        if (path === key || path.startsWith(`${key}/`) || key.startsWith(`${path}/`)) serverErrors.delete(key);
      }
    }
    requestError.hidden = true;
    renderValidation();
  }

  function showSaveStatus(message = '', testId) {
    saveStatus.textContent = message;
    saveStatus.hidden = !message;
    if (testId) saveStatus.dataset.testid = testId;
    else delete saveStatus.dataset.testid;
  }

  function showSaveError(error) {
    if (error instanceof ApiError && error.status === 422 && error.issues.length > 0) {
      const paths = new Set([...form.querySelectorAll('[data-rule-error]')].map((alert) => alert.dataset.ruleError));
      const unresolved = error.issues.filter(({ path, message }) => {
        while (path && !paths.has(path)) path = path.slice(0, path.lastIndexOf('/'));
        if (!path) return true;
        serverErrors.set(path, message);
        return false;
      });
      if (!unresolved.length) return;
    }
    requestError.textContent = errorMessage(error, 'Could not save the rule.');
    requestError.hidden = false;
  }

  regexFailure.querySelector('button').addEventListener('click', regexValidation.retry);

  form.addEventListener('input', ({ target }) => {
    if (conditionsContainer.contains(target) || folderContainer.contains(target)) return;
    if (target === move) {
      folder.setVisible(move.checked);
      onChange(folderPath);
    } else {
      onChange(target.dataset.ruleField);
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving || !renderValidation()) return;
    const actions = {};
    if (move.checked) actions.moveToFolder = folder.value;
    if (markAsRead.checked) actions.markAsRead = true;
    const body = {
      rule: {
        title: title.value,
        position: position.valueAsNumber,
        continueAfterMatch: continueAfterMatch.checked,
        match: match.value,
        conditions: serializeConditions(conditions),
        actions,
      },
      applyToExistingInboxMail: applyToExistingInboxMail.checked,
    };

    saving = true;
    renderValidation();
    requestError.hidden = true;
    showSaveStatus('Saving rule…');
    try {
      const result = await request(rulePath(connectionId, saved?.id), { method: 'POST', body });
      if (signal.aborted) return;
      if (result.queuedPath) {
        showSaveStatus('This rule will be saved after inbox catch-up finishes.', 'rule-save-queued');
        await waitForSave(result.queuedPath, signal);
      }
      if (!signal.aborted) onSaved();
    } catch (error) {
      if (signal.aborted) return;
      saving = false;
      showSaveStatus();
      showSaveError(error);
      renderValidation();
      if (document.activeElement === document.body) {
        const problem = form.querySelector('[data-rule-field][aria-invalid="true"]');
        if (problem) problem.focus();
        else if (!save.disabled) save.focus();
      }
    }
  });

  renderValidation();
}
