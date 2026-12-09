import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { expectEntries, freshMail, markAsRead, moveTo, openActionHistory, performed } from '../support/action-history';
import { deliverForDecision, prepareMail, receiptQuestion } from '../support/ai';
import { connectionsOverview } from '../support/connection-editor';
import {
  fileAiReceipts, fileAndRead, fileReceipts, readInvoices, readShopMail, receipts, review, reviewInvoices,
} from '../support/rules';
import {
  expectFilingPair, expectMessage, expectSortingState, savedTextExample, textDelivery, textRuleExamples,
} from '../support/sorting';

for (const example of textRuleExamples) {
  chainCase('013-01', '013', { variant: example.key, requires: { textRule: example.key } }, async ({ chain, step }) => {
    const account = chain.first;
    step(1);
    const misses = [textDelivery(example, false)];
    if (example.comparison !== 'Matches regex') {
      misses.push(textDelivery({ ...example, match: example.match.toUpperCase() }, true));
    }
    const inboxMessages = await account.mailbox.deliverBatch(misses);
    step(2);
    const matching = await account.mailbox.deliver(textDelivery(example, true));
    await expectMessage(account.mailbox, matching, receipts, false);
    await expectSortingState(account, [example.rule]);
    for (const id of inboxMessages) await expectMessage(account.mailbox, id, 'INBOX', false);
  });
}

chainCase('013-02', '013', {}, async ({ chain, step }) => {
  const account = chain.first;
  const example = savedTextExample(chain.state.textRule);
  step(1);
  const matching = textDelivery(example, true);
  const outside = await account.mailbox.deliver({ ...matching, folder: 'Home/Receipts' });
  const inside = await account.mailbox.deliver(matching);
  step(2);
  await expectMessage(account.mailbox, inside, receipts, false);
  await expectMessage(account.mailbox, outside, 'Home/Receipts', false);
  await expectSortingState(account, [example.rule]);
});

chainCase('013-12', '013', { managedOnly: true }, async ({ chain, scenario, page, step }) => {
  const account = chain.first;
  const overview = connectionsOverview(page);
  const notice = overview.getByRole('status').and(overview.getByTestId('manual-stop-failed'));
  await scenario.expectState(account, 'Connected');
  const { rule } = savedTextExample(chain.state.textRule);

  step(1);
  await expect(notice).toBeHidden();
  await chain.withRejectedStop(account, async () => {
    await scenario.toggle(account.name);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(account.name, { useInnerText: true });
    await expect(notice).toContainText(/\bstop(?:ped|ping)?\b/i, { useInnerText: true });
  });

  step(2);
  await scenario.overview();
  await scenario.expectState(account, 'Connected');
  await expectSortingState(account, [rule]);
});

chainCase('013-13', '013', { requires: { textRule: 'Subject / Contains' } }, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const blocked = freshMail(mailbox, 'invoice whose flags cannot be read');
  await mailbox.reject(blocked.id, 'flags');
  await mailbox.deliver(blocked);
  await expect.poll(() => mailbox.rejectionCount(blocked.id, 'flags')).toBe(1);
  await expectMessage(mailbox, blocked.id, 'INBOX', false);
  step(2);
  const next = await mailbox.deliver(freshMail(mailbox, 'later invoice after a refused flag check'));
  await expectMessage(mailbox, next, receipts, false);
  await expectEntries(await openActionHistory(scenario, account.name), blocked.subject, [{
    rule: fileReceipts.title, action: moveTo(receipts), outcome: 'Skipped', reason: /read.*(?:flags|message)|mailbox check/i,
  }]);
  await expectMessage(mailbox, blocked.id, 'INBOX', false);
  await expectSortingState(account, [fileReceipts]);
});

chainCase('013-14', '013', { requires: { textRule: 'Subject / Contains' } }, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  step(1);
  const first = freshMail(mailbox, 'invoice moved as requested');
  const second = freshMail(mailbox, 'invoice moved elsewhere');
  await mailbox.moveDuringMove(first.id, receipts);
  await mailbox.moveDuringMove(second.id, 'Personal/Keep');
  await mailbox.deliverBatch([first, second]);
  await expectMessage(mailbox, first.id, receipts, false);
  await expectMessage(mailbox, second.id, 'Personal/Keep', false);
  step(2);
  const history = await openActionHistory(scenario, account.name);
  const move = { rule: fileReceipts.title, action: moveTo(receipts) };
  await expectEntries(history, first.subject, [{ ...move, outcome: 'Already done' }]);
  await expectEntries(history, second.subject, [{ ...move, outcome: 'Failed', reason: /confirm/i }]);
  await expectSortingState(account, [fileReceipts]);
});

chainCase('014-01', '037', {}, async ({ chain, step }) => {
  const account = chain.first;
  step(1);
  const [invoice, order] = await account.mailbox.deliverBatch([freshMail(account.mailbox, 'your invoice'), { subject: 'your order' }]);
  step(2);
  await expectMessage(account.mailbox, invoice, 'INBOX', true);
  await expectMessage(account.mailbox, order, 'INBOX', false);
  await expectSortingState(account, [readInvoices]);
  await expectMessage(account.mailbox, order, 'INBOX', false);
  chain.mail.processed = invoice;
});

chainCase('015-01', '015', {}, async ({ chain, step }) => {
  const account = chain.first;
  step(1);
  const [invoice, order] = await account.mailbox.deliverBatch([{ subject: 'your invoice' }, { subject: 'your order' }]);
  step(2);
  await expectMessage(account.mailbox, invoice, receipts, true);
  await expectMessage(account.mailbox, order, 'INBOX', false);
  await expectSortingState(account, [fileAndRead]);
  await expectMessage(account.mailbox, order, 'INBOX', false);
});

chainCase('016-01', '016', {}, async ({ chain, step }) => {
  const account = chain.first;
  step(1);
  const [robotInvoice, personalOrder, robotOrder, otherInvoice] = await account.mailbox.deliverBatch([
    { senderName: 'Robot Billing', senderAddress: 'sender@shop.test', subject: 'your invoice' },
    { senderName: 'Person', senderAddress: 'sender@shop.test', subject: 'your order' },
    { senderName: 'Robot Billing', senderAddress: 'sender@shop.test', subject: 'your order' },
    { senderName: 'Person', senderAddress: 'sender@other.test', subject: 'your invoice' },
  ]);
  step(2);
  await expectMessage(account.mailbox, robotInvoice, 'INBOX', true);
  await expectMessage(account.mailbox, personalOrder, 'INBOX', true);
  await expectMessage(account.mailbox, robotOrder, 'INBOX', false);
  await expectMessage(account.mailbox, otherInvoice, 'INBOX', false);
  await expectSortingState(account, [readShopMail]);
  await expectMessage(account.mailbox, robotOrder, 'INBOX', false);
  await expectMessage(account.mailbox, otherInvoice, 'INBOX', false);
});

chainCase('020-01', '020', {}, async ({ chain, step }) => {
  const account = chain.first;
  step(1);
  const id = await account.mailbox.deliver({ subject: 'invoice' });
  step(2);
  await expectMessage(account.mailbox, id, review, false);
  await expectSortingState(account, [fileReceipts, reviewInvoices]);
});

for (const [id, clearsRead] of [['020-06', false], ['020-07', true]] as const) {
  chainCase(id, '020', {}, async ({ chain, scenario, step }) => {
    const account = chain.first;
    const { ui, mailbox } = account;
    step(1);
    await ui.edit(fileReceipts.title);
    await ui.move.uncheck();
    await ui.markRead.check();
    await expect(ui.continueAfter).toBeChecked();
    await ui.save('edit');

    step(2);
    const invoice = freshMail(mailbox, 'invoice with concurrent read change');
    if (clearsRead) {
      await mailbox.unreadDuringStore(invoice.id);
      await mailbox.deliver(invoice);
      await expect.poll(() => mailbox.clearedReadDuringStore(invoice.id)).toBe(true);
    } else {
      await mailbox.readBeforeRefusal(invoice.id);
      await mailbox.deliver(invoice);
      await expect.poll(() => mailbox.foldersAtFirstRejection(invoice.id, 'read')).toEqual(['INBOX']);
    }

    step(3);
    const next = freshMail(mailbox, 'invoice with an ordinary read action');
    await mailbox.deliver(next);
    await expectMessage(mailbox, next.id, review, true);
    await expectMessage(mailbox, invoice.id, clearsRead ? 'INBOX' : review, !clearsRead);

    if (!clearsRead) {
      step(4);
      const history = await openActionHistory(scenario, account.name);
      const move = { rule: reviewInvoices.title, action: moveTo(review), outcome: performed };
      await expectEntries(history, invoice.subject, [
        { rule: fileReceipts.title, action: markAsRead, outcome: 'Already done' }, move,
      ]);
      await expectEntries(history, next.subject, [
        { rule: fileReceipts.title, action: markAsRead, outcome: performed }, move,
      ]);
    }

    step(clearsRead ? 4 : 5);
    await ui.edit(fileReceipts.title);
    await ui.chooseFolder(receipts);
    await ui.markRead.uncheck();
    await ui.save('edit');
    await expectSortingState(account, [fileReceipts, reviewInvoices]);
  });
}

chainCase('020-05', '020', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { mailbox, ui } = account;
  const returnToInbox = { ...fileAiReceipts, title: 'Return receipts to the inbox', position: 3, folder: 'INBOX' };
  step(1);
  await ui.create(returnToInbox);

  step(2);
  const first = prepareMail(mailbox, 'invoice');
  await ai.answer(first.id, receiptQuestion, false);
  const decision = await ai.hold(first.id, receiptQuestion);
  await mailbox.deliver(first);
  await expect.poll(() => decision.pending()).toBe(true);
  await decision.release(true);
  await expectMessage(mailbox, first.id, 'INBOX', true);

  step(3);
  const second = await deliverForDecision(mailbox, ai, 'invoice', { [receiptQuestion]: false });
  await expectMessage(mailbox, second, review, false);
  expect(await ai.count(first.id, receiptQuestion)).toBe(1);
  await expectMessage(mailbox, first.id, 'INBOX', true);

  step(4);
  await ui.delete(returnToInbox.title);
  await expectSortingState(account, [fileReceipts, reviewInvoices]);
});

chainCase('021-01', '021', { requires: { reordered: true } }, async ({ chain, step }) => {
  const account = chain.first;
  const reordered = [{ ...reviewInvoices, position: 1 }, { ...fileReceipts, position: 2 }];
  step(1);
  await account.ui.expectOrder(...reordered.map(rule => rule.title));
  const id = await account.mailbox.deliver({ subject: 'invoice' });
  step(2);
  await expectMessage(account.mailbox, id, receipts, false);
  await expectSortingState(account, reordered);
});

chainCase('022-01', '022', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const stopAtReceipts = { ...fileReceipts, continueAfter: false };
  step(1);
  const invoice = freshMail(account.mailbox, 'invoice');
  await account.mailbox.deliver(invoice);
  step(2);
  await expectMessage(account.mailbox, invoice.id, receipts, false);
  step(3);
  const history = await openActionHistory(scenario, account.name);
  await expectEntries(history, invoice.subject, [
    { rule: fileReceipts.title, action: moveTo(receipts), outcome: performed },
  ]);
  await expectSortingState(account, [stopAtReceipts, reviewInvoices]);
  await expectMessage(account.mailbox, invoice.id, receipts, false);
});

chainCase('035-01', '035', {}, async ({ chain, scenario, step }) => {
  const { first, second } = chain;
  step(1);
  const firstInvoice = await first.mailbox.deliver({ subject: 'your invoice' });
  const secondInvoice = await second.mailbox.deliver({ subject: 'your invoice' });
  step(2);
  await expectMessage(first.mailbox, firstInvoice, receipts, false);
  await expectMessage(second.mailbox, secondInvoice, 'INBOX', false);
  await expectFilingPair(scenario, first, second);
});
