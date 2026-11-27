import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDeepStrictEqual, stripVTControlCharacters } from 'node:util';
import type { RouteState } from './cases';
import type { FixtureEvent, LiveChain } from './live-chain';
import type { Phase, PlannedCase } from './planner';
import type { SpecStep } from './specifications';

type CaseOutcome = 'passed' | 'failed';
export type Coverage = {
  id: string;
  variant: string;
  status: CaseOutcome | 'unexecuted';
  attempts: number;
  reason?: string;
};
type StepOutcome = 'unexecuted' | 'running' | 'passed' | 'skipped' | 'failed';
type CaseStep = SpecStep & { status: StepOutcome };

export type CaseTrace = {
  id: string;
  variant: string;
  role: PlannedCase['role'] | 'replay';
  start: RouteState;
  intendedDestination: RouteState;
  destination?: RouteState;
  steps: CaseStep[];
  fixtures: FixtureEvent[];
  before: ReturnType<LiveChain['connections']>;
  after?: ReturnType<LiveChain['connections']>;
  status: 'running' | CaseOutcome;
  failingStep?: number;
  failureKind?: 'assertion' | 'infrastructure' | 'timeout';
  error?: string;
  routeNotExecuted?: string[];
  phase?: Phase | 'replay';
  startedAtMs?: number;
  endedAtMs?: number;
};
export type ChainTrace = {
  number: number;
  cases: CaseTrace[];
  verifiedClean: boolean;
  error?: string;
  plan?: Record<Phase, { key: string; role: PlannedCase['role'] }[]>;
  recovery?: true;
  notExecuted?: string[];
  appPort?: number;
  deciderPort?: number;
  startedAtMs?: number;
  endedAtMs?: number;
};
export type RunReport = {
  version: 1;
  seed: string;
  group: 'all' | 'ordinary' | 'scale';
  workers?: number;
  coverage: Coverage[];
  chains: ChainTrace[];
  errors: string[];
  replay?: { path: string; chain: number; result?: string };
};

function fixtureInputs(entry: Pick<CaseTrace, 'fixtures'>, history: readonly Pick<CaseTrace, 'fixtures'>[]) {
  const ports = new Map<number, string>();
  const normalize = (events: FixtureEvent[]) => events.flatMap((event) => {
    const { command, port } = event.input;
    if (command === 'listening') {
      if (typeof port === 'number') ports.set(port, event.fixture);
      return [];
    }
    const owner = command === 'start' && typeof port === 'number' ? ports.get(port) : undefined;
    return [owner ? { ...event, input: { ...event.input, port: { fixture: owner } } } : event];
  });
  for (const { fixtures } of history) normalize(fixtures);
  return normalize(entry.fixtures);
}

export function replayFixtureInputsMatch(
  recorded: Pick<CaseTrace, 'fixtures' | 'status'>, actual: Pick<CaseTrace, 'fixtures' | 'status'>,
  recordedHistory: readonly Pick<CaseTrace, 'fixtures'>[] = [], actualHistory: readonly Pick<CaseTrace, 'fixtures'>[] = [],
) {
  // The commands leading up to a failure must match when both executions fail,
  // even within the same step.
  const expected = fixtureInputs(recorded, recordedHistory);
  const observed = fixtureInputs(actual, actualHistory);
  if (actual.status === recorded.status) return isDeepStrictEqual(expected, observed);
  if (recorded.status === 'failed') return isDeepStrictEqual(expected, observed.slice(0, expected.length));
  return isDeepStrictEqual(expected.slice(0, observed.length), observed);
}

export function errorDetails(error: unknown): string {
  if (error instanceof AggregateError) {
    return [error.message, ...error.errors.map(errorDetails)].join('\n');
  }
  return stripVTControlCharacters(error instanceof Error ? error.stack ?? error.message : String(error));
}

export function writeReport(path: string, report: RunReport) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  renameSync(temporary, path);
}
