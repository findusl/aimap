import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { fillConnectionEditor } from '../support/connection-editor';
import {
  correctedRegex, correctedRegexRule, expectFilingPair, expectMessage, expectSavedRules,
  invoiceTextRule, savedTextExample, textRuleExamples, workAddressRule,
} from '../support/sorting';
import {
  RuleUI, category, fileAiReceipts, fileAndRead, fileReceipts, readAiReceipts, readApproved,
  readCheckedInvoices, readInvoices, readShopMail, receiptCondition, receipts, review, reviewInvoices,
  text,
} from '../support/rules';

// Every destination in this file keeps its saved connections active.
const activeCase: typeof chainCase = (id, destination, definition, run) => {
  chainCase(id, destination, definition, async context => {
    await run(context);
    await context.scenario.expectAllConnected();
  });
};

for (const { key, rule } of textRuleExamples) {
  activeCase('002-09', '013', { variant: key, produces: { textRule: key } }, async ({ chain, step }) => {
    const { ui } = chain.first;
    step(1);
    await ui.begin({ ...rule, folder: undefined });
    await ui.move.check();
    await ui.folder.fill('Receipts');
    for (const path of [receipts, 'Home/Receipts']) await expect(ui.page.getByRole('option', { name: path, exact: true })).toBeVisible();
    await ui.page.getByRole('option', { name: receipts, exact: true }).click();
    step(2);
    await ui.save('add');
    await ui.expectOrder(rule.title);
    await ui.expectDetails(rule);
  });
}

for (const [id, destination, rule] of [
  ['002-10', '014', readInvoices],
  ['002-12', '016', readShopMail],
  ['002-14', '018', readAiReceipts],
  ['002-15', '019', readCheckedInvoices],
] as const) {
  activeCase(id, destination, {}, async ({ chain, step }) => {
    const { ui } = chain.first;
    step(1);
    await ui.begin(rule);
    step(2);
    await ui.save('add');
    await ui.expectOrder(rule.title);
    await ui.expectDetails(rule);
  });
}

activeCase('002-11', '015', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.begin({ ...fileAndRead, folder: undefined });
  await ui.move.check();
  await ui.folder.fill('Work');
  const destination = ui.editor.getByRole('option', { name: receipts, exact: true });
  await expect(destination).toBeVisible();
  const parent = ui.editor.getByRole('option', { name: 'Work', exact: true });
  expect(await parent.isVisible() && await parent.isEnabled(), 'Work must be unavailable as a move destination').toBe(false);
  await destination.click();
  step(2);
  await ui.save('add');
  await ui.expectOrder(fileAndRead.title);
  await ui.expectDetails(fileAndRead);
});

for (const [variant, revision, suffix, query] of [
  ['IMAP4rev1 / Unicode', 'IMAP4rev1', '台北', '台北'],
  ['IMAP4rev1 / three-character Unicode name', 'IMAP4rev1', '東京駅', '東京駅'],
  ['IMAP4rev1 / literal ampersand', 'IMAP4rev1', 'R&D', 'R&D'],
  ['IMAP4rev2', 'IMAP4rev2', 'R&-D/台北', 'R&-D'],
] as const) {
  activeCase('002-20', '002', { variant, produces: { tls: true } }, async ({ chain, scenario, page, step }) => {
    const { name, ui } = chain.first;
    const folder = `Work/${suffix}`;
    const other = `Home/${suffix}`;
    const rule = { ...fileAndRead, folder };
    const mailbox = await scenario.mailbox('IMAP_PUSH', { revision, security: 'STARTTLS', folders: [folder, other] });

    step(1);
    await scenario.overview();
    await scenario.edit(name);
    await fillConnectionEditor(page, { displayName: name, ...mailbox.settings });
    const edited = await scenario.save(mailbox, name, true);
    await scenario.expectState(edited, 'Connected');

    step(2);
    await ui.begin({ ...rule, folder: undefined });
    await ui.move.check();
    await ui.folder.fill(query);
    const destination = ui.editor.getByRole('option', { name: folder, exact: true });
    await expect(destination).toBeVisible();
    await expect(ui.editor.getByRole('option', { name: other, exact: true })).toBeVisible();
    if (revision === 'IMAP4rev2') {
      for (const root of ['Home', 'Work']) {
        await expect(ui.editor.getByRole('option', { name: `${root}/${query}`, exact: true })).toHaveCount(0);
      }
    }
    await destination.click();

    step(3);
    await ui.save('add');
    await ui.expectDetails(rule);

    step(4);
    const invoice = await mailbox.deliver({ subject: 'invoice' });
    await expectMessage(mailbox, invoice, folder, true);

    step(5);
    await ui.delete(rule.title);
    await ui.expectOrder();
  });
}

async function invalid(ui: RuleUI, field: string) {
  const alert = ui.editor.getByRole('alert', { name: `${field} error`, exact: true });
  await expect(alert).toBeVisible();
  await expect(alert).toHaveText(/\S/, { useInnerText: true });
  await expect(ui.saveButton).toBeDisabled();
}

activeCase('002-13', '017', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.begin({ ...fileAiReceipts, conditions: [{ ...receiptCondition, confidence: '' }] });
  const confidence = ui.condition('1').getByLabel('Minimum confidence (%)', { exact: true });
  await expect(confidence).toHaveValue('');
  await invalid(ui, 'Minimum confidence (%)');
  step(2);
  await confidence.fill(receiptCondition.confidence);
  await ui.save('add');
  await ui.expectOrder(fileAiReceipts.title);
  await ui.expectDetails(fileAiReceipts);
});

for (const [mode, id] of [
  ['add', '002-16'],
  ['edit', '014-03'],
] as const) {
  for (const field of ['Title', 'Conditions', 'Actions', 'Value']) {
    const variant = field === 'Value' ? 'invalid regex' : 'missing ' + field;
    activeCase(id, '014', { variant }, async ({ chain, step }) => {
      const { ui } = chain.first;
      step(1);
      if (mode === 'edit') {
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
      step(2);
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

activeCase('002-17', '002', {}, async ({ chain, page, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.begin(readInvoices);
  await expect(ui.saveButton).toBeEnabled();
  await page.goBack();
  step(2);
  await expect(ui.region).toBeVisible();
  await ui.expectOrder();
});

for (const missing of ['Question', 'Answer options', 'Option to check', 'Minimum confidence (%)']) {
  activeCase('002-18', '018', { variant: missing }, async ({ chain, step }) => {
    const { ui } = chain.first;
    step(1);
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
    step(2);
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

activeCase('002-19', '013', { produces: { textRule: correctedRegexRule } }, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  const draft = { ...fileReceipts, conditions: [text('Subject', 'Matches regex', '^bill[0-9]+@shop[.]test$')] };
  await ui.begin(draft);
  await expect(ui.saveButton).toBeEnabled();
  const value = ui.condition('1').getByLabel('Value', { exact: true });

  step(2);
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

  step(3);
  const correction = await ui.saveButton.evaluateHandle(button => {
    const state = { disabled: false };
    button.closest('form')?.addEventListener('input', () => {
      state.disabled = button.hasAttribute('disabled');
    }, { once: true });
    return state;
  });
  await value.fill(correctedRegex);
  expect(await correction.evaluate(state => state.disabled)).toBe(true);
  await correction.dispose();
  await expect(ui.editor.getByRole('alert', { name: 'Value error', exact: true })).toBeHidden();
  await expect(ui.saveButton).toBeEnabled();
  await ui.save('add');
  await ui.expectOrder(fileReceipts.title);
  await ui.expectDetails(savedTextExample(correctedRegexRule).rule);
});

activeCase('011-04', '035', {}, async ({ chain, scenario, step }) => {
  const { first, second } = chain;
  step(1);
  await first.ui.begin({ ...fileReceipts, folder: undefined });
  await first.ui.move.check();
  await first.ui.folder.fill('Work/');
  const destination = first.ui.page.getByRole('option', { name: receipts, exact: true });
  await expect(destination).toBeVisible();
  await expect(first.ui.page.getByRole('option', { name: 'Work/OnlyHere', exact: true })).toHaveCount(0);
  await destination.click();
  await first.ui.save('add');
  step(2);
  await expectFilingPair(scenario, first, second);
});

activeCase('013-03', '013', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  const { rule } = savedTextExample(chain.state.textRule);
  step(1);
  await ui.delete(fileReceipts.title, false, () => step(2));
  await ui.expectOrder(fileReceipts.title);
  await ui.expectDetails(rule);
});

activeCase('013-04', '002', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.delete(fileReceipts.title);
  await expect(ui.region.getByTestId('no-saved-rules')).toBeVisible();
  step(2);
  await ui.expectOrder();
});

for (const [id, destination, rule] of [
  ['013-05', '020', reviewInvoices],
  ['013-06', '023', readApproved],
  ['013-08', '021', { ...reviewInvoices, position: 1 }],
] as const) {
  activeCase(id, destination, { requires: { textRule: invoiceTextRule } }, async ({ chain, step }) => {
    const { ui } = chain.first;
    step(1);
    await ui.begin(rule);
    if (id === '013-06') step(2);
    await ui.save('add');
    if (id !== '013-06') step(2);
    const first = rule.position === 1;
    await ui.expectOrder(...(first ? [rule.title, fileReceipts.title] : [fileReceipts.title, rule.title]));
    await ui.expectDetails(rule);
    await ui.expectDetails({ ...fileReceipts, position: first ? 2 : 1 });
  });
}

activeCase('013-11', '013', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.expectOrder(fileReceipts.title);
  step(2);
  for (const name of ['Move up', 'Move down']) await expect(ui.row(fileReceipts.title).getByRole('button', { name, exact: true })).toBeDisabled();
});

activeCase('014-02', '015', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.expectDetails(readInvoices);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  step(2);
  await ui.save('edit');
  await ui.expectOrder(fileAndRead.title);
  await ui.expectDetails(fileAndRead);
});

activeCase('014-04', '014', {}, async ({ chain, page, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.edit(readInvoices.title);
  await ui.title.fill('Read orders');
  await ui.condition('1').getByLabel('Value', { exact: true }).fill('order');
  await page.goBack();
  step(2);
  await expect(ui.region).toBeVisible();
  await ui.expectOrder(readInvoices.title);
  await ui.expectDetails(readInvoices);
});

activeCase('014-05', '043', {}, async ({ chain, scenario, step }) => {
  const first = chain.first;
  step(1);
  await scenario.overview();
  const second = await scenario.add(first.mailbox, 'IMAP_PUSH 2', first.serverAddress);
  await scenario.expectState(first, 'Connected');
  await scenario.expectState(second, 'Connected');
  step(2);
  const secondRules = new RuleUI(scenario, second.name);
  const rule = { ...fileReceipts, title: 'File invoices', continueAfter: false };
  await secondRules.create(rule);
  step(3);
  await expectSavedRules(first.ui, readInvoices);
  await expectSavedRules(secondRules, rule);
});

activeCase('015-02', '013', { produces: { textRule: workAddressRule } }, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.edit(fileAndRead.title);
  await ui.title.fill(fileReceipts.title);
  const group = ui.condition('1');
  await group.getByRole('combobox', { name: 'Field', exact: true }).selectOption({ label: 'Sender address' });
  await group.getByRole('combobox', { name: 'Comparison', exact: true }).selectOption({ label: 'Ends with' });
  await group.getByLabel('Value', { exact: true }).fill('@work.test');
  await ui.markRead.uncheck();
  await ui.continueAfter.check();
  await ui.save('edit');
  step(2);
  await ui.expectOrder(fileReceipts.title);
  await ui.expectDetails(savedTextExample(workAddressRule).rule);
});

activeCase('017-03', '041', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.edit(fileAiReceipts.title);
  await ui.condition('1').getByRole('checkbox', { name: 'Negate condition 1', exact: true }).check();
  await ui.save('edit');
  step(2);
  await ui.expectOrder(fileAiReceipts.title);
  await ui.expectDetails({ ...fileAiReceipts, conditions: [{ ...fileAiReceipts.conditions[0], negate: true }] });
});

activeCase('018-02', '042', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.edit(readAiReceipts.title);
  const group = ui.condition('1');
  await group.getByRole('combobox', { name: 'Option to check', exact: true }).selectOption({ label: 'Other' });
  await group.getByLabel('Minimum confidence (%)', { exact: true }).fill('40');
  await ui.save('edit');
  step(2);
  await ui.expectOrder(readAiReceipts.title);
  await ui.expectDetails({ ...readAiReceipts, conditions: [{ ...category, choice: 'Other', confidence: '40' }] });
});

activeCase('020-02', '021', { produces: { reordered: true } }, async ({ chain, step }) => {
  const { ui, mailbox } = chain.first;
  step(1);
  const id = await mailbox.deliver({ subject: 'invoice' });
  await expectMessage(mailbox, id, review, false);
  await ui.expectOrder(fileReceipts.title, reviewInvoices.title);
  await expect(ui.row(fileReceipts.title).getByRole('button', { name: 'Move up', exact: true })).toBeDisabled();
  await expect(ui.row(reviewInvoices.title).getByRole('button', { name: 'Move down', exact: true })).toBeDisabled();
  step(2);
  await ui.row(reviewInvoices.title).getByRole('button', { name: 'Move up', exact: true }).click();
  await ui.expectOrder(reviewInvoices.title, fileReceipts.title);
  await expectMessage(mailbox, id, review, false);
});

activeCase('020-03', '022', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.edit(fileReceipts.title);
  await ui.continueAfter.uncheck();
  await ui.save('edit');
  step(2);
  await ui.expectOrder(fileReceipts.title, reviewInvoices.title);
  await ui.expectDetails({ ...fileReceipts, continueAfter: false });
  await ui.expectDetails(reviewInvoices);
});

activeCase('020-04', '013', { produces: { textRule: invoiceTextRule } }, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.delete(reviewInvoices.title);
  step(2);
  await ui.expectOrder(fileReceipts.title);
  await ui.expectDetails(fileReceipts);
});

activeCase('021-02', '020', {}, async ({ chain, step }) => {
  const { ui } = chain.first;
  step(1);
  await ui.expectOrder(reviewInvoices.title, fileReceipts.title);
  await ui.row(reviewInvoices.title).getByRole('button', { name: 'Move down', exact: true }).click();
  step(2);
  await ui.expectOrder(fileReceipts.title, reviewInvoices.title);
});

activeCase('035-02', '011', {}, async ({ chain, scenario, step }) => {
  const { first, second } = chain;
  step(1);
  await first.ui.delete(fileReceipts.title);
  await first.ui.open();
  await second.ui.open();
  step(2);
  await first.ui.expectOrder();
  await second.ui.expectOrder();
  await scenario.overview();
  await scenario.expectCount(2);
  for (const account of [first, second]) {
    await scenario.expectState(account, 'Connected');
    await expect.poll(() => account.mailbox.watchers()).toBeGreaterThan(0);
  }
});
