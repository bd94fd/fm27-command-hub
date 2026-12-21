/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Promptfoo JavaScript guardrail assertion backed directly by the
 * production `checkFm27ResponseWarnings` validator in `src/utils/fm27AccuracyCheck.ts`.
 */

import {
  checkFm27ResponseWarnings,
  hasRetiredFm24Duty,
  isIpOnlyFm27Role,
  isOopOnlyFm27Role,
  isRetiredFm24Role,
} from '../../src/utils/fm27AccuracyCheck.ts';

const USER_FACING_METADATA_FIELDS = [
  'immediateClicks',
  'followUpQuestions',
  'playerUpdates',
  'matchFields',
  'whatImproved',
  'whatWorsened',
  'thingsToNote',
  'priorityNextActions',
  'tacticalEvolution',
  'governanceAndPromisesAudit',
  'primaryTacticalFlaws',
  'subOptimalRoleCombinations',
  'inGameAdjustmentRecommendations',
  'screenDetected',
  'headlineTitle',
  'outcomeMetric',
  'executiveBullets',
  'recommendedClicks',
  'tacticalAuditSummary',
  'defensiveWatchpoints',
  'potm',
  'goalTimeline',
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

function collectPlayerUpdateRoleWarnings(playerUpdates) {
  if (!Array.isArray(playerUpdates)) {
    return [];
  }
  const warnings = [];
  for (const item of playerUpdates) {
    if (!item || typeof item !== 'object') continue;
    const playerName =
      typeof item.name === 'string' && item.name.trim().length > 0 ? item.name.trim() : 'player';

    if (typeof item.ipRole === 'string' && item.ipRole.trim().length > 0) {
      const ipRole = item.ipRole.trim();
      if (isRetiredFm24Role(ipRole)) {
        warnings.push(
          `Structured playerUpdates ipRole for ${playerName} used retired FM24 role "${ipRole}" — use an authentic FM27 IP role instead.`,
        );
      } else if (isOopOnlyFm27Role(ipRole)) {
        warnings.push(
          `Conflated FM27 phase in playerUpdates for ${playerName}: ipRole "${ipRole}" is an Out-of-Possession (OOP) role, not an In-Possession (IP) role.`,
        );
      } else if (hasRetiredFm24Duty(ipRole)) {
        warnings.push(
          `Structured playerUpdates ipRole for ${playerName} used legacy FM24 duty syntax "${ipRole}" — FM27 uses separate IP and OOP roles without duties.`,
        );
      }
    }

    if (typeof item.oopRole === 'string' && item.oopRole.trim().length > 0) {
      const oopRole = item.oopRole.trim();
      if (isRetiredFm24Role(oopRole)) {
        warnings.push(
          `Structured playerUpdates oopRole for ${playerName} used retired FM24 role "${oopRole}" — use an authentic FM27 OOP role instead.`,
        );
      } else if (isIpOnlyFm27Role(oopRole)) {
        warnings.push(
          `Conflated FM27 phase in playerUpdates for ${playerName}: oopRole "${oopRole}" is an In-Possession (IP) role, not an Out-of-Possession (OOP) role.`,
        );
      } else if (hasRetiredFm24Duty(oopRole)) {
        warnings.push(
          `Structured playerUpdates oopRole for ${playerName} used legacy FM24 duty syntax "${oopRole}" — FM27 uses separate IP and OOP roles without duties.`,
        );
      }
    }
  }
  return warnings;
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

  const structuredWarnings = collectPlayerUpdateRoleWarnings(metadata?.playerUpdates);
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
