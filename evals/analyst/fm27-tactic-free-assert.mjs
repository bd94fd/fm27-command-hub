/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Promptfoo JavaScript assertion for tactic-free match debrief evaluations.
 * Reads `src/data/fm27Roles.json` strictly read-only to cover every canonical
 * FM27 role name (sorted longest-first) plus formation patterns and (IP)/(OOP)
 * tags across prose and debrief metadata arrays.
 */

import { readFileSync } from 'node:fs';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RAW_FM27_ROLES = JSON.parse(
  readFileSync(new URL('../../src/data/fm27Roles.json', import.meta.url), 'utf8'),
);

export const FM27_CANONICAL_ROLE_NAMES = Object.freeze(
  Array.from(
    new Set(
      (Array.isArray(RAW_FM27_ROLES) ? RAW_FM27_ROLES : [])
        .map((entry) => (typeof entry?.name === 'string' ? entry.name.trim() : ''))
        .filter((name) => name.length > 0),
    ),
  ).sort((a, b) => b.length - a.length || a.localeCompare(b)),
);

function buildRolePatternSource(name) {
  return `${escapeRegExp(name).replace(/-/g, '[- ]')}s?`;
}

const GENERIC_POSITION_ALLOWLIST = new Set([
  'Goalkeeper',
  'Centre-Back',
  'Full-Back',
  'Wing-Back',
  'Winger',
]);

export const FM27_MULTI_WORD_ROLE_NAMES = Object.freeze(
  FM27_CANONICAL_ROLE_NAMES.filter((name) => !GENERIC_POSITION_ALLOWLIST.has(name)),
);

export const FM27_GENERIC_POSITION_ROLE_NAMES = Object.freeze(
  FM27_CANONICAL_ROLE_NAMES.filter((name) => GENERIC_POSITION_ALLOWLIST.has(name)),
);

export const FORMATION_PATTERN = /\b[345]-\d(?:-\d){1,2}\b/;

export const MULTI_WORD_ROLE_PATTERN = new RegExp(
  `\\b(?:${FM27_MULTI_WORD_ROLE_NAMES.map(buildRolePatternSource).join('|')})\\b`,
  'i',
);

export const GENERIC_POSITION_TITLE_CASE_PATTERN = new RegExp(
  `\\b(?:${FM27_GENERIC_POSITION_ROLE_NAMES.map(buildRolePatternSource).join('|')})\\b`,
);

export const PARENTHESIZED_PHASE_TAG_PATTERN = /\((?:IP|OOP)\)/i;
export const STANDALONE_PHASE_TAG_PATTERN = /\b(?:IP|OOP)\b/;

export default function assertFm27TacticFreeDebrief(output, context) {
  const meta = context?.providerResponse?.metadata ?? {};
  const chunks = [
    typeof output === 'string' ? output : String(output ?? ''),
    ...(Array.isArray(meta.primaryTacticalFlaws) ? meta.primaryTacticalFlaws : []),
    ...(Array.isArray(meta.subOptimalRoleCombinations) ? meta.subOptimalRoleCombinations : []),
    ...(Array.isArray(meta.inGameAdjustmentRecommendations)
      ? meta.inGameAdjustmentRecommendations
      : []),
  ].join('\n');

  const formationMatch = chunks.match(FORMATION_PATTERN);
  const roleMatch =
    chunks.match(MULTI_WORD_ROLE_PATTERN) ?? chunks.match(GENERIC_POSITION_TITLE_CASE_PATTERN);
  const phaseMatch =
    chunks.match(PARENTHESIZED_PHASE_TAG_PATTERN) ?? chunks.match(STANDALONE_PHASE_TAG_PATTERN);
  const violations = [];
  if (formationMatch) {
    violations.push(`Invented formation "${formationMatch[0]}" in tactic-free debrief.`);
  }
  if (roleMatch) {
    violations.push(`Invented FM27 IP/OOP role "${roleMatch[0]}" in tactic-free debrief.`);
  }
  if (phaseMatch) {
    violations.push(`Invented FM27 phase marker "${phaseMatch[0]}" in tactic-free debrief.`);
  }
  if (violations.length > 0) {
    return {
      pass: false,
      score: 0,
      reason: `Tactic-free anti-fabrication failure: ${violations.join(' | ')}`,
    };
  }
  return {
    pass: true,
    score: 1,
    reason: 'No invented formation or IP/OOP role names in tactic-free debrief.',
  };
}
