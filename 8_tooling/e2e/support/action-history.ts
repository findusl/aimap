import { expect, type Locator } from '@playwright/test';
import type { ImapMailbox } from '../fixtures/imap/mailbox';
import { expectNotice, type ConnectionScenario } from './connections';
import { visibleValue } from './visible-value';

export const performed = 'Performed by AIMAP' as const;
export const markAsRead = 'Mark as read';
export const moveTo = (folder: string) => 'Move to ' + folder;

type Entry = {
  rule?: string;
  action: string;
  outcome: typeof performed | 'Already done' | 'Failed' | 'Skipped' | 'Would perform';
  dryRun?: boolean;
  sender?: string;
  at?: number;
  reason?: string | RegExp;
};

export function freshMail(mailbox: ImapMailbox, subject: string) {
  const id = mailbox.messageId();
  return { id, subject: subject + ' (' + id.split('@', 1)[0] + ')' };
}

export async function openActionHistory(scenario: ConnectionScenario, name: string) {
  await scenario.overview();
  const link = scenario.row(name).getByRole('link', { name: 'Action history', exact: true });
  await expect(link).toBeVisible();
  await link.click();
  const region = scenario.page.getByRole('region', { name: 'Action history', exact: true });
  await expect(visibleValue(region, 'connection-name', name)).toBeVisible();
  await expect(region.getByRole('list', { name: 'Recorded actions', exact: true })
    .or(region.getByTestId('no-recorded-actions').filter({ visible: true }))).toBeVisible();
  return region;
}

function historyRows(region: Locator) {
  return region.getByRole('list', { name: 'Recorded actions', exact: true }).getByRole('listitem');
}

export function rowsForSubject(region: Locator, subject: string) {
  return historyRows(region).filter({ has: region.page().getByText(subject, { exact: true }) });
}

export async function expectEmptyHistory(region: Locator) {
  await expectNotice(region, 'no-recorded-actions');
  await expect(historyRows(region)).toHaveCount(0);
}

export async function historyTime(row: Locator) {
  const time = row.locator('time[datetime]');
  await expect(time).toBeVisible();
  await expect(time).toHaveText(/\S/, { useInnerText: true });
  const timestamp = await time.getAttribute('datetime');
  expect(timestamp, 'Outcome time has a UTC offset').toMatch(/(?:Z|[+-]\d{2}:?\d{2})$/i);
  const millis = Date.parse(timestamp!);
  expect(Number.isFinite(millis), 'Outcome time is a valid instant').toBe(true);
  return { millis, label: (await time.innerText()).trim() };
}

export async function expectHistoryRows(region: Locator, subject: string, count: number) {
  const page = region.page();
  const entries = rowsForSubject(region, subject);
  if (count) {
    // The mail server can report an action before AIMAP has stored its outcome.
    await expect.poll(async () => {
      if (await entries.count() !== count) await page.reload();
      return entries.count();
    }).toBe(count);
  }
  await expect(entries).toHaveCount(count);
  return entries;
}

export async function expectHistoryEntry(
  entry: Locator, subject: string, { rule, action, outcome, sender, at, reason, dryRun }: Entry,
) {
  await expect(entry).toHaveCount(1);
  for (const value of [subject, rule, action, outcome, sender]) {
    if (value) await expect(entry.getByText(value, { exact: true })).toBeVisible();
  }
  if (at !== undefined) expect((await historyTime(entry)).millis).toBe(at);
  if (dryRun !== undefined) {
    const marker = entry.getByText('Dry run', { exact: true });
    if (dryRun) await expect(marker).toBeVisible();
    else await expect(marker).toBeHidden();
  }
  if (reason) {
    const explanation = entry.getByTestId('action-reason');
    await expect(explanation).toBeVisible();
    await expect(explanation).toContainText(reason, { useInnerText: true });
  }
}

export async function expectEntries(region: Locator, subject: string, expected: Entry[]) {
  const page = region.page();
  const entries = await expectHistoryRows(region, subject, expected.length);
  const matches: Locator[] = [];
  for (const fields of expected) {
    let entry = entries.filter({ has: page.getByText(fields.action, { exact: true }) })
      .filter({ has: page.getByText(fields.outcome, { exact: true }) });
    if (fields.rule) entry = entry.filter({ has: page.getByText(fields.rule, { exact: true }) });
    if (fields.sender) entry = entry.filter({ has: page.getByText(fields.sender, { exact: true }) });
    await expectHistoryEntry(entry, subject, fields);
    matches.push(entry);
  }
  return { rows: entries, matches };
}

export const performedRead = { action: markAsRead, outcome: performed };

export async function readSnapshot(history: Locator, subject: string, sender?: string) {
  const row = await expectHistoryRows(history, subject, 1);
  await expectHistoryEntry(row, subject, { ...performedRead, sender });
  return { text: await row.innerText(), ...await historyTime(row) };
}

export async function expectSameRead(row: Locator, snapshot: Awaited<ReturnType<typeof readSnapshot>>) {
  await expect(row).toHaveText(snapshot.text, { useInnerText: true });
  expect(await historyTime(row)).toEqual({ millis: snapshot.millis, label: snapshot.label });
}
