import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FMSAVE_SYNCED_FILES } from '../../scripts/check-fmsave-sync.mjs';
import {
  getOverlappingStagedFiles,
  getStagedFiles,
  getUnstagedFiles,
  isAppMapCheckFile,
  isFmsaveSyncFile,
  isFormattingContractFile,
  isLicenseCheckFile,
  isOxlintFile,
  isPeerDepsContractFile,
  isPrettierFile,
  isPythonFile,
  isTestDeterminismCheckFile,
  isTypographyCheckFile,
  runPreCommit,
} from '../../scripts/run-pre-commit.mjs';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

function runGit(repoRoot: string, args: string[]): string {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'FM27 Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'FM27 Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return result.stdout || '';
}

function writeRepoFile(repoRoot: string, relativePath: string, content: string): void {
  const fullPath = path.join(repoRoot, relativePath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, 'utf8');
}

function createTempGitWorkspace(): {
  repoRoot: string;
  tempDirParent: string;
  cleanup: () => void;
} {
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'fm27-pre-commit-test-'));
  const repoRoot = path.join(baseDir, 'repo');
  const tempDirParent = path.join(baseDir, 'tmp-parent');
  mkdirSync(repoRoot, { recursive: true });
  mkdirSync(tempDirParent, { recursive: true });

  runGit(repoRoot, ['init']);
  runGit(repoRoot, ['config', 'user.name', 'FM27 Test']);
  runGit(repoRoot, ['config', 'user.email', 'test@example.com']);

  copyFileSync(path.join(PROJECT_ROOT, '.oxlintrc.json'), path.join(repoRoot, '.oxlintrc.json'));
  copyFileSync(
    path.join(PROJECT_ROOT, '.prettierrc.json'),
    path.join(repoRoot, '.prettierrc.json'),
  );
  copyFileSync(path.join(PROJECT_ROOT, '.prettierignore'), path.join(repoRoot, '.prettierignore'));

  writeRepoFile(repoRoot, 'README.md', '# Test Repo\n');
  writeRepoFile(repoRoot, 'scripts/typography-baseline.json', '{"files":{}}\n');
  writeRepoFile(repoRoot, 'scripts/test-determinism-baseline.json', '{"files":{}}\n');
  runGit(repoRoot, ['add', '.']);
  runGit(repoRoot, ['commit', '-m', 'Initial commit']);

  return {
    repoRoot,
    tempDirParent,
    cleanup: () => {
      rmSync(baseDir, { recursive: true, force: true });
    },
  };
}

test('R289/R898: isFormattingContractFile matches non-test TypeScript files under src/components and src/utils plus self-check script', () => {
  const matched = [
    'src/components/AppHeader.tsx',
    'src/components/analyst/HubOnboardingCard.tsx',
    'src/components/shell/helpers.ts',
    'src/utils/formatting.ts',
    'src/utils/nested/moneyHelpers.tsx',
    'scripts/check-formatting-contract.mjs',
  ];
  for (const file of matched) {
    assert.equal(isFormattingContractFile(file), true, `Expected ${file} to match`);
  }

  const skipped = [
    'src/components/AppHeader.test.tsx',
    'src/components/analyst/HubOnboardingCard.test.ts',
    'src/utils/preCommitRunner.test.ts',
    'src/utils/formatting.test.tsx',
    'src/utils/styles.css',
    'src/services/saveCache.ts',
    'src/data/fm27KnowledgeBase.ts',
    'scripts/run-pre-commit.mjs',
    'docs/release-process.md',
  ];
  for (const file of skipped) {
    assert.equal(isFormattingContractFile(file), false, `Expected ${file} to be skipped`);
  }
});

test('R898: isTypographyCheckFile matches non-test src/**/*.{ts,tsx} plus typography baseline and audit scripts', () => {
  const matched = [
    'src/App.tsx',
    'src/components/AppHeader.tsx',
    'src/utils/formatting.ts',
    'src/services/saveCache.ts',
    'scripts/typography-baseline.json',
    'scripts/lib/typography-audit.mjs',
    'scripts/lib/ast-audit-helpers.mjs',
    'scripts/check-typography.mjs',
  ];
  for (const file of matched) {
    assert.equal(isTypographyCheckFile(file), true, `Expected ${file} to match typography check`);
  }

  const skipped = [
    'src/components/AppHeader.test.tsx',
    'src/utils/designSystem.test.ts',
    'src/components/AppHeader.spec.tsx',
    'src/utils/designSystem.spec.ts',
    'src/index.css',
    'src/data/fm27Roles.json',
    'server/routes/fm27Routes.ts',
    'scripts/run-pre-commit.mjs',
    'docs/release-process.md',
  ];
  for (const file of skipped) {
    assert.equal(
      isTypographyCheckFile(file),
      false,
      `Expected ${file} to be skipped by typography check`,
    );
  }
});

test('R962: isTestDeterminismCheckFile matches src/ and server/ unit tests plus baseline and audit scripts', () => {
  const matched = [
    'src/utils/formatting.test.ts',
    'src/components/AppHeader.test.tsx',
    'server/routes.test.ts',
    'server/nested/check.test.tsx',
    'scripts/test-determinism-baseline.json',
    'scripts/lib/test-determinism-audit.mjs',
    'scripts/lib/ast-audit-helpers.mjs',
    'scripts/check-test-determinism.mjs',
  ];
  for (const file of matched) {
    assert.equal(
      isTestDeterminismCheckFile(file),
      true,
      `Expected ${file} to match test determinism check`,
    );
  }

  const skipped = [
    'src/utils/formatting.ts',
    'src/components/AppHeader.tsx',
    'src/components/AppHeader.spec.tsx',
    'src/utils/designSystem.spec.ts',
    'server/routes.spec.ts',
    'server/routes/fm27Routes.ts',
    'scripts/run-pre-commit.mjs',
    'scripts/typography-baseline.json',
    'docs/release-process.md',
  ];
  for (const file of skipped) {
    assert.equal(
      isTestDeterminismCheckFile(file),
      false,
      `Expected ${file} to be skipped by test determinism check`,
    );
  }
});

test('R289/R898/R962: isFmsaveSyncFile matches fmsave pin files, coverage contract files, workflows, synced docs, and self-check script', () => {
  const matched = [
    'config/fmsave-release.json',
    'Dockerfile',
    'requirements-fmsave.txt',
    'public/fm-save-worker.js',
    'public/fm_layout_patcher.py',
    '.github/workflows/ci.yml',
    '.github/workflows/smoke-e2e.yml',
    '.github/workflows/release.yml',
    '.github/workflows/weekly-upstream-check.yml',
    'src/utils/fm27SaveCompatibility.ts',
    'src/utils/decoderFieldCoverage.ts',
    'src/data/fm27KnowledgeBase.ts',
    'src/data/fm27PatchVersion.ts',
    'src/data/fm27GuidanceRegistry.ts',
    'src/data/fm27Roles.json',
    'docs/save-compatibility-matrix.md',
    'docs/decoder-field-coverage.md',
    'docs/data-parity-contract-map.md',
    'docs/upstream-fmsave-watch.md',
    'docs/release-process.md',
    'AGENTS.md',
    'scripts/check-fmsave-sync.mjs',
  ];
  for (const file of matched) {
    assert.equal(isFmsaveSyncFile(file), true, `Expected ${file} to match`);
  }

  for (const syncedFile of FMSAVE_SYNCED_FILES) {
    assert.equal(
      isFmsaveSyncFile(syncedFile),
      true,
      `Expected every FMSAVE_SYNCED_FILES entry (${syncedFile}) to trigger pre-commit check-fmsave-sync`,
    );
  }

  const skipped = [
    'src/utils/formatting.ts',
    'src/utils/preCommitRunner.test.ts',
    'public/fm-save-mapper.py',
    '.github/dependabot.yml',
    '.github/workflows/nested/custom.yml',
    'package.json',
    'README.md',
  ];
  for (const file of skipped) {
    assert.equal(isFmsaveSyncFile(file), false, `Expected ${file} to be skipped`);
  }
});

test('R430/R898: isOxlintFile matches src/server/scripts/evals files plus worker, skill scripts, and root entrypoints', () => {
  const matched = [
    'public/fm-save-worker.js',
    'server.ts',
    'vite.config.ts',
    'evals/analyst/fm27-provider.mjs',
    'evals/analyst/fm27-guardrail-assert.mjs',
    'evals/analyst/fm27-contract-assert.mjs',
    'evals/analyst/fixtures/zelzate-save-state.mjs',
    'evals/analyst/other.mjs',
    '.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs',
    '.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs',
    '.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs',
    'src/App.tsx',
    'src/utils/formatting.ts',
    'server/contentSecurityPolicy.ts',
    'scripts/run-pre-commit.mjs',
    'scripts/lib/helper.js',
  ];
  for (const file of matched) {
    assert.equal(isOxlintFile(file), true, `Expected ${file} to match oxlint`);
  }

  const skipped = [
    'public/fm-save-mapper.py',
    'public/other-worker.js',
    'evals/analyst/promptfooconfig.yaml',
    'evals/analyst/fixtures/sample-match-screen.png',
    'package.json',
    'tsconfig.json',
    'src/index.css',
    'docs/release-process.md',
    'dist/assets/index.js',
    '.agents/skills/fm27-bug-hunt/SKILL.md',
    '.agents_tmp/scratch.mjs',
    'README.md',
  ];
  for (const file of skipped) {
    assert.equal(isOxlintFile(file), false, `Expected ${file} to be skipped by oxlint`);
  }
});

test('R430/R898: isPrettierFile matches configured Prettier surface including evals/**/*.mjs, worker, and root entrypoints', () => {
  const matched = [
    'public/fm-save-worker.js',
    'server.ts',
    'vite.config.ts',
    'evals/analyst/fm27-provider.mjs',
    'evals/analyst/fm27-guardrail-assert.mjs',
    'evals/analyst/fm27-contract-assert.mjs',
    'evals/analyst/fixtures/zelzate-save-state.mjs',
    'evals/analyst/other.mjs',
    '.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs',
    '.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs',
    '.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs',
    'package.json',
    'tsconfig.json',
    'vercel.json',
    '.github/workflows/ci.yml',
    '.github/dependabot.yml',
    'scripts/run-pre-commit.mjs',
    'server/contentSecurityPolicy.ts',
    'src/App.tsx',
    'src/utils/formatting.ts',
    'src/index.css',
  ];
  for (const file of matched) {
    assert.equal(isPrettierFile(file), true, `Expected ${file} to match Prettier`);
  }

  const skipped = [
    'public/fm-save-mapper.py',
    'public/other-worker.js',
    'evals/analyst/promptfooconfig.yaml',
    'evals/analyst/fixtures/sample-match-screen.png',
    'scripts/run-python-tests.py',
    'server/notes.md',
    'src/assets/icon.svg',
    'docs/release-process.md',
    '.agents/skills/fm27-bug-hunt/SKILL.md',
    '.agents_tmp/scratch.mjs',
    'README.md',
  ];
  for (const file of skipped) {
    assert.equal(isPrettierFile(file), false, `Expected ${file} to be skipped by Prettier`);
  }
});

test('R508/R772: isPeerDepsContractFile matches active build, workflow, composite action, and vercel.json targets only', () => {
  const matched = [
    'Dockerfile',
    '.devcontainer/devcontainer.json',
    'README.md',
    'docs/github-repository-health.md',
    'package.json',
    'vercel.json',
    'scripts/check-peer-deps-contract.mjs',
    '.github/workflows/ci.yml',
    '.github/workflows/release.yml',
    '.github/workflows/custom.yaml',
    '.github/actions/setup-node-deps/action.yml',
    '.github/actions/nested/custom/action.yaml',
  ];
  for (const file of matched) {
    assert.equal(isPeerDepsContractFile(file), true, `Expected ${file} to match peer-deps check`);
  }

  const skipped = [
    '.agent/rules/core.md',
    'docs/release-process.md',
    'package-lock.json',
    'src/App.tsx',
    '.github/dependabot.yml',
    '.github/workflows/nested/ci.yml',
    '.github/actions/setup-node-deps/README.md',
    '.github/actions/setup-node-deps/helper.yml',
  ];
  for (const file of skipped) {
    assert.equal(
      isPeerDepsContractFile(file),
      false,
      `Expected ${file} to be skipped by peer-deps check`,
    );
  }
});

test('R508: isLicenseCheckFile matches package-lock.json and scripts/check-licenses.mjs only', () => {
  for (const file of ['package-lock.json', 'scripts/check-licenses.mjs']) {
    assert.equal(isLicenseCheckFile(file), true, `Expected ${file} to match license check`);
  }

  for (const file of ['package.json', 'scripts/verify-gate.mjs', 'docs/release-process.md']) {
    assert.equal(
      isLicenseCheckFile(file),
      false,
      `Expected ${file} to be skipped by license check`,
    );
  }
});

test('R719/R731/R772: isAppMapCheckFile matches app-map source/pin/doc files, navigation-ia.md, and non-test component overlays only', () => {
  const matched = [
    'scripts/check-app-map.mjs',
    'docs/app-map.json',
    'docs/app-map.md',
    'docs/navigation-ia.md',
    'config/fmsave-release.json',
    'src/utils/decoderVersion.ts',
    'src/data/fm27PatchVersion.ts',
    'src/utils/navigationUrl.ts',
    'src/components/shell/AppOverlays.tsx',
    'src/components/AppHeader.tsx',
    'src/components/squad/SquadFilterDrawer.tsx',
    'src/components/shell/SaveLibraryDrawer.tsx',
    'server.ts',
    'server/routes/fm27Routes.ts',
    'server/routes/fmDecodeRoutes.ts',
  ];
  for (const file of matched) {
    assert.equal(isAppMapCheckFile(file), true, `Expected ${file} to match app-map check`);
  }

  const skipped = [
    'docs/release-process.md',
    'src/utils/formatting.ts',
    'src/components/AppHeader.test.tsx',
    'src/components/squad/SquadFilterDrawer.spec.tsx',
    'src/components/shell/helpers.ts',
    'server/routes.test.ts',
    'scripts/run-pre-commit.mjs',
  ];
  for (const file of skipped) {
    assert.equal(isAppMapCheckFile(file), false, `Expected ${file} to be skipped by app-map check`);
  }
});

test('R508: isPythonFile matches public/*.py, scripts/*.py, and tests/python/*.py only', () => {
  const matched = [
    'public/fm-save-mapper.py',
    'public/fm_fmsave_adapter.py',
    'scripts/real-save-manifest.py',
    'scripts/run-python-tests.py',
    'tests/python/test_mapper.py',
  ];
  for (const file of matched) {
    assert.equal(isPythonFile(file), true, `Expected ${file} to match Python compile check`);
  }

  const skipped = [
    'public/fm-save-worker.js',
    'scripts/verify-gate.mjs',
    'tests/python/nested/helper.py',
    'other/script.py',
    'README.md',
  ];
  for (const file of skipped) {
    assert.equal(isPythonFile(file), false, `Expected ${file} to be skipped by Python compile`);
  }
});

test('R568: getOverlappingStagedFiles computes the intersection of staged and unstaged paths', () => {
  assert.deepEqual(getOverlappingStagedFiles([], ['src/App.tsx']), []);
  assert.deepEqual(getOverlappingStagedFiles(['src/App.tsx'], []), []);
  assert.deepEqual(
    getOverlappingStagedFiles(['src/App.tsx', 'src/utils/formatting.ts'], ['README.md']),
    [],
  );
  assert.deepEqual(
    getOverlappingStagedFiles(
      ['src/App.tsx', 'src/utils/formatting.ts', 'scripts/run-pre-commit.mjs'],
      ['scripts/run-pre-commit.mjs', 'README.md', 'src/App.tsx'],
    ),
    ['src/App.tsx', 'scripts/run-pre-commit.mjs'],
  );
});

test('R568: clean staging runs directly on the working tree with zero temp-dir overhead', () => {
  const workspace = createTempGitWorkspace();
  try {
    writeRepoFile(workspace.repoRoot, 'src/services/clean.ts', "export const answer = 'ready';\n");
    runGit(workspace.repoRoot, ['add', 'src/services/clean.ts']);

    // Unstaged modification on a different, non-staged file should not trigger temp-dir isolation.
    writeRepoFile(workspace.repoRoot, 'README.md', '# Test Repo (unstaged note)\n');

    assert.deepEqual(getStagedFiles(workspace.repoRoot), ['src/services/clean.ts']);
    assert.deepEqual(getUnstagedFiles(workspace.repoRoot), ['README.md']);

    const result = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(result.ok, true);
    assert.equal(result.usedTempDir, false);
    assert.equal(result.tempDir, null);
    assert.deepEqual(result.overlappingFiles, []);
    assert.deepEqual(result.checksRun, ['oxlint', 'prettier --check', 'check-typography']);
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
  } finally {
    workspace.cleanup();
  }
});

test('R568: broken staged content fails even when the working tree is clean, without mutating files', () => {
  const workspace = createTempGitWorkspace();
  try {
    // Stage broken TS (oxlint + prettier), broken Python, and contract-violating files.
    mkdirSync(path.join(workspace.repoRoot, 'scripts'), { recursive: true });
    copyFileSync(
      path.join(PROJECT_ROOT, 'scripts/check-formatting-contract.mjs'),
      path.join(workspace.repoRoot, 'scripts/check-formatting-contract.mjs'),
    );
    copyFileSync(
      path.join(PROJECT_ROOT, 'scripts/check-licenses.mjs'),
      path.join(workspace.repoRoot, 'scripts/check-licenses.mjs'),
    );
    writeRepoFile(workspace.repoRoot, 'src/utils/keep.ts', "export const keep = 'ok';\n");
    runGit(workspace.repoRoot, ['add', '.']);
    runGit(workspace.repoRoot, ['commit', '-m', 'Add contract scripts']);

    // 1. Stage broken TS file (oxlint debugger + Prettier double quotes) & fix only working tree
    const brokenTs = 'export function broken() { debugger; return "bad" }\n';
    const cleanTs = "export function broken() {\n  return 'good';\n}\n";
    writeRepoFile(workspace.repoRoot, 'src/services/sample.ts', brokenTs);
    runGit(workspace.repoRoot, ['add', 'src/services/sample.ts']);
    writeRepoFile(workspace.repoRoot, 'src/services/sample.ts', cleanTs);

    // 2. Stage broken Python file & fix only working tree
    const brokenPy = 'def invalid_syntax(:\n    return 1\n';
    const cleanPy = 'def valid_syntax():\n    return 1\n';
    writeRepoFile(workspace.repoRoot, 'scripts/sample.py', brokenPy);
    runGit(workspace.repoRoot, ['add', 'scripts/sample.py']);
    writeRepoFile(workspace.repoRoot, 'scripts/sample.py', cleanPy);

    // 3. Stage formatting-contract violation (process.cwd() check) & fix only working tree
    const brokenComponentHelper = "export const label = '£50';\n";
    const cleanComponentHelper = "export const label = 'ok';\n";
    writeRepoFile(workspace.repoRoot, 'src/components/badge.ts', brokenComponentHelper);
    runGit(workspace.repoRoot, ['add', 'src/components/badge.ts']);
    writeRepoFile(workspace.repoRoot, 'src/components/badge.ts', cleanComponentHelper);

    // 4. Stage unapproved license in package-lock.json (import.meta.url check) & fix only working tree
    const brokenLock = JSON.stringify(
      {
        packages: {
          'node_modules/bad-pkg': { license: 'GPL-3.0-only' },
        },
      },
      null,
      2,
    );
    const cleanLock = JSON.stringify(
      {
        packages: {
          'node_modules/good-pkg': { license: 'MIT' },
        },
      },
      null,
      2,
    );
    writeRepoFile(workspace.repoRoot, 'package-lock.json', `${brokenLock}\n`);
    runGit(workspace.repoRoot, ['add', 'package-lock.json']);
    writeRepoFile(workspace.repoRoot, 'package-lock.json', `${cleanLock}\n`);

    const statusBefore = runGit(workspace.repoRoot, ['status', '--porcelain']);

    const result = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(result.ok, false);
    assert.equal(result.usedTempDir, true);
    assert.ok(result.tempDir !== null);
    assert.equal(existsSync(result.tempDir), false, 'Temp directory must be cleaned up on failure');
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);

    assert.ok(result.failedChecks.includes('oxlint'));
    assert.ok(result.failedChecks.includes('prettier --check'));
    assert.ok(result.failedChecks.includes('python3 -m py_compile'));
    assert.ok(result.failedChecks.includes('check-formatting-contract'));
    assert.ok(result.failedChecks.includes('check-licenses'));

    // Working tree and Git index must remain completely unmutated.
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'src/services/sample.ts'), 'utf8'),
      cleanTs,
    );
    assert.equal(readFileSync(path.join(workspace.repoRoot, 'scripts/sample.py'), 'utf8'), cleanPy);
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'src/components/badge.ts'), 'utf8'),
      cleanComponentHelper,
    );
    assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBefore);
  } finally {
    workspace.cleanup();
  }
});

test('R568: clean staged content passes even when the working tree has broken edits', () => {
  const workspace = createTempGitWorkspace();
  try {
    mkdirSync(path.join(workspace.repoRoot, 'scripts'), { recursive: true });
    copyFileSync(
      path.join(PROJECT_ROOT, 'scripts/check-formatting-contract.mjs'),
      path.join(workspace.repoRoot, 'scripts/check-formatting-contract.mjs'),
    );
    copyFileSync(
      path.join(PROJECT_ROOT, 'scripts/check-licenses.mjs'),
      path.join(workspace.repoRoot, 'scripts/check-licenses.mjs'),
    );
    writeRepoFile(workspace.repoRoot, 'src/utils/keep.ts', "export const keep = 'ok';\n");
    runGit(workspace.repoRoot, ['add', '.']);
    runGit(workspace.repoRoot, ['commit', '-m', 'Add contract scripts']);

    // Stage clean TS, Python, component helper, and package-lock.json, then break all four in working tree.
    const cleanTs = "export function healthy() {\n  return 'ok';\n}\n";
    const brokenTs = 'export function healthy() { debugger; return "broken" }\n';
    writeRepoFile(workspace.repoRoot, 'src/services/sample.ts', cleanTs);
    runGit(workspace.repoRoot, ['add', 'src/services/sample.ts']);
    writeRepoFile(workspace.repoRoot, 'src/services/sample.ts', brokenTs);

    const cleanPy = 'def healthy():\n    return True\n';
    const brokenPy = 'def healthy(:\n    return False\n';
    writeRepoFile(workspace.repoRoot, 'scripts/sample.py', cleanPy);
    runGit(workspace.repoRoot, ['add', 'scripts/sample.py']);
    writeRepoFile(workspace.repoRoot, 'scripts/sample.py', brokenPy);

    const cleanComponentHelper = "export const label = 'ok';\n";
    const brokenComponentHelper = "export const label = '£99';\n";
    writeRepoFile(workspace.repoRoot, 'src/components/badge.ts', cleanComponentHelper);
    runGit(workspace.repoRoot, ['add', 'src/components/badge.ts']);
    writeRepoFile(workspace.repoRoot, 'src/components/badge.ts', brokenComponentHelper);

    const cleanLock = JSON.stringify(
      {
        packages: {
          'node_modules/good-pkg': { license: 'MIT' },
        },
      },
      null,
      2,
    );
    const brokenLock = JSON.stringify(
      {
        packages: {
          'node_modules/bad-pkg': { license: 'GPL-3.0-only' },
        },
      },
      null,
      2,
    );
    writeRepoFile(workspace.repoRoot, 'package-lock.json', `${cleanLock}\n`);
    runGit(workspace.repoRoot, ['add', 'package-lock.json']);
    writeRepoFile(workspace.repoRoot, 'package-lock.json', `${brokenLock}\n`);

    const statusBefore = runGit(workspace.repoRoot, ['status', '--porcelain']);

    const result = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(result.ok, true);
    assert.equal(result.usedTempDir, true);
    assert.ok(result.tempDir !== null);
    assert.equal(existsSync(result.tempDir), false, 'Temp directory must be cleaned up on pass');
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
    assert.deepEqual(result.failedChecks, []);
    assert.ok(result.checksRun.includes('oxlint'));
    assert.ok(result.checksRun.includes('prettier --check'));
    assert.ok(result.checksRun.includes('python3 -m py_compile'));
    assert.ok(result.checksRun.includes('check-typography'));
    assert.ok(result.checksRun.includes('check-formatting-contract'));
    assert.ok(result.checksRun.includes('check-licenses'));

    // Working tree and Git index must remain unmutated.
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'src/services/sample.ts'), 'utf8'),
      brokenTs,
    );
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'scripts/sample.py'), 'utf8'),
      brokenPy,
    );
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'src/components/badge.ts'), 'utf8'),
      brokenComponentHelper,
    );
    assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBefore);
  } finally {
    workspace.cleanup();
  }
});

test('R568: temporary directory is always removed in finally even if a check throws', () => {
  const workspace = createTempGitWorkspace();
  try {
    writeRepoFile(workspace.repoRoot, 'src/services/throws.ts', "export const x = 'staged';\n");
    runGit(workspace.repoRoot, ['add', 'src/services/throws.ts']);
    writeRepoFile(workspace.repoRoot, 'src/services/throws.ts', "export const x = 'unstaged';\n");

    let observedTempDir: string | null = null;
    assert.throws(
      () =>
        runPreCommit({
          repoRoot: workspace.repoRoot,
          toolsRoot: PROJECT_ROOT,
          tempDirParent: workspace.tempDirParent,
          stdio: 'pipe',
          quiet: true,
          runCheckImpl: (
            _label: string,
            _command: string,
            _args: string[],
            options?: { cwd?: string },
          ) => {
            observedTempDir = options?.cwd ?? null;
            assert.ok(observedTempDir && existsSync(observedTempDir));
            throw new Error('simulated check crash');
          },
        }),
      /simulated check crash/,
    );

    assert.ok(observedTempDir !== null);
    assert.equal(existsSync(observedTempDir), false);
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
  } finally {
    workspace.cleanup();
  }
});

function seedMinimalAppMapWorkspace(repoRoot: string): {
  cleanAppMapJson: string;
  driftedAppMapJson: string;
} {
  mkdirSync(path.join(repoRoot, 'scripts'), { recursive: true });
  copyFileSync(
    path.join(PROJECT_ROOT, 'scripts/check-app-map.mjs'),
    path.join(repoRoot, 'scripts/check-app-map.mjs'),
  );

  writeRepoFile(
    repoRoot,
    'src/utils/navigationUrl.ts',
    [
      "export const NAV_TABS = ['hub'] as const;",
      "export const HUB_PANELS = ['overview'] as const;",
      'const PANELS_BY_TAB = {',
      '  hub: HUB_PANELS,',
      '};',
      'export { PANELS_BY_TAB };',
      '',
    ].join('\n'),
  );
  writeRepoFile(
    repoRoot,
    'src/components/shell/AppOverlays.tsx',
    "import { lazy } from 'react';\nconst DemoOverlay = lazy(() => Promise.resolve({ default: () => null }));\nexport { DemoOverlay };\n",
  );
  writeRepoFile(
    repoRoot,
    'server.ts',
    "export function mount(app: { use: (p: string, r: unknown) => void }, createFm27Router: () => unknown, createFmDecodeRouter: () => unknown) {\n  app.use('/api', createFm27Router());\n  app.use('/api', createFmDecodeRouter());\n}\n",
  );
  writeRepoFile(
    repoRoot,
    'server/routes/fm27Routes.ts',
    "export function bind(router: { get: (p: string) => void }) {\n  router.get('/health');\n}\n",
  );
  writeRepoFile(
    repoRoot,
    'server/routes/fmDecodeRoutes.ts',
    'export function bind() {\n  return null;\n}\n',
  );
  writeRepoFile(
    repoRoot,
    'config/fmsave-release.json',
    `${JSON.stringify(
      {
        fmsaveVersion: '0.22.0',
        pyodideVersion: '314.0.8',
        verifiedFm27Patch: '27.2.1',
      },
      null,
      2,
    )}\n`,
  );
  writeRepoFile(
    repoRoot,
    'src/data/fm27PatchVersion.ts',
    "export const VERIFIED_FM27_PATCH = '27.2.1' as const;\n",
  );
  writeRepoFile(
    repoRoot,
    'src/utils/decoderVersion.ts',
    "export const WORKER_CACHE_BUSTER = '?v=97';\n",
  );
  writeRepoFile(
    repoRoot,
    'docs/app-map.md',
    [
      '# App Map',
      '',
      '| Surface | Count |',
      '| --- | --- |',
      '| Top-level tabs | **1** |',
      '| Sub-panels (total) | **1** |',
      '| URL-mapped sub-panels | **1** |',
      '| Local-only sub-panels | **0** |',
      '| Overlays (total) | **1** |',
      '| Global overlays | **1** |',
      '| Workspace-local overlays | **0** |',
      '| Express API endpoints | **1** |',
      '',
      'Runtime pins at verification (`deadbeef`, 22 December 2026): `fmsave==0.22.0`, Pyodide `314.0.8`, FM27 Patch `27.2.1`, cache-buster `?v=97`.',
      '',
      '### Global Overlays (1)',
      '',
      '| # | Component | File |',
      '| ---: | --- | --- |',
      '| 1 | `DemoOverlay` | `src/components/DemoOverlay.tsx` |',
      '',
      '### Workspace-Local Overlays (0)',
      '',
      '| # | Component | File |',
      '| ---: | --- | --- |',
      '',
      '---',
      '',
      '## 6. Express API Endpoints (1)',
      '',
      '| Method | Path |',
      '| --- | --- |',
      '| `GET` | `/api/health` |',
      '',
    ].join('\n'),
  );

  const cleanAppMap = {
    meta: {
      fmsaveVersion: '0.22.0',
      pyodideVersion: '314.0.8',
      verifiedFm27Patch: '27.2.1',
      cacheBuster: '?v=97',
      counts: {
        tabs: 1,
        subPanels: 1,
        urlMappedSubPanels: 1,
        localOnlySubPanels: 0,
        overlays: 1,
        globalOverlays: 1,
        workspaceLocalOverlays: 0,
        apiEndpoints: 1,
      },
    },
    urlQueryParams: [
      {
        param: 'panel',
        values: ['hub: overview'],
      },
    ],
    tabs: [{ id: 'hub', urlPanels: [{ id: 'overview' }], localPanels: [] }],
    overlays: {
      global: [{ component: 'DemoOverlay' }],
      workspaceLocal: [],
    },
    apiEndpoints: [{ method: 'GET', path: '/api/health' }],
    nestedSubViews: [],
  };
  const driftedAppMap = {
    ...cleanAppMap,
    apiEndpoints: [{ method: 'GET', path: '/api/stale-endpoint' }],
  };

  const cleanAppMapJson = `${JSON.stringify(cleanAppMap, null, 2)}\n`;
  const driftedAppMapJson = `${JSON.stringify(driftedAppMap, null, 2)}\n`;
  writeRepoFile(repoRoot, 'docs/app-map.json', cleanAppMapJson);

  runGit(repoRoot, ['add', '.']);
  runGit(repoRoot, ['commit', '-m', 'Seed minimal app-map workspace']);

  return { cleanAppMapJson, driftedAppMapJson };
}

test('R719: check-app-map runs with staged-index temp-dir isolation (drifted staged fails; clean staged passes)', () => {
  const workspace = createTempGitWorkspace();
  try {
    const { cleanAppMapJson, driftedAppMapJson } = seedMinimalAppMapWorkspace(workspace.repoRoot);

    // 1. Drifted staged docs/app-map.json fails even when working tree is restored to clean.
    writeRepoFile(workspace.repoRoot, 'docs/app-map.json', driftedAppMapJson);
    runGit(workspace.repoRoot, ['add', 'docs/app-map.json']);
    writeRepoFile(workspace.repoRoot, 'docs/app-map.json', cleanAppMapJson);

    const statusBeforeFail = runGit(workspace.repoRoot, ['status', '--porcelain']);
    const failResult = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(failResult.ok, false);
    assert.equal(failResult.usedTempDir, true);
    assert.ok(failResult.tempDir !== null);
    assert.equal(existsSync(failResult.tempDir), false);
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
    assert.ok(failResult.failedChecks.includes('check-app-map'));
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'docs/app-map.json'), 'utf8'),
      cleanAppMapJson,
    );
    assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBeforeFail);

    // 2. Clean staged docs/app-map.json passes even when working tree is drifted.
    writeRepoFile(workspace.repoRoot, 'docs/app-map.json', cleanAppMapJson);
    // Stage a harmless formatting/whitespace change on docs/app-map.json so it stays staged.
    const cleanStagedJson = `${cleanAppMapJson}\n`;
    writeRepoFile(workspace.repoRoot, 'docs/app-map.json', cleanStagedJson);
    runGit(workspace.repoRoot, ['add', 'docs/app-map.json']);
    writeRepoFile(workspace.repoRoot, 'docs/app-map.json', driftedAppMapJson);

    const statusBeforePass = runGit(workspace.repoRoot, ['status', '--porcelain']);
    const passResult = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(passResult.ok, true);
    assert.equal(passResult.usedTempDir, true);
    assert.ok(passResult.tempDir !== null);
    assert.equal(existsSync(passResult.tempDir), false);
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
    assert.deepEqual(passResult.failedChecks, []);
    assert.ok(passResult.checksRun.includes('check-app-map'));
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'docs/app-map.json'), 'utf8'),
      driftedAppMapJson,
    );
    assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBeforePass);
  } finally {
    workspace.cleanup();
  }
});

test('R898: check-typography CLI supports --repo-root and pre-commit runs it under staged-index temp-dir isolation', () => {
  const workspace = createTempGitWorkspace();
  try {
    const cleanComponent = 'export const Badge = () => <span className="text-xs">Ready</span>;\n';
    const brokenComponent = 'export const Badge = () => <span className="text-3xs">Tiny</span>;\n';

    // 1. Staged typography violation fails even when working tree is clean.
    writeRepoFile(workspace.repoRoot, 'src/services/TypographyBadge.tsx', brokenComponent);
    runGit(workspace.repoRoot, ['add', 'src/services/TypographyBadge.tsx']);
    writeRepoFile(workspace.repoRoot, 'src/services/TypographyBadge.tsx', cleanComponent);

    const statusBeforeFail = runGit(workspace.repoRoot, ['status', '--porcelain']);
    const failResult = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(failResult.ok, false);
    assert.equal(failResult.usedTempDir, true);
    assert.ok(failResult.tempDir !== null);
    assert.equal(existsSync(failResult.tempDir), false);
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
    assert.ok(failResult.checksRun.includes('check-typography'));
    assert.ok(failResult.failedChecks.includes('check-typography'));
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'src/services/TypographyBadge.tsx'), 'utf8'),
      cleanComponent,
    );
    assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBeforeFail);

    // 2. Clean staged component passes even when working tree has a typography violation.
    writeRepoFile(workspace.repoRoot, 'src/services/TypographyBadge.tsx', cleanComponent);
    runGit(workspace.repoRoot, ['add', 'src/services/TypographyBadge.tsx']);
    writeRepoFile(workspace.repoRoot, 'src/services/TypographyBadge.tsx', brokenComponent);

    const statusBeforePass = runGit(workspace.repoRoot, ['status', '--porcelain']);
    const passResult = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(passResult.ok, true);
    assert.equal(passResult.usedTempDir, true);
    assert.ok(passResult.tempDir !== null);
    assert.equal(existsSync(passResult.tempDir), false);
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
    assert.deepEqual(passResult.failedChecks, []);
    assert.ok(passResult.checksRun.includes('check-typography'));
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'src/services/TypographyBadge.tsx'), 'utf8'),
      brokenComponent,
    );
    assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBeforePass);

    // 3. Direct CLI invocation prints violations to stderr on failure and summary line on success.
    const cliFail = spawnSync(
      process.execPath,
      [
        path.join(PROJECT_ROOT, 'scripts', 'check-typography.mjs'),
        `--repo-root=${workspace.repoRoot}`,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(cliFail.status, 1);
    assert.match(cliFail.stderr, /text-3xs/);

    writeRepoFile(workspace.repoRoot, 'src/services/TypographyBadge.tsx', cleanComponent);
    const cliPass = spawnSync(
      process.execPath,
      [
        path.join(PROJECT_ROOT, 'scripts', 'check-typography.mjs'),
        `--repo-root=${workspace.repoRoot}`,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(cliPass.status, 0);
    assert.match(
      cliPass.stdout,
      /AST scanned 1 files, 0 non-pitch text-3xs, 0 baseline regressions \(0 legacy sub-12px tokens capped\)/,
    );
  } finally {
    workspace.cleanup();
  }
});

test('R962: check-test-determinism CLI supports --repo-root and pre-commit runs it under staged-index temp-dir isolation', () => {
  const workspace = createTempGitWorkspace();
  try {
    const cleanTest =
      "import assert from 'node:assert/strict';\nimport test from 'node:test';\n\ntest('deterministic', () => {\n  assert.equal(1 + 1, 2);\n});\n";
    const brokenTest =
      "import assert from 'node:assert/strict';\nimport test from 'node:test';\n\ntest('flaky', () => {\n  assert.ok(Math.random() >= 0);\n});\n";

    // 1. Staged determinism violation fails even when working tree is clean.
    writeRepoFile(workspace.repoRoot, 'src/utils/sampleDeterminism.test.ts', brokenTest);
    runGit(workspace.repoRoot, ['add', 'src/utils/sampleDeterminism.test.ts']);
    writeRepoFile(workspace.repoRoot, 'src/utils/sampleDeterminism.test.ts', cleanTest);

    const statusBeforeFail = runGit(workspace.repoRoot, ['status', '--porcelain']);
    const failResult = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(failResult.ok, false);
    assert.equal(failResult.usedTempDir, true);
    assert.ok(failResult.tempDir !== null);
    assert.equal(existsSync(failResult.tempDir), false);
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
    assert.ok(failResult.checksRun.includes('check-test-determinism'));
    assert.ok(failResult.failedChecks.includes('check-test-determinism'));
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'src/utils/sampleDeterminism.test.ts'), 'utf8'),
      cleanTest,
    );
    assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBeforeFail);

    // 2. Clean staged test passes even when working tree has a determinism violation.
    writeRepoFile(workspace.repoRoot, 'src/utils/sampleDeterminism.test.ts', cleanTest);
    runGit(workspace.repoRoot, ['add', 'src/utils/sampleDeterminism.test.ts']);
    writeRepoFile(workspace.repoRoot, 'src/utils/sampleDeterminism.test.ts', brokenTest);

    const statusBeforePass = runGit(workspace.repoRoot, ['status', '--porcelain']);
    const passResult = runPreCommit({
      repoRoot: workspace.repoRoot,
      toolsRoot: PROJECT_ROOT,
      tempDirParent: workspace.tempDirParent,
      stdio: 'pipe',
      quiet: true,
    });

    assert.equal(passResult.ok, true);
    assert.equal(passResult.usedTempDir, true);
    assert.ok(passResult.tempDir !== null);
    assert.equal(existsSync(passResult.tempDir), false);
    assert.deepEqual(readdirSync(workspace.tempDirParent), []);
    assert.deepEqual(passResult.failedChecks, []);
    assert.ok(passResult.checksRun.includes('check-test-determinism'));
    assert.equal(
      readFileSync(path.join(workspace.repoRoot, 'src/utils/sampleDeterminism.test.ts'), 'utf8'),
      brokenTest,
    );
    assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBeforePass);

    // 3. Direct CLI invocation prints violations to stderr on failure and summary line on success.
    const cliFail = spawnSync(
      process.execPath,
      [
        path.join(PROJECT_ROOT, 'scripts', 'check-test-determinism.mjs'),
        `--repo-root=${workspace.repoRoot}`,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(cliFail.status, 1);
    assert.match(cliFail.stderr, /Math\.random\(\)/);

    writeRepoFile(workspace.repoRoot, 'src/utils/sampleDeterminism.test.ts', cleanTest);
    const cliPass = spawnSync(
      process.execPath,
      [
        path.join(PROJECT_ROOT, 'scripts', 'check-test-determinism.mjs'),
        `--repo-root=${workspace.repoRoot}`,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(cliPass.status, 0);
    assert.match(
      cliPass.stdout,
      /AST scanned 1 test files, 0 unseeded Math\.random\(\), 0 baseline regressions \(0 legacy sleeps \/ 0ms across 0 files capped\)/,
    );
  } finally {
    workspace.cleanup();
  }
});
