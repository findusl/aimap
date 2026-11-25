import { expect } from '@playwright/test';
import type { ImapMailbox, StoredMessage } from '../fixtures/imap/mailbox';
import type { ConnectionScenario, ConnectionStatus, SavedConnection } from './connections';
import { fileReceipts, receipts, RuleUI, type Rule } from './rules';

export async function expectMessage(
  mailbox: ImapMailbox, id: string, folder: string, read: boolean,
  options: { sizeBytes?: number; timeout?: number } = {},
) {
  const expected: Partial<StoredMessage> = { folder, read };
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

export async function sortingConnection(scenario: ConnectionScenario, ...rules: Rule[]) {
  const saved = await scenario.connected({ folders: ['Home/Receipts', receipts, 'Work/Review'] });
  const ui = new RuleUI(scenario, saved.name);
  for (const rule of rules) await ui.create(rule);
  const account = { ...saved, ui };
  await expectSortingState(account, rules);
  return account;
}

export async function addAccount(scenario: ConnectionScenario, number: number, mailbox?: ImapMailbox) {
  const endpoint = mailbox ?? await scenario.mailbox('IMAP_PUSH', { folders: [receipts] });
  await scenario.overview();
  const account = await scenario.add(endpoint, `IMAP_PUSH ${number}`);
  await scenario.expectState(account, 'Connected');
  await expect.poll(() => endpoint.watchers()).toBeGreaterThan(0);
  return account;
}

export async function filingPair(scenario: ConnectionScenario) {
  const first = await addAccount(scenario, 1);
  const second = await addAccount(scenario, 2);
  await new RuleUI(scenario, first.name).create(fileReceipts);
  await expectFilingPair(scenario, first, second);
  return [first, second] as const;
}

export async function expectFilingPair(scenario: ConnectionScenario, first: SavedConnection, second: SavedConnection) {
  await expectSavedRules(new RuleUI(scenario, first.name), fileReceipts);
  await expectSavedRules(new RuleUI(scenario, second.name));
  await scenario.overview();
  await scenario.expectCount(2);
  await scenario.expectState(first, 'Connected');
  await scenario.expectState(second, 'Connected');
}
