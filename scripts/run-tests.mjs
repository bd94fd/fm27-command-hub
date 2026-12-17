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
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import {
  checkCoverageThresholds,
  formatMergedCoverageOutput,
  mergeCoverageSummaries,
} from './lib/coverage-merge.mjs';

const REPO_ROOT = process.cwd();
const ISOLATED_TESTS = new Set(['server/fmDecodeStress.test.ts']);
const COVERAGE_THRESHOLDS = { lines: 92, branches: 79, functions: 89 };

function collectTestFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTestFiles(full));
    } else if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) {
      results.push(relative(REPO_ROOT, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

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

const allTests = [
  ...collectTestFiles(join(REPO_ROOT, 'src')),
  ...collectTestFiles(join(REPO_ROOT, 'server')),
];
const componentTests = allTests.filter((file) => file.endsWith('.test.tsx'));
const unitTests = allTests.filter((file) => file.endsWith('.test.ts'));
const sharedTests = unitTests.filter((file) => !ISOLATED_TESTS.has(file));
const isolatedTests = unitTests.filter((file) => ISOLATED_TESTS.has(file));

const baseReporter = quiet ? './scripts/lib/quiet-unit-reporter.mjs' : 'spec';
const reporterArgs = quiet ? ['--test-reporter=./scripts/lib/quiet-test-reporter.mjs'] : [];

const unitCoverageIncludeArgs = coverage
  ? [
      '--experimental-test-coverage',
      '--test-coverage-include=src/**/*.ts',
      '--test-coverage-include=server/**/*.ts',
      '--test-coverage-exclude=**/*.test.ts',
      '--test-coverage-exclude=src/test/**',
    ]
  : [];

const componentCoverageArgs = coverage
  ? [
      '--experimental-test-coverage',
      '--test-coverage-include=src/**/*.tsx',
      '--test-coverage-exclude=**/*.test.tsx',
    ]
  : [];

const aggregateUnitCoverage = coverage && isolatedTests.length > 0;
const coverageDumpFiles = [];

function buildUnitRunArgs(files, extraArgs = []) {
  if (!aggregateUnitCoverage) {
    const thresholdArgs = coverage
      ? [
          `--test-coverage-lines=${COVERAGE_THRESHOLDS.lines}`,
          `--test-coverage-branches=${COVERAGE_THRESHOLDS.branches}`,
          `--test-coverage-functions=${COVERAGE_THRESHOLDS.functions}`,
        ]
      : [];
    return [
      '--import',
      'tsx',
      '--test',
      ...extraArgs,
      ...unitCoverageIncludeArgs,
      ...thresholdArgs,
      ...reporterArgs,
      ...files,
    ];
  }

  const dumpPath = join(tmpdir(), `fm27-cov-${randomUUID()}.json`);
  coverageDumpFiles.push(dumpPath);
  return [
    '--import',
    'tsx',
    '--test',
    ...extraArgs,
    ...unitCoverageIncludeArgs,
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
  const mainRun = spawnSync(
    process.execPath,
    buildUnitRunArgs(sharedTests, ['--experimental-test-isolation=none']),
    { cwd: REPO_ROOT, stdio: 'inherit' },
  );
  if (mainRun.status !== 0) {
    exitWithCleanup(mainRun.status ?? 1);
  }

  if (componentTests.length > 0) {
    const componentRun = spawnSync(
      process.execPath,
      ['--import', 'tsx', '--test', ...componentCoverageArgs, ...reporterArgs, ...componentTests],
      { cwd: REPO_ROOT, stdio: 'inherit' },
    );
    if (componentRun.status !== 0) {
      exitWithCleanup(componentRun.status ?? 1);
    }
  }

  if (isolatedTests.length > 0) {
    const isoRun = spawnSync(process.execPath, buildUnitRunArgs(isolatedTests), {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    if (isoRun.status !== 0) {
      exitWithCleanup(isoRun.status ?? 1);
    }
  }

  if (aggregateUnitCoverage) {
    const summaries = coverageDumpFiles.map(readCoverageDump).filter(Boolean);
    const merged = mergeCoverageSummaries(summaries);
    process.stdout.write(formatMergedCoverageOutput(merged, { quiet, repoRoot: REPO_ROOT }));
    const thresholdFailures = checkCoverageThresholds(merged.totals, COVERAGE_THRESHOLDS);
    if (thresholdFailures.length > 0) {
      for (const msg of thresholdFailures) {
        console.error(`FAIL: ${msg}`);
      }
      exitWithCleanup(1);
    }
  }
} finally {
  cleanupCoverageDumps();
}
