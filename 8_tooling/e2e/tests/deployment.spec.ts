import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDeployment } from '../deployment';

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
