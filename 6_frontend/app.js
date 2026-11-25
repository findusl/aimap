import { ApiError, request } from './api.js';
import { activateConnectionEditor } from './connection-editor.js';

const content = document.querySelector('main');
const statusLabels = {
  connected: 'Connected',
  notConnected: 'Not connected',
  reconnecting: 'Reconnecting',
};

let activeView;
let addedConnection = false;

function navigateToAdd() {
  const url = new URL(location.href);
  url.searchParams.set('view', 'add-connection');
  history.pushState({ fromOverview: true }, '', url);
  showCurrentView(true);
}

function leaveEditor() {
  if (history.state?.fromOverview) {
    history.back();
  } else {
    const url = new URL(location.href);
    url.searchParams.delete('view');
    history.replaceState(null, '', url);
    showCurrentView(true);
  }
}

function connectionItem(connection) {
  const item = document.createElement('li');
  item.className = 'panel connection';

  const name = document.createElement('h2');
  name.dataset.testid = 'connection-name';
  name.textContent = connection.displayName;

  const address = document.createElement('p');
  address.dataset.testid = 'connection-address';
  address.textContent = connection.serverAddress;

  const status = document.createElement('span');
  status.className = 'connection-status';
  status.dataset.status = connection.status;
  status.dataset.testid = 'connection-status';
  status.textContent = statusLabels[connection.status];

  const identity = document.createElement('div');
  identity.append(name, address);
  item.append(identity, status);
  return item;
}

function activateOverview(signal) {
  const list = content.querySelector('.connection-list');
  const loading = content.querySelector('[data-loading]');
  const empty = content.querySelector('[data-testid="empty-connections"]');
  const error = content.querySelector('[data-load-error]');
  content.querySelector('[data-testid="connection-added"]').hidden = !addedConnection;
  addedConnection = false;

  async function loadConnections() {
    error.hidden = true;
    loading.hidden = false;
    try {
      const connections = await request('/connections', { signal });
      if (signal.aborted) return;
      list.replaceChildren(...connections.map(connectionItem));
      list.hidden = connections.length === 0;
      empty.hidden = connections.length > 0;
    } catch (failure) {
      if (signal.aborted) return;
      error.querySelector('p').textContent = failure instanceof ApiError
        ? failure.message
        : 'Could not load saved connections.';
      error.hidden = false;
    } finally {
      loading.hidden = true;
    }
  }

  content.querySelector('[data-add]').addEventListener('click', navigateToAdd);
  content.querySelector('[data-retry]').addEventListener('click', loadConnections);
  void loadConnections();
}

function showCurrentView(moveFocus = false) {
  activeView?.abort();
  activeView = new AbortController();
  const isEditor = new URLSearchParams(location.search).get('view') === 'add-connection';
  const template = document.getElementById(isEditor ? 'add-connection' : 'overview');
  content.replaceChildren(template.content.cloneNode(true));

  if (isEditor) {
    content.querySelector('[data-back]').addEventListener('click', leaveEditor);
    activateConnectionEditor(content.querySelector('form'), activeView.signal, () => {
      addedConnection = true;
      leaveEditor();
    });
  } else {
    activateOverview(activeView.signal);
  }

  const heading = content.querySelector('h1');
  document.title = `${heading.textContent} | AIMAP`;
  if (moveFocus) heading.focus();
}

addEventListener('popstate', () => showCurrentView(true));
addEventListener('pageshow', (event) => {
  if (event.persisted) showCurrentView();
});
showCurrentView();
