import { execFileSync, spawn, type ChildProcessByStdio } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { createTrustedImapCertificate } from './fixtures/imap/certificates';
import { imapFixtureHost } from './fixtures/imap/mailbox';

function waitForAddress(backend: ChildProcessByStdio<null, Readable, null>) {
  const lines = createInterface({ input: backend.stdout });
  return new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('AIMAP did not report its listening address')), 15_000);
    backend.once('error', reject);
    lines.once('close', () => reject(new Error('AIMAP exited before reporting its listening address')));
    lines.on('line', line => {
      const address = /^AIMAP listening on (http:\/\/127\.0\.0\.1:\d+)$/.exec(line);
      if (address) resolve(`${address[1]}/`);
    });
    lines.once('close', () => clearTimeout(timeout));
  }).finally(() => {
    lines.close();
    backend.stdout.resume();
  });
}

export default async function startDeployment() {
  const backendDir = resolve(__dirname, '../../5_backend');
  const targetDir = join(backendDir, 'target');
  execFileSync('cargo', ['build', '--locked', '--target-dir', targetDir], {
    cwd: backendDir,
    stdio: 'inherit',
  });

  const scratch = mkdtempSync(join(tmpdir(), 'aimap-e2e-'));
  let tls: ReturnType<typeof createTrustedImapCertificate>;
  try {
    tls = createTrustedImapCertificate(scratch, imapFixtureHost());
  } catch (error) {
    rmSync(scratch, { force: true, recursive: true });
    throw error;
  }
  const executable = process.platform === 'win32' ? 'aimap.exe' : 'aimap';
  const deciderPort = process.env.AIMAP_DECIDER_PORT || '43118';
  const backend = spawn(join(targetDir, 'debug', executable), [], {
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
    // Playwright's baseURL fixture reads this value in its test workers.
    process.env.PLAYWRIGHT_TEST_BASE_URL = await waitForAddress(backend);
    process.env.AIMAP_IMAP_TLS_CERT = tls.certificate;
    process.env.AIMAP_IMAP_TLS_KEY = tls.key;
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
