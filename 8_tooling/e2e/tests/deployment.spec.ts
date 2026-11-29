import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDeployment } from '../deployment';
import { LiveChain } from '../chain/live-chain';

test('cleanup reports a managed server that exited while its exit event was queued', async () => {
  test.skip(process.platform === 'win32' || !!process.env.AIMAP_BASE_URL, 'Managed Unix deployment');
  const scratch = mkdtempSync(join(tmpdir(), 'aimap-early-exit-'));
  const binary = join(scratch, 'backend');
  const previous = process.env.AIMAP_E2E_BACKEND_BIN;
  try {
    const exiting = join(scratch, 'exiting');
    execFileSync('mkfifo', [exiting]);
    writeFileSync(binary, [
      '#!/bin/sh',
      'echo "AIMAP listening on http://127.0.0.1:12345"',
      'exec 3>"${0%/*}/exiting"',
      'exit 19',
    ].join('\n'), { mode: 0o700 });
    process.env.AIMAP_E2E_BACKEND_BIN = binary;
    const deployment = await startDeployment(0);
    // The writer closes during exit(19). Wait for EOF without delivering Node events.
    readFileSync(exiting);
    await expect(deployment.stop()).rejects.toThrow(/exited before managed deployment cleanup.*19/);
  } finally {
    if (previous === undefined) delete process.env.AIMAP_E2E_BACKEND_BIN;
    else process.env.AIMAP_E2E_BACKEND_BIN = previous;
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('the managed time fixture advances a pending reconnect independently of wall time', async ({ browser }) => {
  test.skip(!!process.env.AIMAP_BASE_URL, 'The time fixture requires a runner-managed deployment');
  const chain = await LiveChain.start(browser, 'time-fixture', 1, 0);
  let other: Awaited<ReturnType<typeof startDeployment>> | undefined;
  try {
    other = await startDeployment(0);
    const { time, scenario } = chain;
    if (!time) throw new Error('Expected a managed time fixture');
    const mailbox = await scenario.mailbox('IMAP_PUSH');
    const saved = await scenario.add(mailbox);
    await scenario.expectState(saved, 'Connected');
    await mailbox.setOnline(false);
    await time.waitForRetry();

    const earlier = Date.UTC(2000, 0, 1);
    const later = Date.UTC(2099, 0, 1);
    expect(await time.setWallTime(later)).toBe(later);
    expect(await time.setWallTime(earlier)).toBe(earlier);
    expect(await other.time!.wallTime()).toBeGreaterThan(earlier);
    expect(await other.time!.wallTime()).toBeLessThan(later);
    await time.waitForRetry();

    const attempts = await mailbox.attempts();
    await mailbox.setOnline(true);
    await time.advanceRetries(60_000);
    expect(await mailbox.attempts()).toBeGreaterThan(attempts);
    expect(await time.wallTime()).toBe(earlier);

    await expect(time.advanceRetries(-1)).rejects.toThrow(/invalid value/);
    const beforeReset = Date.now();
    const reset = await time.setWallTime(null);
    expect(reset).toBeGreaterThanOrEqual(beforeReset);
    expect(reset).toBeLessThanOrEqual(Date.now());
  } finally {
    try {
      await chain.close();
    } finally {
      await other?.stop();
    }
  }
});
