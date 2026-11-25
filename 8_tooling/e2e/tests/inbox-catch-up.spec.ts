import { expect } from '@playwright/test';
import { approvalQuestion, expectQuestion, prepareMail, receiptQuestion, test } from '../support/ai';
import { ConnectionScenario, expectNotice } from '../support/connections';
import { fileAiReceipts, fileAndRead, fileReceipts, readApproved, readInvoices, receiptCondition, receipts, RuleUI } from '../support/rules';
import { expectMessage, expectSortingState, sortingConnection } from '../support/sorting';

async function inboxBeforeFirstStart(scenario: ConnectionScenario) {
  const mailbox = await scenario.mailbox('IMAP_PUSH', { folders: ['Archive', receipts] });
  const first = await mailbox.deliver(prepareMail('first invoice'));
  const second = await mailbox.deliver(prepareMail('second invoice'));
  const saved = await scenario.add(mailbox);
  const account = { ...saved, ui: new RuleUI(scenario, saved.name), first, second };
  await expectSortingState(account, []);
  await expect.poll(() => mailbox.watchers()).toBeGreaterThan(0);
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
  return account;
}

async function saveRuleForFutureInvoices(scenario: ConnectionScenario) {
  const account = await inboxBeforeFirstStart(scenario);
  const { mailbox, ui, first, second } = account;
  await ui.begin(fileReceipts);
  await expect(ui.applyExisting).toBeChecked({ checked: false });
  await ui.save('add');
  await expectSortingState(account, [fileReceipts]);
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
  return account;
}

async function stopWithEarlierInvoices(scenario: ConnectionScenario) {
  const account = await saveRuleForFutureInvoices(scenario);
  const { mailbox, name, first, second } = account;
  await scenario.toggle(name);
  await expect.poll(() => mailbox.sessions()).toBe(0);
  await expectSortingState(account, [fileReceipts], 'Not connected');
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
  return account;
}

async function addWaitingInvoice(scenario: ConnectionScenario) {
  const account = await stopWithEarlierInvoices(scenario);
  const third = await account.mailbox.deliver({ subject: 'third invoice' });
  await expectSortingState(account, [fileReceipts], 'Not connected');
  for (const id of [account.first, account.second, third]) {
    await expectMessage(account.mailbox, id, 'INBOX', false);
  }
  return { ...account, third };
}

async function withRuleObserver(ui: RuleUI, observe: (observer: RuleUI) => Promise<void>) {
  const page = await ui.page.context().newPage();
  try {
    await observe(new RuleUI(new ConnectionScenario(page), ui.name));
  } finally {
    await page.close();
  }
}

test('TC 008-02 — A new rule leaves earlier invoices in the inbox by default', async ({ scenario }) => {
  const { mailbox, first, second } = await saveRuleForFutureInvoices(scenario);
  const fresh = await mailbox.deliver({ subject: 'new invoice after the rule was saved' });
  await expectMessage(mailbox, fresh, receipts, false);
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
});

test('TC 008-03 — Applying the new rule sorts only the earlier invoice still in the inbox', async ({ scenario }) => {
  const account = await inboxBeforeFirstStart(scenario);
  const { ui, mailbox, first, second } = account;
  await ui.begin(fileReceipts);
  await ui.applyExisting.check();
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
  await mailbox.move(second, 'Archive');
  await expectMessage(mailbox, second, 'Archive', false);
  await ui.save('add');
  await expectSortingState(account, [fileReceipts]);
  await expectMessage(mailbox, first, receipts, false);
  await expectMessage(mailbox, second, 'Archive', false);
});

test('TC 008-04 — A rejected move leaves the rule saved and the other invoice sorted', async ({ scenario }) => {
  const account = await inboxBeforeFirstStart(scenario);
  const { ui, mailbox, first, second } = account;
  await mailbox.reject(first, 'move');
  await ui.create(fileReceipts, { applyExisting: true });
  await expect.poll(() => mailbox.rejectionCount(first, 'move')).toBeGreaterThan(0);
  await expectMessage(mailbox, second, receipts, false);
  await expectMessage(mailbox, first, 'INBOX', false);
  await mailbox.allow(first, 'move');
  await expectSortingState(account, [fileReceipts]);
  await expectMessage(mailbox, first, 'INBOX', false);
});

test('TC 031-01 — Stopping preserves the saved rule and both earlier invoices', async ({ scenario }) => {
  await stopWithEarlierInvoices(scenario);
});

test('TC 031-02 — Applying a new AI rule leaves the earlier move rule idle', async ({ scenario, ai }) => {
  const account = await saveRuleForFutureInvoices(scenario);
  const { ui, mailbox, first, second } = account;
  await ai.answer(first, approvalQuestion, true);
  await ai.answer(second, approvalQuestion, false);
  await ui.create(readApproved, { applyExisting: true });
  await expectQuestion(ai, first, approvalQuestion);
  await expectQuestion(ai, second, approvalQuestion);
  await expectSortingState(account, [fileReceipts, readApproved]);
  await expectMessage(mailbox, first, 'INBOX', true);
  await expectMessage(mailbox, second, 'INBOX', false);
});

test('TC 031-03 — A saved rule resumes its pending evaluation after Stop and Start', async ({ scenario, ai }) => {
  const account = await saveRuleForFutureInvoices(scenario);
  const { ui, mailbox, name, first, second } = account;
  const originalDecision = await ai.hold(first, approvalQuestion);
  await ai.answer(second, approvalQuestion, false);
  await ui.create(readApproved, { applyExisting: true });
  await expectQuestion(ai, first, approvalQuestion);
  await expectMessage(mailbox, first, 'INBOX', false);

  await scenario.overview();
  expect(await originalDecision.pending()).toBe(true);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  await expectMessage(mailbox, first, 'INBOX', false);
  await mailbox.move(second, 'Archive');
  await expectMessage(mailbox, second, 'Archive', false);
  await ai.answer(first, approvalQuestion, true);
  await ai.answer(second, approvalQuestion, true);

  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expect.poll(() => ai.count(first, approvalQuestion)).toBe(2);
  await expectMessage(mailbox, first, 'INBOX', true);
  await expectMessage(mailbox, second, 'Archive', false);
  await expectSortingState(account, [fileReceipts, readApproved]);
});

test('TC 032-01 — A matching invoice waits in the inbox during a manual stop', async ({ scenario }) => {
  await addWaitingInvoice(scenario);
});

test('TC 033-01 — Resuming moves only the invoice delivered during the stop', async ({ scenario }) => {
  const account = await addWaitingInvoice(scenario);
  const { mailbox, name, first, second, third } = account;
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMessage(mailbox, third, receipts, false);
  await expectSortingState(account, [fileReceipts]);
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
});

test('TC 017-04 — Saving a rule during inbox catch-up includes the waiting invoice', async ({ scenario, ai }) => {
  const account = await sortingConnection(scenario, fileAiReceipts);
  const { ui, mailbox, name } = account;
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  const mail = prepareMail('invoice waiting at restart');
  const originalDecision = await ai.hold(mail.id, receiptQuestion);
  await mailbox.deliver(mail);
  await scenario.toggle(name);
  await expectQuestion(ai, mail.id, receiptQuestion);
  await ai.answer(mail.id, receiptQuestion, 0.7);

  await ui.edit(fileAiReceipts.title);
  const confidence = ui.condition('1').getByLabel('Minimum confidence (%)', { exact: true });
  await confidence.fill('60');
  await ui.applyExisting.check();
  await ui.saveButton.click();
  await expectNotice(ui.editor, 'rule-save-queued');
  await expect(scenario.page.getByTestId('rule-updated')).toBeHidden();
  await withRuleObserver(ui, (observer) => observer.expectDetails(fileAiReceipts));
  expect(await originalDecision.pending()).toBe(true);
  await expectMessage(mailbox, mail.id, 'INBOX', false);

  await originalDecision.release(false);
  await expectNotice(ui.region, 'rule-updated');
  await expectMessage(mailbox, mail.id, receipts, true);
  expect(await ai.count(mail.id, receiptQuestion)).toBe(2);
  await ui.edit(fileAiReceipts.title);
  await expect(confidence).toHaveValue('60');
  await expect(ui.applyExisting).not.toBeChecked();
  await confidence.fill(receiptCondition.confidence);
  await ui.save('edit');
  await expectSortingState(account, [fileAiReceipts]);
});

test('TC 037-06 — Retry an opted-in edit after the mailbox becomes unavailable', async ({ scenario }) => {
  const account = await sortingConnection(scenario, readInvoices);
  const { ui, mailbox, name } = account;
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  const earlier = await mailbox.deliver({ subject: 'earlier invoice' });
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMessage(mailbox, earlier, 'INBOX', true);
  // A save confirmation establishes that start-up catch-up has settled this arrival.
  await ui.edit(readInvoices.title);
  await ui.save('edit');

  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  await mailbox.setOnline(false);
  await withRuleObserver(ui, async (observer) => {
    await observer.scenario.overview();
    await observer.scenario.expectState(account, 'Reconnecting');
    await ui.saveButton.click();
    const failure = ui.editor.getByRole('alert', { name: 'Rule save error', exact: true });
    await expect(failure).toBeVisible();
    await expect(failure).toContainText('Could not check the inbox');
    await expect(ui.title).toHaveValue(fileAndRead.title);
    await expect(ui.folder).toHaveValue(receipts);
    await expect(ui.markRead).toBeChecked();
    await expect(ui.applyExisting).toBeChecked();
    await expect(ui.saveButton).toBeEnabled();
    await expectMessage(mailbox, earlier, 'INBOX', true);
    await observer.expectOrder(readInvoices.title);
    await observer.expectDetails(readInvoices);

    await mailbox.setOnline(true);
    await observer.scenario.overview();
    await observer.scenario.expectState(account, 'Connected');
  });
  await ui.save('edit');
  await expectMessage(mailbox, earlier, receipts, true);
  await expectSortingState(account, [fileAndRead]);
});
