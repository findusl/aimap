import { test } from '@playwright/test';
import { runChains } from '../chain/runner';

test('AIMAP randomized live acceptance chains', async ({ browser }, testInfo) => {
  // Each case has its own diagnostic timeout. A run may need several fresh chains.
  test.setTimeout(0);
  await runChains(browser, testInfo);
});
