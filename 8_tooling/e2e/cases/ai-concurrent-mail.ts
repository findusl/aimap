import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { deliverForDecision, expectQuestion, prepareMail, receiptQuestion } from '../support/ai';
import { fileAiReceipts, receipts } from '../support/rules';
import { expectMessage, expectSortingState } from '../support/sorting';

chainCase('017-02', '024', {}, async ({ chain, ai, step, testInfo }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const mail = prepareMail(mailbox, 'Receipt awaiting a decision');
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

chainCase('025-02', '017', {}, async ({ chain, step }) => {
  const account = chain.first;
  const { id, hold } = chain.getMail('pending');
  step(1);
  expect(await hold.pending()).toBe(true);
  await hold.release(true);
  step(2);
  await expectMessage(account.mailbox, id, receipts, true);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMessage(account.mailbox, id, receipts, true);
});

for (const [change, answer, caseId] of [
  ['read', false, '025-01'],
  ['move', false, '026-01'],
  ['move', true, '026-02'],
  ['delete', true, '027-01'],
] as const) {
  chainCase(caseId, '017', {}, async ({ chain, ai, step }) => {
    const account = chain.first;
    const { mailbox } = account;
    const { id, hold } = chain.getMail('pending');
    step(1);
    // The fixture closes the hold when AIMAP cancels a request for departed mail.
    // Releasing a closed hold is a no-op in the fixture.
    if (change === 'read') expect(await hold.pending()).toBe(true);
    await hold.release(answer);
    const next = await deliverForDecision(mailbox, ai, 'New receipt', { [receiptQuestion]: true });
    step(2);
    await expectMessage(mailbox, next, receipts, true);
    await expectSortingState(account, [fileAiReceipts]);
    if (change === 'delete') await expect.poll(() => mailbox.inspectAll(id)).toEqual([]);
    else await expectMessage(mailbox, id, change === 'move' ? 'Personal/Keep' : 'INBOX', change === 'read');
  });
}
