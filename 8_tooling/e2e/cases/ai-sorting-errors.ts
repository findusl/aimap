import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { expectEntries, freshMail, historyTime, markAsRead, moveTo, openActionHistory, performed } from '../support/action-history';
import { approvalQuestion, deliverForDecision, expectDecisionStatus, expectQuestion } from '../support/ai';
import { fileReceipts, readApproved, receipts } from '../support/rules';
import { expectMessage, expectSortingState } from '../support/sorting';

const orderedRules = [fileReceipts, readApproved];
const receiptMove = { rule: fileReceipts.title, action: moveTo(receipts) };
const approvedRead = { rule: readApproved.title, action: markAsRead };
const serverRefusal = /server.*(?:refus|reject|denied)|(?:refus|reject|denied).*server/i;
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
    const invoice = freshMail(mailbox, 'first invoice');
    await ai.answer(invoice.id, approvalQuestion, answer);
    const original = await mailbox.deliver(invoice);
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
  const invoice = freshMail(mailbox, 'invoice with a refused move');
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

chainCase('023-03', '023', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const invoice = freshMail(mailbox, 'invoice with a refused read action');
  await ai.answer(invoice.id, approvalQuestion, true);
  await mailbox.reject(invoice.id, 'read');
  await mailbox.deliver(invoice);
  // Observe the folder at the actual rejection, even if later actions change it.
  await expect.poll(() => mailbox.foldersAtFirstRejection(invoice.id, 'read')).toEqual([receipts]);
  step(2);
  await mailbox.allow(invoice.id, 'read');
  const next = freshMail(mailbox, 'next invoice');
  await ai.answer(next.id, approvalQuestion, true);
  await mailbox.deliver(next);
  await expectMessage(mailbox, next.id, receipts, true);
  step(3);
  await expectMessage(mailbox, invoice.id, receipts, false);
  const history = await openActionHistory(scenario, account.name);
  await expectEntries(history, invoice.subject, [
    { ...receiptMove, outcome: performed },
    { ...approvedRead, outcome: 'Failed', reason: serverRefusal },
  ]);
  await expectEntries(history, next.subject, [
    { ...receiptMove, outcome: performed },
    { ...approvedRead, outcome: performed },
  ]);
  await expectSortingState(account, orderedRules);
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

chainCase('023-05', '023', { managedOnly: true }, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  const time = chain.time!;
  const first = { ...freshMail(mailbox, 'invoice'), senderAddress: 'billing@shop.test' };
  const second = { id: mailbox.messageId(), subject: first.subject, senderAddress: 'billing@vendor.test' };
  const firstOutcome = Date.UTC(2026, 0, 2, 9);
  const secondOutcome = Date.UTC(2026, 0, 3, 10);
  try {
    step(1);
    await time.setWallTime(Date.UTC(2026, 0, 1, 8));
    const firstDecision = await ai.hold(first.id, approvalQuestion);
    await mailbox.deliver(first);
    await expect.poll(() => firstDecision.pending()).toBe(true);
    await time.setWallTime(firstOutcome);
    await firstDecision.release(true);
    await expectMessage(mailbox, first.id, receipts, true);

    step(2);
    const order = freshMail(mailbox, 'order reference');
    await ai.answer(order.id, approvalQuestion, false);
    await mailbox.deliver(order);
    const secondDecision = await ai.hold(second.id, approvalQuestion);
    await mailbox.deliver(second);
    await expect.poll(() => secondDecision.pending()).toBe(true);
    await time.setWallTime(secondOutcome);
    await secondDecision.release(true);
    await expectMessage(mailbox, second.id, receipts, true);
    await expectMessage(mailbox, order.id, 'INBOX', false);

    step(3);
    const history = await openActionHistory(scenario, account.name);
    const expected = [
      ...[receiptMove, approvedRead].map(action => ({ ...action, outcome: performed, sender: first.senderAddress, at: firstOutcome })),
      ...[receiptMove, approvedRead].map(action => ({ ...action, outcome: performed, sender: second.senderAddress, at: secondOutcome })),
    ];
    const { rows, matches } = await expectEntries(history, first.subject, expected);
    for (const [position, sender] of [second.senderAddress, second.senderAddress, first.senderAddress, first.senderAddress].entries()) {
      await expect(rows.nth(position).getByText(sender, { exact: true })).toBeVisible();
    }
    const times = await Promise.all(matches.map(historyTime));
    for (const earlier of times.filter(time => time.millis === firstOutcome)) {
      for (const later of times.filter(time => time.millis === secondOutcome)) {
        expect(later.label).not.toBe(earlier.label);
      }
    }
    await expectEntries(history, order.subject, []);

    step(4);
    await time.setWallTime(Date.UTC(2026, 0, 10, 12));
    const reopened = await openActionHistory(scenario, account.name);
    await expectEntries(reopened, order.subject, []);
    const { matches: reopenedMatches } = await expectEntries(reopened, first.subject, expected);
    expect(await Promise.all(reopenedMatches.map(historyTime))).toEqual(times);
    await expectSortingState(account, orderedRules);
  } finally {
    await time.setWallTime(null);
  }
});

chainCase('023-06', '023', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const first = freshMail(mailbox, 'invoice moved to intended folder');
  const firstDecision = await ai.hold(first.id, approvalQuestion);
  await mailbox.deliver(first);
  await expect.poll(() => firstDecision.pending()).toBe(true);

  step(2);
  await mailbox.move(first.id, receipts);
  await expectMessage(mailbox, first.id, receipts, false);
  await firstDecision.release(false);
  const second = freshMail(mailbox, 'invoice moved to a different folder');
  const decoy = await mailbox.deliver({ subject: second.subject, folder: receipts });
  const secondDecision = await ai.hold(second.id, approvalQuestion);
  await mailbox.deliver(second);
  await expect.poll(() => secondDecision.pending()).toBe(true);
  await mailbox.move(second.id, 'Personal/Keep');
  await expectMessage(mailbox, second.id, 'Personal/Keep', false);
  await secondDecision.release(false);

  step(3);
  const history = await openActionHistory(scenario, account.name);
  await expectEntries(history, first.subject, [{ ...receiptMove, outcome: 'Already done' }]);
  await expectEntries(history, second.subject, [{
    ...receiptMove, outcome: 'Skipped', reason: /(?:left|moved|no longer|gone|absent|disappeared).*inbox/i,
  }]);
  await expectSortingState(account, orderedRules);
  await expectMessage(mailbox, first.id, receipts, false);
  await expectMessage(mailbox, second.id, 'Personal/Keep', false);
  await expectMessage(mailbox, decoy, receipts, false);
});

chainCase('023-07', '023', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const invoice = freshMail(mailbox, 'invoice deleted while marking read');
  await ai.answer(invoice.id, approvalQuestion, true);
  await mailbox.removeDuringStore(invoice.id);
  await mailbox.deliver(invoice);
  await expect.poll(() => mailbox.foldersAtFirstRejection(invoice.id, 'read')).toEqual([receipts]);
  await expect.poll(() => mailbox.inspectAll(invoice.id)).toEqual([]);

  step(2);
  const next = await deliverForDecision(mailbox, ai, 'invoice after a concurrent deletion', { [approvalQuestion]: true });
  await expectMessage(mailbox, next, receipts, true);

  step(3);
  const history = await openActionHistory(scenario, account.name);
  await expectEntries(history, invoice.subject, [
    { ...receiptMove, outcome: performed },
    { ...approvedRead, outcome: 'Failed', reason: /disappear|no longer (?:exists|available|present)|removed|deleted|missing|could not (?:find|locate)/i },
  ]);
  await expectSortingState(account, orderedRules);
  expect(await mailbox.inspectAll(invoice.id)).toEqual([]);
});

chainCase('023-08', '023', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  step(1);
  const invoice = freshMail(mailbox, 'invoice interrupted by Stop');
  const hold = await ai.hold(invoice.id, approvalQuestion);
  await mailbox.deliver(invoice);
  await expect.poll(() => hold.pending()).toBe(true);
  await scenario.overview();
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  step(2);
  const skipped = { ...receiptMove, outcome: 'Skipped' as const, reason: /stop/i };
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, [skipped]);
  step(3);
  await ai.answer(invoice.id, approvalQuestion, true);
  await scenario.overview();
  await scenario.toggle(name);
  await expectMessage(mailbox, invoice.id, receipts, true);
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, [
    skipped, { ...receiptMove, outcome: performed }, { ...approvedRead, outcome: performed },
  ]);
  await expectSortingState(account, orderedRules);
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

chainCase('028-04', '028', { requires: { failure: 'move', failureSource: 'arrival' } }, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const id = chain.getMail('failed');
  const subject = chain.messageSubject(account.mailbox, id);
  step(1);
  const history = await openActionHistory(scenario, account.name);
  await expectEntries(history, subject, [
    { ...receiptMove, outcome: 'Failed', reason: serverRefusal },
    { ...approvedRead, outcome: 'Skipped', reason: /move.*(?:fail|refus)|(?:fail|refus).*move/i },
  ]);
  step(2);
  await expectMessage(account.mailbox, id, 'INBOX', false);
  await expectSortingState(account, orderedRules);
});

for (const { failure } of decisionFailures) {
  chainCase('028-05', '028', { variant: failure, requires: { failure, failureSource: 'arrival' } }, async ({ chain, scenario, step }) => {
    const account = chain.first;
    const id = chain.getMail('failed');
    const subject = chain.messageSubject(account.mailbox, id);
    step(1);
    const history = await openActionHistory(scenario, account.name);
    await expectEntries(history, subject, [{ ...receiptMove, outcome: 'Skipped', reason: approvalQuestion }]);
    step(2);
    await expectMessage(account.mailbox, id, 'INBOX', false);
    await expectSortingState(account, orderedRules);
  });
}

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
