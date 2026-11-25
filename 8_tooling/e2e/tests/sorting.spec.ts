import { test } from '../support/connections';
import {
  fileAndRead, fileReceipts, readInvoices, readShopMail, receipts, review, reviewInvoices,
  text, textExamples, textFields,
} from '../support/rules';
import { expectFilingPair, expectMessage, expectSortingState, filingPair, sortingConnection } from '../support/sorting';

for (const field of textFields) {
  for (const { comparison, value, match, miss } of textExamples) {
    test(`TC 013-01 — move only mail matching ${field} / ${comparison}`, async ({ scenario }) => {
      const rule = { ...fileReceipts, conditions: [text(field, comparison, value)] };
      const account = await sortingConnection(scenario, rule);
      // The second message is a match in BOTH fields the rule did not select.
      function delivery(selected: string, other: string) {
        return {
          senderName: field === 'Sender name' ? selected : other,
          senderAddress: field === 'Sender address' ? selected : other,
          subject: field === 'Subject' ? selected : other,
        };
      }
      const [matching, nonmatching] = await account.mailbox.deliverBatch([delivery(match, miss), delivery(miss, match)]);
      await expectMessage(account.mailbox, matching, receipts, false);
      await expectMessage(account.mailbox, nonmatching, 'INBOX', false);
      await expectSortingState(account, [rule]);
      await expectMessage(account.mailbox, nonmatching, 'INBOX', false);
    });
  }
}

test('TC 013-02 — matching mail delivered outside the inbox stays in its folder', async ({ scenario }) => {
  const account = await sortingConnection(scenario, fileReceipts);
  const outside = await account.mailbox.deliver({ subject: 'your invoice', folder: 'Home/Receipts' });
  const inside = await account.mailbox.deliver({ subject: 'another invoice' });
  await expectMessage(account.mailbox, inside, receipts, false);
  await expectMessage(account.mailbox, outside, 'Home/Receipts', false);
  await expectSortingState(account, [fileReceipts]);
});

test('TC 014-01 — mark a matching message as read in place', async ({ scenario }) => {
  const account = await sortingConnection(scenario, readInvoices);
  const [invoice, order] = await account.mailbox.deliverBatch([{ subject: 'your invoice' }, { subject: 'your order' }]);
  await expectMessage(account.mailbox, invoice, 'INBOX', true);
  await expectMessage(account.mailbox, order, 'INBOX', false);
  await expectSortingState(account, [readInvoices]);
  await expectMessage(account.mailbox, order, 'INBOX', false);
});

test('TC 015-01 — move and mark the same message as read', async ({ scenario }) => {
  const account = await sortingConnection(scenario, fileAndRead);
  const [invoice, order] = await account.mailbox.deliverBatch([{ subject: 'your invoice' }, { subject: 'your order' }]);
  await expectMessage(account.mailbox, invoice, receipts, true);
  await expectMessage(account.mailbox, order, 'INBOX', false);
  await expectSortingState(account, [fileAndRead]);
  await expectMessage(account.mailbox, order, 'INBOX', false);
});

test('TC 016-01 — evaluate grouped AND, OR and negated text conditions', async ({ scenario }) => {
  const account = await sortingConnection(scenario, readShopMail);
  const [robotInvoice, personalOrder, robotOrder, otherInvoice] = await account.mailbox.deliverBatch([
    { senderName: 'Robot Billing', senderAddress: 'sender@shop.test', subject: 'your invoice' },
    { senderName: 'Person', senderAddress: 'sender@shop.test', subject: 'your order' },
    { senderName: 'Robot Billing', senderAddress: 'sender@shop.test', subject: 'your order' },
    { senderName: 'Person', senderAddress: 'sender@other.test', subject: 'your invoice' },
  ]);
  await expectMessage(account.mailbox, robotInvoice, 'INBOX', true);
  await expectMessage(account.mailbox, personalOrder, 'INBOX', true);
  await expectMessage(account.mailbox, robotOrder, 'INBOX', false);
  await expectMessage(account.mailbox, otherInvoice, 'INBOX', false);
  await expectSortingState(account, [readShopMail]);
  await expectMessage(account.mailbox, robotOrder, 'INBOX', false);
  await expectMessage(account.mailbox, otherInvoice, 'INBOX', false);
});

test('TC 020-01 — the last matching move sends the message to Review', async ({ scenario }) => {
  const account = await sortingConnection(scenario, fileReceipts, reviewInvoices);
  const id = await account.mailbox.deliver({ subject: 'invoice' });
  await expectMessage(account.mailbox, id, review, false);
  await expectSortingState(account, [fileReceipts, reviewInvoices]);
});

test('TC 021-01 — the new arrival follows the reordered rules', async ({ scenario }) => {
  const account = await sortingConnection(scenario, fileReceipts, reviewInvoices);
  const reordered = [{ ...reviewInvoices, position: 1 }, { ...fileReceipts, position: 2 }];
  await account.ui.open();
  await account.ui.row(reviewInvoices.title).getByRole('button', { name: 'Move up', exact: true }).click();
  await expectSortingState(account, reordered);
  const id = await account.mailbox.deliver({ subject: 'invoice' });
  await expectMessage(account.mailbox, id, receipts, false);
  await expectSortingState(account, reordered);
});

test('TC 022-01 — stopping after a match keeps the invoice in Receipts', async ({ scenario }) => {
  const stopAtReceipts = { ...fileReceipts, continueAfter: false };
  const account = await sortingConnection(scenario, stopAtReceipts, reviewInvoices);
  const id = await account.mailbox.deliver({ subject: 'invoice' });
  await expectMessage(account.mailbox, id, receipts, false);
  await expectSortingState(account, [stopAtReceipts, reviewInvoices]);
  await expectMessage(account.mailbox, id, receipts, false);
});

test('TC 035-01 — a filing rule acts only on its own mailbox', async ({ scenario }) => {
  const [first, second] = await filingPair(scenario);
  const firstInvoice = await first.mailbox.deliver({ subject: 'your invoice' });
  const secondInvoice = await second.mailbox.deliver({ subject: 'your invoice' });
  await expectMessage(first.mailbox, firstInvoice, receipts, false);
  await expectMessage(second.mailbox, secondInvoice, 'INBOX', false);
  await expectFilingPair(scenario, first, second);
});
