import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { deliverForDecision, expectDecisionStatus, prepareMail, receiptQuestion } from '../support/ai';
import { connectionList } from '../support/connection-editor';
import type { ConnectionScenario, SavedConnection } from '../support/connections';
import { fileAiReceipts, fileReceipts, receipts, RuleUI } from '../support/rules';
import {
  addAccount, expectFilingPair, expectMessage, expectSortingState, savedTextExample, textDelivery,
} from '../support/sorting';
import { visibleValue } from '../support/visible-value';

chainCase('013-09', '013', { timeout: 10 * 60_000 }, async ({ chain, step }) => {
  const account = chain.first;
  const example = savedTextExample(chain.state.textRule);
  const matching = textDelivery(example, true);
  step(1);
  const batch = Array.from({ length: 1_000 }, (_, index) => ({ ...matching, body: `Batch arrival ${index + 1}` }));
  const ids = await account.mailbox.deliverBatch(batch);
  step(2);
  await expect.poll(async () => {
    const messages = await account.mailbox.inspectMany(ids);
    return [...messages].filter(([, copies]) =>
      copies.length !== 1 || copies[0].folder !== receipts || copies[0].read
    ).slice(0, 10);
  }, { message: 'First ten burst messages missing, duplicated, read or in the wrong folder', timeout: 5 * 60_000 }).toEqual([]);
  step(3);
  const next = await account.mailbox.deliver({ ...matching, body: 'Arrival after the burst' });
  await expectMessage(account.mailbox, next, receipts, false);
  await expectSortingState(account, [example.rule]);
});

chainCase('013-10', '013', { timeout: 10 * 60_000 }, async ({ chain, step }) => {
  const account = chain.first;
  const example = savedTextExample(chain.state.textRule);
  const matching = textDelivery(example, true);
  const sizeBytes = 104_857_600;
  step(1);
  const large = await account.mailbox.deliver({ ...matching, sizeBytes });
  step(2);
  await expectMessage(account.mailbox, large, receipts, false, { sizeBytes, timeout: 5 * 60_000 });
  step(3);
  const ordinary = await account.mailbox.deliver({ ...matching, body: 'Amount due today.' });
  await expectMessage(account.mailbox, ordinary, receipts, false);
  await expectSortingState(account, [example.rule]);
});

chainCase('017-08', '017', { timeout: 3 * 60_000 }, async ({ chain, ai, step }) => {
  const account = chain.first;
  const sizeBytes = 104_857_600;
  step(1);
  const evidence = 'Payment received for order NW-903';
  const mail = prepareMail(account.mailbox, 'Document delivery', evidence);
  await ai.answer(mail.id, receiptQuestion, true, evidence);
  const large = await account.mailbox.deliver({ ...mail, sizeBytes, padWithAttachment: true });

  step(2);
  await expect.poll(() => ai.observe(large, receiptQuestion), {
    message: `Expected a successful receipt decision from the body of ${large}`,
    timeout: 30_000,
  }).toMatchObject({ count: 1, lastStatus: 200, passageMismatches: 0 });
  await expectMessage(account.mailbox, large, receipts, true, { sizeBytes });

  step(3);
  const ordinary = await deliverForDecision(account.mailbox, ai, 'Order update',
    { [receiptQuestion]: true }, 'The card payment for order NW-904 has cleared.');
  await expectDecisionStatus(ai, ordinary, receiptQuestion, 200);
  await expectMessage(account.mailbox, ordinary, receipts, true);
  await expectSortingState(account, [fileAiReceipts]);
});

async function expectAllActive(scenario: ConnectionScenario, accounts: SavedConnection[]) {
  await scenario.overview();
  await scenario.expectCount(accounts.length);
  const connectedRows = connectionList(scenario.page).getByRole('listitem').filter({
    has: visibleValue(scenario.page, 'connection-status', 'Connected'),
  });
  await expect(connectedRows).toHaveCount(accounts.length);
  await expect(connectedRows.getByRole('switch', { name: /^Watch inbox for /, checked: true })).toHaveCount(accounts.length);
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

chainCase('035-03', '035', { timeout: 30 * 60_000 }, async ({ chain, scenario, step }) => {
  const { first, second } = chain;
  const accounts: SavedConnection[] = [first, second];
  step(1);
  await new RuleUI(scenario, second.name).create(fileReceipts);
  for (let number = 3; number <= 100; number++) {
    const account = await addAccount(scenario, number);
    accounts.push(account);
    await new RuleUI(scenario, account.name).create(fileReceipts);
  }
  await expectAllActive(scenario, accounts);
  step(2);
  await sortWave(accounts, 1);
  await expectAllActive(scenario, accounts);
  step(3);
  await sortWave(accounts, 2);
  step(4);
  await scenario.overview();
  for (const account of accounts.slice(2)) await scenario.delete(account);
  await new RuleUI(scenario, second.name).delete(fileReceipts.title);
  await expectFilingPair(scenario, first, second);
});
