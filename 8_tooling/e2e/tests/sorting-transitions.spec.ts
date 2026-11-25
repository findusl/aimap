import { expect } from '@playwright/test';
import { connectionEditor } from '../support/connection-editor';
import { secondAddress, test, type ConnectionScenario } from '../support/connections';
import { fileAndRead, fileReceipts, readInvoices, receipts, RuleUI } from '../support/rules';
import { addAccount, expectMessage, expectSavedRules, expectSortingState, sortingConnection } from '../support/sorting';

async function disconnectedByOutage(scenario: ConnectionScenario) {
  const account = await sortingConnection(scenario, fileReceipts);
  await expect.poll(() => account.mailbox.watchers()).toBeGreaterThan(0);
  await account.mailbox.setOnline(false);
  await scenario.expectState(account, 'Reconnecting');
  await expect.poll(() => account.mailbox.sessions()).toBe(0);
  return account;
}

test('TC 013-07 — a connection with a saved rule reconnects after losing its endpoint', async ({ scenario }) => {
  const account = await disconnectedByOutage(scenario);
  await expectSortingState(account, [fileReceipts], 'Reconnecting');
});

async function mailDuringOutage(scenario: ConnectionScenario) {
  const account = await disconnectedByOutage(scenario);
  const [first, second, order] = await account.mailbox.deliverBatch([
    { subject: 'your first invoice' }, { subject: 'your second invoice' }, { subject: 'your order' },
  ]);
  for (const id of [first, second, order]) await expectMessage(account.mailbox, id, 'INBOX', false);
  await scenario.expectState(account, 'Reconnecting');
  return { account, first, second, order };
}

test('TC 036-01 — both matching invoices and the order wait in the offline inbox', async ({ scenario }) => {
  const { account } = await mailDuringOutage(scenario);
  await expectSortingState(account, [fileReceipts], 'Reconnecting');
});

test('TC 034-01 — automatic reconnection files only the waiting invoices', async ({ scenario }) => {
  const { account, first, second, order } = await mailDuringOutage(scenario);
  await account.mailbox.setOnline(true);
  await scenario.expectState(account, 'Connected');
  await expectMessage(account.mailbox, first, receipts, false);
  await expectMessage(account.mailbox, second, receipts, false);
  await expectMessage(account.mailbox, order, 'INBOX', false);
  await expectSortingState(account, [fileReceipts]);
});

async function processedInvoice(scenario: ConnectionScenario) {
  const account = await sortingConnection(scenario, readInvoices);
  const invoice = await account.mailbox.deliver({ subject: 'first invoice' });
  await expectMessage(account.mailbox, invoice, 'INBOX', true);
  return { account, invoice };
}

test('TC 037-01 — resume sorting and mark only the new invoice as read', async ({ scenario }) => {
  const { account, invoice } = await processedInvoice(scenario);
  const { mailbox, name } = account;
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  await expectMessage(mailbox, invoice, 'INBOX', true);
  await mailbox.setRead(invoice, false);
  const next = await mailbox.deliver({ subject: 'second invoice' });
  await expectMessage(mailbox, invoice, 'INBOX', false);
  await expectMessage(mailbox, next, 'INBOX', false);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMessage(mailbox, next, 'INBOX', true);
  await expectMessage(mailbox, invoice, 'INBOX', false);
  await expectSortingState(account, [readInvoices]);
});

test('TC 037-02 — an opted-in edit also files the processed invoice', async ({ scenario }) => {
  const { account, invoice } = await processedInvoice(scenario);
  const { ui, mailbox } = account;
  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  await expectMessage(mailbox, invoice, 'INBOX', true);
  await ui.save('edit');
  await expectMessage(mailbox, invoice, receipts, true);
  await expectSortingState(account, [fileAndRead]);
  await ui.edit(fileAndRead.title);
  await expect(ui.applyExisting).toBeChecked({ checked: false });
});

test('TC 037-03 — the default rule edit files only the next invoice', async ({ scenario }) => {
  const { account, invoice } = await processedInvoice(scenario);
  const { ui, mailbox } = account;
  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  await expect(ui.applyExisting).toBeChecked({ checked: false });
  await ui.save('edit');
  const next = await mailbox.deliver({ subject: 'new invoice' });
  await expectMessage(mailbox, next, receipts, true);
  await expectMessage(mailbox, invoice, 'INBOX', true);
  await expectSortingState(account, [fileAndRead]);
});

test('TC 037-04 — leaving a checked rule edit discards the requested run', async ({ scenario }) => {
  const { account, invoice } = await processedInvoice(scenario);
  const { ui, mailbox } = account;
  await ui.edit(readInvoices.title);
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  await scenario.page.goBack();
  await expect(ui.region).toBeVisible();
  await ui.expectDetails(readInvoices);
  await expect(ui.applyExisting).toBeChecked({ checked: false });
  await expectMessage(mailbox, invoice, 'INBOX', true);
  await expectSortingState(account, [readInvoices]);
});

test('TC 037-05 — Changing the server address preserves processing history', async ({ scenario, page }) => {
  const { account, invoice } = await processedInvoice(scenario);
  const { mailbox, name, ui } = account;
  const alternate = account.serverAddress === secondAddress ? process.env.AIMAP_IMAP_HOST || '127.0.0.1' : secondAddress;
  expect(alternate, 'The two fixture hostnames must be distinct').not.toBe(account.serverAddress);
  await mailbox.setRead(invoice, false);
  await expectMessage(mailbox, invoice, 'INBOX', false);

  const priorLogins = await mailbox.successfulLogins();
  await scenario.edit(name);
  await connectionEditor(page).getByLabel('Server address', { exact: true }).fill(alternate);
  const edited = await scenario.save(mailbox, name, true, alternate);
  await scenario.expectState(edited, 'Connected');
  await expect.poll(() => mailbox.successfulLogins()).toBeGreaterThan(priorLogins);
  const renamedRule = 'Read relocated invoices';
  await ui.edit(readInvoices.title);
  await ui.title.fill(renamedRule);
  await expect(ui.applyExisting).not.toBeChecked();
  await ui.save('edit');
  await expectMessage(mailbox, invoice, 'INBOX', false);

  const next = await mailbox.deliver({ subject: 'new invoice at the updated address' });
  await expectMessage(mailbox, next, 'INBOX', true);
  await expectMessage(mailbox, invoice, 'INBOX', false);
  await ui.edit(renamedRule);
  await ui.title.fill(readInvoices.title);
  await ui.save('edit');
  await expectSortingState({ ...edited, ui }, [readInvoices]);
});

test('TC 043-01 — the filing connection handles the same invoice after the reading connection', async ({ scenario }) => {
  const reader = await addAccount(scenario, 1);
  const filer = await addAccount(scenario, 2, reader.mailbox);
  const readerUI = new RuleUI(scenario, reader.name);
  const filerUI = new RuleUI(scenario, filer.name);
  const fileInvoices = { ...fileReceipts, title: 'File invoices', continueAfter: false };
  await readerUI.create(readInvoices);
  await filerUI.create(fileInvoices);
  await expectSavedRules(readerUI, readInvoices);
  await expectSavedRules(filerUI, fileInvoices);
  await scenario.overview();
  await scenario.expectState(reader, 'Connected');
  await scenario.expectState(filer, 'Connected');
  await scenario.toggle(filer.name);
  await scenario.expectState(filer, 'Not connected');
  await scenario.expectState(reader, 'Connected');
  const invoice = await reader.mailbox.deliver({ subject: 'invoice' });
  await expectMessage(reader.mailbox, invoice, 'INBOX', true);
  await scenario.toggle(filer.name);
  await expectMessage(filer.mailbox, invoice, receipts, true);
  await scenario.expectState(filer, 'Connected');
  await scenario.expectState(reader, 'Connected');
  await scenario.expectCount(2);
  await expectSavedRules(readerUI, readInvoices);
  await expectSavedRules(filerUI, fileInvoices);
});
