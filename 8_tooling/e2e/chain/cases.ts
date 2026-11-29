import type { Page, TestInfo } from '@playwright/test';
import type { DeciderFixture } from '../fixtures/ai/decider';
import type { ConnectionScenario } from '../support/connections';
import type { LiveChain } from './live-chain';
import { specifications, type CaseId, type SpecStep, type StateId } from './specifications';

type SortingFailure = 'cannot-answer' | 'unavailable' | 'invalid-true-probability' | 'move' | 'read';
export type PasswordEdit = 'keep stored password' | 'replace stored password';

export type RouteState = {
  id: StateId;
  textRule?: string;
  failure?: SortingFailure;
  initialUnreadPair?: true;
  failureSource?: 'arrival' | 'opted-in-save';
  passwordEdit?: PasswordEdit | 'none';
  reordered?: true;
  tls?: true;
};
type StateDetails = { [Key in Exclude<keyof RouteState, 'id'>]?: RouteState[Key] | null };

type CaseContext = {
  chain: LiveChain;
  scenario: ConnectionScenario;
  page: Page;
  ai: DeciderFixture;
  testInfo: TestInfo;
  step(number: number): void;
  skip(number: number): void;
};

type CaseDefinition = {
  variant?: string;
  requires?: StateDetails;
  produces?: StateDetails;
  timeout?: number;
  managedOnly?: boolean;
};

export type ChainCase = Required<Pick<CaseDefinition, 'variant' | 'timeout'>> & Omit<CaseDefinition, 'variant' | 'timeout'> & {
  id: CaseId;
  title: string;
  key: string;
  start: StateId;
  destination: StateId;
  steps: SpecStep[];
  requiredNext?: CaseId;
  scale: boolean;
  run(context: CaseContext): Promise<void>;
};

const scaleIds = new Set<CaseId>(['013-09', '013-10', '017-08', '035-03']);
const registered: ChainCase[] = [];

export function chainCase(
  id: CaseId, destination: StateId, definition: CaseDefinition, run: ChainCase['run'],
) {
  const spec = specifications.get(id);
  if (!spec) throw new Error(`TC ${id} lacks a Markdown specification`);
  const variant = definition.variant ?? 'default';
  registered.push({
    ...spec, ...definition, variant, key: `${id}/${variant}`, destination,
    start: id.substring(0, 3) as StateId, scale: scaleIds.has(id),
    timeout: definition.timeout ?? 60_000, run,
  });
}

export function registeredCases() {
  const missing = [...specifications.keys()].filter(id => !registered.some(testCase => testCase.id === id));
  if (missing.length) throw new Error(`Unimplemented cases: ${missing.join(', ')}`);
  if (new Set(registered.map(testCase => testCase.key)).size !== registered.length) {
    throw new Error('Duplicate chain case variant');
  }
  for (const { id, requiredNext } of specifications.values()) {
    if (!requiredNext) continue;
    if (!scaleIds.has(id) && scaleIds.has(requiredNext)) {
      throw new Error(`Ordinary TC ${id} requires scale TC ${requiredNext} as its next case`);
    }
    if (!registered.some(entry => entry.id === id && requiredNext.startsWith(`${entry.destination}-`))) {
      throw new Error(`No variant of TC ${id} reaches the starting state of required next case TC ${requiredNext}`);
    }
  }
  return registered;
}

export function eligible(state: RouteState, testCase: ChainCase) {
  return state.id === testCase.start && Object.entries(testCase.requires ?? {}).every(
    ([key, value]) => (state[key as keyof StateDetails] ?? null) === value,
  );
}

export function destination(state: RouteState, testCase: ChainCase): RouteState {
  const details = { ...state, ...testCase.produces };
  const id = testCase.destination;
  const next: RouteState = { id };
  if (id !== '001' && details.tls) next.tls = details.tls;
  if (id === '013' || id === '034' || id === '036') {
    if (!details.textRule) throw new Error(`TC ${testCase.id} did not declare the resulting text move rule`);
    next.textRule = details.textRule;
  }
  if (id === '028' || id === '029') {
    if (!details.failure || !details.failureSource) throw new Error(`TC ${testCase.id} did not declare the resulting failure history`);
    next.failure = details.failure;
    next.failureSource = details.failureSource;
  }
  if (id === '008' && details.initialUnreadPair) next.initialUnreadPair = true;
  if (id === '003') next.passwordEdit = details.passwordEdit ?? 'none';
  if (id === '021' && details.reordered) next.reordered = true;
  return next;
}
