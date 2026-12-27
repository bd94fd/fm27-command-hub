/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  applyPerFileBaselineRatchet,
  classifyCoverageTier,
  COVERAGE_TIERS,
  DEFAULT_BASELINE_MANIFEST_PATH,
  DEFAULT_PER_FILE_DRIFT_MARGIN,
  DEFAULT_PER_FILE_MANIFEST_PATH,
  discoverRuntimeSourceFiles,
  discoverTestFiles,
  evaluateTieredCoverage,
  formatCoverageStepSummaryMarkdown,
  formatTieredCoverageOutput,
  isTypeOnlySourceFile,
  loadPerFileBaseline,
  loadUnloadedBaseline,
} from '../../scripts/lib/coverage-gate.mjs';

interface MockFileCoverage {
  path: string;
  totalLineCount: number;
  coveredLineCount: number;
  totalBranchCount: number;
  coveredBranchCount: number;
  totalFunctionCount: number;
  coveredFunctionCount: number;
}

function makeFile(
  path: string,
  linePct: number,
  branchPct: number,
  funcPct: number,
): MockFileCoverage {
  return {
    path,
    totalLineCount: 100,
    coveredLineCount: linePct,
    totalBranchCount: 100,
    coveredBranchCount: branchPct,
    totalFunctionCount: 100,
    coveredFunctionCount: funcPct,
  };
}

function withTempRepo(fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'fm27-cov-gate-'));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('classifyCoverageTier partitions src/**/*.ts, server/**/*.ts + server.ts, src/**/*.tsx, and public/fm-save-worker.js', () => {
  assert.equal(classifyCoverageTier('src/utils/foo.ts'), 'core');
  assert.equal(classifyCoverageTier('src/components/App.tsx'), 'react');
  assert.equal(classifyCoverageTier('server.ts'), 'server');
  assert.equal(classifyCoverageTier('server/routes/fm27Routes.ts'), 'server');
  assert.equal(classifyCoverageTier('public/fm-save-worker.js'), 'worker');
  assert.equal(classifyCoverageTier('src/utils/foo.test.ts'), null);
  assert.equal(classifyCoverageTier('src/components/App.test.tsx'), null);
  assert.equal(classifyCoverageTier('src/types/global.d.ts'), null);
  assert.equal(classifyCoverageTier('src/test/domTestHarness.ts'), null);
  assert.equal(classifyCoverageTier('src/testUtils/hookTestHarness.ts'), null);
  assert.equal(classifyCoverageTier('scripts/run-tests.mjs'), null);
});

test('discoverTestFiles collects .test.ts and .test.tsx across src/, server/, and repository root', () => {
  withTempRepo((root) => {
    mkdirSync(join(root, 'src', 'components'), { recursive: true });
    mkdirSync(join(root, 'server'), { recursive: true });
    mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });

    writeFileSync(join(root, 'server.test.ts'), 'export {};\n');
    writeFileSync(join(root, 'rootWidget.test.tsx'), 'export {};\n');
    writeFileSync(join(root, 'server.ts'), 'export const ok = true;\n');
    writeFileSync(join(root, 'src', 'utils.test.ts'), 'export {};\n');
    writeFileSync(join(root, 'src', 'components', 'Card.test.tsx'), 'export {};\n');
    writeFileSync(join(root, 'server', 'routes.test.ts'), 'export {};\n');
    writeFileSync(join(root, 'node_modules', 'pkg', 'ignored.test.ts'), 'export {};\n');

    const files = discoverTestFiles(root);
    assert.deepEqual(files, [
      'rootWidget.test.tsx',
      'server.test.ts',
      'server/routes.test.ts',
      'src/components/Card.test.tsx',
      'src/utils.test.ts',
    ]);
  });
});

test('isTypeOnlySourceFile and discoverRuntimeSourceFiles exclude type-only files and test harnesses while including public/fm-save-worker.js', () => {
  withTempRepo((root) => {
    mkdirSync(join(root, 'src', 'types'), { recursive: true });
    mkdirSync(join(root, 'src', 'test'), { recursive: true });
    mkdirSync(join(root, 'server'), { recursive: true });
    mkdirSync(join(root, 'public'), { recursive: true });

    writeFileSync(
      join(root, 'src', 'types', 'onlyTypes.ts'),
      'export interface Player { id: string; }\nexport type Role = "GK" | "ST";\n',
    );
    writeFileSync(join(root, 'src', 'types', 'ambient.d.ts'), 'declare const X: number;\n');
    writeFileSync(
      join(root, 'src', 'runtime.ts'),
      'export const add = (a: number, b: number) => a + b;\n',
    );
    writeFileSync(
      join(root, 'src', 'Widget.tsx'),
      'export function Widget() { return <div />; }\n',
    );
    writeFileSync(join(root, 'src', 'test', 'helper.ts'), 'export const helper = 1;\n');
    writeFileSync(join(root, 'server', 'api.ts'), 'export const version = 1;\n');
    writeFileSync(join(root, 'server.ts'), 'export const boot = () => true;\n');
    writeFileSync(join(root, 'public', 'fm-save-worker.js'), 'self.onmessage = () => {};\n');

    assert.equal(isTypeOnlySourceFile(join(root, 'src', 'types', 'onlyTypes.ts')), true);
    assert.equal(isTypeOnlySourceFile(join(root, 'src', 'runtime.ts')), false);
    assert.equal(isTypeOnlySourceFile(join(root, 'public', 'fm-save-worker.js')), false);

    const runtimeFiles = discoverRuntimeSourceFiles(root);
    assert.deepEqual(runtimeFiles, [
      'public/fm-save-worker.js',
      'server.ts',
      'server/api.ts',
      'src/Widget.tsx',
      'src/runtime.ts',
    ]);
  });
});

test('evaluateTieredCoverage enforces each tier independently and fails if any single tier drops below floor', () => {
  const baseFiles = [
    makeFile('src/utils/a.ts', 98, 89, 97),
    makeFile('server.ts', 98, 93, 95),
    makeFile('src/components/Card.tsx', 97, 87, 89),
    makeFile('public/fm-save-worker.js', 99, 92, 99),
  ];
  const runtimeFiles = [
    'public/fm-save-worker.js',
    'server.ts',
    'src/components/Card.tsx',
    'src/utils/a.ts',
  ];

  const passing = evaluateTieredCoverage({
    mergedSummary: { files: baseFiles },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {},
    runtimeFiles,
  });
  assert.equal(passing.passed, true);
  assert.equal(passing.failures.length, 0);

  // Drop Core TS lines below 98% while Server, React, and Worker pass
  const coreFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 97, 89, 97),
        makeFile('server.ts', 98, 93, 95),
        makeFile('src/components/Card.tsx', 97, 87, 89),
        makeFile('public/fm-save-worker.js', 99, 92, 99),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {},
    runtimeFiles,
  });
  assert.equal(coreFail.passed, false);
  assert.match(coreFail.failures[0], /\[Core TS\] Line coverage 97\.00% is below threshold 98%/);

  // Drop Server branches below 91% while others pass
  const serverFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 98, 89, 97),
        makeFile('server.ts', 98, 90, 95),
        makeFile('src/components/Card.tsx', 97, 87, 89),
        makeFile('public/fm-save-worker.js', 99, 92, 99),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {},
    runtimeFiles,
  });
  assert.equal(serverFail.passed, false);
  assert.match(serverFail.failures[0], /\[Server\] Branch coverage 90\.00% is below threshold 91%/);

  // Drop React UI functions below 88% while others pass
  const reactFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 98, 89, 97),
        makeFile('server.ts', 98, 93, 95),
        makeFile('src/components/Card.tsx', 97, 87, 87),
        makeFile('public/fm-save-worker.js', 99, 92, 99),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {},
    runtimeFiles,
  });
  assert.equal(reactFail.passed, false);
  assert.match(
    reactFail.failures[0],
    /\[React UI\] Function coverage 87\.00% is below threshold 88%/,
  );

  // Drop Worker branches below 91% while others pass
  const workerFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 98, 89, 97),
        makeFile('server.ts', 98, 93, 95),
        makeFile('src/components/Card.tsx', 97, 87, 89),
        makeFile('public/fm-save-worker.js', 99, 90, 99),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {},
    runtimeFiles,
  });
  assert.equal(workerFail.passed, false);
  assert.match(workerFail.failures[0], /\[Worker\] Branch coverage 90\.00% is below threshold 91%/);
});

test('evaluateTieredCoverage fails on unlisted unloaded/0%-coverage files and fails strictly on stale baseline entries', () => {
  const evaluation = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/covered.ts', 98, 89, 97),
        makeFile('src/utils/zeroLoaded.ts', 0, 0, 0),
        makeFile('server.ts', 98, 93, 95),
        makeFile('src/components/NewlyCovered.tsx', 95, 83, 83),
        makeFile('public/fm-save-worker.js', 99, 92, 99),
      ],
    },
    repoRoot: '/repo',
    baseline: {
      ts: [],
      tsx: ['src/components/LegacyUnloaded.tsx', 'src/components/NewlyCovered.tsx'],
    },
    perFileBaseline: {},
    runtimeFiles: [
      'public/fm-save-worker.js',
      'server.ts',
      'src/components/LegacyUnloaded.tsx',
      'src/components/NewlyCovered.tsx',
      'src/components/BrandNewUntested.tsx',
      'src/utils/covered.ts',
      'src/utils/zeroLoaded.ts',
    ],
  });

  assert.equal(evaluation.passed, false);
  assert.deepEqual(evaluation.unloaded.tracked, ['src/components/LegacyUnloaded.tsx']);
  assert.deepEqual(evaluation.unloaded.unexpected, [
    'src/components/BrandNewUntested.tsx',
    'src/utils/zeroLoaded.ts',
  ]);
  assert.deepEqual(evaluation.unloaded.staleBaseline, ['src/components/NewlyCovered.tsx']);
  assert.equal(evaluation.warnings.length, 0);
  assert.ok(
    evaluation.failures.some((msg: string) => msg.includes('src/components/BrandNewUntested.tsx')),
  );
  assert.ok(evaluation.failures.some((msg: string) => msg.includes('src/utils/zeroLoaded.ts')));
  assert.ok(
    evaluation.failures.some((msg: string) => msg.includes('src/components/NewlyCovered.tsx')),
  );

  const quietText = formatTieredCoverageOutput(evaluation, { quiet: true });
  assert.match(quietText, /Coverage \(Core TS\):/);
  assert.match(quietText, /Coverage \(Server\):/);
  assert.match(quietText, /Coverage \(React UI\):/);
  assert.match(quietText, /Coverage \(Worker\):/);
  assert.match(
    quietText,
    /Coverage \(Unloaded\): 3 files \(1 \.ts, 2 \.tsx; 1 tracked, 2 unexpected, 1 stale\) \[FAIL\]/,
  );
  assert.match(quietText, /Coverage \(Per-file\):/);
  assert.doesNotMatch(quietText, /WARN:/);
  assert.match(quietText, /FAIL: Stale baseline file now has coverage/);
  assert.match(quietText, /FAIL: Unlisted runtime file has 0% test coverage/);

  const markdown = formatCoverageStepSummaryMarkdown(evaluation);
  assert.match(markdown, /### Tiered Node Coverage Summary/);
  assert.match(markdown, /\| Core TS \|/);
  assert.match(markdown, /\| Server \|/);
  assert.match(markdown, /\| React UI \|/);
  assert.match(markdown, /\| Worker \|/);
  assert.match(markdown, /\*\*Unloaded runtime files:\*\*/);
  assert.match(markdown, /\*\*Per-file floors \(lines \/ branches \/ functions\):\*\*/);
  assert.match(
    markdown,
    /\*\*Stale baseline files \(failing gate — remove from ratchet manifest\):\*\*/,
  );
});

test('evaluateTieredCoverage fails when only staleBaseline entries are present even if all tier floors pass', () => {
  const evaluation = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/covered.ts', 98, 90, 96),
        makeFile('server.ts', 98, 93, 95),
        makeFile('src/components/Covered.tsx', 97, 87, 89),
        makeFile('public/fm-save-worker.js', 99, 94, 100),
      ],
    },
    repoRoot: '/repo',
    baseline: {
      ts: [],
      tsx: ['src/components/Covered.tsx'],
    },
    perFileBaseline: {},
    runtimeFiles: [
      'public/fm-save-worker.js',
      'server.ts',
      'src/components/Covered.tsx',
      'src/utils/covered.ts',
    ],
  });

  assert.equal(evaluation.passed, false);
  assert.deepEqual(evaluation.unloaded.unexpected, []);
  assert.deepEqual(evaluation.unloaded.staleBaseline, ['src/components/Covered.tsx']);
  assert.equal(evaluation.warnings.length, 0);
  assert.equal(evaluation.failures.length, 1);
  assert.match(evaluation.failures[0], /Stale baseline file now has coverage/);
});

test('R513: evaluateTieredCoverage enforces per-file line floors, detects ratchet regressions, and fails on stale or removed per-file manifest entries', () => {
  const evaluation = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/strong.ts', 99, 95, 99),
        makeFile('src/utils/unlistedLow.ts', 55, 85, 95),
        makeFile('server.ts', 98, 93, 95),
        makeFile('src/components/LegacyOk.tsx', 56, 75, 75),
        makeFile('src/components/LegacyRegressed.tsx', 48, 75, 75),
        makeFile('src/components/Improved.tsx', 82, 80, 80),
        makeFile('src/components/StrongA.tsx', 99, 95, 95),
        makeFile('src/components/StrongB.tsx', 99, 95, 95),
        makeFile('src/components/StrongC.tsx', 99, 95, 95),
        makeFile('public/fm-save-worker.js', 99, 94, 100),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {
      'src/components/LegacyOk.tsx': 55,
      'src/components/LegacyRegressed.tsx': 52,
      'src/components/Improved.tsx': 60,
      'src/components/DeletedLegacy.tsx': 45,
    },
    runtimeFiles: [
      'public/fm-save-worker.js',
      'server.ts',
      'src/components/Improved.tsx',
      'src/components/LegacyOk.tsx',
      'src/components/LegacyRegressed.tsx',
      'src/components/StrongA.tsx',
      'src/components/StrongB.tsx',
      'src/components/StrongC.tsx',
      'src/utils/strong.ts',
      'src/utils/unlistedLow.ts',
    ],
  });

  assert.equal(evaluation.passed, false);
  assert.equal(evaluation.perFile.trackedCount, 1);
  assert.equal(evaluation.perFile.tracked[0]?.path, 'src/components/LegacyOk.tsx');
  assert.equal(evaluation.perFile.unlistedBelowFloor.length, 1);
  assert.equal(evaluation.perFile.unlistedBelowFloor[0]?.path, 'src/utils/unlistedLow.ts');
  assert.equal(evaluation.perFile.regressed.length, 1);
  assert.equal(evaluation.perFile.regressed[0]?.path, 'src/components/LegacyRegressed.tsx');
  assert.equal(evaluation.perFile.stale.length, 2);
  assert.deepEqual(
    evaluation.perFile.stale.map((s: { path: string; reason: string }) => [s.path, s.reason]),
    [
      ['src/components/DeletedLegacy.tsx', 'removed'],
      ['src/components/Improved.tsx', 'meets_floor'],
    ],
  );

  const output = formatTieredCoverageOutput(evaluation, { quiet: true });
  assert.match(
    output,
    /Coverage \(Per-file\): 1 tracked, 1 unlisted below floor, 1 regressed, 2 stale \[FAIL\]/,
  );
  assert.match(output, /Unlisted file below Core TS per-file line floor/);
  assert.match(output, /Per-file coverage regression in src\/components\/LegacyRegressed\.tsx/);
  assert.match(output, /Stale per-file baseline entry now meets React UI line floor/);
  assert.match(output, /Stale per-file baseline entry \(file removed or non-runtime\)/);

  const markdown = formatCoverageStepSummaryMarkdown(evaluation);
  assert.match(markdown, /\*\*Unlisted files below per-file floor \(failing gate\):\*\*/);
  assert.match(markdown, /\*\*Per-file ratchet regressions \(failing gate\):\*\*/);
  assert.match(
    markdown,
    /\*\*Stale per-file baseline entries \(failing gate — remove from ratchet manifest\):\*\*/,
  );
  assert.match(markdown, /`src\/utils\/unlistedLow\.ts`/);
  assert.match(markdown, /`src\/components\/LegacyRegressed\.tsx`/);
  assert.match(markdown, /`src\/components\/Improved\.tsx`/);
  assert.match(markdown, /`src\/components\/DeletedLegacy\.tsx`/);
});

test('R592: loadPerFileBaseline supports per-metric objects alongside legacy numeric entries and evaluateTieredCoverage enforces per-file branch and function ratchets', () => {
  withTempRepo((root) => {
    const manifestPath = join(root, 'baseline.json');
    writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          files: {
            'src/utils/beta.ts': { branches: 62, functions: 75 },
            'src/components/Alpha.tsx': 58,
            'src/utils/invalid.ts': { branches: -1 },
          },
        },
        null,
        2,
      ),
    );
    const loaded = loadPerFileBaseline(manifestPath);
    assert.deepEqual(loaded.paths, ['src/components/Alpha.tsx', 'src/utils/beta.ts']);
    assert.deepEqual(loaded.files, {
      'src/components/Alpha.tsx': { lines: 58 },
      'src/utils/beta.ts': { branches: 62, functions: 75 },
    });
  });

  const evaluation = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/strong.ts', 99, 98, 99),
        // Zero branches and zero functions should be skipped rather than failing
        {
          path: 'src/utils/constants.ts',
          totalLineCount: 100,
          coveredLineCount: 100,
          totalBranchCount: 0,
          coveredBranchCount: 0,
          totalFunctionCount: 0,
          coveredFunctionCount: 0,
        },
        // Unlisted Core TS branch failure (< 75%)
        makeFile('src/utils/lowBranch.ts', 98, 60, 95),
        // Baselined Core TS function regression (< baseline 74%)
        makeFile('src/utils/regressedFn.ts', 98, 90, 70),
        // Baselined Server branch tracked ok (>= baseline 80%, < floor 85%, within 2-point drift margin)
        makeFile('server/tracked.ts', 98, 81, 95),
        makeFile('server.ts', 99, 98, 98),
        // Baselined React UI branch now stale (>= floor 65%)
        makeFile('src/components/ImprovedBranch.tsx', 95, 70, 85),
        makeFile('src/components/Strong.tsx', 99, 95, 95),
        // Worker unlisted function failure (< 95%)
        makeFile('public/fm-save-worker.js', 99, 95, 92),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {
      'src/utils/regressedFn.ts': { functions: 74 },
      'server/tracked.ts': { branches: 80 },
      'src/components/ImprovedBranch.tsx': { branches: 55 },
    },
    runtimeFiles: [
      'public/fm-save-worker.js',
      'server.ts',
      'server/tracked.ts',
      'src/components/ImprovedBranch.tsx',
      'src/components/Strong.tsx',
      'src/utils/constants.ts',
      'src/utils/lowBranch.ts',
      'src/utils/regressedFn.ts',
      'src/utils/strong.ts',
    ],
  });

  assert.equal(evaluation.passed, false);
  assert.deepEqual(
    evaluation.perFile.tracked.map((t: { path: string; metric: string }) => [t.path, t.metric]),
    [['server/tracked.ts', 'branches']],
  );
  assert.deepEqual(
    evaluation.perFile.unlistedBelowFloor.map((u: { path: string; metric: string }) => [
      u.path,
      u.metric,
    ]),
    [
      ['public/fm-save-worker.js', 'functions'],
      ['src/utils/lowBranch.ts', 'branches'],
    ],
  );
  assert.deepEqual(
    evaluation.perFile.regressed.map((r: { path: string; metric: string }) => [r.path, r.metric]),
    [['src/utils/regressedFn.ts', 'functions']],
  );
  assert.deepEqual(
    evaluation.perFile.stale.map((s: { path: string; metric?: string; reason: string }) => [
      s.path,
      s.metric,
      s.reason,
    ]),
    [['src/components/ImprovedBranch.tsx', 'branches', 'meets_floor']],
  );

  const output = formatTieredCoverageOutput(evaluation, { quiet: true });
  assert.match(
    output,
    /Unlisted file below Core TS per-file branch floor \(75%\): src\/utils\/lowBranch\.ts/,
  );
  assert.match(
    output,
    /Unlisted file below Worker per-file function floor \(95%\): public\/fm-save-worker\.js/,
  );
  assert.match(
    output,
    /Per-file coverage regression in src\/utils\/regressedFn\.ts: 70\.00% functions is below baseline 74\.00%/,
  );
  assert.match(
    output,
    /Stale per-file baseline entry now meets React UI branch floor \(65%\): src\/components\/ImprovedBranch\.tsx/,
  );

  const markdown = formatCoverageStepSummaryMarkdown(evaluation);
  assert.match(markdown, /`src\/utils\/lowBranch\.ts`: 60\.00% branches \(Core TS floor 75%\)/);
  assert.match(markdown, /`public\/fm-save-worker\.js`: 92\.00% functions \(Worker floor 95%\)/);
  assert.match(
    markdown,
    /`src\/utils\/regressedFn\.ts`: 70\.00% functions \(baseline 74\.00%, Core TS floor 80%\)/,
  );
  assert.match(
    markdown,
    /`src\/components\/ImprovedBranch\.tsx` \(70\.00% branches >= 65% floor\)/,
  );
});

test('R316/R415/R513/R592 unloaded and per-file ratchet manifests are valid, sorted, and tier floors match R592 targets', () => {
  const repoRoot = resolve(process.cwd());
  const manifestPath = join(repoRoot, DEFAULT_BASELINE_MANIFEST_PATH);
  assert.equal(existsSync(manifestPath), true, 'unloaded baseline manifest must exist');

  const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    ts: string[];
    tsx: string[];
  };
  const loaded = loadUnloadedBaseline(manifestPath);

  assert.deepEqual(raw.ts, [], 'ts baseline must be empty');
  assert.deepEqual(raw.tsx, [], 'tsx baseline must be empty');
  assert.deepEqual(raw.ts, loaded.ts, 'ts baseline entries must be sorted and unique');
  assert.deepEqual(raw.tsx, loaded.tsx, 'tsx baseline entries must be sorted and unique');

  for (const rel of loaded.all) {
    assert.equal(existsSync(join(repoRoot, rel)), true, `manifest file must exist: ${rel}`);
    assert.notEqual(classifyCoverageTier(rel), null, `manifest file must belong to a tier: ${rel}`);
  }

  // Validate per-file ratchet manifest schema, sorting, and runtime file existence
  const perFileManifestPath = join(repoRoot, DEFAULT_PER_FILE_MANIFEST_PATH);
  assert.equal(existsSync(perFileManifestPath), true, 'per-file ratchet manifest must exist');
  const rawPerFile = JSON.parse(readFileSync(perFileManifestPath, 'utf8')) as {
    description?: string;
    files?: Record<string, number | { lines?: number; branches?: number; functions?: number }>;
  };
  assert.equal(typeof rawPerFile.description, 'string');
  assert.equal(typeof rawPerFile.files, 'object');
  const rawKeys = Object.keys(rawPerFile.files ?? {});
  const loadedPerFile = loadPerFileBaseline(perFileManifestPath);
  assert.deepEqual(rawKeys, loadedPerFile.paths, 'per-file manifest keys must be sorted');

  const tierById = new Map(COVERAGE_TIERS.map((t) => [t.id, t]));
  const loadedEntries = Object.entries(
    loadedPerFile.files as Record<
      string,
      { lines?: number; branches?: number; functions?: number }
    >,
  );
  for (const [rel, entry] of loadedEntries) {
    assert.equal(
      existsSync(join(repoRoot, rel)),
      true,
      `per-file manifest file must exist: ${rel}`,
    );
    const tierId = classifyCoverageTier(rel);
    assert.notEqual(tierId, null, `per-file manifest file must belong to a tier: ${rel}`);
    assert.notEqual(
      rel,
      'public/fm-save-worker.js',
      'public/fm-save-worker.js must not be grandfathered in per-file baseline',
    );
    const tier = tierById.get(tierId!);
    assert.ok(tier, `tier must exist for ${rel}`);
    const metricFloors: Array<['lines' | 'branches' | 'functions', number]> = [
      ['lines', tier.perFileMinLines],
      ['branches', tier.perFileMinBranches],
      ['functions', tier.perFileMinFunctions],
    ];
    const entryKeys = Object.keys(entry);
    assert.ok(entryKeys.length > 0, `per-file entry for ${rel} must define at least one metric`);
    for (const [metricKey, floor] of metricFloors) {
      const baselinePct = entry[metricKey];
      if (baselinePct === undefined) continue;
      const minBound = metricKey === 'lines' ? 1 : 0;
      assert.ok(
        typeof baselinePct === 'number' &&
          Number.isInteger(baselinePct) &&
          baselinePct >= minBound &&
          baselinePct < floor,
        `per-file ${metricKey} baseline for ${rel} (${baselinePct}) must be an integer in [${minBound}, ${floor})`,
      );
    }
  }

  // Verify default aggregate and per-file tier thresholds meet R724/R887 floors
  const byId = new Map(COVERAGE_TIERS.map((t) => [t.id, t.thresholds]));
  assert.deepEqual(byId.get('core'), { lines: 98, branches: 88, functions: 96 });
  assert.deepEqual(byId.get('server'), { lines: 98, branches: 91, functions: 94 });
  assert.deepEqual(byId.get('react'), { lines: 96, branches: 86, functions: 88 });
  assert.deepEqual(byId.get('worker'), { lines: 98, branches: 91, functions: 98 });

  const perFileById = new Map(
    COVERAGE_TIERS.map((t) => [
      t.id,
      {
        lines: t.perFileMinLines,
        branches: t.perFileMinBranches,
        functions: t.perFileMinFunctions,
      },
    ]),
  );
  assert.deepEqual(perFileById.get('core'), { lines: 80, branches: 75, functions: 80 });
  assert.deepEqual(perFileById.get('server'), { lines: 85, branches: 85, functions: 80 });
  assert.deepEqual(perFileById.get('react'), { lines: 70, branches: 65, functions: 70 });
  assert.deepEqual(perFileById.get('worker'), { lines: 95, branches: 90, functions: 95 });
});

test('R724: evaluateTieredCoverage flags drifted per-file baselines at >= 2 integer points, passes below margin, and formats actionable output', () => {
  assert.equal(DEFAULT_PER_FILE_DRIFT_MARGIN, 2);

  const makeStrongReact = (path: string): MockFileCoverage => ({
    path,
    totalLineCount: 10000,
    coveredLineCount: 9900,
    totalBranchCount: 10000,
    coveredBranchCount: 9500,
    totalFunctionCount: 1000,
    coveredFunctionCount: 950,
  });

  // Boundary check: 0-point (60.9% vs 60) and 1-point (61.9% vs 60) integer deltas pass cleanly
  const withinMargin = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/strong.ts', 99, 95, 99),
        makeFile('server.ts', 99, 95, 97),
        {
          path: 'src/components/ZeroDelta.tsx',
          totalLineCount: 1000,
          coveredLineCount: 950,
          totalBranchCount: 1000,
          coveredBranchCount: 609, // 60.90% -> floor 60, delta 0
          totalFunctionCount: 100,
          coveredFunctionCount: 90,
        },
        {
          path: 'src/components/OneDelta.tsx',
          totalLineCount: 1000,
          coveredLineCount: 950,
          totalBranchCount: 1000,
          coveredBranchCount: 619, // 61.90% -> floor 61, delta 1
          totalFunctionCount: 100,
          coveredFunctionCount: 90,
        },
        makeStrongReact('src/components/StrongA.tsx'),
        makeFile('public/fm-save-worker.js', 99, 95, 99),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {
      'src/components/ZeroDelta.tsx': { branches: 60 },
      'src/components/OneDelta.tsx': { branches: 60 },
    },
    runtimeFiles: [
      'public/fm-save-worker.js',
      'server.ts',
      'src/components/OneDelta.tsx',
      'src/components/StrongA.tsx',
      'src/components/ZeroDelta.tsx',
      'src/utils/strong.ts',
    ],
  });

  assert.equal(withinMargin.passed, true);
  assert.equal(withinMargin.perFile.stale.length, 0);
  assert.equal(withinMargin.perFile.trackedCount, 2);

  // Drifted check: 62.7% vs 60 -> Math.floor(62.7) = 62, delta 2 >= 2 (still < 65% floor)
  const driftedEval = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/strong.ts', 99, 95, 99),
        makeFile('server.ts', 99, 95, 97),
        {
          path: 'src/components/DriftedWidget.tsx',
          totalLineCount: 1000,
          coveredLineCount: 950,
          totalBranchCount: 1000,
          coveredBranchCount: 627, // 62.70% -> recommendedBaseline 62
          totalFunctionCount: 100,
          coveredFunctionCount: 90,
        },
        makeStrongReact('src/components/StrongA.tsx'),
        makeFile('public/fm-save-worker.js', 99, 95, 99),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {
      'src/components/DriftedWidget.tsx': { branches: 60 },
    },
    runtimeFiles: [
      'public/fm-save-worker.js',
      'server.ts',
      'src/components/DriftedWidget.tsx',
      'src/components/StrongA.tsx',
      'src/utils/strong.ts',
    ],
  });

  assert.equal(driftedEval.passed, false);
  assert.equal(driftedEval.perFile.stale.length, 1);
  assert.deepEqual(driftedEval.perFile.stale[0], {
    path: 'src/components/DriftedWidget.tsx',
    metric: 'branches',
    reason: 'drifted',
    tierId: 'react',
    tierLabel: 'React UI',
    percent: 62.7,
    baseline: 60,
    recommendedBaseline: 62,
    floor: 65,
  });

  const cliOutput = formatTieredCoverageOutput(driftedEval, { quiet: true });
  assert.match(cliOutput, /drifted above baseline: src\/components\/DriftedWidget\.tsx/);
  assert.match(cliOutput, /baseline 60% -> 62%/);
  assert.match(cliOutput, /node scripts\/run-tests\.mjs --coverage --update-baseline/);

  const mdOutput = formatCoverageStepSummaryMarkdown(driftedEval);
  assert.match(
    mdOutput,
    /`src\/components\/DriftedWidget\.tsx` \(62\.70% branches \(baseline 60% -> 62%, React UI floor 65%\) — run `node scripts\/run-tests\.mjs --coverage --update-baseline`\)/,
  );

  // Custom perFileDriftMargin override (margin 3 allows delta 2)
  const customMarginEval = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/strong.ts', 99, 95, 99),
        makeFile('server.ts', 99, 95, 97),
        {
          path: 'src/components/DriftedWidget.tsx',
          totalLineCount: 1000,
          coveredLineCount: 950,
          totalBranchCount: 1000,
          coveredBranchCount: 627,
          totalFunctionCount: 100,
          coveredFunctionCount: 90,
        },
        makeStrongReact('src/components/StrongA.tsx'),
        makeFile('public/fm-save-worker.js', 99, 95, 99),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {
      'src/components/DriftedWidget.tsx': { branches: 60 },
    },
    perFileDriftMargin: 3,
    runtimeFiles: [
      'public/fm-save-worker.js',
      'server.ts',
      'src/components/DriftedWidget.tsx',
      'src/components/StrongA.tsx',
      'src/utils/strong.ts',
    ],
  });
  assert.equal(customMarginEval.passed, true);
  assert.equal(customMarginEval.perFile.stale.length, 0);
});

test('R724: applyPerFileBaselineRatchet ratchets drifted entries upward only, removes cleared/removed entries, keeps keys sorted, and never adds unlisted files', () => {
  const currentManifest = {
    description: 'Test ratchet manifest',
    files: {
      'src/utils/zeta.ts': { branches: 64 },
      'src/components/Alpha.tsx': { branches: 43, functions: 60 },
      'src/components/Cleared.tsx': { functions: 68 },
      'src/components/Removed.tsx': { lines: 50 },
      'src/components/Regressed.tsx': { branches: 58 },
    },
  };

  const result = applyPerFileBaselineRatchet(currentManifest, {
    perFile: {
      stale: [
        // Drifted upward -> should raise 43 -> 60
        {
          path: 'src/components/Alpha.tsx',
          metric: 'branches',
          reason: 'drifted',
          baseline: 43,
          recommendedBaseline: 60,
          floor: 65,
        },
        // Meets floor on Alpha functions -> remove only functions, keep Alpha branches
        {
          path: 'src/components/Alpha.tsx',
          metric: 'functions',
          reason: 'meets_floor',
          baseline: 60,
          floor: 70,
        },
        // Meets floor on sole metric -> remove Cleared.tsx completely
        {
          path: 'src/components/Cleared.tsx',
          metric: 'functions',
          reason: 'meets_floor',
          baseline: 68,
          floor: 70,
        },
        // Removed file -> delete entry
        {
          path: 'src/components/Removed.tsx',
          reason: 'removed',
        },
        // Defensive: lower recommendedBaseline must NEVER lower existing baseline (58)
        {
          path: 'src/components/Regressed.tsx',
          metric: 'branches',
          reason: 'drifted',
          baseline: 58,
          recommendedBaseline: 52,
          floor: 65,
        },
        // Defensive: unlisted file must NEVER be added
        {
          path: 'src/components/Unlisted.tsx',
          metric: 'branches',
          reason: 'drifted',
          baseline: 40,
          recommendedBaseline: 55,
          floor: 65,
        },
      ],
    },
  });

  assert.equal(result.changed, true);
  assert.equal(result.updatedCount, 1);
  assert.equal(result.removedCount, 3);
  assert.equal(result.manifest.description, 'Test ratchet manifest');
  assert.deepEqual(Object.keys(result.manifest.files), [
    'src/components/Alpha.tsx',
    'src/components/Regressed.tsx',
    'src/utils/zeta.ts',
  ]);
  assert.deepEqual(result.manifest.files, {
    'src/components/Alpha.tsx': { branches: 60 },
    'src/components/Regressed.tsx': { branches: 58 },
    'src/utils/zeta.ts': { branches: 64 },
  });

  // No-op when there are no stale entries
  const noOp = applyPerFileBaselineRatchet(result.manifest, { perFile: { stale: [] } });
  assert.equal(noOp.changed, false);
  assert.equal(noOp.updatedCount, 0);
  assert.equal(noOp.removedCount, 0);
});
