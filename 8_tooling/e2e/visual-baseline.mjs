import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { compareImages, evidence, renderReport, sha256 } from './visual-baseline-report.mjs';

const require = createRequire(import.meta.url);
const root = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
const tooling = '8_tooling/e2e';
const manifestPath = `${tooling}/visual-baselines.json`;
const sourcePaths = ['6_frontend', tooling];
const inputPaths = [...sourcePaths, `:(exclude)${manifestPath}`];
const artifacts = path.join(root, '.local', 'visual-tests');
const latestReport = path.join(artifacts, 'report.json');
const keyPattern = /^[1-9]\d{1,4}px\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const revisionPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

function git(args, options = {}) {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, ...options,
  });
}

function readJson(filename) {
  return JSON.parse(readFileSync(filename, 'utf8'));
}

function writeJson(filename, value) {
  const temporary = `${filename}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    renameSync(temporary, filename);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function readManifest() {
  const filename = path.join(root, manifestPath);
  if (!lstatSync(filename, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`The tracked visual baseline manifest is missing or invalid at ${manifestPath}.`);
  }
  const manifest = readJson(filename);
  if (manifest?.version !== 1 || !manifest.screenshots ||
      typeof manifest.screenshots !== 'object' || Array.isArray(manifest.screenshots)) {
    throw new Error(`Invalid visual baseline manifest at ${manifestPath}.`);
  }
  for (const [key, revision] of Object.entries(manifest.screenshots)) {
    if (!keyPattern.test(key) || typeof revision !== 'string' || !revisionPattern.test(revision)) {
      throw new Error(`Invalid visual baseline key or source commit in ${manifestPath}: ${key}`);
    }
  }
  return manifest.screenshots;
}

async function withWorkspaceLock(action) {
  mkdirSync(artifacts, { recursive: true });
  if (realpathSync(artifacts) !== artifacts) {
    throw new Error('Visual artifact directory must be inside this checkout without symlinks.');
  }
  const lock = path.join(artifacts, '.lock');
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(`Visual baseline operation is already in progress. If it was interrupted and has stopped, remove ${lock} before retrying.`);
    }
    throw error;
  }
  try {
    return await action();
  } finally {
    rmSync(lock, { recursive: true });
  }
}

function visualPort() {
  const override = process.env.AIMAP_VISUAL_PORT;
  if (override !== undefined) {
    const port = Number(override);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('AIMAP_VISUAL_PORT must be a valid TCP port.');
    }
    return port;
  }
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function head() {
  return git(['rev-parse', '--verify', 'HEAD']).trim();
}

function cleanVisualInputs() {
  return git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...inputPaths]) === '';
}

// Materialize the exact bytes being fingerprinted. This includes unstaged, staged
// and untracked source files, without importing ignored caches or dependencies.
function workingInputs(commit, destination) {
  const tree = git(['ls-tree', '-r', '-z', commit, '--', ...sourcePaths]);
  const committed = new Map();
  for (const entry of tree.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t');
    const file = entry.slice(tab + 1);
    if (file !== manifestPath) committed.set(file, entry.slice(0, tab));
  }
  const gitAlgorithm = commit.length === 64 ? 'sha256' : 'sha1';
  const listed = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...inputPaths]);
  const files = [...new Set(listed.split('\0').filter(Boolean))].sort();
  const hash = createHash('sha256');
  let matchesCommit = true;
  for (const file of files) {
    const source = path.join(root, file);
    const stat = lstatSync(source, { throwIfNoEntry: false });
    if (!stat || stat.isDirectory()) continue;
    if (!stat.isFile() || realpathSync(source) !== source) {
      throw new Error(`Visual input must be a regular file inside this checkout: ${file}`);
    }
    const contents = readFileSync(source);
    const mode = stat.mode & 0o777;
    hash.update(JSON.stringify([file, mode, sha256(contents)]));
    const objectID = createHash(gitAlgorithm).update(`blob ${contents.length}\0`).update(contents).digest('hex');
    const gitMode = (mode & 0o100) ? '100755' : '100644';
    matchesCommit = committed.get(file) === `${gitMode} blob ${objectID}` && matchesCommit;
    committed.delete(file);
    if (destination) {
      const target = path.join(destination, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, contents, { mode });
    }
  }
  return { hash: hash.digest('hex'), matchesCommit: matchesCommit && committed.size === 0 };
}

function playwrightEnvironment(candidateSource) {
  const lock = readJson(path.join(candidateSource, tooling, 'package-lock.json'));
  for (const dependency of ['@playwright/test', 'playwright', 'playwright-core']) {
    const installed = require(`${dependency}/package.json`).version;
    if (installed !== lock.packages?.[`node_modules/${dependency}`]?.version) {
      throw new Error(`Installed ${dependency} ${installed} does not match package-lock.json. Run npm ci in ${tooling}.`);
    }
  }
  const packageDirectory = path.dirname(require.resolve('playwright-core/package.json'));
  const browsers = readJson(path.join(packageDirectory, 'browsers.json')).browsers;
  const chromium = browsers.find(browser => browser.name === 'chromium-headless-shell');
  return {
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    playwright: `Playwright ${require('playwright/package.json').version}`,
    chromium: `Chromium ${chromium.browserVersion} (revision ${chromium.revision})`,
  };
}

function exportRevision(revision, candidateCommit, destination) {
  const rewritten = 'If a rebase or squash replaced it, restore the previous reachable approval for that screenshot and compare the rewritten source before accepting it again.';
  let objectType;
  try {
    objectType = git(['cat-file', '-t', revision], { stdio: 'pipe' }).trim();
  } catch {
    throw new Error(`Approved source commit ${revision} is unavailable. Fetch the commit and its history. ${rewritten}`);
  }
  if (objectType !== 'commit') {
    throw new Error(`Approved source ${revision} is a Git ${objectType} object. Use the source commit ID.`);
  }
  try {
    git(['merge-base', '--is-ancestor', revision, candidateCommit], { stdio: 'pipe' });
  } catch (error) {
    if (error.status !== 1) throw error;
    throw new Error(`Approved source commit ${revision} is outside the history of candidate ${candidateCommit}. Fetch full history if the checkout is shallow. ${rewritten}`);
  }
  const archive = path.join(destination, '.visual-source.tar');
  try {
    git(['archive', '--format=tar', `--output=${archive}`, revision, ...sourcePaths]);
    execFileSync('tar', ['-xf', archive, '-C', destination], { stdio: 'pipe' });
  } finally {
    rmSync(archive, { force: true });
  }
}

function captureInventory(directory) {
  const captures = new Set();
  for (const viewport of readdirSync(directory, { withFileTypes: true })) {
    if (!viewport.isDirectory()) throw new Error(`Unexpected capture entry: ${viewport.name}`);
    for (const image of readdirSync(path.join(directory, viewport.name), { withFileTypes: true })) {
      const key = `${viewport.name}/${image.name.slice(0, -4)}`;
      if (!image.isFile() || !image.name.endsWith('.png') || !keyPattern.test(key)) {
        throw new Error(`Invalid screenshot capture: ${viewport.name}/${image.name}`);
      }
      captures.add(key);
    }
  }
  return captures;
}

function render(source, destination, logPath, port) {
  const cwd = path.join(source, tooling);
  const usesCaptureProtocol = existsSync(path.join(cwd, 'visual', 'capture.ts'));
  const legacyCaptures = path.join(source, '.local', 'visual-tests', 'references');
  symlinkSync(path.join(root, tooling, 'node_modules'), path.join(cwd, 'node_modules'), 'dir');
  const args = ['test', '--config=visual.config.ts', '--reporter=line', '--workers=1'];
  if (!usesCaptureProtocol) {
    // Older configs hard-code the transport port. Change only that port in
    // the disposable export and let the revision run its own snapshot writer.
    const configPath = path.join(cwd, 'visual.config.ts');
    const config = readFileSync(configPath, 'utf8')
      .replace(/http:\/\/127\.0\.0\.1:4179\b/g, `http://127.0.0.1:${port}`)
      .replace(/\bpython3 -m http\.server 4179\b/g, `python3 -m http.server ${port}`);
    writeFileSync(configPath, config);
    args.push('--update-snapshots=missing');
  }
  const cli = path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js');
  const processResult = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    env: {
      ...process.env,
      AIMAP_VISUAL_CAPTURE_DIR: destination,
      AIMAP_VISUAL_OUTPUT_DIR: path.join(source, '.local', 'playwright'),
      AIMAP_VISUAL_PORT: String(port),
    },
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  writeFileSync(logPath, (processResult.stdout ?? '') + (processResult.stderr ?? ''));
  if (processResult.error) throw processResult.error;
  if (processResult.status !== 0) {
    throw new Error(`Playwright capture failed (${processResult.signal ?? `exit ${processResult.status}`}).`);
  }
  const captures = captureInventory(usesCaptureProtocol ? destination : legacyCaptures);
  if (usesCaptureProtocol) {
    const declared = readJson(path.join(cwd, 'visual', 'captures.json'));
    if (!Array.isArray(declared) || declared.some(key => typeof key !== 'string' || !keyPattern.test(key)) ||
        declared.length !== new Set(declared).size) {
      throw new Error('Invalid visual/captures.json inventory.');
    }
    const missing = declared.filter(key => !captures.has(key));
    const undeclared = [...captures].filter(key => !declared.includes(key));
    if (missing.length || undeclared.length) {
      throw new Error(`Capture inventory mismatch. Missing [${missing.join(', ')}]. Undeclared [${undeclared.join(', ')}].`);
    }
  } else {
    for (const key of captures) {
      const relative = `${key}.png`;
      const filename = path.join(destination, relative);
      mkdirSync(path.dirname(filename), { recursive: true });
      copyFileSync(path.join(legacyCaptures, relative), filename);
    }
  }
  return captures;
}

async function compare() {
  // Invalidate prior review evidence before starting a new comparison.
  rmSync(latestReport, { force: true });
  const runs = path.join(artifacts, 'runs');
  mkdirSync(runs, { recursive: true });
  if (realpathSync(runs) !== runs) throw new Error('Visual runs directory cannot be a symlink.');
  const runDirectory = mkdtempSync(path.join(runs, 'run-'));
  const report = {
    version: 1,
    run: path.join('runs', path.basename(runDirectory)),
    complete: false,
    failures: [],
    screenshots: [],
  };
  const working = path.join(runDirectory, 'work');
  const reportFailure = (source, error, log) => {
    report.failures.push({ source, message: error.message, log });
  };

  function capture(source, destination, label, port, prepare) {
    const log = `${label}.log`;
    mkdirSync(source, { recursive: true });
    mkdirSync(destination, { recursive: true });
    try {
      prepare(source);
      return render(source, destination, path.join(runDirectory, log), port);
    } catch (error) {
      reportFailure(label, error, existsSync(path.join(runDirectory, log)) ? log : undefined);
      return null;
    } finally {
      rmSync(source, { recursive: true, force: true });
    }
  }

  try {
    const manifest = readManifest();
    const commit = head();
    const port = await visualPort();
    report.port = port;
    const cleanAtStart = cleanVisualInputs();
    const candidate = capture(path.join(working, 'candidate'), path.join(runDirectory, 'after'), 'candidate', port, source => {
      const { hash, matchesCommit } = workingInputs(commit, source);
      report.candidate = { commit, clean: cleanAtStart && matchesCommit, inputHash: hash };
      report.environment = playwrightEnvironment(source);
    });
    const approved = new Map();
    if (report.environment) {
      for (const revision of new Set(Object.values(manifest))) {
        const destination = path.join(working, revision, 'captures');
        const captured = capture(path.join(working, revision, 'source'), destination, `baseline-${revision}`, port,
          source => exportRevision(revision, commit, source));
        if (captured) approved.set(revision, { captured, destination });
      }
    }

    const keys = new Set([...Object.keys(manifest), ...(candidate ?? [])]);
    for (const key of [...keys].sort()) {
      const revision = manifest[key];
      const row = { key, revision, status: 'failed' };
      report.screenshots.push(row);
      try {
        if (candidate?.has(key)) row.after = evidence(runDirectory, `after/${key}.png`);
        if (revision) {
          const baseline = approved.get(revision);
          if (!baseline) continue;
          if (!baseline.captured.has(key)) {
            throw new Error(`Approved source commit ${revision} did not capture ${key}.`);
          }
          const filename = path.join(runDirectory, `before/${key}.png`);
          mkdirSync(path.dirname(filename), { recursive: true });
          copyFileSync(path.join(baseline.destination, `${key}.png`), filename);
          row.before = evidence(runDirectory, `before/${key}.png`);
        }
        if (!candidate) continue;
        Object.assign(row, compareImages(runDirectory, key, row.before, row.after));
      } catch (error) {
        reportFailure(key, error);
      }
    }
    if (report.candidate && (head() !== commit || workingInputs(commit).hash !== report.candidate.inputHash ||
        cleanVisualInputs() !== cleanAtStart || JSON.stringify(readManifest()) !== JSON.stringify(manifest))) {
      throw new Error('Visual inputs or approvals changed during capture. Run the comparison again.');
    }
    report.complete = report.failures.length === 0;
  } catch (error) {
    reportFailure('comparison', error);
  } finally {
    rmSync(working, { recursive: true, force: true });
  }

  if (report.complete) {
    for (const screenshot of report.screenshots.filter(row => row.status === 'identical')) {
      rmSync(path.join(runDirectory, screenshot.before.path));
      rmSync(path.join(runDirectory, screenshot.after.path));
      delete screenshot.before;
      delete screenshot.after;
    }
  }
  writeFileSync(path.join(runDirectory, 'index.html'), renderReport(report));
  report.review = evidence(runDirectory, 'index.html');
  writeJson(latestReport, report);
  for (const { key, status } of report.screenshots) console.log(`${status.padEnd(10)} ${key}`);
  for (const { source, message, log } of report.failures) {
    console.error(`${source}: ${message}${log ? ` See ${path.join(runDirectory, log)}.` : ''}`);
  }
  console.log(`Visual report: ${path.join(runDirectory, 'index.html')}`);
  if (!report.complete) return 2;
  return report.screenshots.some(({ status }) => status !== 'identical') ? 1 : 0;
}

function verifyEvidence(runDirectory, artifact, expectedPath) {
  const fullPath = path.join(runDirectory, expectedPath);
  if (!artifact || artifact.path !== expectedPath ||
      !lstatSync(fullPath, { throwIfNoEntry: false })?.isFile() || realpathSync(fullPath) !== fullPath ||
      evidence(runDirectory, expectedPath).sha256 !== artifact.sha256) {
    throw new Error(`Review evidence is missing or changed for ${expectedPath}. Run the comparison again.`);
  }
}

function accept(scene, viewport) {
  const key = `${viewport}/${scene}`;
  if (!keyPattern.test(key)) throw new Error('Use a scene ID and a viewport such as connections 375px.');
  if (!existsSync(latestReport)) throw new Error('No completed visual report to accept. Run npm run test:visual.');
  const report = readJson(latestReport);
  if (report.version !== 1 || !report.complete || report.failures?.length !== 0 ||
      !/^runs\/run-[A-Za-z0-9]+$/.test(report.run)) {
    throw new Error('The latest visual report is incomplete. Run the comparison again.');
  }
  const commit = head();
  const inputs = workingInputs(commit);
  if (!report.candidate?.clean || commit !== report.candidate.commit || !cleanVisualInputs() ||
      !inputs.matchesCommit || inputs.hash !== report.candidate.inputHash) {
    throw new Error('Approval requires a fresh comparison of the current committed visual inputs. Commit the changes and rerun the comparison.');
  }

  const screenshot = report.screenshots.find(row => row.key === key);
  if (!screenshot || !['new', 'changed', 'removed'].includes(screenshot.status)) {
    throw new Error(`The latest visual report has no reviewable change for ${key}.`);
  }
  const manifest = readManifest();
  if (manifest[key] !== screenshot.revision || (screenshot.status === 'new') !== !screenshot.revision) {
    throw new Error(`The approval for ${key} changed since comparison. Run the comparison again.`);
  }
  const runDirectory = path.join(artifacts, report.run);
  if (!existsSync(runDirectory) || realpathSync(runDirectory) !== runDirectory) {
    throw new Error('The visual report artifacts are missing. Run the comparison again.');
  }
  verifyEvidence(runDirectory, report.review, 'index.html');
  if (screenshot.status !== 'new') verifyEvidence(runDirectory, screenshot.before, `before/${key}.png`);
  if (screenshot.status !== 'removed') verifyEvidence(runDirectory, screenshot.after, `after/${key}.png`);
  if (screenshot.status === 'changed') verifyEvidence(runDirectory, screenshot.diff, `diff/${key}.png`);
  if (screenshot.status === 'removed') delete manifest[key];
  else manifest[key] = report.candidate.commit;
  const screenshots = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
  writeJson(path.join(root, manifestPath), { version: 1, screenshots });
  console.log(`Accepted ${key} (${screenshot.status}) from ${report.candidate.commit}.`);
  return 0;
}

try {
  const [command, scene, viewport, ...extras] = process.argv.slice(2);
  if (command === 'compare' && scene === undefined) process.exitCode = await withWorkspaceLock(compare);
  else if (command === 'accept' && scene && viewport && extras.length === 0) {
    process.exitCode = await withWorkspaceLock(() => accept(scene, viewport));
  } else {
    throw new Error('Usage: npm run test:visual or npm run visual:accept -- <scene> <viewport>');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
