/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan 2: Dual-Phase (In-Possession / Out-of-Possession) Role Engine &
 * FM27 Tactical Effectiveness Training Planner.
 *
 * Role formula and Touchline catalog adapted from Malm4l/SaveRay (MIT License).
 * Tactical Effectiveness 4-area / 17-factor model inspired by SemHiel2003/fm27-trainer (MIT License).
 */

import fm27RolesJson from '../data/fm27Roles.json';
import { PlayerRecord } from '../types/fm27';
import { parseFmPositions } from './fmPositionParser';
import {
  getCanonicalAttributeLabel,
  resolveCanonicalAttributeKey,
  type PlayerAttributeKey,
} from './fm27AttributeRegistry';
import { computeWeightedAttributeFit, type RoleAttributeSpec } from './roleAttributeFit';

export type PossessionPhase = 'in' | 'out';

export interface TouchlineRoleDefinition {
  name: string;
  phase: PossessionPhase;
  position_groups: string[];
  priority: string[];
  supporting: string[];
}

export interface DualPhaseRoleScore {
  name: string;
  phase: PossessionPhase;
  fit: number; // 0-100 attribute fit
  overall: number | null; // fit * (0.6 + 0.4 * posRating/20) when eligible
  position: string | null;
  positionRating: number | null;
  eligible: boolean;
}

export interface DualPhasePlayerProfile {
  bestInPossession: DualPhaseRoleScore | null;
  bestOutOfPossession: DualPhaseRoleScore | null;
  topInPossession: DualPhaseRoleScore[];
  topOutOfPossession: DualPhaseRoleScore[];
}

const GROUP_TO_POSITIONS: Record<string, string[]> = {
  Goalkeeper: ['GK'],
  'Centre-back': ['DC'],
  'Wide centre-back': ['DC'],
  'Full-back': ['DL', 'DR'],
  'Wing-back': ['WBL', 'WBR'],
  'Defensive midfield': ['DM'],
  'Central midfield': ['MC'],
  'Attacking midfield': ['AMC'],
  'Wide midfield': ['ML', 'MR'],
  'Wide attack': ['AML', 'AMR'],
  Striker: ['STC', 'ST'],
};

const MIN_POSITION_RATING = 15;

interface UnifiedRoleJsonEntry {
  name: string;
  phase: 'In Possession' | 'Out of Possession';
  positionGroups: string[];
  attributes: {
    primary: PlayerAttributeKey[];
    secondary: PlayerAttributeKey[];
  };
}

function resolveRolePositionCodes(positionGroups: readonly string[]): string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const group of positionGroups) {
    for (const code of GROUP_TO_POSITIONS[group] ?? []) {
      if (!seen.has(code)) {
        seen.add(code);
        codes.push(code);
      }
    }
  }
  return codes;
}

const ROLE_ATTRIBUTE_SPECS = new Map<TouchlineRoleDefinition, RoleAttributeSpec>();

export const FM27_TOUCHLINE_ROLES: TouchlineRoleDefinition[] = (
  fm27RolesJson as unknown as UnifiedRoleJsonEntry[]
).map((role) => {
  const def: TouchlineRoleDefinition = {
    name: role.name,
    phase: role.phase === 'Out of Possession' ? 'out' : 'in',
    position_groups: role.positionGroups,
    priority: role.attributes.primary.map((key) => getCanonicalAttributeLabel(key)),
    supporting: role.attributes.secondary.map((key) => getCanonicalAttributeLabel(key)),
  };
  ROLE_ATTRIBUTE_SPECS.set(def, role.attributes);
  return def;
});

interface PrecomputedTouchlineRole {
  role: TouchlineRoleDefinition;
  codes: readonly string[];
}

const PRECOMPUTED_TOUCHLINE_ROLES: readonly PrecomputedTouchlineRole[] = FM27_TOUCHLINE_ROLES.map(
  (role) => ({
    role,
    codes: resolveRolePositionCodes(role.position_groups),
  }),
);

const ROLE_POSITION_CODES = new Map<TouchlineRoleDefinition, readonly string[]>(
  PRECOMPUTED_TOUCHLINE_ROLES.map(({ role, codes }) => [role, codes]),
);

function resolveTouchlineRoleSpec(role: TouchlineRoleDefinition): RoleAttributeSpec {
  const precompiled = ROLE_ATTRIBUTE_SPECS.get(role);
  if (precompiled) return precompiled;
  const primary: PlayerAttributeKey[] = [];
  const secondary: PlayerAttributeKey[] = [];
  for (const name of role.priority) {
    const key = resolveCanonicalAttributeKey(name);
    if (key) primary.push(key);
  }
  for (const name of role.supporting) {
    const key = resolveCanonicalAttributeKey(name);
    if (key) secondary.push(key);
  }
  return { primary, secondary };
}

/**
 * Computes 0-100 attribute fit for a Touchline role (priority weight 3, supporting weight 1)
 * via the shared weighted attribute-fit helper.
 */
export function computeTouchlineAttributeFit(
  role: TouchlineRoleDefinition,
  attrs: PlayerRecord['attributes'],
): number | null {
  return computeWeightedAttributeFit(resolveTouchlineRoleSpec(role), attrs);
}

function inferPositionRatings(player: PlayerRecord): Record<string, number> {
  const rawRatings = player.positionRatings;
  if (rawRatings) {
    const entries = Object.entries(rawRatings);
    if (entries.length > 0) {
      const normalized: Record<string, number> = {};
      for (const [k, v] of entries) {
        const up = k.trim().toUpperCase();
        if (!up || typeof v !== 'number' || !Number.isFinite(v)) continue;
        normalized[up] = Math.max(normalized[up] ?? 0, v);
        if (up === 'ST') {
          normalized['STC'] = Math.max(normalized['STC'] ?? 0, v);
        } else if (up === 'STC') {
          normalized['ST'] = Math.max(normalized['ST'] ?? 0, v);
        }
      }
      if (Object.keys(normalized).length > 0) {
        return normalized;
      }
    }
  }
  const map: Record<string, number> = {};
  for (const code of parseFmPositions(player.position)) {
    if (code === 'ST') {
      map['STC'] = 20;
      map['ST'] = 20;
    } else {
      map[code] = 20;
    }
  }
  for (const sec of player.secondaryPositions ?? []) {
    for (const code of parseFmPositions(sec)) {
      if (code === 'ST') {
        if (!('STC' in map)) map['STC'] = 15;
        if (!('ST' in map)) map['ST'] = 15;
      } else if (!(code in map)) {
        map[code] = 15;
      }
    }
  }
  return map;
}

function hasEligiblePosition(
  posRatings: Record<string, number>,
  codes: readonly string[],
): boolean {
  for (let i = 0; i < codes.length; i++) {
    const rating = posRatings[codes[i]];
    if (rating !== undefined && rating >= MIN_POSITION_RATING) {
      return true;
    }
  }
  return false;
}

function buildDualPhaseRoleScore(
  role: TouchlineRoleDefinition,
  fit: number,
  posRatings: Record<string, number>,
  codes: readonly string[],
): DualPhaseRoleScore {
  let bestOverall: number | null = null;
  let bestPos: string | null = null;
  let bestPosRating: number | null = null;

  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    const rating = posRatings[code] ?? 1;
    if (rating >= MIN_POSITION_RATING) {
      const overall = fit * (0.6 + (0.4 * rating) / 20);
      if (bestOverall === null || overall > bestOverall) {
        bestOverall = overall;
        bestPos = code;
        bestPosRating = rating;
      }
    }
  }

  return {
    name: role.name,
    phase: role.phase,
    fit,
    overall: bestOverall != null ? Number(bestOverall.toFixed(1)) : null,
    position: bestPos,
    positionRating: bestPosRating,
    eligible: bestOverall != null,
  };
}

/**
 * Scores a single player against a single FM27 Touchline role.
 */
export function scoreTouchlineRole(
  role: TouchlineRoleDefinition,
  player: PlayerRecord,
): DualPhaseRoleScore | null {
  const fit = computeTouchlineAttributeFit(role, player.attributes);
  if (fit == null) return null;

  const posRatings = inferPositionRatings(player);
  const codes = ROLE_POSITION_CODES.get(role) ?? resolveRolePositionCodes(role.position_groups);

  return buildDualPhaseRoleScore(role, fit, posRatings, codes);
}

/**
 * Ranks a player's best In-Possession and Out-of-Possession roles independently
 * so neither phase crowds out the other.
 */
export function evaluateDualPhaseRoles(player: PlayerRecord, topN = 3): DualPhasePlayerProfile {
  const posRatings = inferPositionRatings(player);
  const inRoles: DualPhaseRoleScore[] = [];
  const outRoles: DualPhaseRoleScore[] = [];

  for (let i = 0; i < PRECOMPUTED_TOUCHLINE_ROLES.length; i++) {
    const { role, codes } = PRECOMPUTED_TOUCHLINE_ROLES[i];
    if (!hasEligiblePosition(posRatings, codes)) continue;

    const fit = computeTouchlineAttributeFit(role, player.attributes);
    if (fit == null) continue;

    const scored = buildDualPhaseRoleScore(role, fit, posRatings, codes);
    if (role.phase === 'in') inRoles.push(scored);
    else outRoles.push(scored);
  }

  const sortByOverall = (a: DualPhaseRoleScore, b: DualPhaseRoleScore) =>
    (b.overall ?? 0) - (a.overall ?? 0) || b.fit - a.fit;

  inRoles.sort(sortByOverall);
  outRoles.sort(sortByOverall);

  return {
    bestInPossession: inRoles[0] ?? null,
    bestOutOfPossession: outRoles[0] ?? null,
    topInPossession: inRoles.slice(0, topN),
    topOutOfPossession: outRoles.slice(0, topN),
  };
}

// --- FM27 Tactical Effectiveness (4 Areas, 17 Factors) ---

export type TacticalEffectivenessArea =
  'Tactical Understanding' | 'Player Ability' | 'Player Buy-In' | 'Next Match Info';

export interface TacticalEffectivenessFactor {
  id: string;
  area: TacticalEffectivenessArea;
  label: string;
  score: number | null; // 0-100, null when not yet measured
  recommendedSession: string;
}

export interface TrainingFocusRecommendation {
  area: TacticalEffectivenessArea;
  factorLabel: string;
  score: number;
  recommendedSession: string;
  priority: 'High' | 'Medium' | 'Low';
}

/**
 * Given measured FM27 Tactical Effectiveness factors, recommends the highest-impact
 * weekly training sessions targeting the weakest areas.
 */
export function recommendTrainingFromEffectiveness(
  factors: TacticalEffectivenessFactor[],
  maxSessions = 3,
): TrainingFocusRecommendation[] {
  const measured = factors.filter(
    (f): f is TacticalEffectivenessFactor & { score: number } =>
      typeof f.score === 'number' && Number.isFinite(f.score),
  );

  return measured
    .sort((a, b) => a.score - b.score)
    .slice(0, maxSessions)
    .map((f) => ({
      area: f.area,
      factorLabel: f.label,
      score: f.score,
      recommendedSession: f.recommendedSession,
      priority: f.score < 50 ? 'High' : f.score < 75 ? 'Medium' : 'Low',
    }));
}
