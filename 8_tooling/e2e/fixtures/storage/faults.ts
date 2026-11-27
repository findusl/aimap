import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { fixtureExecutable } from '../process';

const execute = promisify(execFile);

type StopTarget = { name: string; address: string; port: number };
type StopFaultEvent = 'armStopFailure' | 'disarmStopFailure';

export class StorageFaults {
  constructor(private readonly scratch: string) {}

  private run(...args: string[]) {
    return execute(fixtureExecutable('storage'), args, { cwd: this.scratch, timeout: 10_000 });
  }

  async withRejectedStop(
    { name, address, port }: StopTarget, attempt: () => Promise<void>, observe?: (event: StopFaultEvent) => void,
  ) {
    const token = randomUUID().replaceAll('-', '');
    let armed = false;
    const disarm = async () => {
      await this.run('disarm', token);
      if (armed) observe?.('disarmStopFailure');
    };
    try {
      await this.run('arm', token, name, address, String(port));
      armed = true;
      observe?.('armStopFailure');
      await attempt();
    } catch (error) {
      try {
        await disarm();
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], 'Could not complete the Stop fault attempt and cleanup');
      }
      throw error;
    }
    await disarm();
  }
}
