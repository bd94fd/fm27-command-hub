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
  discoverRuntimeSourceFiles,
  discoverTestFiles,
  evaluateTieredCoverage,
  formatCoverageStepSummaryMarkdown,
  formatTieredCoverageOutput,
  isTypeOnlySourceFile,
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

test('classifyCoverageTier partitions src/**/*.ts, server/**/*.ts + server.ts, and src/**/*.tsx', () => {
  assert.equal(classifyCoverageTier('src/utils/foo.ts'), 'core');
  assert.equal(classifyCoverageTier('src/components/App.tsx'), 'react');
  assert.equal(classifyCoverageTier('server.ts'), 'server');
  assert.equal(classifyCoverageTier('server/routes/fm27Routes.ts'), 'server');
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

test('isTypeOnlySourceFile and discoverRuntimeSourceFiles exclude type-only files and test harnesses', () => {
  withTempRepo((root) => {
    mkdirSync(join(root, 'src', 'types'), { recursive: true });
    mkdirSync(join(root, 'src', 'test'), { recursive: true });
    mkdirSync(join(root, 'server'), { recursive: true });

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

    assert.equal(isTypeOnlySourceFile(join(root, 'src', 'types', 'onlyTypes.ts')), true);
    assert.equal(isTypeOnlySourceFile(join(root, 'src', 'runtime.ts')), false);

    const runtimeFiles = discoverRuntimeSourceFiles(root);
    assert.deepEqual(runtimeFiles, [
      'server.ts',
      'server/api.ts',
      'src/Widget.tsx',
      'src/runtime.ts',
    ]);
  });
});

test('evaluateTieredCoverage enforces each tier independently and fails if any single tier drops below floor', () => {
  const baseFiles = [
    makeFile('src/utils/a.ts', 96, 85, 94),
    makeFile('server.ts', 97, 87, 90),
    makeFile('src/components/Card.tsx', 86, 72, 70),
  ];
  const runtimeFiles = ['server.ts', 'src/components/Card.tsx', 'src/utils/a.ts'];

  const passing = evaluateTieredCoverage({
    mergedSummary: { files: baseFiles },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    runtimeFiles,
  });
  assert.equal(passing.passed, true);
  assert.equal(passing.failures.length, 0);

  // Drop Core TS lines below 94% while Server and React pass
  const coreFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 93, 85, 94),
        makeFile('server.ts', 97, 87, 90),
        makeFile('src/components/Card.tsx', 86, 72, 70),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    runtimeFiles,
  });
  assert.equal(coreFail.passed, false);
  assert.match(coreFail.failures[0], /\[Core TS\] Line coverage 93\.00% is below threshold 94%/);

  // Drop Server branches below 85% while Core and React pass
  const serverFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 96, 85, 94),
        makeFile('server.ts', 97, 84, 90),
        makeFile('src/components/Card.tsx', 86, 72, 70),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    runtimeFiles,
  });
  assert.equal(serverFail.passed, false);
  assert.match(serverFail.failures[0], /\[Server\] Branch coverage 84\.00% is below threshold 85%/);

  // Drop React UI functions below 67% while Core and Server pass
  const reactFail = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/a.ts', 96, 85, 94),
        makeFile('server.ts', 97, 87, 90),
        makeFile('src/components/Card.tsx', 86, 72, 66),
      ],
    },
    repoRoot: '/repo',
    baseline: { ts: [], tsx: [] },
    runtimeFiles,
  });
  assert.equal(reactFail.passed, false);
  assert.match(
    reactFail.failures[0],
    /\[React UI\] Function coverage 66\.00% is below threshold 67%/,
  );
});

test('evaluateTieredCoverage fails on unlisted unloaded/0%-coverage files and fails strictly on stale baseline entries', () => {
  const evaluation = evaluateTieredCoverage({
    mergedSummary: {
      files: [
        makeFile('src/utils/covered.ts', 96, 85, 92),
        makeFile('src/utils/zeroLoaded.ts', 0, 0, 0),
        makeFile('server.ts', 92, 80, 85),
        makeFile('src/components/NewlyCovered.tsx', 75, 65, 55),
      ],
    },
    repoRoot: '/repo',
    baseline: {
      ts: [],
      tsx: ['src/components/LegacyUnloaded.tsx', 'src/components/NewlyCovered.tsx'],
    },
    runtimeFiles: [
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
  assert.match(
    quietText,
    /Coverage \(Unloaded\): 3 files \(1 \.ts, 2 \.tsx; 1 tracked, 2 unexpected, 1 stale\) \[FAIL\]/,
  );
  assert.doesNotMatch(quietText, /WARN:/);
  assert.match(quietText, /FAIL: Stale baseline file now has coverage/);
  assert.match(quietText, /FAIL: Unlisted runtime file has 0% test coverage/);

  const markdown = formatCoverageStepSummaryMarkdown(evaluation);
  assert.match(markdown, /### Tiered Node Coverage Summary/);
  assert.match(markdown, /\| Core TS \|/);
  assert.match(markdown, /\| Server \|/);
  assert.match(markdown, /\| React UI \|/);
  assert.match(markdown, /\*\*Unloaded runtime files:\*\*/);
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
      ],
    },
    repoRoot: '/repo',
    baseline: {
      ts: [],
      tsx: ['src/components/Covered.tsx'],
    },
    runtimeFiles: ['server.ts', 'src/components/Covered.tsx', 'src/utils/covered.ts'],
  });

  assert.equal(evaluation.passed, false);
  assert.deepEqual(evaluation.unloaded.unexpected, []);
  assert.deepEqual(evaluation.unloaded.staleBaseline, ['src/components/Covered.tsx']);
  assert.equal(evaluation.warnings.length, 0);
  assert.equal(evaluation.failures.length, 1);
  assert.match(evaluation.failures[0], /Stale baseline file now has coverage/);
});

test('R316/R415 baseline manifest is valid, empty, sorted, deduplicated, and tier floors match R415 targets', () => {
  const repoRoot = resolve(process.cwd());
  const manifestPath = join(repoRoot, DEFAULT_BASELINE_MANIFEST_PATH);
  assert.equal(existsSync(manifestPath), true, 'baseline manifest must exist');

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

  // Verify default tier thresholds meet R415 floors
  const byId = new Map(COVERAGE_TIERS.map((t) => [t.id, t.thresholds]));
  assert.deepEqual(byId.get('core'), { lines: 94, branches: 82, functions: 92 });
  assert.deepEqual(byId.get('server'), { lines: 95, branches: 85, functions: 88 });
  assert.deepEqual(byId.get('react'), { lines: 84, branches: 69, functions: 67 });
});
