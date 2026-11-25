import { expect } from '@playwright/test';
import { connectionList } from '../support/connection-editor';
import { test, type ConnectionScenario, type SavedConnection } from '../support/connections';
import { fileReceipts, receipts, RuleUI } from '../support/rules';
import { addAccount, expectFilingPair, expectMessage, expectSortingState, filingPair, sortingConnection } from '../support/sorting';
import { visibleValue } from '../support/visible-value';

test('TC 013-09 — sort a single burst of 1,000 emails and the next arrival', async ({ scenario }) => {
  test.setTimeout(10 * 60_000);
  const account = await sortingConnection(scenario, fileReceipts);
  const batch = Array.from({ length: 1_000 }, (_, index) => ({ subject: `invoice ${index + 1}` }));
  const ids = await account.mailbox.deliverBatch(batch);
  await expect.poll(async () => {
    const messages = await account.mailbox.inspectMany(ids);
    return [...messages].filter(([, copies]) =>
      copies.length !== 1 || copies[0].folder !== receipts || copies[0].read
    ).slice(0, 10);
  }, { message: 'First ten burst messages missing, duplicated, read or in the wrong folder', timeout: 5 * 60_000 }).toEqual([]);
  const next = await account.mailbox.deliver({ subject: 'invoice after burst' });
  await expectMessage(account.mailbox, next, receipts, false);
  await expectSortingState(account, [fileReceipts]);
});

test('TC 013-10 — move an intact 100 MiB email and then an ordinary arrival', async ({ scenario }) => {
  test.setTimeout(10 * 60_000);
  const account = await sortingConnection(scenario, fileReceipts);
  const sizeBytes = 104_857_600;
  const large = await account.mailbox.deliver({ subject: 'large invoice', sizeBytes });
  await expectMessage(account.mailbox, large, receipts, false, { sizeBytes, timeout: 5 * 60_000 });
  const ordinary = await account.mailbox.deliver({ subject: 'ordinary invoice', body: 'Amount due today.' });
  await expectMessage(account.mailbox, ordinary, receipts, false);
  await expectSortingState(account, [fileReceipts]);
});

async function expectAllActive(scenario: ConnectionScenario, accounts: SavedConnection[]) {
  await scenario.overview();
  await scenario.expectCount(accounts.length);
  const connectedRows = connectionList(scenario.page).getByRole('listitem').filter({
    has: visibleValue(scenario.page, 'connection-status', 'Connected'),
  });
  await expect(connectedRows).toHaveCount(accounts.length);
  await expect(connectedRows.getByRole('switch', { checked: true })).toHaveCount(accounts.length);
  // Query all fixtures together so the observed sessions overlap.
  await expect.poll(async () => {
    const sessionCounts = await Promise.all(accounts.map(({ mailbox }) => mailbox.sessions()));
    return accounts.filter((_, index) => sessionCounts[index] === 0).map(({ name }) => name);
  }).toEqual([]);
}

async function sortWave(accounts: SavedConnection[], wave: number) {
  const invoices = await Promise.all(accounts.map(({ mailbox }) =>
    mailbox.deliver({ subject: 'invoice', body: `Delivery ${wave}` })
  ));
  for (const [index, account] of accounts.entries()) {
    await expectMessage(account.mailbox, invoices[index], receipts, false, { timeout: 2 * 60_000 });
  }
}

test('TC 035-03 — all 100 active connections sort two successive waves', async ({ scenario }) => {
  test.setTimeout(30 * 60_000);
  const [first, second] = await filingPair(scenario);
  const accounts = [first, second];
  await new RuleUI(scenario, second.name).create(fileReceipts);
  for (let number = 3; number <= 100; number++) {
    const account = await addAccount(scenario, number);
    accounts.push(account);
    await new RuleUI(scenario, account.name).create(fileReceipts);
  }
  await expectAllActive(scenario, accounts);
  await sortWave(accounts, 1);
  await expectAllActive(scenario, accounts);
  await sortWave(accounts, 2);
  await scenario.overview();
  for (const account of accounts.slice(2)) await scenario.delete(account);
  await new RuleUI(scenario, second.name).delete(fileReceipts.title);
  await expectFilingPair(scenario, first, second);
});
