#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Fast unit & component test runner (R162, R637).
 * Runs all non-isolated unit test files under `src/` and `server/` in one Node
 * process via `--experimental-test-isolation=none`, batches `.test.tsx`
 * component tests round-robin across 2–4 bounded parallel shared-worker batch
 * entry files (`--test-concurrency=N`) so Node natively merges raw V8
 * byte-offset coverage across all component workers, and keeps explicit
 * allowlists (`ISOLATED_TESTS` and `ISOLATED_COMPONENT_TESTS`) in isolated
 * processes so peak heap/RSS budgets and process-global tests remain accurate.
 */

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  applyPerFileBaselineRatchet,
  DEFAULT_PER_FILE_MANIFEST_PATH,
  discoverTestFiles,
  evaluateTieredCoverage,
  formatTieredCoverageOutput,
} from './lib/coverage-gate.mjs';
import { mergeCoverageSummaries } from './lib/coverage-merge.mjs';

const REPO_ROOT = process.cwd();
export const ISOLATED_TESTS = new Set(['server/fmDecodeStress.test.ts']);
export const ISOLATED_COMPONENT_TESTS = new Set([
  'src/components/recruitment/WindowTransferPlannerPanel.test.tsx',
]);

const MIN_COMPONENT_WORKERS = 2;
const MAX_COMPONENT_WORKERS = 4;

export function resolveComponentWorkerCount(fileCount, cpuCount = availableParallelism()) {
  if (fileCount <= 0) return 0;
  if (fileCount === 1) return 1;
  const boundedByCpu = Math.max(
    MIN_COMPONENT_WORKERS,
    Math.min(MAX_COMPONENT_WORKERS, Math.max(1, Math.floor(cpuCount || MIN_COMPONENT_WORKERS))),
  );
  return Math.min(fileCount, boundedByCpu);
}

export function partitionTestFiles(files, workerCount) {
  if (files.length === 0 || workerCount <= 0) return [];
  const count = Math.min(files.length, workerCount);
  const buckets = Array.from({ length: count }, () => []);
  for (let i = 0; i < files.length; i += 1) {
    buckets[i % count].push(files[i]);
  }
  return buckets.filter((bucket) => bucket.length > 0);
}

function readCoverageDump(filePath) {
  if (!existsSync(filePath)) return null;
  const raw = readFileSync(filePath, 'utf8').trim();
  if (!raw) return null;
  const lines = raw.split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

async function runCli() {
  const args = new Set(process.argv.slice(2));
  const quiet = args.has('--quiet');
  const coverage = args.has('--coverage');
  const updateBaseline = args.has('--update-baseline');

  const allTests = discoverTestFiles(REPO_ROOT);
  const componentTests = allTests.filter((file) => file.endsWith('.test.tsx'));
  const unitTests = allTests.filter((file) => file.endsWith('.test.ts'));
  const sharedTests = unitTests.filter((file) => !ISOLATED_TESTS.has(file));
  const isolatedTests = unitTests.filter((file) => ISOLATED_TESTS.has(file));
  const batchedComponentTests = componentTests.filter(
    (file) => !ISOLATED_COMPONENT_TESTS.has(file),
  );
  const isolatedComponentTests = componentTests.filter((file) =>
    ISOLATED_COMPONENT_TESTS.has(file),
  );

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
  const tempBatchFiles = [];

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

  function cleanupTempFiles() {
    for (const dumpPath of coverageDumpFiles) {
      rmSync(dumpPath, { force: true });
    }
    for (const batchPath of tempBatchFiles) {
      rmSync(batchPath, { force: true });
    }
  }

  function exitWithCleanup(code) {
    cleanupTempFiles();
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

    if (batchedComponentTests.length > 0) {
      const workerCount = resolveComponentWorkerCount(batchedComponentTests.length);
      const batches = partitionTestFiles(batchedComponentTests, workerCount);
      const batchEntryFiles = batches.map((batch, idx) => {
        const entryPath = join(tmpdir(), `fm27-comp-batch-${randomUUID()}-${idx}.mjs`);
        // Use static `import` statements (not `await import(...)`) so Node/tsx
        // finishes transpiling and evaluating the entire batch before node:test
        // starts executing earlier suites' async `waitFor` timers.
        const imports = batch
          .map((file) => `import ${JSON.stringify(pathToFileURL(resolve(REPO_ROOT, file)).href)};`)
          .join('\n');
        writeFileSync(entryPath, `${imports}\n`, 'utf8');
        tempBatchFiles.push(entryPath);
        return entryPath;
      });
      const componentRun = spawnSync(
        process.execPath,
        buildRunArgs(batchEntryFiles, [`--test-concurrency=${workerCount}`]),
        { cwd: REPO_ROOT, stdio: 'inherit' },
      );
      if (componentRun.status !== 0) {
        exitWithCleanup(componentRun.status ?? 1);
      }
    }

    if (isolatedComponentTests.length > 0) {
      const isoCompRun = spawnSync(process.execPath, buildRunArgs(isolatedComponentTests), {
        cwd: REPO_ROOT,
        stdio: 'inherit',
      });
      if (isoCompRun.status !== 0) {
        exitWithCleanup(isoCompRun.status ?? 1);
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
      let evaluation = evaluateTieredCoverage({
        mergedSummary: merged,
        repoRoot: REPO_ROOT,
      });

      if (updateBaseline) {
        const manifestPath = join(REPO_ROOT, DEFAULT_PER_FILE_MANIFEST_PATH);
        const currentManifest = existsSync(manifestPath)
          ? JSON.parse(readFileSync(manifestPath, 'utf8'))
          : { files: {} };
        const ratcheted = applyPerFileBaselineRatchet(currentManifest, evaluation);
        if (ratcheted.changed) {
          writeFileSync(manifestPath, `${JSON.stringify(ratcheted.manifest, null, 2)}\n`, 'utf8');
          process.stdout.write(
            `Updated ${DEFAULT_PER_FILE_MANIFEST_PATH}: ${ratcheted.updatedCount} ratcheted, ${ratcheted.removedCount} removed.\n`,
          );
          evaluation = evaluateTieredCoverage({
            mergedSummary: merged,
            repoRoot: REPO_ROOT,
          });
        }
      }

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
    cleanupTempFiles();
  }
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  await runCli();
}
