import { createHash } from 'node:crypto';
import { destination, eligible, type ChainCase, type RouteState } from './cases';

export const freshState: RouteState = { id: '001' };
export const routeLimit = 16;

export type Phase = 'ordinary' | 'scale';
export type PlannedCase = { testCase: ChainCase; role: 'target' | 'prerequisite' };
export type PlannedChain = { number: number; ordinary: PlannedCase[]; scale: PlannedCase[] };

export function seededRandom(seed: string) {
  let state = createHash('sha256').update(seed).digest().readUInt32LE();
  if (state === 0) state = 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function shuffled<T>(values: readonly T[], random: () => number) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function stateKey(state: RouteState) {
  return JSON.stringify(state);
}

type Producer = { state: RouteState; testCase: ChainCase };
type Candidate = { state: RouteState; route: ChainCase[] };

export class Planner {
  private readonly states = new Map<string, RouteState>();
  private readonly producers = new Map<string, Producer[]>();

  constructor(
    private readonly random: () => number,
    prerequisites: readonly ChainCase[],
    current: RouteState,
    private readonly limit = routeLimit,
  ) {
    // The graph is finite: only the specified state IDs and compatibility details
    // participate. Include both launch points even if a failed case is now blocked.
    const pending = [freshState, current];
    for (const state of pending) {
      const key = stateKey(state);
      if (this.states.has(key)) continue;
      this.states.set(key, state);
      for (const testCase of prerequisites) {
        if (!eligible(state, testCase)) continue;
        const next = destination(state, testCase);
        const nextKey = stateKey(next);
        if (key === nextKey) continue;
        const producers = this.producers.get(nextKey) ?? [];
        producers.push({ state, testCase });
        this.producers.set(nextKey, producers);
        if (!this.states.has(nextKey)) pending.push(next);
      }
    }
  }

  next(current: RouteState, targets: readonly ChainCase[]) {
    const choices = shuffled(targets, this.random);
    const direct = choices.find(target => eligible(current, target));
    if (direct) return [direct];

    for (const target of choices) {
      const route = this.route(current, target);
      if (route) return route;
    }
    return undefined;
  }

  prioritized(current: RouteState, targets: readonly ChainCase[]) {
    const [target] = targets;
    if (eligible(current, target)) return [target];

    // Work backwards in layers, retaining all equally short ways forward.
    // A node includes its fixture and history requirements, even at the same state ID.
    const start = stateKey(current);
    let frontier = [...this.states.values()].filter(state => eligible(state, target)).map(stateKey);
    const visited = new Set(frontier);
    const forward = new Map<string, { key: string; testCase: ChainCase }[]>();
    for (let depth = 1; depth < this.limit && frontier.length && !visited.has(start); depth++) {
      const next = new Set<string>();
      for (const key of frontier) {
        for (const producer of this.producers.get(key) ?? []) {
          const from = stateKey(producer.state);
          if (visited.has(from)) continue;
          next.add(from);
          const edges = forward.get(from) ?? [];
          edges.push({ key, testCase: producer.testCase });
          forward.set(from, edges);
        }
      }
      frontier = [...next];
      for (const key of frontier) visited.add(key);
    }
    if (!visited.has(start)) return undefined;

    // Score complete shortest paths because a variant may appear on more than
    // one edge. Counting each occurrence could favor duplicate work.
    let best: ChainCase[] | undefined;
    let bestRanks: number[] = [];
    const path: ChainCase[] = [];
    const consider = (key: string) => {
      const edges = forward.get(key);
      if (edges) {
        for (const edge of edges) {
          path.push(edge.testCase);
          consider(edge.key);
          path.pop();
        }
        return;
      }
      const covered = new Set(path.map(entry => entry.key));
      const ranks = targets.flatMap((entry, rank) => covered.has(entry.key) ? [rank] : []);
      const difference = ranks.findIndex((rank, index) => rank !== bestRanks[index]);
      if (!best || ranks.length > bestRanks.length || (ranks.length === bestRanks.length
        && difference >= 0 && ranks[difference] < bestRanks[difference])) {
        best = [...path, target];
        bestRanks = ranks;
      }
    };
    consider(start);
    return best;
  }

  private route(current: RouteState, target: ChainCase) {
    const startKey = stateKey(current);
    const starts = [...this.states.values()].filter(state => eligible(state, target));
    const pending: Candidate[] = shuffled(starts, this.random).map(state => ({ state, route: [target] }));
    const visited = new Set<string>();
    for (const { state, route } of pending) {
      const key = stateKey(state);
      if (visited.has(key)) continue;
      if (key === startKey) return route;
      visited.add(key);
      if (route.length >= this.limit) continue;
      for (const producer of shuffled(this.producers.get(key) ?? [], this.random)) {
        if (!visited.has(stateKey(producer.state))) {
          pending.push({ state: producer.state, route: [producer.testCase, ...route] });
        }
      }
    }
    return undefined;
  }
}

export function planChains(
  targets: readonly ChainCase[], prerequisites: readonly ChainCase[], seed: string, firstNumber = 1, prioritized = false,
) {
  const random = seededRandom(seed);
  const chains: PlannedChain[] = [];
  const unreachable: ChainCase[] = [];
  const planned = new Set<string>();
  let chain: PlannedChain | undefined;
  let state = freshState;

  for (const phase of ['ordinary', 'scale'] as const) {
    while (true) {
      const remaining = targets.filter(target => target.scale === (phase === 'scale') && !planned.has(target.key));
      if (!remaining.length) break;

      const planner = new Planner(random, prerequisites, state);
      const route = prioritized ? planner.prioritized(state, remaining) : planner.next(state, remaining);
      if (!route) {
        if (chain) {
          state = freshState;
          chain = undefined;
          continue;
        }
        if (prioritized) {
          unreachable.push(remaining[0]);
          planned.add(remaining[0].key);
          continue;
        }
        unreachable.push(...remaining);
        break;
      }
      if (!chain) {
        chain = { number: firstNumber + chains.length, ordinary: [], scale: [] };
        chains.push(chain);
      }
      for (const [index, testCase] of route.entries()) {
        chain[phase].push({ testCase, role: index === route.length - 1 ? 'target' : 'prerequisite' });
        planned.add(testCase.key);
        state = destination(state, testCase);
      }
    }
  }

  return { chains, unreachable };
}
