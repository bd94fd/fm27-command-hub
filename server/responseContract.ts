/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared server-side response contract validation for all three Gemini AI routes.
 * Rejects incomplete structured JSON payloads (missing/blank required text fields
 * or malformed string-array fields) so the route returns HTTP 502 and triggers
 * client retry/fallback recovery instead of committing empty UI turns.
 */

import { isCanonicalAnalystCitation } from '../src/utils/analystCitations.ts';

export type AiRouteContractKey = 'tactical-chat' | 'match-debrief' | 'journey-report';

interface AiRouteResponseContract {
  routeLabel: string;
  requiredNonEmptyStrings: readonly string[];
  requiredStringArrays: readonly string[];
  optionalStringArrays: readonly string[];
}

export const AI_ROUTE_RESPONSE_CONTRACTS: Record<AiRouteContractKey, AiRouteResponseContract> = {
  'tactical-chat': {
    routeLabel: 'Tactical Analyst',
    requiredNonEmptyStrings: ['analysisMarkdown'],
    requiredStringArrays: ['immediateClicks', 'followUpQuestions'],
    optionalStringArrays: [],
  },
  'match-debrief': {
    routeLabel: 'Match Debrief',
    requiredNonEmptyStrings: ['headlineVerdict', 'xgAndExecutionAudit'],
    requiredStringArrays: [
      'primaryTacticalFlaws',
      'subOptimalRoleCombinations',
      'inGameAdjustmentRecommendations',
    ],
    optionalStringArrays: [],
  },
  'journey-report': {
    routeLabel: 'Journey Briefing',
    requiredNonEmptyStrings: [
      'headline',
      'journeyArc',
      'tacticalEvolution',
      'governanceAndPromisesAudit',
    ],
    requiredStringArrays: ['whatImproved', 'whatWorsened', 'thingsToNote', 'priorityNextActions'],
    optionalStringArrays: [],
  },
};

export type AiResponseContractValidationResult =
  | { ok: true }
  | {
      ok: false;
      error: string;
      missingOrInvalidFields: string[];
    };

function isValidStringArray(value: unknown, allowEmpty: boolean): boolean {
  return (
    Array.isArray(value) &&
    (allowEmpty || value.length > 0) &&
    value.every((item) => typeof item === 'string' && item.trim().length > 0)
  );
}

export function validateAiRouteResponseContract(
  routeKey: AiRouteContractKey,
  payload: Record<string, unknown>,
): AiResponseContractValidationResult {
  const contract = AI_ROUTE_RESPONSE_CONTRACTS[routeKey];
  const missingOrInvalidFields: string[] = [];

  for (const field of contract.requiredNonEmptyStrings) {
    const value = payload[field];
    if (typeof value !== 'string' || value.trim().length === 0) {
      missingOrInvalidFields.push(field);
    }
  }

  for (const field of contract.requiredStringArrays) {
    if (!isValidStringArray(payload[field], false)) {
      missingOrInvalidFields.push(field);
    }
  }

  for (const field of contract.optionalStringArrays) {
    const value = payload[field];
    if (value !== undefined && !isValidStringArray(value, true)) {
      missingOrInvalidFields.push(field);
    }
  }

  const citations = payload.sourceCitations;
  if (
    !Array.isArray(citations) ||
    citations.length === 0 ||
    !citations.every((item) => isCanonicalAnalystCitation(item))
  ) {
    missingOrInvalidFields.push('sourceCitations');
  }

  if (missingOrInvalidFields.length > 0) {
    return {
      ok: false,
      error: `The ${contract.routeLabel} returned an incomplete response (${missingOrInvalidFields.join(', ')}). Please retry.`,
      missingOrInvalidFields,
    };
  }

  return { ok: true };
}
