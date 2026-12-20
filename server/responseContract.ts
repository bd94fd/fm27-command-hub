/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared server-side response contract validation for all four Gemini AI routes.
 * Rejects incomplete structured JSON payloads (missing/blank required text fields
 * or malformed string-array fields) so the route returns HTTP 502 and triggers
 * client retry/fallback recovery instead of committing empty UI turns.
 */

export type AiRouteContractKey =
  'tactical-chat' | 'analyze-screenshot' | 'match-debrief' | 'journey-report';

interface AiRouteResponseContract {
  routeLabel: string;
  requiredNonEmptyStrings: readonly string[];
  optionalStringArrays: readonly string[];
}

const AI_ROUTE_RESPONSE_CONTRACTS: Record<AiRouteContractKey, AiRouteResponseContract> = {
  'tactical-chat': {
    routeLabel: 'Tactical Analyst',
    requiredNonEmptyStrings: ['analysisMarkdown'],
    optionalStringArrays: ['immediateClicks'],
  },
  'analyze-screenshot': {
    routeLabel: 'Tactical Analyst',
    requiredNonEmptyStrings: ['tacticalAuditSummary', 'headlineTitle'],
    optionalStringArrays: ['executiveBullets', 'recommendedClicks'],
  },
  'match-debrief': {
    routeLabel: 'Match Debrief',
    requiredNonEmptyStrings: ['headlineVerdict', 'xgAndExecutionAudit'],
    optionalStringArrays: ['primaryTacticalFlaws', 'inGameAdjustmentRecommendations'],
  },
  'journey-report': {
    routeLabel: 'Journey Briefing',
    requiredNonEmptyStrings: ['headline', 'journeyArc'],
    optionalStringArrays: ['whatImproved', 'priorityNextActions'],
  },
};

export type AiResponseContractValidationResult =
  | { ok: true }
  | {
      ok: false;
      error: string;
      missingOrInvalidFields: string[];
    };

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

  for (const field of contract.optionalStringArrays) {
    const value = payload[field];
    if (value !== undefined) {
      if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
        missingOrInvalidFields.push(field);
      }
    }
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
