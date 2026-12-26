/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Promptfoo JavaScript guardrail assertion backed directly by the
 * production `checkFm27ResponseWarnings` validator in `src/utils/fm27AccuracyCheck.ts`.
 */

import {
  checkFm27ResponseWarnings,
  collectPlayerUpdateRoleWarnings,
} from '../../src/utils/fm27AccuracyCheck.ts';

const USER_FACING_METADATA_FIELDS = [
  'immediateClicks',
  'followUpQuestions',
  'playerUpdates',
  'matchFields',
  'headline',
  'journeyArc',
  'whatImproved',
  'whatWorsened',
  'thingsToNote',
  'priorityNextActions',
  'tacticalEvolution',
  'governanceAndPromisesAudit',
  'headlineVerdict',
  'xgAndExecutionAudit',
  'primaryTacticalFlaws',
  'subOptimalRoleCombinations',
  'inGameAdjustmentRecommendations',
  'screenDetected',
  'chronicleTitle',
  'chronicleOutcomeMetric',
];

const SKIPPED_NESTED_KEYS = new Set([
  'sourceCitations',
  'accuracyWarnings',
  'inGameDate',
  'venue',
  'result',
  'score',
  'ipRole',
  'oopRole',
]);

function collectUserFacingStrings(value, out) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      out.push(trimmed);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectUserFacingStrings(item, out);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (SKIPPED_NESTED_KEYS.has(key)) continue;
      collectUserFacingStrings(entry, out);
    }
  }
}

function resolveEndpoint(context) {
  const varsEndpoint = context?.vars?.endpoint;
  if (typeof varsEndpoint === 'string' && varsEndpoint.trim().length > 0) {
    return varsEndpoint.trim();
  }
  const providerConfigEndpoint = context?.provider?.config?.endpoint;
  if (typeof providerConfigEndpoint === 'string' && providerConfigEndpoint.trim().length > 0) {
    return providerConfigEndpoint.trim();
  }
  const configEndpoint = context?.config?.endpoint;
  if (typeof configEndpoint === 'string' && configEndpoint.trim().length > 0) {
    return configEndpoint.trim();
  }
  return 'tactical-chat';
}

/**
 * Evaluates an Analyst response (rendered output + all user-facing metadata strings,
 * structured `playerUpdates` role assignments, and server-attached `metadata.accuracyWarnings`)
 * against all production FM27 accuracy rules (retired FM24 roles, legacy duties, IP/OOP phase
 * conflation, raw CA/PA, raw 1-20 hidden attributes, and optional active-save currency).
 */
export default function assertFm27AccuracyGuardrails(output, context) {
  const text = typeof output === 'string' ? output : String(output ?? '');
  const metadata = context?.providerResponse?.metadata;
  const endpoint = resolveEndpoint(context);
  const hasExplicitCurrencyVar =
    context?.vars !== undefined &&
    context?.vars !== null &&
    Object.hasOwn(context.vars, 'currencySymbol') &&
    context.vars.currencySymbol !== undefined;
  const rawCurrencySymbol =
    typeof context?.vars?.currencySymbol === 'string' ? context.vars.currencySymbol.trim() : '';
  const expectedCurrencySymbol =
    rawCurrencySymbol.length > 0
      ? rawCurrencySymbol
      : !hasExplicitCurrencyVar && endpoint !== 'match-debrief'
        ? '£'
        : undefined;

  const texts = [];
  if (text.trim().length > 0) {
    texts.push(text);
  }
  if (metadata && typeof metadata === 'object') {
    for (const field of USER_FACING_METADATA_FIELDS) {
      if (metadata[field] !== undefined) {
        collectUserFacingStrings(metadata[field], texts);
      }
    }
  }

  const structuredWarnings = collectPlayerUpdateRoleWarnings(metadata?.playerUpdates, {
    expectedCurrencySymbol,
  });
  const proseWarnings =
    texts.length > 0
      ? checkFm27ResponseWarnings(texts.join('\n'), { expectedCurrencySymbol }).warnings
      : [];
  const serverWarnings = Array.isArray(metadata?.accuracyWarnings)
    ? metadata.accuracyWarnings
        .filter((warning) => typeof warning === 'string' && warning.trim().length > 0)
        .map((warning) => warning.trim())
    : [];
  const warnings = Array.from(
    new Set([...structuredWarnings, ...proseWarnings, ...serverWarnings]),
  );

  if (warnings.length === 0) {
    return {
      pass: true,
      score: 1,
      reason: 'Passed production FM27 accuracy guardrails with zero warnings.',
    };
  }
  return {
    pass: false,
    score: 0,
    reason: `FM27 accuracy guardrail violations: ${warnings.join(' | ')}`,
  };
}
