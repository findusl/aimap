import { connectionPath, errorMessage, request } from './api.js';

const outcomes = {
  performed: 'Performed by AIMAP',
  alreadyDone: 'Already done',
  failed: 'Failed',
  skipped: 'Skipped',
  wouldPerform: 'Would perform',
};

const outcomeTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

function actionRecord(entry) {
  const item = document.getElementById('action-record').content.firstElementChild.cloneNode(true);
  item.querySelector('[data-subject]').textContent = entry.subject || 'No subject';
  const sender = item.querySelector('[data-sender]');
  sender.textContent = entry.senderAddress ?? '';
  sender.hidden = !entry.senderAddress;

  item.querySelector('[data-rule-title]').textContent = entry.ruleTitle;
  item.querySelector('[data-action]').textContent = entry.action === 'move'
    ? `Move to ${entry.destinationFolder}` : 'Mark as read';
  const outcome = item.querySelector('[data-outcome]');
  outcome.dataset.outcome = entry.outcome;
  outcome.textContent = outcomes[entry.outcome];
  item.querySelector('[data-preview]').hidden = !entry.dryRun;

  const time = item.querySelector('time');
  const determinedAt = new Date(entry.determinedAt);
  time.dateTime = determinedAt.toISOString();
  time.textContent = outcomeTime.format(determinedAt);

  const reason = item.querySelector('[data-testid="action-reason"]');
  reason.textContent = entry.reason ?? '';
  reason.hidden = !entry.reason;
  return item;
}

export async function activateActionHistory(root, { id, connection, loadConnection, signal }) {
  const loading = root.querySelector('[data-detail-loading]');
  const errorNotice = root.querySelector('[data-detail-error]');
  const connectionName = root.querySelector('[data-testid="connection-name"]');
  const history = root.querySelector('[data-action-list]');
  const list = history.querySelector('[aria-label="Recorded actions"]');
  const empty = root.querySelector('[data-testid="no-recorded-actions"]');
  try {
    const saved = connection ?? await loadConnection(id, signal);
    if (signal.aborted) return;
    connectionName.textContent = saved.displayName;
    const entries = await request(`${connectionPath(id)}/action-history`, { signal });
    if (signal.aborted) return;
    if (entries.length) {
      const records = document.createDocumentFragment();
      for (const entry of entries) records.append(actionRecord(entry));
      list.append(records);
      history.hidden = false;
    } else {
      empty.hidden = false;
    }
  } catch (error) {
    if (signal.aborted) return;
    errorNotice.textContent = errorMessage(error, 'Could not load the action history.');
    errorNotice.hidden = false;
  } finally {
    loading.hidden = true;
  }
}
