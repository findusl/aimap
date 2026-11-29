import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { expectEntries, freshMail, markAsRead, moveTo, openActionHistory, performed } from '../support/action-history';
import { deliverForDecision, expectDecisionStatus, expectQuestion, prepareMail, receiptQuestion } from '../support/ai';
import { fileAiReceipts, receipts } from '../support/rules';
import { expectMessage, expectSortingState } from '../support/sorting';

chainCase('017-02', '024', {}, async ({ chain, ai, step, testInfo }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const mail = freshMail(mailbox, 'Receipt awaiting a decision');
  const hold = await ai.hold(mail.id, receiptQuestion);
  const delivered = Date.now();
  await mailbox.deliver(mail);
  step(2);
  await expectQuestion(ai, mail.id, receiptQuestion);
  const { firstSeen } = await ai.observe(mail.id, receiptQuestion);
  const elapsedMs = firstSeen! - delivered;
  await testInfo.attach('Delivery to first receipt question', {
    body: JSON.stringify({ elapsedMs }), contentType: 'application/json',
  });
  await expectSortingState(account, [fileAiReceipts]);
  expect(await hold.pending()).toBe(true);
  await expectMessage(mailbox, mail.id, 'INBOX', false);
  chain.mail.pending = { id: mail.id, hold };
});

for (const [change, id, destination] of [
  ['read', '024-01', '025'],
  ['move', '024-02', '026'],
  ['delete', '024-03', '027'],
] as const) {
  chainCase(id, destination, {}, async ({ chain, step }) => {
    const account = chain.first;
    const { mailbox } = account;
    const { id, hold } = chain.getMail('pending');
    step(1);
    expect(await hold.pending()).toBe(true);
    if (change === 'read') await mailbox.setRead(id, true);
    else if (change === 'move') await mailbox.move(id, 'Personal/Keep');
    else await mailbox.remove(id);
    step(2);
    await expectSortingState(account, [fileAiReceipts]);
    if (change === 'delete') await expect.poll(() => mailbox.inspectAll(id)).toEqual([]);
    else await expectMessage(mailbox, id, change === 'move' ? 'Personal/Keep' : 'INBOX', change === 'read');
    if (change === 'read') expect(await hold.pending()).toBe(true);
  });
}

chainCase('024-04', '017', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox, ui } = account;
  const { id, hold } = chain.getMail('pending');
  step(1);
  expect(await hold.pending()).toBe(true);
  await ai.answer(id, receiptQuestion, true);
  await chain.answerForCarriedInbox(mailbox, receiptQuestion);
  await ui.edit(fileAiReceipts.title);
  await ui.applyExisting.check();
  await ui.save('edit');
  step(2);
  await hold.release(false);
  const next = await deliverForDecision(mailbox, ai, 'New receipt', { [receiptQuestion]: true });
  step(3);
  await expectMessage(mailbox, next, receipts, true);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMessage(mailbox, id, 'INBOX', false);
  expect(await ai.count(id, receiptQuestion)).toBe(1);
});

chainCase('025-02', '017', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { id, hold } = chain.getMail('pending');
  step(1);
  expect(await hold.pending()).toBe(true);
  await hold.release(true);
  await expectMessage(account.mailbox, id, receipts, true);

  step(2);
  await expectEntries(await openActionHistory(scenario, account.name), chain.messageSubject(account.mailbox, id), [
    { rule: fileAiReceipts.title, action: moveTo(receipts), outcome: performed },
    { rule: fileAiReceipts.title, action: markAsRead, outcome: 'Already done' },
  ]);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMessage(account.mailbox, id, receipts, true);
});

for (const [change, answer, caseId] of [
  ['read', false, '025-01'],
  ['move', false, '026-01'],
  ['move', true, '026-02'],
  ['delete', true, '027-01'],
] as const) {
  chainCase(caseId, '017', {}, async ({ chain, scenario, ai, step }) => {
    const account = chain.first;
    const { mailbox } = account;
    const { id, hold } = chain.getMail('pending');
    step(1);
    // The fixture closes the hold when AIMAP cancels a request for departed mail.
    // Releasing a closed hold is a no-op in the fixture.
    if (change === 'read') expect(await hold.pending()).toBe(true);
    await hold.release(answer);
    const next = freshMail(mailbox, 'New receipt');
    await ai.answer(next.id, receiptQuestion, true);
    await mailbox.deliver(next);
    step(2);
    await expectMessage(mailbox, next.id, receipts, true);
    if (change === 'delete') await expect.poll(() => mailbox.inspectAll(id)).toEqual([]);
    else await expectMessage(mailbox, id, change === 'move' ? 'Personal/Keep' : 'INBOX', change === 'read');
    if (caseId === '025-01') {
      const history = await openActionHistory(scenario, account.name);
      await expectEntries(history, next.subject, [
        { rule: fileAiReceipts.title, action: moveTo(receipts), outcome: performed },
        { rule: fileAiReceipts.title, action: markAsRead, outcome: performed },
      ]);
      await expectEntries(history, chain.messageSubject(mailbox, id), []);
    }
    await expectSortingState(account, [fileAiReceipts]);
  });
}

chainCase('017-09', '017', {}, async ({ chain, ai, step, testInfo }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const flagged = prepareMail(mailbox, 'Receipt marked for deletion');
  const next = prepareMail(mailbox, 'Later receipt');
  await ai.answer(flagged.id, receiptQuestion, true);
  await ai.answer(next.id, receiptQuestion, true);
  await mailbox.deliverBatch([{ ...flagged, deleted: true }, next]);

  step(2);
  await expectMessage(mailbox, next.id, receipts, true);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMessage(mailbox, flagged.id, 'INBOX', false, { deleted: true });
  const observations = {
    flagged: await ai.observe(flagged.id, receiptQuestion),
    later: await ai.observe(next.id, receiptQuestion),
  };
  await testInfo.attach('Provider observations after the later receipt was filed', {
    body: JSON.stringify(observations), contentType: 'application/json',
  });
  expect(observations.flagged.count, 'The provider must receive no question about the flagged receipt').toBe(0);
});

chainCase('017-10', '017', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const processed = prepareMail(mailbox, 'Receipt whose original decision was no');
  const skipped = prepareMail(mailbox, 'Receipt marked for deletion before sorting');
  const later = prepareMail(mailbox, 'Later message with no matching rule');
  await ai.answer(skipped.id, receiptQuestion, true);
  await ai.answer(processed.id, receiptQuestion, false);
  await ai.answer(later.id, receiptQuestion, false);
  await mailbox.deliverBatch([processed, { ...skipped, deleted: true }, later]);
  // The later decision proves progress past both messages without changing the mailbox.
  await expectDecisionStatus(ai, later.id, receiptQuestion, 200);
  await expectMessage(mailbox, skipped.id, 'INBOX', false, { deleted: true });
  expect(await ai.count(skipped.id, receiptQuestion)).toBe(0);
  await expectMessage(mailbox, processed.id, 'INBOX', false, { deleted: false });
  expect(await ai.count(processed.id, receiptQuestion)).toBe(1);

  step(2);
  await mailbox.setDeleted(processed.id, true);
  await expectMessage(mailbox, processed.id, 'INBOX', false, { deleted: true });
  await ai.answer(processed.id, receiptQuestion, true);
  await mailbox.setDeleted(processed.id, false);
  // The earlier UID was restored first, so sorting the later receipt also tests that it was skipped.
  await mailbox.setDeleted(skipped.id, false);
  await expectMessage(mailbox, skipped.id, receipts, true, { deleted: false });
  expect(await ai.count(skipped.id, receiptQuestion)).toBe(1);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMessage(mailbox, processed.id, 'INBOX', false, { deleted: false });
  expect(await ai.count(processed.id, receiptQuestion)).toBe(1);
});

chainCase('024-05', '017', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  const { id, hold } = chain.getMail('pending');
  step(1);
  expect(await hold.pending()).toBe(true);
  await mailbox.setDeleted(id, true);
  await expectMessage(mailbox, id, 'INBOX', false, { deleted: true });

  step(2);
  const next = await deliverForDecision(mailbox, ai, 'Later receipt', { [receiptQuestion]: true });
  await expectMessage(mailbox, next, receipts, true);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMessage(mailbox, id, 'INBOX', false, { deleted: true });
  expect(await ai.count(id, receiptQuestion)).toBe(1);
});
