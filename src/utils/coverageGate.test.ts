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
  classifyCoverageTier,
  COVERAGE_TIERS,
  DEFAULT_BASELINE_MANIFEST_PATH,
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
    makeFile('src/utils/a.ts', 97, 86, 95),
    makeFile('server.ts', 98, 90, 92),
    makeFile('src/components/Card.tsx', 89, 75, 74),
    makeFile('public/fm-save-worker.js', 98, 94, 100),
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

  // Drop Core TS lines below 96% while Server, React, and Worker pass
  const coreFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 95, 86, 95),
        makeFile('server.ts', 98, 90, 92),
        makeFile('src/components/Card.tsx', 89, 75, 74),
        makeFile('public/fm-save-worker.js', 98, 94, 100),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {},
    runtimeFiles,
  });
  assert.equal(coreFail.passed, false);
  assert.match(coreFail.failures[0], /\[Core TS\] Line coverage 95\.00% is below threshold 96%/);

  // Drop Server branches below 88% while others pass
  const serverFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 97, 86, 95),
        makeFile('server.ts', 98, 87, 92),
        makeFile('src/components/Card.tsx', 89, 75, 74),
        makeFile('public/fm-save-worker.js', 98, 94, 100),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {},
    runtimeFiles,
  });
  assert.equal(serverFail.passed, false);
  assert.match(serverFail.failures[0], /\[Server\] Branch coverage 87\.00% is below threshold 88%/);

  // Drop React UI functions below 71% while others pass
  const reactFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 97, 86, 95),
        makeFile('server.ts', 98, 90, 92),
        makeFile('src/components/Card.tsx', 89, 75, 70),
        makeFile('public/fm-save-worker.js', 98, 94, 100),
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
    /\[React UI\] Function coverage 70\.00% is below threshold 71%/,
  );

  // Drop Worker branches below 90% while others pass
  const workerFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 97, 86, 95),
        makeFile('server.ts', 98, 90, 92),
        makeFile('src/components/Card.tsx', 89, 75, 74),
        makeFile('public/fm-save-worker.js', 98, 89, 100),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    perFileBaseline: {},
    runtimeFiles,
  });
  assert.equal(workerFail.passed, false);
  assert.match(workerFail.failures[0], /\[Worker\] Branch coverage 89\.00% is below threshold 90%/);
});

test('evaluateTieredCoverage fails on unlisted unloaded/0%-coverage files and fails strictly on stale baseline entries', () => {
  const evaluation = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/covered.ts', 97, 86, 94),
        makeFile('src/utils/zeroLoaded.ts', 0, 0, 0),
        makeFile('server.ts', 98, 90, 92),
        makeFile('src/components/NewlyCovered.tsx', 88, 75, 74),
        makeFile('public/fm-save-worker.js', 98, 94, 100),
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
  assert.match(markdown, /\*\*Per-file line floors:\*\*/);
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
        makeFile('server.ts', 98, 90, 94),
        makeFile('src/components/Covered.tsx', 90, 80, 75),
        makeFile('public/fm-save-worker.js', 98, 94, 100),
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
        makeFile('server.ts', 98, 90, 94),
        makeFile('src/components/LegacyOk.tsx', 58, 75, 75),
        makeFile('src/components/LegacyRegressed.tsx', 48, 75, 75),
        makeFile('src/components/Improved.tsx', 82, 80, 80),
        makeFile('src/components/StrongA.tsx', 99, 95, 95),
        makeFile('src/components/StrongB.tsx', 99, 95, 95),
        makeFile('src/components/StrongC.tsx', 99, 95, 95),
        makeFile('public/fm-save-worker.js', 98, 94, 100),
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
  assert.match(output, /Stale per-file baseline entry now meets React UI floor/);
  assert.match(output, /Stale per-file baseline entry \(file removed or non-runtime\)/);

  const markdown = formatCoverageStepSummaryMarkdown(evaluation);
  assert.match(markdown, /\*\*Unlisted files below per-file line floor \(failing gate\):\*\*/);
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

test('R316/R415/R513 unloaded and per-file ratchet manifests are valid, sorted, and tier floors match R513 targets', () => {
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
    files?: Record<string, number>;
  };
  assert.equal(typeof rawPerFile.description, 'string');
  assert.equal(typeof rawPerFile.files, 'object');
  const rawKeys = Object.keys(rawPerFile.files ?? {});
  const loadedPerFile = loadPerFileBaseline(perFileManifestPath);
  assert.deepEqual(rawKeys, loadedPerFile.paths, 'per-file manifest keys must be sorted');

  const tierFloorById = new Map(COVERAGE_TIERS.map((t) => [t.id, t.perFileMinLines]));
  for (const [rel, baselinePct] of Object.entries(loadedPerFile.files)) {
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
    const floor = tierFloorById.get(tierId!) ?? 0;
    assert.ok(
      typeof baselinePct === 'number' && baselinePct > 0 && baselinePct < floor,
      `per-file baseline for ${rel} (${baselinePct}) must be between 0 and tier floor ${floor}`,
    );
  }

  // Verify default tier thresholds meet R513 floors
  const byId = new Map(COVERAGE_TIERS.map((t) => [t.id, t.thresholds]));
  assert.deepEqual(byId.get('core'), { lines: 96, branches: 84, functions: 93 });
  assert.deepEqual(byId.get('server'), { lines: 97, branches: 88, functions: 90 });
  assert.deepEqual(byId.get('react'), { lines: 87, branches: 72, functions: 71 });
  assert.deepEqual(byId.get('worker'), { lines: 95, branches: 90, functions: 95 });
});
