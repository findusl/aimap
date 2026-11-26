import { expect, test } from '@playwright/test';
import { prepareChains, runChains } from '../chain/runner';

let prepared: ReturnType<typeof prepareChains>;
test.beforeAll(() => {
  // The browser fixture is first requested by the test body below.
  prepared = prepareChains();
});

test('AIMAP randomized live acceptance chains', async ({ browser }, testInfo) => {
  // Each case has its own diagnostic timeout. A run may need several fresh chains.
  test.setTimeout(0);
  const report = await runChains(browser, testInfo, prepared);
  if (report.replay) return;

  const entries = report.chains.flatMap(chain => chain.cases);
  const lastOrdinary = Math.max(0, ...entries.filter(entry => entry.phase === 'ordinary').map(entry => entry.endedAtMs!));
  const firstScale = Math.min(Infinity, ...entries.filter(entry => entry.phase === 'scale').map(entry => entry.startedAtMs!));
  expect(lastOrdinary, 'The ordinary phase ends before the first scale-phase case begins').toBeLessThanOrEqual(firstScale);

  for (const chain of report.chains) {
    const phases = ['ordinary', 'scale'] as const;
    const planned = phases.flatMap(phase => chain.plan![phase].map(entry => ({ ...entry, phase })));
    const executed = chain.cases.map(entry => ({ key: `${entry.id}/${entry.variant}`, role: entry.role, phase: entry.phase }));
    expect(executed, `Chain ${chain.number} executes the precomputed phase and case order`).toEqual(planned);
    for (const [index, entry] of chain.cases.slice(1).entries()) {
      const previous = chain.cases[index];
      expect(entry.before, `Chain ${chain.number} carries the saved connection endpoints`).toEqual(previous.after);
      expect(entry.start, `Chain ${chain.number} carries its established starting state`).toEqual(previous.destination);
    }
  }
});
