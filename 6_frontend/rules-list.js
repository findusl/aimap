import { errorMessage, request, rulePath } from './api.js';

export function activateRulesList(root, { connectionId, rules, signal, onAdd, onEdit }) {
  const savedRules = root.querySelector('[data-saved-rules]');
  const list = savedRules.querySelector('[aria-label="Saved rules"]');
  const empty = root.querySelector('[data-testid="no-saved-rules"]');
  const add = root.querySelector('[data-add-rule]');
  const notice = root.querySelector('[data-rule-feedback]');
  const listError = root.querySelector('[data-rule-list-error]');
  const path = rulePath(connectionId);
  let busy = false;

  function showFeedback(message = '', testId) {
    notice.textContent = message;
    notice.hidden = !message;
    if (testId) notice.dataset.testid = testId;
    else delete notice.dataset.testid;
  }

  function render() {
    const entries = rules.map(({ id, rule }, index) => {
      const row = document.getElementById('saved-rule').content.firstElementChild.cloneNode(true);
      const edit = row.querySelector('[data-edit-rule]');
      const remove = row.querySelector('[data-delete-rule]');
      const up = row.querySelector('[data-move-up]');
      const down = row.querySelector('[data-move-down]');
      const moveAction = row.querySelector('[data-rule-move]');
      const { moveToFolder, markAsRead } = rule.actions;
      row.dataset.ruleId = id;
      row.querySelector('[data-testid="rule-title"]').textContent = rule.title;
      row.querySelector('[data-rule-position]').textContent = index + 1;
      row.querySelector('[data-rule-continuation]').textContent = rule.continueAfterMatch
        ? 'Continue after match' : 'Stop after match';
      if (moveToFolder !== undefined) {
        moveAction.textContent = `Move to ${moveToFolder}`;
        moveAction.hidden = false;
      }
      row.querySelector('[data-rule-read]').hidden = !markAsRead;
      up.disabled = index === 0;
      down.disabled = index === rules.length - 1;
      edit.onclick = () => { if (!busy) onEdit(id); };
      remove.onclick = () => { if (!busy) confirmDelete(id, rule.title); };
      up.onclick = () => void move(index, -1, up);
      down.onclick = () => void move(index, 1, down);
      return row;
    });
    list.replaceChildren(...entries);
    empty.hidden = entries.length > 0;
    savedRules.hidden = entries.length === 0;
  }

  async function refresh() {
    try {
      const updated = await request(path, { signal });
      if (!signal.aborted) rules = updated;
    } catch (error) {
      if (signal.aborted) return;
      listError.textContent = errorMessage(error, 'Could not refresh saved rules.');
      listError.hidden = false;
    }
    if (!signal.aborted) render();
  }

  function setBusy(value) {
    busy = value;
    for (const button of [add, ...list.querySelectorAll('button')]) {
      if (busy) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    }
  }

  async function move(index, offset, trigger) {
    if (busy || trigger.disabled) return;
    const entry = rules[index];
    const destination = index + offset;
    const focusMoved = document.activeElement === trigger;
    setBusy(true);
    showFeedback();
    listError.hidden = true;
    try {
      await request(`${rulePath(connectionId, entry.id)}/position`, { method: 'PUT', body: { position: destination + 1 } });
      if (signal.aborted) return;
      rules.splice(index, 1);
      rules.splice(destination, 0, entry);
      await refresh();
      if (signal.aborted) return;
      if (focusMoved && document.activeElement === document.body) {
        const row = [...list.children].find(({ dataset }) => dataset.ruleId === entry.id);
        const direction = row?.querySelector(offset < 0 ? '[data-move-up]' : '[data-move-down]');
        (direction && !direction.disabled ? direction : row?.querySelector('[data-edit-rule]') ?? add).focus();
      }
    } catch (error) {
      if (signal.aborted) return;
      listError.textContent = errorMessage(error, 'Could not move the rule.');
      listError.hidden = false;
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  function confirmDelete(id, title) {
    const dialog = document.getElementById('delete-rule').content.firstElementChild.cloneNode(true);
    const confirm = dialog.querySelector('[data-confirm]');
    const cancel = dialog.querySelector('[data-cancel]');
    const deletionError = dialog.querySelector('[data-delete-error]');
    showFeedback();
    listError.hidden = true;
    dialog.querySelector('[data-testid="rule-title"]').textContent = title;

    dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    cancel.onclick = () => dialog.close();
    confirm.onclick = async () => {
      if (busy) return;
      setBusy(true);
      confirm.setAttribute('aria-disabled', 'true');
      cancel.disabled = true;
      deletionError.hidden = true;
      try {
        await request(rulePath(connectionId, id), { method: 'DELETE' });
        if (signal.aborted) return;
        rules = rules.filter((entry) => entry.id !== id);
        await refresh();
        if (signal.aborted) return;
        dialog.close();
        add.focus();
        showFeedback('Rule deleted.', 'rule-deleted');
      } catch (error) {
        if (signal.aborted) return;
        confirm.removeAttribute('aria-disabled');
        cancel.disabled = false;
        deletionError.textContent = errorMessage(error, 'Could not delete the rule.');
        deletionError.hidden = false;
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    };

    root.append(dialog);
    dialog.showModal();
  }

  add.onclick = () => { if (!busy) onAdd(); };
  add.disabled = false;
  render();
}
