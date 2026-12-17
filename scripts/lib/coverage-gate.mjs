/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tiered Node coverage evaluator and unloaded-file ratchet (R316/R415).
 * Partitions merged V8 coverage summaries into three independent tiers:
 *   - Core TS (src .ts): 94% lines / 82% branches / 92% functions
 *   - Server (server .ts + server.ts): 95% lines / 85% branches / 88% functions
 *   - React UI (src .tsx): 84% lines / 69% branches / 67% functions
 *
 * Scans the filesystem for all runtime `.ts` and `.tsx` source files (excluding
 * tests, test harnesses, and type-only declarations) and enforces an unloaded
 * baseline manifest so zero new untested runtime files can enter `main`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { transformSync } from 'esbuild';
import { checkCoverageThresholds } from './coverage-merge.mjs';

export const DEFAULT_BASELINE_MANIFEST_PATH = 'scripts/coverage-unloaded-baseline.json';

export const COVERAGE_TIERS = [
  {
    id: 'core',
    label: 'Core TS',
    scope: 'src/**/*.ts',
    thresholds: { lines: 94, branches: 82, functions: 92 },
  },
  {
    id: 'server',
    label: 'Server',
    scope: 'server/**/*.ts, server.ts',
    thresholds: { lines: 95, branches: 85, functions: 88 },
  },
  {
    id: 'react',
    label: 'React UI',
    scope: 'src/**/*.tsx',
    thresholds: { lines: 84, branches: 69, functions: 67 },
  },
];

export const EXCLUDED_TEST_HARNESS_PREFIXES = ['src/test/', 'src/testUtils/'];

function pct(covered, total) {
  if (!total) return 100;
  return (covered / total) * 100;
}

export function normalizeRepoPath(filePath, repoRoot = process.cwd()) {
  const rel = isAbsolute(filePath) ? relative(repoRoot, filePath) : filePath;
  return rel.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isTestFile(relPath) {
  return relPath.endsWith('.test.ts') || relPath.endsWith('.test.tsx');
}

export function isExcludedTestHarnessFile(relPath) {
  return EXCLUDED_TEST_HARNESS_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

export function classifyCoverageTier(relPath) {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (isTestFile(normalized) || normalized.endsWith('.d.ts')) return null;
  if (isExcludedTestHarnessFile(normalized)) return null;
  if (
    normalized === 'server.ts' ||
    (normalized.startsWith('server/') && normalized.endsWith('.ts'))
  ) {
    return 'server';
  }
  if (normalized.startsWith('src/') && normalized.endsWith('.tsx')) {
    return 'react';
  }
  if (normalized.startsWith('src/') && normalized.endsWith('.ts')) {
    return 'core';
  }
  return null;
}

function collectTestFilesInDir(dir, repoRoot, recursive) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (recursive) {
        results.push(...collectTestFilesInDir(full, repoRoot, true));
      }
    } else if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) {
      results.push(normalizeRepoPath(full, repoRoot));
    }
  }
  return results.sort();
}

export function discoverTestFiles(repoRoot = process.cwd()) {
  const discovered = new Set([
    ...collectTestFilesInDir(repoRoot, repoRoot, false),
    ...collectTestFilesInDir(join(repoRoot, 'src'), repoRoot, true),
    ...collectTestFilesInDir(join(repoRoot, 'server'), repoRoot, true),
  ]);
  return Array.from(discovered).sort();
}

export function isTypeOnlySourceFile(absFilePath) {
  if (absFilePath.endsWith('.d.ts')) return true;
  const code = readFileSync(absFilePath, 'utf8');
  const loader = absFilePath.endsWith('.tsx') ? 'tsx' : 'ts';
  const result = transformSync(code, { loader, format: 'esm' });
  const stripped = result.code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*/g, '')
    .trim();
  return !stripped || stripped === 'export {};';
}

function walkSourceFiles(dir, repoRoot, results) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, repoRoot, results);
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      const rel = normalizeRepoPath(full, repoRoot);
      if (classifyCoverageTier(rel) !== null) {
        results.push(rel);
      }
    }
  }
}

/**
 * @param {string} [repoRoot]
 * @param {{ knownLoadedPaths?: Set<string> | null }} [options]
 */
export function discoverRuntimeSourceFiles(
  repoRoot = process.cwd(),
  { knownLoadedPaths = undefined } = {},
) {
  const candidates = [];
  walkSourceFiles(join(repoRoot, 'src'), repoRoot, candidates);
  walkSourceFiles(join(repoRoot, 'server'), repoRoot, candidates);
  const rootServer = join(repoRoot, 'server.ts');
  if (existsSync(rootServer)) {
    candidates.push('server.ts');
  }

  candidates.sort();
  const runtimeFiles = [];
  for (const rel of candidates) {
    if (knownLoadedPaths && knownLoadedPaths.has(rel)) {
      runtimeFiles.push(rel);
      continue;
    }
    if (!isTypeOnlySourceFile(join(repoRoot, rel))) {
      runtimeFiles.push(rel);
    }
  }
  return runtimeFiles;
}

export function loadUnloadedBaseline(manifestPath) {
  if (!existsSync(manifestPath)) {
    return { ts: [], tsx: [], all: new Set() };
  }
  const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const ts = Array.isArray(parsed.ts) ? parsed.ts.map((p) => String(p).replace(/\\/g, '/')) : [];
  const tsx = Array.isArray(parsed.tsx) ? parsed.tsx.map((p) => String(p).replace(/\\/g, '/')) : [];
  return {
    ts: Array.from(new Set(ts)).sort(),
    tsx: Array.from(new Set(tsx)).sort(),
    all: new Set([...ts, ...tsx]),
  };
}

function aggregateTierFiles(files) {
  let totalLineCount = 0;
  let coveredLineCount = 0;
  let totalBranchCount = 0;
  let coveredBranchCount = 0;
  let totalFunctionCount = 0;
  let coveredFunctionCount = 0;

  for (const file of files) {
    totalLineCount += file.totalLineCount ?? 0;
    coveredLineCount += file.coveredLineCount ?? 0;
    totalBranchCount += file.totalBranchCount ?? 0;
    coveredBranchCount += file.coveredBranchCount ?? 0;
    totalFunctionCount += file.totalFunctionCount ?? 0;
    coveredFunctionCount += file.coveredFunctionCount ?? 0;
  }

  return {
    loadedFileCount: files.length,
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

/**
 * @param {{
 *   mergedSummary: { files?: Array<{
 *     path: string,
 *     totalLineCount?: number,
 *     coveredLineCount?: number,
 *     totalBranchCount?: number,
 *     coveredBranchCount?: number,
 *     totalFunctionCount?: number,
 *     coveredFunctionCount?: number,
 *   }> },
 *   repoRoot?: string,
 *   baseline?: { ts?: string[], tsx?: string[], all?: Set<string> } | Set<string> | null,
 *   baselinePath?: string,
 *   runtimeFiles?: string[] | null,
 *   tiers?: typeof COVERAGE_TIERS,
 * }} options
 */
export function evaluateTieredCoverage({
  mergedSummary,
  repoRoot = process.cwd(),
  baseline = undefined,
  baselinePath = join(repoRoot, DEFAULT_BASELINE_MANIFEST_PATH),
  runtimeFiles = undefined,
  tiers = COVERAGE_TIERS,
}) {
  const loadedByRel = new Map();
  const tierFiles = new Map(tiers.map((tier) => [tier.id, []]));

  for (const file of mergedSummary?.files ?? []) {
    if (!file?.path) continue;
    const rel = normalizeRepoPath(file.path, repoRoot);
    const tierId = classifyCoverageTier(rel);
    if (!tierId || !tierFiles.has(tierId)) continue;
    loadedByRel.set(rel, file);
    tierFiles.get(tierId).push(file);
  }

  const tierResults = [];
  const thresholdFailures = [];

  for (const tier of tiers) {
    const files = tierFiles.get(tier.id) ?? [];
    const totals = aggregateTierFiles(files);
    const rawFailures = checkCoverageThresholds(totals, tier.thresholds);
    const prefixedFailures = rawFailures.map((msg) => `[${tier.label}] ${msg}`);
    thresholdFailures.push(...prefixedFailures);
    tierResults.push({
      id: tier.id,
      label: tier.label,
      scope: tier.scope,
      thresholds: tier.thresholds,
      totals,
      passed: prefixedFailures.length === 0,
      failures: prefixedFailures,
    });
  }

  const resolvedBaseline = baseline ?? loadUnloadedBaseline(baselinePath);
  const baselineSet =
    resolvedBaseline instanceof Set
      ? resolvedBaseline
      : new Set(
          resolvedBaseline.all ?? [...(resolvedBaseline.ts ?? []), ...(resolvedBaseline.tsx ?? [])],
        );

  const resolvedRuntimeFiles =
    runtimeFiles ??
    discoverRuntimeSourceFiles(repoRoot, {
      knownLoadedPaths: new Set(loadedByRel.keys()),
    });
  const runtimeFileSet = new Set(resolvedRuntimeFiles);

  const unloadedAll = [];
  for (const rel of resolvedRuntimeFiles) {
    const loaded = loadedByRel.get(rel);
    const hasZeroCoverage =
      !loaded || ((loaded.totalLineCount ?? 0) > 0 && (loaded.coveredLineCount ?? 0) === 0);
    if (hasZeroCoverage) {
      unloadedAll.push(rel);
    }
  }
  unloadedAll.sort();
  const unloadedSet = new Set(unloadedAll);

  const trackedUnloaded = unloadedAll.filter((rel) => baselineSet.has(rel));
  const unexpectedUnloaded = unloadedAll.filter((rel) => !baselineSet.has(rel));
  const staleBaseline = Array.from(baselineSet)
    .filter((rel) => !unloadedSet.has(rel) || !runtimeFileSet.has(rel))
    .sort();

  const unloadedTs = unloadedAll.filter((rel) => rel.endsWith('.ts'));
  const unloadedTsx = unloadedAll.filter((rel) => rel.endsWith('.tsx'));

  const unloadedFailures = unexpectedUnloaded.map(
    (rel) =>
      `Unlisted runtime file has 0% test coverage: ${rel} — add tests covering this file before merging.`,
  );
  const staleBaselineFailures = staleBaseline.map(
    (rel) =>
      `Stale baseline file now has coverage (or was removed): ${rel} — remove it from ${DEFAULT_BASELINE_MANIFEST_PATH} to ratchet down.`,
  );
  const warnings = [];

  const failures = [...thresholdFailures, ...unloadedFailures, ...staleBaselineFailures];

  return {
    passed: failures.length === 0,
    tiers: tierResults,
    unloaded: {
      totalCount: unloadedAll.length,
      tsCount: unloadedTs.length,
      tsxCount: unloadedTsx.length,
      trackedCount: trackedUnloaded.length,
      tracked: trackedUnloaded,
      unexpected: unexpectedUnloaded,
      staleBaseline,
      ts: unloadedTs,
      tsx: unloadedTsx,
    },
    failures,
    warnings,
  };
}

export function formatTieredCoverageOutput(evaluation, { quiet = false } = {}) {
  const lines = [];
  if (!quiet) {
    lines.push('', '# Tiered Node coverage report (shared + component + isolated suites)');
  }

  for (const tier of evaluation.tiers) {
    const { totals, thresholds } = tier;
    const statusTag = tier.passed ? '' : ' [FAIL]';
    lines.push(
      `Coverage (${tier.label}): ${totals.coveredLinePercent.toFixed(2)}% lines | ${totals.coveredBranchPercent.toFixed(2)}% branches | ${totals.coveredFunctionPercent.toFixed(2)}% functions (${totals.loadedFileCount} files, floor ${thresholds.lines}/${thresholds.branches}/${thresholds.functions})${statusTag}`,
    );
  }

  const u = evaluation.unloaded;
  const unloadedStatusTag = u.unexpected.length > 0 || u.staleBaseline.length > 0 ? ' [FAIL]' : '';
  lines.push(
    `Coverage (Unloaded): ${u.totalCount} files (${u.tsCount} .ts, ${u.tsxCount} .tsx; ${u.trackedCount} tracked, ${u.unexpected.length} unexpected, ${u.staleBaseline.length} stale)${unloadedStatusTag}`,
  );

  for (const warning of evaluation.warnings) {
    lines.push(`WARN: ${warning}`);
  }
  for (const failure of evaluation.failures) {
    lines.push(`FAIL: ${failure}`);
  }

  return `${lines.join('\n')}\n`;
}

function mdCode(value) {
  return '`' + String(value) + '`';
}

export function formatCoverageStepSummaryMarkdown(evaluation) {
  const lines = [
    '### Tiered Node Coverage Summary',
    '',
    '| Tier | Scope | Files | Lines | Branches | Functions | Floors (L / B / F) | Status |',
    '| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :---: |',
  ];

  for (const tier of evaluation.tiers) {
    const { totals, thresholds } = tier;
    const status = tier.passed ? 'PASS' : 'FAIL';
    lines.push(
      `| ${tier.label} | ${mdCode(tier.scope)} | ${totals.loadedFileCount} | ${totals.coveredLinePercent.toFixed(2)}% | ${totals.coveredBranchPercent.toFixed(2)}% | ${totals.coveredFunctionPercent.toFixed(2)}% | ${thresholds.lines}% / ${thresholds.branches}% / ${thresholds.functions}% | ${status} |`,
    );
  }

  const u = evaluation.unloaded;
  lines.push(
    '',
    `**Unloaded runtime files:** ${u.totalCount} total (${mdCode(u.tsCount)} ${mdCode('.ts')}, ${mdCode(u.tsxCount)} ${mdCode('.tsx')}) · ${u.trackedCount} tracked · ${u.unexpected.length} unexpected · ${u.staleBaseline.length} stale baseline entries`,
  );

  if (u.unexpected.length > 0) {
    lines.push('', '**Unexpected unloaded files (failing gate):**');
    for (const file of u.unexpected) {
      lines.push(`- ${mdCode(file)}`);
    }
  }
  if (u.staleBaseline.length > 0) {
    lines.push('', '**Stale baseline files (failing gate — remove from ratchet manifest):**');
    for (const file of u.staleBaseline) {
      lines.push(`- ${mdCode(file)}`);
    }
  }

  return `${lines.join('\n')}\n`;
}
