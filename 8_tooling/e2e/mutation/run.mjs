import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const e2e = join(root, '8_tooling/e2e');
const lock = join(root, '.local/e2e-mutation.lock');
const backend = join(root, '5_backend');
const target = join(backend, 'target');
const binary = join(target, 'debug/aimap');
const browserGroup = 'ordinary';
const { values: options, positionals: [command] } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' }, ids: { type: 'string' }, sample: { type: 'string' },
    seed: { type: 'string', default: 'review-nov26-971' },
    'sample-seed': { type: 'string', default: 'aimap-mutation-v1' },
    workers: { type: 'string', default: '1' }, timeout: { type: 'string', default: '600' },
    cases: { type: 'string' },
  },
});
const timeout = Number(options.timeout) * 1_000;
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('AIMAP_')));
environment.CARGO_NET_OFFLINE = 'true';
let interrupt;
let stopActive;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupt = signal;
    stopActive?.(signal);
  });
}

function git(...args) {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, encoding: 'utf8' }).trimEnd();
}

function generate() {
  const mutants = args => execFileSync('cargo', ['mutants', ...args], {
    cwd: backend, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: environment,
  });
  const generated = JSON.parse(mutants(['--list', '--json', '--skip-calls-defaults=false']));
  return {
    revision: git('rev-parse', 'HEAD'),
    framework: mutants(['--version']).trim(),
    mutants: generated.map((entry, index) => ({
      id: `rust-${index}`, file: `5_backend/${entry.file}`, operator: entry.genre,
      line: entry.span.start.line, column: entry.span.start.column,
      name: entry.name, replacement: entry.replacement, diff: entry.diff,
    })),
  };
}

function applyPatch(mutant) {
  const header = `--- a/${mutant.file}\n+++ b/${mutant.file}\n`;
  const hunks = mutant.diff.split('\n').slice(2).join('\n');
  execFileSync('git', ['-c', 'core.fsmonitor=false', 'apply', '--whitespace=nowarn', '-'], {
    cwd: root, input: header + hunks,
  });
}

function requireActive() {
  if (interrupt) throw new Error(`Interrupted by ${interrupt}`);
}

function writeJson(path, value) {
  writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2) + '\n');
  renameSync(`${path}.tmp`, path);
}

function readTrace(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
}

function killGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function invoke(executable, args, { cwd, env, log, stopWhen, deadline = timeout }) {
  requireActive();
  return new Promise(resolveRun => {
    const fd = openSync(log, 'w');
    const started = performance.now();
    const child = spawn(executable, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] });
    closeSync(fd);
    let stopped;
    let forceStop;
    let spawnError;
    function stop(reason) {
      if (stopped || !child.pid) return;
      stopped = reason;
      killGroup(child.pid, 'SIGINT');
      forceStop = setTimeout(() => killGroup(child.pid, 'SIGKILL'), 2_000);
    }
    stopActive = stop;
    const limit = setTimeout(() => stop('deadline'), deadline);
    const poll = stopWhen && setInterval(() => {
      if (!stopped && stopWhen()) stop('acceptance failure');
    }, 400);
    child.on('error', error => { spawnError = error.message; });
    child.on('close', (code, signal) => {
      clearTimeout(limit);
      clearTimeout(forceStop);
      clearInterval(poll);
      if (stopped && child.pid) killGroup(child.pid, 'SIGKILL');
      stopActive = undefined;
      resolveRun({ code, signal, stopped, spawnError, seconds: (performance.now() - started) / 1_000 });
    });
  });
}

function firstFailure(trace) {
  const interruptedBrowser = /target page, context or browser has been closed|browser has disconnected|protocol error|test ended\./i;
  const assertion = /^(?:(?:Error|TimeoutError): )?(?:expect\(|locator\.\w+:|page\.\w+:)|^Error: Decider fixture received unexpected input/m;
  for (const chain of trace?.chains ?? []) {
    if (!chain.verifiedClean && chain.error && !interruptedBrowser.test(chain.error) &&
        /AIMAP exited before reporting its listening address|(?:page\.goto|expect\()[\s\S]+(?:live-chain|connections-overview|connections)\.ts/.test(chain.error)) {
      return { chain: chain.number, error: chain.error };
    }
    for (const entry of chain.cases) {
      if (entry.status !== 'failed' || interruptedBrowser.test(entry.error ?? '')) continue;
      if (assertion.test(entry.error ?? '')) {
        return { chain: chain.number, case: `${entry.id}/${entry.variant}`, step: entry.failingStep, error: entry.error };
      }
    }
  }
}

const keys = report => (report?.coverage ?? []).map(({ id, variant }) => `${id}/${variant}`).sort();
const coverage = report => Object.fromEntries(['passed', 'failed', 'unexecuted'].map(status =>
  [status, (report?.coverage ?? []).filter(entry => entry.status === status).length]));

async function browser(directory, expected, earlyStop = true) {
  const log = join(directory, 'browser.log');
  const tracePath = join(directory, 'trace.json');
  // Keep Chromium's socket paths short even inside deeply nested worktrees.
  const temp = mkdtempSync('/tmp/aimap-mut-');
  const env = {
    ...environment,
    AIMAP_E2E_BACKEND_BIN: binary, AIMAP_E2E_SEED: options.seed, AIMAP_E2E_TRACE: tracePath,
    AIMAP_E2E_WORKERS: options.workers, AIMAP_E2E_GROUP: browserGroup,
    ...(options.cases && { AIMAP_E2E_CASE: options.cases }),
    TMPDIR: temp,
  };
  let execution;
  let observedFailure;
  function watchForFailure() {
    observedFailure = firstFailure(readTrace(tracePath));
    return observedFailure !== undefined;
  }
  try {
    execution = await invoke(process.execPath, [
      join(e2e, 'node_modules/@playwright/test/cli.js'), 'test', 'tests/chains.spec.ts',
      '--workers=1', '--reporter=line', '--output', join(directory, 'playwright'),
    ], { cwd: e2e, env, log, stopWhen: earlyStop && watchForFailure });
  } finally {
    rmSync(temp, { force: true, recursive: true });
  }
  requireActive();
  const trace = readTrace(tracePath);
  const counts = coverage(trace);
  const details = { execution, coverage: counts };
  const failure = observedFailure ?? (!execution.stopped ? firstFailure(trace) : undefined);
  if (failure && (execution.code !== 0 || execution.stopped)) return { status: 'killed', ...details, failure };
  if (execution.stopped === 'deadline' ||
      /AIMAP did not report its listening address|step timeout of .* exceeded/i.test(trace?.errors?.join('\n') ?? '')) {
    return { status: 'timeout', ...details };
  }
  const complete = counts.passed && !counts.failed && !counts.unexecuted && !trace.errors.length &&
    !trace.replay && trace.group === browserGroup && trace.seed === options.seed;
  if (execution.code === 0 && complete && (!expected || JSON.stringify(keys(trace)) === JSON.stringify(expected))) {
    return { status: options.cases ? 'passed-smoke' : 'survived', ...details };
  }
  return { status: 'infrastructure', ...details };
}

async function build(directory) {
  const log = join(directory, 'build.log');
  const execution = await invoke('cargo', ['build', '--locked', '--bin', 'aimap',
    '--target-dir', target, '--message-format=json'], {
    cwd: backend, env: environment, log, deadline: 600_000,
  });
  requireActive();
  if (execution.code === 0) return { status: 'built', execution };
  if (execution.stopped === 'deadline') return { status: 'timeout', execution };
  const compilerError = readFileSync(log, 'utf8').split('\n').some(line => {
    if (!line.startsWith('{')) return false;
    const entry = JSON.parse(line);
    return entry.reason === 'compiler-message' && entry.message.level === 'error' &&
      entry.target.src_path.startsWith(join(root, '5_backend/src') + '/');
  });
  return { status: compilerError ? 'invalid' : 'infrastructure', execution };
}

function select(inventory) {
  if (options.ids) return options.ids.split(',').map(id => {
    const candidate = inventory.mutants.find(item => item.id === id);
    if (!candidate) throw new Error(`Unknown mutant ${id}`);
    return candidate;
  });
  const rank = mutant => createHash('sha256').update(`${options['sample-seed']}:${mutant.id}`).digest('hex');
  return [...inventory.mutants].sort((left, right) => rank(left).localeCompare(rank(right)))
    .slice(0, options.sample && Number(options.sample));
}

async function campaign(out, inventory) {
  const selected = select(inventory);
  if (new Set(selected.map(item => item.id)).size !== selected.length) throw new Error('Duplicate mutant ID');
  const summary = {
    revision: inventory.revision, framework: inventory.framework, group: browserGroup,
    seed: options.seed, sampleSeed: options['sample-seed'], workers: Number(options.workers),
    cases: options.cases ?? null, timeoutSeconds: Number(options.timeout),
    selected: selected.map(item => item.id), baseline: {}, counts: {}, results: [],
  };
  const save = () => writeJson(join(out, 'results.json'), summary);
  const prepare = id => { const dir = join(out, id); mkdirSync(dir); return dir; };
  const baseline = prepare('baseline');
  save();
  summary.baseline.build = await build(baseline);
  save();
  if (summary.baseline.build.status !== 'built') throw new Error(`Baseline build failed. See ${baseline}`);
  summary.baseline.browser = await browser(baseline, undefined, false);
  save();
  if (!['survived', 'passed-smoke'].includes(summary.baseline.browser.status)) {
    throw new Error(`Baseline browser suite failed. See ${baseline}`);
  }
  const expected = keys(readTrace(join(baseline, 'trace.json')));

  for (const candidate of selected) {
    requireActive();
    const directory = prepare(candidate.id);
    const path = join(root, candidate.file);
    const source = readFileSync(path);
    let outcome;
    try {
      applyPatch(candidate);
      const compilation = await build(directory);
      outcome = compilation.status === 'built'
        ? { ...await browser(directory, expected), build: compilation.execution }
        : compilation;
    } finally {
      writeFileSync(path, source);
    }
    const { id, operator, file, line, column } = candidate;
    summary.results.push({ id, operator, file, line, column, ...outcome });
    summary.counts[outcome.status] = (summary.counts[outcome.status] ?? 0) + 1;
    save();
    console.log(`${id} ${outcome.status} ${file}:${line} (${operator})`);
  }
  console.log(JSON.stringify(summary.counts));
}

async function main() {
  if (!['inventory', 'run'].includes(command) || !options.out ||
      !['1', '2', '4'].includes(options.workers) || !Number.isFinite(timeout) || timeout <= 0 ||
      (options.ids && options.sample) || (options.sample && !/^[1-9]\d*$/.test(options.sample))) {
    throw new Error('Usage: node run.mjs inventory|run --out DIRECTORY [--ids ID,ID | --sample N] [--seed SEED] [--sample-seed SEED] [--workers 1|2|4] [--timeout SECONDS] [--cases TC,TC]');
  }
  if (command === 'run') {
    if (process.platform === 'win32' || !existsSync(join(root, '.git')) || git('rev-parse', '--git-dir') === '.git') {
      throw new Error('Run mutations in a disposable linked Git worktree on macOS or Linux');
    }
  }
  mkdirSync(join(root, '.local'), { recursive: true });
  mkdirSync(lock);
  try {
    if (git('status', '--porcelain', '--untracked-files=all', '--', '5_backend', '6_frontend')) {
      throw new Error('Start with pristine application sources');
    }
    const out = resolve(options.out);
    mkdirSync(out);
    const inventory = generate();
    writeJson(join(out, 'inventory.json'), inventory);
    console.log(`${inventory.framework}: ${inventory.mutants.length} backend mutants`);
    if (command === 'run') await campaign(out, inventory);
  } finally {
    rmSync(lock, { recursive: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = interrupt ? 130 : 1;
});
