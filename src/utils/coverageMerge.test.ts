/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Direct unit tests for `scripts/lib/coverage-merge.mjs` (R513).
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkCoverageThresholds,
  formatMergedCoverageOutput,
  mergeCoverageSummaries,
} from '../../scripts/lib/coverage-merge.mjs';

test('mergeCoverageSummaries handles empty/malformed summaries and zero-total metrics', () => {
  const empty = mergeCoverageSummaries([
    null,
    {},
    { files: [null, { lines: [] }] },
    {
      files: [
        {
          path: '/repo/src/empty.ts',
          lines: [],
          branches: [],
          functions: [],
        },
      ],
    },
  ]);

  assert.equal(empty.files.length, 1);
  assert.deepEqual(empty.mergedPaths, []);
  assert.equal(empty.totals.totalLineCount, 0);
  assert.equal(empty.totals.coveredLinePercent, 100);
  assert.equal(empty.totals.coveredBranchPercent, 100);
  assert.equal(empty.totals.coveredFunctionPercent, 100);
});

test('mergeCoverageSummaries merges matching-length lines, branches, and functions across suites', () => {
  const merged = mergeCoverageSummaries([
    {
      files: [
        {
          path: '/repo/src/b.ts',
          lines: [
            { line: 2, count: 1 },
            { line: 1, count: 0 },
          ],
          branches: [
            { line: 2, count: 1 },
            { line: 2, count: 0 },
          ],
          functions: [
            { line: 1, name: 'init', count: 1 },
            { line: 2, name: 'run', count: 0 },
          ],
        },
        {
          path: '/repo/src/a.ts',
          lines: [{ line: 1, count: 1 }],
          branches: [{ line: 1, count: 1 }],
          functions: [{ line: 1, name: 'alpha', count: 1 }],
        },
      ],
    },
    {
      files: [
        {
          path: '/repo/src/b.ts',
          lines: [
            { line: 1, count: 2 },
            { line: 2, count: 3 },
          ],
          branches: [
            { line: 2, count: 0 },
            { line: 2, count: 4 },
          ],
          functions: [
            { line: 1, name: 'init', count: 0 },
            { line: 2, name: 'run', count: 2 },
          ],
        },
      ],
    },
  ]);

  // Sorted by path
  assert.deepEqual(
    merged.files.map((f: { path: string }) => f.path),
    ['/repo/src/a.ts', '/repo/src/b.ts'],
  );
  assert.deepEqual(merged.mergedPaths, ['/repo/src/b.ts']);

  const fileB = merged.files[1];
  assert.deepEqual(fileB.lines, [
    { line: 1, count: 2 },
    { line: 2, count: 4 },
  ]);
  assert.equal(fileB.coveredLineCount, 2);
  assert.equal(fileB.coveredBranchCount, 2);
  assert.equal(fileB.coveredFunctionCount, 2);
  assert.equal(merged.totals.totalLineCount, 3);
  assert.equal(merged.totals.coveredLineCount, 3);
  assert.equal(merged.totals.coveredLinePercent, 100);
});

test('mergeCoverageSummaries falls back to ordinal keying when branch or function arrays differ in length or keys', () => {
  const merged = mergeCoverageSummaries([
    {
      files: [
        {
          path: '/repo/src/ordinal.ts',
          lines: [
            { line: 10, count: 1 },
            { line: 20, count: 0 },
          ],
          branches: [
            { line: 10, count: 1 },
            { line: 10, count: 0 },
          ],
          functions: [
            { line: 10, name: 'fnA', count: 1 },
            { line: 10, count: 0 },
          ],
        },
      ],
    },
    {
      files: [
        {
          path: '/repo/src/ordinal.ts',
          lines: [
            { line: 20, count: 1 },
            { line: 30, count: 0 },
          ],
          branches: [
            { line: 10, count: 0 },
            { line: 10, count: 2 },
            { line: 20, count: 0 },
          ],
          functions: [
            { line: 10, name: 'fnA', count: 2 },
            { line: 20, name: 'fnB', count: 1 },
            { line: 30, name: 'fnC', count: 0 },
          ],
        },
      ],
    },
  ]);

  assert.equal(merged.files.length, 1);
  const f = merged.files[0];
  assert.equal(f.totalLineCount, 3);
  assert.equal(f.coveredLineCount, 2);
  assert.equal(f.totalBranchCount, 3);
  assert.equal(f.coveredBranchCount, 2);
  assert.equal(f.totalFunctionCount, 4);
  assert.equal(f.coveredFunctionCount, 2);
});

test('checkCoverageThresholds reports only failing metrics and passes when all meet floors', () => {
  assert.deepEqual(
    checkCoverageThresholds(
      { coveredLinePercent: 95, coveredBranchPercent: 85, coveredFunctionPercent: 90 },
      { lines: 95, branches: 85, functions: 90 },
    ),
    [],
  );

  const failures = checkCoverageThresholds(
    { coveredLinePercent: 91.25, coveredBranchPercent: 79.5, coveredFunctionPercent: 88.1 },
    { lines: 95, branches: 85, functions: 90 },
  );
  assert.equal(failures.length, 3);
  assert.match(failures[0], /Line coverage 91\.25% is below threshold 95%/);
  assert.match(failures[1], /Branch coverage 79\.50% is below threshold 85%/);
  assert.match(failures[2], /Function coverage 88\.10% is below threshold 90%/);
});

test('formatMergedCoverageOutput renders quiet single-line summary and verbose merged-file breakdown', () => {
  const merged = mergeCoverageSummaries([
    {
      files: [
        {
          path: '/repo/src/shared.ts',
          lines: [{ line: 1, count: 1 }],
          branches: [{ line: 1, count: 0 }],
          functions: [{ line: 1, name: 'f', count: 1 }],
        },
      ],
    },
    {
      files: [
        {
          path: '/repo/src/shared.ts',
          lines: [{ line: 1, count: 2 }],
          branches: [{ line: 1, count: 1 }],
          functions: [{ line: 1, name: 'f', count: 1 }],
        },
      ],
    },
  ]);

  const quietOut = formatMergedCoverageOutput(merged, { quiet: true, repoRoot: '/repo' });
  assert.equal(quietOut, 'Coverage: 100.00% lines | 100.00% branches | 100.00% functions\n');

  const verboseOut = formatMergedCoverageOutput(merged, { quiet: false, repoRoot: '/repo' });
  assert.match(verboseOut, /# Unified coverage report/);
  assert.match(verboseOut, /# Merged across isolated suites:/);
  assert.match(
    verboseOut,
    /# {3}src\/shared\.ts: 100\.00% lines \| 100\.00% branches \| 100\.00% functions/,
  );

  const singleSuite = mergeCoverageSummaries([
    {
      files: [
        {
          path: '/repo/src/only.ts',
          lines: [{ line: 1, count: 1 }],
          branches: [],
          functions: [],
        },
      ],
    },
  ]);
  const singleOut = formatMergedCoverageOutput(singleSuite, { quiet: false, repoRoot: '/repo' });
  assert.doesNotMatch(singleOut, /# Merged across isolated suites:/);
  assert.match(singleOut, /Coverage: 100\.00% lines/);
});
