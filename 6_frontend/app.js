import { activateActionHistory } from './action-history.js';
import { ApiError, errorMessage, request, rulePath } from './api.js';
import { activateConnectionEditor } from './connection-editor.js';
import { activateOverview } from './connections-overview.js';
import { activateRuleEditor } from './rule-editor.js';
import { activateRulesList } from './rules-list.js';

const content = document.querySelector('main');
let activeView;
let nextConnectionFeedback;
let nextRuleFeedback;

function viewUrl(view, id, ruleId) {
  const url = new URL(location.href);
  url.searchParams.delete('view');
  url.searchParams.delete('connection');
  url.searchParams.delete('rule');
  if (view) url.searchParams.set('view', view);
  if (id !== undefined) url.searchParams.set('connection', id);
  if (ruleId !== undefined) url.searchParams.set('rule', ruleId);
  return url;
}

function openDetail(view, connection, { fromRules = false, ruleId } = {}) {
  const state = fromRules ? { fromRules: true } : { fromOverview: true };
  history.pushState(state, '', viewUrl(view, connection?.id, ruleId));
  showCurrentView({ moveFocus: true, connection });
}

async function loadConnection(id, signal) {
  const connections = await request('/connections', { signal });
  const connection = connections.find((entry) => entry.id === id);
  if (!connection) throw new ApiError(404, { message: 'This connection is no longer available.' });
  return connection;
}

async function openEditor({ id, connection, signal, exit }) {
  const form = content.querySelector('form');
  const loading = content.querySelector('[data-detail-loading]');
  const errorNotice = content.querySelector('[data-detail-error]');
  if (id !== undefined && !connection) {
    form.hidden = true;
    loading.hidden = false;
    try {
      connection = await loadConnection(id, signal);
    } catch (error) {
      if (signal.aborted) return;
      loading.hidden = true;
      errorNotice.textContent = errorMessage(error, 'Could not load the connection.');
      errorNotice.hidden = false;
      return;
    }
    if (signal.aborted) return;
    form.hidden = false;
    loading.hidden = true;
  }

  activateConnectionEditor(form, {
    connection,
    signal,
    onSaved() {
      nextConnectionFeedback = connection
        ? { message: 'Connection updated.', id: 'connection-updated' }
        : { message: 'Connection added.', id: 'connection-added' };
      exit();
    },
  });
}

async function openRules({ id, connection, ruleEditor, ruleId, signal, exit }) {
  const connectionName = content.querySelector('[data-testid="connection-name"]');
  const loading = content.querySelector('[data-detail-loading]');
  const errorNotice = content.querySelector('[data-detail-error]');
  const feedback = nextRuleFeedback?.connectionId === id ? nextRuleFeedback : undefined;
  nextRuleFeedback = undefined;
  if (feedback && !ruleEditor) {
    const notice = content.querySelector('[data-rule-feedback]');
    notice.textContent = feedback.message;
    notice.dataset.testid = feedback.id;
    notice.hidden = false;
  }
  try {
    const savedConnection = connection ?? await loadConnection(id, signal);
    if (signal.aborted) return;
    connectionName.textContent = savedConnection.displayName;
    const rules = await request(rulePath(id), { signal });
    if (signal.aborted) return;

    if (ruleEditor) {
      const saved = rules.find((entry) => entry.id === ruleId);
      if (ruleId !== undefined && !saved) throw new ApiError(404, { message: 'This rule is no longer available.' });
      const form = content.querySelector('form');
      activateRuleEditor(form, {
        connectionId: id,
        saved,
        maximumPosition: rules.length + (saved ? 0 : 1),
        signal,
        onSaved() {
          nextRuleFeedback = saved
            ? { connectionId: id, message: 'Rule updated.', id: 'rule-updated' }
            : { connectionId: id, message: 'Rule added.', id: 'rule-added' };
          exit();
        },
      });
      form.hidden = false;
    } else {
      activateRulesList(content, {
        connectionId: id,
        rules,
        signal,
        onAdd: () => openDetail('add-rule', savedConnection, { fromRules: true }),
        onEdit: (selected) => openDetail('edit-rule', savedConnection, { fromRules: true, ruleId: selected }),
      });
    }
  } catch (error) {
    if (signal.aborted) return;
    errorNotice.textContent = errorMessage(error, ruleEditor ? 'Could not load rule settings.' : 'Could not load filtering rules.');
    errorNotice.hidden = false;
  } finally {
    loading.hidden = true;
  }
}

function showCurrentView({ moveFocus = false, connection } = {}) {
  activeView?.abort();
  activeView = new AbortController();
  const { signal } = activeView;
  const params = new URLSearchParams(location.search);
  const view = params.get('view');
  const id = params.get('connection') || undefined;
  const ruleId = params.get('rule') || undefined;
  const isEdit = view === 'edit-connection' && id !== undefined;
  const isEditor = view === 'add-connection' || isEdit;
  const isRules = view === 'filtering-rules' && id !== undefined;
  const isActionHistory = view === 'action-history' && id !== undefined;
  const isRuleEditor = id !== undefined && (view === 'add-rule' || (view === 'edit-rule' && ruleId !== undefined));
  const templateId = isEditor ? 'connection-editor' : isRuleEditor ? 'rule-editor' : isRules ? 'filtering-rules'
    : isActionHistory ? 'action-history' : 'overview';
  const template = document.getElementById(templateId);
  content.replaceChildren(template.content.cloneNode(true));

  let leaving = false;
  function exit() {
    if (leaving || signal.aborted) return;
    leaving = true;
    const routedFromParent = isRuleEditor ? history.state?.fromRules : history.state?.fromOverview;
    if (routedFromParent) {
      history.back();
    } else {
      const parent = isRuleEditor ? viewUrl('filtering-rules', id) : viewUrl();
      history.replaceState(null, '', parent);
      showCurrentView({ moveFocus: true });
    }
  }

  content.querySelector('[data-back]')?.addEventListener('click', exit);
  const heading = content.querySelector('h1');
  if (isEditor) {
    if (isEdit) heading.textContent = 'Edit connection';
    void openEditor({ id: isEdit ? id : undefined, connection, signal, exit });
  } else if (isRules || isRuleEditor) {
    if (view === 'edit-rule') heading.textContent = 'Edit rule';
    void openRules({ id, connection, ruleEditor: isRuleEditor, ruleId: view === 'edit-rule' ? ruleId : undefined, signal, exit });
  } else if (isActionHistory) {
    void activateActionHistory(content, { id, connection, loadConnection, signal });
  } else {
    activateOverview(content, {
      signal,
      feedback: nextConnectionFeedback,
      routes: {
        openAdd: () => openDetail('add-connection'),
        openEditor: (selected) => openDetail('edit-connection', selected),
        openRules: (selected) => openDetail('filtering-rules', selected),
        rulesUrl: (selectedId) => viewUrl('filtering-rules', selectedId),
        openActionHistory: (selected) => openDetail('action-history', selected),
        actionHistoryUrl: (selectedId) => viewUrl('action-history', selectedId),
      },
    });
    nextConnectionFeedback = undefined;
  }

  document.title = `${heading.textContent} | AIMAP`;
  if (moveFocus) heading.focus();
}

addEventListener('popstate', () => showCurrentView({ moveFocus: true }));
addEventListener('pageshow', (event) => {
  if (event.persisted) showCurrentView();
});
showCurrentView();
