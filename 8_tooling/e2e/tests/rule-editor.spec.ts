import { expect } from '@playwright/test';
import { test, type ConnectionScenario } from '../support/connections';
import { expectMessage } from '../support/sorting';
import {
  RuleUI, category, fileAiReceipts, fileAndRead, fileReceipts, readAiReceipts, readApproved,
  readCheckedInvoices, readInvoices, readShopMail, receiptCondition, receipts, review, reviewInvoices,
  text, textExamples, textFields, type Rule,
} from '../support/rules';

// Every destination in this file keeps its saved connections active.
test.afterEach(async ({ scenario }, testInfo) => {
  if (testInfo.status === 'passed') await scenario.expectAllConnected();
});

async function setup(scenario: ConnectionScenario, ...rules: Rule[]) {
  const saved = await scenario.connected({ folders: [receipts, 'Home/Receipts', review] });
  const ui = new RuleUI(scenario, saved.name);
  for (const rule of rules) await ui.create(rule);
  return { ui, saved };
}

for (const field of textFields) {
  for (const example of textExamples) {
    test(`TC 002-09 — A saved text rule keeps the selected folder’s full path / ${field} / ${example.comparison}`, async ({ scenario }) => {
      const { ui } = await setup(scenario);
      const rule = { ...fileReceipts, conditions: [text(field, example.comparison, example.value)] };
      await ui.begin({ ...rule, folder: undefined });
      await ui.move.check();
      await ui.folder.fill('Receipts');
      for (const path of [receipts, 'Home/Receipts']) await expect(ui.page.getByRole('option', { name: path, exact: true })).toBeVisible();
      await ui.page.getByRole('option', { name: receipts, exact: true }).click();
      await ui.save('add');
      await ui.expectOrder(rule.title);
      await ui.expectDetails(rule);
    });
  }
}

for (const [title, rule] of [
  ['TC 002-10 — Create a text rule that marks mail as read', readInvoices],
  ['TC 002-11 — Save both a folder move and a read action', fileAndRead],
  ['TC 002-12 — Save grouped and negated text conditions', readShopMail],
  ['TC 002-14 — Create a multiple-choice AI rule', readAiReceipts],
  ['TC 002-15 — Save a rule combining text and two AI questions', readCheckedInvoices],
] as const) {
  test(title, async ({ scenario }) => {
    const { ui } = await setup(scenario);
    await ui.create(rule);
    await ui.expectOrder(rule.title);
    await ui.expectDetails(rule);
  });
}

async function invalid(ui: RuleUI, field: string) {
  const alert = ui.editor.getByRole('alert', { name: `${field} error`, exact: true });
  await expect(alert).toBeVisible();
  await expect(alert).toHaveText(/\S/, { useInnerText: true });
  await expect(ui.saveButton).toBeDisabled();
}

test('TC 002-13 — Create a true-or-false AI rule with an explicit confidence', async ({ scenario }) => {
  const { ui } = await setup(scenario);
  await ui.begin({ ...fileAiReceipts, conditions: [{ ...receiptCondition, confidence: '' }] });
  const confidence = ui.condition('1').getByLabel('Minimum confidence (%)', { exact: true });
  await expect(confidence).toHaveValue('');
  await invalid(ui, 'Minimum confidence (%)');
  await confidence.fill(receiptCondition.confidence);
  await ui.save('add');
  await ui.expectOrder(fileAiReceipts.title);
  await ui.expectDetails(fileAiReceipts);
});

for (const [mode, title] of [
  ['add', 'TC 002-16 — Correct an invalid rule before saving'],
  ['edit', 'TC 014-03 — An invalid rule edit blocks saving until corrected'],
] as const) {
  for (const field of ['Title', 'Conditions', 'Actions', 'Value']) {
    test(`${title} / ${field === 'Value' ? 'invalid regex' : 'missing ' + field}`, async ({ scenario }) => {
      const { ui } = await setup(scenario);
      if (mode === 'edit') {
        await ui.create(readInvoices);
        await ui.edit(readInvoices.title);
      } else {
        await ui.begin(readInvoices);
      }
      const group = ui.condition('1');
      if (field === 'Title') await ui.title.clear();
      if (field === 'Conditions') await group.getByRole('button', { name: 'Remove condition', exact: true }).click();
      if (field === 'Actions') await ui.markRead.uncheck();
      if (field === 'Value') {
        await group.getByRole('combobox', { name: 'Comparison', exact: true }).selectOption({ label: 'Matches regex' });
        await group.getByLabel('Value', { exact: true }).fill('[');
      }
      await invalid(ui, field);
      if (field === 'Title') await ui.title.fill(readInvoices.title);
      if (field === 'Conditions') await ui.addCondition(readInvoices.conditions[0], '1');
      if (field === 'Actions') await ui.markRead.check();
      if (field === 'Value') {
        await group.getByRole('combobox', { name: 'Comparison', exact: true }).selectOption({ label: 'Contains' });
        await group.getByLabel('Value', { exact: true }).fill('invoice');
      }
      await ui.save(mode);
      await ui.expectOrder(readInvoices.title);
      await ui.expectDetails(readInvoices);
    });
  }
}

test('TC 002-17 — Browser Back discards an unsaved rule', async ({ scenario, page }) => {
  const { ui } = await setup(scenario);
  await ui.begin(readInvoices);
  await expect(ui.saveButton).toBeEnabled();
  await page.goBack();
  await expect(ui.region).toBeVisible();
  await ui.expectOrder();
});

for (const missing of ['Question', 'Answer options', 'Option to check', 'Minimum confidence (%)']) {
  test(`TC 002-18 — An incomplete AI condition blocks saving until corrected / ${missing}`, async ({ scenario }) => {
    const { ui } = await setup(scenario);
    const condition = {
      ...category,
      question: missing === 'Question' ? '' : category.question,
      options: missing === 'Answer options' ? [] : category.options,
      choice: missing === 'Answer options' || missing === 'Option to check' ? '' : category.choice,
      confidence: missing === 'Minimum confidence (%)' ? '' : category.confidence,
    };
    await ui.begin({ ...readAiReceipts, conditions: [condition] });
    if (missing === 'Minimum confidence (%)') {
      await expect(ui.condition('1').getByLabel(missing, { exact: true })).toHaveValue('');
    }
    await invalid(ui, missing);
    const group = ui.condition('1');
    if (missing === 'Question') await group.getByLabel(missing, { exact: true }).fill(category.question);
    if (missing === 'Answer options') await group.getByLabel(missing, { exact: true }).fill(category.options.join('\n'));
    if (missing === 'Answer options' || missing === 'Option to check') {
      await group.getByRole('combobox', { name: 'Option to check', exact: true }).selectOption({ label: category.choice });
    }
    if (missing === 'Minimum confidence (%)') await group.getByLabel(missing, { exact: true }).fill(category.confidence);
    await ui.save('add');
    await ui.expectOrder(readAiReceipts.title);
    await ui.expectDetails(readAiReceipts);
  });
}

test('TC 002-19 — Check a regular expression before saving it', async ({ scenario }) => {
  const { ui } = await setup(scenario);
  const corrected = '^+bill[0-9]+@shop[.]test$';
  const draft = { ...fileReceipts, conditions: [text('Subject', 'Matches regex', '^bill[0-9]+@shop[.]test$')] };
  await ui.begin(draft);
  await expect(ui.saveButton).toBeEnabled();
  const value = ui.condition('1').getByLabel('Value', { exact: true });

  // The old values and final attribute reconstruct any intermediate Save state.
  const saveStates = await ui.saveButton.evaluateHandle(button => {
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver(records => changes.push(...records));
    observer.observe(button, { attributeFilter: ['disabled'], attributeOldValue: true });
    return {
      finish() {
        changes.push(...observer.takeRecords());
        observer.disconnect();
        return [...changes.map(record => record.oldValue), button.getAttribute('disabled')];
      },
    };
  });
  try {
    await value.fill('(?=bill)');
    expect(await ui.saveButton.isDisabled()).toBe(true);
    await invalid(ui, 'Value');
    const [initial, ...afterChange] = await saveStates.evaluate(states => states.finish());
    expect(initial).toBeNull();
    expect(afterChange).not.toContain(null);
  } finally {
    await saveStates.dispose();
  }

  const correction = await ui.saveButton.evaluateHandle(button => {
    const state = { disabled: false };
    button.closest('form')?.addEventListener('input', () => {
      state.disabled = button.hasAttribute('disabled');
    }, { once: true });
    return state;
  });
  await value.fill(corrected);
  expect(await correction.evaluate(state => state.disabled)).toBe(true);
  await correction.dispose();
  await expect(ui.editor.getByRole('alert', { name: 'Value error', exact: true })).toBeHidden();
  await expect(ui.saveButton).toBeEnabled();
  await ui.save('add');
  await ui.expectOrder(fileReceipts.title);
  await ui.expectDetails({ ...draft, conditions: [text('Subject', 'Matches regex', corrected)] });
});

async function secondConnection(scenario: ConnectionScenario) {
  await scenario.overview();
  const mailbox = await scenario.mailbox('IMAP_PUSH', { folders: [receipts, 'Work/OnlyHere'], serverAddress: process.env.AIMAP_IMAP_SECOND_HOST || 'localhost' });
  const saved = await scenario.add(mailbox, 'IMAP_PUSH 2');
  await scenario.expectState(saved, 'Connected');
  await scenario.expectNoRules(saved.name);
  return { saved, ui: new RuleUI(scenario, saved.name) };
}

test('TC 011-04 — Save a rule for only one of two connections', async ({ scenario }) => {
  const first = await setup(scenario);
  const second = await secondConnection(scenario);
  await first.ui.begin({ ...fileReceipts, folder: undefined });
  await first.ui.move.check();
  await first.ui.folder.fill('Work/');
  const destination = first.ui.page.getByRole('option', { name: receipts, exact: true });
  await expect(destination).toBeVisible();
  await expect(first.ui.page.getByRole('option', { name: 'Work/OnlyHere', exact: true })).toHaveCount(0);
  await destination.click();
  await first.ui.save('add');
  await first.ui.expectOrder(fileReceipts.title);
  await first.ui.expectDetails(fileReceipts);
  await second.ui.expectOrder();
});

test('TC 013-03 — Canceling deletion keeps the saved rule', async ({ scenario }) => {
  const { ui } = await setup(scenario, fileReceipts);
  await ui.delete(fileReceipts.title, false);
  await ui.expectOrder(fileReceipts.title);
  await ui.expectDetails(fileReceipts);
});

test('TC 013-04 — Delete the last rule', async ({ scenario }) => {
  const { ui } = await setup(scenario, fileReceipts);
  await ui.delete(fileReceipts.title);
  await expect(ui.region.getByTestId('no-saved-rules')).toBeVisible();
  await ui.expectOrder();
});

for (const [title, rule] of [
  ['TC 013-05 — Add a second continuing move rule', reviewInvoices],
  ['TC 013-06 — Add an AI decision after a matching text rule', readApproved],
  ['TC 013-08 — Insert a new rule ahead of an existing one', { ...reviewInvoices, position: 1 }],
] as const) {
  test(title, async ({ scenario }) => {
    const { ui } = await setup(scenario, fileReceipts);
    await ui.create(rule);
    const first = rule.position === 1;
    await ui.expectOrder(...(first ? [rule.title, fileReceipts.title] : [fileReceipts.title, rule.title]));
    await ui.expectDetails(rule);
    await ui.expectDetails({ ...fileReceipts, position: first ? 2 : 1 });
  });
}

test('TC 013-11 — A single rule cannot be reordered', async ({ scenario }) => {
  const { ui } = await setup(scenario, fileReceipts);
  await ui.expectOrder(fileReceipts.title);
  for (const name of ['Move up', 'Move down']) await expect(ui.row(fileReceipts.title).getByRole('button', { name, exact: true })).toBeDisabled();
});

test('TC 014-02 — Edit a saved rule and add a move action', async ({ scenario }) => {
  const { ui } = await setup(scenario, readInvoices);
  await ui.expectDetails(readInvoices);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  await ui.save('edit');
  await ui.expectOrder(fileAndRead.title);
  await ui.expectDetails(fileAndRead);
});

test('TC 014-04 — Browser Back preserves the original rule', async ({ scenario, page }) => {
  const { ui } = await setup(scenario, readInvoices);
  await ui.edit(readInvoices.title);
  await ui.title.fill('Read orders');
  await ui.condition('1').getByLabel('Value', { exact: true }).fill('order');
  await page.goBack();
  await expect(ui.region).toBeVisible();
  await ui.expectOrder(readInvoices.title);
  await ui.expectDetails(readInvoices);
});

test('TC 014-05 — Add a second connection with its own rule for the same inbox', async ({ scenario }) => {
  const { ui, saved } = await setup(scenario, readInvoices);
  await scenario.overview();
  const second = await scenario.add(saved.mailbox, 'IMAP_PUSH 2');
  await scenario.expectState(saved, 'Connected');
  await scenario.expectState(second, 'Connected');
  const secondRules = new RuleUI(scenario, second.name);
  const rule = { ...fileReceipts, title: 'File invoices', continueAfter: false };
  await secondRules.create(rule);
  await ui.expectOrder(readInvoices.title);
  await ui.expectDetails(readInvoices);
  await secondRules.expectOrder(rule.title);
  await secondRules.expectDetails(rule);
});

test('TC 015-02 — Change the saved condition and remove one action', async ({ scenario }) => {
  const { ui } = await setup(scenario, fileAndRead);
  await ui.edit(fileAndRead.title);
  await ui.title.fill(fileReceipts.title);
  const group = ui.condition('1');
  await group.getByRole('combobox', { name: 'Field', exact: true }).selectOption({ label: 'Sender address' });
  await group.getByRole('combobox', { name: 'Comparison', exact: true }).selectOption({ label: 'Ends with' });
  await group.getByLabel('Value', { exact: true }).fill('@work.test');
  await ui.markRead.uncheck();
  await ui.continueAfter.check();
  await ui.save('edit');
  await ui.expectOrder(fileReceipts.title);
  await ui.expectDetails({ ...fileReceipts, conditions: [text('Sender address', 'Ends with', '@work.test')] });
});

test('TC 017-03 — Negate a saved true-or-false AI condition', async ({ scenario }) => {
  const { ui } = await setup(scenario, fileAiReceipts);
  await ui.edit(fileAiReceipts.title);
  await ui.condition('1').getByRole('checkbox', { name: 'Negate condition 1', exact: true }).check();
  await ui.save('edit');
  await ui.expectOrder(fileAiReceipts.title);
  await ui.expectDetails({ ...fileAiReceipts, conditions: [{ ...fileAiReceipts.conditions[0], negate: true }] });
});

test('TC 018-02 — Change the selected AI option and its minimum confidence', async ({ scenario }) => {
  const { ui } = await setup(scenario, readAiReceipts);
  await ui.edit(readAiReceipts.title);
  const group = ui.condition('1');
  await group.getByRole('combobox', { name: 'Option to check', exact: true }).selectOption({ label: 'Other' });
  await group.getByLabel('Minimum confidence (%)', { exact: true }).fill('40');
  await ui.save('edit');
  await ui.expectOrder(readAiReceipts.title);
  await ui.expectDetails({ ...readAiReceipts, conditions: [{ ...category, choice: 'Other', confidence: '40' }] });
});

test('TC 020-02 — Moving a rule up preserves the new order and leaves earlier mail in place', async ({ scenario }) => {
  const { ui, saved } = await setup(scenario, fileReceipts, reviewInvoices);
  const id = await saved.mailbox.deliver({ subject: 'invoice' });
  await expectMessage(saved.mailbox, id, review, false);
  await ui.expectOrder(fileReceipts.title, reviewInvoices.title);
  await expect(ui.row(fileReceipts.title).getByRole('button', { name: 'Move up', exact: true })).toBeDisabled();
  await expect(ui.row(reviewInvoices.title).getByRole('button', { name: 'Move down', exact: true })).toBeDisabled();
  await ui.row(reviewInvoices.title).getByRole('button', { name: 'Move up', exact: true }).click();
  await ui.expectOrder(reviewInvoices.title, fileReceipts.title);
  await expectMessage(saved.mailbox, id, review, false);
});

test('TC 020-03 — Change the first rule to stop after a match', async ({ scenario }) => {
  const { ui } = await setup(scenario, fileReceipts, reviewInvoices);
  await ui.edit(fileReceipts.title);
  await ui.continueAfter.uncheck();
  await ui.save('edit');
  await ui.expectOrder(fileReceipts.title, reviewInvoices.title);
  await ui.expectDetails({ ...fileReceipts, continueAfter: false });
  await ui.expectDetails(reviewInvoices);
});

test('TC 020-04 — Delete one of two rules and keep its neighbor', async ({ scenario }) => {
  const { ui } = await setup(scenario, fileReceipts, reviewInvoices);
  await ui.delete(reviewInvoices.title);
  await ui.expectOrder(fileReceipts.title);
  await ui.expectDetails(fileReceipts);
});

test('TC 021-02 — Move a rule down and persist the order', async ({ scenario }) => {
  const { ui } = await setup(scenario, fileReceipts, { ...reviewInvoices, position: 1 });
  await ui.expectOrder(reviewInvoices.title, fileReceipts.title);
  await ui.row(reviewInvoices.title).getByRole('button', { name: 'Move down', exact: true }).click();
  await ui.expectOrder(fileReceipts.title, reviewInvoices.title);
});

test('TC 035-02 — Delete the rule from its owning account', async ({ scenario }) => {
  const first = await setup(scenario, fileReceipts);
  const second = await secondConnection(scenario);
  await first.ui.delete(fileReceipts.title);
  await first.ui.expectOrder();
  await second.ui.expectOrder();
});
