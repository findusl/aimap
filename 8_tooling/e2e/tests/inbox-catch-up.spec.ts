import { expect } from '@playwright/test';
import { approvalQuestion, expectQuestion, prepareMail, receiptQuestion, test } from '../support/ai';
import { expectNotice, type ConnectionScenario } from '../support/connections';
import { fileAiReceipts, fileReceipts, readApproved, receipts, RuleUI } from '../support/rules';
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

test('TC 008-02 — A new rule leaves earlier invoices in the inbox by default', async ({ scenario }) => {
  await saveRuleForFutureInvoices(scenario);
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
  await ai.answer(mail.id, receiptQuestion, true);

  await ui.edit(fileAiReceipts.title);
  await ui.applyExisting.check();
  await ui.saveButton.click();
  await expectNotice(scenario.page, 'rule-save-queued');
  await expect(ui.region.getByTestId('rule-updated')).toBeHidden();
  expect(await originalDecision.pending()).toBe(true);
  await expectMessage(mailbox, mail.id, 'INBOX', false);

  await originalDecision.release(false);
  await expectNotice(ui.region, 'rule-updated');
  await expectMessage(mailbox, mail.id, receipts, true);
  await expectSortingState(account, [fileAiReceipts]);
  expect(await ai.count(mail.id, receiptQuestion)).toBe(2);
});
