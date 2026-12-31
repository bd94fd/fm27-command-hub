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
const VALID_MATCH_VENUES = new Set(['H', 'A']);
const VALID_MATCH_RESULTS = new Set(['W', 'D', 'L']);
const VALID_PLAYER_STATUSES = new Set(['Starter', 'Rotation', 'Youth', 'Surplus', 'Injured']);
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

function validateMatchMetricFields(record, prefix, violations) {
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
  if (
    record.formation !== undefined &&
    record.formation !== null &&
    !isNonEmptyString(record.formation)
  ) {
    violations.push(`${prefix}.formation must be a non-empty string when provided.`);
  }

  validateNumericBound(record.xGFor, `${prefix}.xGFor`, 0, undefined, violations);
  validateNumericBound(record.xGAgainst, `${prefix}.xGAgainst`, 0, undefined, violations);
  validateNumericBound(record.cccFor, `${prefix}.cccFor`, 0, undefined, violations);
  validateNumericBound(record.cccAgainst, `${prefix}.cccAgainst`, 0, undefined, violations);
  validateNumericBound(record.possession, `${prefix}.possession`, 0, 100, violations);
  validateNumericBound(record.passCompletion, `${prefix}.passCompletion`, 0, 100, violations);
}

function validatePlayerNumericBound(value, fieldPath, min, max, violations) {
  if (value === undefined) return;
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

function validatePlayerUpdates(playerUpdates, violations) {
  for (let i = 0; i < playerUpdates.length; i += 1) {
    const item = playerUpdates[i];
    const itemPath = `metadata.playerUpdates[${i}]`;
    if (!isPlainObject(item)) {
      violations.push(`${itemPath} must be a plain object.`);
      continue;
    }
    if (!isNonEmptyString(item.name)) {
      violations.push(`${itemPath}.name must be a non-empty string.`);
    }
    if (!isNonEmptyString(item.notes)) {
      violations.push(`${itemPath}.notes must be a non-empty string.`);
    }
    if (item.ipRole !== undefined && !isNonEmptyString(item.ipRole)) {
      violations.push(`${itemPath}.ipRole must be a non-empty string when provided.`);
    }
    if (item.oopRole !== undefined && !isNonEmptyString(item.oopRole)) {
      violations.push(`${itemPath}.oopRole must be a non-empty string when provided.`);
    }
    if (
      item.status !== undefined &&
      (typeof item.status !== 'string' || !VALID_PLAYER_STATUSES.has(item.status))
    ) {
      violations.push(
        `${itemPath}.status must be one of ${Array.from(VALID_PLAYER_STATUSES).join(', ')} when provided.`,
      );
    }
    validatePlayerNumericBound(item.condition, `${itemPath}.condition`, 1, 100, violations);
    validatePlayerNumericBound(item.rating, `${itemPath}.rating`, 0, 10, violations);
    validatePlayerNumericBound(item.goalsAdded, `${itemPath}.goalsAdded`, 0, undefined, violations);
    validatePlayerNumericBound(
      item.assistsAdded,
      `${itemPath}.assistsAdded`,
      0,
      undefined,
      violations,
    );
    validatePlayerNumericBound(
      item.minutesAdded,
      `${itemPath}.minutesAdded`,
      0,
      undefined,
      violations,
    );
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
 * Validates canonical sourceCitations and endpoint-specific structured fields
 * forwarded in `context.providerResponse.metadata`.
 */
export default function assertFm27AnalystContract(_output, context) {
  const metadata = context?.providerResponse?.metadata ?? {};
  const vars = context?.vars ?? {};
  const endpoint = resolveEndpoint(context);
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
    if (!isNonEmptyString(metadata.screenDetected)) {
      violations.push('metadata.screenDetected must be a non-empty string.');
    }
    if (!isNonEmptyString(metadata.inGameDate)) {
      violations.push('metadata.inGameDate must be a non-empty string.');
    }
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
    if (typeof metadata.isMatchResult !== 'boolean') {
      violations.push('metadata.isMatchResult must be a boolean.');
    }
    if (metadata.isMatchResult === true) {
      if (vars.allowMatchResult !== true) {
        violations.push(
          'Pure Q&A turn emitted unexpected isMatchResult: true (set vars.allowMatchResult: true for match-result submissions).',
        );
      }
      if (!isPlainObject(metadata.matchFields)) {
        violations.push(
          'metadata.matchFields must be a valid object when metadata.isMatchResult is true.',
        );
      } else {
        validateMatchMetricFields(metadata.matchFields, 'metadata.matchFields', violations);
      }
    } else if (metadata.matchFields !== undefined && metadata.matchFields !== null) {
      violations.push(
        'Unexpected metadata.matchFields emitted when metadata.isMatchResult is false.',
      );
      if (!isPlainObject(metadata.matchFields)) {
        violations.push('metadata.matchFields must be a valid object when provided.');
      } else {
        validateMatchMetricFields(metadata.matchFields, 'metadata.matchFields', violations);
      }
    }
    if (vars.allowPlayerUpdates === true) {
      if (!Array.isArray(metadata.playerUpdates) || metadata.playerUpdates.length === 0) {
        violations.push(
          'metadata.playerUpdates must be a non-empty array when vars.allowPlayerUpdates is true.',
        );
      } else {
        validatePlayerUpdates(metadata.playerUpdates, violations);
      }
    } else if (metadata.playerUpdates !== undefined) {
      if (!Array.isArray(metadata.playerUpdates)) {
        violations.push('metadata.playerUpdates must be an array when provided.');
      } else if (metadata.playerUpdates.length > 0) {
        violations.push(
          `Pure Q&A turn emitted unexpected playerUpdates (${metadata.playerUpdates.length} item(s)).`,
        );
      }
    }
  } else if (endpoint === 'match-debrief') {
    if (!isNonEmptyString(metadata.headlineVerdict)) {
      violations.push('metadata.headlineVerdict must be a non-empty string.');
    }
    if (!isNonEmptyString(metadata.xgAndExecutionAudit)) {
      violations.push('metadata.xgAndExecutionAudit must be a non-empty string.');
    }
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
    if (!isNonEmptyString(metadata.headline)) {
      violations.push('metadata.headline must be a non-empty string.');
    }
    if (!isNonEmptyString(metadata.journeyArc)) {
      violations.push('metadata.journeyArc must be a non-empty string.');
    }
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
