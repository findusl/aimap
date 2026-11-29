import { expect, type Locator, type Page } from '@playwright/test';
import { imapFixtureHost, ImapMailbox, type ImapKind, type MailboxOptions } from '../fixtures/imap/mailbox';
import {
  connectionEditor, connectionList, connectionsOverview, expectEmptyOverview, fillConnectionEditor, openConnectionEditor,
} from './connection-editor';
import { visibleValue } from './visible-value';

export type SavedConnection = { name: string; mailbox: ImapMailbox; serverAddress: string };
export type ConnectionStatus = 'Connected' | 'Not connected' | 'Reconnecting';
type FixtureEndpoint = { serverAddress: string; port: string; username: string };
type OwnedConnection = { saved: SavedConnection; endpoints: FixtureEndpoint[]; rulesHref?: string };
export const reconnectionTimeout = 120_000;
const secondAddress = process.env.AIMAP_IMAP_SECOND_HOST || 'localhost';

export function alternateAddress(saved: SavedConnection) {
  const address = saved.serverAddress === secondAddress ? imapFixtureHost() : secondAddress;
  expect(address, 'The two fixture addresses must be distinct').not.toBe(saved.serverAddress);
  return address;
}

export async function expectNotice(container: Page | Locator, id: string) {
  const notice = container.getByTestId(id);
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(/\S/, { useInnerText: true });
}

export async function expectEmptyRules(region: Locator) {
  await expectNotice(region, 'no-saved-rules');
  await expect(region.getByRole('listitem')).toHaveCount(0);
}

export class ConnectionScenario {
  private readonly mailboxes: Promise<ImapMailbox>[] = [];
  private disposing = false;
  private owned = new Map<string, OwnedConnection>();

  constructor(readonly page: Page, private readonly createMailbox = ImapMailbox.create) {}

  savedConnections() {
    return [...this.owned.values()].map(({ saved }) => saved);
  }

  async overview() {
    await this.page.goto('');
    await expect(connectionsOverview(this.page)).toBeVisible();
  }

  async mailbox(kind: ImapKind = 'IMAP_PUSH', options: MailboxOptions = {}) {
    if (this.disposing) throw new Error('The connection scenario is closing');
    const mailbox = this.createMailbox(kind, options);
    this.mailboxes.push(mailbox);
    return mailbox;
  }

  row(name: string) {
    return connectionList(this.page).getByRole('listitem').filter({
      has: visibleValue(this.page, 'connection-name', name),
    });
  }

  async draft(mailbox: ImapMailbox, name: string, serverAddress = mailbox.settings.serverAddress) {
    await openConnectionEditor(this.page);
    await fillConnectionEditor(this.page, { displayName: name, ...mailbox.settings, serverAddress });
    await expect(connectionEditor(this.page).getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  }

  // Register ownership before Save so a partially completed save can also be cleaned up.
  async save(mailbox: ImapMailbox, name: string, edit = false, serverAddress = mailbox.settings.serverAddress, previousName = name) {
    if (this.disposing) throw new Error('The connection scenario is closing');
    const previous = this.owned.get(previousName);
    const endpoints = previous?.endpoints ?? [];
    const saved: SavedConnection = { name, mailbox, serverAddress };
    endpoints.push({ serverAddress, port: String(mailbox.settings.port), username: mailbox.settings.username });
    const tracked = { saved, endpoints, rulesHref: previous?.rulesHref };
    this.owned.set(name, tracked);
    const overview = connectionsOverview(this.page);
    const outcome = edit ? 'connection-updated' : 'connection-added';
    await expect(overview.getByTestId(outcome)).toBeHidden();
    await connectionEditor(this.page).getByRole('button', { name: 'Save', exact: true }).click();
    await expectNotice(overview, outcome);
    await expect(visibleValue(this.row(name), 'connection-address', serverAddress)).toBeVisible();
    tracked.rulesHref = await this.row(name).getByRole('link', { name: 'Filtering rules', exact: true })
      .getAttribute('href') ?? undefined;
    if (previousName !== name) this.owned.delete(previousName);
    return saved;
  }

  async add(mailbox: ImapMailbox, name = 'IMAP_PUSH', serverAddress = mailbox.settings.serverAddress) {
    await this.draft(mailbox, name, serverAddress);
    return this.save(mailbox, name, false, serverAddress);
  }

  async expectCount(count: number) {
    await expect(connectionsOverview(this.page)).toBeVisible();
    if (count === 0) {
      await expectEmptyOverview(this.page);
    } else {
      const list = connectionList(this.page);
      await expect(list).toBeVisible();
      await expect(list.getByRole('listitem')).toHaveCount(count);
    }
  }

  async expectState({ name, serverAddress }: SavedConnection, status: ConnectionStatus, timeout?: number) {
    const row = this.row(name);
    await expect(row).toBeVisible();
    await expect(visibleValue(row, 'connection-address', serverAddress)).toBeVisible();
    await expect(visibleValue(row, 'connection-status', status)).toBeVisible({ timeout });
    const toggle = row.getByRole('switch', { name: `Watch inbox for ${name}`, exact: true });
    await expect(toggle).toBeEnabled();
    await expect(toggle).toBeChecked({ checked: status !== 'Not connected' });
  }

  async expectAllConnected() {
    await this.overview();
    await this.expectCount(this.owned.size);
    for (const { saved } of this.owned.values()) {
      await this.expectState(saved, 'Connected');
    }
  }

  async toggle(name: string) {
    await this.row(name).getByRole('switch', { name: `Watch inbox for ${name}`, exact: true }).click();
  }

  async edit(name: string) {
    await this.row(name).getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(connectionEditor(this.page)).toBeVisible();
  }

  async openRules(name: string) {
    await this.row(name).getByRole('link', { name: 'Filtering rules', exact: true }).click();
    const rules = this.page.getByRole('region', { name: 'Filtering rules', exact: true });
    await expect(visibleValue(rules, 'connection-name', name)).toBeVisible();
  }

  async expectNoRules(name: string) {
    await this.openRules(name);
    await expectEmptyRules(this.page.getByRole('region', { name: 'Filtering rules', exact: true }));
    await this.overview();
  }

  private async deletionDialog(name: string, address: string, row = this.row(name)) {
    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    const dialog = this.page.getByRole('dialog');
    await expect(visibleValue(dialog, 'connection-name', name)).toBeVisible();
    await expect(visibleValue(dialog, 'connection-address', address)).toBeVisible();
    return dialog;
  }

  async delete(saved: SavedConnection, confirm = true, beforeChoice?: () => void) {
    const dialog = await this.deletionDialog(saved.name, saved.serverAddress);
    const overview = connectionsOverview(this.page);
    await expect(overview.getByTestId('connection-deleted')).toBeHidden();
    beforeChoice?.();
    await dialog.getByRole('button', { name: confirm ? 'Delete' : 'Cancel', exact: true }).click();
    await expect(dialog).toBeHidden();
    if (confirm) {
      await expectNotice(overview, 'connection-deleted');
      await expect(this.row(saved.name)).toHaveCount(0);
      this.owned.delete(saved.name);
    }
  }

  private rowForLink(name: string, rulesHref: string) {
    return this.row(name).filter({ has: this.page.locator(`a[href=${JSON.stringify(rulesHref)}]`) });
  }

  private async verifyUnconfirmedEndpoint(row: Locator, endpoints: FixtureEndpoint[]) {
    await row.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = connectionEditor(this.page);
    await expect(editor).toBeVisible();
    const [serverAddress, port, username] = await Promise.all(
      ['Server address', 'Port', 'Username'].map(label => editor.getByLabel(label, { exact: true }).inputValue()),
    );
    expect(endpoints, 'Expected the saved endpoint of an interrupted test connection')
      .toContainEqual({ serverAddress, port, username });
    await this.overview();
  }

  private async removeOwned(name: string, { endpoints, rulesHref }: OwnedConnection) {
    await this.overview();
    // Wait for saved data to load before treating a missing row as an already-completed deletion.
    const empty = connectionsOverview(this.page).getByTestId('empty-connections');
    const populated = connectionList(this.page).getByRole('listitem');
    await expect(empty.or(populated).filter({ visible: true }).first()).toBeVisible();
    const candidate = rulesHref ? this.rowForLink(name, rulesHref) : this.row(name);
    if (await candidate.count() === 0) {
      if (await this.row(name).count()) throw new Error(`Unexpected connection with the test name ${name}`);
      return;
    }
    await expect(candidate).toHaveCount(1);
    const href = rulesHref ?? await candidate.getByRole('link', { name: 'Filtering rules', exact: true }).getAttribute('href');
    if (!href) throw new Error(`Missing Filtering rules link for test connection ${name}`);
    const row = this.rowForLink(name, href);
    if (!rulesHref) await this.verifyUnconfirmedEndpoint(row, endpoints);
    const addresses = new Set(endpoints.map(({ serverAddress }) => serverAddress));
    for (const address of addresses) {
      if (!await visibleValue(row, 'connection-address', address).isVisible()) continue;
      const dialog = await this.deletionDialog(name, address, row);
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(row).toHaveCount(0);
      return;
    }
    throw new Error(`Unexpected endpoint for test connection ${name} (expected one of ${[...addresses].join(', ')})`);
  }

  async dispose(deleteConnections: boolean) {
    this.disposing = true;
    const failures: unknown[] = [];
    if (deleteConnections) {
      for (const [name, tracked] of this.owned) {
        try {
          await this.removeOwned(name, tracked);
        } catch (error) {
          failures.push(error);
        }
      }
      if (!failures.length && this.owned.size) {
        try {
          await expectEmptyOverview(this.page);
        } catch (error) {
          failures.push(error);
        }
      }
    }
    const closing = await Promise.allSettled(this.mailboxes.map(async starting => {
      const mailbox = await starting.catch(() => undefined);
      await mailbox?.close();
    }));
    failures.push(...closing.flatMap(result => result.status === 'rejected' ? [result.reason] : []));
    if (failures.length) throw new AggregateError(failures, 'Unable to clean up scenario connections');
  }
}
