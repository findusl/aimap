import { expect, type Locator } from '@playwright/test';
import { ConnectionScenario, expectEmptyRules, expectNotice } from './connections';
import { visibleValue } from './visible-value';

type TextField = 'Sender name' | 'Sender address' | 'Subject';
type Comparison = 'Contains' | 'Starts with' | 'Ends with' | 'Matches regex';
type Condition = (
  | { type: 'Text'; field: TextField; comparison: Comparison; value: string }
  | { type: 'True or false'; question: string; confidence: string }
  | { type: 'Multiple choice'; question: string; options: string[]; choice: string; confidence: string }
  | { type: 'All' | 'Any'; conditions: Condition[] }
) & { negate?: boolean };

export interface Rule {
  title: string;
  conditions: Condition[];
  markRead: boolean;
  folder?: string;
  continueAfter: boolean;
  position?: number;
}

export function text(field: TextField, comparison: Comparison, value: string): Condition {
  return { type: 'Text', field, comparison, value };
}
export const readInvoices: Rule = {
  title: 'Read invoices', conditions: [text('Subject', 'Contains', 'invoice')], markRead: true, continueAfter: false,
};
export const receipts = 'Work/Receipts';
export const review = 'Work/Review';
export const fileReceipts: Rule = { ...readInvoices, title: 'File receipts', folder: receipts, markRead: false, continueAfter: true };
export const fileAndRead: Rule = { ...readInvoices, title: 'File and read invoices', folder: receipts };
export const readShopMail: Rule = { ...readInvoices, title: 'Read shop mail', conditions: [
  text('Sender address', 'Ends with', '@shop.test'),
  { type: 'Any', conditions: [text('Subject', 'Contains', 'invoice'), { ...text('Sender name', 'Starts with', 'Robot'), negate: true }] },
] };
export const receiptCondition = { type: 'True or false' as const, question: 'Is this a receipt?', confidence: '80' };
export const fileAiReceipts: Rule = { ...fileAndRead, title: 'File AI receipts', conditions: [receiptCondition] };
export const category = {
  type: 'Multiple choice' as const, question: 'Which category fits?',
  options: ['Receipt', 'Other'], choice: 'Receipt', confidence: '80',
};
export const readAiReceipts: Rule = { ...readInvoices, title: 'Read AI receipts', conditions: [category] };
export const readCheckedInvoices: Rule = { ...readInvoices, title: 'Read checked invoices', conditions: [
  ...readInvoices.conditions, { ...receiptCondition, question: 'Is payment due?' },
  { ...category, options: ['Spam', 'Business'], choice: 'Spam', negate: true },
] };
export const reviewInvoices: Rule = { ...fileReceipts, title: 'Review invoices', folder: review, position: 2 };
export const readApproved: Rule = { ...readInvoices, title: 'Read approved mail', position: 2,
  conditions: [{ ...receiptCondition, question: 'Is this approved?' }] };

export const textExamples = [
  { comparison: 'Contains', value: 'invoice', match: 'myinvoice@shop.test', miss: 'myorder@shop.test' },
  { comparison: 'Starts with', value: '+bill', match: '+bill.a@shop.test', miss: 'a+bill@shop.test' },
  { comparison: 'Ends with', value: '@work.test', match: 'a@work.test', miss: 'a@work.test.example' },
  { comparison: 'Matches regex', value: '^bill[0-9]+@shop[.]test$', match: 'bill12@shop.test', miss: 'billxy@shop.test' },
] as const;
export const textFields = ['Sender name', 'Sender address', 'Subject'] as const;

export class RuleUI {
  constructor(readonly scenario: ConnectionScenario, readonly name: string) {}
  get page() { return this.scenario.page; }
  get region() { return this.page.getByRole('region', { name: 'Filtering rules', exact: true }); }
  get list() { return this.region.getByRole('list', { name: 'Saved rules', exact: true }); }
  get editor() { return this.page.getByRole('form', { name: 'Rule editor', exact: true }); }
  get title() { return this.editor.getByLabel('Title', { exact: true }); }
  get position() { return this.editor.getByLabel('Position', { exact: true }); }
  get markRead() { return this.check('Mark as read'); }
  get move() { return this.check('Move to folder'); }
  get applyExisting() { return this.check('Apply to previously processed mail still in the inbox'); }
  get continueAfter() { return this.check('Continue after match'); }
  get folder() { return this.editor.getByLabel('Destination folder', { exact: true }); }
  get saveButton() { return this.editor.getByRole('button', { name: 'Save', exact: true }); }
  private check(name: string) { return this.editor.getByRole('checkbox', { name, exact: true }); }
  condition(path: string) { return this.editor.getByRole('group', { name: 'Condition ' + path, exact: true }); }
  row(title: string) {
    return this.list.getByRole('listitem').filter({ has: visibleValue(this.page, 'rule-title', title) });
  }

  async open() {
    await this.scenario.overview();
    await this.scenario.openRules(this.name);
  }

  async start() {
    await this.open();
    await this.region.getByRole('button', { name: 'Add rule', exact: true }).click();
    await expect(this.editor).toBeVisible();
  }

  async edit(title: string) {
    await this.open();
    await this.row(title).getByRole('button', { name: 'Edit rule', exact: true }).click();
    await expect(this.editor).toBeVisible();
  }

  async addCondition(condition: Condition, path: string) {
    const parent = path.split('.').slice(0,-1).join('.');
    await this.editor.getByRole('button', { name: parent ? 'Add condition to ' + parent : 'Add condition', exact: true }).click();
    const group = this.condition(path);
    await group.getByRole('combobox', { name: 'Condition type ' + path, exact: true }).selectOption({ label: condition.type });
    await group.getByRole('checkbox', { name: 'Negate condition ' + path, exact: true }).setChecked(!!condition.negate);
    if ('conditions' in condition) {
      for (const [i, child] of condition.conditions.entries()) await this.addCondition(child, path + '.' + (i + 1));
    } else if (condition.type === 'Text') {
      await group.getByRole('combobox', { name: 'Field', exact: true }).selectOption({ label: condition.field });
      await group.getByRole('combobox', { name: 'Comparison', exact: true }).selectOption({ label: condition.comparison });
      await group.getByLabel('Value', { exact: true }).fill(condition.value);
    } else {
      await group.getByLabel('Question', { exact: true }).fill(condition.question);
      if (condition.type === 'Multiple choice') {
        await group.getByLabel('Answer options', { exact: true }).fill(condition.options.join('\n'));
        if (condition.options.length) {
          await group.getByRole('combobox', { name: 'Option to check', exact: true }).selectOption({ label: condition.choice || 'No option selected' });
        }
      }
      if (condition.confidence !== '') {
        await group.getByLabel('Minimum confidence (%)', { exact: true }).fill(condition.confidence);
      }
    }
  }

  async chooseFolder(path: string) {
    await this.move.check();
    await this.folder.fill(path);
    await this.page.getByRole('option', { name: path, exact: true }).click();
  }

  async begin(rule: Rule) {
    await this.start();
    await this.title.fill(rule.title);
    await this.position.fill(String(rule.position ?? 1));
    await this.editor.getByRole('combobox', { name: 'Match conditions', exact: true }).selectOption({ label: 'All' });
    for (const [index, condition] of rule.conditions.entries()) await this.addCondition(condition, String(index + 1));
    await this.continueAfter.setChecked(rule.continueAfter);
    await this.markRead.setChecked(rule.markRead);
    if (rule.folder) await this.chooseFolder(rule.folder);
    else await this.move.uncheck();
  }

  async create(rule: Rule, options: { applyExisting?: boolean } = {}) {
    await this.begin(rule);
    if (options.applyExisting) await this.applyExisting.check();
    await this.save('add');
  }

  async save(mode: 'edit' | 'add') {
    await this.saveButton.click();
    await this.expectSaved(mode);
  }

  async expectSaved(mode: 'edit' | 'add') {
    const id = mode === 'edit' ? 'rule-updated' : 'rule-added';
    const confirmation = this.region.getByTestId(id);
    const errors = this.editor.getByRole('alert', { name: /error$/i }).filter({ visible: true });
    await expect(confirmation.or(errors).filter({ visible: true }).first()).toBeVisible();
    expect(await errors.allInnerTexts(), 'The rule editor rejected the save').toEqual([]);
    await expectNotice(this.region, id);
  }

  async delete(title: string, confirm = true, beforeChoice?: () => void) {
    await this.open();
    await this.row(title).getByRole('button', { name: 'Delete rule', exact: true }).click();
    const dialog = this.page.getByRole('dialog');
    await expect(visibleValue(dialog, 'rule-title', title)).toBeVisible();
    beforeChoice?.();
    await dialog.getByRole('button', { name: confirm ? 'Delete' : 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    if (confirm) await expectNotice(this.region, 'rule-deleted');
  }

  async expectOrder(...titles: string[]) {
    await this.open();
    if (titles.length === 0) {
      await expectEmptyRules(this.region);
      return;
    }
    await expect(this.list).toBeVisible();
    const rows = this.list.getByRole('listitem');
    await expect(rows).toHaveCount(titles.length);
    for (const [i, title] of titles.entries()) {
      await expect(visibleValue(rows.nth(i), 'rule-title', title)).toBeVisible();
    }
  }

  async expectCondition(path: string, condition: Condition) {
    const group = this.condition(path);
    await selected(group.getByRole('combobox', { name: 'Condition type ' + path, exact: true }), condition.type);
    await expect(group.getByRole('checkbox', { name: 'Negate condition ' + path, exact: true })).toBeChecked({ checked: !!condition.negate });
    if ('conditions' in condition) {
      for (const [i, child] of condition.conditions.entries()) await this.expectCondition(path + '.' + (i + 1), child);
    } else if (condition.type === 'Text') {
      await selected(group.getByRole('combobox', { name: 'Field', exact: true }), condition.field);
      await selected(group.getByRole('combobox', { name: 'Comparison', exact: true }), condition.comparison);
      await expect(group.getByLabel('Value', { exact: true })).toHaveValue(condition.value);
    } else {
      await expect(group.getByLabel('Question', { exact: true })).toHaveValue(condition.question);
      if (condition.type === 'Multiple choice') {
        await expect(group.getByLabel('Answer options', { exact: true })).toHaveValue(condition.options.join('\n'));
        await selected(group.getByRole('combobox', { name: 'Option to check', exact: true }), condition.choice);
      }
      await expect(group.getByLabel('Minimum confidence (%)', { exact: true })).toHaveValue(condition.confidence);
    }
  }

  async expectDetails(rule: Rule) {
    await this.edit(rule.title);
    await expect(this.title).toHaveValue(rule.title);
    await expect(this.position).toHaveValue(String(rule.position ?? 1));
    await selected(this.editor.getByRole('combobox', { name: 'Match conditions', exact: true }), 'All');
    function count(conditions: Condition[]): number {
      return conditions.reduce((total, child) => total + 1 + ('conditions' in child ? count(child.conditions) : 0), 0);
    }
    await expect(this.editor.getByRole('group', { name: /^Condition [\d.]+$/ })).toHaveCount(count(rule.conditions));
    for (const [i, condition] of rule.conditions.entries()) await this.expectCondition(String(i + 1), condition);
    await expect(this.markRead).toBeChecked({ checked: rule.markRead });
    await expect(this.move).toBeChecked({ checked: !!rule.folder });
    if (rule.folder) await expect(this.folder).toHaveValue(rule.folder);
    await expect(this.continueAfter).toBeChecked({ checked: rule.continueAfter });
  }
}

async function selected(select: Locator, label: string) {
  await expect(select.getByRole('option', { name: label, exact: true, selected: true })).toHaveCount(1);
}
