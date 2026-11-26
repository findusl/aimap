import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { createUntrustedImapCertificate } from '../fixtures/imap/certificates';
import { imapFixtureHost, type ConnectionEvent } from '../fixtures/imap/mailbox';
import { connectionEditor, expectEmptyOverview } from '../support/connection-editor';

const displayName = 'IMAP_PUSH';

for (const [variant, security, saslPlainOnly] of [
  ['Implicit TLS', 'Implicit TLS', false],
  ['STARTTLS', 'STARTTLS', false],
  ['STARTTLS / SASL PLAIN only', 'STARTTLS', true],
] as const) {
  const upgrade: ConnectionEvent[] = security === 'STARTTLS' ? [{ kind: 'startTls' }] : [];

  chainCase('001-11', '002', { variant, produces: { tls: true } }, async ({ scenario, page, step }) => {
    step(1);
    const mailbox = await scenario.mailbox('IMAP_PUSH', { security, ...(saslPlainOnly && { saslPlainOnly }) });
    const tlsLogin: ConnectionEvent[] = [
      ...upgrade,
      { kind: 'tlsEstablished' },
      { kind: 'login', tls: true, succeeded: true },
    ];

    await scenario.draft(mailbox, displayName);
    const editor = connectionEditor(page);
    await editor.getByRole('button', { name: 'Test connection', exact: true }).click();
    const status = editor.getByRole('status');
    await expect(status).toHaveAttribute('data-testid', 'connection-test-success');
    await expect(status).toBeVisible();
    await expect(status).toHaveText(/\S/);
    const testedConnections = await mailbox.connections();
    expect(testedConnections).toContainEqual(expect.objectContaining({ authenticated: true, events: tlsLogin }));

    step(2);
    const saved = await scenario.save(mailbox, displayName);
    await scenario.expectCount(1);
    await scenario.expectState(saved, 'Connected');
    await expect.poll(async () => (await mailbox.connections()).slice(testedConnections.length)).toContainEqual(
      expect.objectContaining({ authenticated: true, watchingInbox: true, events: tlsLogin }),
    );
    const events = (await mailbox.connections()).flatMap(connection => connection.events);
    expect(events).not.toContainEqual({ kind: 'tlsFailed' });
    expect(events).not.toContainEqual(expect.objectContaining({ kind: 'login', tls: false }));
    step(3);
    await scenario.expectNoRules(displayName);
  });
}

for (const security of ['Implicit TLS', 'STARTTLS'] as const) {
  const upgrade: ConnectionEvent[] = security === 'STARTTLS' ? [{ kind: 'startTls' }] : [];
  chainCase('001-12', '001', { variant: security }, async ({ scenario, page, step }) => {
    step(1);
    const directory = mkdtempSync(join(tmpdir(), 'aimap-e2e-untrusted-imap-'));
    try {
      const tlsCertificate = createUntrustedImapCertificate(directory, imapFixtureHost());
      const mailbox = await scenario.mailbox('IMAP_PUSH', { security, tlsCertificate });
      await scenario.draft(mailbox, displayName);
      const editor = connectionEditor(page);
      await editor.getByRole('button', { name: 'Test connection', exact: true }).click();
      const status = editor.getByRole('status');
      await expect(status).toBeVisible();
      await expect(status).toHaveText(/could not establish a trusted TLS connection/i);

      step(2);
      await expect.poll(async () => {
        const connections = await mailbox.connections();
        return connections.length > 0 && connections.every(connection => connection.disconnected);
      }).toBe(true);
      for (const connection of await mailbox.connections()) {
        expect(connection.authenticated).toBe(false);
        expect(connection.events).toEqual([...upgrade, { kind: 'tlsFailed' }]);
      }

      step(3);
      await page.goBack();
      await expectEmptyOverview(page);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });
}

chainCase('001-13', '001', {}, async ({ scenario, page, step }) => {
  const mailbox = await scenario.mailbox('IMAP_PUSH', { security: 'STARTTLS', refuseGreeting: true });

  step(1);
  await scenario.draft(mailbox, 'IMAP_PUSH');
  const editor = connectionEditor(page);
  await editor.getByRole('button', { name: 'Test connection', exact: true }).click();
  await expect(editor.getByRole('status')).toHaveText(/connection.*(?:interrupted|closed|ended)|server.*(?:closed|ended).*connection/i);

  step(2);
  await expect.poll(async () => {
    const connections = await mailbox.connections();
    return connections.length > 0 && connections.every(connection => connection.disconnected);
  }).toBe(true);
  for (const connection of await mailbox.connections()) {
    expect(connection.authenticated).toBe(false);
    expect(connection.events).toEqual([{ kind: 'greetingRefused' }]);
  }
  await page.goBack();
  await expectEmptyOverview(page);
});
