#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Fast, read-only staged-file pre-commit runner invoked by `.githooks/pre-commit`.
 * Runs oxlint, Prettier (`--check`), Python `py_compile` (with
 * `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache`), the formatting contract check
 * (`src/components/` and `src/utils/`), and the offline fmsave / FM27 release
 * sync check on matching staged files without mutating the working tree.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = process.cwd();
const PYCACHE_DIR = '/tmp/fm27-pycache';
const OXLINT_EXACT_FILES = new Set([
  'server.ts',
  'vite.config.ts',
  'public/fm-save-worker.js',
  'evals/analyst/fm27-provider.mjs',
  'evals/analyst/fm27-guardrail-assert.mjs',
]);
const PRETTIER_EXACT_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'vercel.json',
  'server.ts',
  'vite.config.ts',
  'public/fm-save-worker.js',
  'evals/analyst/fm27-provider.mjs',
  'evals/analyst/fm27-guardrail-assert.mjs',
]);
const FMSAVE_SYNC_FILES = new Set([
  'config/fmsave-release.json',
  'Dockerfile',
  'requirements-fmsave.txt',
  'public/fm-save-worker.js',
  'public/fm_layout_patcher.py',
  '.github/workflows/ci.yml',
  '.github/workflows/smoke-e2e.yml',
  '.github/workflows/release.yml',
  'src/utils/fm27SaveCompatibility.ts',
  'src/data/fm27KnowledgeBase.ts',
  'src/data/fm27PatchVersion.ts',
  'src/data/fm27GuidanceRegistry.ts',
  'docs/save-compatibility-matrix.md',
  'docs/upstream-fmsave-watch.md',
  'docs/release-process.md',
  'AGENTS.md',
]);

function getStagedFiles() {
  const result = spawnSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error) {
    console.error(`pre-commit: failed to run git: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    if (result.stderr) console.error(result.stderr.trimEnd());
    process.exit(result.status ?? 1);
  }
  return (result.stdout || '')
    .split('\0')
    .filter(Boolean)
    .map((file) => file.replace(/\\/g, '/'));
}

export function isOxlintFile(file) {
  if (OXLINT_EXACT_FILES.has(file)) return true;
  return /^(?:src|server|scripts)\/.*\.(?:ts|tsx|js|mjs)$/.test(file);
}

export function isPrettierFile(file) {
  if (PRETTIER_EXACT_FILES.has(file)) return true;
  if (/^\.github\/.*\.yml$/.test(file)) return true;
  if (/^scripts\/.*\.mjs$/.test(file)) return true;
  if (/^server\/.*\.ts$/.test(file)) return true;
  if (/^src\/.*\.(?:ts|tsx|css)$/.test(file)) return true;
  return false;
}

export function isPublicPythonFile(file) {
  return /^public\/[^/]+\.py$/.test(file);
}

export function isFormattingContractFile(file) {
  return (
    /^src\/(?:components|utils)\/.*\.(?:ts|tsx)$/.test(file) &&
    !file.endsWith('.test.ts') &&
    !file.endsWith('.test.tsx')
  );
}

export function isFmsaveSyncFile(file) {
  return FMSAVE_SYNC_FILES.has(file) || /^\.github\/workflows\/[^/]+\.yml$/.test(file);
}

function runCheck(label, command, args, env = process.env) {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    env,
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`pre-commit: failed to launch ${label} (${command}): ${result.error.message}`);
    return false;
  }
  if (result.status !== 0) {
    console.error(`pre-commit: ${label} failed (exit code ${result.status ?? 1}).`);
    return false;
  }
  return true;
}

function main() {
  const stagedFiles = getStagedFiles();
  if (stagedFiles.length === 0) {
    process.exit(0);
  }

  const oxlintFiles = stagedFiles.filter(isOxlintFile);
  const prettierFiles = stagedFiles.filter(isPrettierFile);
  const pythonFiles = stagedFiles.filter(isPublicPythonFile);
  const needsFormattingContract = stagedFiles.some(isFormattingContractFile);
  const needsFmsaveSync = stagedFiles.some(isFmsaveSyncFile);

  if (
    oxlintFiles.length === 0 &&
    prettierFiles.length === 0 &&
    pythonFiles.length === 0 &&
    !needsFormattingContract &&
    !needsFmsaveSync
  ) {
    process.exit(0);
  }

  let ok = true;

  if (oxlintFiles.length > 0) {
    console.log(`pre-commit: oxlint (${oxlintFiles.length} file(s))`);
    if (!runCheck('oxlint', 'npx', ['--no-install', 'oxlint', ...oxlintFiles])) {
      ok = false;
    }
  }

  if (prettierFiles.length > 0) {
    console.log(`pre-commit: prettier --check (${prettierFiles.length} file(s))`);
    if (
      !runCheck('prettier --check', 'npx', [
        '--no-install',
        'prettier',
        '--check',
        ...prettierFiles,
      ])
    ) {
      ok = false;
    }
  }

  if (pythonFiles.length > 0) {
    mkdirSync(PYCACHE_DIR, { recursive: true });
    console.log(`pre-commit: python3 -m py_compile (${pythonFiles.length} file(s))`);
    const pyEnv = { ...process.env, PYTHONPYCACHEPREFIX: PYCACHE_DIR };
    if (
      !runCheck('python3 -m py_compile', 'python3', ['-m', 'py_compile', ...pythonFiles], pyEnv)
    ) {
      ok = false;
    }
  }

  if (needsFormattingContract) {
    console.log('pre-commit: check-formatting-contract');
    if (!runCheck('check-formatting-contract', 'node', ['scripts/check-formatting-contract.mjs'])) {
      ok = false;
    }
  }

  if (needsFmsaveSync) {
    console.log('pre-commit: check-fmsave-sync');
    if (!runCheck('check-fmsave-sync', 'node', ['scripts/check-fmsave-sync.mjs'])) {
      ok = false;
    }
  }

  if (!ok) {
    console.error(
      'pre-commit: one or more staged checks failed. Fix the issues above and re-stage before committing.',
    );
    process.exit(1);
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main();
}
