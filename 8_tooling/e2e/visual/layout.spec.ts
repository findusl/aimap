import { expect, test } from '@playwright/test';

const connection = {
  id: 'operations',
  displayName: 'European Operations and Customer Support Shared Mailbox',
  serverAddress: 'imap.european-operations.customer-support.example.org',
  port: 993,
  security: 'implicitTls',
  useLogin: true,
  username: 'operations',
  status: 'connected',
  hasStoredPassword: true,
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/connections', route => route.fulfill({ json: [connection] }));
  await page.route('**/api/connections/operations/rules', route => route.fulfill({ json: [] }));
});

test('connections overview', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('connection-address')).toHaveText(connection.serverAddress);
  await expect(page).toHaveScreenshot('connections.png', { fullPage: true });
});

test('connection editor', async ({ page }) => {
  await page.goto('/?view=edit-connection&connection=operations');
  const port = page.getByLabel('Port', { exact: true });
  await port.fill('70000');
  await port.blur();
  await expect(page.getByRole('alert', { name: 'Port error' })).toBeVisible();
  await expect(page.getByLabel('Username', { exact: true })).toHaveValue('operations');
  await expect(page).toHaveScreenshot('connection-editor.png', { fullPage: true });
});

test('nested rule editor', async ({ page }) => {
  await page.goto('/?view=add-rule&connection=operations');
  await page.getByLabel('Title', { exact: true }).fill('Sort invoices');
  await page.getByRole('button', { name: 'Add condition', exact: true }).click();
  await page.getByRole('combobox', { name: 'Condition type 1', exact: true }).selectOption({ label: 'All' });
  await page.getByRole('button', { name: 'Add condition to 1', exact: true }).click();
  const child = page.getByRole('group', { name: 'Condition 1.1', exact: true });
  await child.getByLabel('Value', { exact: true }).fill('invoice');
  await page.getByLabel('Mark as read', { exact: true }).check();
  await expect(page).toHaveScreenshot('nested-rule.png', { fullPage: true });
});
