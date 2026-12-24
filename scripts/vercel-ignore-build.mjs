#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency Vercel Ignored Build Step (`vercel.json` `ignoreCommand`).
 * Runs before `installCommand`, so it uses Node built-in modules only.
 *
 * Vercel exit-code semantics:
 *   - exit 0: skip the build
 *   - exit 1: proceed with the build
 */

import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND_PRODUCTION_EXACT_FILES = new Set([
  'index.html',
  'vite.config.ts',
  'tsconfig.json',
  'package.json',
  'package-lock.json',
  'vercel.json',
  '.nvmrc',
  'scripts/vercel-ignore-build.mjs',
]);

const ZERO_SHA_RX = /^0+$/;

export const FRONTEND_NON_PRODUCTION_SRC_PREFIXES = ['src/test/', 'src/testUtils/'];
export const FRONTEND_NON_PRODUCTION_SRC_SEGMENTS = ['/__fixtures__/'];
export const FRONTEND_NON_PRODUCTION_SRC_SUFFIXES = ['.test.ts', '.test.tsx'];

export const PACKAGE_JSON_BUILD_RELEVANT_FIELDS = [
  'dependencies',
  'devDependencies',
  'overrides',
  'engines',
  'type',
];

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

/**
 * Compares two `package.json` JSON strings and reports whether any build- or
 * runtime-relevant field (`dependencies`, `devDependencies`, `overrides`,
 * `engines`, `type`, or `scripts.build`) changed.
 * Fails open (`changed: true`) on parse errors or non-object payloads.
 */
export function hasBuildRelevantPackageJsonChange(baseJsonText, headJsonText) {
  let basePkg;
  let headPkg;
  try {
    basePkg = JSON.parse(baseJsonText);
    headPkg = JSON.parse(headJsonText);
  } catch {
    return {
      changed: true,
      changedFields: ['<parse-error>'],
    };
  }

  if (
    !basePkg ||
    typeof basePkg !== 'object' ||
    Array.isArray(basePkg) ||
    !headPkg ||
    typeof headPkg !== 'object' ||
    Array.isArray(headPkg)
  ) {
    return {
      changed: true,
      changedFields: ['<invalid-package-json>'],
    };
  }

  const changedFields = [];
  for (const field of PACKAGE_JSON_BUILD_RELEVANT_FIELDS) {
    if (stableStringify(basePkg[field] ?? null) !== stableStringify(headPkg[field] ?? null)) {
      changedFields.push(field);
    }
  }

  const baseBuildScript =
    basePkg.scripts && typeof basePkg.scripts === 'object' ? (basePkg.scripts.build ?? null) : null;
  const headBuildScript =
    headPkg.scripts && typeof headPkg.scripts === 'object' ? (headPkg.scripts.build ?? null) : null;
  if (stableStringify(baseBuildScript) !== stableStringify(headBuildScript)) {
    changedFields.push('scripts.build');
  }

  return {
    changed: changedFields.length > 0,
    changedFields,
  };
}

function normalizeRepoPath(filePath) {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

export function isFrontendProductionPath(rawPath) {
  const filePath = normalizeRepoPath(rawPath);
  if (!filePath) {
    return false;
  }

  if (FRONTEND_PRODUCTION_EXACT_FILES.has(filePath)) {
    return true;
  }

  if (filePath.startsWith('public/')) {
    return true;
  }

  if (filePath.startsWith('src/')) {
    if (
      FRONTEND_NON_PRODUCTION_SRC_PREFIXES.some((prefix) => filePath.startsWith(prefix)) ||
      FRONTEND_NON_PRODUCTION_SRC_SEGMENTS.some((segment) => filePath.includes(segment)) ||
      FRONTEND_NON_PRODUCTION_SRC_SUFFIXES.some((suffix) => filePath.endsWith(suffix))
    ) {
      return false;
    }
    return true;
  }

  return false;
}

export function shouldBuildForChangedFiles(files) {
  const matchedFiles = [];
  for (const rawFile of files) {
    const normalized = normalizeRepoPath(rawFile);
    if (normalized && isFrontendProductionPath(normalized)) {
      matchedFiles.push(normalized);
    }
  }
  return {
    shouldBuild: matchedFiles.length > 0,
    matchedFiles,
  };
}

function defaultRunGitDiff(baseRef, cwd) {
  const result = spawnSync(
    'git',
    ['-c', 'core.quotepath=false', 'diff', '--name-only', baseRef, 'HEAD', '--'],
    {
      cwd,
      encoding: 'utf8',
    },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

function defaultRunGitShow(gitRef, filePath, cwd) {
  const result = spawnSync('git', ['show', `${gitRef}:${filePath}`], {
    cwd,
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

export function evaluateVercelIgnoreBuild({
  env = process.env,
  cwd = process.cwd(),
  runGitDiff = defaultRunGitDiff,
  runGitShow = defaultRunGitShow,
} = {}) {
  const commitRef = (env.VERCEL_GIT_COMMIT_REF ?? '').trim();
  if (commitRef !== 'main') {
    const label = commitRef || '<unset>';
    return {
      exitCode: 0,
      reason: `Skipping Vercel build: VERCEL_GIT_COMMIT_REF is "${label}" (only "main" deploys).`,
      matchedFiles: [],
    };
  }

  const rawPreviousSha = (env.VERCEL_GIT_PREVIOUS_SHA ?? '').trim();
  const hasPreviousSha = rawPreviousSha.length > 0 && !ZERO_SHA_RX.test(rawPreviousSha);
  const baseRef = hasPreviousSha ? rawPreviousSha : 'HEAD^';

  const diffResult = runGitDiff(baseRef, cwd);
  if (diffResult.error || diffResult.status !== 0) {
    const detail = diffResult.error
      ? diffResult.error.message
      : (diffResult.stderr || `git diff exited with status ${diffResult.status}`).trim();
    return {
      exitCode: 1,
      reason: `Proceeding with Vercel build (fail-open): unable to diff ${baseRef}..HEAD (${detail}).`,
      matchedFiles: [],
    };
  }

  const changedFiles = diffResult.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const { shouldBuild, matchedFiles } = shouldBuildForChangedFiles(changedFiles);
  if (shouldBuild) {
    // If package.json is the sole matched frontend file, inspect whether any
    // runtime/build-relevant field changed so scripts-only edits skip redundant builds.
    if (matchedFiles.length === 1 && matchedFiles[0] === 'package.json') {
      const baseShow = runGitShow(baseRef, 'package.json', cwd);
      const headShow = runGitShow('HEAD', 'package.json', cwd);
      if (baseShow.error || baseShow.status !== 0 || headShow.error || headShow.status !== 0) {
        const detail =
          baseShow.error?.message ||
          headShow.error?.message ||
          (baseShow.status !== 0 ? baseShow.stderr : headShow.stderr).trim() ||
          'git show failed';
        return {
          exitCode: 1,
          reason: `Proceeding with Vercel build (fail-open): unable to inspect package.json diff (${detail}).`,
          matchedFiles,
        };
      }

      const pkgCheck = hasBuildRelevantPackageJsonChange(baseShow.stdout, headShow.stdout);
      if (!pkgCheck.changed) {
        return {
          exitCode: 0,
          reason: `Skipping Vercel build: package.json changed only non-build fields between ${baseRef} and HEAD.`,
          matchedFiles: [],
        };
      }

      return {
        exitCode: 1,
        reason: `Proceeding with Vercel build: package.json changed build-relevant field(s) (${pkgCheck.changedFields.join(', ')}).`,
        matchedFiles,
      };
    }

    return {
      exitCode: 1,
      reason: `Proceeding with Vercel build: ${matchedFiles.length} frontend production file(s) changed (${matchedFiles.slice(0, 5).join(', ')}).`,
      matchedFiles,
    };
  }

  return {
    exitCode: 0,
    reason: `Skipping Vercel build: ${changedFiles.length} changed file(s) between ${baseRef} and HEAD do not affect the frontend production bundle.`,
    matchedFiles: [],
  };
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const decision = evaluateVercelIgnoreBuild();
  console.log(decision.reason);
  process.exit(decision.exitCode);
}
