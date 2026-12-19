import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  getOverlappingStagedFiles,
  getStagedFiles,
  getUnstagedFiles,
  isFmsaveSyncFile,
  isFormattingContractFile,
  isLicenseCheckFile,
  isOxlintFile,
  isPeerDepsContractFile,
  isPrettierFile,
  isPythonFile,
  runPreCommit,
} from '../../scripts/run-pre-commit.mjs';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const INTEGRATION_TEST_TIMEOUT_MS = 30_000;

function buildIsolatedGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  delete env.GIT_COMMON_DIR;
  delete env.GIT_OBJECT_DIRECTORY;
  delete env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = os.devNull;
  env.GIT_AUTHOR_NAME = 'FM27 Test';
  env.GIT_AUTHOR_EMAIL = 'test@example.com';
  env.GIT_COMMITTER_NAME = 'FM27 Test';
  env.GIT_COMMITTER_EMAIL = 'test@example.com';
  return env;
}

function runGit(repoRoot: string, args: string[]): string {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: buildIsolatedGitEnv(),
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
  const canonicalTmpDir = realpathSync(os.tmpdir());
  const baseDir = mkdtempSync(path.join(canonicalTmpDir, 'fm27-pre-commit-test-'));
  const repoRoot = path.join(baseDir, 'repo');
  const tempDirParent = path.join(baseDir, 'tmp-parent');
  mkdirSync(repoRoot, { recursive: true });
  mkdirSync(tempDirParent, { recursive: true });

  runGit(repoRoot, ['init']);
  runGit(repoRoot, ['config', 'user.name', 'FM27 Test']);
  runGit(repoRoot, ['config', 'user.email', 'test@example.com']);
  runGit(repoRoot, ['config', 'commit.gpgsign', 'false']);
  runGit(repoRoot, ['config', 'core.autocrlf', 'false']);

  copyFileSync(path.join(PROJECT_ROOT, '.oxlintrc.json'), path.join(repoRoot, '.oxlintrc.json'));
  copyFileSync(
    path.join(PROJECT_ROOT, '.prettierrc.json'),
    path.join(repoRoot, '.prettierrc.json'),
  );
  copyFileSync(path.join(PROJECT_ROOT, '.prettierignore'), path.join(repoRoot, '.prettierignore'));

  writeRepoFile(repoRoot, 'README.md', '# Test Repo\n');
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

test('R289: isFormattingContractFile matches non-test TypeScript files under src/components and src/utils', () => {
  const matched = [
    'src/components/AppHeader.tsx',
    'src/components/analyst/HubOnboardingCard.tsx',
    'src/components/shell/helpers.ts',
    'src/utils/formatting.ts',
    'src/utils/nested/moneyHelpers.tsx',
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

test('R289: isFmsaveSyncFile matches fmsave pin files, workflows, synced docs, and excludes unrelated files', () => {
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
    'src/data/fm27KnowledgeBase.ts',
    'src/data/fm27PatchVersion.ts',
    'src/data/fm27GuidanceRegistry.ts',
    'src/data/fm27Roles.json',
    'docs/save-compatibility-matrix.md',
    'docs/upstream-fmsave-watch.md',
    'docs/release-process.md',
    'AGENTS.md',
  ];
  for (const file of matched) {
    assert.equal(isFmsaveSyncFile(file), true, `Expected ${file} to match`);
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

test('R430: isOxlintFile matches src/server/scripts files plus worker, eval provider, and root entrypoints', () => {
  const matched = [
    'public/fm-save-worker.js',
    'server.ts',
    'vite.config.ts',
    'evals/analyst/fm27-provider.mjs',
    'evals/analyst/fm27-guardrail-assert.mjs',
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
    'evals/analyst/other.mjs',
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

test('R430: isPrettierFile matches configured Prettier surface including worker, eval provider, and root entrypoints', () => {
  const matched = [
    'public/fm-save-worker.js',
    'server.ts',
    'vite.config.ts',
    'evals/analyst/fm27-provider.mjs',
    'evals/analyst/fm27-guardrail-assert.mjs',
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
    'evals/analyst/other.mjs',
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

test('R508: isPeerDepsContractFile matches active build, workflow, and vercel.json targets only', () => {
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

test(
  'R568: clean staging runs directly on the working tree with zero temp-dir overhead',
  { timeout: INTEGRATION_TEST_TIMEOUT_MS },
  () => {
    const workspace = createTempGitWorkspace();
    try {
      writeRepoFile(
        workspace.repoRoot,
        'src/services/clean.ts',
        "export const answer = 'ready';\n",
      );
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
      assert.deepEqual(result.checksRun, ['oxlint', 'prettier --check']);
      assert.deepEqual(readdirSync(workspace.tempDirParent), []);
    } finally {
      workspace.cleanup();
    }
  },
);

test(
  'R568: broken staged content fails even when the working tree is clean, without mutating files',
  { timeout: INTEGRATION_TEST_TIMEOUT_MS },
  () => {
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
      const brokenComponent = "export const label = '£50';\n";
      const cleanComponent = "export const label = 'ok';\n";
      writeRepoFile(workspace.repoRoot, 'src/components/Badge.tsx', brokenComponent);
      runGit(workspace.repoRoot, ['add', 'src/components/Badge.tsx']);
      writeRepoFile(workspace.repoRoot, 'src/components/Badge.tsx', cleanComponent);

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
      assert.equal(
        existsSync(result.tempDir),
        false,
        'Temp directory must be cleaned up on failure',
      );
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
      assert.equal(
        readFileSync(path.join(workspace.repoRoot, 'scripts/sample.py'), 'utf8'),
        cleanPy,
      );
      assert.equal(
        readFileSync(path.join(workspace.repoRoot, 'src/components/Badge.tsx'), 'utf8'),
        cleanComponent,
      );
      assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBefore);
    } finally {
      workspace.cleanup();
    }
  },
);

test(
  'R568: clean staged content passes even when the working tree has broken edits',
  { timeout: INTEGRATION_TEST_TIMEOUT_MS },
  () => {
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

      // Stage clean TS, Python, component, and package-lock.json, then break all four in working tree.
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

      const cleanComponent = "export const label = 'ok';\n";
      const brokenComponent = "export const label = '£99';\n";
      writeRepoFile(workspace.repoRoot, 'src/components/Badge.tsx', cleanComponent);
      runGit(workspace.repoRoot, ['add', 'src/components/Badge.tsx']);
      writeRepoFile(workspace.repoRoot, 'src/components/Badge.tsx', brokenComponent);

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
        readFileSync(path.join(workspace.repoRoot, 'src/components/Badge.tsx'), 'utf8'),
        brokenComponent,
      );
      assert.equal(runGit(workspace.repoRoot, ['status', '--porcelain']), statusBefore);
    } finally {
      workspace.cleanup();
    }
  },
);

test(
  'R568: temporary directory is always removed in finally even if a check throws',
  { timeout: INTEGRATION_TEST_TIMEOUT_MS },
  () => {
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
  },
);
