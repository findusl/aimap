import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import {
  expectEntries, expectHistoryEntry, expectHistoryRows, expectSameRead, freshMail, historyTime,
  moveTo, openActionHistory, performed, performedRead, readSnapshot,
} from '../support/action-history';
import { prepareMail, receiptQuestion } from '../support/ai';
import { alternateAddress, reconnectionTimeout } from '../support/connections';
import { connectionEditor, fillConnectionEditor } from '../support/connection-editor';
import { fileAiReceipts, fileAndRead, fileReceipts, readInvoices, receiptCondition, receipts, RuleUI } from '../support/rules';
import { expectMessage, expectSavedRules, expectSortingState, savedTextExample, textDelivery } from '../support/sorting';

chainCase('001-14', '015', {}, async ({ chain, scenario, page, ai, step }) => {
  const uidValidity = 81;
  step(1);
  const original = await scenario.mailbox('IMAP_PUSH', { uidValidity });
  const connection = await scenario.add(original, 'Invoice account');
  await scenario.expectState(connection, 'Connected');
  const { ui } = chain.first;
  await ui.create(readInvoices);
  const earlier = await original.deliver({ subject: 'invoice in the first account' });
  await expectMessage(original, earlier, 'INBOX', true);

  step(2);
  const held = await ai.hold(earlier, receiptQuestion);
  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAiReceipts.title);
  const removeCondition = ui.condition('1').getByRole('button', { name: 'Remove condition', exact: true });
  await removeCondition.click();
  await ui.addCondition(receiptCondition, '1');
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  await ui.save('edit');
  await expect.poll(() => held.pending()).toBe(true);

  step(3);
  await ui.edit(fileAiReceipts.title);
  await ui.title.fill(readInvoices.title);
  await removeCondition.click();
  await ui.addCondition(readInvoices.conditions[0], '1');
  await ui.move.uncheck();
  await expect(ui.applyExisting).not.toBeChecked();
  await ui.save('edit');
  const replacement = await scenario.mailbox('IMAP_PUSH', { uidValidity, username: original.settings.username });
  const order = prepareMail(replacement, 'unrelated order in the replacement account');
  await ai.answer(order.id, receiptQuestion, true);
  const [, invoice] = await replacement.deliverBatch([order, { subject: 'invoice in the replacement account' }]);

  step(4);
  await scenario.overview();
  await scenario.edit(connection.name);
  await fillConnectionEditor(page, { displayName: connection.name, ...replacement.settings });
  const edited = await scenario.save(replacement, connection.name, true);
  await scenario.expectCount(1);
  await scenario.expectState(edited, 'Connected');
  await expect.poll(() => original.sessions()).toBe(0);
  await expectMessage(replacement, invoice, 'INBOX', true);

  step(5);
  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  await ui.save('edit');
  await expectMessage(replacement, invoice, receipts, true);
  expect(await replacement.inspectAll(order.id), 'The unrelated order stays unread in the replacement inbox')
    .toEqual([expect.objectContaining({ folder: 'INBOX', read: false })]);
  await expectSortingState({ ...edited, ui }, [fileAndRead]);
});

chainCase('013-07', '036', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { rule } = savedTextExample(chain.state.textRule);
  step(1);
  await expect.poll(() => account.mailbox.watchers()).toBeGreaterThan(0);
  await account.mailbox.setOnline(false);
  step(2);
  await scenario.expectState(account, 'Reconnecting');
  await expect.poll(() => account.mailbox.sessions()).toBe(0);
  await expectSortingState(account, [rule], 'Reconnecting');
});

chainCase('036-01', '034', {}, async ({ chain, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  const example = savedTextExample(chain.state.textRule);
  step(1);
  const matching = textDelivery(example, true);
  const [first, second, order] = await mailbox.deliverBatch([
    { ...matching, body: 'First matching arrival during outage' },
    { ...matching, body: 'Second matching arrival during outage' },
    textDelivery(example, false),
  ]);
  step(2);
  for (const id of [first, second, order]) await expectMessage(mailbox, id, 'INBOX', false);
  await expectSortingState(account, [example.rule], 'Reconnecting');
  chain.mail.outage = [first, second, order];
});

chainCase('034-01', '013', { timeout: 150_000 }, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox } = account;
  const { rule } = savedTextExample(chain.state.textRule);
  const [first, second, order] = chain.getMail('outage');
  step(1);
  await mailbox.setOnline(true);
  await scenario.expectState(account, 'Connected', reconnectionTimeout);
  step(2);
  await expectMessage(mailbox, first, receipts, false);
  await expectMessage(mailbox, second, receipts, false);
  await expectMessage(mailbox, order, 'INBOX', false);
  await expectSortingState(account, [rule]);
});

chainCase('037-01', '037', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const invoice = chain.getMail('processed');
  const { mailbox, name } = account;
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  await expectMessage(mailbox, invoice, 'INBOX', true);
  step(2);
  await mailbox.setRead(invoice, false);
  const next = await mailbox.deliver(freshMail(mailbox, 'second invoice'));
  await expectMessage(mailbox, invoice, 'INBOX', false);
  await expectMessage(mailbox, next, 'INBOX', false);
  step(3);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMessage(mailbox, next, 'INBOX', true);
  await expectMessage(mailbox, invoice, 'INBOX', false);
  step(4);
  await expectSortingState(account, [readInvoices]);
  chain.mail.processed = next;
});

chainCase('037-02', '015', {}, async ({ chain, step }) => {
  const account = chain.first;
  const invoice = chain.getMail('processed');
  const { ui, mailbox } = account;
  step(1);
  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  await expectMessage(mailbox, invoice, 'INBOX', true);
  step(2);
  await ui.save('edit');
  await expectMessage(mailbox, invoice, receipts, true);
  await expectSortingState(account, [fileAndRead]);
  await ui.edit(fileAndRead.title);
  await expect(ui.applyExisting).toBeChecked({ checked: false });
});

chainCase('037-03', '015', {}, async ({ chain, step }) => {
  const account = chain.first;
  const invoice = chain.getMail('processed');
  const { ui, mailbox } = account;
  step(1);
  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  await expect(ui.applyExisting).toBeChecked({ checked: false });
  await ui.save('edit');
  step(2);
  const next = await mailbox.deliver({ subject: 'new invoice' });
  await expectMessage(mailbox, next, receipts, true);
  await expectMessage(mailbox, invoice, 'INBOX', true);
  await expectSortingState(account, [fileAndRead]);
});

chainCase('037-04', '037', {}, async ({ chain, page, step }) => {
  const account = chain.first;
  const invoice = chain.getMail('processed');
  const { ui, mailbox } = account;
  step(1);
  await ui.edit(readInvoices.title);
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  await page.goBack();
  step(2);
  await expect(ui.region).toBeVisible();
  await ui.expectDetails(readInvoices);
  await expect(ui.applyExisting).toBeChecked({ checked: false });
  await expectMessage(mailbox, invoice, 'INBOX', true);
  await expectSortingState(account, [readInvoices]);
});

chainCase('037-05', '037', { requires: { tls: null } }, async ({ chain, scenario, page, step }) => {
  const account = chain.first;
  const invoice = chain.getMail('processed');
  const { mailbox, name, ui } = account;
  const alternate = alternateAddress(account);
  step(1);
  await mailbox.setRead(invoice, false);
  await expectMessage(mailbox, invoice, 'INBOX', false);

  const priorLogins = await mailbox.successfulLogins();
  await scenario.edit(name);
  await connectionEditor(page).getByLabel('Server address', { exact: true }).fill(alternate);
  const edited = await scenario.save(mailbox, name, true, alternate);
  await scenario.expectState(edited, 'Connected');
  await expect.poll(() => mailbox.successfulLogins()).toBeGreaterThan(priorLogins);
  step(2);
  const renamedRule = 'Read relocated invoices';
  await ui.edit(readInvoices.title);
  await ui.title.fill(renamedRule);
  await expect(ui.applyExisting).not.toBeChecked();
  await ui.save('edit');
  await expectMessage(mailbox, invoice, 'INBOX', false);

  step(3);
  const next = await mailbox.deliver(freshMail(mailbox, 'new invoice at the updated address'));
  await expectMessage(mailbox, next, 'INBOX', true);
  await expectMessage(mailbox, invoice, 'INBOX', false);
  await ui.edit(renamedRule);
  await ui.title.fill(readInvoices.title);
  await ui.save('edit');
  await expectSortingState({ ...edited, ui }, [readInvoices]);
  chain.mail.processed = next;
});

chainCase('037-07', '017', {}, async ({ chain, scenario, page, ai, step }) => {
  const { mailbox, name, serverAddress, ui } = chain.first;
  const invoice = chain.getMail('processed');
  await chain.answerForCarriedInbox(mailbox, receiptQuestion);
  const decision = await ai.hold(invoice, receiptQuestion);

  step(1);
  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAiReceipts.title);
  const condition = ui.condition('1');
  await condition.getByRole('combobox', { name: 'Condition type 1', exact: true }).selectOption({ label: receiptCondition.type });
  await condition.getByLabel('Question', { exact: true }).fill(receiptQuestion);
  await condition.getByLabel('Minimum confidence (%)', { exact: true }).fill(receiptCondition.confidence);
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  await ui.save('edit');
  await expect.poll(() => decision.pending()).toBe(true);
  await expectMessage(mailbox, invoice, 'INBOX', true);

  step(2);
  await ai.answer(invoice, receiptQuestion, true);
  const renamed = `${name} renamed`;
  await scenario.overview();
  await scenario.edit(name);
  await connectionEditor(page).getByLabel('Display name', { exact: true }).fill(renamed);
  const edited = await scenario.save(mailbox, renamed, true, serverAddress, name);
  await scenario.expectState(edited, 'Connected');

  step(3);
  await decision.release(true);
  await expectMessage(mailbox, invoice, receipts, true);
  await expectSortingState({ ...edited, ui: new RuleUI(scenario, renamed) }, [fileAiReceipts]);
});

chainCase('037-08', '037', {}, async ({ chain, scenario, page, step }) => {
  const account = chain.first;
  const { mailbox, name, serverAddress } = account;
  const invoice = chain.getMail('processed');
  const subject = chain.messageSubject(mailbox, invoice);
  step(1);
  const snapshot = await readSnapshot(await openActionHistory(scenario, name), subject, 'sender@example.test');

  step(2);
  await scenario.overview();
  await mailbox.setOnline(false);
  await scenario.expectState(account, 'Reconnecting');
  await page.reload();
  await scenario.expectState(account, 'Reconnecting');
  const reconnecting = await openActionHistory(scenario, name);
  await expectSameRead(await expectHistoryRows(reconnecting, subject, 1), snapshot);

  step(3);
  await scenario.overview();
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await scenario.edit(name);
  const renamed = name + ' renamed';
  await connectionEditor(page).getByLabel('Display name', { exact: true }).fill(renamed);
  const edited = await scenario.save(mailbox, renamed, true, serverAddress, name);
  const stopped = await openActionHistory(scenario, renamed);
  await expectSameRead(await expectHistoryRows(stopped, subject, 1), snapshot);
  await scenario.overview();
  await scenario.expectState(edited, 'Not connected');

  step(4);
  await mailbox.setOnline(true);
  await scenario.toggle(renamed);
  await expectSortingState({ ...edited, ui: new RuleUI(scenario, renamed) }, [readInvoices]);
  await expectMessage(mailbox, invoice, 'INBOX', true);
});

chainCase('037-09', '002', { managedOnly: true }, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { name, ui, mailbox } = account;
  const invoice = chain.getMail('processed');
  const subject = chain.messageSubject(mailbox, invoice);
  const time = chain.time!;
  const replayTime = Date.UTC(2100, 0, 2, 12);
  const viewingTime = Date.UTC(2100, 0, 10, 12);
  const replayRule = 'Read billing mail';
  step(1);
  const snapshot = await readSnapshot(await openActionHistory(scenario, name), subject);
  const expected = { ...performedRead, rule: replayRule, at: replayTime };
  try {
    step(2);
    await time.setWallTime(replayTime);
    await mailbox.setRead(invoice, false);
    await expectMessage(mailbox, invoice, 'INBOX', false);
    await ui.edit(readInvoices.title);
    await ui.title.fill(replayRule);
    await ui.applyExisting.check();
    await ui.save('edit');
    await expectMessage(mailbox, invoice, 'INBOX', true);

    step(3);
    const rows = await expectHistoryRows(await openActionHistory(scenario, name), subject, 2);
    await expectHistoryEntry(rows.nth(0), subject, expected);
    await expectSameRead(rows.nth(1), snapshot);
    const replayStamp = await historyTime(rows.nth(0));
    expect(replayStamp.label).not.toBe(snapshot.label);

    step(4);
    await time.setWallTime(viewingTime);
    await ui.delete(replayRule);
    const retained = await expectHistoryRows(await openActionHistory(scenario, name), subject, 2);
    await expectHistoryEntry(retained.nth(0), subject, expected);
    expect(await historyTime(retained.nth(0))).toEqual(replayStamp);
    await expectSameRead(retained.nth(1), snapshot);
    await expectSortingState(account, []);
    await expectMessage(mailbox, invoice, 'INBOX', true);
  } finally {
    await time.setWallTime(null);
  }
});

chainCase('043-01', '043', {}, async ({ chain, scenario, step }) => {
  const { first: reader, second: filer } = chain;
  const fileInvoices = { ...fileReceipts, title: 'File invoices', continueAfter: false };
  step(1);
  await scenario.toggle(filer.name);
  await scenario.expectState(filer, 'Not connected');
  await scenario.expectState(reader, 'Connected');
  step(2);
  const invoice = freshMail(reader.mailbox, 'invoice');
  await reader.mailbox.deliver(invoice);
  await expectMessage(reader.mailbox, invoice.id, 'INBOX', true);
  step(3);
  await scenario.toggle(filer.name);
  await expectMessage(filer.mailbox, invoice.id, receipts, true);
  await scenario.expectState(filer, 'Connected');
  await scenario.expectState(reader, 'Connected');
  await scenario.expectCount(2);
  step(4);
  await expectEntries(await openActionHistory(scenario, filer.name), invoice.subject, [
    { rule: fileInvoices.title, action: moveTo(receipts), outcome: performed },
  ]);
  await expectEntries(await openActionHistory(scenario, reader.name), invoice.subject, [{ ...performedRead, rule: readInvoices.title }]);
  await expectSavedRules(reader.ui, readInvoices);
  await expectSavedRules(filer.ui, fileInvoices);
  await scenario.expectAllConnected();
});
