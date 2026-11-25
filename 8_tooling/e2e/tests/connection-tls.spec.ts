import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { createUntrustedImapCertificate } from '../fixtures/imap/certificates';
import { imapFixtureHost, type ConnectionEvent } from '../fixtures/imap/mailbox';
import { connectionEditor, expectEmptyOverview } from '../support/connection-editor';
import { expectNotice, test } from '../support/connections';

for (const security of ['Implicit TLS', 'STARTTLS'] as const) {
  const upgrade: ConnectionEvent[] = security === 'STARTTLS' ? [{ kind: 'startTls' }] : [];
  const displayName = 'IMAP_PUSH';

  test(`TC 001-11 — Test and save a connection using ${security}`, async ({ scenario, page }) => {
    const mailbox = await scenario.mailbox('IMAP_PUSH', { security });
    const tlsLogin: ConnectionEvent[] = [
      ...upgrade,
      { kind: 'tlsEstablished' },
      { kind: 'login', tls: true, succeeded: true },
    ];

    await scenario.draft(mailbox, displayName);
    const editor = connectionEditor(page);
    await editor.getByRole('button', { name: 'Test connection', exact: true }).click();
    await expectNotice(editor, 'connection-test-success');
    const testedConnections = await mailbox.connections();
    expect(testedConnections).toContainEqual(expect.objectContaining({ authenticated: true, events: tlsLogin }));

    const saved = await scenario.save(mailbox, displayName);
    await scenario.expectCount(1);
    await scenario.expectState(saved, 'Connected');
    await expect.poll(async () => (await mailbox.connections()).slice(testedConnections.length)).toContainEqual(
      expect.objectContaining({ authenticated: true, watchingInbox: true, events: tlsLogin }),
    );
    const events = (await mailbox.connections()).flatMap(connection => connection.events);
    expect(events).not.toContainEqual({ kind: 'tlsFailed' });
    expect(events).not.toContainEqual(expect.objectContaining({ kind: 'login', tls: false }));
    await scenario.expectNoRules(displayName);
  });

  test(`TC 001-12 — Reject an untrusted certificate using ${security}`, async ({ scenario, page }) => {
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

      await expect.poll(async () => {
        const connections = await mailbox.connections();
        return connections.length > 0 && connections.every(connection => connection.disconnected);
      }).toBe(true);
      for (const connection of await mailbox.connections()) {
        expect(connection.authenticated).toBe(false);
        expect(connection.events).toEqual([...upgrade, { kind: 'tlsFailed' }]);
      }

      await page.goBack();
      await expectEmptyOverview(page);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });
}
