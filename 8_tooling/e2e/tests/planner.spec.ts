import { expect, test } from '@playwright/test';
import '../cases';
import { destination, eligible, registeredCases, type ChainCase, type RouteState } from '../chain/cases';
import { freshState, planChains, Planner, seededRandom } from '../chain/planner';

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
  for (const failure of ['cannot-answer', 'unavailable', 'move']) {
    const target = byKey(`029-01/${failure}`);
    const planner = new Planner(seededRandom('failed-invoice'), ordinary, freshState);
    const route = planner.next(freshState, [target])!;
    const origin = failure === 'move' ? '023-02/default' : `023-01/${failure}`;
    expect(route.slice(-3).map(entry => entry.key)).toEqual([origin, '028-02/default', target.key]);
    expect(follow(freshState, route).at(-1)?.before.failure).toBe(failure);
  }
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

  const crossing = full.chains.filter(chain => chain.ordinary.length && chain.scale.length);
  expect(crossing).toHaveLength(1);
  const covered = new Set<string>();
  for (const chain of full.chains) {
    expect(chain.ordinary.some(entry => entry.testCase.scale)).toBe(false);
    const route = [...chain.ordinary, ...chain.scale].map(entry => entry.testCase);
    follow(freshState, route);
    for (const testCase of route) covered.add(testCase.key);
  }
  expect(covered).toEqual(new Set(cases.map(testCase => testCase.key)));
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
