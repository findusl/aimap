import { expect } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { chainCase } from '../chain/cases';
import { expectEmptyHistory, openActionHistory } from '../support/action-history';
import { prepareMail } from '../support/ai';
import type { ImapMailbox } from '../fixtures/imap/mailbox';
import {
  connectionEditor, expectEmptyOverview, fillConnectionEditor,
} from '../support/connection-editor';
import {
  alternateAddress, expectNotice, reconnectionTimeout, type ConnectionScenario, type ConnectionStatus, type SavedConnection,
} from '../support/connections';
import { receipts } from '../support/rules';
import { expectMessage } from '../support/sorting';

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
async function expectSeparateMailboxState(
  scenario: ConnectionScenario, saved: SavedConnection, status: ConnectionStatus, timeout?: number,
) {
  await scenario.expectState(saved, status, timeout);
  if (status === 'Connected') await expect.poll(() => saved.mailbox.watchers()).toBeGreaterThan(0);
  else await expect.poll(() => saved.mailbox.sessions()).toBe(0);
}

async function expectFailed(scenario: ConnectionScenario, saved: SavedConnection, noPush: boolean) {
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await expectNotice(scenario.row(saved.name), noPush ? 'start-no-notifications' : 'start-unreachable');
}

async function expectActiveWithoutRules(scenario: ConnectionScenario, saved: SavedConnection, timeout?: number) {
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Connected', timeout);
  await scenario.expectNoRules(saved.name);
}

async function fillReplacement(scenario: ConnectionScenario, saved: SavedConnection, mailbox: ImapMailbox) {
  await scenario.edit(saved.name);
  await fillConnectionEditor(scenario.page, { displayName: saved.name, ...mailbox.settings });
}

function deliverInvoices(mailbox: ImapMailbox) {
  return mailbox.deliverBatch([prepareMail(mailbox, 'invoice 1'), prepareMail(mailbox, 'invoice 2')])
    .then(([first, second]) => [first, second] as [string, string]);
}

async function expectUnreadInbox(mailbox: ImapMailbox, ids: readonly string[]) {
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
  { id: '001-01', kind: 'IMAP_PUSH', online: true, name: 'Personal mail', outcome: 'success', destination: '002' },
  { id: '001-02', kind: 'IMAP_NO_PUSH', online: true, name: 'IMAP_NO_PUSH', outcome: 'no push', destination: '004' },
  { id: '001-03', kind: 'IMAP_PUSH', online: false, name: 'IMAP_PUSH', outcome: 'offline', destination: '005' },
  { id: '001-06', kind: 'IMAP_NO_PUSH', online: false, name: 'IMAP_NO_PUSH', outcome: 'offline', destination: '007' },
] as const) {
  for (const runTest of [false, true]) {
    chainCase(variant.id, variant.destination, { variant: runTest ? 'with Test connection' : 'without Test connection' }, async ({ scenario, step, skip }) => {
      step(1);
      const mailbox = await scenario.mailbox(variant.kind, { online: variant.online });
      await scenario.draft(mailbox, variant.name);
      if (runTest) {
        step(2);
        await expectTestResult(scenario, variant.outcome);
      } else skip(2);
      step(3);
      const saved = await scenario.save(mailbox, variant.name);
      if (variant.outcome === 'success') {
        await scenario.expectCount(1);
        await scenario.expectState(saved, 'Connected');
        step(4);
        await expectActiveWithoutRules(scenario, saved);
      } else await expectFailed(scenario, saved, variant.outcome === 'no push');
    });
  }
}

for (const runTest of [false, true]) {
  chainCase('001-04', '001', { variant: runTest ? 'with Test connection' : 'without Test connection' }, async ({ scenario, page, step, skip }) => {
    step(1);
    const mailbox = await scenario.mailbox('IMAP_PUSH', {
      bindHost: process.env.AIMAP_IMAP_IPV6_BIND_HOST ?? '::1',
      serverAddress: process.env.AIMAP_IMAP_IPV6_HOST ?? '::1',
    });
    await scenario.draft(mailbox, 'IMAP_PUSH');
    if (runTest) {
      step(2);
      await expectTestResult(scenario, 'success');
    } else skip(2);
    step(3);
    await page.goBack();
    await expectEmptyOverview(page);
    step(4);
    await page.reload();
    await expectEmptyOverview(page);
  });
}

chainCase('001-15', '001', {}, async ({ scenario, page, step }) => {
  const rejecting = await scenario.mailbox('IMAP_PUSH', { refuseIdle: true });
  const name = 'IMAP_PUSH';
  step(1);
  await scenario.draft(rejecting, name);
  const editor = connectionEditor(page);
  await editor.getByRole('button', { name: 'Test connection', exact: true }).click();
  await expect.poll(() => rejecting.connections()).toEqual([{
    authenticated: true, watchingInbox: false, disconnected: true,
    events: [{ kind: 'login', tls: false, succeeded: true }, { kind: 'idleRefused' }],
  }]);
  await expect(editor.getByRole('status')).toHaveText(notificationError);

  step(2);
  const accepting = await scenario.mailbox();
  await fillConnectionEditor(page, { displayName: name, ...accepting.settings });
  await expectTestResult(scenario, 'success');
  await page.goBack();
  await expectEmptyOverview(page);
});

chainCase('001-07', '008', { produces: { initialUnreadPair: true } }, async ({ chain, scenario, step }) => {
  const mailbox = await scenario.mailbox();
  const earlier = await deliverInvoices(mailbox);
  step(1);
  const saved = await scenario.add(mailbox);
  await expectActiveWithoutRules(scenario, saved);
  step(2);
  await expectUnreadInbox(mailbox, earlier);
  chain.mail.earlier = earlier;
});

chainCase('002-01', '003', {}, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  step(1);
  await scenario.toggle(saved.name);
  await scenario.expectState(saved, 'Not connected');
  step(2);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await scenario.expectCount(1);
  await scenario.expectNoRules(saved.name);
});

chainCase('002-02', '001', {}, async ({ chain, scenario, page, step }) => {
  const saved = chain.first;
  step(1);
  await scenario.delete(saved, true, () => step(2));
  await expectEmptyOverview(page);
  step(3);
  await expect.poll(() => saved.mailbox.sessions()).toBe(0);
});

chainCase('002-03', '002', {}, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  step(1);
  const id = await saved.mailbox.deliver({ subject: 'New unread message' });
  step(2);
  await expectActiveWithoutRules(scenario, saved);
  step(3);
  await expectUnreadInbox(saved.mailbox, [id]);
});

for (const variant of [
  { id: '002-04', kind: 'IMAP_NO_PUSH', online: true, destination: '004' },
  { id: '002-05', kind: 'IMAP_PUSH', online: false, destination: '005' },
] as const) {
  chainCase(variant.id, variant.destination, { produces: { tls: null } }, async ({ chain, scenario, step }) => {
    const original = chain.first;
    step(1);
    const replacement = await scenario.mailbox(variant.kind, { online: variant.online, serverAddress: alternateAddress(original) });
    await fillReplacement(scenario, original, replacement);
    step(2);
    const edited = await scenario.save(replacement, original.name, true);
    await expect.poll(() => original.mailbox.sessions()).toBe(0);
    await expectFailed(scenario, edited, variant.online);
  });
}

chainCase('002-06', '006', {}, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  step(1);
  await expect.poll(() => saved.mailbox.watchers()).toBeGreaterThan(0);
  await saved.mailbox.setOnline(false);
  step(2);
  await expectSeparateMailboxState(scenario, saved, 'Reconnecting');
  await scenario.expectCount(1);
  await scenario.expectNoRules(saved.name);
});

chainCase('002-07', '002', {}, async ({ chain, scenario, page, step }) => {
  const original = chain.first;
  step(1);
  const second = await scenario.mailbox('IMAP_PUSH', { serverAddress: alternateAddress(original) });
  await scenario.edit(original.name);
  await fillConnectionEditor(page, { displayName: original.name, ...second.settings, password: 'incorrect' });
  await expectTestResult(scenario, 'login');
  await expect.poll(() => second.failedLogins()).toBeGreaterThan(0);
  step(2);
  await connectionEditor(page).getByLabel('Password', { exact: true }).fill(second.settings.password);
  await expectTestResult(scenario, 'success');
  await expect.poll(() => second.successfulLogins()).toBeGreaterThan(0);
  expect(await original.mailbox.watchers()).toBeGreaterThan(0);
  step(3);
  await page.goBack();
  await scenario.edit(original.name);
  await expectStoredSettings(scenario, original);
  const before = await original.mailbox.successfulLogins();
  await expectTestResult(scenario, 'success');
  await expect.poll(() => original.mailbox.successfulLogins()).toBeGreaterThan(before);
  await page.goBack();
  await expectActiveWithoutRules(scenario, original);
});

async function expectPair(scenario: ConnectionScenario, first: SavedConnection, second: SavedConnection, stopFirst = false) {
  await scenario.expectCount(2);
  await expectSeparateMailboxState(scenario, first, stopFirst ? 'Not connected' : 'Connected');
  await expectSeparateMailboxState(scenario, second, 'Connected');
  await scenario.expectNoRules(first.name);
  await scenario.expectNoRules(second.name);
}

chainCase('002-08', '011', {}, async ({ chain, scenario, step }) => {
  const first = chain.first;
  step(1);
  const other = await scenario.mailbox('IMAP_PUSH', { serverAddress: alternateAddress(first), folders: ['Work/OnlyHere'] });
  const second = await scenario.add(other, 'IMAP_PUSH 2');
  step(2);
  await expectPair(scenario, first, second);
});

for (const passwordEdit of ['none', 'keep stored password', 'replace stored password'] as const) {
  chainCase('003-01', '002', {
    variant: passwordEdit === 'none' ? 'original endpoint' : `after edit / ${passwordEdit}`,
    requires: { passwordEdit },
  }, async ({ chain, scenario, step }) => {
    const saved = chain.first;
    step(1);
    await scenario.toggle(saved.name);
    step(2);
    await expectActiveWithoutRules(scenario, saved);
    if (passwordEdit !== 'none') {
      expect(chain.previousMailbox, 'An edited endpoint carries the original mailbox').toBeDefined();
      await expect.poll(() => chain.previousMailbox!.sessions()).toBe(0);
    }
  });
}

chainCase('003-02', '009', {}, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  step(1);
  const ids = await deliverInvoices(saved.mailbox);
  step(2);
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await scenario.expectNoRules(saved.name);
  await expectUnreadInbox(saved.mailbox, ids);
  chain.mail.earlier = ids;
});

for (const passwordEdit of ['keep stored password', 'replace stored password'] as const) {
  chainCase('003-03', '003', { variant: passwordEdit, produces: { passwordEdit, tls: null } }, async ({ chain, scenario, page, step }) => {
    const original = chain.first;
    step(1);
    await scenario.edit(original.name);
    await expectStoredSettings(scenario, original);
    step(2);
    const replacePassword = passwordEdit === 'replace stored password';
    const replacement = await scenario.mailbox('IMAP_PUSH', {
      serverAddress: alternateAddress(original),
      password: replacePassword ? undefined : original.mailbox.settings.password,
    });
    const password = replacePassword ? replacement.settings.password : '';
    await fillConnectionEditor(page, { displayName: original.name, ...replacement.settings, password });
    const edited = await scenario.save(replacement, original.name, true);
    step(3);
    await scenario.expectCount(1);
    await expectSeparateMailboxState(scenario, edited, 'Not connected');
    expect(await original.mailbox.sessions()).toBe(0);
    await scenario.expectNoRules(edited.name);
    chain.previousMailbox = original.mailbox;
  });
}

chainCase('003-04', '003', {}, async ({ chain, scenario, page, step }) => {
  const saved = chain.first;
  step(1);
  await scenario.edit(saved.name);
  await expectStoredSettings(scenario, saved);
  step(2);
  const before = await saved.mailbox.successfulLogins();
  await expectTestResult(scenario, 'success');
  await expect.poll(() => saved.mailbox.successfulLogins()).toBeGreaterThan(before);
  step(3);
  await page.goBack();
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await scenario.expectNoRules(saved.name);
});

for (const { state, online } of [{ state: '004', online: true }, { state: '005', online: false }] as const) {
  chainCase(`${state}-01`, state, {}, async ({ chain, scenario, page, step }) => {
    const saved = chain.first;
    step(1);
    const before = await saved.mailbox.attempts();
    await expect(page.getByTestId('manual-start-failed')).toHaveCount(0);
    await scenario.toggle(saved.name);
    step(2);
    await expectNotice(page, 'manual-start-failed');
    if (online) await expect.poll(() => saved.mailbox.attempts()).toBeGreaterThan(before);
    await expectFailed(scenario, saved, online);
  });

  chainCase(`${state}-02`, '002', { produces: { tls: null } }, async ({ chain, scenario, step }) => {
    const saved = chain.first;
    step(1);
    const replacement = await scenario.mailbox('IMAP_PUSH', { serverAddress: alternateAddress(saved) });
    await fillReplacement(scenario, saved, replacement);
    step(2);
    const edited = await scenario.save(replacement, saved.name, true);
    await expectActiveWithoutRules(scenario, edited);
  });

  chainCase(`${state}-03`, '001', {}, async ({ chain, scenario, page, step }) => {
    step(1);
    await scenario.delete(chain.first, true, () => step(2));
    await expectEmptyOverview(page);
  });
}

// Inspect the counter only after the endpoint has been reachable for the whole sample.
async function restoreWhileStopped(scenario: ConnectionScenario, saved: SavedConnection) {
  const attempts = await saved.mailbox.attempts();
  await saved.mailbox.setOnline(true);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await new Promise(resolve => setTimeout(resolve, 1000));
  expect(await saved.mailbox.attempts()).toBe(attempts);
}

chainCase('005-04', '002', {}, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  step(1);
  await restoreWhileStopped(scenario, saved);
  step(2);
  await scenario.toggle(saved.name);
  await expectActiveWithoutRules(scenario, saved);
});

chainCase('006-01', '002', { timeout: 150_000 }, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  step(1);
  await expectSeparateMailboxState(scenario, saved, 'Reconnecting');
  const connections = (await saved.mailbox.connections()).length;
  await saved.mailbox.setOnline(true);
  step(2);
  await expect(async () => {
    await scenario.expectState(saved, 'Connected');
    const newConnections = (await saved.mailbox.connections()).slice(connections);
    expect(newConnections).toContainEqual(expect.objectContaining({ watchingInbox: true }));
  }).toPass({ timeout: reconnectionTimeout });
  await scenario.expectCount(1);
  await scenario.expectNoRules(saved.name);
});

const automaticRetryLimitMs = 60_000;
const retryObservationAllowanceMs = 15_000;

chainCase('006-02', '003', { timeout: automaticRetryLimitMs + retryObservationAllowanceMs }, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  const { mailbox } = saved;
  step(1);
  await expectSeparateMailboxState(scenario, saved, 'Reconnecting');
  const time = chain.time;
  // A managed clock can synchronize with a retry between the UI status update and Stop.
  await time?.waitForRetry();
  await scenario.toggle(saved.name);
  await scenario.expectState(saved, 'Not connected');

  step(2);
  const attempts = await mailbox.attempts();
  await mailbox.setOnline(true);
  if (time) await time.advanceRetries(automaticRetryLimitMs);
  else await delay(automaticRetryLimitMs);
  expect(await mailbox.attempts()).toBe(attempts);
  await expectSeparateMailboxState(scenario, saved, 'Not connected');
  await scenario.expectCount(1);
  await scenario.expectNoRules(saved.name);
});

chainCase('006-03', '010', {}, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  step(1);
  const ids = await deliverInvoices(saved.mailbox);
  step(2);
  await scenario.expectCount(1);
  await expectSeparateMailboxState(scenario, saved, 'Reconnecting');
  await scenario.expectNoRules(saved.name);
  await expectUnreadInbox(saved.mailbox, ids);
  chain.mail.earlier = ids;
});

chainCase('006-04', '002', {
  timeout: 3 * automaticRetryLimitMs + 3 * retryObservationAllowanceMs,
}, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  step(1);
  const refusing = await scenario.mailbox('IMAP_PUSH', {
    ...saved.mailbox.settings, serverAddress: saved.serverAddress, refuseGreeting: true,
  });
  await expect.poll(async () => (await refusing.connections()).filter(connection =>
    connection.disconnected && connection.events.some(event => event.kind === 'greetingRefused'),
  ).length, { timeout: 2 * automaticRetryLimitMs + retryObservationAllowanceMs }).toBeGreaterThanOrEqual(2);

  step(2);
  await scenario.overview();
  await scenario.expectState(saved, 'Reconnecting');

  step(3);
  await refusing.setOnline(false);
  await saved.mailbox.setOnline(true);
  await expectActiveWithoutRules(scenario, saved, automaticRetryLimitMs + retryObservationAllowanceMs);
});

chainCase('007-01', '004', {}, async ({ chain, scenario, page, step }) => {
  const saved = chain.first;
  step(1);
  await restoreWhileStopped(scenario, saved);
  step(2);
  await scenario.edit(saved.name);
  await expectTestResult(scenario, 'no push');
  step(3);
  await page.goBack();
  const attempts = await saved.mailbox.attempts();
  await scenario.toggle(saved.name);
  await expect.poll(() => saved.mailbox.attempts()).toBeGreaterThan(attempts);
  await expectFailed(scenario, saved, true);
});

chainCase('008-01', '008', {}, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  const earlier = chain.getMail('earlier');
  step(1);
  const next = await saved.mailbox.deliver({ subject: 'New message' });
  step(2);
  await expectActiveWithoutRules(scenario, saved);
  await expectUnreadInbox(saved.mailbox, [...earlier, next]);
});

chainCase('008-05', '002', { requires: { initialUnreadPair: true } }, async ({ chain, scenario, step }) => {
  const saved = chain.first;
  const { mailbox, name } = saved;
  const [changed, unchanged] = chain.getMail('earlier');
  step(1);
  await expectEmptyHistory(await openActionHistory(scenario, name));
  step(2);
  await mailbox.setRead(changed, true);
  await mailbox.move(changed, receipts);
  await expectMessage(mailbox, changed, receipts, true);
  await expectMessage(mailbox, unchanged, 'INBOX', false);
  step(3);
  await expectEmptyHistory(await openActionHistory(scenario, name));
  await scenario.overview();
  await expectActiveWithoutRules(scenario, saved);
});

for (const afterStop of [true, false]) {
  chainCase(afterStop ? '009-01' : '010-01', '008', { timeout: afterStop ? undefined : 150_000 }, async ({ chain, scenario, step }) => {
    const saved = chain.first;
    const waiting = chain.getMail('earlier');
    step(1);
    if (afterStop) await scenario.toggle(saved.name);
    else await saved.mailbox.setOnline(true);
    await expectActiveWithoutRules(scenario, saved, afterStop ? undefined : reconnectionTimeout);
    step(2);
    await expectUnreadInbox(saved.mailbox, waiting);
  });
}

chainCase('011-01', '012', {}, async ({ chain, scenario, step }) => {
  const { first, second } = chain;
  step(1);
  await scenario.toggle(first.name);
  await expect.poll(() => first.mailbox.sessions()).toBe(0);
  step(2);
  await expectPair(scenario, first, second, true);
});

chainCase('011-02', '011', {}, async ({ chain, scenario, step }) => {
  const { first, second } = chain;
  step(1);
  await scenario.delete(first, false, () => step(2));
  await expectPair(scenario, first, second);
});

chainCase('011-03', '002', {}, async ({ chain, scenario, step }) => {
  const { first, second } = chain;
  const messages = [];
  for (const { mailbox } of [first, second]) {
    const [unread, read] = await mailbox.deliverBatch([
      { subject: 'Unread message' }, { subject: 'Archived message', folder: 'Archive', read: true },
    ]);
    await expectUnreadInbox(mailbox, [unread]);
    expect(await mailbox.inspect(read)).toMatchObject({ folder: 'Archive', read: true });
    messages.push({ mailbox, unread, read });
  }
  step(1);
  await scenario.delete(second);
  step(2);
  await expect.poll(() => second.mailbox.sessions()).toBe(0);
  for (const { mailbox, unread, read } of messages) {
    await expectUnreadInbox(mailbox, [unread]);
    expect(await mailbox.inspect(read)).toMatchObject({ folder: 'Archive', read: true });
  }
  step(3);
  await expectActiveWithoutRules(scenario, first);
});

chainCase('012-01', '011', {}, async ({ chain, scenario, step }) => {
  const { first, second } = chain;
  step(1);
  await scenario.toggle(first.name);
  await expectSeparateMailboxState(scenario, first, 'Connected');
  await expectSeparateMailboxState(scenario, second, 'Connected');
  step(2);
  await expectPair(scenario, first, second);
});
