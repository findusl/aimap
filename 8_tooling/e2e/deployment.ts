import { execFileSync, spawn, type ChildProcessByStdio } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { createTrustedImapCertificate, type ImapCertificate } from './fixtures/imap/certificates';
import { imapFixtureHost } from './fixtures/imap/mailbox';

function waitForAddress(backend: ChildProcessByStdio<null, Readable, null>) {
  return new Promise<string>((resolve, reject) => {
    const lines = createInterface({ input: backend.stdout });
    const timeout = setTimeout(() => finish(new Error('AIMAP did not report its listening address')), 15_000);
    const earlyExit = () => finish(new Error('AIMAP exited before reporting its listening address'));

    function finish(error?: Error, url?: string) {
      clearTimeout(timeout);
      backend.off('error', finish);
      lines.off('close', earlyExit);
      lines.close();
      backend.stdout.resume();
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
  stop(): Promise<void>;
};

export async function startDeployment(deciderPort: number): Promise<Deployment> {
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
  let tls: ReturnType<typeof createTrustedImapCertificate>;
  try {
    tls = createTrustedImapCertificate(scratch, imapFixtureHost());
  } catch (error) {
    rmSync(scratch, { force: true, recursive: true });
    throw error;
  }
  const backend = spawn(backendExecutable(), [], {
    env: {
      ...process.env,
      AIMAP_BIND: '127.0.0.1:0',
      AIMAP_DB_PATH: join(scratch, 'aimap.sqlite3'),
      AIMAP_DECIDER_URL: process.env.AIMAP_DECIDER_URL || `http://127.0.0.1:${deciderPort}/v1/systemone`,
      AIMAP_IMAP_CA_FILE: tls.authority,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = new Promise<void>(resolve => backend.once('close', () => resolve()));

  async function stop() {
    const timeout = setTimeout(() => backend.kill('SIGKILL'), 2_000);
    try {
      backend.kill();
      await closed;
    } finally {
      clearTimeout(timeout);
      rmSync(scratch, { force: true, recursive: true });
    }
  }

  try {
    return { url: await waitForAddress(backend), external: false, tlsCertificate: tls, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
