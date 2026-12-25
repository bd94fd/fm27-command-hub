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

/**
 * Evaluates an Analyst response (rendered output + all user-facing metadata strings
 * and structured `playerUpdates` role assignments) against all production FM27 accuracy
 * rules (retired FM24 roles, legacy duties, IP/OOP phase conflation, raw CA/PA,
 * raw 1-20 hidden attributes, and optional active-save currency).
 */
export default function assertFm27AccuracyGuardrails(output, context) {
  const text = typeof output === 'string' ? output : String(output ?? '');
  const metadata = context?.providerResponse?.metadata;
  const rawCurrencySymbol =
    typeof context?.vars?.currencySymbol === 'string' ? context.vars.currencySymbol.trim() : '';
  const expectedCurrencySymbol = rawCurrencySymbol.length > 0 ? rawCurrencySymbol : undefined;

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
  const warnings = Array.from(new Set([...structuredWarnings, ...proseWarnings]));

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
