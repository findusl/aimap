import { ApiError, connectionPath, errorMessage, request } from './api.js';
import { activateConnectionEditor } from './connection-editor.js';
import { activateOverview } from './connections-overview.js';

const content = document.querySelector('main');
let activeView;
let nextFeedback;

function viewUrl(view, id) {
  const url = new URL(location.href);
  url.searchParams.delete('view');
  url.searchParams.delete('connection');
  if (view) url.searchParams.set('view', view);
  if (id !== undefined) url.searchParams.set('connection', id);
  return url;
}

function openDetail(view, connection) {
  history.pushState({ fromOverview: true }, '', viewUrl(view, connection?.id));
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
      nextFeedback = connection
        ? { message: 'Connection updated.', id: 'connection-updated' }
        : { message: 'Connection added.', id: 'connection-added' };
      exit();
    },
  });
}

async function openRules({ id, connection, signal }) {
  const connectionName = content.querySelector('[data-testid="connection-name"]');
  const loading = content.querySelector('[data-detail-loading]');
  const errorNotice = content.querySelector('[data-detail-error]');
  const empty = content.querySelector('[data-testid="no-saved-rules"]');
  const list = content.querySelector('[aria-label="Saved rules"]');
  try {
    const savedConnection = connection ?? await loadConnection(id, signal);
    if (signal.aborted) return;
    connectionName.textContent = savedConnection.displayName;
    const rules = await request(`${connectionPath(id)}/rules`, { signal });
    if (signal.aborted) return;
    for (const { rule } of rules) {
      const item = document.createElement('li');
      item.className = 'panel saved-rule';
      item.dataset.testid = 'rule-title';
      item.textContent = rule.title;
      list.append(item);
    }
    list.hidden = rules.length === 0;
    empty.hidden = rules.length > 0;
  } catch (error) {
    if (signal.aborted) return;
    errorNotice.textContent = errorMessage(error, 'Could not load filtering rules.');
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
  const isEdit = view === 'edit-connection' && id !== undefined;
  const isEditor = view === 'add-connection' || isEdit;
  const isRules = view === 'filtering-rules' && id !== undefined;
  const template = document.getElementById(isEditor ? 'connection-editor' : isRules ? 'filtering-rules' : 'overview');
  content.replaceChildren(template.content.cloneNode(true));

  let leaving = false;
  function exit() {
    if (leaving || signal.aborted) return;
    leaving = true;
    if (history.state?.fromOverview) {
      history.back();
    } else {
      history.replaceState(null, '', viewUrl());
      showCurrentView({ moveFocus: true });
    }
  }

  if (isEditor || isRules) content.querySelector('[data-back]').addEventListener('click', exit);
  const heading = content.querySelector('h1');
  if (isEditor) {
    if (isEdit) heading.textContent = 'Edit connection';
    void openEditor({ id: isEdit ? id : undefined, connection, signal, exit });
  } else if (isRules) {
    void openRules({ id, connection, signal });
  } else {
    activateOverview(content, {
      signal,
      feedback: nextFeedback,
      routes: {
        openAdd: () => openDetail('add-connection'),
        openEditor: (selected) => openDetail('edit-connection', selected),
        openRules: (selected) => openDetail('filtering-rules', selected),
        rulesUrl: (selectedId) => viewUrl('filtering-rules', selectedId),
      },
    });
    nextFeedback = undefined;
  }

  document.title = `${heading.textContent} | AIMAP`;
  if (moveFocus) heading.focus();
}

addEventListener('popstate', () => showCurrentView({ moveFocus: true }));
addEventListener('pageshow', (event) => {
  if (event.persisted) showCurrentView();
});
showCurrentView();
