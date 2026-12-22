#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only Vercel live-config drift check (`npm run check:vercel:config`).
 * Queries the Vercel REST API for project `prj_6VPjJ6YrN8CGiyNsD3kFnmnE9EmZ`
 * when `VERCEL_TOKEN` is set, and skips/fails-open cleanly when `VERCEL_TOKEN`
 * is unset or when the network is unreachable (unless `--strict` is passed).
 *
 * Checks:
 *   1. `installCommand` is unset (null / empty) so `vercel.json` ("npm ci") applies
 *   2. `NPM_CONFIG_LEGACY_PEER_DEPS` is absent from project environment variables
 *   3. `commandForIgnoringBuildStep` matches `ignoreCommand` in `vercel.json` (e.g. `node scripts/vercel-ignore-build.mjs`)
 *   4. `nodeVersion` matches the Node major version pinned in `.nvmrc` (e.g. `26.x`)
 *
 * Security guardrail: never prints `VERCEL_TOKEN` or any environment variable values.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_VERCEL_PROJECT_ID = 'prj_6VPjJ6YrN8CGiyNsD3kFnmnE9EmZ';
export const FORBIDDEN_ENV_KEY = 'NPM_CONFIG_LEGACY_PEER_DEPS';

const VERCEL_API_BASE = 'https://api.vercel.com/v9/projects';

/**
 * Reads the expected Node.js major version from `.nvmrc`.
 *
 * @param {string} [repoRoot]
 */
export function readExpectedNodeMajor(repoRoot = process.cwd()) {
  const raw = readFileSync(join(repoRoot, '.nvmrc'), 'utf8').trim();
  const match = raw.match(/^v?(\d+)/);
  if (!match) {
    throw new Error(`Unable to parse Node major version from .nvmrc: ${JSON.stringify(raw)}`);
  }
  return match[1];
}

/**
 * Reads the expected Vercel Ignored Build Step command from `vercel.json` (`ignoreCommand`).
 *
 * @param {string} [repoRoot]
 */
export function readExpectedIgnoredBuildStep(repoRoot = process.cwd()) {
  const vercelJsonPath = join(repoRoot, 'vercel.json');
  let raw;
  try {
    raw = readFileSync(vercelJsonPath, 'utf8');
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Unable to read vercel.json at ${vercelJsonPath}: ${detail}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Unable to parse vercel.json at ${vercelJsonPath}: ${detail}`);
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof parsed.ignoreCommand !== 'string' ||
    parsed.ignoreCommand.trim().length === 0
  ) {
    throw new Error(
      `vercel.json at ${vercelJsonPath} must define a non-empty string "ignoreCommand".`,
    );
  }

  return parsed.ignoreCommand.trim();
}

export const EXPECTED_IGNORED_BUILD_STEP = readExpectedIgnoredBuildStep(DEFAULT_REPO_ROOT);

/**
 * Evaluates a Vercel project REST API response against repository guardrails.
 * Never reads or returns environment variable values.
 *
 * @param {unknown} project
 * @param {{ expectedNodeMajor: string, expectedIgnoredBuildStep?: string }} options
 */
export function evaluateVercelLiveConfig(
  project,
  { expectedNodeMajor, expectedIgnoredBuildStep = EXPECTED_IGNORED_BUILD_STEP },
) {
  const violations = [];
  const expectedNodeVersion = `${expectedNodeMajor}.x`;

  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    return {
      ok: false,
      violations: ['Vercel project payload is missing or not a JSON object.'],
      summary: {
        installCommand: null,
        hasForbiddenPeerDepsEnv: false,
        commandForIgnoringBuildStep: null,
        nodeVersion: null,
        expectedNodeVersion,
      },
    };
  }

  const record = /** @type {Record<string, unknown>} */ (project);

  // 1. installCommand must be unset (null / undefined / empty string)
  const rawInstallCommand =
    typeof record.installCommand === 'string' ? record.installCommand.trim() : '';
  if (rawInstallCommand.length > 0) {
    violations.push(
      `Dashboard installCommand override must be unset so vercel.json ("npm ci") applies; got ${JSON.stringify(rawInstallCommand)}.`,
    );
  }

  // 2. NPM_CONFIG_LEGACY_PEER_DEPS must be absent from env vars (inspect key names only)
  const envEntries = Array.isArray(record.env) ? record.env : [];
  const forbiddenEntries = envEntries.filter(
    (entry) => entry && typeof entry === 'object' && entry.key === FORBIDDEN_ENV_KEY,
  );
  const hasForbiddenPeerDepsEnv = forbiddenEntries.length > 0;
  if (hasForbiddenPeerDepsEnv) {
    const targets = forbiddenEntries
      .flatMap((entry) => (Array.isArray(entry.target) ? entry.target : []))
      .filter((t) => typeof t === 'string');
    const targetSuffix =
      targets.length > 0 ? ` (targets: ${[...new Set(targets)].join(', ')})` : '';
    violations.push(
      `Forbidden environment variable "${FORBIDDEN_ENV_KEY}" is still present${targetSuffix}; delete it in Vercel project settings.`,
    );
  }

  // 3. commandForIgnoringBuildStep must match ignoreCommand from vercel.json
  const rawIgnoredBuildStep =
    typeof record.commandForIgnoringBuildStep === 'string'
      ? record.commandForIgnoringBuildStep.trim()
      : '';
  if (!rawIgnoredBuildStep) {
    violations.push(
      `Project-level commandForIgnoringBuildStep is unset; expected ${JSON.stringify(expectedIgnoredBuildStep)}.`,
    );
  } else if (rawIgnoredBuildStep !== expectedIgnoredBuildStep) {
    violations.push(
      `Project-level commandForIgnoringBuildStep drifted: expected ${JSON.stringify(expectedIgnoredBuildStep)}, got ${JSON.stringify(rawIgnoredBuildStep)}.`,
    );
  }

  // 4. nodeVersion must match .nvmrc major version (e.g. "26.x")
  const rawNodeVersion = typeof record.nodeVersion === 'string' ? record.nodeVersion.trim() : '';
  if (rawNodeVersion !== expectedNodeVersion) {
    violations.push(
      `Project nodeVersion must match .nvmrc (${JSON.stringify(expectedNodeVersion)}), got ${JSON.stringify(rawNodeVersion || null)}.`,
    );
  }

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      installCommand: rawInstallCommand || null,
      hasForbiddenPeerDepsEnv,
      commandForIgnoringBuildStep: rawIgnoredBuildStep || null,
      nodeVersion: rawNodeVersion || null,
      expectedNodeVersion,
    },
  };
}

/**
 * Runs the read-only Vercel live-config drift check.
 */
export async function runVercelLiveConfigCheck({
  env = process.env,
  repoRoot = process.cwd(),
  projectId = (env.VERCEL_PROJECT_ID ?? '').trim() || DEFAULT_VERCEL_PROJECT_ID,
  teamId = (env.VERCEL_TEAM_ID ?? '').trim() || '',
  fetchImpl = globalThis.fetch,
  strict = false,
} = {}) {
  const token = (env.VERCEL_TOKEN ?? '').trim();
  if (!token) {
    return {
      status: 'skipped',
      ok: true,
      exitCode: 0,
      projectId,
      message: 'Skipping Vercel live-config drift check: VERCEL_TOKEN is not set.',
      violations: [],
      summary: null,
    };
  }

  const expectedNodeMajor = readExpectedNodeMajor(repoRoot);
  const expectedIgnoredBuildStep = readExpectedIgnoredBuildStep(repoRoot);
  const query = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
  const url = `${VERCEL_API_BASE}/${encodeURIComponent(projectId)}${query}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (!strict) {
      return {
        status: 'skipped',
        ok: true,
        exitCode: 0,
        projectId,
        message: `Skipping Vercel live-config drift check (offline/network error): ${detail}`,
        violations: [],
        summary: null,
      };
    }
    return {
      status: 'error',
      ok: false,
      exitCode: 1,
      projectId,
      message: `Vercel live-config drift check network error: ${detail}`,
      violations: [`Network error querying Vercel project ${projectId}: ${detail}`],
      summary: null,
    };
  }

  if (!response.ok) {
    return {
      status: 'error',
      ok: false,
      exitCode: 1,
      projectId,
      message: `Vercel API returned HTTP ${response.status} for project ${projectId}.`,
      violations: [
        `Vercel API request for project ${projectId} failed with HTTP ${response.status} (check VERCEL_TOKEN read scope and project/team ID).`,
      ],
      summary: null,
    };
  }

  let project;
  try {
    project = await response.json();
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      status: 'error',
      ok: false,
      exitCode: 1,
      projectId,
      message: `Failed to parse Vercel API JSON response: ${detail}`,
      violations: [`Failed to parse Vercel API JSON response for ${projectId}: ${detail}`],
      summary: null,
    };
  }

  const evaluation = evaluateVercelLiveConfig(project, {
    expectedNodeMajor,
    expectedIgnoredBuildStep,
  });
  if (!evaluation.ok) {
    return {
      status: 'drift',
      ok: false,
      exitCode: 1,
      projectId,
      message: `Vercel live-config drift detected for ${projectId} (${evaluation.violations.length} violation(s)).`,
      violations: evaluation.violations,
      summary: evaluation.summary,
    };
  }

  return {
    status: 'ok',
    ok: true,
    exitCode: 0,
    projectId,
    message: `Vercel live-config parity ok — ${projectId}: installCommand=unset, ${FORBIDDEN_ENV_KEY}=absent, commandForIgnoringBuildStep=configured, nodeVersion=${evaluation.summary.nodeVersion}.`,
    violations: [],
    summary: evaluation.summary,
  };
}

function parseCliArgs(argv) {
  let projectId = (process.env.VERCEL_PROJECT_ID ?? '').trim() || DEFAULT_VERCEL_PROJECT_ID;
  let teamId = (process.env.VERCEL_TEAM_ID ?? '').trim() || '';
  let strict = false;

  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--project-id=')) {
      projectId = arg.slice('--project-id='.length).trim() || projectId;
    } else if (arg.startsWith('--team-id=')) {
      teamId = arg.slice('--team-id='.length).trim();
    } else if (arg === '--strict') {
      strict = true;
    }
  }

  return { projectId, teamId, strict };
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const { projectId, teamId, strict } = parseCliArgs(process.argv);
  const outcome = await runVercelLiveConfigCheck({ projectId, teamId, strict });

  if (!outcome.ok) {
    console.error(outcome.message);
    for (const violation of outcome.violations) {
      console.error(`  - ${violation}`);
    }
    process.exit(outcome.exitCode);
  }

  console.log(outcome.message);
  process.exit(outcome.exitCode);
}
