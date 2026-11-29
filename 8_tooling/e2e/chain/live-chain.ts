import { createHash } from 'node:crypto';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { startDeployment, type Deployment } from '../deployment';
import { DeciderFixture } from '../fixtures/ai/decider';
import { imapFixtureHost, ImapMailbox, type Delivery, type ImapKind, type MailboxOptions } from '../fixtures/imap/mailbox';
import type { FixtureCommand } from '../fixtures/process';
import { expectEmptyOverview } from '../support/connection-editor';
import { ConnectionScenario, type SavedConnection } from '../support/connections';
import { receipts, review, RuleUI } from '../support/rules';
import type { RouteState } from './cases';

type Hold = Awaited<ReturnType<DeciderFixture['hold']>>;
export type FixtureEvent = { fixture: string; step: number; input: FixtureCommand };

const mutationCommands = new Set([
  'start', 'deliver', 'setOnline', 'addFolder', 'setRead', 'move', 'remove', 'reject', 'readBeforeRefusal', 'unreadDuringStore', 'removeDuringStore', 'moveDuringMove',
  'answer', 'hold', 'release', 'setWallTime', 'advanceRetries',
]);

export class LiveChain {
  readonly scenario: ConnectionScenario;
  state: RouteState = { id: '001' };
  readonly mail = {
    earlier: undefined as [string, string] | undefined,
    outage: undefined as [string, string, string] | undefined,
    waiting: undefined as string | undefined,
    processed: undefined as string | undefined,
    failed: undefined as string | undefined,
    pending: undefined as { id: string; hold: Hold } | undefined,
    dryRun: undefined as [string, string] | undefined,
  };
  previousMailbox?: ImapMailbox;

  private fixtureCount = 0;
  private readonly fixtures = new Map<ImapMailbox, string>();
  private readonly messages = new Map<string, Map<string, string>>();
  private readonly answers = new Set<string>();
  private readonly namespace: string;
  private record?: (fixture: string, input: FixtureCommand) => void;

  constructor(
    private readonly deployment: Deployment, private readonly context: BrowserContext, readonly page: Page,
    readonly ai: DeciderFixture, seed: string, number: number,
  ) {
    this.namespace = createHash('sha256').update(JSON.stringify([seed, number])).digest('hex').slice(0, 16);
    this.scenario = new ConnectionScenario(page, (kind, options) => this.startMailbox(kind, options));
  }

  get first() {
    return this.account(0);
  }

  get second() {
    return this.account(1);
  }

  private account(index: number) {
    const saved = this.scenario.savedConnections()[index];
    if (!saved) throw new Error(`State ${this.state.id} has no carried connection at position ${index + 1}`);
    return { ...saved, ui: new RuleUI(this.scenario, saved.name) };
  }

  getMail<Key extends keyof LiveChain['mail']>(key: Key): NonNullable<LiveChain['mail'][Key]> {
    const mail = this.mail[key];
    if (mail === undefined) throw new Error(`State ${this.state.id} has no carried message for ${key}`);
    return mail;
  }

  connections() {
    return this.scenario.savedConnections().map(({ name, mailbox, serverAddress }) => ({
      name, fixture: this.fixtures.get(mailbox)!, serverAddress, port: mailbox.settings.port,
    }));
  }

  get appPort() {
    if (!this.deployment.external) return Number(new URL(this.deployment.url).port);
  }

  get measure() {
    return this.deployment.measure;
  }

  get time() {
    return this.deployment.time;
  }

  async withRejectedStop({ name, serverAddress, mailbox }: SavedConnection, attempt: () => Promise<void>) {
    const storage = this.deployment.storage;
    if (!storage) throw new Error('The storage fault fixture requires a runner-managed deployment');
    await storage.withRejectedStop({ name, address: serverAddress, port: mailbox.settings.port }, attempt,
      command => this.record?.('storage', { command, connection: name, mailbox: this.fixtures.get(mailbox) }));
  }

  private async startMailbox(kind: ImapKind = 'IMAP_PUSH', options: MailboxOptions = {}) {
    const name = `imap-${++this.fixtureCount}`;
    const fixtureId = `${this.namespace}-${name}`;
    const uidValidity = options.uidValidity ?? this.fixtureCount;
    const inboxValidity = options.folderUidValidity?.INBOX ?? uidValidity;
    const settings = {
      online: true, security: 'Unencrypted' as const, serverAddress: imapFixtureHost(),
      ...options,
      uidValidity,
      folderUidValidity: {
        ...(kind === 'IMAP_PUSH' && { [receipts]: inboxValidity === 0xffff_ffff ? 1 : inboxValidity + 1 }),
        ...options.folderUidValidity,
      },
      folders: [...new Set([
        ...(kind === 'IMAP_PUSH' ? [receipts, 'Home/Receipts', review, 'Archive', 'Personal/Keep'] : []),
        ...(options.folders ?? []),
      ])],
      username: options.username ?? `mail-${fixtureId}@example.test`,
      password: options.password ?? `fixture-${fixtureId}`,
      tlsCertificate: options.tlsCertificate ?? this.deployment.tlsCertificate,
    };
    const { tlsCertificate, ...input } = settings;
    const certificate = options.security === 'STARTTLS' || options.security === 'Implicit TLS'
      ? options.tlsCertificate ? 'untrusted' : 'trusted'
      : undefined;
    this.record?.(name, { command: 'start', kind, ...input, certificate });
    this.messages.set(name, new Map());
    let messages = 0;
    const mailbox = await ImapMailbox.create(kind, settings, {
      decisionMarkers: true,
      nextId: () => `${fixtureId}-${++messages}@example.test`,
      observe: command => this.observe(name, command),
    });
    this.fixtures.set(mailbox, name);
    this.record?.(name, { command: 'listening', serverAddress: mailbox.settings.serverAddress, port: mailbox.settings.port });
    return mailbox;
  }

  private observe(fixture: string, input: FixtureCommand) {
    if (input.command === 'deliver') {
      const messages = input.messages as Required<Pick<Delivery, 'id' | 'subject'>>[];
      for (const { id, subject } of messages) this.messages.get(fixture)!.set(id, subject);
    }
    // A hold applies to one request. Only an answer is reusable by an opted-in save.
    if (input.command === 'answer') {
      this.answers.add(JSON.stringify([input.marker, input.question]));
    }
    if (mutationCommands.has(input.command)) this.record?.(fixture, input);
  }

  messageSubject(mailbox: ImapMailbox, id: string) {
    const subject = this.messages.get(this.fixtures.get(mailbox)!)?.get(id);
    if (subject === undefined) throw new Error('No delivered subject for ' + id);
    return subject;
  }

  // An opted-in save also sees older processed messages left by preceding cases.
  // Keep their scripted answers and supply a negative answer for unconfigured mail.
  async answerForCarriedInbox(mailbox: ImapMailbox, question: string) {
    const fixture = this.fixtures.get(mailbox)!;
    const ids = [...this.messages.get(fixture)!.keys()].filter(id => !this.answers.has(JSON.stringify([id, question])));
    if (!ids.length) return;
    for (const [id, copies] of await mailbox.inspectMany(ids)) {
      if (copies.some(copy => copy.folder === 'INBOX')) await this.ai.answer(id, question, false);
    }
  }

  recordFixtures(record?: (fixture: string, input: FixtureCommand) => void) {
    this.record = record;
  }

  static async start(browser: Browser, seed: string, number: number, deciderPort: number) {
    let ai: DeciderFixture | undefined;
    let deployment: Deployment | undefined;
    let context: BrowserContext | undefined;
    let chain: LiveChain | undefined;
    try {
      ai = await DeciderFixture.start(deciderPort, command => chain?.observe('ai', command));
      deployment = await startDeployment(ai.port, command => chain?.observe('time', command));
      context = await browser.newContext({ baseURL: deployment.url });
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      page.setDefaultNavigationTimeout(15_000);
      chain = new LiveChain(deployment, context, page, ai, seed, number);
      const response = await page.goto('');
      expect(response?.ok()).toBe(true);
      expect(await page.evaluate(() => document.contentType)).toBe('text/html');
      await expectEmptyOverview(page);
      return chain;
    } catch (error) {
      const closing = await Promise.allSettled(chain
        ? [chain.close()]
        : [context?.close(), deployment?.stop(), ai?.close()]);
      const failures = closing.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
      if (failures.length) {
        throw new AggregateError([error, ...failures], 'Unable to start and clean up the test chain');
      }
      throw error;
    }
  }

  async close() {
    const failures: unknown[] = [];
    for (const close of [
      () => this.deployment.stop(),
      () => this.scenario.dispose(this.deployment.external),
      () => this.ai.close(),
      () => this.context.close(),
    ]) {
      try {
        await close();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Unable to close the test chain');
  }
}
