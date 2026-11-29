import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { FixtureCommand, FixtureObserver } from '../process';

export class TimeFixture {
  private pending?: (error: Error | undefined, result?: unknown) => void;
  private failure?: Error;

  constructor(private readonly backend: ChildProcess, private readonly observe?: FixtureObserver) {
    const lines = createInterface({ input: backend.stdout! });
    lines.on('line', line => {
      try {
        const reply = JSON.parse(line);
        if (!this.pending) throw new Error('Unexpected TIME reply');
        if (typeof reply.error === 'string') this.pending(new Error(reply.error));
        else if (Object.hasOwn(reply, 'result')) this.pending(undefined, reply.result);
        else throw new Error('Missing TIME result');
      } catch (error) {
        this.fail(error as Error);
      }
    });
    lines.on('close', () => this.fail(new Error('AIMAP time control pipe closed')));
    backend.stdin!.on('error', error => this.fail(error));
  }

  private fail(error: Error) {
    this.failure ??= error;
    this.pending?.(this.failure);
  }

  private async request<T>(command: FixtureCommand): Promise<T> {
    if (this.failure) throw this.failure;
    if (this.pending) throw new Error('A TIME command is already in progress');
    this.observe?.(command);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => this.fail(new Error(`TIME did not acknowledge ${command.command}`)), 25_000);
      this.pending = (error, result) => {
        clearTimeout(timeout);
        this.pending = undefined;
        if (error) reject(error);
        else resolve(result as T);
      };
      this.backend.stdin!.write(JSON.stringify(command) + '\n');
    });
  }

  wallTime() { return this.request<number>({ command: 'wallTime' }); }
  setWallTime(millis: number | null) { return this.request<number>({ command: 'setWallTime', millis }); }
  waitForRetry() { return this.request<null>({ command: 'waitForRetry' }); }
  advanceRetries(millis: number) { return this.request<null>({ command: 'advanceRetries', millis }); }
}
