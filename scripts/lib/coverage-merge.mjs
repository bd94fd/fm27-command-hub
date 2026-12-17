/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure V8 coverage summary merger for `scripts/run-tests.mjs`.
 * Combines `node:test` `test:coverage` JSON summaries produced by separate Node
 * processes (`sharedTests` and `isolatedTests`) so per-file and total line,
 * branch, and function percentages reflect the full backend + frontend suite.
 */

import { relative } from 'node:path';

function pct(covered, total) {
  if (!total) return 100;
  return (covered / total) * 100;
}

function mergeLines(aLines = [], bLines = []) {
  const byLine = new Map();
  for (const item of aLines) {
    byLine.set(item.line, (byLine.get(item.line) ?? 0) + (item.count ?? 0));
  }
  for (const item of bLines) {
    byLine.set(item.line, (byLine.get(item.line) ?? 0) + (item.count ?? 0));
  }
  return Array.from(byLine.entries())
    .sort((x, y) => x[0] - y[0])
    .map(([line, count]) => ({ line, count }));
}

function mergeIndexedItems(aItems = [], bItems = [], keyFn) {
  if (
    aItems.length === bItems.length &&
    aItems.every((item, idx) => keyFn(item) === keyFn(bItems[idx]))
  ) {
    return aItems.map((item, idx) => ({
      ...item,
      count: (item.count ?? 0) + (bItems[idx].count ?? 0),
    }));
  }

  const merged = new Map();
  const addList = (list) => {
    const ordinals = new Map();
    for (const item of list) {
      const baseKey = keyFn(item);
      const ord = ordinals.get(baseKey) ?? 0;
      ordinals.set(baseKey, ord + 1);
      const fullKey = `${baseKey}#${ord}`;
      const prev = merged.get(fullKey);
      if (prev) {
        prev.count += item.count ?? 0;
      } else {
        merged.set(fullKey, { ...item, count: item.count ?? 0 });
      }
    }
  };
  addList(aItems);
  addList(bItems);
  return Array.from(merged.values());
}

function computeFileMetrics(file) {
  const lines = file.lines ?? [];
  const branches = file.branches ?? [];
  const functions = file.functions ?? [];

  const totalLineCount = lines.length;
  const coveredLineCount = lines.filter((l) => (l.count ?? 0) > 0).length;
  const totalBranchCount = branches.length;
  const coveredBranchCount = branches.filter((b) => (b.count ?? 0) > 0).length;
  const totalFunctionCount = functions.length;
  const coveredFunctionCount = functions.filter((f) => (f.count ?? 0) > 0).length;

  return {
    path: file.path,
    lines,
    branches,
    functions,
    totalLineCount,
    coveredLineCount,
    coveredLinePercent: pct(coveredLineCount, totalLineCount),
    totalBranchCount,
    coveredBranchCount,
    coveredBranchPercent: pct(coveredBranchCount, totalBranchCount),
    totalFunctionCount,
    coveredFunctionCount,
    coveredFunctionPercent: pct(coveredFunctionCount, totalFunctionCount),
  };
}

export function mergeCoverageSummaries(summaries) {
  const filesByPath = new Map();
  const mergedPaths = new Set();

  for (const summary of summaries) {
    if (!summary?.files) continue;
    for (const file of summary.files) {
      if (!file?.path) continue;
      const existing = filesByPath.get(file.path);
      if (!existing) {
        filesByPath.set(file.path, computeFileMetrics(file));
      } else {
        mergedPaths.add(file.path);
        filesByPath.set(
          file.path,
          computeFileMetrics({
            path: file.path,
            lines: mergeLines(existing.lines, file.lines),
            branches: mergeIndexedItems(existing.branches, file.branches, (b) => String(b.line)),
            functions: mergeIndexedItems(
              existing.functions,
              file.functions,
              (f) => `${f.line}:${f.name ?? ''}`,
            ),
          }),
        );
      }
    }
  }

  const files = Array.from(filesByPath.values()).sort((a, b) => a.path.localeCompare(b.path));
  let totalLineCount = 0;
  let coveredLineCount = 0;
  let totalBranchCount = 0;
  let coveredBranchCount = 0;
  let totalFunctionCount = 0;
  let coveredFunctionCount = 0;

  for (const f of files) {
    totalLineCount += f.totalLineCount;
    coveredLineCount += f.coveredLineCount;
    totalBranchCount += f.totalBranchCount;
    coveredBranchCount += f.coveredBranchCount;
    totalFunctionCount += f.totalFunctionCount;
    coveredFunctionCount += f.coveredFunctionCount;
  }

  return {
    files,
    mergedPaths: Array.from(mergedPaths).sort(),
    totals: {
      totalLineCount,
      coveredLineCount,
      coveredLinePercent: pct(coveredLineCount, totalLineCount),
      totalBranchCount,
      coveredBranchCount,
      coveredBranchPercent: pct(coveredBranchCount, totalBranchCount),
      totalFunctionCount,
      coveredFunctionCount,
      coveredFunctionPercent: pct(coveredFunctionCount, totalFunctionCount),
    },
  };
}

export function checkCoverageThresholds(totals, thresholds) {
  const failures = [];
  if (totals.coveredLinePercent < thresholds.lines) {
    failures.push(
      `Line coverage ${totals.coveredLinePercent.toFixed(2)}% is below threshold ${thresholds.lines}%`,
    );
  }
  if (totals.coveredBranchPercent < thresholds.branches) {
    failures.push(
      `Branch coverage ${totals.coveredBranchPercent.toFixed(2)}% is below threshold ${thresholds.branches}%`,
    );
  }
  if (totals.coveredFunctionPercent < thresholds.functions) {
    failures.push(
      `Function coverage ${totals.coveredFunctionPercent.toFixed(2)}% is below threshold ${thresholds.functions}%`,
    );
  }
  return failures;
}

export function formatMergedCoverageOutput(
  merged,
  { quiet = false, repoRoot = process.cwd() } = {},
) {
  const { totals, files, mergedPaths } = merged;
  const summaryLine = `Coverage: ${totals.coveredLinePercent.toFixed(2)}% lines | ${totals.coveredBranchPercent.toFixed(2)}% branches | ${totals.coveredFunctionPercent.toFixed(2)}% functions`;
  if (quiet) {
    return `${summaryLine}\n`;
  }

  const lines = ['', '# Unified coverage report (shared + isolated suites)'];
  const mergedSet = new Set(mergedPaths);
  const highlighted = files.filter((f) => mergedSet.has(f.path));
  if (highlighted.length > 0) {
    lines.push('# Merged across isolated suites:');
    for (const f of highlighted) {
      const rel = relative(repoRoot, f.path).replace(/\\/g, '/');
      lines.push(
        `#   ${rel}: ${f.coveredLinePercent.toFixed(2)}% lines | ${f.coveredBranchPercent.toFixed(2)}% branches | ${f.coveredFunctionPercent.toFixed(2)}% functions`,
      );
    }
  }
  lines.push(summaryLine);
  return `${lines.join('\n')}\n`;
}
