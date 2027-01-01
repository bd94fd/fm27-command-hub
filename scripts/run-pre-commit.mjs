#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Fast, read-only staged-file pre-commit runner invoked by `.githooks/pre-commit`.
 * Runs oxlint, Prettier (`--check`), Python `py_compile` (with
 * `PYTHONPYCACHEPREFIX=/tmp/fm27-pycache`), the static AST typography audit,
 * the static AST test-determinism audit, the formatting contract check
 * (`src/components/` and `src/utils/`), the offline fmsave / FM27 release sync
 * check, the peer-deps contract check, the app-map drift check, and the
 * production license check on matching staged files without mutating the
 * working tree or Git index.
 *
 * When any staged file also has unstaged working-tree modifications, the staged
 * index snapshot is materialized into a temporary directory via
 * `git checkout-index --prefix=<tmpdir>/` so checks validate the exact staged
 * contents rather than working-tree edits, and `<tmpdir>` is always removed in
 * a `finally` block.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const SCRIPT_REPO_ROOT = path.resolve(import.meta.dirname, '..');
const PYCACHE_DIR = '/tmp/fm27-pycache';
const OXLINT_EXACT_FILES = new Set([
  'server.ts',
  'vite.config.ts',
  'public/fm-save-worker.js',
  '.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs',
  '.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs',
  '.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs',
]);
const PRETTIER_EXACT_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'vercel.json',
  'server.ts',
  'vite.config.ts',
  'public/fm-save-worker.js',
  '.agents/skills/fm27-mobile-ux-audit/scripts/mobile-ux-audit.mjs',
  '.agents/skills/fm27-bug-hunt/scripts/bug-hunt-walk.mjs',
  '.agents/skills/fm27-improvement-radar/scripts/improvement-radar.mjs',
]);
const TYPOGRAPHY_CHECK_FILES = new Set([
  'scripts/typography-baseline.json',
  'scripts/lib/typography-audit.mjs',
  'scripts/lib/ast-audit-helpers.mjs',
  'scripts/check-typography.mjs',
]);
const TEST_DETERMINISM_CHECK_FILES = new Set([
  'scripts/test-determinism-baseline.json',
  'scripts/lib/test-determinism-audit.mjs',
  'scripts/lib/ast-audit-helpers.mjs',
  'scripts/check-test-determinism.mjs',
]);
const FMSAVE_SYNC_FILES = new Set([
  'config/fmsave-release.json',
  'Dockerfile',
  'requirements-fmsave.txt',
  'public/fm-save-worker.js',
  'public/fm_layout_patcher.py',
  '.github/workflows/ci.yml',
  '.github/workflows/smoke-e2e.yml',
  '.github/workflows/release.yml',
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
]);
const PEER_DEPS_CONTRACT_FILES = new Set([
  'Dockerfile',
  '.devcontainer/devcontainer.json',
  'README.md',
  'docs/github-repository-health.md',
  'package.json',
  'vercel.json',
  'scripts/check-peer-deps-contract.mjs',
]);
const LICENSE_CHECK_FILES = new Set(['package-lock.json', 'scripts/check-licenses.mjs']);
const APP_MAP_CHECK_FILES = new Set([
  'scripts/check-app-map.mjs',
  'scripts/lib/browser-audit-manifest.mjs',
  'docs/app-map.json',
  'docs/app-map.md',
  'docs/navigation-ia.md',
  'config/fmsave-release.json',
  'src/utils/decoderVersion.ts',
  'src/data/fm27PatchVersion.ts',
  'src/utils/navigationUrl.ts',
  'src/components/shell/AppOverlays.tsx',
  'server.ts',
  'server/routes/fm27Routes.ts',
  'server/routes/fmDecodeRoutes.ts',
]);

function parseNullDelimitedPaths(output) {
  return (output || '')
    .split('\0')
    .filter(Boolean)
    .map((file) => file.replace(/\\/g, '/'));
}

function runGit(args, repoRoot, input) {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    input,
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error) {
    throw new Error(`pre-commit: failed to run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = (result.stderr || '').trimEnd();
    throw new Error(
      stderr || `pre-commit: git ${args[0] ?? ''} failed (exit code ${result.status ?? 1}).`,
    );
  }
  return result.stdout || '';
}

export function getStagedFiles(repoRoot = REPO_ROOT) {
  const stdout = runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], repoRoot);
  return parseNullDelimitedPaths(stdout);
}

export function getUnstagedFiles(repoRoot = REPO_ROOT) {
  const stdout = runGit(['diff', '--name-only', '-z'], repoRoot);
  return parseNullDelimitedPaths(stdout);
}

export function getOverlappingStagedFiles(stagedFiles, unstagedFiles) {
  if (stagedFiles.length === 0 || unstagedFiles.length === 0) {
    return [];
  }
  const unstagedSet = new Set(unstagedFiles);
  return stagedFiles.filter((file) => unstagedSet.has(file));
}

export function materializeStagedIndex(repoRoot, targetDir, options = {}) {
  const { checkoutAll = false, files = [] } = options;
  const normalizedPrefix = `${targetDir.replace(/\\/g, '/').replace(/\/?$/, '/')}`;
  if (checkoutAll) {
    runGit(['checkout-index', '-a', '-f', `--prefix=${normalizedPrefix}`], repoRoot);
    return;
  }
  const uniqueFiles = [...new Set(files)];
  if (uniqueFiles.length === 0) {
    return;
  }
  runGit(
    ['checkout-index', '-f', `--prefix=${normalizedPrefix}`, '--stdin', '-z'],
    repoRoot,
    `${uniqueFiles.join('\0')}\0`,
  );
}

export function isOxlintFile(file) {
  if (OXLINT_EXACT_FILES.has(file)) return true;
  return /^(?:src|server|scripts|evals)\/.*\.(?:ts|tsx|js|mjs)$/.test(file);
}

export function isPrettierFile(file) {
  if (PRETTIER_EXACT_FILES.has(file)) return true;
  if (/^\.github\/.*\.yml$/.test(file)) return true;
  if (/^evals\/.*\.mjs$/.test(file)) return true;
  if (/^scripts\/.*\.mjs$/.test(file)) return true;
  if (/^server\/.*\.ts$/.test(file)) return true;
  if (/^src\/.*\.(?:ts|tsx|css)$/.test(file)) return true;
  return false;
}

export function isPythonFile(file) {
  return /^(?:public|scripts|tests\/python)\/[^/]+\.py$/.test(file);
}

export const isPublicPythonFile = isPythonFile;

export function isTypographyCheckFile(file) {
  if (TYPOGRAPHY_CHECK_FILES.has(file)) {
    return true;
  }
  return (
    /^src\/.*\.(?:ts|tsx)$/.test(file) &&
    !file.endsWith('.test.ts') &&
    !file.endsWith('.test.tsx') &&
    !file.endsWith('.spec.ts') &&
    !file.endsWith('.spec.tsx')
  );
}

export function isTestDeterminismCheckFile(file) {
  if (TEST_DETERMINISM_CHECK_FILES.has(file)) {
    return true;
  }
  return /^(?:src|server)\/.*\.test\.(?:ts|tsx)$/.test(file);
}

export function isFormattingContractFile(file) {
  if (file === 'scripts/check-formatting-contract.mjs') {
    return true;
  }
  return (
    /^src\/(?:components|utils)\/.*\.(?:ts|tsx)$/.test(file) &&
    !file.endsWith('.test.ts') &&
    !file.endsWith('.test.tsx')
  );
}

export function isFmsaveSyncFile(file) {
  return FMSAVE_SYNC_FILES.has(file) || /^\.github\/workflows\/[^/]+\.yml$/.test(file);
}

export function isPeerDepsContractFile(file) {
  return (
    PEER_DEPS_CONTRACT_FILES.has(file) ||
    /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file) ||
    /^\.github\/actions\/.+\/action\.ya?ml$/.test(file)
  );
}

export function isLicenseCheckFile(file) {
  return LICENSE_CHECK_FILES.has(file);
}

export function isAppMapCheckFile(file) {
  if (APP_MAP_CHECK_FILES.has(file)) {
    return true;
  }
  return (
    /^src\/components\/.+\.tsx$/.test(file) &&
    !file.endsWith('.test.tsx') &&
    !file.endsWith('.spec.tsx')
  );
}

function resolveToolCommand(toolName, repoRoot, toolsRoot) {
  const binName = process.platform === 'win32' ? `${toolName}.cmd` : toolName;
  const candidates = [path.join(repoRoot, 'node_modules', '.bin', binName)];
  if (toolsRoot && toolsRoot !== repoRoot) {
    candidates.push(path.join(toolsRoot, 'node_modules', '.bin', binName));
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return { command: candidate, prefixArgs: [] };
    }
  }
  return { command: 'npx', prefixArgs: ['--no-install', toolName] };
}

function resolveConfigPath(fileName, repoRoot, toolsRoot) {
  const repoCandidate = path.join(repoRoot, fileName);
  if (existsSync(repoCandidate)) {
    return repoCandidate;
  }
  if (toolsRoot && toolsRoot !== repoRoot) {
    const toolsCandidate = path.join(toolsRoot, fileName);
    if (existsSync(toolsCandidate)) {
      return toolsCandidate;
    }
  }
  return null;
}

function runCheck(label, command, args, options = {}) {
  const { cwd = REPO_ROOT, env = process.env, stdio = 'inherit', quiet = false } = options;
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio,
  });
  if (result.error) {
    if (!quiet) {
      console.error(`pre-commit: failed to launch ${label} (${command}): ${result.error.message}`);
    }
    return false;
  }
  if (result.status !== 0) {
    if (!quiet) {
      console.error(`pre-commit: ${label} failed (exit code ${result.status ?? 1}).`);
    }
    return false;
  }
  return true;
}

export function runPreCommit(options = {}) {
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const toolsRoot =
    options.toolsRoot ??
    (existsSync(path.join(repoRoot, 'node_modules', '.bin')) ? repoRoot : SCRIPT_REPO_ROOT);
  const stdio = options.stdio ?? 'inherit';
  const quiet = options.quiet ?? false;
  const tempDirParent = options.tempDirParent ?? os.tmpdir();
  const checkRunner = options.runCheckImpl ?? runCheck;
  const log = (message) => {
    if (!quiet) {
      console.log(message);
    }
  };

  const stagedFiles = getStagedFiles(repoRoot);
  if (stagedFiles.length === 0) {
    return {
      ok: true,
      usedTempDir: false,
      tempDir: null,
      stagedFiles,
      overlappingFiles: [],
      checksRun: [],
      failedChecks: [],
    };
  }

  const oxlintFiles = stagedFiles.filter(isOxlintFile);
  const prettierFiles = stagedFiles.filter(isPrettierFile);
  const pythonFiles = stagedFiles.filter(isPythonFile);
  const needsTypographyCheck = stagedFiles.some(isTypographyCheckFile);
  const needsTestDeterminismCheck = stagedFiles.some(isTestDeterminismCheckFile);
  const needsFormattingContract = stagedFiles.some(isFormattingContractFile);
  const needsFmsaveSync = stagedFiles.some(isFmsaveSyncFile);
  const needsPeerDepsContract = stagedFiles.some(isPeerDepsContractFile);
  const needsLicenseCheck = stagedFiles.some(isLicenseCheckFile);
  const needsAppMapCheck = stagedFiles.some(isAppMapCheckFile);

  if (
    oxlintFiles.length === 0 &&
    prettierFiles.length === 0 &&
    pythonFiles.length === 0 &&
    !needsTypographyCheck &&
    !needsTestDeterminismCheck &&
    !needsFormattingContract &&
    !needsFmsaveSync &&
    !needsPeerDepsContract &&
    !needsLicenseCheck &&
    !needsAppMapCheck
  ) {
    return {
      ok: true,
      usedTempDir: false,
      tempDir: null,
      stagedFiles,
      overlappingFiles: [],
      checksRun: [],
      failedChecks: [],
    };
  }

  const unstagedFiles = getUnstagedFiles(repoRoot);
  const overlappingFiles = getOverlappingStagedFiles(stagedFiles, unstagedFiles);
  const useTempDir = overlappingFiles.length > 0;
  const needsContractCheck =
    needsTypographyCheck ||
    needsTestDeterminismCheck ||
    needsFormattingContract ||
    needsFmsaveSync ||
    needsPeerDepsContract ||
    needsLicenseCheck ||
    needsAppMapCheck;

  let tempDir = null;
  let ok = true;
  const checksRun = [];
  const failedChecks = [];

  try {
    let checkRoot = repoRoot;
    if (useTempDir) {
      tempDir = mkdtempSync(path.join(tempDirParent, 'fm27-pre-commit-'));
      materializeStagedIndex(repoRoot, tempDir, {
        checkoutAll: needsContractCheck,
        files: [...oxlintFiles, ...prettierFiles, ...pythonFiles],
      });
      checkRoot = tempDir;
    }

    const executeCheck = (label, command, args, env = process.env) => {
      checksRun.push(label);
      const passed = checkRunner(label, command, args, {
        cwd: checkRoot,
        env,
        stdio,
        quiet,
      });
      if (!passed) {
        ok = false;
        failedChecks.push(label);
      }
      return passed;
    };

    if (oxlintFiles.length > 0) {
      log(`pre-commit: oxlint (${oxlintFiles.length} file(s))`);
      const oxlintTool = resolveToolCommand('oxlint', repoRoot, toolsRoot);
      const oxlintConfig = resolveConfigPath('.oxlintrc.json', repoRoot, toolsRoot);
      const oxlintArgs = [...oxlintTool.prefixArgs];
      if (oxlintConfig) {
        oxlintArgs.push('-c', oxlintConfig);
      }
      oxlintArgs.push(...oxlintFiles);
      executeCheck('oxlint', oxlintTool.command, oxlintArgs);
    }

    if (prettierFiles.length > 0) {
      log(`pre-commit: prettier --check (${prettierFiles.length} file(s))`);
      const prettierTool = resolveToolCommand('prettier', repoRoot, toolsRoot);
      const prettierConfig = resolveConfigPath('.prettierrc.json', repoRoot, toolsRoot);
      const prettierIgnore = resolveConfigPath('.prettierignore', repoRoot, toolsRoot);
      const prettierArgs = [...prettierTool.prefixArgs];
      if (prettierConfig) {
        prettierArgs.push('--config', prettierConfig);
      }
      if (prettierIgnore) {
        prettierArgs.push('--ignore-path', prettierIgnore);
      }
      prettierArgs.push('--check', ...prettierFiles);
      executeCheck('prettier --check', prettierTool.command, prettierArgs);
    }

    if (pythonFiles.length > 0) {
      mkdirSync(PYCACHE_DIR, { recursive: true });
      log(`pre-commit: python3 -m py_compile (${pythonFiles.length} file(s))`);
      const pyEnv = { ...process.env, PYTHONPYCACHEPREFIX: PYCACHE_DIR };
      executeCheck('python3 -m py_compile', 'python3', ['-m', 'py_compile', ...pythonFiles], pyEnv);
    }

    if (needsTypographyCheck) {
      log('pre-commit: check-typography');
      executeCheck('check-typography', process.execPath, [
        path.join(toolsRoot, 'scripts', 'check-typography.mjs'),
        `--repo-root=${checkRoot}`,
      ]);
    }

    if (needsTestDeterminismCheck) {
      log('pre-commit: check-test-determinism');
      executeCheck('check-test-determinism', process.execPath, [
        path.join(toolsRoot, 'scripts', 'check-test-determinism.mjs'),
        `--repo-root=${checkRoot}`,
      ]);
    }

    if (needsFormattingContract) {
      log('pre-commit: check-formatting-contract');
      executeCheck('check-formatting-contract', process.execPath, [
        'scripts/check-formatting-contract.mjs',
      ]);
    }

    if (needsFmsaveSync) {
      log('pre-commit: check-fmsave-sync');
      executeCheck('check-fmsave-sync', process.execPath, ['scripts/check-fmsave-sync.mjs']);
    }

    if (needsPeerDepsContract) {
      log('pre-commit: check-peer-deps-contract');
      executeCheck('check-peer-deps-contract', process.execPath, [
        'scripts/check-peer-deps-contract.mjs',
      ]);
    }

    if (needsLicenseCheck) {
      log('pre-commit: check-licenses');
      executeCheck('check-licenses', process.execPath, ['scripts/check-licenses.mjs']);
    }

    if (needsAppMapCheck) {
      log('pre-commit: check-app-map');
      executeCheck('check-app-map', process.execPath, ['scripts/check-app-map.mjs']);
    }
  } finally {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }

  return {
    ok,
    usedTempDir: useTempDir,
    tempDir,
    stagedFiles,
    overlappingFiles,
    checksRun,
    failedChecks,
  };
}

function main() {
  let result;
  try {
    result = runPreCommit();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  if (!result.ok) {
    console.error(
      'pre-commit: one or more staged checks failed. Fix the issues above and re-stage before committing.',
    );
    process.exit(1);
  }
}

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;

if (isDirectExecution) {
  main();
}
