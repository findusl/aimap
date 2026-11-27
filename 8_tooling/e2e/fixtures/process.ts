import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

type Service = 'imap' | 'ai' | 'storage';
export type FixtureCommand = { command: string; [key: string]: unknown };
export type FixtureObserver = (command: FixtureCommand) => void;

export function fixtureExecutable(service: Service) {
  const extension = process.platform === 'win32' ? '.exe' : '';
  return join(__dirname, 'target', 'debug', `aimap-${service}-fixture${extension}`);
}

type Reply = { resolve(value: unknown): void; reject(error: Error): void };

/** One Rust fixture, controlled through newline-delimited JSON on its private pipes. */
export class FixtureProcess<Ready = unknown> {
  ready!: Ready;
  private nextId = 1;
  private readonly pending = new Map<number, Reply>();
  private readonly closed: Promise<void>;
  private closing = false;
  private failure?: Error;

  private constructor(
    private readonly child: ChildProcessWithoutNullStreams, service: Service, private readonly observe?: FixtureObserver,
  ) {
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => {
      stderr = (stderr + chunk).slice(-8192);
    });
    child.on('error', error => this.fail(error));
    child.stdin.on('error', error => this.fail(error));
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        const message = JSON.parse(line);
        const id = Object.hasOwn(message, 'ready') ? 0 : message.id;
        const reply = this.pending.get(id);
        if (!reply) throw new Error(`Unexpected ${service} fixture reply ID ${id}`);
        if (id === 0) reply.resolve(message.ready);
        else if (typeof message.error === 'string') reply.reject(new Error(message.error));
        else if (Object.hasOwn(message, 'result')) reply.resolve(message.result);
        else throw new Error(`Missing result in ${service} fixture reply ${id}`);
        this.pending.delete(id);
      } catch (error) {
        this.fail(error as Error);
        child.kill();
      }
    });
    this.closed = new Promise(resolve => child.once('close', (code, signal) => {
      if (!this.closing || code !== 0 || this.pending.size > 0) {
        this.fail(new Error(`${service} fixture exited (${signal ?? code}). ${stderr.trim()}`));
      }
      resolve();
    }));
  }

  private fail(error: Error) {
    this.failure ??= error;
    for (const reply of this.pending.values()) reply.reject(this.failure);
    this.pending.clear();
  }

  private reply<T>(id: number): Promise<T> {
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: value => resolve(value as T), reject });
    });
  }

  static async start<T>(
    service: Service, args: string[] = [], env: NodeJS.ProcessEnv = {}, observe?: FixtureObserver,
  ) {
    const child = spawn(fixtureExecutable(service), args, { env: { ...process.env, ...env }, stdio: 'pipe' });
    const fixture = new FixtureProcess<T>(child, service, observe);
    const timer = setTimeout(() => {
      fixture.fail(new Error(`Timed out starting ${service} fixture`));
      child.kill('SIGKILL');
    }, 15_000);
    try {
      fixture.ready = await fixture.reply<T>(0);
      return fixture;
    } catch (error) {
      child.kill('SIGKILL');
      await fixture.closed;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async request<T = void>(command: FixtureCommand): Promise<T> {
    if (this.failure) throw this.failure;
    if (this.closing) throw new Error('Fixture is closing');
    this.observe?.(command);
    const id = this.nextId++;
    const line = JSON.stringify({ ...command, id });
    const reply = this.reply<T>(id);
    this.child.stdin.write(line + '\n');
    return reply;
  }

  async close(): Promise<void> {
    if (!this.closing) {
      this.closing = true;
      this.child.stdin.end();
    }
    const timer = setTimeout(() => {
      this.fail(new Error('Fixture did not finish processing its commands and exit after stdin closed'));
      this.child.kill('SIGKILL');
    }, 5_000);
    try {
      await this.closed;
      if (this.failure) throw this.failure;
    } finally {
      clearTimeout(timer);
    }
  }
}
