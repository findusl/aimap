import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { approvalQuestion, deliverForDecision, expectDecisionStatus, expectQuestion, prepareMail } from '../support/ai';
import { fileReceipts, readApproved, receipts } from '../support/rules';
import { expectMessage, expectSortingState } from '../support/sorting';

const orderedRules = [fileReceipts, readApproved];
const decisionFailures = [
  { failure: 'cannot-answer', answer: 'cannot-answer', status: 422 },
  { failure: 'unavailable', answer: 'unavailable', status: 503 },
  { failure: 'invalid-true-probability', answer: { malformed: { type: 'noul', noul: 1.01 } }, status: 200 },
] as const;

for (const { failure, answer, status } of decisionFailures) {
  chainCase('023-01', '028', { variant: failure, produces: { failure, failureSource: 'arrival' } }, async ({ chain, ai, step }) => {
    const account = chain.first;
    const { mailbox } = account;
    step(1);
    const original = await deliverForDecision(mailbox, ai, 'first invoice', { [approvalQuestion]: answer });
    await expectDecisionStatus(ai, original, approvalQuestion, status);
    await expectMessage(mailbox, original, 'INBOX', false);
    step(2);
    await ai.answer(original, approvalQuestion, true);
    const next = await deliverForDecision(mailbox, ai, 'next invoice', { [approvalQuestion]: true });
    await expectMessage(mailbox, next, receipts, true);
    await expectMessage(mailbox, original, 'INBOX', false);
    expect(await ai.count(original, approvalQuestion)).toBe(1);
    await expectSortingState(account, orderedRules);
    chain.mail.failed = original;
  });
}

chainCase('023-02', '028', { produces: { failure: 'move', failureSource: 'arrival' } }, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const invoice = prepareMail(mailbox, 'invoice with a refused move');
  await ai.answer(invoice.id, approvalQuestion, true);
  await mailbox.reject(invoice.id, 'move');
  await mailbox.deliver(invoice);
  await expectQuestion(ai, invoice.id, approvalQuestion);
  await expect.poll(() => mailbox.rejectionCount(invoice.id, 'move')).toBeGreaterThan(0);
  step(2);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  await mailbox.allow(invoice.id, 'move');
  expect(await ai.count(invoice.id, approvalQuestion)).toBe(1);
  await expectSortingState(account, orderedRules);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  chain.mail.failed = invoice.id;
});

chainCase('023-03', '023', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const invoice = prepareMail(mailbox, 'invoice with a refused read action');
  await ai.answer(invoice.id, approvalQuestion, true);
  await mailbox.reject(invoice.id, 'read');
  await mailbox.deliver(invoice);
  // Observe the folder at the actual rejection, even if later actions change it.
  await expect.poll(() => mailbox.foldersAtFirstRejection(invoice.id, 'read')).toEqual([receipts]);
  step(2);
  await mailbox.allow(invoice.id, 'read');
  const next = await deliverForDecision(mailbox, ai, 'next invoice', { [approvalQuestion]: true });
  await expectMessage(mailbox, next, receipts, true);
  step(3);
  await expectSortingState(account, orderedRules);
  await expectMessage(mailbox, invoice.id, receipts, false);
});

chainCase('023-04', '023', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const invoice = await deliverForDecision(mailbox, ai, 'invoice', { [approvalQuestion]: false });
  const order = await deliverForDecision(mailbox, ai, 'order', { [approvalQuestion]: true });
  step(2);
  await expectQuestion(ai, invoice, approvalQuestion);
  await expectQuestion(ai, order, approvalQuestion);
  await expectMessage(mailbox, invoice, receipts, false);
  await expectMessage(mailbox, order, 'INBOX', true);
  await expectSortingState(account, orderedRules);
  await expectMessage(mailbox, invoice, receipts, false);
});

chainCase('028-01', '028', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  const failed = chain.getMail('failed');
  step(1);
  const next = await deliverForDecision(mailbox, ai, 'next invoice', { [approvalQuestion]: true });
  step(2);
  await expectMessage(mailbox, next, receipts, true);
  await expectSortingState(account, orderedRules);
  await expectMessage(mailbox, failed, 'INBOX', false);
});

chainCase('028-02', '029', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  step(1);
  await scenario.toggle(account.name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => account.mailbox.sessions()).toBe(0);
  step(2);
  await expectSortingState(account, orderedRules, 'Not connected');
  await expectMessage(account.mailbox, chain.getMail('failed'), 'INBOX', false);
});

chainCase('028-03', '028', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox, ui } = account;
  const failed = chain.getMail('failed');
  step(1);
  const order = await deliverForDecision(mailbox, ai, 'order', { [approvalQuestion]: true });
  await expectMessage(mailbox, order, 'INBOX', true);
  await mailbox.setRead(order, false);
  await expectMessage(mailbox, order, 'INBOX', false);
  step(2);
  await ai.answer(order, approvalQuestion, true);
  await ai.answer(failed, approvalQuestion, true);
  await chain.answerForCarriedInbox(mailbox, approvalQuestion);
  await ui.edit(readApproved.title);
  await ui.applyExisting.check();
  await expectMessage(mailbox, order, 'INBOX', false);
  await ui.save('edit');
  step(3);
  await expectMessage(mailbox, order, 'INBOX', true);
  await expectSortingState(account, orderedRules);
  await expectMessage(mailbox, failed, 'INBOX', false);
  expect(await ai.count(failed, approvalQuestion)).toBe(1);
});

for (const failure of ['move', ...decisionFailures.map(({ failure }) => failure)] as const) {
  chainCase('029-01', '028', { variant: failure, requires: { failure, failureSource: 'arrival' } }, async ({ chain, scenario, ai, step }) => {
    const account = chain.first;
    const { mailbox, ui } = account;
    const failed = chain.getMail('failed');
    step(1);
    const next = await deliverForDecision(mailbox, ai, 'invoice received while stopped', { [approvalQuestion]: true });
    await expectMessage(mailbox, failed, 'INBOX', false);
    await expectMessage(mailbox, next, 'INBOX', false);
    step(2);
    await scenario.toggle(account.name);
    await scenario.expectState(account, 'Connected');
    step(3);
    await expectMessage(mailbox, next, receipts, true);

    // UC 150 queues rule saves behind catch-up, even if the new invoice was sorted first.
    await ui.edit(fileReceipts.title);
    await ui.applyExisting.check();
    await ui.save('edit');
    step(4);
    await expectSortingState(account, orderedRules);
    await expectMessage(mailbox, failed, 'INBOX', false);
    expect(await ai.count(failed, approvalQuestion)).toBe(1);
  });
}
