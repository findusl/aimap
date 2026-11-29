import { randomUUID } from 'node:crypto';
import { FixtureProcess, type FixtureObserver } from '../process';
import type { ImapCertificate } from './certificates';

export type ImapKind = 'IMAP_PUSH' | 'IMAP_NO_PUSH';
type Action = 'move' | 'read' | 'flags';
type Security = 'Implicit TLS' | 'STARTTLS' | 'Unencrypted';

export function imapFixtureHost() {
  return process.env.AIMAP_IMAP_HOST ?? '127.0.0.1';
}

export interface MailboxOptions {
  folders?: string[];
  revision?: 'IMAP4rev1' | 'IMAP4rev2';
  online?: boolean;
  bindHost?: string;
  serverAddress?: string;
  refuseGreeting?: boolean;
  refuseIdle?: boolean;
  saslPlainOnly?: boolean;
  username?: string;
  password?: string;
  security?: Security;
  tlsCertificate?: ImapCertificate;
  port?: number;
  uidValidity?: number;
  folderUidValidity?: Record<string, number>;
}

export interface Delivery {
  id?: string;
  subject: string;
  senderName?: string;
  senderAddress?: string;
  body?: string;
  folder?: string;
  read?: boolean;
  deleted?: boolean;
  sizeBytes?: number;
  padWithAttachment?: boolean;
}

export interface StoredMessage {
  folder: string;
  read: boolean;
  deleted: boolean;
  sizeBytes: number;
}

export type ConnectionEvent =
  | { kind: 'greetingRefused' | 'idleRefused' | 'startTls' | 'tlsEstablished' | 'tlsFailed' }
  | { kind: 'login'; tls: boolean; succeeded: boolean };

export interface MailboxConnection {
  events: ConnectionEvent[];
  authenticated: boolean;
  watchingInbox: boolean;
  disconnected: boolean;
}

interface Counters {
  attempts: number;
  sessions: number;
  watchers: number;
  successfulLogins: number;
  failedLogins: number;
}

export class ImapMailbox {
  private constructor(
    private readonly process: FixtureProcess<{ port: number }>,
    readonly settings: {
      serverAddress: string;
      port: number;
      security: Security;
      username: string;
      password: string;
    },
    private readonly nextId: () => string,
    private readonly decisionMarkers: boolean,
  ) {}

  static async create(
    kind: ImapKind, options: MailboxOptions = {},
    { observe, nextId = () => `${randomUUID()}@example.test`, decisionMarkers = false }:
      { observe?: FixtureObserver; nextId?: () => string; decisionMarkers?: boolean } = {},
  ) {
    const username = options.username ?? `mail-${randomUUID()}@example.test`;
    const password = options.password ?? randomUUID();
    const security = options.security ?? 'Unencrypted';
    const serverAddress = options.serverAddress ?? imapFixtureHost();
    const certificate = options.tlsCertificate;
    const service = await FixtureProcess.start<{ port: number }>('imap', [], {
      ...(certificate && { AIMAP_IMAP_TLS_CERT: certificate.certificate, AIMAP_IMAP_TLS_KEY: certificate.key }),
      AIMAP_IMAP_CONFIG: JSON.stringify({
        bindHost: options.bindHost ?? (process.env.AIMAP_IMAP_BIND_HOST || '127.0.0.1'),
        port: options.port ?? 0,
        online: options.online ?? true,
        refuseGreeting: options.refuseGreeting,
        refuseIdle: options.refuseIdle,
        saslPlainOnly: options.saslPlainOnly,
        push: kind === 'IMAP_PUSH',
        folders: options.folders ?? [],
        revision: options.revision,
        uidValidity: options.uidValidity,
        folderUidValidity: options.folderUidValidity,
        security, username, password,
      }),
    }, observe);
    return new ImapMailbox(service, { serverAddress, port: service.ready.port, security, username, password }, nextId, decisionMarkers);
  }

  async setOnline(online: boolean) { await this.process.request({ command: 'setOnline', online }); }
  async close() { await this.process.close(); }

  private counters() { return this.process.request<Counters>({ command: 'counters' }); }
  async attempts() { return (await this.counters()).attempts; }
  async sessions() { return (await this.counters()).sessions; }
  async watchers() { return (await this.counters()).watchers; }
  async successfulLogins() { return (await this.counters()).successfulLogins; }
  async failedLogins() { return (await this.counters()).failedLogins; }
  connections() { return this.process.request<MailboxConnection[]>({ command: 'connections' }); }

  async addFolder(folder: string) { await this.process.request({ command: 'addFolder', folder }); }

  messageId() { return this.nextId(); }
  async deliver(input: Delivery) { return (await this.deliverBatch([input]))[0]; }
  deliverBatch(messages: Delivery[]) {
    return this.process.request<string[]>({
      command: 'deliver',
      messages: messages.map(message => {
        const id = message.id ?? this.messageId();
        if (!this.decisionMarkers || message.body?.includes(id)) return { ...message, id };
        const marker = `Mailbox test reference ${id}`;
        return { ...message, id, body: message.body ? `${message.body}\n\n${marker}` : marker };
      }),
    });
  }

  async inspectMany(ids: readonly string[]) {
    const matches = await this.process.request<Record<string, StoredMessage[]>>({ command: 'inspect', ids });
    return new Map(ids.map(id => [id, Object.hasOwn(matches, id) ? matches[id] : []]));
  }

  async inspectAll(id: string) { return (await this.inspectMany([id])).get(id)!; }
  async inspect(id: string) {
    const matches = await this.inspectAll(id);
    if (matches.length > 1) throw new Error(`Message ${id} occurs in multiple locations`);
    return matches[0];
  }

  async setRead(message: string, read: boolean) { await this.process.request({ command: 'setRead', message, read }); }
  async setDeleted(message: string, deleted: boolean) { await this.process.request({ command: 'setDeleted', message, deleted }); }
  async move(message: string, folder: string) { await this.process.request({ command: 'move', message, folder }); }
  async remove(message: string) { await this.process.request({ command: 'remove', message }); }

  async reject(message: string, action: Action) {
    await this.process.request({ command: 'reject', message, action, reject: true });
  }
  async readBeforeRefusal(message: string) {
    await this.process.request({ command: 'readBeforeRefusal', message });
  }
  async removeDuringStore(message: string) {
    await this.process.request({ command: 'removeDuringStore', message });
  }
  async moveDuringMove(message: string, folder: string) {
    await this.process.request({ command: 'moveDuringMove', message, folder });
  }
  async unreadDuringStore(message: string) {
    await this.process.request({ command: 'unreadDuringStore', message });
  }
  clearedReadDuringStore(message: string) {
    return this.process.request<boolean>({ command: 'clearedReadDuringStore', message });
  }
  async allow(message: string, action: Action) {
    await this.process.request({ command: 'reject', message, action, reject: false });
  }
  private rejections(message: string, action: Action) {
    return this.process.request<string[][]>({ command: 'rejections', message, action });
  }
  async rejectionCount(id: string, action: Action) { return (await this.rejections(id, action)).length; }
  async foldersAtFirstRejection(id: string, action: Action) { return (await this.rejections(id, action))[0]; }
}
