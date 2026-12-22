/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tiered Node coverage evaluator, unloaded-file ratchet, and per-file
 * line/branch/function floor ratchet (R316/R415/R513/R592/R724).
 * Partitions merged V8 coverage summaries into four independent tiers:
 *   - Core TS (src .ts): 98% lines / 88% branches / 96% functions (per-file 80% / 75% / 80%)
 *   - Server (server .ts + server.ts): 98% lines / 91% branches / 94% functions (per-file 85% / 85% / 80%)
 *   - React UI (src .tsx): 94% lines / 82% branches / 82% functions (per-file 70% / 65% / 70%)
 *   - Worker (public/fm-save-worker.js): 98% lines / 91% branches / 98% functions (per-file 95% / 90% / 95%)
 *
 * Scans the filesystem for all runtime `.ts`, `.tsx`, and worker `.js` source
 * files (excluding tests, test harnesses, and type-only declarations) and
 * enforces both the unloaded-file manifest and per-file metric ratchet manifest.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { transformSync } from 'esbuild';
import { checkCoverageThresholds } from './coverage-merge.mjs';

export const DEFAULT_BASELINE_MANIFEST_PATH = 'scripts/coverage-unloaded-baseline.json';
export const DEFAULT_PER_FILE_MANIFEST_PATH = 'scripts/coverage-per-file-baseline.json';
export const DEFAULT_PER_FILE_DRIFT_MARGIN = 2;

export const COVERAGE_TIERS = [
  {
    id: 'core',
    label: 'Core TS',
    scope: 'src/**/*.ts',
    thresholds: { lines: 98, branches: 88, functions: 96 },
    perFileMinLines: 80,
    perFileMinBranches: 75,
    perFileMinFunctions: 80,
  },
  {
    id: 'server',
    label: 'Server',
    scope: 'server/**/*.ts, server.ts',
    thresholds: { lines: 98, branches: 91, functions: 94 },
    perFileMinLines: 85,
    perFileMinBranches: 85,
    perFileMinFunctions: 80,
  },
  {
    id: 'react',
    label: 'React UI',
    scope: 'src/**/*.tsx',
    thresholds: { lines: 94, branches: 82, functions: 82 },
    perFileMinLines: 70,
    perFileMinBranches: 65,
    perFileMinFunctions: 70,
  },
  {
    id: 'worker',
    label: 'Worker',
    scope: 'public/fm-save-worker.js',
    thresholds: { lines: 98, branches: 91, functions: 98 },
    perFileMinLines: 95,
    perFileMinBranches: 90,
    perFileMinFunctions: 95,
  },
];

export const PER_FILE_METRICS = [
  {
    key: 'lines',
    label: 'line',
    plural: 'lines',
    floorField: 'perFileMinLines',
    totalField: 'totalLineCount',
    coveredField: 'coveredLineCount',
    percentField: 'coveredLinePercent',
  },
  {
    key: 'branches',
    label: 'branch',
    plural: 'branches',
    floorField: 'perFileMinBranches',
    totalField: 'totalBranchCount',
    coveredField: 'coveredBranchCount',
    percentField: 'coveredBranchPercent',
  },
  {
    key: 'functions',
    label: 'function',
    plural: 'functions',
    floorField: 'perFileMinFunctions',
    totalField: 'totalFunctionCount',
    coveredField: 'coveredFunctionCount',
    percentField: 'coveredFunctionPercent',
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
  if (normalized === 'public/fm-save-worker.js') {
    return 'worker';
  }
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
  if (absFilePath.endsWith('.js') || absFilePath.endsWith('.mjs')) return false;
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
  const workerScript = join(repoRoot, 'public', 'fm-save-worker.js');
  if (existsSync(workerScript)) {
    candidates.push('public/fm-save-worker.js');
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

function normalizePerFileBaselineEntry(rawVal) {
  if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal >= 0) {
    return { lines: rawVal };
  }
  if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
    const normalized = {};
    for (const metric of PER_FILE_METRICS) {
      const value = rawVal[metric.key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        normalized[metric.key] = value;
      }
    }
    if (Object.keys(normalized).length > 0) {
      return normalized;
    }
  }
  return null;
}

export function loadPerFileBaseline(manifestPath) {
  if (!existsSync(manifestPath)) {
    return { files: {}, paths: [] };
  }
  const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const rawFiles = parsed?.files && typeof parsed.files === 'object' ? parsed.files : {};
  const entries = [];
  for (const [rawKey, rawVal] of Object.entries(rawFiles)) {
    const normalized = String(rawKey).replace(/\\/g, '/').replace(/^\.\//, '');
    const entry = normalizePerFileBaselineEntry(rawVal);
    if (normalized && entry) {
      entries.push([normalized, entry]);
    }
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return {
    files: Object.fromEntries(entries),
    paths: entries.map(([p]) => p),
  };
}

function normalizePerFileBaselineInput(input) {
  if (!input) return {};
  const source =
    input instanceof Map
      ? Array.from(input.entries())
      : Object.entries(input.files && typeof input.files === 'object' ? input.files : input);
  const entries = [];
  for (const [rawKey, rawVal] of source) {
    const normalized = String(rawKey).replace(/\\/g, '/').replace(/^\.\//, '');
    const entry = normalizePerFileBaselineEntry(rawVal);
    if (normalized && entry) {
      entries.push([normalized, entry]);
    }
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return Object.fromEntries(entries);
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
 *     coveredLinePercent?: number,
 *     totalBranchCount?: number,
 *     coveredBranchCount?: number,
 *     coveredBranchPercent?: number,
 *     totalFunctionCount?: number,
 *     coveredFunctionCount?: number,
 *     coveredFunctionPercent?: number,
 *   }> },
 *   repoRoot?: string,
 *   baseline?: { ts?: string[], tsx?: string[], all?: Set<string> } | Set<string> | null,
 *   baselinePath?: string,
 *   perFileBaseline?:
 *     | { files?: Record<string, number | { lines?: number, branches?: number, functions?: number }> }
 *     | Record<string, number | { lines?: number, branches?: number, functions?: number }>
 *     | Map<string, number | { lines?: number, branches?: number, functions?: number }>
 *     | null,
 *   perFileBaselinePath?: string,
 *   perFileDriftMargin?: number,
 *   runtimeFiles?: string[] | null,
 *   tiers?: typeof COVERAGE_TIERS,
 * }} options
 */
export function evaluateTieredCoverage({
  mergedSummary,
  repoRoot = process.cwd(),
  baseline = undefined,
  baselinePath = join(repoRoot, DEFAULT_BASELINE_MANIFEST_PATH),
  perFileBaseline = undefined,
  perFileBaselinePath = join(repoRoot, DEFAULT_PER_FILE_MANIFEST_PATH),
  perFileDriftMargin = DEFAULT_PER_FILE_DRIFT_MARGIN,
  runtimeFiles = undefined,
  tiers = COVERAGE_TIERS,
}) {
  const loadedByRel = new Map();
  const tierFiles = new Map(tiers.map((tier) => [tier.id, []]));
  const tierById = new Map(tiers.map((tier) => [tier.id, tier]));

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
      perFileMinLines: tier.perFileMinLines ?? null,
      perFileMinBranches: tier.perFileMinBranches ?? null,
      perFileMinFunctions: tier.perFileMinFunctions ?? null,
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

  // Per-file minimum line/branch/function floor + ratchet manifest evaluation
  const resolvedPerFileBaseline =
    perFileBaseline !== undefined
      ? normalizePerFileBaselineInput(perFileBaseline)
      : loadPerFileBaseline(perFileBaselinePath).files;

  const trackedPerFile = [];
  const unlistedBelowFloor = [];
  const regressedPerFile = [];
  const stalePerFile = [];
  const perFileFailures = [];

  for (const [rel, file] of Array.from(loadedByRel.entries()).sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  )) {
    const totalLines = file.totalLineCount ?? 0;
    const coveredLines = file.coveredLineCount ?? 0;
    if (totalLines === 0 || coveredLines === 0) continue;

    const tierId = classifyCoverageTier(rel);
    const tier = tierId ? tierById.get(tierId) : null;
    if (!tier) continue;

    const fileBaseline = resolvedPerFileBaseline[rel];

    for (const metric of PER_FILE_METRICS) {
      const floor = tier[metric.floorField];
      if (typeof floor !== 'number' || floor <= 0) continue;

      const total = file[metric.totalField] ?? 0;
      if (total === 0) continue;

      const covered = file[metric.coveredField] ?? 0;
      const percent =
        typeof file[metric.percentField] === 'number'
          ? file[metric.percentField]
          : pct(covered, total);

      if (percent < floor) {
        if (fileBaseline && Object.prototype.hasOwnProperty.call(fileBaseline, metric.key)) {
          const baselinePct = fileBaseline[metric.key];
          if (percent < baselinePct) {
            regressedPerFile.push({
              path: rel,
              metric: metric.key,
              tierId: tier.id,
              tierLabel: tier.label,
              percent,
              ...(metric.key === 'lines' ? { linePercent: percent } : {}),
              baseline: baselinePct,
              floor,
            });
            perFileFailures.push(
              `Per-file coverage regression in ${rel}: ${percent.toFixed(2)}% ${metric.plural} is below baseline ${baselinePct.toFixed(2)}% (${tier.label} floor ${floor}%).`,
            );
          } else {
            trackedPerFile.push({
              path: rel,
              metric: metric.key,
              tierId: tier.id,
              tierLabel: tier.label,
              percent,
              ...(metric.key === 'lines' ? { linePercent: percent } : {}),
              baseline: baselinePct,
              floor,
            });
          }
        } else {
          unlistedBelowFloor.push({
            path: rel,
            metric: metric.key,
            tierId: tier.id,
            tierLabel: tier.label,
            percent,
            ...(metric.key === 'lines' ? { linePercent: percent } : {}),
            floor,
          });
          perFileFailures.push(
            `Unlisted file below ${tier.label} per-file ${metric.label} floor (${floor}%): ${rel} (${percent.toFixed(2)}%) — add tests to reach ${floor}% ${metric.plural}.`,
          );
        }
      }
    }
  }

  for (const [rel, fileBaseline] of Object.entries(resolvedPerFileBaseline)) {
    if (!runtimeFileSet.has(rel)) {
      stalePerFile.push({
        path: rel,
        reason: 'removed',
        baseline: fileBaseline,
      });
      perFileFailures.push(
        `Stale per-file baseline entry (file removed or non-runtime): ${rel} — remove it from ${DEFAULT_PER_FILE_MANIFEST_PATH}.`,
      );
      continue;
    }

    const loaded = loadedByRel.get(rel);
    if (!loaded || (loaded.totalLineCount ?? 0) === 0 || (loaded.coveredLineCount ?? 0) === 0) {
      continue;
    }
    const tierId = classifyCoverageTier(rel);
    const tier = tierId ? tierById.get(tierId) : null;
    if (!tier) continue;

    for (const metric of PER_FILE_METRICS) {
      if (!Object.prototype.hasOwnProperty.call(fileBaseline, metric.key)) continue;
      const baselinePct = fileBaseline[metric.key];
      const floor = tier[metric.floorField];
      if (typeof floor !== 'number' || floor <= 0) continue;

      const total = loaded[metric.totalField] ?? 0;
      const covered = loaded[metric.coveredField] ?? 0;
      const percent =
        total === 0
          ? 100
          : typeof loaded[metric.percentField] === 'number'
            ? loaded[metric.percentField]
            : pct(covered, total);

      if (percent >= floor) {
        stalePerFile.push({
          path: rel,
          metric: metric.key,
          reason: 'meets_floor',
          tierId: tier.id,
          tierLabel: tier.label,
          percent,
          ...(metric.key === 'lines' ? { linePercent: percent } : {}),
          baseline: baselinePct,
          floor,
        });
        perFileFailures.push(
          `Stale per-file baseline entry now meets ${tier.label} ${metric.label} floor (${floor}%): ${rel} (${percent.toFixed(2)}% ${metric.plural}) — remove ${metric.key} from ${DEFAULT_PER_FILE_MANIFEST_PATH} to lock in the improvement.`,
        );
      } else if (
        typeof perFileDriftMargin === 'number' &&
        Number.isFinite(perFileDriftMargin) &&
        perFileDriftMargin > 0
      ) {
        const recommendedBaseline = Math.floor(percent);
        if (
          recommendedBaseline < floor &&
          recommendedBaseline - baselinePct >= perFileDriftMargin
        ) {
          stalePerFile.push({
            path: rel,
            metric: metric.key,
            reason: 'drifted',
            tierId: tier.id,
            tierLabel: tier.label,
            percent,
            ...(metric.key === 'lines' ? { linePercent: percent } : {}),
            baseline: baselinePct,
            recommendedBaseline,
            floor,
          });
          perFileFailures.push(
            `Stale per-file baseline entry drifted above baseline: ${rel} (${percent.toFixed(2)}% ${metric.plural}, baseline ${baselinePct}% -> ${recommendedBaseline}%, ${tier.label} floor ${floor}%) — run \`node scripts/run-tests.mjs --coverage --update-baseline\` to ratchet up.`,
          );
        }
      }
    }
  }

  const warnings = [];
  const failures = [
    ...thresholdFailures,
    ...unloadedFailures,
    ...staleBaselineFailures,
    ...perFileFailures,
  ];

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
    perFile: {
      trackedCount: trackedPerFile.length,
      tracked: trackedPerFile,
      unlistedBelowFloor,
      regressed: regressedPerFile,
      stale: stalePerFile,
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

  const pf = evaluation.perFile;
  if (pf) {
    const pfFail =
      pf.unlistedBelowFloor.length > 0 || pf.regressed.length > 0 || pf.stale.length > 0;
    const pfStatusTag = pfFail ? ' [FAIL]' : '';
    lines.push(
      `Coverage (Per-file): ${pf.trackedCount} tracked, ${pf.unlistedBelowFloor.length} unlisted below floor, ${pf.regressed.length} regressed, ${pf.stale.length} stale${pfStatusTag}`,
    );
  }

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

  const pf = evaluation.perFile;
  if (pf) {
    lines.push(
      '',
      `**Per-file floors (lines / branches / functions):** ${pf.trackedCount} tracked · ${pf.unlistedBelowFloor.length} unlisted below floor · ${pf.regressed.length} regressed · ${pf.stale.length} stale baseline entries`,
    );

    if (pf.unlistedBelowFloor.length > 0) {
      lines.push('', '**Unlisted files below per-file floor (failing gate):**');
      for (const item of pf.unlistedBelowFloor) {
        const metricName = item.metric ?? 'lines';
        const percent = item.percent ?? item.linePercent ?? 0;
        lines.push(
          `- ${mdCode(item.path)}: ${percent.toFixed(2)}% ${metricName} (${item.tierLabel} floor ${item.floor}%)`,
        );
      }
    }
    if (pf.regressed.length > 0) {
      lines.push('', '**Per-file ratchet regressions (failing gate):**');
      for (const item of pf.regressed) {
        const metricName = item.metric ?? 'lines';
        const percent = item.percent ?? item.linePercent ?? 0;
        lines.push(
          `- ${mdCode(item.path)}: ${percent.toFixed(2)}% ${metricName} (baseline ${item.baseline.toFixed(2)}%, ${item.tierLabel} floor ${item.floor}%)`,
        );
      }
    }
    if (pf.stale.length > 0) {
      lines.push(
        '',
        '**Stale per-file baseline entries (failing gate — remove from ratchet manifest):**',
      );
      for (const item of pf.stale) {
        const metricName = item.metric ?? 'lines';
        const percent = item.percent ?? item.linePercent ?? 0;
        const detail =
          item.reason === 'removed'
            ? 'removed or non-runtime'
            : item.reason === 'drifted'
              ? `${percent.toFixed(2)}% ${metricName} (baseline ${item.baseline}% -> ${item.recommendedBaseline}%, ${item.tierLabel} floor ${item.floor}%) — run \`node scripts/run-tests.mjs --coverage --update-baseline\``
              : `${percent.toFixed(2)}% ${metricName} >= ${item.floor}% floor`;
        lines.push(`- ${mdCode(item.path)} (${detail})`);
      }
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Pure manifest-update helper for the per-file coverage ratchet (R724).
 * Raises `drifted` baselines upward to `recommendedBaseline` (never lowering an
 * existing baseline and never adding unlisted files), removes `meets_floor`
 * metrics and `removed` file entries, and returns sorted keys.
 */
export function applyPerFileBaselineRatchet(currentManifest, evaluation) {
  const normalizedFiles = normalizePerFileBaselineInput(currentManifest);
  const nextFiles = new Map();
  for (const [rel, metrics] of Object.entries(normalizedFiles)) {
    nextFiles.set(rel, { ...metrics });
  }

  let updatedCount = 0;
  let removedCount = 0;

  for (const item of evaluation?.perFile?.stale ?? []) {
    if (!item?.path) continue;
    const rel = String(item.path).replace(/\\/g, '/').replace(/^\.\//, '');
    if (!nextFiles.has(rel)) continue;

    if (item.reason === 'removed') {
      nextFiles.delete(rel);
      removedCount += 1;
      continue;
    }

    const entry = nextFiles.get(rel);
    if (!entry || !item.metric) continue;

    if (item.reason === 'meets_floor') {
      if (Object.prototype.hasOwnProperty.call(entry, item.metric)) {
        delete entry[item.metric];
        removedCount += 1;
        if (Object.keys(entry).length === 0) {
          nextFiles.delete(rel);
        }
      }
      continue;
    }

    if (item.reason === 'drifted') {
      if (!Object.prototype.hasOwnProperty.call(entry, item.metric)) continue;
      const currentVal = entry[item.metric];
      const targetVal =
        typeof item.recommendedBaseline === 'number' && Number.isFinite(item.recommendedBaseline)
          ? Math.floor(item.recommendedBaseline)
          : null;
      if (targetVal === null || targetVal <= currentVal) continue;
      if (typeof item.floor === 'number' && targetVal >= item.floor) continue;
      entry[item.metric] = targetVal;
      updatedCount += 1;
    }
  }

  const sortedEntries = Array.from(nextFiles.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([rel, metrics]) => {
      const ordered = {};
      for (const metric of PER_FILE_METRICS) {
        if (Object.prototype.hasOwnProperty.call(metrics, metric.key)) {
          ordered[metric.key] = metrics[metric.key];
        }
      }
      return [rel, ordered];
    });

  const manifest = {
    ...(typeof currentManifest?.description === 'string'
      ? { description: currentManifest.description }
      : {}),
    files: Object.fromEntries(sortedEntries),
  };

  return {
    manifest,
    updatedCount,
    removedCount,
    changed: updatedCount > 0 || removedCount > 0,
  };
}
