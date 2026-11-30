import { expect, test, type Locator, type Page } from '@playwright/test';
import { captureVisual } from './capture';
import { connections, crowdedConnections, crowdedOperations, facilities, history, operations, rules, support } from './mailbox-scenes';

const outcomeLabels: Record<string, string> = {
  wouldPerform: 'Would perform',
  skipped: 'Skipped',
  failed: 'Failed',
  alreadyDone: 'Already done',
  performed: 'Performed by AIMAP',
};

function connectionItem(page: Page, name: string) {
  return page.getByRole('list', { name: 'Saved connections', exact: true })
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
}

function manageConnection(item: Locator, name: string) {
  return item.getByRole('button', { name: `Manage ${name}`, exact: true });
}

function exactText(item: Page | Locator, text: string) {
  return item.getByText(text, { exact: true }).filter({ visible: true });
}

async function expectTextToFit(text: Locator) {
  const clipped = await text.filter({ visible: true }).evaluateAll(elements => elements.flatMap(element => {
    const bounds = element.getBoundingClientRect();
    const left = Math.max(0, bounds.left);
    const right = Math.min(document.documentElement.clientWidth, bounds.right);
    const range = document.createRange();
    range.selectNodeContents(element);
    const overflows = Array.from(range.getClientRects())
      .some(rect => rect.width > 0 && (rect.left < left - 1 || rect.right > right + 1));
    return overflows ? [element.textContent?.trim()] : [];
  }));
  expect(clipped, 'Rendered text fits horizontally').toEqual([]);
}

async function expectLayout(page: Page, image: string) {
  const { clientWidth, scrollWidth } = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(scrollWidth, 'Page fits the viewport without horizontal scrolling').toBe(clientWidth);
  await expectTextToFit(page.getByRole('button').or(page.getByRole('link')).or(page.getByRole('switch')));
  await captureVisual(page, image);
}

async function expectConnectionActions(page: Page, connection: typeof operations) {
  const item = connectionItem(page, connection.displayName);
  const address = item.getByTestId('connection-address');
  await expect(address).toBeVisible();
  await expect(address).toHaveText(connection.serverAddress);
  await expectTextToFit(address);
  await expect(item.getByRole('switch', { name: `Watch inbox for ${connection.displayName}`, exact: true }))
    .toBeChecked({ checked: connection.status !== 'notConnected' });
  await expect(item.getByRole('switch', { name: 'Dry run', exact: true })).toBeChecked({ checked: connection.dryRun });
  const reprocess = item.getByRole('button', { name: 'Reprocess', exact: true });
  if (connection.dryRun) await expect(reprocess).toBeEnabled();
  else await expect(reprocess).toBeDisabled();
  await expect(item.getByRole('link', { name: 'Filtering rules', exact: true })).toBeVisible();
  await expect(item.getByRole('link', { name: 'Action history', exact: true })).toBeVisible();
  await expect(item.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(item.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/connections', route => route.fulfill({ json: connections }));
  await page.route('**/api/connections/operations/rules', route => route.fulfill({ json: rules }));
  await page.route('**/api/connections/operations/action-history', route => route.fulfill({ json: history }));
});

test('first visit with no saved connections', async ({ page }) => {
  await page.route('**/api/connections', route => route.fulfill({ json: [] }));
  await page.goto('/');
  const overview = page.getByRole('region', { name: 'Connections', exact: true });
  await expect(overview.getByTestId('empty-connections')).toBeVisible();
  await expect(overview.getByRole('button', { name: 'Add connection', exact: true })).toBeEnabled();
  await expect(overview.getByRole('list', { name: 'Saved connections', exact: true })).toBeHidden();
  await expectLayout(page, 'connections-empty.png');
});

test('connections overview', async ({ page }, testInfo) => {
  await page.goto('/');
  const list = page.getByRole('list', { name: 'Saved connections', exact: true });
  await expect(list.getByTestId('connection-name')).toHaveText(connections.map(connection => connection.displayName));
  await expect(list.getByTestId('connection-status')).toHaveText(['Connected', 'Reconnecting', 'Not connected']);
  await expectTextToFit(list.getByTestId('connection-name').or(list.getByTestId('connection-status')));
  const failure = connectionItem(page, facilities.displayName).getByTestId('start-unreachable');
  await expect(failure).toBeVisible();
  await expect(failure).toHaveText(facilities.startFailure.message);
  await expectTextToFit(failure);

  if (testInfo.project.metadata.compact) {
    const first = connectionItem(page, operations.displayName);
    const manage = manageConnection(first, operations.displayName);
    for (const connection of connections) {
      const item = connectionItem(page, connection.displayName);
      await expect(manageConnection(item, connection.displayName)).toHaveAttribute('aria-expanded', 'false');
      await expect(item.getByTestId('connection-address')).toBeHidden();
      await expect(item.getByRole('button')).toHaveCount(1);
      await expect(item.getByRole('switch')).toHaveCount(0);
      await expect(item.getByRole('link')).toHaveCount(0);
    }
    await expect(exactText(first, 'Dry run')).toBeVisible();
    await expectLayout(page, 'connections.png');
    await manage.click();
    await expect(manage).toHaveAttribute('aria-expanded', 'true');
    await expectConnectionActions(page, operations);
    await expect(manageConnection(connectionItem(page, support.displayName), support.displayName))
      .toHaveAttribute('aria-expanded', 'false');
    await expectLayout(page, 'connections-expanded.png');
  } else {
    for (const connection of connections) {
      await expect(manageConnection(connectionItem(page, connection.displayName), connection.displayName)).toBeHidden();
      await expectConnectionActions(page, connection);
    }
    await expectLayout(page, 'connections.png');
  }
});

test('crowded connection row', { tag: ['@compact', '@phone-reference'] }, async ({ page }) => {
  await page.route('**/api/connections', route => route.fulfill({ json: crowdedConnections }));
  await page.goto('/');

  const list = page.getByRole('list', { name: 'Saved connections', exact: true });
  await expect(list.getByTestId('connection-name')).toHaveText(crowdedConnections.map(connection => connection.displayName));
  const item = connectionItem(page, crowdedOperations.displayName);
  const status = item.getByTestId('connection-status');
  const dryRun = exactText(item, 'Dry run');
  const failure = item.getByTestId('start-unreachable');
  const manage = manageConnection(item, crowdedOperations.displayName);

  await expect(status).toHaveText('Not connected');
  await expect(dryRun).toBeVisible();
  await expect(failure).toBeVisible();
  await expect(failure).toHaveText(crowdedOperations.startFailure.message);
  await expect(manage).toBeVisible();
  await expect(manage).toHaveText('Manage');
  await expect(manage).toHaveAttribute('aria-expanded', 'false');
  await expectTextToFit(item.getByTestId('connection-name').or(status).or(dryRun).or(failure));
  await expectLayout(page, 'connections-crowded.png');
});

test('compact connection actions keep keyboard access through refresh and resize', { tag: '@compact' }, async ({ page }) => {
  let refreshed = false;
  await page.route('**/api/connections', route => route.fulfill({
    json: refreshed ? [{ ...operations, status: 'reconnecting' }, support, facilities] : connections,
  }));
  await page.goto('/');
  const first = connectionItem(page, operations.displayName);
  const second = connectionItem(page, support.displayName);
  const manage = manageConnection(first, operations.displayName);
  const secondManage = manageConnection(second, support.displayName);
  await expect(manage).toBeVisible();

  await page.getByRole('button', { name: 'Add connection', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(manage).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(secondManage).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(manage).toBeFocused();

  await page.keyboard.press('Space');
  await expect(manage).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  const filteringRules = first.getByRole('link', { name: 'Filtering rules', exact: true });
  await expect(filteringRules).toBeFocused();

  refreshed = true;
  await expect(first.getByTestId('connection-status')).toHaveText('Reconnecting');
  await expect(manage).toHaveAttribute('aria-expanded', 'true');
  await expect(filteringRules).toBeFocused();

  await page.keyboard.press('Shift+Tab');
  await expect(manage).toBeFocused();
  await page.keyboard.press('Space');
  await expect(manage).toHaveAttribute('aria-expanded', 'false');
  await expect(filteringRules).toBeHidden();
  await expect(manage).toBeFocused();

  const narrowViewport = page.viewportSize()!;
  await page.setViewportSize({ ...narrowViewport, width: 768 });
  await expect(manage).toBeHidden();
  await expect(first.locator(':focus')).toBeVisible();
  await filteringRules.focus();
  await page.setViewportSize(narrowViewport);
  await expect(manage).toHaveAttribute('aria-expanded', 'true');
  await expect(filteringRules).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Filtering rules', exact: true })
    .getByTestId('connection-name')).toHaveText(operations.displayName);
});

test('resizing keeps lower connection controls in view when restoring focus', { tag: '@compact' }, async ({ page }) => {
  const narrowViewport = { ...page.viewportSize()!, height: 380 };
  // Keep the overview scrollable past the tested connection at both widths.
  const followingConnections = ['Billing', 'Recruiting', 'Sales', 'Returns'].map(displayName => ({
    ...support,
    id: displayName.toLowerCase(),
    displayName,
  }));
  await page.route('**/api/connections', route => route.fulfill({ json: [...connections, ...followingConnections] }));
  await page.setViewportSize(narrowViewport);
  await page.goto('/');
  const item = connectionItem(page, facilities.displayName);
  const manage = manageConnection(item, facilities.displayName);
  await manage.focus();
  await expect(manage).toBeInViewport();

  await test.step('widen with Manage focused', async () => {
    await page.setViewportSize({ ...narrowViewport, width: 641 });
    const watch = item.getByRole('switch', { name: `Watch inbox for ${facilities.displayName}`, exact: true });
    await expect(watch).toBeFocused();
    await expect.soft(watch).toBeInViewport({ ratio: 1 });
  });

  await test.step('narrow with Delete connection open', async () => {
    const remove = item.getByRole('button', { name: 'Delete', exact: true });
    await remove.evaluate(button => button.scrollIntoView({ block: 'start' }));
    await remove.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Delete connection?', exact: true });
    await expect(dialog.getByTestId('connection-name')).toHaveText(facilities.displayName);
    await page.setViewportSize(narrowViewport);
    await expect(manage).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(manage).toBeFocused();
    await expect(manage).toBeInViewport({ ratio: 1 });
  });
});

test('connection editor', async ({ page }) => {
  await page.goto('/?view=edit-connection&connection=operations');
  const port = page.getByLabel('Port', { exact: true });
  await port.fill('70000');
  await port.blur();
  const error = page.getByRole('alert', { name: 'Port error' });
  await expect(error).toBeVisible();
  await expectTextToFit(error);
  await expect(page.getByLabel('Username', { exact: true })).toHaveValue(operations.username);
  await expectLayout(page, 'connection-editor.png');
  await page.getByRole('link', { name: 'AIMAP connections', exact: true }).press('Enter');
  await expect(page.getByRole('region', { name: 'Connections', exact: true })
    .getByRole('list', { name: 'Saved connections', exact: true })).toBeVisible();
});

test('populated rule list shows actions in evaluation order', { tag: '@rule-list' }, async ({ page }) => {
  await page.goto('/?view=filtering-rules&connection=operations');
  const list = page.getByRole('list', { name: 'Saved rules', exact: true });
  const items = list.getByRole('listitem');
  await expect(items).toHaveCount(rules.length);
  await expect(list.getByTestId('rule-title')).toHaveText(rules.map(({ rule }) => rule.title));
  await expectTextToFit(list.getByTestId('rule-title'));
  for (const [index, { rule }] of rules.entries()) {
    const item = items.nth(index);
    await expect(item.getByRole('button', { name: 'Move up', exact: true })).toBeEnabled({ enabled: index !== 0 });
    await expect(item.getByRole('button', { name: 'Move down', exact: true }))
      .toBeEnabled({ enabled: index !== rules.length - 1 });
    await expect(item.getByRole('button', { name: 'Edit rule', exact: true })).toBeVisible();
    await expect(item.getByRole('button', { name: 'Delete rule', exact: true })).toBeVisible();
    if (rule.actions.moveToFolder) {
      const move = exactText(item, `Move to ${rule.actions.moveToFolder}`);
      await expect(move).toBeVisible();
      await expectTextToFit(move);
    }
    if (rule.actions.markAsRead) await expect(exactText(item, 'Mark as read')).toBeVisible();
    await expect(exactText(item, rule.continueAfterMatch ? 'Continue after match' : 'Stop after match')).toBeVisible();
    await expect(exactText(item, String(rule.position))).toBeVisible();
  }
  await expectLayout(page, 'filtering-rules.png');
});

test.describe('action history layout', () => {
  test.use({ locale: 'en-US', timezoneId: 'UTC' });

  test('shows message details and outcomes', async ({ page }) => {
    await page.goto('/?view=action-history&connection=operations');
    const list = page.getByRole('list', { name: 'Recorded actions', exact: true });
    const items = list.getByRole('listitem');
    await expect(items).toHaveCount(history.length);
    await expect(list.getByRole('heading')).toHaveText(history.map(entry => entry.subject));
    await expect(exactText(list, 'Dry run')).toHaveCount(1);

    for (const [index, entry] of history.entries()) {
      const item = items.nth(index);
      const sender = exactText(item, entry.senderAddress);
      const action = exactText(item, entry.action === 'move' ? `Move to ${entry.destinationFolder}` : 'Mark as read');
      const rule = exactText(item, entry.ruleTitle);
      const outcome = exactText(item, outcomeLabels[entry.outcome]);
      const reason = item.getByTestId('action-reason');
      await expect(sender).toBeVisible();
      await expect(action).toBeVisible();
      await expect(rule).toBeVisible();
      await expect(outcome).toBeVisible();
      await expect(item.locator('time')).toHaveAttribute('datetime', new Date(entry.determinedAt).toISOString());
      if (entry.dryRun) await expect(exactText(item, 'Dry run')).toBeVisible();
      if (entry.reason) {
        await expect(reason).toBeVisible();
        await expect(reason).toHaveText(entry.reason);
      } else {
        await expect(reason).toBeHidden();
      }
      await expectTextToFit(sender.or(action).or(rule).or(outcome).or(reason).or(item.getByRole('heading')));
    }
    await expectLayout(page, 'action-history.png');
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
  await expectLayout(page, 'nested-rule.png');
});
