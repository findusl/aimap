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
  dryRun: true,
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/connections', route => route.fulfill({ json: [connection] }));
  await page.route('**/api/connections/operations/rules', route => route.fulfill({ json: [] }));
});

test('connections overview', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('connection-address')).toHaveText(connection.serverAddress);
  await expect(page.getByRole('switch', { name: 'Dry run', exact: true })).toBeChecked();
  await expect(page.getByRole('button', { name: 'Reprocess', exact: true })).toBeEnabled();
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

test.describe('action history layout', () => {
  test.use({ locale: 'en-US', timezoneId: 'UTC' });

  test('shows message details and outcomes', async ({ page }) => {
    const advisory = 'A matching message was found in the destination folder, and the inbox copy was marked for deletion during confirmation. Check both folders.';
    const message = {
      subject: 'November invoice for the European Operations and Customer Support shared mailbox',
      senderAddress: 'billing@european-operations.customer-support.example.org',
      determinedAt: Date.UTC(2026, 10, 29, 14, 35),
    };
    await page.route('**/api/connections/operations/action-history', route => route.fulfill({ json: [
      {
        ...message, ruleTitle: 'Preview supplier invoice filing', action: 'move',
        destinationFolder: 'European Operations/Accounting and Procurement/Supplier Invoices/November 2026',
        outcome: 'wouldPerform', dryRun: true,
      },
      {
        ...message, ruleTitle: 'Mark reviewed supplier invoices as read', action: 'markAsRead', outcome: 'skipped',
        reason: 'An earlier move failed.', dryRun: false,
      },
      {
        ...message, ruleTitle: 'File supplier invoices for review', action: 'move',
        destinationFolder: 'European Operations/Accounting and Procurement/Supplier Invoices/November 2026',
        outcome: 'failed', reason: 'The mail server refused the move.', dryRun: false,
      },
      {
        ruleTitle: 'File travel receipts', subject: 'Train receipt for November', action: 'move',
        destinationFolder: 'Work/Travel receipts', outcome: 'alreadyDone', reason: advisory, dryRun: false,
        determinedAt: Date.UTC(2026, 10, 28, 15),
      },
      {
        ruleTitle: 'Mark internal notices as read', subject: 'Office hours in December',
        action: 'markAsRead', outcome: 'alreadyDone', determinedAt: Date.UTC(2026, 10, 28, 12), dryRun: false,
      },
      {
        ruleTitle: 'Archive weekly updates', subject: 'Weekly operations update', action: 'move',
        destinationFolder: 'Work/Updates', outcome: 'performed', determinedAt: Date.UTC(2026, 10, 27, 15), dryRun: false,
      },
    ] }));
    await page.goto('/');
    await page.getByRole('link', { name: 'Action history', exact: true }).click();
    const list = page.getByRole('list', { name: 'Recorded actions', exact: true });
    const actions = list.getByRole('listitem');
    await expect(actions).toHaveCount(6);
    await expect(list.getByText('Dry run', { exact: true }).filter({ visible: true })).toHaveCount(1);
    const travel = actions.filter({ hasText: 'Train receipt for November' });
    await expect(travel.getByText('Already done', { exact: true })).toBeVisible();
    const reason = travel.getByTestId('action-reason');
    await expect(reason).toBeVisible();
    await expect(reason).toHaveText(advisory);
    await expect(actions.filter({ hasText: 'Office hours in December' }).getByTestId('action-reason')).toBeHidden();
    await expect(page).toHaveScreenshot('action-history.png', { fullPage: true });
  });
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
