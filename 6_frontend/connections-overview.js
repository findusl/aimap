import { connectionPath, errorMessage, request } from './api.js';

const refreshDelay = 1000;
const compactConnectionRows = '(max-width: 40rem)';
const statusLabels = {
  connected: 'Connected',
  notConnected: 'Not connected',
  reconnecting: 'Reconnecting',
};
const startFailureNotices = {
  noNewMailNotifications: 'start-no-notifications',
  unreachable: 'start-unreachable',
};

function followDetail(link, open) {
  link.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open();
  });
}

function connectionItem(actions) {
  const element = document.getElementById('connection-item').content.firstElementChild.cloneNode(true);
  const name = element.querySelector('[data-testid="connection-name"]');
  const address = element.querySelector('[data-testid="connection-address"]');
  const status = element.querySelector('[data-testid="connection-status"]');
  const previewMode = element.querySelector('[data-mode-preview]');
  const failure = element.querySelector('[data-start-failure]');
  const manage = element.querySelector('[data-manage]');
  const settings = element.querySelector('[data-connection-settings]');
  const activity = element.querySelector('[data-activity]');
  const dryRun = element.querySelector('[data-dry-run]');
  const reprocess = element.querySelector('[data-reprocess]');
  const dryRunStatus = element.querySelector('[data-dry-run-status]');
  const rules = element.querySelector('[data-rules]');
  const actionHistory = element.querySelector('[data-action-history]');
  const edit = element.querySelector('[data-edit]');
  const remove = element.querySelector('[data-delete]');
  let current;
  let busy = false;
  let dryRunBusy = false;
  let expanded = false;

  function showSettings(visible) {
    if (!visible && settings.contains(document.activeElement)) manage.focus({ preventScroll: true });
    settings.hidden = !visible;
    manage.setAttribute('aria-expanded', visible);
  }

  function setCompact(compact) {
    if (compact && settings.contains(document.activeElement)) expanded = true;
    const manageHadFocus = document.activeElement === manage;
    manage.hidden = !compact;
    showSettings(!compact || expanded);
    if (!compact && manageHadFocus) activity.focus({ preventScroll: true });
  }

  manage.addEventListener('click', () => {
    expanded = !expanded;
    showSettings(expanded);
  });

  function showDryRunStatus(message = '', kind = '') {
    dryRunStatus.textContent = message;
    dryRunStatus.className = kind ? `notice ${kind}` : 'notice';
    dryRunStatus.hidden = !message;
  }

  function updateDryRunControls() {
    dryRun.setAttribute('aria-checked', Boolean(current.dryRun));
    dryRun.setAttribute('aria-disabled', dryRunBusy);
    reprocess.setAttribute('aria-disabled', dryRunBusy);
    if (!current.dryRun && document.activeElement === reprocess) dryRun.focus({ preventScroll: true });
    reprocess.disabled = !current.dryRun;
  }

  async function runDryRunRequest(operation) {
    if (dryRunBusy) return;
    dryRunBusy = true;
    updateDryRunControls();
    showDryRunStatus();
    try {
      await operation();
    } finally {
      dryRunBusy = false;
      updateDryRunControls();
    }
  }

  function update(connection) {
    if (connection.displayName !== current?.displayName) {
      name.textContent = connection.displayName;
      manage.setAttribute('aria-label', `Manage ${connection.displayName}`);
      activity.setAttribute('aria-label', `Watch inbox for ${connection.displayName}`);
    }
    if (connection.serverAddress !== current?.serverAddress) address.textContent = connection.serverAddress;
    if (connection.status !== current?.status) {
      status.textContent = statusLabels[connection.status];
      status.dataset.status = connection.status;
      activity.setAttribute('aria-checked', connection.status !== 'notConnected');
    }
    if (connection.startFailure?.message !== current?.startFailure?.message) {
      failure.textContent = connection.startFailure?.message ?? '';
      failure.hidden = !connection.startFailure;
    }
    if (connection.startFailure?.code !== current?.startFailure?.code) {
      const failureId = startFailureNotices[connection.startFailure?.code];
      if (failureId) failure.dataset.testid = failureId;
      else delete failure.dataset.testid;
    }
    if (!current) {
      settings.id = `connection-settings-${encodeURIComponent(connection.id)}`;
      manage.setAttribute('aria-controls', settings.id);
      rules.href = actions.rulesUrl(connection.id);
      actionHistory.href = actions.actionHistoryUrl(connection.id);
    }
    if (connection.dryRun !== current?.dryRun) previewMode.hidden = !connection.dryRun;
    current = connection;
    updateDryRunControls();
  }

  activity.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    activity.setAttribute('aria-disabled', 'true');
    edit.disabled = remove.disabled = true;
    try {
      await actions.setActivity(current, current.status === 'notConnected');
    } finally {
      busy = false;
      activity.removeAttribute('aria-disabled');
      edit.disabled = remove.disabled = false;
    }
  });
  dryRun.addEventListener('click', () => runDryRunRequest(
    () => actions.setDryRun(current, !current.dryRun, showDryRunStatus),
  ));
  reprocess.addEventListener('click', () => runDryRunRequest(
    () => actions.reprocessDryRun(current, showDryRunStatus),
  ));
  edit.addEventListener('click', () => actions.openEditor(current));
  remove.addEventListener('click', () => actions.confirmDelete(current, () => settings.hidden ? manage : remove));
  followDetail(rules, () => actions.openRules(current));
  followDetail(actionHistory, () => actions.openActionHistory(current));

  return { element, setCompact, update };
}

export function activateOverview(root, { signal, feedback, routes }) {
  const list = root.querySelector('.connection-list');
  const loading = root.querySelector('[data-loading]');
  const empty = root.querySelector('[data-testid="empty-connections"]');
  const loadError = root.querySelector('[data-load-error]');
  const loadErrorMessage = loadError.querySelector('p');
  const notice = root.querySelector('[data-overview-notice]');
  const add = root.querySelector('[data-add]');
  const items = new Map();
  const compact = matchMedia(compactConnectionRows);
  let refreshTimer;
  let inFlightRefresh;
  let pendingMutations = 0;

  function showNotice(message = '', id, kind = '') {
    notice.textContent = message;
    notice.className = kind ? `notice ${kind}` : 'notice';
    if (id) notice.dataset.testid = id;
    else delete notice.dataset.testid;
    notice.hidden = !message;
  }

  function renderListState() {
    list.hidden = items.size === 0;
    empty.hidden = items.size > 0;
  }

  function renderConnections(connections) {
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const ids = new Set(connections.map(({ id }) => id));
    for (const [id, item] of items) {
      if (ids.has(id)) continue;
      item.element.remove();
      items.delete(id);
    }

    let next = list.firstElementChild;
    for (const connection of connections) {
      let item = items.get(connection.id);
      if (!item) {
        item = connectionItem({ ...routes, setActivity, setDryRun, reprocessDryRun, confirmDelete });
        item.setCompact(compact.matches);
        items.set(connection.id, item);
      }
      item.update(connection);
      if (item.element !== next) list.insertBefore(item.element, next);
      next = item.element.nextElementSibling;
    }

    renderListState();
    if (focused && focused !== document.activeElement) {
      (focused.isConnected ? focused : add).focus({ preventScroll: true });
    }
  }

  async function refresh() {
    clearTimeout(refreshTimer);
    if (signal.aborted || pendingMutations || inFlightRefresh) return;
    const controller = new AbortController();
    inFlightRefresh = controller;
    try {
      const connections = await request('/connections', { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (loadError.contains(document.activeElement)) add.focus({ preventScroll: true });
      loadError.hidden = true;
      renderConnections(connections);
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = errorMessage(error, 'Could not load saved connections.');
      if (loadErrorMessage.textContent !== message) loadErrorMessage.textContent = message;
      loadError.hidden = false;
    } finally {
      if (inFlightRefresh === controller) {
        inFlightRefresh = undefined;
        loading.hidden = true;
        refreshTimer = setTimeout(refresh, refreshDelay);
      }
    }
  }

  function cancelRefresh() {
    clearTimeout(refreshTimer);
    inFlightRefresh?.abort();
    inFlightRefresh = undefined;
  }

  async function mutate(path, options, complete, failed) {
    pendingMutations += 1;
    cancelRefresh();
    try {
      const result = await request(path, options);
      if (!signal.aborted) complete(result);
    } catch (error) {
      if (!signal.aborted) failed(error);
    } finally {
      pendingMutations -= 1;
      if (!pendingMutations) void refresh();
    }
  }

  function setActivity(connection, active) {
    showNotice();
    const path = `${connectionPath(connection.id)}/activity`;
    return mutate(path, { method: 'PUT', body: { active } }, (updated) => {
      items.get(updated.id)?.update(updated);
      if (active && updated.status === 'notConnected') {
        showNotice(`Could not start ${updated.displayName}.`, 'manual-start-failed', 'error');
      }
    }, (error) => {
      if (active) {
        showNotice(errorMessage(error, `Could not start ${connection.displayName}.`), 'manual-start-failed', 'error');
      } else {
        showNotice(`Could not stop ${connection.displayName}.`, 'manual-stop-failed', 'error');
      }
    });
  }

  function setDryRun(connection, enabled, showStatus) {
    const path = `${connectionPath(connection.id)}/dry-run`;
    return mutate(path, { method: 'PUT', body: { enabled } }, (updated) => {
      items.get(updated.id)?.update(updated);
    }, (error) => {
      showStatus(errorMessage(error, 'Could not change dry-run mode.'), 'error');
    });
  }

  function reprocessDryRun(connection, showStatus) {
    const path = `${connectionPath(connection.id)}/dry-run/reprocess`;
    return mutate(path, { method: 'POST', emptyAccepted: true }, () => {
      showStatus('Reprocessing requested.', 'success');
    }, (error) => {
      showStatus(errorMessage(error, 'Could not request reprocessing.'), 'error');
    });
  }

  function confirmDelete(connection, focusAfterClose) {
    showNotice();
    const dialog = document.getElementById('delete-connection').content.firstElementChild.cloneNode(true);
    const confirm = dialog.querySelector('[data-confirm]');
    const cancel = dialog.querySelector('[data-cancel]');
    const progress = dialog.querySelector('[data-delete-progress]');
    const error = dialog.querySelector('[data-delete-error]');
    let deleting = false;

    dialog.querySelector('[data-testid="connection-name"]').textContent = connection.displayName;
    dialog.querySelector('[data-testid="connection-address"]').textContent = connection.serverAddress;
    dialog.addEventListener('cancel', (event) => {
      if (deleting) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (signal.aborted) return;
      const target = focusAfterClose();
      if (target.isConnected) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else if (document.activeElement === document.body) {
        add.focus({ preventScroll: true });
      }
    }, { once: true });
    cancel.addEventListener('click', () => dialog.close());
    confirm.addEventListener('click', () => {
      if (deleting) return;
      deleting = true;
      confirm.setAttribute('aria-disabled', 'true');
      cancel.disabled = true;
      progress.hidden = false;
      error.hidden = true;

      void mutate(connectionPath(connection.id), { method: 'DELETE' }, () => {
        dialog.close();
        items.get(connection.id)?.element.remove();
        items.delete(connection.id);
        renderListState();
        showNotice('Connection deleted.', 'connection-deleted', 'success');
        add.focus({ preventScroll: true });
      }, (failure) => {
        deleting = false;
        confirm.removeAttribute('aria-disabled');
        cancel.disabled = false;
        progress.hidden = true;
        error.textContent = errorMessage(failure, 'Could not delete the connection.');
        error.hidden = false;
      });
    });

    root.append(dialog);
    dialog.showModal();
  }

  if (feedback) showNotice(feedback.message, feedback.id, 'success');
  add.addEventListener('click', routes.openAdd);
  root.querySelector('[data-retry]').addEventListener('click', refresh);
  compact.addEventListener('change', ({ matches }) => {
    for (const item of items.values()) item.setCompact(matches);
    const focused = document.activeElement;
    if (list.contains(focused)) focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, { signal });
  signal.addEventListener('abort', cancelRefresh, { once: true });
  void refresh();
}
