import { createHash } from 'node:crypto';
import { destination, eligible, type ChainCase, type RouteState } from './cases';
import type { CaseId, StateId } from './specifications';

export const freshState: RouteState = { id: '001' };
export const routeLimit = 16;

export type Phase = 'ordinary' | 'scale';
export type PlannedCase = { testCase: ChainCase; role: 'target' | 'prerequisite' | 'successor' };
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

function coversMore(ranks: number[], previous: number[]) {
  if (ranks.length !== previous.length) return ranks.length > previous.length;
  const difference = ranks.findIndex((rank, index) => rank !== previous[index]);
  return difference >= 0 && ranks[difference] < previous[difference];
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
      if (!best || coversMore(ranks, bestRanks)) {
        best = [...path, target];
        bestRanks = ranks;
      }
    };
    consider(start);
    return best;
  }

  minimumCases(target: ChainCase) {
    const starts = [...this.states.values()].filter(state => eligible(state, target)).map(stateKey);
    const distance = new Map(starts.map(key => [key, 1]));
    for (const key of starts) {
      for (const producer of this.producers.get(key) ?? []) {
        const from = stateKey(producer.state);
        if (distance.has(from)) continue;
        distance.set(from, distance.get(key)! + 1);
        starts.push(from);
      }
    }
    return distance;
  }

  hasCompatiblePair(sources: readonly ChainCase[], successors: readonly ChainCase[]) {
    for (const state of this.states.values()) {
      for (const source of sources) {
        if (!eligible(state, source)) continue;
        const next = destination(state, source);
        if (successors.some(successor => eligible(next, successor))) return true;
      }
    }
    return false;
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

type RequiredNextOptions = {
  successors?: readonly ChainCase[];
  satisfied?: ReadonlySet<CaseId>;
};
type PlannedRoute = { cases: ChainCase[]; targetIndex: number };
type RouteSearch = {
  outstanding: ReadonlySet<string>;
  ranked?: readonly string[];
  distance?: ReadonlyMap<string, number>;
  canSatisfy?: (entry: ChainCase) => boolean;
  immediate?: ChainCase;
};
type SearchPath = {
  state: RouteState;
  satisfied: ReadonlySet<CaseId>;
  pending?: CaseId;
  cases: ChainCase[];
  targetIndex?: number;
};

function indexCases<Key>(entries: readonly ChainCase[], keyOf: (entry: ChainCase) => Key) {
  const index = new Map<Key, ChainCase[]>();
  for (const entry of entries) {
    const key = keyOf(entry);
    const variants = index.get(key) ?? [];
    variants.push(entry);
    index.set(key, variants);
  }
  return index;
}

class RequiredNextPlanner {
  private readonly byStart: Map<StateId, ChainCase[]>;
  private readonly successors: Map<CaseId, ChainCase[]>;
  private readonly variants: Map<CaseId, ChainCase[]>;
  private readonly relaxed: ChainCase[];

  constructor(
    private readonly random: () => number,
    prerequisites: readonly ChainCase[],
    successors: readonly ChainCase[],
    private readonly satisfied: ReadonlySet<CaseId>,
  ) {
    this.byStart = indexCases(prerequisites, entry => entry.start);
    this.successors = indexCases(successors, entry => entry.id);
    this.relaxed = [...new Set([...prerequisites, ...successors])];
    this.variants = indexCases(this.relaxed, entry => entry.id);
  }

  next(current: RouteState, targets: readonly ChainCase[], prioritized: boolean): PlannedRoute | undefined {
    const choices = prioritized ? targets.slice(0, 1) : shuffled(targets, this.random);
    const ranked = prioritized ? targets.map(entry => entry.key) : undefined;
    const outstanding = new Set(targets.map(entry => entry.key));
    for (const target of choices) {
      const route = this.route(current, target, { outstanding, ranked });
      if (!route) continue;
      if (!prioritized) {
        for (const source of choices) {
          if (source.key === target.key) continue;
          if (source.requiredNext !== target.id || this.satisfied.has(source.id) || !eligible(current, source)) continue;
          const paired = this.route(current, source, { outstanding, immediate: target });
          if (paired) return paired;
        }
      }
      return route;
    }

    let relaxed: Planner | undefined;
    const graph = () => relaxed ??= new Planner(this.random, [...new Set([...this.relaxed, ...targets])], current);
    for (const target of choices) {
      const canSatisfy = this.obligations(target, graph);
      if (!canSatisfy(target)) continue;
      const route = this.route(current, target, { outstanding, ranked, distance: graph().minimumCases(target), canSatisfy });
      if (route) return route;
    }
  }

  private obligations(target: ChainCase, graph: () => Planner) {
    const possible = new Map<CaseId, boolean>();
    return (initial: ChainCase) => {
      const checked = new Set<CaseId>();
      let source: ChainCase | undefined = initial;
      let result = true;
      while (source?.requiredNext && !this.satisfied.has(source.id) && !checked.has(source.id)) {
        const cached = possible.get(source.id);
        if (cached !== undefined) {
          result = cached;
          break;
        }
        const requirement = source.requiredNext;
        const successors = this.successors.get(requirement) ?? [];
        const candidates = requirement === target.id ? [...successors, target] : successors;
        const variants = [...(this.variants.get(source.id) ?? []), source];
        if (source.id === target.id) variants.push(target);
        // A different source variant may have satisfied this requirement earlier
        // in the route. Check each pair across all relaxed reachable states.
        if (variants.some(entry => entry.requiredNext !== requirement)) break;
        checked.add(source.id);
        if (!variants.some(entry => candidates.some(next => next.start === entry.destination))
          || !graph().hasCompatiblePair(variants, candidates)) {
          result = false;
          break;
        }
        source = candidates[0];
      }
      for (const id of checked) possible.set(id, result);
      return result;
    };
  }

  private advance(path: SearchPath, entry: ChainCase, isTarget: boolean): SearchPath | undefined {
    if ((path.pending && path.pending !== entry.id) || !eligible(path.state, entry)) return undefined;
    const pending = this.satisfied.has(entry.id) || path.satisfied.has(entry.id) ? undefined : entry.requiredNext;
    const state = destination(path.state, entry);
    if (!isTarget && !path.pending && !pending && stateKey(state) === stateKey(path.state)) return undefined;
    return {
      state, pending, cases: [...path.cases, entry],
      satisfied: pending ? new Set([...path.satisfied, entry.id]) : path.satisfied,
      targetIndex: isTarget ? path.cases.length : path.targetIndex,
    };
  }

  private route(current: RouteState, target: ChainCase, { outstanding, ranked, distance, canSatisfy, immediate }: RouteSearch) {
    const initial: SearchPath = { state: current, satisfied: new Set(), cases: [] };
    const first = distance ? initial : this.advance(initial, target, true);
    if (!first) return undefined;

    const minimum = (path: SearchPath) => path.targetIndex === undefined
      ? distance?.get(stateKey(path.state)) ?? Infinity : Number(Boolean(path.pending));
    // Iterative deepening keeps only the current search branch and a bounded
    // cache of proven dead ends. The search continues when the cache is full.
    const deadEnds = new Map<string, number>();
    for (let length = first.cases.length + minimum(first); length <= routeLimit; length++) {
      let best: PlannedRoute | undefined;
      let bestRanks: number[] = [];
      const visit = (path: SearchPath, remaining: number): boolean => {
        if (minimum(path) > remaining) return false;
        if (path.targetIndex !== undefined && !path.pending) {
          const keys = new Set(path.cases.map(entry => entry.key));
          const ranks = ranked?.flatMap((key, rank) => keys.has(key) ? [rank] : []) ?? [];
          if (!best || coversMore(ranks, bestRanks)) {
            best = { cases: path.cases, targetIndex: path.targetIndex };
            bestRanks = ranks;
          }
          return true;
        }

        const key = JSON.stringify([path.state, path.pending, [...path.satisfied].sort(), path.targetIndex !== undefined]);
        const previous = deadEnds.get(key);
        if (previous !== undefined && previous >= remaining) return false;
        const available = path.pending ? this.successors.get(path.pending) : this.byStart.get(path.state.id);
        const entries = path.targetIndex === undefined
          ? [target, ...(available ?? []).filter(entry => entry.key !== target.key)] : available ?? [];
        let choices = immediate && path.cases.length === 1 ? [immediate] : entries;
        if (!ranked) {
          choices = shuffled(choices, this.random);
          if (path.pending) choices.sort((a, b) => Number(outstanding.has(b.key)) - Number(outstanding.has(a.key)));
        }
        let found = false;
        for (const entry of choices) {
          const next = this.advance(path, entry, path.targetIndex === undefined && entry.key === target.key);
          if (!next || (next.pending && canSatisfy && !canSatisfy(entry))) continue;
          if (!visit(next, remaining - 1)) continue;
          if (!ranked) return true;
          found = true;
        }
        if (!found && (previous !== undefined || deadEnds.size < 4096)) deadEnds.set(key, remaining);
        return found;
      };
      if (visit(first, length - first.cases.length)) return best;
    }
  }
}

export function planChains(
  targets: readonly ChainCase[], prerequisites: readonly ChainCase[], seed: string, firstNumber = 1, prioritized = false,
  options: RequiredNextOptions = {},
) {
  const random = seededRandom(seed);
  const chains: PlannedChain[] = [];
  const unreachable: ChainCase[] = [];
  const planned = new Set<string>();
  const satisfied = new Set(options.satisfied);
  let chain: PlannedChain | undefined;
  let state = freshState;

  for (const phase of ['ordinary', 'scale'] as const) {
    const successors = (options.successors ?? [...new Set([...prerequisites, ...targets])])
      .filter(testCase => phase === 'scale' || !testCase.scale);
    while (true) {
      const remaining = targets.filter(target => target.scale === (phase === 'scale') && !planned.has(target.key));
      if (!remaining.length) break;

      let route: PlannedRoute | undefined;
      if ([...prerequisites, ...remaining].some(entry => entry.requiredNext && !satisfied.has(entry.id))) {
        route = new RequiredNextPlanner(random, prerequisites, successors, satisfied).next(state, remaining, prioritized);
      } else {
        const planner = new Planner(random, prerequisites, state);
        const cases = prioritized ? planner.prioritized(state, remaining) : planner.next(state, remaining);
        if (cases) route = { cases, targetIndex: cases.length - 1 };
      }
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
      let successorDue = false;
      for (const [index, testCase] of route.cases.entries()) {
        const role = index === route.targetIndex ? 'target' : successorDue ? 'successor' : 'prerequisite';
        chain[phase].push({ testCase, role });
        planned.add(testCase.key);
        successorDue = Boolean(testCase.requiredNext && !satisfied.has(testCase.id));
        if (successorDue) satisfied.add(testCase.id);
        state = destination(state, testCase);
      }
    }
  }

  return { chains, unreachable };
}
