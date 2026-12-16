#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Single-command local verification gate (`npm run verify:gate`).
 * Runs Python compile + tests (without polluting `public/__pycache__`),
 * TypeScript + Oxlint, Prettier format check, single-pass unit tests + coverage,
 * Vite build, startup bundle integrity check, bundle budget check, precache
 * verification, and optional serial browser gates against a managed production
 * server.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

const REPO_ROOT = process.cwd();
const PYCACHE_DIR = '/tmp/fm27-pycache';
const CHILD_ENV = { ...process.env, PYTHONPYCACHEPREFIX: PYCACHE_DIR };

function parseArgs(argv) {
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
  if (!['none', 'ui', 'save', 'all'].includes(args.browser)) {
    throw new Error(`Invalid --browser=${args.browser} (expected none, ui, save, or all)`);
  }
  return args;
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

function runSyncStep(index, total, label, command, args, summarize) {
  const started = Date.now();
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    env: CHILD_ENV,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (result.status !== 0) {
    console.error(`\n[${index}/${total}] FAIL ${label} (${elapsed}s)`);
    if (result.stdout) console.error(result.stdout.trimEnd());
    if (result.stderr) console.error(result.stderr.trimEnd());
    process.exit(result.status || 1);
  }
  const summary = summarize ? summarize(result.stdout || '', result.stderr || '') : '';
  console.log(`[${index}/${total}] ok   ${label} (${elapsed}s)${summary ? ` — ${summary}` : ''}`);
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
    console.error(`\n[${index}/${total}] FAIL ${label} (${elapsed}s)`);
    if (result.stdout) console.error(result.stdout.trimEnd());
    if (result.stderr) console.error(result.stderr.trimEnd());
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
  const child = spawn('node', ['--import', 'tsx', 'server.ts'], {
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
  const pitchFiles = new Set(['InteractivePitchBuilder.tsx', 'PitchBenchRail.tsx']);
  const svgChartFiles = new Set(['OutputPercentilePizzaChart.tsx', 'RollingXgTrendChart.tsx']);
  const offenders = [];

  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.tsx')) continue;
      const rel = full.slice(REPO_ROOT.length + 1);
      const src = readFileSync(full, 'utf8');

      if (!pitchFiles.has(entry.name) && /\btext-3xs\b/.test(src)) {
        offenders.push(`${rel}: contains forbidden non-pitch text-3xs`);
      }

      const tagRx = /<(h[1-4]|p|td)\b([^>]*?)>/gs;
      let match;
      while ((match = tagRx.exec(src)) !== null) {
        if (/\b(?:(?:sm|md|lg|xl):)?text-(?:3xs|2xs|micro)\b/.test(match[2])) {
          const lineNo = src.slice(0, match.index).split('\n').length;
          offenders.push(`${rel}:${lineNo}: <${match[1]}> uses sub-12px typography token`);
        }
      }

      if (!pitchFiles.has(entry.name)) {
        const controlTagRx = /<(th|dt|label|button)\b([^>]*?)>/gs;
        while ((match = controlTagRx.exec(src)) !== null) {
          if (/\b(?:(?:sm|md|lg|xl):)?text-(?:3xs|2xs|micro)\b/.test(match[2])) {
            const lineNo = src.slice(0, match.index).split('\n').length;
            offenders.push(`${rel}:${lineNo}: <${match[1]}> uses sub-12px typography token`);
          }
        }
      }

      if (svgChartFiles.has(entry.name)) {
        const fontRx = /fontSize=\{\s*([0-9]+(?:\.[0-9]+)?)\s*\}/g;
        let fm;
        while ((fm = fontRx.exec(src)) !== null) {
          const size = Number(fm[1]);
          if (size < 10) {
            const lineNo = src.slice(0, fm.index).split('\n').length;
            offenders.push(`${rel}:${lineNo}: SVG fontSize={${size}} is below 10px`);
          }
        }
      }
    }
  };

  walk(join(REPO_ROOT, 'src'));
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (offenders.length > 0) {
    console.error(`\n[${index}/${total}] FAIL static typography audit (${elapsed}s)`);
    for (const line of offenders.slice(0, 25)) console.error(`  - ${line}`);
    if (offenders.length > 25) console.error(`  ...and ${offenders.length - 25} more`);
    process.exit(1);
  }
  console.log(
    `[${index}/${total}] ok   static typography audit (${elapsed}s) — 0 non-pitch text-3xs, 0 sub-12px headings/p/td and non-pitch th/dt/label/button`,
  );
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Usage: npm run verify:gate [-- --browser=none|ui|save|all] [--save=.agents_tmp/uploads/auto_save.fm]',
    );
    return;
  }

  mkdirSync(PYCACHE_DIR, { recursive: true });
  const pyFiles = readdirSync(join(REPO_ROOT, 'public'))
    .filter((file) => file.endsWith('.py'))
    .map((file) => join('public', file));

  const savePath = findSavePath(args.save);
  const browserSteps = [];
  if (args.browser === 'ui' || args.browser === 'all') {
    browserSteps.push({ label: 'ui:audit', args: ['run', 'ui:audit'] });
    browserSteps.push({ label: 'device:matrix', args: ['run', 'device:matrix'] });
    if (savePath) {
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
    }
  }
  if (args.browser === 'save' || args.browser === 'all') {
    if (!savePath) {
      throw new Error(`--browser=${args.browser} requires a real .fm save (--save=...)`);
    }
    if (args.browser === 'save') {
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

  const totalSteps = 12 + browserSteps.length;
  let step = 0;
  const pythonBin = resolvePythonBin();

  runSyncStep(++step, totalSteps, 'python py_compile', pythonBin, ['-m', 'py_compile', ...pyFiles]);
  runSyncStep(
    ++step,
    totalSteps,
    'python unit tests',
    pythonBin,
    ['-m', 'unittest', 'discover', '-s', 'tests/python'],
    (out, err) => {
      const m = (out + '\n' + err).match(/Ran \d+ tests in [\d.]+s[\s\S]*$/m);
      return m ? m[0].replace(/\s+/g, ' ').trim() : 'ok';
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
  runSyncStep(++step, totalSteps, 'check:fmsave:sync', 'npm', ['run', 'check:fmsave:sync'], (out) =>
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
        .filter((line) => /^(?:Coverage:|PASS:|FAIL:)/.test(line))
        .join(' | '),
  );
  runSyncStep(++step, totalSteps, 'build (vite build)', 'npm', ['run', 'build'], (out) => {
    const built = out.match(/✓ built in [\d.]+s/);
    const precache = out.match(/precache\s+[^\n]+/);
    return [built?.[0], precache?.[0]].filter(Boolean).join(' · ');
  });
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

main().catch((error) => {
  console.error(error?.message || String(error));
  process.exit(1);
});
