#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Fast unit-test runner (R162).
 * Runs all unit test files under `src/` and `server/` in one Node process via
 * `--experimental-test-isolation=none` (~4–5x faster than spawning 190+ tsx
 * child processes), while keeping process-memory stress tests
 * (`server/fmDecodeStress.test.ts`) in an isolated process so peak heap/RSS
 * budgets remain accurate.
 */

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  discoverTestFiles,
  evaluateTieredCoverage,
  formatTieredCoverageOutput,
} from './lib/coverage-gate.mjs';
import { mergeCoverageSummaries } from './lib/coverage-merge.mjs';

const REPO_ROOT = process.cwd();
const ISOLATED_TESTS = new Set(['server/fmDecodeStress.test.ts']);

function readCoverageDump(filePath) {
  if (!existsSync(filePath)) return null;
  const raw = readFileSync(filePath, 'utf8').trim();
  if (!raw) return null;
  const lines = raw.split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

const args = new Set(process.argv.slice(2));
const quiet = args.has('--quiet');
const coverage = args.has('--coverage');

const allTests = discoverTestFiles(REPO_ROOT);
const componentTests = allTests.filter((file) => file.endsWith('.test.tsx'));
const unitTests = allTests.filter((file) => file.endsWith('.test.ts'));
const sharedTests = unitTests.filter((file) => !ISOLATED_TESTS.has(file));
const isolatedTests = unitTests.filter((file) => ISOLATED_TESTS.has(file));

const baseReporter = quiet ? './scripts/lib/quiet-unit-reporter.mjs' : 'spec';
const reporterArgs = quiet ? ['--test-reporter=./scripts/lib/quiet-test-reporter.mjs'] : [];

const coverageIncludeArgs = coverage
  ? [
      '--experimental-test-coverage',
      '--test-coverage-include=src/**/*.ts',
      '--test-coverage-include=src/**/*.tsx',
      '--test-coverage-include=server/**/*.ts',
      '--test-coverage-include=server.ts',
      '--test-coverage-include=public/fm-save-worker.js',
      '--test-coverage-exclude=**/*.test.ts',
      '--test-coverage-exclude=**/*.test.tsx',
      '--test-coverage-exclude=src/test/**',
      '--test-coverage-exclude=src/testUtils/**',
    ]
  : [];

const coverageDumpFiles = [];

function buildRunArgs(files, extraArgs = []) {
  if (!coverage) {
    return [
      '--enable-source-maps',
      '--import',
      'tsx',
      '--test',
      ...extraArgs,
      ...reporterArgs,
      ...files,
    ];
  }

  // Omit --enable-source-maps under --experimental-test-coverage: Node's V8
  // coverage remapper misattributes TS type declarations/imports and
  // vm-evaluated `public/fm-save-worker.js` when source maps are enabled.
  const dumpPath = join(tmpdir(), `fm27-cov-${randomUUID()}.json`);
  coverageDumpFiles.push(dumpPath);
  return [
    '--import',
    'tsx',
    '--test',
    ...extraArgs,
    ...coverageIncludeArgs,
    `--test-reporter=${baseReporter}`,
    '--test-reporter-destination=stdout',
    '--test-reporter=./scripts/lib/coverage-dump-reporter.mjs',
    `--test-reporter-destination=${dumpPath}`,
    ...files,
  ];
}

function cleanupCoverageDumps() {
  for (const dumpPath of coverageDumpFiles) {
    rmSync(dumpPath, { force: true });
  }
}

function exitWithCleanup(code) {
  cleanupCoverageDumps();
  process.exit(code);
}

try {
  if (sharedTests.length > 0) {
    const mainRun = spawnSync(
      process.execPath,
      buildRunArgs(sharedTests, ['--experimental-test-isolation=none']),
      { cwd: REPO_ROOT, stdio: 'inherit' },
    );
    if (mainRun.status !== 0) {
      exitWithCleanup(mainRun.status ?? 1);
    }
  }

  if (componentTests.length > 0) {
    const componentRun = spawnSync(process.execPath, buildRunArgs(componentTests), {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    if (componentRun.status !== 0) {
      exitWithCleanup(componentRun.status ?? 1);
    }
  }

  if (isolatedTests.length > 0) {
    const isoRun = spawnSync(process.execPath, buildRunArgs(isolatedTests), {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    if (isoRun.status !== 0) {
      exitWithCleanup(isoRun.status ?? 1);
    }
  }

  if (coverage) {
    const summaries = coverageDumpFiles.map(readCoverageDump).filter(Boolean);
    const merged = mergeCoverageSummaries(summaries);
    const evaluation = evaluateTieredCoverage({
      mergedSummary: merged,
      repoRoot: REPO_ROOT,
    });

    const summaryPath = (process.env.FM27_COVERAGE_SUMMARY_PATH || '').trim();
    if (summaryPath) {
      mkdirSync(dirname(summaryPath), { recursive: true });
      writeFileSync(summaryPath, `${JSON.stringify(evaluation, null, 2)}\n`, 'utf8');
    }

    process.stdout.write(formatTieredCoverageOutput(evaluation, { quiet }));
    if (!evaluation.passed) {
      exitWithCleanup(1);
    }
  }
} finally {
  cleanupCoverageDumps();
}
