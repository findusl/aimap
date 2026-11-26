import { expect, test } from '@playwright/test';
import { chainConfig } from '../chain/config';
import { runPool } from '../chain/pool';

test('bounds the number of complete chains in flight', async () => {
  for (const size of [1, 2, 4]) {
    let active = 0;
    let peak = 0;
    const started: number[] = [];
    const finished: number[] = [];
    const jobs = [1, 2, 3, 4, 5, 6];
    await runPool(jobs, size, async job => {
      started.push(job);
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      finished.push(job);
      active--;
    });
    expect(peak).toBe(size);
    expect(started).toEqual(jobs);
    expect(finished.sort()).toEqual(jobs);
    expect(active).toBe(0);
  }
});

test('lets independent queued chains finish when one job fails', async () => {
  const finished: number[] = [];
  const failure = new Error('first chain failed');
  const result = await runPool([1, 2, 3], 2, async job => {
    if (job === 1) throw failure;
    await Promise.resolve();
    finished.push(job);
  }).catch(error => error);
  expect(finished.sort()).toEqual([2, 3]);
  expect(result).toBeInstanceOf(AggregateError);
  expect(result.errors).toEqual([failure]);
});

test('allows parallel workers only with isolated managed service ports', () => {
  expect(chainConfig({})).toEqual({ workers: 1, deciderPort: 0 });
  expect(chainConfig({ AIMAP_E2E_WORKERS: '2', AIMAP_DECIDER_PORT: '0' }))
    .toEqual({ workers: 2, deciderPort: 0 });
  expect(chainConfig({ AIMAP_BASE_URL: 'http://127.0.0.1:8080/' }))
    .toEqual({ workers: 1, deciderPort: 43118 });
  expect(chainConfig({ AIMAP_DECIDER_URL: 'http://localhost:43200/v1/systemone', AIMAP_DECIDER_PORT: '43200' }))
    .toEqual({ workers: 1, deciderPort: 43200 });
  for (const option of ['AIMAP_BASE_URL', 'AIMAP_DECIDER_URL', 'AIMAP_DECIDER_PORT']) {
    expect(() => chainConfig({ AIMAP_E2E_WORKERS: '4', [option]: '43200' })).toThrow('AIMAP_E2E_WORKERS=1');
  }
  expect(() => chainConfig({ AIMAP_E2E_WORKERS: '3' })).toThrow('must be 1, 2 or 4');
});
