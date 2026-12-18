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
      filePath.startsWith('src/test/') ||
      filePath.endsWith('.test.ts') ||
      filePath.endsWith('.test.tsx')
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

export function evaluateVercelIgnoreBuild({
  env = process.env,
  cwd = process.cwd(),
  runGitDiff = defaultRunGitDiff,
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
