import { execFileSync, spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { accessSync, closeSync, constants, fstatSync, mkdtempSync, openSync, readSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createTrustedImapCertificate, type ImapCertificate } from './fixtures/imap/certificates';
import { imapFixtureHost } from './fixtures/imap/mailbox';
import { StorageFaults } from './fixtures/storage/faults';
import { TimeFixture } from './fixtures/time/clock';
import type { FixtureObserver } from './fixtures/process';

function waitForAddress(backend: ChildProcess) {
  return new Promise<string>((resolve, reject) => {
    const stdout = backend.stdout!;
    const lines = createInterface({ input: stdout });
    const timeout = setTimeout(() => finish(new Error('AIMAP did not report its listening address')), 15_000);
    const earlyExit = () => finish(new Error('AIMAP exited before reporting its listening address'));

    function finish(error?: Error, url?: string) {
      clearTimeout(timeout);
      backend.off('error', finish);
      lines.off('close', earlyExit);
      lines.close();
      stdout.resume();
      if (error) reject(error);
      else resolve(url!);
    }

    backend.once('error', finish);
    lines.once('close', earlyExit);
    lines.on('line', line => {
      const address = /^AIMAP listening on (http:\/\/127\.0\.0\.1:\d+)$/.exec(line);
      if (address) finish(undefined, `${address[1]}/`);
    });
  });
}

function backendExecutable() {
  const overridden = process.env.AIMAP_E2E_BACKEND_BIN;
  if (overridden) return resolve(overridden);
  const executable = process.platform === 'win32' ? 'aimap.exe' : 'aimap';
  return resolve(__dirname, '../../5_backend/target/debug', executable);
}

export default function buildBackend() {
  if (process.env.AIMAP_E2E_BACKEND_BIN) {
    accessSync(backendExecutable(), constants.X_OK);
    return;
  }
  const backendDir = resolve(__dirname, '../../5_backend');
  const targetDir = join(backendDir, 'target');
  execFileSync('cargo', ['build', '--locked', '--target-dir', targetDir], {
    cwd: backendDir,
    stdio: 'inherit',
  });
}

export type Deployment = {
  url: string;
  external: boolean;
  tlsCertificate?: ImapCertificate;
  storage?: StorageFaults;
  time?: TimeFixture;
  measure?(boundary: 'begin' | 'end'): void;
  stop(): Promise<void>;
};

function openActivation(path: string) {
  if (!isAbsolute(path) || !['darwin', 'linux'].includes(process.platform)) {
    throw new Error('Schema activation requires an absolute file path on macOS or Linux');
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    const record = Buffer.alloc(30);
    if (!stat.isFile() || stat.size !== record.length || readSync(fd, record, 0, record.length, 0) !== record.length
      || !/^fallow-mutant:[a-f0-9]{16}$/.test(record.toString('utf8'))) {
      throw new Error('Invalid cargo-fallow activation record');
    }
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

export async function startDeployment(deciderPort: number, observeTime?: FixtureObserver): Promise<Deployment> {
  const externalURL = process.env.AIMAP_BASE_URL;
  if (externalURL) {
    const certificate = process.env.AIMAP_IMAP_TLS_CERT;
    const key = process.env.AIMAP_IMAP_TLS_KEY;
    return {
      url: externalURL, external: true,
      tlsCertificate: certificate && key ? { certificate, key } : undefined,
      stop: async () => {},
    };
  }

  const scratch = mkdtempSync(join(tmpdir(), 'aimap-e2e-'));
  const profile = process.env.AIMAP_FALLOW_PROFILE;
  const control = profile ? randomUUID() : undefined;
  let tls: ReturnType<typeof createTrustedImapCertificate>;
  let backend: ChildProcess;
  let activation: number | undefined;
  try {
    tls = createTrustedImapCertificate(scratch, imapFixtureHost());
    const stdio: StdioOptions = ['pipe', 'pipe', 'inherit'];
    if (process.env.AIMAP_FALLOW_ACTIVE_FILE !== undefined) {
      activation = openActivation(process.env.AIMAP_FALLOW_ACTIVE_FILE);
      while (stdio.length < 9) stdio.push('ignore');
      stdio.push(activation);
    }
    backend = spawn(backendExecutable(), [], {
      env: {
        ...process.env,
        ...(control && { AIMAP_FALLOW_CONTROL: control, LLVM_PROFILE_FILE: join(scratch, 'exit-%p.profraw') }),
        AIMAP_BIND: '127.0.0.1:0',
        AIMAP_E2E_CLOCK: '1',
        AIMAP_DB_PATH: join(scratch, 'aimap.sqlite3'),
        AIMAP_DECIDER_URL: process.env.AIMAP_DECIDER_URL || `http://127.0.0.1:${deciderPort}/v1/systemone`,
        AIMAP_IMAP_CA_FILE: tls.authority,
      },
      stdio,
    });
  } catch (error) {
    rmSync(scratch, { force: true, recursive: true });
    throw error;
  } finally {
    if (activation !== undefined) closeSync(activation);
  }
  let stopping = false;
  let exitedEarly = false;
  const requested = new Set<NodeJS.Signals>();
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve =>
    backend.once('close', (code, signal) => resolve({ code, signal })));
  backend.once('exit', () => { exitedEarly = !stopping; });

  async function stop(expectRunning = true) {
    stopping = true;
    function send(signal: NodeJS.Signals) {
      if (backend.kill(signal)) requested.add(signal);
    }
    const timeout = setTimeout(() => send('SIGKILL'), 2_000);
    try {
      send('SIGTERM');
      const { code, signal } = await closed;
      if (expectRunning && (exitedEarly || !signal || !requested.has(signal))) {
        throw new Error(`AIMAP exited before managed deployment cleanup (${signal ?? `code ${code}`})`);
      }
    } finally {
      clearTimeout(timeout);
      rmSync(scratch, { force: true, recursive: true });
    }
  }

  try {
    const url = await waitForAddress(backend);
    const measure = profile && control ? (boundary: 'begin' | 'end') => {
      // Numbered step markers are synchronous. Wait for the backend acknowledgement
      // before the caller can perform its first action.
      execFileSync(process.execPath, [
        join(__dirname, 'chain', 'coverage-boundary.mjs'), new URL(`__fallow/${control}/${boundary}`, url).href,
      ], { timeout: 12_000 });
      if (boundary === 'end') {
        const snapshot = statSync(profile);
        if (!snapshot.isFile() || !snapshot.size) throw new Error('Backend did not publish a target profile');
      }
    } : undefined;
    const time = new TimeFixture(backend, observeTime);
    return { url, external: false, tlsCertificate: tls, storage: new StorageFaults(scratch), time, measure, stop };
  } catch (error) {
    await stop(false);
    throw error;
  }
}
