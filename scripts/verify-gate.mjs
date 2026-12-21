#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Single-command local verification gate (`npm run verify:gate`).
 * Runs Python compile + tests (without polluting `public/__pycache__`),
 * TypeScript + Oxlint, Prettier format check, single-pass unit tests + coverage,
 * Vite build, server bundle build, startup bundle integrity check, bundle
 * budget check, precache verification, and optional serial browser gates
 * against a managed production server.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTypographyAudit } from './lib/typography-audit.mjs';

const REPO_ROOT = process.cwd();
const PYCACHE_DIR = '/tmp/fm27-pycache';
const CHILD_ENV = { ...process.env, PYTHONPYCACHEPREFIX: PYCACHE_DIR };
const MAX_FAILURE_OUTPUT_CHARS = 32_768;

/**
 * Keeps the tail of verbose failure output so the failing test summary and
 * stack trace are never buried or dropped behind >64 KB diagnostic headers.
 *
 * @param {string} text
 * @param {'stdout' | 'stderr'} streamLabel
 * @param {number} [maxChars]
 */
export function tailFailureOutput(text, streamLabel, maxChars = MAX_FAILURE_OUTPUT_CHARS) {
  const trimmed = String(text || '').trimEnd();
  if (!trimmed || trimmed.length <= maxChars) return trimmed;
  const omitted = trimmed.length - maxChars;
  return `... [truncated ${omitted} earlier chars of ${streamLabel}] ...\n${trimmed.slice(-maxChars)}`;
}

/**
 * Writes synchronously to stderr (fd 2) so a subsequent `process.exit(...)`
 * cannot discard buffered pipe output in CI logs.
 *
 * @param {string} text
 */
function writeStderrSync(text) {
  const buf = Buffer.from(`${text}\n`, 'utf8');
  let offset = 0;
  let retries = 0;
  while (offset < buf.length) {
    try {
      offset += writeSync(2, buf, offset, buf.length - offset);
      retries = 0;
    } catch (err) {
      const code = /** @type {NodeJS.ErrnoException | null} */ (err)?.code;
      if ((code === 'EAGAIN' || code === 'EWOULDBLOCK') && retries < 200) {
        retries += 1;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        continue;
      }
      throw err;
    }
  }
}

export function parseArgs(argv) {
  const args = { browser: 'none', save: null, help: false };
  for (const raw of argv.slice(2)) {
    const eq = raw.indexOf('=');
    const key = eq === -1 ? raw : raw.slice(0, eq);
    const value = eq === -1 ? undefined : raw.slice(eq + 1);
    if (key === '--browser' && value) args.browser = value;
    else if (key === '--save' && value) args.save = value;
    else if (key === '--help' || key === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${raw}`);
  }
  if (!['none', 'browser-e2e', 'ui', 'ci', 'save', 'all'].includes(args.browser)) {
    throw new Error(
      `Invalid --browser=${args.browser} (expected none, browser-e2e, ui, ci, save, or all)`,
    );
  }
  return args;
}

export function collectPythonFiles(repoRoot = REPO_ROOT) {
  const dirs = ['public', 'scripts'];
  const files = [];
  for (const dir of dirs) {
    const fullDir = join(repoRoot, dir);
    if (!existsSync(fullDir)) continue;
    const entries = readdirSync(fullDir)
      .filter((file) => file.endsWith('.py'))
      .sort();
    for (const file of entries) {
      files.push(join(dir, file));
    }
  }
  return files;
}

/**
 * @param {string} browserMode
 * @param {string | null} [savePath]
 */
export function buildBrowserSteps(browserMode, savePath = null) {
  const browserSteps = [];
  if (browserMode === 'ci') {
    browserSteps.push({ label: 'e2e:seeded', args: ['run', 'e2e:seeded'] });
    browserSteps.push({
      label: 'a11y:audit (seeded)',
      args: ['run', 'a11y:audit', '--', '--seed=builtin'],
    });
    browserSteps.push({
      label: 'ui:audit (seeded)',
      args: ['run', 'ui:audit', '--', '--seed=builtin'],
    });
    browserSteps.push({ label: 'device:matrix', args: ['run', 'device:matrix'] });
    return browserSteps;
  }

  if (browserMode === 'browser-e2e' || browserMode === 'all') {
    browserSteps.push({ label: 'e2e:seeded', args: ['run', 'e2e:seeded'] });
  }
  if (browserMode === 'ui' || browserMode === 'all') {
    if (savePath) {
      browserSteps.push({ label: 'ui:audit', args: ['run', 'ui:audit'] });
      browserSteps.push({ label: 'device:matrix', args: ['run', 'device:matrix'] });
      browserSteps.push({
        label: 'sanity:check',
        args: ['run', 'sanity:check', '--', `--save=${savePath}`],
      });
      browserSteps.push({
        label: 'a11y:audit',
        args: ['run', 'a11y:audit', '--', `--save=${savePath}`],
      });
      browserSteps.push({
        label: 'mobile:gate',
        args: ['run', 'mobile:gate', '--', `--save=${savePath}`],
      });
    } else {
      browserSteps.push({
        label: 'ui:audit (seeded)',
        args: ['run', 'ui:audit', '--', '--seed=builtin'],
      });
      browserSteps.push({
        label: 'a11y:audit (seeded)',
        args: ['run', 'a11y:audit', '--', '--seed=builtin'],
      });
      browserSteps.push({ label: 'device:matrix', args: ['run', 'device:matrix'] });
    }
  }
  if (browserMode === 'save' || browserMode === 'all') {
    if (!savePath) {
      throw new Error(`--browser=${browserMode} requires a real .fm save (--save=...)`);
    }
    if (browserMode === 'save') {
      browserSteps.push({
        label: 'sanity:check',
        args: ['run', 'sanity:check', '--', `--save=${savePath}`],
      });
    }
    browserSteps.push({
      label: 'smoke:e2e',
      args: ['run', 'smoke:e2e', '--', `--save=${savePath}`],
    });
    browserSteps.push({
      label: 'offline:check',
      args: ['run', 'offline:check', '--', `--save=${savePath}`],
    });
  }
  return browserSteps;
}

function findSavePath(explicit) {
  if (explicit) {
    const abs = isAbsolute(explicit) ? explicit : resolve(REPO_ROOT, explicit);
    if (!existsSync(abs)) throw new Error(`Save file not found: ${abs}`);
    return abs;
  }
  const dir = resolve(REPO_ROOT, '.agents_tmp/uploads');
  if (!existsSync(dir)) return null;
  const saves = readdirSync(dir)
    .filter((file) => file.toLowerCase().endsWith('.fm'))
    .map((file) => {
      const full = join(dir, file);
      return { full, mtime: statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return saves[0]?.full ?? null;
}

/**
 * @param {number} index
 * @param {number} total
 * @param {string} label
 * @param {string} command
 * @param {string[]} args
 * @param {((stdout: string, stderr: string) => string) | undefined} [summarize]
 * @param {{
 *   spawnSyncImpl?: (command: string, args: string[], options: object) => { status: number | null; signal?: string | null; stdout?: string | null; stderr?: string | null; error?: Error };
 *   exitImpl?: (code: number) => void;
 *   logImpl?: (...parts: unknown[]) => void;
 *   errorImpl?: (...parts: unknown[]) => void;
 * }} [hooks]
 */
export function runSyncStep(
  index,
  total,
  label,
  command,
  args,
  summarize,
  {
    spawnSyncImpl = spawnSync,
    exitImpl = (code) => process.exit(code),
    logImpl = (...parts) => console.log(...parts),
    errorImpl = (...parts) => writeStderrSync(parts.map((part) => String(part)).join(' ')),
  } = {},
) {
  const started = Date.now();
  const result = spawnSyncImpl(command, args, {
    cwd: REPO_ROOT,
    env: CHILD_ENV,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (result.error || result.status !== 0) {
    errorImpl(`\n[${index}/${total}] FAIL ${label} (${elapsed}s)`);
    if (result.error) {
      errorImpl(`Failed to launch ${label} (${command}): ${result.error.message}`);
    }
    if (result.signal) {
      errorImpl(`Process terminated by signal ${result.signal}`);
    }
    if (result.stdout) errorImpl(tailFailureOutput(result.stdout, 'stdout'));
    if (result.stderr) errorImpl(tailFailureOutput(result.stderr, 'stderr'));
    return exitImpl(result.status || 1);
  }
  const summary = summarize ? summarize(result.stdout || '', result.stderr || '') : '';
  logImpl(`[${index}/${total}] ok   ${label} (${elapsed}s)${summary ? ` — ${summary}` : ''}`);
}

function runAsyncCommand(command, args, { env = CHILD_ENV } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', rejectPromise);
    child.on('exit', (code) => {
      resolvePromise({ status: code ?? 1, stdout, stderr });
    });
  });
}

async function runAsyncStep(index, total, label, command, args, summarize) {
  const started = Date.now();
  const result = await runAsyncCommand(command, args);
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status !== 0) {
    writeStderrSync(`\n[${index}/${total}] FAIL ${label} (${elapsed}s)`);
    if (result.stdout) writeStderrSync(tailFailureOutput(result.stdout, 'stdout'));
    if (result.stderr) writeStderrSync(tailFailureOutput(result.stderr, 'stderr'));
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
  const summary = summarize ? summarize(result.stdout, result.stderr) : '';
  console.log(`[${index}/${total}] ok   ${label} (${elapsed}s)${summary ? ` — ${summary}` : ''}`);
}

async function startProductionServer() {
  const env = {
    ...CHILD_ENV,
    NODE_ENV: 'production',
    PORT: '12000',
  };
  if (!env.FMSAVE_PYTHON && existsSync('/tmp/fmsave-venv/bin/python3')) {
    env.FMSAVE_PYTHON = '/tmp/fmsave-venv/bin/python3';
  }
  const child = spawn('node', ['dist-server/server.mjs'], {
    cwd: REPO_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let bootLog = '';
  child.stdout.on('data', (d) => {
    bootLog += String(d);
  });
  child.stderr.on('data', (d) => {
    bootLog += String(d);
  });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Production server exited early (${child.exitCode}):\n${bootLog}`);
    }
    try {
      const res = await fetch('http://127.0.0.1:12000/api/health');
      if (res.ok) return child;
    } catch {
      // Wait for socket listen
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  child.kill('SIGTERM');
  throw new Error(`Timed out waiting for production server on port 12000:\n${bootLog}`);
}

function resolvePythonBin() {
  if (process.env.FMSAVE_PYTHON && existsSync(process.env.FMSAVE_PYTHON)) {
    return process.env.FMSAVE_PYTHON;
  }
  for (const candidate of ['python', 'python3']) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0 && /Python 3\./.test(`${probe.stdout || ''}${probe.stderr || ''}`)) {
      return candidate;
    }
  }
  return 'python3';
}

function lastNonEmptyLine(text) {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('npm notice'))
      .pop() || ''
  );
}

function runStaticTypographyCheck(index, total) {
  const started = Date.now();
  const audit = runTypographyAudit({ repoRoot: REPO_ROOT });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (audit.violations.length > 0) {
    console.error(`\n[${index}/${total}] FAIL static typography audit (${elapsed}s)`);
    for (const line of audit.violations.slice(0, 25)) console.error(`  - ${line}`);
    if (audit.violations.length > 25) {
      console.error(`  ...and ${audit.violations.length - 25} more`);
    }
    process.exit(1);
  }
  console.log(
    `[${index}/${total}] ok   static typography audit (${elapsed}s) — AST scanned ${audit.scannedFiles} files, 0 non-pitch text-3xs, 0 baseline regressions (${audit.totalSub12} legacy sub-12px tokens capped)`,
  );
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: npm run verify:gate [-- --browser=none|browser-e2e|ui|ci|save|all] [--save=.agents_tmp/uploads/auto_save.fm]',
    );
    return;
  }

  mkdirSync(PYCACHE_DIR, { recursive: true });
  const pyFiles = collectPythonFiles(REPO_ROOT);

  const savePath = args.browser === 'ci' ? null : findSavePath(args.save);
  const browserSteps = buildBrowserSteps(args.browser, savePath);

  const totalSteps = 17 + browserSteps.length;
  let step = 0;
  const pythonBin = resolvePythonBin();

  runSyncStep(++step, totalSteps, 'python py_compile', pythonBin, ['-m', 'py_compile', ...pyFiles]);
  runSyncStep(
    ++step,
    totalSteps,
    'python unit tests + coverage',
    pythonBin,
    ['scripts/run-python-tests.py'],
    (out, err) => {
      const m = (out + '\n' + err).match(/Ran \d+ tests in [\d.]+s(?:\s+OK(?:\s*\([^)]*\))?)?/);
      const cov = out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.startsWith('Python coverage'));
      const parts = [m ? m[0].replace(/\s+/g, ' ').trim() : '', cov || ''].filter(Boolean);
      return parts.join(' | ') || 'ok';
    },
  );
  runSyncStep(++step, totalSteps, 'lint (tsc + oxlint)', 'npm', ['run', 'lint'], (out) =>
    lastNonEmptyLine(out),
  );
  runSyncStep(++step, totalSteps, 'format:check', 'npm', ['run', 'format:check'], (out) =>
    lastNonEmptyLine(out),
  );
  runStaticTypographyCheck(++step, totalSteps);
  runSyncStep(++step, totalSteps, 'check:formatting', 'npm', ['run', 'check:formatting'], (out) =>
    lastNonEmptyLine(out),
  );
  runSyncStep(++step, totalSteps, 'check:peer-deps', 'npm', ['run', 'check:peer-deps'], (out) =>
    lastNonEmptyLine(out),
  );
  runSyncStep(++step, totalSteps, 'check:fmsave:sync', 'npm', ['run', 'check:fmsave:sync'], (out) =>
    lastNonEmptyLine(out),
  );
  runSyncStep(++step, totalSteps, 'check:app-map', 'npm', ['run', 'check:app-map'], (out) =>
    lastNonEmptyLine(out),
  );
  runSyncStep(
    ++step,
    totalSteps,
    'test:coverage:quiet',
    'npm',
    ['run', 'test:coverage:quiet'],
    (out) =>
      out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^(?:Coverage:|Coverage \(|PASS:|FAIL:|WARN:)/.test(line))
        .join(' | '),
  );
  runSyncStep(++step, totalSteps, 'build (vite build)', 'npm', ['run', 'build'], (out) => {
    const built = out.match(/✓ built in [\d.]+s/);
    const precache = out.match(/precache\s+[^\n]+/);
    return [built?.[0], precache?.[0]].filter(Boolean).join(' · ');
  });
  runSyncStep(
    ++step,
    totalSteps,
    'build:server (esbuild)',
    'npm',
    ['run', 'build:server'],
    (out, err) => lastNonEmptyLine(err || out) || 'dist-server/server.mjs',
  );
  runSyncStep(++step, totalSteps, 'verify:bundle', 'npm', ['run', 'verify:bundle'], (out) =>
    lastNonEmptyLine(out),
  );
  runSyncStep(++step, totalSteps, 'budget:check', 'npm', ['run', 'budget:check'], (out) =>
    out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(
        (l) =>
          l.startsWith('initial JavaScript') ||
          l.startsWith('app JavaScript') ||
          l.startsWith('ok:'),
      )
      .join(' · '),
  );
  runSyncStep(++step, totalSteps, 'verify:precache', 'npm', ['run', 'verify:precache'], (out) =>
    lastNonEmptyLine(out),
  );
  runSyncStep(++step, totalSteps, 'licenses:check', 'npm', ['run', 'licenses:check'], (out) =>
    lastNonEmptyLine(out),
  );
  runSyncStep(
    ++step,
    totalSteps,
    'smoke:analyst-eval',
    'npm',
    ['run', 'smoke:analyst-eval'],
    (out) => lastNonEmptyLine(out),
  );

  if (browserSteps.length > 0) {
    const server = await startProductionServer();
    try {
      for (const item of browserSteps) {
        await runAsyncStep(++step, totalSteps, item.label, 'npm', item.args, (out) =>
          lastNonEmptyLine(out),
        );
      }
    } finally {
      server.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 500));
      if (server.exitCode === null) server.kill('SIGKILL');
    }
  }

  console.log(`\nPASS: all ${totalSteps} verification steps clean`);
}

const isDirectExecution =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((error) => {
    console.error(error?.message || String(error));
    process.exit(1);
  });
}
