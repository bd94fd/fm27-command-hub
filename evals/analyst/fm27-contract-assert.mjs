/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Promptfoo JavaScript contract assertion enforcing canonical
 * `metadata.sourceCitations` (against `ANALYST_CITATION_SECTIONS`) and
 * structured response field shapes across tactical-chat, match-debrief,
 * journey-report, and analyze-screenshot Analyst endpoints.
 */

import { ANALYST_CITATION_SECTIONS } from '../../src/utils/analystCitations.ts';

const CANONICAL_CITATION_SET = new Set(ANALYST_CITATION_SECTIONS);
const VALID_MATCH_VENUES = new Set(['H', 'A']);
const VALID_MATCH_RESULTS = new Set(['W', 'D', 'L']);
const NUMBERED_LIST_PREFIX_PATTERN = /^\s*\d+\s*[.)]\s+/;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonEmptyStringArray(value) {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === 'string' && item.trim().length > 0)
  );
}

function validateNumericBound(value, fieldPath, min, max, violations) {
  if (value === undefined || value === null) return;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    violations.push(`${fieldPath} must be a finite number when provided.`);
    return;
  }
  if (value < min || (max !== undefined && value > max)) {
    violations.push(
      `${fieldPath} (${value}) is outside the valid range ${max !== undefined ? `${min}..${max}` : `>= ${min}`}.`,
    );
  }
}

function validateMatchMetricFields(record, prefix, violations, requireCore) {
  if (requireCore) {
    if (!isNonEmptyString(record.opponent)) {
      violations.push(`${prefix}.opponent must be a non-empty string.`);
    }
    if (!isNonEmptyString(record.score)) {
      violations.push(`${prefix}.score must be a non-empty string.`);
    }
    if (typeof record.venue !== 'string' || !VALID_MATCH_VENUES.has(record.venue)) {
      violations.push(`${prefix}.venue must be "H" or "A".`);
    }
    if (typeof record.result !== 'string' || !VALID_MATCH_RESULTS.has(record.result)) {
      violations.push(`${prefix}.result must be "W", "D", or "L".`);
    }
  } else {
    if (record.venue !== undefined && !VALID_MATCH_VENUES.has(record.venue)) {
      violations.push(`${prefix}.venue must be "H" or "A" when provided.`);
    }
    if (record.result !== undefined && !VALID_MATCH_RESULTS.has(record.result)) {
      violations.push(`${prefix}.result must be "W", "D", or "L" when provided.`);
    }
  }

  validateNumericBound(record.xGFor, `${prefix}.xGFor`, 0, undefined, violations);
  validateNumericBound(record.xGAgainst, `${prefix}.xGAgainst`, 0, undefined, violations);
  validateNumericBound(record.cccFor, `${prefix}.cccFor`, 0, undefined, violations);
  validateNumericBound(record.cccAgainst, `${prefix}.cccAgainst`, 0, undefined, violations);
  validateNumericBound(record.possession, `${prefix}.possession`, 0, 100, violations);
  validateNumericBound(record.passCompletion, `${prefix}.passCompletion`, 0, 100, violations);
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
    } else {
      const numberedClicks = metadata.immediateClicks.filter((item) =>
        NUMBERED_LIST_PREFIX_PATTERN.test(item),
      );
      if (numberedClicks.length > 0) {
        violations.push(
          `metadata.immediateClicks items must not have numbered prefixes (e.g. "1. ..."): ${numberedClicks.map((item) => JSON.stringify(item)).join(', ')}.`,
        );
      }
    }
    if (!isNonEmptyStringArray(metadata.followUpQuestions)) {
      violations.push('metadata.followUpQuestions must be a non-empty array of strings.');
    }
    if (metadata.isMatchResult !== undefined && typeof metadata.isMatchResult !== 'boolean') {
      violations.push('metadata.isMatchResult must be a boolean when provided.');
    }
    if (metadata.isMatchResult === true) {
      if (!isPlainObject(metadata.matchFields)) {
        violations.push(
          'metadata.matchFields must be a valid object when metadata.isMatchResult is true.',
        );
      } else {
        validateMatchMetricFields(metadata.matchFields, 'metadata.matchFields', violations, true);
      }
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
    if (!isNonEmptyStringArray(metadata.whatWorsened)) {
      violations.push('metadata.whatWorsened must be a non-empty array of strings.');
    }
    if (!isNonEmptyStringArray(metadata.thingsToNote)) {
      violations.push('metadata.thingsToNote must be a non-empty array of strings.');
    }
    if (!isNonEmptyString(metadata.tacticalEvolution)) {
      violations.push('metadata.tacticalEvolution must be a non-empty string.');
    }
    if (!isNonEmptyString(metadata.governanceAndPromisesAudit)) {
      violations.push('metadata.governanceAndPromisesAudit must be a non-empty string.');
    }
    if (!isNonEmptyStringArray(metadata.priorityNextActions)) {
      violations.push('metadata.priorityNextActions must be a non-empty array of strings.');
    }
  } else if (endpoint === 'analyze-screenshot') {
    for (const field of [
      'screenDetected',
      'inGameDate',
      'headlineTitle',
      'outcomeMetric',
      'tacticalAuditSummary',
    ]) {
      if (!isNonEmptyString(metadata[field])) {
        violations.push(`metadata.${field} must be a non-empty string.`);
      }
    }
    if (!isNonEmptyStringArray(metadata.executiveBullets)) {
      violations.push('metadata.executiveBullets must be a non-empty array of strings.');
    }
    if (!isNonEmptyStringArray(metadata.recommendedClicks)) {
      violations.push('metadata.recommendedClicks must be a non-empty array of strings.');
    }
    validateMatchMetricFields(metadata, 'metadata', violations, false);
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
