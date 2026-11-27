import { expect, test } from '@playwright/test';
import '../cases';
import { registeredCases, type ChainCase } from '../chain/cases';
import { planChains, routeLimit, type PlannedChain } from '../chain/planner';
import { requiredNextCase, type CaseId } from '../chain/specifications';

function edge(id: CaseId, destination: ChainCase['destination'], details: Partial<ChainCase> = {}): ChainCase {
  const variant = details.variant ?? 'default';
  return {
    id, start: id.slice(0, 3) as ChainCase['start'], destination, variant, key: `${id}/${variant}`,
    title: id, steps: [], timeout: 0, scale: false, run: async () => {}, ...details,
  };
}

function order(chains: readonly PlannedChain[], phase: 'ordinary' | 'scale' = 'ordinary') {
  return chains.map(chain => chain[phase].map(({ testCase }) => testCase));
}

test('reads the optional successor ID from a source Markdown case', () => {
  const body = '\n**Use case**: [Start a connection](example.md)\n\n1. Start it.\n';
  const declaration = '**Required next case**: TC 004-90';
  expect(requiredNextCase(body, '001-90', 'test.md')).toBeUndefined();
  expect(requiredNextCase(`${body}\n${declaration}\n`, '001-90', 'test.md')).toBe('004-90');
  for (const invalid of ['**Required next case**: 004-90/default', `${declaration}\n${declaration}`]) {
    expect(() => requiredNextCase(`${body}\n${invalid}\n`, '001-90', 'test.md')).toThrow('TC 001-90');
  }
});

test('chooses a compatible successor and credits it once across the source input variants', () => {
  const keep = edge('001-90', '003', {
    variant: 'keep', produces: { passwordEdit: 'keep stored password' }, requiredNext: '003-90',
  });
  const replace = edge('001-90', '003', {
    variant: 'replace', produces: { passwordEdit: 'replace stored password' }, requiredNext: '003-90',
  });
  const matching = edge('003-90', '001', { variant: 'keep', requires: { passwordEdit: 'keep stored password' } });
  const incompatible = edge('003-90', '001', { variant: 'replace', requires: { passwordEdit: 'replace stored password' } });

  const plan = planChains([keep, replace, matching], [], 'variants', 1, true, { successors: [incompatible, matching] });
  expect(plan.unreachable).toEqual([]);
  expect(order(plan.chains)).toEqual([[keep, matching, replace]]);
  expect(plan.chains[0].ordinary.map(entry => entry.role)).toEqual(['target', 'successor', 'target']);
});

test('requires adjacency for a prerequisite on its first insertion across whole chains', () => {
  const source = edge('001-90', '004', { requiredNext: '004-90' });
  const successor = edge('004-90', '008');
  const first = edge('008-90', '008');
  const second = edge('004-91', '004');
  const plan = (prioritized: boolean) => planChains([first, second], [source], 'first', 7, prioritized, { successors: [successor] });

  for (const prioritized of [false, true]) {
    const result = plan(prioritized);
    expect(result).toEqual(plan(prioritized));
    expect(result.unreachable).toEqual([]);
    expect(result.chains.map(chain => chain.number)).toEqual([7, 8]);
    expect(order(result.chains)).toEqual([[source, successor, first], [source, second]]);
  }
});

test('finds a different route when the immediate successor is incompatible with the direct target', () => {
  const open = edge('001-90', '003');
  const edit = edge('003-91', '003', { produces: { passwordEdit: 'keep stored password' } });
  const source = edge('003-90', '003', { requiredNext: '003-92' });
  const successor = edge('003-92', '001', { requires: { passwordEdit: 'keep stored password' } });
  const plan = planChains([open, source], [open, edit], 'compatible', 1, true, { successors: [successor] });
  expect(order(plan.chains)).toEqual([[open, edit, source, successor]]);
});

test('can satisfy a source requirement through another source variant before reaching the selected one', () => {
  const first = edge('001-90', '004', { variant: 'other', requiredNext: '004-90' });
  const selected = edge('001-90', '005', { variant: 'selected', requiredNext: '004-90' });
  const successor = edge('004-90', '001');
  for (const prioritized of [false, true]) {
    const plan = planChains([selected], [first, selected, successor], 'alternative', 1, prioritized);
    expect(order(plan.chains)).toEqual([[first, successor, selected]]);
  }
});

test('allows a transitive obligation to have been satisfied earlier by a compatible history', () => {
  const source = edge('001-90', '004', { requiredNext: '004-90' });
  const open = edge('001-91', '004', { produces: { tls: true } });
  const successor = edge('004-90', '008', { requires: { tls: null }, requiredNext: '008-90' });
  const trusted = edge('004-90', '008', { variant: 'TLS', requires: { tls: true }, requiredNext: '008-90' });
  const followUp = edge('008-90', '001', { requires: { tls: true } });
  const catalog = [source, open, successor, trusted, followUp];

  for (const prioritized of [false, true]) {
    const plan = planChains([source], catalog, 'transitive history', 1, prioritized);
    expect(order(plan.chains)).toEqual([[open, trusted, followUp, source, successor]]);
    const satisfied = planChains([source], catalog, 'transitive history', 1, prioritized, { satisfied: new Set([successor.id]) });
    expect(order(satisfied.chains)).toEqual([[source, successor]]);
  }
});

test('keeps transitive states that are produced only by executing the selected target', () => {
  const open = edge('001-90', '004');
  const target = edge('004-90', '008', { requiredNext: '008-90' });
  const successor = edge('008-90', '009', { requiredNext: '009-90' });
  const followUp = edge('009-90', '005');
  for (const prioritized of [false, true]) {
    const plan = planChains([target], [open], 'selected target state', 1, prioritized, { successors: [successor, followUp] });
    expect(order(plan.chains)).toEqual([[open, target, successor, followUp]]);
  }
});

test('uses ordered coverage to choose among equally short eligible successors', () => {
  const source = edge('001-90', '004', { requiredNext: '004-90' });
  const first = edge('004-90', '004', { variant: 'first' });
  const second = edge('004-90', '004', { variant: 'second' });
  const plan = planChains([source, second, first], [], 'ranked', 1, true, { successors: [first, second] });
  expect(order(plan.chains)).toEqual([[source, second, first]]);
  expect(plan.chains[0].ordinary.map(entry => entry.role)).toEqual(['target', 'successor', 'target']);
});

test('pairs eligible uncovered sources with an already eligible chosen successor across seeds', () => {
  const source = edge('001-90', '001', { requiredNext: '001-91' });
  const successor = edge('001-91', '001');
  const unrelated = edge('001-92', '001');
  const all = [source, successor, unrelated];
  const orders = new Set();
  for (let seed = 0; seed < 64; seed++) {
    const plan = planChains(all, all, String(seed));
    const [route] = order(plan.chains);
    expect(route).toHaveLength(all.length);
    expect(route[route.indexOf(source) + 1]).toBe(successor);
    orders.add(route.map(entry => entry.key).join(','));
  }
  expect(orders.size).toBe(2);
  const prioritized = planChains([successor, source], all, 'priority still runs successor first', 1, true);
  expect(order(prioritized.chains)).toEqual([[successor, source, successor]]);
});

test('prefers an outstanding compatible successor variant to an earlier pass across seeds', () => {
  const source = edge('004-90', '001', { requiredNext: '001-91' });
  const first = edge('001-91', '004', { variant: 'first' });
  const second = edge('001-91', '004', { variant: 'second' });
  const unselected = edge('001-91', '004', { variant: 'unselected' });
  const all = [source, first, second, unselected];
  for (let seed = 0; seed < 64; seed++) {
    const plan = planChains([source, first, second], all, String(seed));
    const [route] = order(plan.chains);
    expect(route).toHaveLength(3);
    expect(route[1]).toBe(source);
    expect(new Set([route[0], route[2]])).toEqual(new Set([first, second]));
  }
});

test('keeps the selected target role when a target is both required and followed by another required case', () => {
  const source = edge('001-90', '004', { requiredNext: '004-90' });
  const target = edge('004-90', '008', { requiredNext: '008-90' });
  const successor = edge('008-90', '001');
  const plan = planChains([target], [source], 'target role', 1, false, { successors: [successor] });
  expect(order(plan.chains)).toEqual([[source, target, successor]]);
  expect(plan.chains[0].ordinary.map(entry => entry.role)).toEqual(['prerequisite', 'target', 'successor']);
});

test('revisits the same state after a pair to use its source again without a successor', () => {
  const source = edge('001-90', '004', { requiredNext: '004-90' });
  const successor = edge('004-90', '001');
  const target = edge('004-91', '004');
  const options = { successors: [successor] };
  for (const prioritized of [false, true]) {
    const plan = planChains([target], [source], 'same state', 1, prioritized, options);
    expect(order(plan.chains)).toEqual([[source, successor, source, target]]);
    expect(plan.chains[0].ordinary.map(entry => entry.role)).toEqual(['prerequisite', 'successor', 'prerequisite', 'target']);
  }
});

test('finishes transitive requirements once per case ID and includes them in the route limit', () => {
  const first = edge('001-90', '001', { requiredNext: '001-91' });
  const second = edge('001-91', '001', { requiredNext: '001-90' });
  expect(order(planChains([first], [], 'cycle', 1, true, { successors: [first, second] }).chains))
    .toEqual([[first, second, first]]);

  const chain = Array.from({ length: routeLimit }, (_, index) => {
    const last = index === routeLimit - 1;
    return edge(`001-${20 + index}`, '001', last ? {} : { requiredNext: `001-${21 + index}` });
  });
  for (const prioritized of [false, true]) {
    const valid = planChains([chain[0]], [], 'bounded', 1, prioritized, { successors: chain });
    expect(order(valid.chains)).toEqual([chain]);
    const extended = [...chain.slice(0, -1), { ...chain.at(-1)!, requiredNext: '001-99' as const }, edge('001-99', '001')];
    const invalid = planChains([chain[0]], [], 'bounded', 1, prioritized, { successors: extended });
    expect(invalid.chains).toEqual([]);
    expect(invalid.unreachable).toEqual([chain[0]]);
  }
});

test('uses previously satisfied pairs in recovery and does not bypass a missing successor', () => {
  const source = edge('001-90', '004', { requiredNext: '004-90' });
  const target = edge('004-91', '004');
  const unused = edge('004-90', '004', { variant: 'incompatible', requires: { tls: true } });
  const options = { successors: [unused] };

  const blocked = planChains([target], [source], 'recovery', 10, false, options);
  expect(blocked.chains).toEqual([]);
  expect(blocked.unreachable).toEqual([target]);
  const satisfied = planChains([target], [source], 'recovery', 10, false, { ...options, satisfied: new Set([source.id]) });
  expect(order(satisfied.chains)).toEqual([[source, target]]);
});

test('schedules an unselected scale or ordinary successor of a scale target in the scale phase', () => {
  const ordinary = edge('001-92', '001');
  const source = edge('001-90', '001', { requiredNext: '001-91', scale: true });
  const successor = edge('001-91', '001', { requiredNext: ordinary.id, scale: true });
  const plan = planChains([source], [ordinary], 'scale', 1, false, { successors: [successor, ordinary] });
  expect(order(plan.chains)).toEqual([[]]);
  expect(order(plan.chains, 'scale')).toEqual([[source, successor, ordinary]]);
});

test('rejects incompatible destinations or successor histories in a large catalog', () => {
  const ordinary = registeredCases().filter(entry => !entry.scale);
  const candidates = ordinary.filter(entry => entry.start === entry.destination);
  const sourceIds = new Set([...new Set(candidates.map(entry => entry.id))].slice(0, 32));
  const target = { ...ordinary.find(entry => entry.key === '001-07/default')!, requiredNext: '001-10' as const };
  const catalog = ordinary.map(entry => {
    if (entry.id === target.id) return target;
    if (!sourceIds.has(entry.id)) return entry;
    return { ...entry, requiredNext: entry.id };
  });
  expect(sourceIds.size).toBe(32);
  for (const prioritized of [false, true]) {
    const plan = planChains([target], catalog, 'blocked', 1, prioritized);
    expect(plan.chains).toEqual([]);
    expect(plan.unreachable).toEqual([target]);

    const wrongHistory = { ...target, requiredNext: '008-03' as const, produces: { tls: null } };
    const mismatched = catalog.map(entry => {
      if (entry.id === target.id) return wrongHistory;
      if (entry.id === wrongHistory.requiredNext) return { ...entry, requires: { tls: true as const } };
      return entry;
    });
    const historyPlan = planChains([wrongHistory], mismatched, 'blocked', 1, prioritized);
    expect(historyPlan.chains).toEqual([]);
    expect(historyPlan.unreachable).toEqual([wrongHistory]);
  }
});

test('reaches a long valid route even with many available required pairs', () => {
  const options = Array.from({ length: 32 }, (_, index) => {
    const id = `001-${30 + index}` as const;
    return edge(id, '001', { requiredNext: id });
  });
  const states = ['001', '004', '005', '007', '008', '009', '010', '011', '012', '014', '015', '016', '017', '018', '019'] as const;
  const route = states.slice(0, -1).map((start, index) => edge(`${start}-90`, states[index + 1]));
  const target = edge('019-90', '019', { requiredNext: '019-91' });
  const successor = edge('019-91', '019');
  for (const prioritized of [false, true]) {
    const plan = planChains([target], [...options, ...route, successor], 'large reachable', 1, prioritized);
    expect(order(plan.chains)).toEqual([[...route, target, successor]]);
    expect(plan.unreachable).toEqual([]);
  }
});

test('prunes a transitively incompatible history in a large catalog', () => {
  const ordinary = registeredCases().filter(entry => !entry.scale);
  const candidates = ordinary.filter(entry => entry.start === entry.destination);
  const sourceIds = new Set([...new Set(candidates.map(entry => entry.id))].slice(0, 32));
  const target = { ...ordinary.find(entry => entry.key === '001-07/default')!, requiredNext: '008-03' as const };
  const catalog = ordinary.map(entry => {
    if (entry.id === target.id) return target;
    if (entry.id === target.requiredNext) return { ...entry, requiredNext: '013-02' as const };
    if (entry.id === '013-02') return { ...entry, requires: { textRule: 'incompatible rule history' } };
    return sourceIds.has(entry.id) ? { ...entry, requiredNext: entry.id } : entry;
  });
  for (const prioritized of [false, true]) {
    const plan = planChains([target], catalog, 'blocked transitively', 1, prioritized);
    expect(plan.chains).toEqual([]);
    expect(plan.unreachable).toEqual([target]);
  }
});
