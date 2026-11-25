import { expect } from '@playwright/test';
import type { DeciderFixture } from '../fixtures/ai/decider';
import {
  deliverForDecision, expectQuestion, prepareMail, receiptQuestion, test,
} from '../support/ai';
import type { ConnectionScenario } from '../support/connections';
import { fileAiReceipts, receipts } from '../support/rules';
import { expectMessage, expectSortingState, sortingConnection } from '../support/sorting';

async function pendingReceipt(scenario: ConnectionScenario, ai: DeciderFixture) {
  const account = await sortingConnection(scenario, fileAiReceipts);
  await account.mailbox.addFolder('Personal/Keep');
  const mail = prepareMail('Receipt awaiting a decision');
  const hold = await ai.hold(mail.id, receiptQuestion);
  const delivered = Date.now();
  await account.mailbox.deliver(mail);
  await expectQuestion(ai, mail.id, receiptQuestion);
  expect(await hold.pending()).toBe(true);
  await expectMessage(account.mailbox, mail.id, 'INBOX', false);
  return { account, hold, id: mail.id, delivered };
}

type Change = 'read' | 'move' | 'delete';

async function changePending(scenario: ConnectionScenario, ai: DeciderFixture, change: Change) {
  const pending = await pendingReceipt(scenario, ai);
  const { id, account: { mailbox } } = pending;
  if (change === 'read') {
    await mailbox.setRead(id, true);
    await expectMessage(mailbox, id, 'INBOX', true);
  } else if (change === 'move') {
    await mailbox.move(id, 'Personal/Keep');
    await expectMessage(mailbox, id, 'Personal/Keep', false);
  } else {
    await mailbox.remove(id);
    await expect.poll(() => mailbox.inspectAll(id)).toEqual([]);
  }
  return pending;
}

test('TC 017-02 — The arrival remains unread while the receipt decision is pending', async ({ scenario, ai }, testInfo) => {
  const { account, id, hold, delivered } = await pendingReceipt(scenario, ai);
  const { firstSeen } = await ai.observe(id, receiptQuestion);
  const elapsedMs = firstSeen! - delivered;
  await testInfo.attach('Delivery to first receipt question', {
    body: JSON.stringify({ elapsedMs }), contentType: 'application/json',
  });
  await expectSortingState(account, [fileAiReceipts]);
  expect(await hold.pending()).toBe(true);
  await expectMessage(account.mailbox, id, 'INBOX', false);
});

for (const [change, title] of [
  ['read', 'TC 024-01 — Another client marks the pending message as read'],
  ['move', 'TC 024-02 — Another client moves the pending message'],
  ['delete', 'TC 024-03 — Another client deletes the pending message'],
] as const) {
  test(title, async ({ scenario, ai }) => {
    const { account, id } = await changePending(scenario, ai, change);
    // The test leaves the reply on hold; AIMAP can cancel a request for departed mail.
    await expectSortingState(account, [fileAiReceipts]);
    if (change === 'delete') await expect.poll(() => account.mailbox.inspectAll(id)).toEqual([]);
    else await expectMessage(account.mailbox, id, change === 'move' ? 'Personal/Keep' : 'INBOX', change === 'read');
  });
}

test('TC 024-04 — Applying a saved rule skips the message with its first decision pending', async ({ scenario, ai }) => {
  const { account, id, hold } = await pendingReceipt(scenario, ai);
  await ai.answer(id, receiptQuestion, true);
  await account.ui.edit(fileAiReceipts.title);
  await account.ui.applyExisting.check();
  await account.ui.save('edit');
  await hold.release(false);
  const next = await deliverForDecision(account.mailbox, ai, 'New receipt', { [receiptQuestion]: true });
  await expectMessage(account.mailbox, next, receipts, true);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMessage(account.mailbox, id, 'INBOX', false);
  expect(await ai.count(id, receiptQuestion)).toBe(1);
});

test('TC 025-02 — A matching rule moves the message another client already marked read', async ({ scenario, ai }) => {
  const { account, id, hold } = await changePending(scenario, ai, 'read');
  await hold.release(true);
  await expectMessage(account.mailbox, id, receipts, true);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMessage(account.mailbox, id, receipts, true);
});

for (const [change, answer, title] of [
  ['read', false, 'TC 025-01 — A nonmatching rule keeps the other client’s read flag'],
  ['move', false, 'TC 026-01 — A nonmatching rule keeps the message in its new folder'],
  ['move', true, 'TC 026-02 — A matching decision respects the other client’s move'],
  ['delete', true, 'TC 027-01 — Deleted mail stays gone and the next message is sorted'],
] as const) {
  test(title, async ({ scenario, ai }) => {
    const { account, id, hold } = await changePending(scenario, ai, change);
    await hold.release(answer);
    const next = await deliverForDecision(account.mailbox, ai, 'New receipt', { [receiptQuestion]: true });
    await expectMessage(account.mailbox, next, receipts, true);
    await expectSortingState(account, [fileAiReceipts]);
    if (change === 'delete') await expect.poll(() => account.mailbox.inspectAll(id)).toEqual([]);
    else await expectMessage(account.mailbox, id, change === 'move' ? 'Personal/Keep' : 'INBOX', change === 'read');
  });
}
