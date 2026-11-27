import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { test, type Browser, type TestInfo } from '@playwright/test';
import '../cases';
import { destination, eligible, registeredCases, type ChainCase } from './cases';
import { chainConfig } from './config';
import { LiveChain } from './live-chain';
import { planChains, routeLimit, type Phase, type PlannedChain } from './planner';
import { runPool } from './pool';
import type { CaseId } from './specifications';
import {
  errorDetails, replayFixtureInputsMatch, writeReport, type CaseTrace, type ChainTrace, type Coverage, type RunReport,
} from './report';

const cases = registeredCases();
const byKey = new Map(cases.map(testCase => [testCase.key, testCase]));

function selection(group: RunReport['group'], available: readonly ChainCase[], exactScaleKey?: string) {
  const selectors = exactScaleKey === undefined
    ? process.env.AIMAP_E2E_CASE?.split(',').map(value => value.trim()) : [exactScaleKey];
  const groupCases = cases.filter(testCase => group === 'all' || testCase.scale === (group === 'scale'));
  if (!selectors) return groupCases.filter(testCase => available.includes(testCase));
  const matches = (testCase: ChainCase, selector: string) => testCase.id === selector || testCase.key === selector;
  for (const selector of selectors) {
    if (!groupCases.some(testCase => matches(testCase, selector))) {
      throw new Error(`No case or variant matches "${selector}" in the ${group} group`);
    }
  }
  return groupCases.filter(testCase => selectors.some(selector => matches(testCase, selector)));
}

function requireAvailable(entries: readonly ChainCase[], available: readonly ChainCase[]) {
  const unavailable = entries.find(testCase => !available.includes(testCase));
  if (unavailable) throw new Error(`TC ${unavailable.id} requires a runner-managed deployment`);
}

function prioritySelection(raw: string) {
  let keys: unknown;
  try {
    keys = JSON.parse(raw);
  } catch {
    throw new Error('AIMAP_E2E_PRIORITY must be a JSON array of exact ordinary variant keys');
  }
  if (!Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length) {
    throw new Error('AIMAP_E2E_PRIORITY requires a nonempty array of unique ordinary variant keys');
  }
  return keys.map(key => {
    const entry = byKey.get(key);
    if (!entry || entry.scale) throw new Error(`Unknown ordinary variant in AIMAP_E2E_PRIORITY: ${JSON.stringify(key)}`);
    return entry;
  });
}

function replayInput(path: string) {
  const report = JSON.parse(readFileSync(path, 'utf8')) as RunReport;
  if (report.version !== 1 || typeof report.seed !== 'string' || !Array.isArray(report.chains)) {
    throw new Error(`Unsupported chain report ${path}`);
  }
  const chainNumber = process.env.AIMAP_E2E_REPLAY_CHAIN;
  const selected = chainNumber
    ? report.chains.find(entry => String(entry.number) === chainNumber)
    : report.chains.find(entry => entry.cases.some(item => item.status === 'failed')) ??
      report.chains.find(entry => entry.verifiedClean && entry.cases.some(item => item.status === 'passed'));
  const completed = selected?.cases.filter(entry => entry.status !== 'running');
  if (!selected?.verifiedClean || !completed?.length) throw new Error(`No recorded live chain to replay in ${path}`);
  const chain = { ...selected, cases: completed };
  const ordered = chain.cases.map(entry => {
    const testCase = byKey.get(`${entry.id}/${entry.variant}`);
    if (!testCase) throw new Error(`Unknown recorded variant TC ${entry.id} / ${entry.variant}`);
    return testCase;
  });
  return { chain, ordered, seed: report.seed, path };
}

function defaultReportPath() {
  return resolve('.e2e-runs', `chain-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.json`);
}

export function prepareChains() {
  const config = chainConfig();
  const available = cases.filter(testCase => !process.env.AIMAP_BASE_URL || !testCase.managedOnly);
  const ordinary = available.filter(testCase => !testCase.scale);
  const output = process.env.AIMAP_E2E_TRACE;
  const path = output ? resolve(output) : defaultReportPath();
  const replay = process.env.AIMAP_E2E_REPLAY;
  const priority = process.env.AIMAP_E2E_PRIORITY;
  const profile = process.env.AIMAP_FALLOW_PROFILE;
  const activation = process.env.AIMAP_FALLOW_ACTIVE_FILE;
  const scaleKey = process.env.AIMAP_FALLOW_SCALE_CASE;
  const scaleCheck = scaleKey !== undefined;
  if ((profile !== undefined || activation !== undefined || scaleCheck) && (config.workers !== 1 || replay
    || process.env.AIMAP_BASE_URL || !process.env.AIMAP_E2E_BACKEND_BIN)) {
    throw new Error('Mutation tests require one managed worker and a prebuilt backend');
  }
  if (profile !== undefined && (priority !== undefined || activation !== undefined || !isAbsolute(profile)
    || !profile.endsWith('.profraw') || existsSync(profile))) {
    throw new Error('AIMAP_FALLOW_PROFILE requires a new absolute .profraw file and an isolated inactive case');
  }
  if (priority !== undefined && (replay || config.workers !== 1 || process.env.AIMAP_E2E_GROUP === 'scale')) {
    throw new Error('AIMAP_E2E_PRIORITY requires ordinary cases, one worker, and a non-replay run');
  }
  if (replay) {
    const input = replayInput(resolve(replay));
    requireAvailable(input.ordered, available);
    if (input.path === path) throw new Error('A replay report must have a different path from its source');
    return {
      path, config: { ...config, workers: 1 }, input, group: 'all' as const,
      seed: input.seed, targets: [...new Set(input.ordered)], ordinary, available, scaleCheck: false,
    };
  }

  const group = process.env.AIMAP_E2E_GROUP ?? 'all';
  if (group !== 'all' && group !== 'ordinary' && group !== 'scale') throw new Error(`Unknown case group: ${group}`);
  const seed = process.env.AIMAP_E2E_SEED ?? randomUUID();
  const prioritized = priority !== undefined;
  const targets = prioritized ? prioritySelection(priority) : selection(group, available, scaleKey);
  requireAvailable(targets, available);
  if (scaleCheck && (group !== 'scale' || prioritized || profile !== undefined
    || targets.length !== 1 || targets[0].key !== scaleKey)) {
    throw new Error('AIMAP_FALLOW_SCALE_CASE requires one exact variant key in the scale group');
  }
  if (profile !== undefined && (targets.length !== 1 || targets[0].scale || targets[0].key !== process.env.AIMAP_E2E_CASE)) {
    throw new Error('AIMAP_FALLOW_PROFILE requires one exact ordinary AIMAP_E2E_CASE variant key');
  }
  const plan = planChains(targets, ordinary, seed, 1, prioritized, { successors: available });
  return { path, config, group, seed, targets, ordinary, available, plan, scaleCheck, failFast: prioritized || profile !== undefined } as const;
}

type PreparedRun = ReturnType<typeof prepareChains>;
type ChainJob = { plan: PlannedChain; trace: ChainTrace };
type ActiveChain = { live: LiveChain; trace: ChainTrace };

function failureLocation(entry: CaseTrace) {
  return entry.failingStep ? `step ${entry.failingStep}` : 'starting conditions';
}

function hasDisruption(jobs: readonly ChainJob[]) {
  return jobs.some(({ trace }) => trace.error || trace.cases.some(entry => entry.status === 'failed'));
}

class Runner {
  private readonly report: RunReport;
  private readonly reasons = new Map<string, string>();
  private readonly harnessErrors: string[] = [];
  private readonly started = performance.now();

  constructor(
    private readonly browser: Browser, private readonly testInfo: TestInfo, private readonly prepared: PreparedRun,
  ) {
    const { seed, group, config } = prepared;
    this.report = { version: 1, seed, group, workers: config.workers, coverage: [], chains: [], errors: [] };
  }

  private elapsed() {
    return Math.round(performance.now() - this.started);
  }

  private register(chains: readonly PlannedChain[], recovery = false): ChainJob[] {
    const plannedCases = (entries: PlannedChain[Phase]) => entries.map(({ testCase, role }) => ({ key: testCase.key, role }));
    return chains.map(plan => {
      const trace: ChainTrace = {
        number: plan.number, verifiedClean: false, cases: [],
        plan: { ordinary: plannedCases(plan.ordinary), scale: plannedCases(plan.scale) },
        ...(recovery && { recovery: true }),
      };
      this.report.chains.push(trace);
      return { plan, trace };
    });
  }

  async run(plan: ReturnType<typeof planChains>) {
    const primary = this.register(plan.chains);
    for (const target of plan.unreachable) {
      this.reasons.set(target.key, `No compatible route from State 001 within ${routeLimit} cases`);
    }
    this.save();

    if (this.prepared.failFast) {
      for (const job of primary) {
        await this.runPart(job, 'ordinary');
        if (hasDisruption([job])) break;
      }
      return;
    }

    const crossing = primary.find(job => job.plan.ordinary.length && job.plan.scale.length);
    const ordinaryJobs = primary.filter(job => job !== crossing && job.plan.ordinary.length);
    const scaleJobs = primary.filter(job => job.plan.scale.length);
    const ordinaryTargets = this.prepared.targets.filter(target => !target.scale);
    const prefixKeys = new Set(crossing?.plan.ordinary.map(entry => entry.testCase.key));
    const workers = this.prepared.config.workers;

    await runPool(ordinaryJobs, workers, async job => { await this.runPart(job, 'ordinary'); });
    await this.recover('ordinary', ordinaryTargets.filter(target => !prefixKeys.has(target.key)), ordinaryJobs, 'batch');

    // Run the crossing prefix last so recovery never competes with an open
    // continuation for a worker slot or reuses an occupied external deployment.
    let continuation: ActiveChain | undefined;
    try {
      if (crossing) {
        continuation = await this.runPart(crossing, 'ordinary', undefined, true);
        if (!continuation) {
          await this.recover('ordinary', ordinaryTargets.filter(target => prefixKeys.has(target.key)), [crossing], 'prefix');
        }
      }
      await runPool(scaleJobs, workers, async job => {
        if (job !== crossing) {
          await this.runPart(job, 'scale');
        } else if (continuation) {
          const active = continuation;
          continuation = undefined;
          await this.runPart(job, 'scale', active);
        }
      });
    } finally {
      if (continuation) await this.closeChain(continuation);
    }
    if (!this.prepared.scaleCheck) {
      await this.recover('scale', this.prepared.targets.filter(target => target.scale), scaleJobs, 'batch');
    }
  }

  private async recover(phase: Phase, targets: readonly ChainCase[], interrupted: readonly ChainJob[], batch: string) {
    if (!hasDisruption(interrupted)) return;
    const passed = new Set<string>();
    const failed = new Set<string>();
    const satisfied = new Set<CaseId>();
    for (const { cases } of this.report.chains) {
      let previous: ChainCase | undefined;
      for (const entry of cases) {
        const key = `${entry.id}/${entry.variant}`;
        if (entry.status === 'passed') {
          passed.add(key);
          if (previous?.requiredNext === entry.id) satisfied.add(previous.id);
        }
        if (entry.status === 'failed') failed.add(key);
        previous = entry.status === 'passed' ? byKey.get(key) : undefined;
      }
    }
    const remaining = targets.filter(target => !passed.has(target.key));
    if (!remaining.length) return;

    const seed = JSON.stringify([this.report.seed, 'recovery', phase, batch]);
    const plan = planChains(remaining, this.prepared.ordinary.filter(testCase => !failed.has(testCase.key)),
      seed, this.report.chains.length + 1, false, {
        successors: this.prepared.available.filter(testCase => !failed.has(testCase.key)), satisfied,
      });
    for (const target of plan.unreachable) {
      this.reasons.set(target.key, `No compatible recovery route from State 001 within ${routeLimit} cases`);
    }
    for (const { ordinary, scale } of plan.chains) {
      for (const { testCase } of [...ordinary, ...scale]) {
        this.reasons.set(testCase.key, 'The recovery chain stopped before reaching this variant');
      }
    }
    const jobs = this.register(plan.chains, true);
    this.save();
    await runPool(jobs, this.prepared.config.workers, async job => { await this.runPart(job, phase); });
  }

  private async runPart(job: ChainJob, phase: Phase, existing?: ActiveChain, keepAlive = false) {
    const entries = job.plan[phase];
    const tail = (index: number) => [
      ...entries.slice(index),
      ...(phase === 'ordinary' ? job.plan.scale : []),
    ].map(entry => entry.testCase.key);
    const active = existing ?? await this.startChain(job.trace, tail(0));
    if (!active) return;

    let retain = false;
    try {
      for (const [index, { testCase, role }] of entries.entries()) {
        const result = await this.execute(active, testCase, role, phase);
        if (result.status === 'passed') continue;
        result.routeNotExecuted = tail(index + 1);
        this.save();
        return;
      }
      retain = keepAlive;
      if (retain) return active;
    } finally {
      if (!retain) await this.closeChain(active);
    }
  }

  async replay(input: ReturnType<typeof replayInput>) {
    this.report.replay = { path: input.path, chain: input.chain.number };
    const trace: ChainTrace = { number: input.chain.number, verifiedClean: false, cases: [] };
    this.report.chains.push(trace);
    const active = await this.startChain(trace, input.ordered.map(entry => entry.key));
    if (!active) return;

    try {
      const originalFailure = input.chain.cases.find(entry => entry.status === 'failed');
      for (const [index, testCase] of input.ordered.entries()) {
        const recorded = input.chain.cases[index];
        const actual = await this.execute(active, testCase, 'replay', 'replay', recorded, input.chain.cases.slice(0, index));
        if (actual.status === 'failed') {
          actual.routeNotExecuted = [
            ...input.ordered.slice(index + 1).map(entry => entry.key),
            ...(originalFailure?.routeNotExecuted ?? []),
          ];
          this.report.replay.result = originalFailure === recorded && actual.failingStep === recorded.failingStep
            && !actual.error?.startsWith('Replay diverged')
            ? 'Failed at the recorded case and step'
            : 'Failed at a different expectation';
          console.error(this.report.replay.result);
          return;
        }
      }
      this.report.replay.result = originalFailure ? 'Recorded failure did not recur' : 'Recorded cases passed';
      console.log(this.report.replay.result);
    } finally {
      await this.closeChain(active);
    }
  }

  private async startChain(trace: ChainTrace, planned: string[]): Promise<ActiveChain | undefined> {
    const number = trace.number;
    trace.startedAtMs = this.elapsed();
    let live: LiveChain;
    try {
      live = await test.step(`Chain ${number} · verify clean State 001`,
        () => LiveChain.start(this.browser, this.report.seed, number, this.prepared.config.deciderPort));
    } catch (error) {
      trace.error = errorDetails(error);
      trace.endedAtMs = this.elapsed();
      trace.notExecuted = planned;
      this.save();
      return;
    }

    const active = { live, trace };
    try {
      trace.verifiedClean = true;
      trace.appPort = live.appPort;
      trace.deciderPort = live.ai.port;
      console.log(`Chain ${number} started in verified State 001`);
      this.save();
      return active;
    } catch (error) {
      await this.closeChain(active);
      throw error;
    }
  }

  private async closeChain({ live, trace }: ActiveChain) {
    try {
      await live.close();
    } catch (error) {
      trace.error = errorDetails(error);
    } finally {
      trace.endedAtMs = this.elapsed();
      this.save();
    }
  }

  private async execute(
    { live, trace: chain }: ActiveChain, testCase: ChainCase, role: CaseTrace['role'],
    phase: CaseTrace['phase'], recorded?: CaseTrace, recordedHistory: readonly CaseTrace[] = [],
  ) {
    const trace: CaseTrace = {
      id: testCase.id, variant: testCase.variant, role, phase, start: live.state,
      intendedDestination: destination(live.state, testCase),
      steps: testCase.steps.map(step => ({ ...step, status: 'unexecuted' })),
      before: live.connections(), fixtures: [], status: 'running', startedAtMs: this.elapsed(),
    };
    chain.cases.push(trace);
    let current = 0;
    const label = `TC ${testCase.id} — ${testCase.title} / ${testCase.variant}`;
    const measure = role === 'target' ? live.measure : undefined;
    function mark(number: number, skip: boolean) {
      const step = trace.steps[number - 1];
      if (trace.status !== 'running' || number !== current + 1 || !step || (skip && !step.optional)) {
        throw new Error(`Invalid step order in ${label}: ${number}`);
      }
      if (number === 1) measure?.('begin');
      if (current && trace.steps[current - 1].status === 'running') trace.steps[current - 1].status = 'passed';
      current = number;
      step.status = skip ? 'skipped' : 'running';
    }
    live.recordFixtures((fixture, input) => {
      trace.fixtures.push({ fixture, step: current, input: JSON.parse(JSON.stringify(input)) });
    });

    let runningCase = false;
    let pageCrashed = false;
    const onCrash = () => { pageCrashed = true; };
    live.page.on('crash', onCrash);
    try {
      await test.step(`Chain ${chain.number} · ${label} · ${role}`, async () => {
        if (!eligible(live.state, testCase)) throw new Error(`Ineligible case in State ${live.state.id}`);
        if (recorded && !isDeepStrictEqual(live.state, recorded.start)) throw new Error('Replay diverged at the starting state');
        await live.scenario.overview();
        runningCase = true;
        await testCase.run({
          chain: live, scenario: live.scenario, page: live.page, ai: live.ai, testInfo: this.testInfo,
          step: number => mark(number, false), skip: number => mark(number, true),
        });
        runningCase = false;
        if (current !== trace.steps.length) throw new Error(`Missing numbered steps in ${label}`);
        await live.ai.expectNoErrors();
        measure?.('end');
      }, { timeout: testCase.timeout });
      trace.status = 'passed';
    } catch (error) {
      trace.status = 'failed';
      const available = !pageCrashed && !live.page.isClosed() && this.browser.isConnected();
      if (runningCase && current > 0 && available && error instanceof Error && 'matcherResult' in error && error.matcherResult) {
        trace.failureKind = 'assertion';
      } else {
        trace.failureKind = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'infrastructure';
      }
      trace.error = errorDetails(error);
    } finally {
      live.page.off('crash', onCrash);
      live.recordFixtures();
    }

    if (recorded && !replayFixtureInputsMatch(recorded, trace, recordedHistory, chain.cases.slice(0, -1))) {
      trace.status = 'failed';
      trace.failureKind = 'infrastructure';
      trace.error = `Replay diverged from the recorded fixture inputs\n${trace.error ?? ''}`.trimEnd();
    }
    if (trace.status === 'passed') {
      if (trace.steps[current - 1].status === 'running') trace.steps[current - 1].status = 'passed';
      live.state = trace.intendedDestination;
      trace.destination = live.state;
      trace.after = live.connections();
      console.log(`    Chain ${chain.number} · ${testCase.id} / ${testCase.variant}  ${trace.start.id} → ${live.state.id}  passed (${role})`);
    } else {
      if (current && trace.steps[current - 1].status === 'running') trace.steps[current - 1].status = 'failed';
      trace.failingStep = current;
      const left = trace.steps.filter(step => step.status === 'unexecuted').map(step => step.number);
      console.error(`    Chain ${chain.number} · ${testCase.id} / ${testCase.variant}  FAILED at ${failureLocation(trace)}. Steps left: ${left.join(', ') || 'none'}`);
    }
    trace.endedAtMs = this.elapsed();
    this.save();
    return trace;
  }

  abort(error: unknown) {
    this.harnessErrors.push(errorDetails(error));
  }

  private save() {
    // Walk numbered chains so coverage and error order do not depend on completion order.
    const coverage = new Map<string, Coverage>(this.prepared.targets.map(testCase => [testCase.key, {
      id: testCase.id, variant: testCase.variant, status: 'unexecuted', attempts: 0,
      reason: this.reasons.get(testCase.key),
    }]));
    const errors: string[] = [];
    for (const chain of this.report.chains) {
      for (const entry of chain.cases) {
        const key = `${entry.id}/${entry.variant}`;
        const variant = coverage.get(key);
        if (variant) variant.attempts++;
        if (entry.status === 'passed' && variant) {
          variant.status = 'passed';
          delete variant.reason;
        }
        if (entry.status === 'failed') {
          const location = failureLocation(entry);
          if (variant?.status === 'unexecuted') {
            variant.status = 'failed';
            variant.reason = `Chain ${chain.number}, ${location}`;
          }
          errors.push(`Chain ${chain.number}, TC ${entry.id} — ${byKey.get(key)?.title} / ${entry.variant}, ${location}: ${entry.error}`);
        }
      }
      if (chain.error) {
        const outcome = chain.verifiedClean ? 'cleanup failed' : 'could not start';
        errors.push(`Chain ${chain.number} ${outcome}: ${chain.error}`);
      }
    }
    this.report.coverage = [...coverage.values()];
    this.report.errors = [...errors, ...this.harnessErrors];
    writeReport(this.prepared.path, this.report);
  }

  async finish() {
    // Give any remaining unexecuted targets a reason before persisting the final report.
    for (const target of this.prepared.targets) {
      if (!this.reasons.has(target.key)) this.reasons.set(target.key, 'Run stopped before this variant was reached');
    }
    this.save();
    for (const variant of this.report.coverage) {
      if (variant.status === 'unexecuted') {
        console.error(`    ${variant.id} / ${variant.variant}  UNEXECUTED. ${variant.reason}`);
      }
    }
    const { path } = this.prepared;
    await this.testInfo.attach('End-to-end chain report', { path, contentType: 'application/json' });
    const count = (status: Coverage['status']) => this.report.coverage.filter(entry => entry.status === status).length;
    console.log(`Coverage: ${count('passed')} passed, ${count('failed')} failed, ${count('unexecuted')} unexecuted. Seed: ${this.report.seed}`);
    console.log(`Chain report: ${path}`);
    if (this.report.errors.length || count('unexecuted')) {
      const firstError = this.report.errors[0] ?? 'One or more selected variants could not be reached';
      throw new Error(`${firstError}\nSee ${path} for the full run and replay trace.`);
    }
    return this.report;
  }
}

export async function runChains(browser: Browser, testInfo: TestInfo, prepared: PreparedRun) {
  const runner = new Runner(browser, testInfo, prepared);
  try {
    if (prepared.input) {
      console.log(`Replaying chain ${prepared.input.chain.number} with seed ${prepared.seed}`);
      await runner.replay(prepared.input);
    } else {
      console.log(`End-to-end seed: ${prepared.seed}. Selected ${prepared.targets.length} ${prepared.group} variants. Chain workers: ${prepared.config.workers}.`);
      await runner.run(prepared.plan);
    }
  } catch (error) {
    runner.abort(error);
  }
  return runner.finish();
}
