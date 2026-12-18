import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isFmsaveSyncFile,
  isFormattingContractFile,
  isLicenseCheckFile,
  isOxlintFile,
  isPeerDepsContractFile,
  isPrettierFile,
  isPythonFile,
} from '../../scripts/run-pre-commit.mjs';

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
