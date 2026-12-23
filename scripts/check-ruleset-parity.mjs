#!/usr/bin/env node
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Read-only GitHub branch ruleset parity audit (`npm run check:ruleset:parity`).
 * Inspects live GitHub Ruleset `27718811` on `bd94fd/fm27-command-hub` via `gh api`
 * and verifies that branch protection stays aligned with the live repository ruleset
 * (`.github/workflows/roadmap-check.yml` `roadmap` and `.github/workflows/ci.yml` `verify`):
 *   - enforcement is "active"
 *   - branch protection rules include "deletion" and "non_fast_forward"
 *   - required_status_checks includes "roadmap" and "verify"
 *     (`browser-audits` continues to run in `.github/workflows/ci.yml` on PRs;
 *     `merge_queue` is optional — if present, merge_method must be "SQUASH" when specified)
 *
 * Strictly read-only: never mutates GitHub settings or prints tokens.
 */

import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXPECTED_REPO = 'bd94fd/fm27-command-hub';
export const EXPECTED_RULESET_ID = 27718811;
export const EXPECTED_REQUIRED_CHECKS = ['roadmap', 'verify'];
export const EXPECTED_REQUIRED_RULES = ['deletion', 'non_fast_forward'];

/**
 * Evaluates a GitHub Ruleset API payload against expected branch-protection parity.
 *
 * @param {unknown} ruleset
 * @param {{ expectedChecks?: string[]; expectedRules?: string[] }} [options]
 */
export function evaluateRulesetParity(
  ruleset,
  { expectedChecks = EXPECTED_REQUIRED_CHECKS, expectedRules = EXPECTED_REQUIRED_RULES } = {},
) {
  const violations = [];

  if (!ruleset || typeof ruleset !== 'object' || Array.isArray(ruleset)) {
    return {
      ok: false,
      violations: ['Ruleset payload is missing or not a JSON object.'],
      summary: {
        enforcement: null,
        presentRules: [],
        missingRules: [...expectedRules],
        requiredChecks: [],
        missingChecks: [...expectedChecks],
        hasMergeQueue: false,
        mergeMethod: null,
      },
    };
  }

  const record = /** @type {Record<string, unknown>} */ (ruleset);
  const enforcement = typeof record.enforcement === 'string' ? record.enforcement.trim() : null;
  if (enforcement !== 'active') {
    violations.push(
      `Ruleset enforcement must be "active", got ${JSON.stringify(record.enforcement ?? null)}.`,
    );
  }

  const rules = Array.isArray(record.rules) ? record.rules : [];

  const ruleTypes = new Set(
    rules
      .map((rule) =>
        rule && typeof rule === 'object' && typeof rule.type === 'string' ? rule.type.trim() : '',
      )
      .filter(Boolean),
  );
  const presentRules = expectedRules.filter((ruleType) => ruleTypes.has(ruleType));
  const missingRules = expectedRules.filter((ruleType) => !ruleTypes.has(ruleType));

  if (missingRules.length > 0) {
    violations.push(
      `Required protection rules missing: ${missingRules.join(', ')} (configured: ${[...ruleTypes].join(', ') || 'none'}).`,
    );
  }

  const statusChecksRule = rules.find(
    (rule) => rule && typeof rule === 'object' && rule.type === 'required_status_checks',
  );
  const rawChecks = Array.isArray(statusChecksRule?.parameters?.required_status_checks)
    ? statusChecksRule.parameters.required_status_checks
    : [];
  const requiredChecks = rawChecks
    .map((entry) => (entry && typeof entry.context === 'string' ? entry.context.trim() : ''))
    .filter(Boolean);

  const requiredCheckSet = new Set(requiredChecks);
  const missingChecks = expectedChecks.filter((check) => !requiredCheckSet.has(check));

  if (!statusChecksRule) {
    violations.push(
      `Missing "required_status_checks" rule (expected contexts: ${expectedChecks.join(', ')}).`,
    );
  } else if (missingChecks.length > 0) {
    violations.push(
      `Required status checks missing: ${missingChecks.join(', ')} (configured: ${requiredChecks.join(', ') || 'none'}).`,
    );
  }

  const mergeQueueRule = rules.find(
    (rule) => rule && typeof rule === 'object' && rule.type === 'merge_queue',
  );
  const hasMergeQueue = Boolean(mergeQueueRule);
  const mergeMethod =
    typeof mergeQueueRule?.parameters?.merge_method === 'string'
      ? mergeQueueRule.parameters.merge_method.trim()
      : null;

  if (hasMergeQueue && mergeMethod && mergeMethod.toUpperCase() !== 'SQUASH') {
    violations.push(
      `Merge queue merge_method must be "SQUASH" to match squash-only repository policy, got ${JSON.stringify(mergeMethod)}.`,
    );
  }

  return {
    ok: violations.length === 0,
    violations,
    summary: {
      enforcement,
      presentRules,
      missingRules,
      requiredChecks,
      missingChecks,
      hasMergeQueue,
      mergeMethod,
    },
  };
}

function defaultRunGhApi(endpoint) {
  const result = spawnSync('gh', ['api', endpoint], {
    encoding: 'utf8',
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error,
  };
}

/**
 * Queries GitHub Ruleset `27718811` (read-only) via `gh api` and validates parity.
 */
export function runRulesetParityCheck({
  repo = EXPECTED_REPO,
  rulesetId = EXPECTED_RULESET_ID,
  runGhApi = defaultRunGhApi,
} = {}) {
  const endpoint = `repos/${repo}/rulesets/${rulesetId}`;
  const result = runGhApi(endpoint);

  if (result.error) {
    return {
      ok: false,
      exitCode: 1,
      endpoint,
      violations: [
        `Unable to invoke gh CLI for ${endpoint}: ${result.error.message}. Ensure GitHub CLI (gh) is installed and authenticated.`,
      ],
      summary: null,
    };
  }

  if (result.status !== 0) {
    const detail = (result.stderr || `gh api exited with status ${result.status}`).trim();
    return {
      ok: false,
      exitCode: 1,
      endpoint,
      violations: [`gh api ${endpoint} failed: ${detail}`],
      summary: null,
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (err) {
    return {
      ok: false,
      exitCode: 1,
      endpoint,
      violations: [
        `Failed to parse JSON response from gh api ${endpoint}: ${err instanceof Error ? err.message : String(err)}`,
      ],
      summary: null,
    };
  }

  const evaluation = evaluateRulesetParity(parsed);
  return {
    ok: evaluation.ok,
    exitCode: evaluation.ok ? 0 : 1,
    endpoint,
    violations: evaluation.violations,
    summary: evaluation.summary,
  };
}

function parseCliArgs(argv) {
  let repo = (process.env.GITHUB_REPOSITORY ?? '').trim() || EXPECTED_REPO;
  let rulesetId = Number.parseInt(process.env.RULESET_ID ?? '', 10) || EXPECTED_RULESET_ID;

  for (const arg of argv.slice(2)) {
    if (arg.startsWith('--repo=')) {
      repo = arg.slice('--repo='.length).trim() || repo;
    } else if (arg.startsWith('--ruleset-id=')) {
      const parsed = Number.parseInt(arg.slice('--ruleset-id='.length).trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        rulesetId = parsed;
      }
    }
  }

  return { repo, rulesetId };
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const { repo, rulesetId } = parseCliArgs(process.argv);
  const outcome = runRulesetParityCheck({ repo, rulesetId });

  if (!outcome.ok) {
    console.error(
      `GitHub ruleset parity check failed for ${outcome.endpoint} (${outcome.violations.length} violation(s)):`,
    );
    for (const violation of outcome.violations) {
      console.error(`  - ${violation}`);
    }
    process.exit(outcome.exitCode);
  }

  const rulesList = outcome.summary?.presentRules.join(', ') ?? '';
  const checksList = outcome.summary?.requiredChecks.join(', ') ?? '';
  const mergeQueueStatus = outcome.summary?.hasMergeQueue
    ? `, merge_queue=active${outcome.summary?.mergeMethod ? ` (${outcome.summary.mergeMethod})` : ''}`
    : '';
  console.log(
    `GitHub ruleset parity ok — ${outcome.endpoint}: enforcement=active, rules=[${rulesList}], required_status_checks=[${checksList}]${mergeQueueStatus}.`,
  );
}
