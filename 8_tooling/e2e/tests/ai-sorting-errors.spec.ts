import { expect } from '@playwright/test';
import type { DeciderFixture } from '../fixtures/ai/decider';
import {
  approvalQuestion, deliverForDecision, expectDecisionStatus, expectQuestion, prepareMail, test,
} from '../support/ai';
import type { ConnectionScenario } from '../support/connections';
import { fileReceipts, readApproved, receipts } from '../support/rules';
import { expectMessage, expectSortingState, sortingConnection } from '../support/sorting';

const orderedRules = [fileReceipts, readApproved];
const decisionFailures = ['cannot-answer', 'unavailable'] as const;
type DecisionFailure = typeof decisionFailures[number];

async function failedMove(scenario: ConnectionScenario, ai: DeciderFixture) {
  const account = await sortingConnection(scenario, ...orderedRules);
  const invoice = prepareMail('invoice with a refused move');
  await ai.answer(invoice.id, approvalQuestion, true);
  await account.mailbox.reject(invoice.id, 'move');
  await account.mailbox.deliver(invoice);
  await expectQuestion(ai, invoice.id, approvalQuestion);
  await expect.poll(() => account.mailbox.rejectionCount(invoice.id, 'move')).toBeGreaterThan(0);
  await expectMessage(account.mailbox, invoice.id, 'INBOX', false);
  await account.mailbox.allow(invoice.id, 'move');
  expect(await ai.count(invoice.id, approvalQuestion)).toBe(1);
  return { account, failed: invoice.id };
}

async function failedDecision(scenario: ConnectionScenario, ai: DeciderFixture, failure: DecisionFailure) {
  const account = await sortingConnection(scenario, ...orderedRules);
  const original = await deliverForDecision(account.mailbox, ai, 'first invoice', { [approvalQuestion]: failure });
  await expectDecisionStatus(ai, original, approvalQuestion, failure === 'cannot-answer' ? 422 : 503);
  await expectMessage(account.mailbox, original, 'INBOX', false);

  await ai.answer(original, approvalQuestion, true);
  const next = await deliverForDecision(account.mailbox, ai, 'next invoice', { [approvalQuestion]: true });
  await expectMessage(account.mailbox, next, receipts, true);
  await expectMessage(account.mailbox, original, 'INBOX', false);
  expect(await ai.count(original, approvalQuestion)).toBe(1);
  return { account, failed: original };
}

for (const failure of decisionFailures) {
  test(`TC 023-01 — No collected actions run when the decision fails / ${failure}`, async ({ scenario, ai }) => {
    const { account } = await failedDecision(scenario, ai, failure);
    await expectSortingState(account, orderedRules);
  });
}

test('TC 023-02 — Refusing a move skips the remaining read action', async ({ scenario, ai }) => {
  const { account, failed } = await failedMove(scenario, ai);
  await expectSortingState(account, orderedRules);
  await expectMessage(account.mailbox, failed, 'INBOX', false);
});

test('TC 023-03 — The earlier move persists after marking read fails', async ({ scenario, ai }) => {
  const account = await sortingConnection(scenario, ...orderedRules);
  const invoice = prepareMail('invoice with a refused read action');
  await ai.answer(invoice.id, approvalQuestion, true);
  await account.mailbox.reject(invoice.id, 'read');
  await account.mailbox.deliver(invoice);
  // Observe the folder at the actual rejection, even if later actions change it.
  await expect.poll(() => account.mailbox.foldersAtFirstRejection(invoice.id, 'read')).toEqual([receipts]);
  await account.mailbox.allow(invoice.id, 'read');
  const next = await deliverForDecision(account.mailbox, ai, 'next invoice', { [approvalQuestion]: true });
  await expectMessage(account.mailbox, next, receipts, true);
  await expectSortingState(account, orderedRules);
  await expectMessage(account.mailbox, invoice.id, receipts, false);
});

test('TC 023-04 — Each message receives only the matching rules’ actions', async ({ scenario, ai }) => {
  const account = await sortingConnection(scenario, ...orderedRules);
  const invoice = await deliverForDecision(account.mailbox, ai, 'invoice', { [approvalQuestion]: false });
  const order = await deliverForDecision(account.mailbox, ai, 'order', { [approvalQuestion]: true });
  await expectQuestion(ai, invoice, approvalQuestion);
  await expectQuestion(ai, order, approvalQuestion);
  await expectMessage(account.mailbox, invoice, receipts, false);
  await expectMessage(account.mailbox, order, 'INBOX', true);
  await expectSortingState(account, orderedRules);
  await expectMessage(account.mailbox, invoice, receipts, false);
});

test('TC 028-01 — A later invoice is sorted after an earlier failure', async ({ scenario, ai }) => {
  const { account, failed } = await failedMove(scenario, ai);
  const next = await deliverForDecision(account.mailbox, ai, 'next invoice', { [approvalQuestion]: true });
  await expectMessage(account.mailbox, next, receipts, true);
  await expectSortingState(account, orderedRules);
  await expectMessage(account.mailbox, failed, 'INBOX', false);
});

async function stopAfterFailure(scenario: ConnectionScenario, ai: DeciderFixture, failure: DecisionFailure | 'move') {
  const state = failure === 'move'
    ? await failedMove(scenario, ai)
    : await failedDecision(scenario, ai, failure);
  const { account, failed } = state;
  await scenario.toggle(account.name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => account.mailbox.sessions()).toBe(0);
  await expectSortingState(account, orderedRules, 'Not connected');
  await expectMessage(account.mailbox, failed, 'INBOX', false);
  return state;
}

test('TC 028-02 — Stopping after an invoice failed leaves it unread', async ({ scenario, ai }) => {
  await stopAfterFailure(scenario, ai, 'move');
});

test('TC 028-03 — Applying the edited rule skips the failed invoice', async ({ scenario, ai }) => {
  const { account, failed } = await failedMove(scenario, ai);
  const order = await deliverForDecision(account.mailbox, ai, 'order', { [approvalQuestion]: true });
  await expectMessage(account.mailbox, order, 'INBOX', true);
  await account.mailbox.setRead(order, false);
  await expectMessage(account.mailbox, order, 'INBOX', false);
  await account.ui.edit(readApproved.title);
  await account.ui.applyExisting.check();
  await expectMessage(account.mailbox, order, 'INBOX', false);
  await account.ui.save('edit');
  await expectMessage(account.mailbox, order, 'INBOX', true);
  await expectSortingState(account, orderedRules);
  await expectMessage(account.mailbox, failed, 'INBOX', false);
});

for (const failure of ['move', ...decisionFailures] as const) {
  test(`TC 029-01 — Restart processes new mail and skips the failed invoice / ${failure}`, async ({ scenario, ai }) => {
    const { account, failed } = await stopAfterFailure(scenario, ai, failure);
    const next = await deliverForDecision(account.mailbox, ai, 'invoice received while stopped', { [approvalQuestion]: true });
    await expectMessage(account.mailbox, failed, 'INBOX', false);
    await expectMessage(account.mailbox, next, 'INBOX', false);
    await scenario.toggle(account.name);
    await scenario.expectState(account, 'Connected');
    await expectMessage(account.mailbox, next, receipts, true);

    // UC 150 queues rule saves behind catch-up, even if the new invoice was sorted first.
    await account.ui.edit(fileReceipts.title);
    await account.ui.applyExisting.check();
    await account.ui.save('edit');
    await expectSortingState(account, orderedRules);
    await expectMessage(account.mailbox, failed, 'INBOX', false);
    expect(await ai.count(failed, approvalQuestion)).toBe(1);
  });
}
