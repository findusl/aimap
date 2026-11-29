import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import '../cases';
import { destination, eligible, registeredCases, type ChainCase, type RouteState } from '../chain/cases';
import { freshState, planChains, Planner, seededRandom } from '../chain/planner';
import { prepareChains } from '../chain/runner';

const cases = registeredCases();
const ordinary = cases.filter(testCase => !testCase.scale);

function byKey(key: string) {
  const found = cases.find(testCase => testCase.key === key);
  if (!found) throw new Error(`Missing test variant ${key}`);
  return found;
}

function follow(start: RouteState, route: ChainCase[]) {
  return route.map(testCase => {
    expect(eligible(start, testCase), `${testCase.key} is eligible in ${JSON.stringify(start)}`).toBe(true);
    const transition = { testCase, before: start, after: destination(start, testCase) };
    start = transition.after;
    return transition;
  });
}

test('routes to both edited endpoint start variants without accepting an unedited State 003', () => {
  for (const passwordEdit of ['keep stored password', 'replace stored password']) {
    const target = byKey(`003-01/after edit / ${passwordEdit}`);
    const current = { id: '003', passwordEdit: 'none' } as const;
    const planner = new Planner(seededRandom('edit'), ordinary, current);
    const route = planner.next(current, [target]);
    expect(route?.map(entry => entry.key)).toEqual([`003-03/${passwordEdit}`, target.key]);
    expect(follow(current, route!).at(-1)?.before.passwordEdit).toBe(passwordEdit);
  }
});

test('routes to each specified failed invoice history using complete ordinary cases', () => {
  for (const failure of ['cannot-answer', 'unavailable', 'invalid-true-probability', 'move']) {
    const target = byKey(`029-01/${failure}`);
    const planner = new Planner(seededRandom('failed-invoice'), ordinary, freshState);
    const route = planner.next(freshState, [target])!;
    const origin = failure === 'move' ? '023-02/default' : `023-01/${failure}`;
    expect(route.slice(-3).map(entry => entry.key)).toEqual([origin, '028-02/default', target.key]);
    expect(follow(freshState, route).at(-1)?.before).toMatchObject({ failure, failureSource: 'arrival' });
  }

  const optedInFailure = destination({ id: '031' }, byKey('031-04/AI cannot answer'));
  const stopped = destination(optedInFailure, byKey('028-02/default'));
  expect(eligible(stopped, byKey('029-01/cannot-answer'))).toBe(false);
});

test('routes inserted rules through Move down and Move up before checking reordered sorting', () => {
  const target = byKey('021-01/default');
  const current = { id: '021' } as const;
  const planner = new Planner(seededRandom('reorder'), ordinary, current);
  const route = planner.next(current, [target])!;
  expect(route.map(entry => entry.key)).toEqual(['021-02/default', '020-02/default', target.key]);
  expect(follow(current, route).at(-1)?.before.reordered).toBe(true);
});

test('a scale job uses bounded ordinary routes with seeded choices', () => {
  const target = byKey('035-03/default');
  const plan = (seed: string, limit?: number) => new Planner(seededRandom(seed), ordinary, freshState, limit)
    .next(freshState, [target]);
  const keys = (route: ChainCase[] | undefined) => route?.map(entry => entry.key);
  expect(plan('scale', 3)).toBeUndefined();
  const route = plan('scale', 4)!;
  expect(route.slice(0, -1).every(entry => !entry.scale)).toBe(true);
  expect(route.at(-1)).toBe(target);
  expect(follow(freshState, route).at(-1)?.before.id).toBe('035');
  expect(keys(plan('scale'))).toEqual(keys(route));
  const seededRoutes = new Set(Array.from({ length: 16 }, (_, index) => JSON.stringify(keys(plan(String(index))))));
  expect(seededRoutes.size).toBeGreaterThan(1);
});

test('precomputes numbered chains with the same ordinary history in both groups', () => {
  const seed = 'review-nov26-971';
  const full = planChains(cases, ordinary, seed);
  const ordinaryOnly = planChains(ordinary, ordinary, seed);
  expect(full).toEqual(planChains(cases, ordinary, seed));
  expect(full.unreachable).toEqual([]);
  expect(full.chains.map(chain => chain.number)).toEqual(full.chains.map((_, index) => index + 1));
  expect(full.chains.filter(chain => chain.ordinary.length).map(chain => chain.ordinary))
    .toEqual(ordinaryOnly.chains.map(chain => chain.ordinary));

  const covered = new Set<string>();
  for (const chain of full.chains) {
    expect(chain.ordinary.some(entry => entry.testCase.scale)).toBe(false);
    const route = [...chain.ordinary, ...chain.scale].map(entry => entry.testCase);
    follow(freshState, route);
    for (const testCase of route) covered.add(testCase.key);
  }
  expect(covered).toEqual(new Set(cases.map(testCase => testCase.key)));
});

test('keeps an eligible ordinary chain for the scale phase', () => {
  const create = byKey('002-09/Subject / Contains');
  const scale = byKey('013-09/default');
  const plan = planChains([create, scale], ordinary, 'scale-continuation');
  expect(plan.unreachable).toEqual([]);
  expect(plan.chains).toHaveLength(1);
  expect(plan.chains[0].ordinary.at(-1)?.testCase).toBe(create);
  expect(plan.chains[0].scale.map(entry => entry.testCase)).toEqual([scale]);
});

test('recovery uses fresh numbered chains and can exclude failed prerequisites', () => {
  const failed = byKey('028-02/default');
  const blocked = byKey('029-01/move');
  const independent = byKey('019-02/default');
  const retry = planChains([blocked, independent], ordinary.filter(entry => entry !== failed), 'recovery', 12);
  expect(retry.unreachable).toEqual([blocked]);
  expect(retry.chains.map(chain => chain.number)).toEqual([12]);
  const route = retry.chains[0].ordinary.map(entry => entry.testCase);
  expect(route.at(-1)).toBe(independent);
  expect(route).not.toContain(failed);
  follow(freshState, route);
});

test('priority routes execute the highest target first and credit useful shortest-path prerequisites', () => {
  const target = byKey('003-01/after edit / keep stored password');
  const unrelated = byKey('001-05/Username');
  const wrongEdit = byKey('003-03/replace stored password');
  const connect = byKey('001-01/with Test connection');
  const otherConnect = byKey('001-01/without Test connection');
  const edit = byKey('003-03/keep stored password');
  const stop = byKey('002-01/default');
  const selected = [target, unrelated, wrongEdit, connect, otherConnect, edit, stop];
  const route = new Planner(seededRandom('priority'), ordinary, freshState).prioritized(freshState, selected)!;
  expect(route).toEqual([connect, stop, edit, target]);
  expect(follow(freshState, route).at(-1)?.before.passwordEdit).toBe('keep stored password');
  expect(new Planner(seededRandom('limit'), ordinary, freshState, 3).prioritized(freshState, selected)).toBeUndefined();
  const plan = planChains([target, connect, edit, stop], ordinary, 'priority', 1, true);
  expect(plan.unreachable).toEqual([]);
  expect(plan.chains).toHaveLength(1);
  expect(plan.chains[0].ordinary.map(entry => entry.testCase)).toEqual(route);
});

test('equal-length priority routes maximize distinct selected coverage before breaking ties by rank', () => {
  const edge = (key: string, start: ChainCase['start'], dest: ChainCase['destination']): ChainCase => ({
    ...byKey('002-01/default'), key, start, destination: dest,
  });
  const high = edge('high', '001', '004');
  const unselected = edge('unselected', '004', '008');
  const low = edge('low', '001', '005');
  const lower = edge('lower', '005', '008');
  const target = edge('target', '008', '008');
  const planner = new Planner(seededRandom('coverage'), [high, unselected, low, lower], freshState);
  expect(planner.prioritized(freshState, [target, high, low, lower])).toEqual([low, lower, target]);
  expect(planner.prioritized(freshState, [target, high, low])).toEqual([high, unselected, target]);
  expect(planner.prioritized(freshState, [high, low, lower])).toEqual([high]);
});

test('priority starts fresh for the highest target before running a lower reachable case', () => {
  const first = byKey('001-02/without Test connection');
  const second = byKey('001-01/without Test connection');
  const third = { ...first, key: 'only-from-004', start: first.destination };
  const unreachable = { ...third, key: 'only-from-029', start: '029' as const };
  const plan = planChains([first, second, unreachable, third], [first, second], 'reset', 1, true);
  expect(plan.unreachable).toEqual([unreachable]);
  expect(plan.chains.map(chain => chain.ordinary.map(entry => entry.testCase))).toEqual([[first], [second], [first, third]]);
});

test('priority input selects only exact unique ordinary variants before launching a browser', () => {
  const original = process.env;
  try {
    const keys = ['003-01/after edit / keep stored password', '003-03/keep stored password'];
    process.env = { ...original, AIMAP_E2E_PRIORITY: JSON.stringify(keys), AIMAP_E2E_CASE: '001-05', AIMAP_E2E_WORKERS: '1' };
    delete process.env.AIMAP_E2E_REPLAY;
    delete process.env.AIMAP_E2E_GROUP;
    expect(prepareChains().targets.map(entry => entry.key)).toEqual(keys);
    for (const invalid of ['', 'null', '[]', '{}', '[123]', '["001-05"]', '["035-03/default"]', JSON.stringify([keys[0], keys[0]])]) {
      process.env.AIMAP_E2E_PRIORITY = invalid;
      expect(() => prepareChains()).toThrow('AIMAP_E2E_PRIORITY');
    }
    process.env.AIMAP_E2E_PRIORITY = JSON.stringify(keys);
    for (const [key, value] of Object.entries({ AIMAP_E2E_GROUP: 'scale', AIMAP_E2E_REPLAY: 'unused', AIMAP_E2E_WORKERS: '2' })) {
      process.env[key] = value;
      expect(() => prepareChains()).toThrow();
      delete process.env[key];
    }
  } finally {
    process.env = original;
  }
});

test('an ordered ordinary inventory plans every variant with valid histories and reproducible ties', () => {
  const plan = planChains(ordinary, ordinary, 'inventory', 1, true);
  expect(plan.unreachable).toEqual([]);
  expect(plan).toEqual(planChains(ordinary, ordinary, 'inventory', 1, true));
  const covered = new Set<string>();
  for (const chain of plan.chains) {
    const route = chain.ordinary.map(entry => entry.testCase);
    follow(freshState, route);
    for (const entry of route) covered.add(entry.key);
  }
  expect(covered).toEqual(new Set(ordinary.map(entry => entry.key)));
});

test('external deployments cannot plan, explicitly select or replay managed-only cases', ({}, testInfo) => {
  const original = process.env;
  const replay = testInfo.outputPath('managed-replay.json');
  const key = '013-12/default';
  try {
    process.env = { AIMAP_BASE_URL: 'http://localhost:8080/', AIMAP_E2E_SEED: 'external-storage' };
    const prepared = prepareChains();
    expect(prepared.targets.map(entry => entry.key)).not.toContain(key);
    const planned = prepared.plan!.chains.flatMap(chain => [...chain.ordinary, ...chain.scale]);
    expect(planned.map(entry => entry.testCase.key)).not.toContain(key);

    process.env.AIMAP_E2E_CASE = '013-12';
    expect(() => prepareChains()).toThrow('TC 013-12 requires a runner-managed deployment');
    delete process.env.AIMAP_E2E_CASE;
    process.env.AIMAP_E2E_PRIORITY = JSON.stringify([key]);
    expect(() => prepareChains()).toThrow('TC 013-12 requires a runner-managed deployment');
    delete process.env.AIMAP_E2E_PRIORITY;

    writeFileSync(replay, JSON.stringify({
      version: 1, seed: 'managed', chains: [{ number: 1, verifiedClean: true, cases: [
        { id: '013-12', variant: 'default', status: 'passed' },
      ] }],
    }));
    process.env.AIMAP_E2E_REPLAY = replay;
    expect(() => prepareChains()).toThrow('TC 013-12 requires a runner-managed deployment');
  } finally {
    process.env = original;
  }
});

test('coverage requires an isolated exact ordinary case and a fresh absolute profile', ({}, testInfo) => {
  const original = process.env;
  const env = {
    AIMAP_FALLOW_PROFILE: testInfo.outputPath('target.profraw'),
    AIMAP_E2E_BACKEND_BIN: '/example/aimap',
    AIMAP_E2E_CASE: '002-02/default',
  };
  try {
    process.env = { ...env };
    expect(prepareChains().targets.map(entry => entry.key)).toEqual(['002-02/default']);
    for (const overrides of [
      { AIMAP_FALLOW_PROFILE: 'relative.profraw' }, { AIMAP_FALLOW_PROFILE: '/example/profile' },
      { AIMAP_E2E_CASE: '002-02' }, { AIMAP_E2E_CASE: '035-03/default' },
      { AIMAP_E2E_CASE: '002-02/default,001-05/Username' }, { AIMAP_E2E_BACKEND_BIN: '' },
      { AIMAP_E2E_REPLAY: 'replay.json' }, { AIMAP_E2E_WORKERS: '2' }, { AIMAP_BASE_URL: 'http://localhost' },
      { AIMAP_E2E_PRIORITY: '["002-02/default"]' }, { AIMAP_FALLOW_ACTIVE_FILE: '/example/record' },
    ]) {
      process.env = { ...env, ...overrides };
      expect(() => prepareChains()).toThrow();
    }
    process.env = { ...env };
    writeFileSync(env.AIMAP_FALLOW_PROFILE, 'previous snapshot');
    expect(() => prepareChains()).toThrow('new absolute .profraw');
  } finally {
    process.env = original;
  }
});
