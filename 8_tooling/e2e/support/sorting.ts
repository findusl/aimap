import { expect } from '@playwright/test';
import type { Delivery, ImapMailbox, StoredMessage } from '../fixtures/imap/mailbox';
import type { ConnectionScenario, ConnectionStatus, SavedConnection } from './connections';
import { fileReceipts, receipts, RuleUI, text, textExamples, textFields, type Rule } from './rules';

export async function expectMessage(
  mailbox: ImapMailbox, id: string, folder: string, read: boolean,
  options: { deleted?: boolean; sizeBytes?: number; timeout?: number } = {},
) {
  const expected: Partial<StoredMessage> = { folder, read };
  if (options.deleted !== undefined) expected.deleted = options.deleted;
  if (options.sizeBytes !== undefined) expected.sizeBytes = options.sizeBytes;
  // Compare the complete set of copies, including any left in the inbox.
  await expect.poll(() => mailbox.inspectAll(id), {
    message: `Expected the only copy of ${id} in ${folder}`,
    timeout: options.timeout,
  }).toEqual([expect.objectContaining(expected)]);
}

export async function expectSavedRules(ui: RuleUI, ...rules: Rule[]) {
  await ui.expectOrder(...rules.map(rule => rule.title));
  for (const rule of rules) await ui.expectDetails(rule);
}

type SortingAccount = SavedConnection & { ui: RuleUI };

export async function expectSortingState(account: SortingAccount, rules: Rule[], status: ConnectionStatus = 'Connected') {
  const { ui } = account;
  await expectSavedRules(ui, ...rules);
  await ui.scenario.overview();
  await ui.scenario.expectCount(1);
  await ui.scenario.expectState(account, status);
}

export async function addAccount(scenario: ConnectionScenario, number: number, mailbox?: ImapMailbox) {
  const endpoint = mailbox ?? await scenario.mailbox('IMAP_PUSH', { folders: [receipts] });
  await scenario.overview();
  const account = await scenario.add(endpoint, `IMAP_PUSH ${number}`);
  await scenario.expectState(account, 'Connected');
  await expect.poll(() => endpoint.watchers()).toBeGreaterThan(0);
  return account;
}

export async function expectFilingPair(scenario: ConnectionScenario, first: SavedConnection, second: SavedConnection) {
  await expectSavedRules(new RuleUI(scenario, first.name), fileReceipts);
  await expectSavedRules(new RuleUI(scenario, second.name));
  await scenario.overview();
  await scenario.expectCount(2);
  for (const account of [first, second]) {
    await scenario.expectState(account, 'Connected');
    await expect.poll(() => account.mailbox.watchers()).toBeGreaterThan(0);
  }
}

export const invoiceTextRule = 'Subject / Contains';
export const workAddressRule = 'Sender address / Ends with';
export const correctedRegexRule = 'Subject / Corrected regex';
export const correctedRegex = '^+bill[0-9]+@shop[.]test$';

export const textRuleExamples = textFields.flatMap(field => textExamples.map(example => ({
  ...example, field, key: `${field} / ${example.comparison}`,
}))).map(example => ({ ...example, rule: {
  ...fileReceipts, conditions: [text(example.field, example.comparison, example.value)],
} }));

const corrected = {
  ...textRuleExamples.find(example => example.field === 'Subject' && example.comparison === 'Matches regex')!,
  key: correctedRegexRule,
  rule: { ...fileReceipts, conditions: [text('Subject', 'Matches regex', correctedRegex)] },
};

export function savedTextExample(key: string | undefined) {
  const example = key === correctedRegexRule ? corrected : textRuleExamples.find(example => example.key === key);
  if (!example) throw new Error(`Missing example for saved text rule ${key}`);
  return example;
}

export function textDelivery(example: { field: typeof textFields[number]; match: string; miss: string }, matches: boolean): Delivery {
  const selected = matches ? example.match : example.miss;
  const other = matches ? example.miss : example.match;
  return {
    senderName: example.field === 'Sender name' ? selected : other,
    senderAddress: example.field === 'Sender address' ? selected : other,
    subject: example.field === 'Subject' ? selected : other,
  };
}
