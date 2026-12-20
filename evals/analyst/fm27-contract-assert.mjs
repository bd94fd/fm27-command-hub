/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Promptfoo JavaScript contract assertion enforcing canonical
 * `metadata.sourceCitations` (against `ANALYST_CITATION_SECTIONS`) and
 * structured response field shapes across tactical-chat, match-debrief,
 * and journey-report Analyst endpoints.
 */

import { ANALYST_CITATION_SECTIONS } from '../../src/utils/analystCitations.ts';

const CANONICAL_CITATION_SET = new Set(ANALYST_CITATION_SECTIONS);

function isNonEmptyStringArray(value) {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === 'string' && item.trim().length > 0)
  );
}

/**
 * Validates canonical sourceCitations and endpoint-specific structured fields
 * forwarded in `context.providerResponse.metadata`.
 */
export default function assertFm27AnalystContract(_output, context) {
  const metadata = context?.providerResponse?.metadata ?? {};
  const vars = context?.vars ?? {};
  const endpoint = typeof vars.endpoint === 'string' ? vars.endpoint : 'tactical-chat';
  const violations = [];

  const citations = metadata.sourceCitations;
  if (!Array.isArray(citations) || citations.length === 0) {
    violations.push('metadata.sourceCitations must be a non-empty array of canonical labels.');
  } else {
    const invalidCitations = citations.filter(
      (label) => typeof label !== 'string' || !CANONICAL_CITATION_SET.has(label),
    );
    if (invalidCitations.length > 0) {
      violations.push(
        `Non-canonical sourceCitations detected: ${invalidCitations.map((item) => JSON.stringify(item)).join(', ')}.`,
      );
    }
  }

  if (endpoint === 'tactical-chat') {
    if (!isNonEmptyStringArray(metadata.immediateClicks)) {
      violations.push('metadata.immediateClicks must be a non-empty array of strings.');
    }
    if (!isNonEmptyStringArray(metadata.followUpQuestions)) {
      violations.push('metadata.followUpQuestions must be a non-empty array of strings.');
    }
    if (metadata.isMatchResult !== undefined && typeof metadata.isMatchResult !== 'boolean') {
      violations.push('metadata.isMatchResult must be a boolean when provided.');
    }
    if (metadata.playerUpdates !== undefined) {
      if (!Array.isArray(metadata.playerUpdates)) {
        violations.push('metadata.playerUpdates must be an array when provided.');
      } else if (vars.allowPlayerUpdates !== true && metadata.playerUpdates.length > 0) {
        violations.push(
          `Pure Q&A turn emitted unexpected playerUpdates (${metadata.playerUpdates.length} item(s)).`,
        );
      }
    }
  } else if (endpoint === 'match-debrief') {
    if (!isNonEmptyStringArray(metadata.primaryTacticalFlaws)) {
      violations.push('metadata.primaryTacticalFlaws must be a non-empty array of strings.');
    }
    if (!isNonEmptyStringArray(metadata.subOptimalRoleCombinations)) {
      violations.push('metadata.subOptimalRoleCombinations must be a non-empty array of strings.');
    }
    if (!isNonEmptyStringArray(metadata.inGameAdjustmentRecommendations)) {
      violations.push(
        'metadata.inGameAdjustmentRecommendations must be a non-empty array of strings.',
      );
    }
  } else if (endpoint === 'journey-report') {
    if (!isNonEmptyStringArray(metadata.whatImproved)) {
      violations.push('metadata.whatImproved must be a non-empty array of strings.');
    }
    if (!isNonEmptyStringArray(metadata.priorityNextActions)) {
      violations.push('metadata.priorityNextActions must be a non-empty array of strings.');
    }
  }

  if (violations.length === 0) {
    return {
      pass: true,
      score: 1,
      reason: `Passed canonical sourceCitations and structured contract checks for ${endpoint}.`,
    };
  }

  return {
    pass: false,
    score: 0,
    reason: `FM27 Analyst contract violations (${endpoint}): ${violations.join(' | ')}`,
  };
}
