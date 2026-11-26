import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { test, type Browser, type TestInfo } from '@playwright/test';
import '../cases';
import { destination, eligible, registeredCases, type ChainCase } from './cases';
import { LiveChain } from './live-chain';
import { freshState, Planner, routeLimit, seededRandom } from './planner';
import {
  errorDetails, replayFixtureInputsMatch, writeReport, type CaseTrace, type ChainTrace, type Coverage, type RunReport,
} from './report';

const cases = registeredCases();
const byKey = new Map(cases.map(testCase => [testCase.key, testCase]));

function selection(group: RunReport['group']) {
  const selectors = process.env.AIMAP_E2E_CASE?.split(',').map(value => value.trim());
  const groupCases = cases.filter(testCase => group === 'all' || testCase.scale === (group === 'scale'));
  if (!selectors) return groupCases;
  const matches = (testCase: ChainCase, selector: string) => testCase.id === selector || testCase.key === selector;
  for (const selector of selectors) {
    if (!groupCases.some(testCase => matches(testCase, selector))) {
      throw new Error(`No case or variant matches "${selector}" in the ${group} group`);
    }
  }
  return groupCases.filter(testCase => selectors.some(selector => matches(testCase, selector)));
}

function replayInput(path: string) {
  const report = JSON.parse(readFileSync(path, 'utf8')) as RunReport;
  if (report.version !== 1 || typeof report.seed !== 'string' || !Array.isArray(report.chains)) {
    throw new Error(`Unsupported chain report ${path}`);
  }
  const chainNumber = process.env.AIMAP_E2E_REPLAY_CHAIN;
  const chain = chainNumber
    ? report.chains.find(entry => String(entry.number) === chainNumber)
    : report.chains.find(entry => entry.cases.some(item => item.status === 'failed')) ?? report.chains[0];
  if (!chain?.verifiedClean || !chain.cases.length) throw new Error(`No recorded live chain to replay in ${path}`);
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

class Runner {
  readonly report: RunReport;
  readonly path: string;
  private readonly coverage: Map<string, Coverage>;
  private readonly failed = new Set<string>();
  private readonly random: () => number;
  private live?: LiveChain;
  private activeTrace?: ChainTrace;

  constructor(
    private readonly browser: Browser, private readonly testInfo: TestInfo,
    group: RunReport['group'], seed: string, targets: readonly ChainCase[],
  ) {
    this.coverage = new Map(targets.map(testCase => [testCase.key, {
      id: testCase.id, variant: testCase.variant, status: 'unexecuted', attempts: 0,
    }]));
    this.report = { version: 1, seed, group, coverage: [...this.coverage.values()], chains: [], errors: [] };
    this.path = process.env.AIMAP_E2E_TRACE ? resolve(process.env.AIMAP_E2E_TRACE) : defaultReportPath();
    this.random = seededRandom(seed);
  }

  async run(targets: readonly ChainCase[]) {
    for (const scale of [false, true]) {
      while (true) {
        const remaining = targets.filter(
          target => target.scale === scale && this.coverage.get(target.key)!.status === 'unexecuted' &&
            !this.coverage.get(target.key)!.reason,
        );
        if (!remaining.length) break;
        const current = this.live?.state ?? freshState;
        const prerequisites = cases.filter(testCase => !testCase.scale && !this.failed.has(testCase.key));
        const planner = new Planner(this.random, prerequisites, current);
        const route = planner.next(current, remaining);
        if (!route) {
          if (this.live) {
            await this.closeChain();
            continue;
          }
          for (const target of remaining) {
            this.coverage.get(target.key)!.reason = `No compatible route from State 001 within ${routeLimit} cases`;
          }
          break;
        }
        if (!this.live && !await this.startChain()) return;
        for (const [index, testCase] of route.entries()) {
          const role = index === route.length - 1 ? 'target' : 'prerequisite';
          const trace = await this.execute(testCase, role);
          if (trace.status === 'passed') continue;
          trace.routeNotExecuted = route.slice(index + 1).map(entry => entry.key);
          this.save();
          await this.closeChain();
          break;
        }
      }
    }
  }

  async replay(input: ReturnType<typeof replayInput>) {
    this.report.replay = { path: input.path, chain: input.chain.number };
    if (input.path === this.path) throw new Error('A replay report must have a different path from its source');
    if (!await this.startChain(input.chain.number)) return;

    const originalFailure = input.chain.cases.find(entry => entry.status === 'failed');
    for (const [index, testCase] of input.ordered.entries()) {
      const recorded = input.chain.cases[index];
      const actual = await this.execute(testCase, 'replay', recorded);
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
  }

  private async startChain(number = this.report.chains.length + 1) {
    const trace: ChainTrace = { number, cases: [], verifiedClean: false };
    this.report.chains.push(trace);
    this.activeTrace = trace;
    try {
      this.live = await test.step(`Chain ${number} · verify clean State 001`,
        () => LiveChain.start(this.browser, this.report.seed, number));
      trace.verifiedClean = true;
      console.log(`Chain ${number} started in verified State 001`);
      return true;
    } catch (error) {
      trace.error = errorDetails(error);
      this.report.errors.push(`Chain ${number} could not start: ${trace.error}`);
      return false;
    } finally {
      this.save();
    }
  }

  private async closeChain() {
    const live = this.live;
    this.live = undefined;
    if (!live) return;
    try {
      await live.close();
    } catch (error) {
      const detail = errorDetails(error);
      this.activeTrace!.error = detail;
      this.report.errors.push(`Chain ${this.activeTrace!.number} cleanup failed: ${detail}`);
    } finally {
      this.save();
    }
  }

  private async execute(testCase: ChainCase, role: CaseTrace['role'], recorded?: CaseTrace) {
    const live = this.live!;
    const coverage = this.coverage.get(testCase.key);
    if (coverage) coverage.attempts++;
    const trace: CaseTrace = {
      id: testCase.id, variant: testCase.variant, role, start: live.state,
      intendedDestination: destination(live.state, testCase),
      steps: testCase.steps.map(step => ({ ...step, status: 'unexecuted' })),
      before: live.connections(), fixtures: [], status: 'running',
    };
    this.activeTrace!.cases.push(trace);
    let current = 0;
    const label = `TC ${testCase.id} — ${testCase.title} / ${testCase.variant}`;
    function mark(number: number, skip: boolean) {
      const step = trace.steps[number - 1];
      if (trace.status !== 'running' || number !== current + 1 || !step || (skip && !step.optional)) {
        throw new Error(`Invalid step order in ${label}: ${number}`);
      }
      if (current && trace.steps[current - 1].status === 'running') trace.steps[current - 1].status = 'passed';
      current = number;
      step.status = skip ? 'skipped' : 'running';
    }
    live.recordFixtures((fixture, input) => {
      trace.fixtures.push({ fixture, step: current, input: JSON.parse(JSON.stringify(input)) });
    });

    try {
      await test.step(`${label} · ${role}`, async () => {
        if (!eligible(live.state, testCase)) throw new Error(`Ineligible case in State ${live.state.id}`);
        if (recorded && !isDeepStrictEqual(live.state, recorded.start)) throw new Error('Replay diverged at the starting state');
        await live.scenario.overview();
        await testCase.run({
          chain: live, scenario: live.scenario, page: live.page, ai: live.ai, testInfo: this.testInfo,
          step: number => mark(number, false), skip: number => mark(number, true),
        });
        if (current !== trace.steps.length) throw new Error(`Missing numbered steps in ${label}`);
        await live.ai.expectNoErrors();
      }, { timeout: testCase.timeout });
      trace.status = 'passed';
    } catch (error) {
      trace.status = 'failed';
      trace.error = errorDetails(error);
    } finally {
      live.recordFixtures();
    }

    if (recorded && !replayFixtureInputsMatch(recorded, trace)) {
      trace.status = 'failed';
      trace.error = `Replay diverged from the recorded fixture inputs\n${trace.error ?? ''}`.trimEnd();
    }
    if (trace.status === 'passed') {
      if (trace.steps[current - 1].status === 'running') trace.steps[current - 1].status = 'passed';
      live.state = trace.intendedDestination;
      trace.destination = live.state;
      trace.after = live.connections();
      if (coverage) coverage.status = 'passed';
      console.log(`    ${testCase.id} / ${testCase.variant}  ${trace.start.id} → ${live.state.id}  passed (${role})`);
    } else {
      if (current && trace.steps[current - 1].status === 'running') trace.steps[current - 1].status = 'failed';
      trace.failingStep = current;
      this.failed.add(testCase.key);
      const description = current ? `step ${current}` : 'starting conditions';
      if (coverage) {
        coverage.status = 'failed';
        coverage.reason = `Chain ${this.activeTrace!.number}, ${description}`;
      }
      this.report.errors.push(`Chain ${this.activeTrace!.number}, ${label}, ${description}: ${trace.error}`);
      const left = trace.steps.filter(step => step.status === 'unexecuted').map(step => step.number);
      console.error(`    ${testCase.id} / ${testCase.variant}  FAILED at ${description}. Steps left: ${left.join(', ') || 'none'}`);
    }
    this.save();
    return trace;
  }

  private save() {
    writeReport(this.path, this.report);
  }

  async finish() {
    await this.closeChain();
    for (const variant of this.report.coverage) {
      if (variant.status === 'unexecuted') {
        variant.reason ??= 'Run stopped before this variant was reached';
        console.error(`    ${variant.id} / ${variant.variant}  UNEXECUTED. ${variant.reason}`);
      }
    }
    this.save();
    await this.testInfo.attach('End-to-end chain report', { path: this.path, contentType: 'application/json' });
    const count = (status: Coverage['status']) => this.report.coverage.filter(entry => entry.status === status).length;
    console.log(`Coverage: ${count('passed')} passed, ${count('failed')} failed, ${count('unexecuted')} unexecuted. Seed: ${this.report.seed}`);
    console.log(`Chain report: ${this.path}`);
    if (this.report.errors.length || count('unexecuted')) {
      const firstError = this.report.errors[0] ?? 'One or more selected variants could not be reached';
      throw new Error(`${firstError}\nSee ${this.path} for the full run and replay trace.`);
    }
  }
}

export async function runChains(browser: Browser, testInfo: TestInfo) {
  const path = process.env.AIMAP_E2E_REPLAY;
  if (path) {
    const input = replayInput(resolve(path));
    const output = process.env.AIMAP_E2E_TRACE;
    if (output && resolve(output) === input.path) throw new Error('A replay report must have a different path from its source');
    const runner = new Runner(browser, testInfo, 'all', input.seed, [...new Set(input.ordered)]);
    console.log(`Replaying chain ${input.chain.number} with seed ${input.seed}`);
    try {
      await runner.replay(input);
    } finally {
      await runner.finish();
    }
    return;
  }

  const group = process.env.AIMAP_E2E_GROUP ?? 'all';
  if (group !== 'all' && group !== 'ordinary' && group !== 'scale') throw new Error(`Unknown case group: ${group}`);
  const seed = process.env.AIMAP_E2E_SEED ?? randomUUID();
  const targets = selection(group);
  console.log(`End-to-end seed: ${seed}. Selected ${targets.length} ${group} variants.`);
  const runner = new Runner(browser, testInfo, group, seed, targets);
  try {
    await runner.run(targets);
  } finally {
    await runner.finish();
  }
}
