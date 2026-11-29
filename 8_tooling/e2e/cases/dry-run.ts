import { expect, type Locator } from '@playwright/test';
import { chainCase } from '../chain/cases';
import {
  expectEntries, expectHistoryEntry, expectHistoryRows, freshMail, historyTime, markAsRead, moveTo,
  openActionHistory, performed, rowsForSubject,
} from '../support/action-history';
import { approvalQuestion, expectDecisionStatus, receiptQuestion } from '../support/ai';
import type { ConnectionScenario } from '../support/connections';
import { fileAiReceipts, fileReceipts, readApproved, readInvoices, receiptCondition, receipts, type RuleUI } from '../support/rules';
import { expectFilingPair, expectMessage, expectSortingState, invoiceTextRule } from '../support/sorting';

const wouldPerform = 'Would perform' as const;
const preview = { outcome: wouldPerform, dryRun: true };
const performedByAimap = { outcome: performed, dryRun: false };
const receiptActions = [moveTo(receipts), markAsRead];
const receiptPreviews = receiptActions.map(action => ({ ...preview, action, rule: fileAiReceipts.title }));
const receiptPerformed = receiptActions.map(action => ({ ...performedByAimap, action, rule: fileAiReceipts.title }));

function controls(scenario: ConnectionScenario, connection: string) {
  const row = scenario.row(connection);
  return {
    toggle: row.getByRole('switch', { name: 'Dry run', exact: true }),
    reprocess: row.getByRole('button', { name: 'Reprocess', exact: true }),
    status: row.getByRole('status', { name: 'Dry run status', exact: true }),
  };
}

async function expectMode(scenario: ConnectionScenario, connection: string, enabled: boolean) {
  const ui = controls(scenario, connection);
  await expect(ui.toggle).toBeChecked({ checked: enabled });
  if (enabled) await expect(ui.reprocess).toBeEnabled();
  else await expect(ui.reprocess).toBeDisabled();
}

async function setMode(scenario: ConnectionScenario, connection: string, enabled: boolean) {
  await scenario.overview();
  await expect(controls(scenario, connection).toggle).toBeChecked({ checked: !enabled });
  await controls(scenario, connection).toggle.click();
  await expectMode(scenario, connection, enabled);
}

async function reprocess(scenario: ConnectionScenario, connection: string) {
  await scenario.overview();
  const ui = controls(scenario, connection);
  await expectMode(scenario, connection, true);
  await ui.reprocess.click();
  await expect(ui.status).toBeVisible();
  await expect(ui.status).toContainText(/requested/i);
  await expectMode(scenario, connection, true);
}

chainCase('002-21', '013', { produces: { textRule: invoiceTextRule } }, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox, name, ui } = account;
  step(1);
  await setMode(scenario, name, true);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  const invoice = freshMail(mailbox, 'invoice before any rules were saved');
  await mailbox.deliver(invoice);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMode(scenario, name, true);

  step(2);
  await ui.begin(fileReceipts);
  await expect(ui.applyExisting).not.toBeChecked();
  await ui.save('add');
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, []);

  step(3);
  await setMode(scenario, name, false);
  await expectMessage(mailbox, invoice.id, receipts, false);
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, [
    { ...performedByAimap, action: moveTo(receipts), rule: fileReceipts.title },
  ]);
  await expectSortingState(account, [fileReceipts]);
});

chainCase('017-11', '044', {}, async ({ chain, scenario, page, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  step(1);
  await expectMode(scenario, name, false);
  await setMode(scenario, name, true);
  await page.reload();
  await expectMode(scenario, name, true);
  await scenario.expectState(account, 'Connected');

  step(2);
  const first = freshMail(mailbox, 'Message that is not a receipt during its first preview');
  const second = freshMail(mailbox, 'Message that is a receipt during its first preview');
  await ai.answer(first.id, receiptQuestion, false);
  await ai.answer(second.id, receiptQuestion, true);
  await mailbox.deliverBatch([first, second]);
  await expectDecisionStatus(ai, first.id, receiptQuestion, 200);
  await expectDecisionStatus(ai, second.id, receiptQuestion, 200);

  step(3);
  const history = await openActionHistory(scenario, name);
  await expectEntries(history, second.subject, receiptPreviews);
  await expectEntries(history, first.subject, []);
  for (const message of [first, second]) {
    await expectMessage(mailbox, message.id, 'INBOX', false);
    expect(await ai.count(message.id, receiptQuestion)).toBe(1);
  }
  await expectSortingState(account, [fileAiReceipts]);
  await expectMode(scenario, name, true);
  chain.mail.dryRun = [first.id, second.id];
});

chainCase('017-12', '017', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  step(1);
  await setMode(scenario, name, true);
  const first = freshMail(mailbox, 'Receipt decision held during the mode change');
  const hold = await ai.hold(first.id, receiptQuestion);
  await mailbox.deliver(first);
  await expect.poll(() => hold.pending()).toBe(true);
  await expectMessage(mailbox, first.id, 'INBOX', false);

  step(2);
  await ai.answer(first.id, receiptQuestion, false);
  await controls(scenario, name).toggle.click();
  await hold.release(true);
  await expectMode(scenario, name, false);
  await expect.poll(() => ai.count(first.id, receiptQuestion)).toBe(2);
  await expectDecisionStatus(ai, first.id, receiptQuestion, 200);

  step(3);
  const next = freshMail(mailbox, 'Later receipt after the switch is off');
  await ai.answer(next.id, receiptQuestion, true);
  await mailbox.deliver(next);
  await expectMessage(mailbox, next.id, receipts, true);
  await expectMessage(mailbox, first.id, 'INBOX', false);
  const history = await openActionHistory(scenario, name);
  await expect(rowsForSubject(history, first.subject).filter({ hasText: performed })).toHaveCount(0);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMode(scenario, name, false);
});

chainCase('023-09', '023', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  const move = { action: moveTo(receipts), rule: fileReceipts.title };
  const read = { action: markAsRead, rule: readApproved.title };
  const skipped = { ...move, outcome: 'Skipped' as const, dryRun: true, reason: /AI service could not answer/i };
  step(1);
  await setMode(scenario, name, true);
  const invoice = freshMail(mailbox, 'invoice with a refused AI decision in dry run');
  await ai.answer(invoice.id, approvalQuestion, 'cannot-answer');
  await mailbox.deliver(invoice);
  await expectDecisionStatus(ai, invoice.id, approvalQuestion, 422);
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, [skipped]);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);

  step(2);
  await ai.answer(invoice.id, approvalQuestion, true);
  await reprocess(scenario, name);
  await expect.poll(() => ai.count(invoice.id, approvalQuestion)).toBe(2);
  const previews = [skipped, { ...move, ...preview }, { ...read, ...preview }];
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, previews);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);

  step(3);
  await setMode(scenario, name, false);
  await expectMessage(mailbox, invoice.id, receipts, true);
  expect(await ai.count(invoice.id, approvalQuestion)).toBe(3);
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, [
    ...previews, { ...move, ...performedByAimap }, { ...read, ...performedByAimap },
  ]);
  await expectSortingState(account, [fileReceipts, readApproved]);
});

chainCase('023-10', '023', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  const move = { action: moveTo(receipts), rule: fileReceipts.title };
  const proposed = { ...move, ...preview };
  const outside = 'Personal/Keep';
  const invoice = freshMail(mailbox, 'invoice moved by another client during reprocessing');
  const later = freshMail(mailbox, 'invoice arriving after the reprocessing pass');

  step(1);
  await setMode(scenario, name, true);
  await ai.answer(invoice.id, approvalQuestion, false);
  await mailbox.deliver(invoice);
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, [proposed]);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);

  step(2);
  const held = await ai.hold(invoice.id, approvalQuestion);
  await reprocess(scenario, name);
  await expect.poll(() => held.pending()).toBe(true);
  await mailbox.move(invoice.id, outside);
  await held.release(false);
  const firstHistory = [proposed, { ...move, outcome: 'Skipped' as const, dryRun: true, reason: /inbox/i }];
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, firstHistory);
  await expectMessage(mailbox, invoice.id, outside, false);

  step(3);
  await scenario.overview();
  await expectMode(scenario, name, true);
  await ai.answer(later.id, approvalQuestion, false);
  await mailbox.deliver(later);
  await expectDecisionStatus(ai, later.id, approvalQuestion, 200);
  await expectEntries(await openActionHistory(scenario, name), later.subject, [proposed]);
  await expectMessage(mailbox, later.id, 'INBOX', false);

  step(4);
  await setMode(scenario, name, false);
  await expectMessage(mailbox, later.id, receipts, false);
  await expectMessage(mailbox, invoice.id, outside, false);
  await expectEntries(await openActionHistory(scenario, name), invoice.subject, firstHistory);
  await expectSortingState(account, [fileReceipts, readApproved]);
});

chainCase('035-04', '035', {}, async ({ chain, scenario, step }) => {
  const first = chain.first;
  const second = chain.second;
  const move = { action: moveTo(receipts), rule: fileReceipts.title };
  step(1);
  await second.ui.create(fileReceipts);
  await setMode(scenario, first.name, true);
  await expectMode(scenario, second.name, false);

  step(2);
  const invoice = freshMail(first.mailbox, 'invoice for the previewing connection');
  const control = freshMail(second.mailbox, 'invoice for the ordinary connection');
  await Promise.all([first.mailbox.deliver(invoice), second.mailbox.deliver(control)]);
  await expectMessage(second.mailbox, control.id, receipts, false);
  await expectEntries(await openActionHistory(scenario, first.name), invoice.subject, [{ ...move, ...preview }]);
  await expectEntries(await openActionHistory(scenario, second.name), control.subject, [{ ...move, ...performedByAimap }]);
  await expectMessage(first.mailbox, invoice.id, 'INBOX', false);

  step(3);
  await setMode(scenario, first.name, false);
  await expectMessage(first.mailbox, invoice.id, receipts, false);
  await expectMessage(second.mailbox, control.id, receipts, false);
  await expectEntries(await openActionHistory(scenario, second.name), control.subject, [{ ...move, ...performedByAimap }]);

  step(4);
  await second.ui.delete(fileReceipts.title);
  await expectFilingPair(scenario, first, second);
  await expectMode(scenario, first.name, false);
  await expectMode(scenario, second.name, false);
});

async function existingRule(ui: RuleUI) {
  await ui.open();
  await expect(ui.list.getByRole('listitem')).toHaveCount(1);
  const title = await ui.list.getByTestId('rule-title').innerText();
  await ui.expectDetails({ ...readInvoices, title });
  return title;
}

async function filingEdit(ui: RuleUI, title: string, applyExisting: boolean) {
  const changedTitle = title + ' for filing';
  await ui.edit(title);
  await ui.title.fill(changedTitle);
  await ui.markRead.uncheck();
  await ui.chooseFolder(receipts);
  await expect(ui.applyExisting).not.toBeChecked();
  if (applyExisting) await ui.applyExisting.check();
  await ui.save('edit');
  return changedTitle;
}

async function restoreReadRule(ui: RuleUI, changedTitle: string, title: string) {
  await ui.edit(changedTitle);
  await ui.title.fill(title);
  await ui.move.uncheck();
  await ui.markRead.check();
  await expect(ui.applyExisting).not.toBeChecked();
  await ui.save('edit');
  await ui.expectDetails({ ...readInvoices, title });
}

async function snapshots(rows: Locator) {
  return Promise.all((await rows.all()).map(async row => ({
    details: await row.innerText(), time: await historyTime(row),
  })));
}

async function existingHistory(scenario: ConnectionScenario, connection: string, subject: string) {
  let history = await openActionHistory(scenario, connection);
  await expect.poll(async () => {
    if (await rowsForSubject(history, subject).count() === 0) history = await openActionHistory(scenario, connection);
    return rowsForSubject(history, subject).count();
  }).toBeGreaterThan(0);
  return snapshots(rowsForSubject(history, subject));
}

async function expectPreservedHistory(
  history: Locator, subject: string, previous: Awaited<ReturnType<typeof snapshots>>, added = 0,
) {
  const rows = await expectHistoryRows(history, subject, previous.length + added);
  const current = await snapshots(rows);
  expect(current).toEqual(expect.arrayContaining(previous));
  return rows;
}

chainCase('037-10', '037', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox, name, ui } = account;
  const earlier = chain.getMail('processed');
  const earlierSubject = chain.messageSubject(mailbox, earlier);
  step(1);
  const title = await existingRule(ui);
  const previous = await existingHistory(scenario, name, earlierSubject);

  step(2);
  await mailbox.setRead(earlier, false);
  await setMode(scenario, name, true);
  const invoice = freshMail(mailbox, 'invoice with a previewed read');
  await mailbox.deliver(invoice);
  const read = { ...preview, action: markAsRead, rule: title };
  let history = await openActionHistory(scenario, name);
  const { rows } = await expectEntries(history, invoice.subject, [read]);
  const initialPreview = await snapshots(rows);
  await expectPreservedHistory(history, earlierSubject, previous);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  await expectMessage(mailbox, earlier, 'INBOX', false);

  step(3);
  const changedTitle = await filingEdit(ui, title, false);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  await expectMessage(mailbox, earlier, 'INBOX', false);

  step(4);
  await setMode(scenario, name, false);
  await expectMessage(mailbox, invoice.id, receipts, false);
  await expectMessage(mailbox, earlier, 'INBOX', false);
  history = await openActionHistory(scenario, name);
  await expectEntries(history, invoice.subject, [read, { ...performedByAimap, action: moveTo(receipts), rule: changedTitle }]);
  await expectPreservedHistory(history, invoice.subject, initialPreview, 1);
  await expectPreservedHistory(history, earlierSubject, previous);

  step(5);
  await restoreReadRule(ui, changedTitle, title);
  const next = await mailbox.deliver(freshMail(mailbox, 'invoice after restoring the read rule'));
  await expectMessage(mailbox, next, 'INBOX', true);
  await expectSortingState(account, [{ ...readInvoices, title }]);
  await expectMode(scenario, name, false);
  chain.mail.processed = next;
});

chainCase('037-11', '037', {}, async ({ chain, scenario, page, step }) => {
  const account = chain.first;
  const { mailbox, name, ui } = account;
  const earlier = chain.getMail('processed');
  const earlierSubject = chain.messageSubject(mailbox, earlier);
  step(1);
  const title = await existingRule(ui);
  const previous = await existingHistory(scenario, name, earlierSubject);

  step(2);
  await setMode(scenario, name, true);
  const invoice = freshMail(mailbox, 'invoice evaluated before the opted-in edit');
  await mailbox.deliver(invoice);
  const read = { ...preview, action: markAsRead, rule: title };
  let history = await openActionHistory(scenario, name);
  await expectEntries(history, invoice.subject, [read]);
  await expectPreservedHistory(history, earlierSubject, previous);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  await expectMessage(mailbox, earlier, 'INBOX', true);

  step(3);
  const changedTitle = await filingEdit(ui, title, true);
  const move = { action: moveTo(receipts), rule: changedTitle };

  step(4);
  history = await openActionHistory(scenario, name);
  const previousRows = await expectPreservedHistory(history, earlierSubject, previous, 1);
  await expectHistoryEntry(previousRows.filter({ has: page.getByText(changedTitle, { exact: true }) }),
    earlierSubject, { ...move, ...preview });
  const previousPreview = await snapshots(previousRows);
  const initial = await expectEntries(history, invoice.subject, [read, { ...move, ...preview }]);
  const newPreview = await snapshots(initial.rows);
  await expectMessage(mailbox, invoice.id, 'INBOX', false);
  await expectMessage(mailbox, earlier, 'INBOX', true);

  step(5);
  await setMode(scenario, name, false);
  await expectMessage(mailbox, invoice.id, receipts, false);
  await expectMessage(mailbox, earlier, receipts, true);
  history = await openActionHistory(scenario, name);
  const earlierRows = await expectPreservedHistory(history, earlierSubject, previousPreview, 1);
  const applied = earlierRows.filter({ has: page.getByText(changedTitle, { exact: true }) })
    .filter({ has: page.getByText(performed, { exact: true }) });
  await expectHistoryEntry(applied, earlierSubject, { ...move, ...performedByAimap });
  await expectEntries(history, invoice.subject, [read, { ...move, ...preview }, { ...move, ...performedByAimap }]);
  await expectPreservedHistory(history, invoice.subject, newPreview, 1);

  step(6);
  await restoreReadRule(ui, changedTitle, title);
  const next = await mailbox.deliver(freshMail(mailbox, 'invoice after restoring the opted-in rule'));
  await expectMessage(mailbox, next, 'INBOX', true);
  await expectSortingState(account, [{ ...readInvoices, title }]);
  await expectMode(scenario, name, false);
  chain.mail.processed = next;
});

chainCase('037-12', '037', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name, ui } = account;
  const first = freshMail(mailbox, 'first invoice awaiting a saved rule preview');
  const second = freshMail(mailbox, 'second invoice awaiting a saved rule preview');
  const probeQuestion = 'Should this invoice be moved now?';
  const addedRule = {
    ...fileAiReceipts, title: 'File approved invoices', position: 2, markRead: false,
    conditions: [{ ...receiptCondition, question: approvalQuestion }],
  };
  step(1);
  const currentTitle = await existingRule(ui);
  await setMode(scenario, name, true);
  await mailbox.deliverBatch([first, second]);
  const read = { action: markAsRead, rule: currentTitle };
  const original = await openActionHistory(scenario, name);
  await expectEntries(original, second.subject, [{ ...read, ...preview }]);
  await expectEntries(original, first.subject, [{ ...read, ...preview }]);
  for (const member of [first, second]) await expectMessage(mailbox, member.id, 'INBOX', false);

  step(2);
  await chain.answerForCarriedInbox(mailbox, approvalQuestion);
  await ai.answer(first.id, approvalQuestion, true);
  await ai.answer(second.id, approvalQuestion, true);
  const decision = await ai.hold(first.id, approvalQuestion);
  await ui.create(addedRule, { applyExisting: true });
  await expect.poll(() => decision.pending()).toBe(true);
  expect(await ai.count(second.id, approvalQuestion)).toBe(0);

  step(3);
  await setMode(scenario, name, false);
  await decision.release(true);
  for (const member of [first, second]) await expectMessage(mailbox, member.id, 'INBOX', true);
  const history = await openActionHistory(scenario, name);
  for (const member of [first, second]) {
    await expectEntries(history, member.subject, [{ ...read, ...preview }, { ...read, ...performedByAimap }]);
  }

  step(4);
  await chain.answerForCarriedInbox(mailbox, probeQuestion);
  await ui.edit(addedRule.title);
  await ui.condition('1').getByLabel('Question', { exact: true }).fill(probeQuestion);
  await ui.applyExisting.check();
  await ui.save('edit');
  await expectDecisionStatus(ai, second.id, probeQuestion, 200);
  expect(await ai.count(second.id, approvalQuestion)).toBe(0);
  for (const member of [first, second]) await expectMessage(mailbox, member.id, 'INBOX', true);
  await ui.delete(addedRule.title);
  const next = await mailbox.deliver(freshMail(mailbox, 'invoice after deleting the opted-in rule'));
  await expectMessage(mailbox, next, 'INBOX', true);
  await expectSortingState(account, [{ ...readInvoices, title: currentTitle }]);
  chain.mail.processed = next;
});

chainCase('037-13', '037', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name, ui } = account;
  const invoice = chain.getMail('processed');
  const subject = chain.messageSubject(mailbox, invoice);
  const question = 'Was this invoice approved for filing?';
  const approvalRule = {
    ...fileAiReceipts, title: 'File approved invoices', position: 2, markRead: false,
    conditions: [{ ...receiptCondition, question }],
  };

  step(1);
  const title = await existingRule(ui);
  const priorEntries = await existingHistory(scenario, name, subject);
  await scenario.overview();
  await expectMode(scenario, name, false);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await mailbox.setRead(invoice, false);

  step(2);
  await ui.create(approvalRule, { applyExisting: true });
  await chain.answerForCarriedInbox(mailbox, question);
  await ai.answer(invoice, question, true);
  const held = await ai.hold(invoice, question);
  await scenario.overview();
  await scenario.expectState(account, 'Not connected');
  expect(await ai.count(invoice, question)).toBe(0);

  step(3);
  await setMode(scenario, name, true);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expect.poll(() => held.pending()).toBe(true);
  await expectMessage(mailbox, invoice, 'INBOX', false);

  step(4);
  await setMode(scenario, name, false);
  await held.release(true);
  await expectMessage(mailbox, invoice, 'INBOX', true);
  const history = await openActionHistory(scenario, name);
  const rows = await expectPreservedHistory(history, subject, priorEntries, 1);
  await expectHistoryEntry(rows.first(), subject, { ...performedByAimap, action: markAsRead, rule: title });
  expect(await ai.count(invoice, question)).toBe(1);

  step(5);
  await ui.delete(approvalRule.title);
  await expectSortingState(account, [{ ...readInvoices, title }]);
  const next = await mailbox.deliver(freshMail(mailbox, 'invoice after previewing an ordinary rule run'));
  await expectMessage(mailbox, next, 'INBOX', true);
  chain.mail.processed = next;
});

chainCase('037-14', '037', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox, name, ui } = account;
  const invoice = chain.getMail('processed');
  const subject = chain.messageSubject(mailbox, invoice);

  step(1);
  const title = await existingRule(ui);
  const original = await existingHistory(scenario, name, subject);
  const read = { action: markAsRead, rule: title };
  await setMode(scenario, name, true);
  await mailbox.setRead(invoice, false);
  await ui.edit(title);
  await ui.applyExisting.check();
  await ui.save('edit');

  step(2);
  let history = await openActionHistory(scenario, name);
  const firstPreview = await expectPreservedHistory(history, subject, original, 1);
  await expectHistoryEntry(firstPreview.first(), subject, { ...read, ...preview });
  const previous = await snapshots(firstPreview);
  await expectMessage(mailbox, invoice, 'INBOX', false);
  await scenario.overview();
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await setMode(scenario, name, false);
  await setMode(scenario, name, true);
  await reprocess(scenario, name);
  await scenario.expectState(account, 'Not connected');
  await expectMessage(mailbox, invoice, 'INBOX', false);
  history = await openActionHistory(scenario, name);
  await expectPreservedHistory(history, subject, previous);

  step(3);
  await scenario.overview();
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  history = await openActionHistory(scenario, name);
  const secondPreview = await expectPreservedHistory(history, subject, previous, 1);
  await expectHistoryEntry(secondPreview.first(), subject, { ...read, ...preview });
  const bothPreviews = await snapshots(secondPreview);
  await expectMessage(mailbox, invoice, 'INBOX', false);
  await setMode(scenario, name, false);
  await expectMessage(mailbox, invoice, 'INBOX', true);
  history = await openActionHistory(scenario, name);
  const enforced = await expectPreservedHistory(history, subject, bothPreviews, 1);
  await expectHistoryEntry(enforced.first(), subject, { ...read, ...performedByAimap });

  step(4);
  await expectSortingState(account, [{ ...readInvoices, title }]);
  const next = await mailbox.deliver(freshMail(mailbox, 'invoice after restoring the preview cohort'));
  await expectMessage(mailbox, next, 'INBOX', true);
  chain.mail.processed = next;
});

chainCase('044-01', '017', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  const [first, second] = chain.getMail('dryRun');
  const firstSubject = chain.messageSubject(mailbox, first);
  const secondSubject = chain.messageSubject(mailbox, second);
  step(1);
  await ai.answer(first, receiptQuestion, true);
  await ai.answer(second, receiptQuestion, false);
  await reprocess(scenario, name);
  for (const id of [first, second]) await expect.poll(() => ai.count(id, receiptQuestion)).toBe(2);

  step(2);
  let history = await openActionHistory(scenario, name);
  for (const subject of [firstSubject, secondSubject]) await expectEntries(history, subject, receiptPreviews);
  const earlierFirst = await snapshots(rowsForSubject(history, firstSubject));
  const earlierSecond = await snapshots(rowsForSubject(history, secondSubject));
  for (const id of [first, second]) await expectMessage(mailbox, id, 'INBOX', false);

  step(3);
  await ai.answer(first, receiptQuestion, false);
  await ai.answer(second, receiptQuestion, true);
  await setMode(scenario, name, false);
  for (const id of [first, second]) await expect.poll(() => ai.count(id, receiptQuestion)).toBe(3);
  await expectMessage(mailbox, second, receipts, true);
  await expectMessage(mailbox, first, 'INBOX', false);

  step(4);
  history = await openActionHistory(scenario, name);
  await expectEntries(history, firstSubject, receiptPreviews);
  await expectEntries(history, secondSubject, [...receiptPreviews, ...receiptPerformed]);
  await expectPreservedHistory(history, firstSubject, earlierFirst);
  await expectPreservedHistory(history, secondSubject, earlierSecond, 2);
  for (const id of [first, second]) expect(await ai.count(id, receiptQuestion)).toBe(3);
  await expectSortingState(account, [fileAiReceipts]);
});

chainCase('044-02', '017', {}, async ({ chain, scenario, page, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  const [first, second] = chain.getMail('dryRun');
  const outside = 'Personal/Keep';
  const secondSubject = chain.messageSubject(mailbox, second);
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await mailbox.move(second, outside);
  for (const id of [first, second]) await ai.answer(id, receiptQuestion, true);

  step(2);
  await setMode(scenario, name, false);
  await page.reload();
  await expectMode(scenario, name, false);
  await scenario.expectState(account, 'Not connected');
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, outside, false);
  for (const id of [first, second]) expect(await ai.count(id, receiptQuestion)).toBe(1);

  step(3);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMessage(mailbox, first, receipts, true);
  await expectMessage(mailbox, second, outside, false);
  await expectEntries(await openActionHistory(scenario, name), secondSubject, receiptPreviews);
  expect(await ai.count(first, receiptQuestion)).toBe(2);
  expect(await ai.count(second, receiptQuestion)).toBe(1);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMode(scenario, name, false);
});

chainCase('044-03', '017', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  const [first, second] = chain.getMail('dryRun');
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  const third = freshMail(mailbox, 'later receipt waiting for dry-run catch-up');
  await ai.answer(third.id, receiptQuestion, true);
  await mailbox.deliver(third);
  await expectMessage(mailbox, third.id, 'INBOX', false);
  expect(await ai.count(third.id, receiptQuestion)).toBe(0);

  step(2);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMode(scenario, name, true);
  const history = await openActionHistory(scenario, name);
  await expectEntries(history, third.subject, receiptPreviews);
  await expectEntries(history, chain.messageSubject(mailbox, first), []);
  await expectEntries(history, chain.messageSubject(mailbox, second), receiptPreviews);
  await expectMessage(mailbox, third.id, 'INBOX', false);
  for (const id of [first, second, third.id]) expect(await ai.count(id, receiptQuestion)).toBe(1);

  step(3);
  await setMode(scenario, name, false);
  for (const id of [second, third.id]) await expectMessage(mailbox, id, receipts, true);
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectSortingState(account, [fileAiReceipts]);
  await expectMode(scenario, name, false);
});

chainCase('044-04', '017', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  const [first, second] = chain.getMail('dryRun');
  const firstSubject = chain.messageSubject(mailbox, first);
  const secondSubject = chain.messageSubject(mailbox, second);
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await reprocess(scenario, name);
  await scenario.expectState(account, 'Not connected');
  for (const id of [first, second]) {
    await expectMessage(mailbox, id, 'INBOX', false);
    expect(await ai.count(id, receiptQuestion)).toBe(1);
  }

  step(2);
  await setMode(scenario, name, false);
  await scenario.expectState(account, 'Not connected');
  await setMode(scenario, name, true);
  await ai.answer(first, receiptQuestion, true);
  await ai.answer(second, receiptQuestion, false);
  await reprocess(scenario, name);
  await scenario.expectState(account, 'Not connected');
  for (const id of [first, second]) expect(await ai.count(id, receiptQuestion)).toBe(1);

  step(3);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMode(scenario, name, true);
  for (const id of [first, second]) await expect.poll(() => ai.count(id, receiptQuestion)).toBe(2);
  const previewHistory = await openActionHistory(scenario, name);
  for (const subject of [firstSubject, secondSubject]) await expectEntries(previewHistory, subject, receiptPreviews);
  for (const id of [first, second]) await expectMessage(mailbox, id, 'INBOX', false);

  step(4);
  await setMode(scenario, name, false);
  await expectMessage(mailbox, first, receipts, true);
  await expectMessage(mailbox, second, 'INBOX', false);
  const history = await openActionHistory(scenario, name);
  await expectEntries(history, firstSubject, [...receiptPreviews, ...receiptPerformed]);
  await expectEntries(history, secondSubject, receiptPreviews);
  for (const id of [first, second]) expect(await ai.count(id, receiptQuestion)).toBe(3);
  await expectSortingState(account, [fileAiReceipts]);
});
