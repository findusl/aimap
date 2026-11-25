import { expect } from '@playwright/test';
import type { ImapKind, ImapMailbox, MailboxOptions } from '../fixtures/imap/mailbox';
import {
  connectionEditor, expectEmptyOverview, fillConnectionEditor,
} from '../support/connection-editor';
import {
  test, expectNotice, secondAddress, type ConnectionScenario, type ConnectionStatus, type SavedConnection,
} from '../support/connections';

const notificationError = 'This server cannot notify the service when new mail arrives, so automatic sorting is unavailable.';

async function expectTestResult(scenario: ConnectionScenario, outcome: 'success' | 'no push' | 'offline' | 'login') {
  const editor = connectionEditor(scenario.page);
  await editor.getByRole('button', { name: 'Test connection', exact: true }).click();
  if (outcome === 'no push') {
    await expect(editor.getByTestId('connection-test-no-notifications')).toBeVisible();
    await expect(editor.getByTestId('connection-test-no-notifications')).toHaveText(notificationError);
  } else if (outcome === 'success') {
    await expectNotice(editor, 'connection-test-success');
  } else {
    await expectNotice(editor, outcome === 'login' ? 'connection-test-login-failed' : 'connection-test-unreachable');
  }
}

// These cases each use a separate mailbox per connection.
async function expectSeparateMailboxState(scenario: ConnectionScenario, saved: SavedConnection, status: ConnectionStatus) {
  await scenario.expectState(saved, status);
  if (status === 'Connected') await expect.poll(() => saved.mailbox.watchers()).toBeGreaterThan(0);
  else await expect.poll(() => saved.mailbox.sessions()).toBe(0);
}

async function expectFailed(scenario: ConnectionScenario, saved: SavedConnection, noPush: boolean) {
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await expectNotice(scenario.row(saved.name), noPush ? 'start-no-notifications' : 'start-unreachable');
}

async function expectActiveWithoutRules(scenario: ConnectionScenario, saved: SavedConnection) {
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Connected');
  await scenario.expectNoRules(saved.name);
}

async function stopped(scenario: ConnectionScenario, options: MailboxOptions = {}) {
  const saved = await scenario.connected(options);
  await scenario.toggle(saved.name);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  return saved;
}

async function reconnecting(scenario: ConnectionScenario) {
  const saved = await scenario.connected();
  await saved.mailbox.setOnline(false);
  await expectSeparateMailboxState(scenario, saved, 'Reconnecting');
  return saved;
}

async function failed(scenario: ConnectionScenario, kind: ImapKind, online: boolean) {
  const saved = await scenario.add(await scenario.mailbox(kind, { online }), kind);
  await expectFailed(scenario, saved, online);
  return saved;
}

async function replaceEndpoint(
  scenario: ConnectionScenario, saved: SavedConnection, mailbox: ImapMailbox, password = mailbox.settings.password,
) {
  await scenario.edit(saved.name);
  await fillConnectionEditor(scenario.page, { displayName: saved.name, ...mailbox.settings, password });
  return scenario.save(mailbox, saved.name, true);
}

function deliverInvoices(mailbox: ImapMailbox) {
  return mailbox.deliverBatch([{ subject: 'invoice 1' }, { subject: 'invoice 2' }]);
}

async function expectUnreadInbox(mailbox: ImapMailbox, ids: string[]) {
  for (const id of ids) expect(await mailbox.inspect(id)).toMatchObject({ folder: 'INBOX', read: false });
}

async function expectStoredSettings(scenario: ConnectionScenario, { name, mailbox, serverAddress }: SavedConnection) {
  const editor = connectionEditor(scenario.page);
  await expect(editor.getByLabel('Display name', { exact: true })).toHaveValue(name);
  await expect(editor.getByLabel('Server address', { exact: true })).toHaveValue(serverAddress);
  await expect(editor.getByLabel('Port', { exact: true })).toHaveValue(String(mailbox.settings.port));
  await expect(editor.getByRole('combobox', { name: 'Connection security', exact: true }).getByRole('option', { selected: true }))
    .toHaveText(mailbox.settings.security);
  await expect(editor.getByLabel('Use login', { exact: true })).toBeChecked();
  await expect(editor.getByLabel('Username', { exact: true })).toHaveValue(mailbox.settings.username);
  await expect(editor.getByLabel('Password', { exact: true })).toHaveValue('');
  await expectNotice(editor, 'stored-password');
}

for (const variant of [
  { id: '001-01', kind: 'IMAP_PUSH', online: true, name: 'Personal mail', outcome: 'success' },
  { id: '001-02', kind: 'IMAP_NO_PUSH', online: true, name: 'IMAP_NO_PUSH', outcome: 'no push' },
  { id: '001-03', kind: 'IMAP_PUSH', online: false, name: 'IMAP_PUSH', outcome: 'offline' },
  { id: '001-06', kind: 'IMAP_NO_PUSH', online: false, name: 'IMAP_NO_PUSH', outcome: 'offline' },
] as const) {
  for (const runTest of [false, true]) {
    test(`TC ${variant.id} — Save ${variant.kind} ${variant.online ? 'online' : 'offline'}, ${runTest ? 'with' : 'without'} Test connection`, async ({ scenario }) => {
      const mailbox = await scenario.mailbox(variant.kind, { online: variant.online });
      await scenario.draft(mailbox, variant.name);
      if (runTest) await expectTestResult(scenario, variant.outcome);
      const saved = await scenario.save(mailbox, variant.name);
      if (variant.outcome === 'success') await expectActiveWithoutRules(scenario, saved);
      else await expectFailed(scenario, saved, variant.outcome === 'no push');
    });
  }
}

for (const runTest of [false, true]) {
  test(`TC 001-04 — Back discards the draft ${runTest ? 'after' : 'without'} testing`, async ({ scenario, page }) => {
    await scenario.draft(await scenario.mailbox(), 'IMAP_PUSH');
    if (runTest) await expectTestResult(scenario, 'success');
    await page.goBack();
    await expectEmptyOverview(page);
    await page.reload();
    await expectEmptyOverview(page);
  });
}

test('TC 001-07 — First start leaves the two earlier messages unread', async ({ scenario }) => {
  const mailbox = await scenario.mailbox();
  const earlier = await deliverInvoices(mailbox);
  const saved = await scenario.add(mailbox);
  await expectActiveWithoutRules(scenario, saved);
  await expectUnreadInbox(mailbox, earlier);
});

test('TC 002-01 — Stop disconnects the mailbox and keeps the connection', async ({ scenario }) => {
  const saved = await stopped(scenario);
  await scenario.expectCount(1);
  await scenario.expectNoRules(saved.name);
});

test('TC 002-02 — Delete the active connection and disconnect from its mailbox', async ({ scenario, page }) => {
  const saved = await scenario.connected();
  await scenario.delete(saved);
  await expectEmptyOverview(page);
  await expect.poll(() => saved.mailbox.sessions()).toBe(0);
});

test('TC 002-03 — Without rules, arriving mail stays unread in the inbox', async ({ scenario }) => {
  const saved = await scenario.connected();
  const id = await saved.mailbox.deliver({ subject: 'New unread message' });
  await expectActiveWithoutRules(scenario, saved);
  await expectUnreadInbox(saved.mailbox, [id]);
});

for (const variant of [
  { id: '002-04', kind: 'IMAP_NO_PUSH', online: true },
  { id: '002-05', kind: 'IMAP_PUSH', online: false },
] as const) {
  test(`TC ${variant.id} — Editing the connection to a ${variant.online ? 'non-notifying' : 'unreachable'} server leaves it inactive`, async ({ scenario }) => {
    const original = await scenario.connected();
    const replacement = await scenario.mailbox(variant.kind, { online: variant.online, serverAddress: secondAddress });
    const edited = await replaceEndpoint(scenario, original, replacement);
    await expect.poll(() => original.mailbox.sessions()).toBe(0);
    await expectFailed(scenario, edited, variant.online);
  });
}

test('TC 002-06 — An outage leaves the connection on and reconnecting', async ({ scenario }) => {
  const saved = await reconnecting(scenario);
  await scenario.expectCount(1);
  await scenario.expectNoRules(saved.name);
});

test('TC 002-07 — Testing draft credentials preserves the saved connection', async ({ scenario, page }) => {
  const original = await scenario.connected();
  const second = await scenario.mailbox('IMAP_PUSH', { serverAddress: secondAddress });
  await scenario.edit(original.name);
  await fillConnectionEditor(page, { displayName: original.name, ...second.settings, password: 'incorrect' });
  await expectTestResult(scenario, 'login');
  await expect.poll(() => second.failedLogins()).toBeGreaterThan(0);
  await connectionEditor(page).getByLabel('Password', { exact: true }).fill(second.settings.password);
  await expectTestResult(scenario, 'success');
  await expect.poll(() => second.successfulLogins()).toBeGreaterThan(0);
  expect(await original.mailbox.watchers()).toBeGreaterThan(0);
  await page.goBack();
  await scenario.edit(original.name);
  await expectStoredSettings(scenario, original);
  const before = await original.mailbox.successfulLogins();
  await expectTestResult(scenario, 'success');
  await expect.poll(() => original.mailbox.successfulLogins()).toBeGreaterThan(before);
  await page.goBack();
  await expectActiveWithoutRules(scenario, original);
});

async function twoActive(scenario: ConnectionScenario, folders: string[] = []) {
  const first = await scenario.connected({ folders });
  const other = await scenario.mailbox('IMAP_PUSH', { serverAddress: secondAddress, folders });
  const second = await scenario.add(other, 'IMAP_PUSH 2');
  await expectPair(scenario, first, second);
  return { first, second };
}

async function expectPair(scenario: ConnectionScenario, first: SavedConnection, second: SavedConnection, stopFirst = false) {
  await scenario.expectCount(2);
  await expectSeparateMailboxState(scenario, first, stopFirst ? 'Not connected' : 'Connected');
  await expectSeparateMailboxState(scenario, second, 'Connected');
  await scenario.expectNoRules(first.name);
  await scenario.expectNoRules(second.name);
}

test('TC 002-08 — Adding a second mailbox leaves both active', async ({ scenario }) => {
  await twoActive(scenario);
});

test('TC 003-01 — Start reconnects a manually stopped mailbox', async ({ scenario }) => {
  const saved = await stopped(scenario);
  await scenario.toggle(saved.name);
  await expectActiveWithoutRules(scenario, saved);
});

test('TC 003-02 — Arriving mail waits in the inbox during a manual stop', async ({ scenario }) => {
  const saved = await stopped(scenario);
  const ids = await deliverInvoices(saved.mailbox);
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await scenario.expectNoRules(saved.name);
  await expectUnreadInbox(saved.mailbox, ids);
});

for (const replacePassword of [false, true]) {
  test(`TC 003-03 — Changing a stopped mailbox's endpoint keeps it off, ${replacePassword ? 'replace' : 'keep'} stored password`, async ({ scenario, page }) => {
    const original = await stopped(scenario);
    const replacement = await scenario.mailbox('IMAP_PUSH', {
      serverAddress: secondAddress,
      password: replacePassword ? 'replacement-password' : original.mailbox.settings.password,
    });
    await scenario.edit(original.name);
    await expectStoredSettings(scenario, original);
    const password = replacePassword ? replacement.settings.password : '';
    await fillConnectionEditor(page, { displayName: original.name, ...replacement.settings, password });
    const edited = await scenario.save(replacement, original.name, true);
    await scenario.expectCount(1);
    await expectSeparateMailboxState(scenario, edited, 'Not connected');
    expect(await original.mailbox.sessions()).toBe(0);
    await scenario.expectNoRules(edited.name);
  });
}

test('TC 003-04 — A saved login can be tested while stopped', async ({ scenario, page }) => {
  const saved = await stopped(scenario);
  await scenario.edit(saved.name);
  await expectStoredSettings(scenario, saved);
  const before = await saved.mailbox.successfulLogins();
  await expectTestResult(scenario, 'success');
  await expect.poll(() => saved.mailbox.successfulLogins()).toBeGreaterThan(before);
  await page.goBack();
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await scenario.expectNoRules(saved.name);
});

for (const variant of [
  { state: '004', kind: 'IMAP_NO_PUSH', online: true },
  { state: '005', kind: 'IMAP_PUSH', online: false },
] as const) {
  test(`TC ${variant.state}-01 — Retrying the failed connection leaves it off`, async ({ scenario, page }) => {
    const saved = await failed(scenario, variant.kind, variant.online);
    const before = await saved.mailbox.attempts();
    await expect(page.getByTestId('manual-start-failed')).toHaveCount(0);
    await scenario.toggle(saved.name);
    await expectNotice(page, 'manual-start-failed');
    if (variant.online) await expect.poll(() => saved.mailbox.attempts()).toBeGreaterThan(before);
    await expectFailed(scenario, saved, variant.online);
  });

  test(`TC ${variant.state}-02 — Replacing the failed server automatically starts the new one`, async ({ scenario }) => {
    const saved = await failed(scenario, variant.kind, variant.online);
    const replacement = await scenario.mailbox('IMAP_PUSH', { serverAddress: secondAddress });
    const edited = await replaceEndpoint(scenario, saved, replacement);
    await expectActiveWithoutRules(scenario, edited);
  });

  test(`TC ${variant.state}-03 — Delete the failed connection`, async ({ scenario, page }) => {
    const saved = await failed(scenario, variant.kind, variant.online);
    await scenario.delete(saved);
    await expectEmptyOverview(page);
  });
}

// An offline fixture sees no attempts. Observe its counter for a bounded sample *after* restoring it.
async function restoreWhileStopped(scenario: ConnectionScenario, saved: SavedConnection) {
  const attempts = await saved.mailbox.attempts();
  await saved.mailbox.setOnline(true);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await new Promise(resolve => setTimeout(resolve, 1000));
  expect(await saved.mailbox.attempts()).toBe(attempts);
}

test('TC 005-04 — A failed connection waits for manual Start when its server returns', async ({ scenario }) => {
  const saved = await failed(scenario, 'IMAP_PUSH', false);
  await restoreWhileStopped(scenario, saved);
  await scenario.toggle(saved.name);
  await expectActiveWithoutRules(scenario, saved);
});

test('TC 006-01 — Active connection reconnects when its server returns', async ({ scenario }) => {
  // Allow time for both the overview and inbox watcher to recover during a diagnostic run.
  const recoveryTimeout = 120_000;
  test.setTimeout(test.info().timeout + recoveryTimeout);
  const saved = await reconnecting(scenario);
  await saved.mailbox.setOnline(true);
  await expect(async () => {
    await scenario.expectState(saved, 'Connected');
    expect(await saved.mailbox.watchers(), 'AIMAP is watching the restored inbox').toBeGreaterThan(0);
  }).toPass({ timeout: recoveryTimeout });
  await scenario.expectCount(1);
  await scenario.expectNoRules(saved.name);
});

test('TC 006-02 — A manual Stop during an outage prevents reconnection', async ({ scenario }) => {
  const saved = await reconnecting(scenario);
  await scenario.toggle(saved.name);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await restoreWhileStopped(scenario, saved);
  await scenario.expectCount(1);
  await scenario.expectNoRules(saved.name);
});

test('TC 006-03 — Arrivals during an outage stay unread in the inbox', async ({ scenario }) => {
  const saved = await reconnecting(scenario);
  const ids = await deliverInvoices(saved.mailbox);
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Reconnecting');
  await scenario.expectNoRules(saved.name);
  await expectUnreadInbox(saved.mailbox, ids);
});

test('TC 007-01 — After the server returns, both test and retry report missing notifications', async ({ scenario, page }) => {
  const saved = await failed(scenario, 'IMAP_NO_PUSH', false);
  await restoreWhileStopped(scenario, saved);
  await scenario.edit(saved.name);
  await expectTestResult(scenario, 'no push');
  await page.goBack();
  const attempts = await saved.mailbox.attempts();
  await scenario.toggle(saved.name);
  await expect.poll(() => saved.mailbox.attempts()).toBeGreaterThan(attempts);
  await expectFailed(scenario, saved, true);
});

test('TC 008-01 — New and earlier messages stay unread without rules', async ({ scenario }) => {
  const mailbox = await scenario.mailbox();
  const earlier = await deliverInvoices(mailbox);
  const saved = await scenario.add(mailbox);
  await expectActiveWithoutRules(scenario, saved);
  await expectUnreadInbox(mailbox, earlier);
  const next = await mailbox.deliver({ subject: 'New message' });
  await expectActiveWithoutRules(scenario, saved);
  await expectUnreadInbox(mailbox, [...earlier, next]);
});

for (const afterStop of [true, false]) {
  const id = afterStop ? '009-01' : '010-01';
  test(`TC ${id} — Waiting messages stay unread on ${afterStop ? 'manual restart' : 'automatic reconnection'}`, async ({ scenario }) => {
    const saved = afterStop ? await stopped(scenario) : await reconnecting(scenario);
    const waiting = await deliverInvoices(saved.mailbox);
    await expectUnreadInbox(saved.mailbox, waiting);
    if (afterStop) await scenario.toggle(saved.name);
    else await saved.mailbox.setOnline(true);
    await expectActiveWithoutRules(scenario, saved);
    await expectUnreadInbox(saved.mailbox, waiting);
  });
}

test('TC 011-01 — Stopping one connection leaves the other active', async ({ scenario }) => {
  const { first, second } = await twoActive(scenario);
  await scenario.toggle(first.name);
  await expectPair(scenario, first, second, true);
});

test('TC 011-02 — Canceling deletion keeps both mailboxes connected', async ({ scenario }) => {
  const { first, second } = await twoActive(scenario);
  await scenario.delete(first, false);
  await expectPair(scenario, first, second);
});

test('TC 011-03 — Deleting one connection preserves both mailboxes', async ({ scenario }) => {
  const { first, second } = await twoActive(scenario, ['Archive']);
  const messages = await Promise.all([first, second].map(async ({ mailbox }) => ({
    mailbox,
    unread: await mailbox.deliver({ subject: 'Unread message' }),
    read: await mailbox.deliver({ subject: 'Archived message', folder: 'Archive', read: true }),
  })));
  await scenario.delete(first);
  await expect.poll(() => first.mailbox.sessions()).toBe(0);
  await expectActiveWithoutRules(scenario, second);
  for (const { mailbox, unread, read } of messages) {
    await expectUnreadInbox(mailbox, [unread]);
    expect(await mailbox.inspect(read)).toMatchObject({ folder: 'Archive', read: true });
  }
});

test('TC 012-01 — Restarting one mailbox leaves the other active', async ({ scenario }) => {
  const { first, second } = await twoActive(scenario);
  await scenario.toggle(first.name);
  await expectPair(scenario, first, second, true);
  await scenario.toggle(first.name);
  await expectPair(scenario, first, second);
});
