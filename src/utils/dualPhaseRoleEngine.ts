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
import {
  getCanonicalAttributeLabel,
  resolveCanonicalAttributeKey,
  type PlayerAttributeKey,
} from './fm27AttributeRegistry';
import {
  computeWeightedAttributeFit,
  resolveRoleWeightOverride,
  roundToOneDecimal,
  type RoleAttributeSpec,
  type RoleWeightOverridesMap,
} from './roleAttributeFit';
import { resolveRolePositionCodes } from './fm27RoleMatcher';
import {
  hasPopulatedPositionRatings,
  normalizePlayerPositionStringKey,
  resolveLegacyStrikerFallbackRating,
  resolvePlayerPositionRatingsReadonly,
} from './tacticalPositionParity';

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
  spec: RoleAttributeSpec;
}

const PRECOMPUTED_TOUCHLINE_ROLES: readonly PrecomputedTouchlineRole[] = FM27_TOUCHLINE_ROLES.map(
  (role) => ({
    role,
    codes: resolveRolePositionCodes(role.position_groups),
    spec: ROLE_ATTRIBUTE_SPECS.get(role)!,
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
  customRoleWeights?: RoleWeightOverridesMap | null,
): number | null {
  const customWeights = resolveRoleWeightOverride(customRoleWeights, role.phase, role.name);
  return computeWeightedAttributeFit(
    resolveTouchlineRoleSpec(role),
    attrs,
    customWeights ? { customWeights } : undefined,
  );
}

interface EligibleTouchlineRole {
  readonly role: TouchlineRoleDefinition;
  readonly spec: RoleAttributeSpec;
  readonly firstPos: string;
  readonly firstPosRating: number;
  readonly bestPos: string;
  readonly bestPosRating: number;
}

const MAX_ELIGIBLE_ROLES_CACHE_SIZE = 512;
const ELIGIBLE_ROLES_BY_POS_KEY_CACHE = new Map<string, readonly EligibleTouchlineRole[]>();
const ELIGIBLE_ROLES_BY_SIG_CACHE = new Map<string, readonly EligibleTouchlineRole[]>();

function setBoundedEligibleRolesCache(
  cache: Map<string, readonly EligibleTouchlineRole[]>,
  key: string,
  value: readonly EligibleTouchlineRole[],
): readonly EligibleTouchlineRole[] {
  if (cache.size >= MAX_ELIGIBLE_ROLES_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
  return value;
}

function buildPositionRatingsEligibilitySignature(
  posRatings: Readonly<Record<string, number>>,
): string {
  const entries: string[] = [];
  for (const code in posRatings) {
    if (!Object.hasOwn(posRatings, code)) continue;
    const rating = posRatings[code];
    if (rating >= MIN_POSITION_RATING) {
      entries.push(`${code}:${rating}`);
    }
  }
  if (entries.length === 0) return '';
  if (entries.length > 1) entries.sort();
  return entries.join(';');
}

function computeEligibleTouchlineRoles(
  posRatings: Readonly<Record<string, number>>,
): readonly EligibleTouchlineRole[] {
  const eligible: EligibleTouchlineRole[] = [];
  for (let i = 0; i < PRECOMPUTED_TOUCHLINE_ROLES.length; i++) {
    const { role, codes, spec } = PRECOMPUTED_TOUCHLINE_ROLES[i];
    let firstPos: string | null = null;
    let firstPosRating = 0;
    let bestPos: string | null = null;
    let bestPosRating = 0;
    for (let j = 0; j < codes.length; j++) {
      const code = codes[j];
      const rating = posRatings[code];
      if (rating !== undefined && rating >= MIN_POSITION_RATING) {
        if (firstPos === null) {
          firstPos = code;
          firstPosRating = rating;
        }
        if (rating > bestPosRating) {
          bestPosRating = rating;
          bestPos = code;
        }
      }
    }
    if (bestPos !== null && firstPos !== null) {
      eligible.push({
        role,
        spec,
        firstPos,
        firstPosRating,
        bestPos,
        bestPosRating,
      });
    }
  }
  return Object.freeze(eligible);
}

function hasPopulatedPositionRatingsMap(posRatings: ReadonlyMap<string, number>): boolean {
  for (const rating of posRatings.values()) {
    if (typeof rating === 'number' && Number.isFinite(rating) && rating > 1) {
      return true;
    }
  }
  return false;
}

function buildPositionRatingsMapEligibilitySignature(
  posRatings: ReadonlyMap<string, number>,
  strikerFallback: 0 | 15 | 20,
): string {
  const entries: string[] = [];
  for (const [code, rating] of posRatings) {
    if (rating >= MIN_POSITION_RATING) {
      entries.push(`${code}:${rating}`);
    }
  }
  if (strikerFallback >= MIN_POSITION_RATING) {
    entries.push(`ST:${strikerFallback}`, `STC:${strikerFallback}`);
  }
  if (entries.length === 0) return '';
  if (entries.length > 1) entries.sort();
  return entries.join(';');
}

function computeEligibleTouchlineRolesFromMap(
  posRatings: ReadonlyMap<string, number>,
  strikerFallback: 0 | 15 | 20,
): readonly EligibleTouchlineRole[] {
  const eligible: EligibleTouchlineRole[] = [];
  for (let i = 0; i < PRECOMPUTED_TOUCHLINE_ROLES.length; i++) {
    const { role, codes, spec } = PRECOMPUTED_TOUCHLINE_ROLES[i];
    let firstPos: string | null = null;
    let firstPosRating = 0;
    let bestPos: string | null = null;
    let bestPosRating = 0;
    for (let j = 0; j < codes.length; j++) {
      const code = codes[j];
      const rating =
        strikerFallback > 0 && (code === 'ST' || code === 'STC')
          ? strikerFallback
          : posRatings.get(code);
      if (rating !== undefined && rating >= MIN_POSITION_RATING) {
        if (firstPos === null) {
          firstPos = code;
          firstPosRating = rating;
        }
        if (rating > bestPosRating) {
          bestPosRating = rating;
          bestPos = code;
        }
      }
    }
    if (bestPos !== null && firstPos !== null) {
      eligible.push({
        role,
        spec,
        firstPos,
        firstPosRating,
        bestPos,
        bestPosRating,
      });
    }
  }
  return Object.freeze(eligible);
}

function resolveEligibleTouchlineRoles(
  player: PlayerRecord,
  precomputedNormalizedRatings?: ReadonlyMap<string, number> | null,
): readonly EligibleTouchlineRole[] {
  if (precomputedNormalizedRatings) {
    if (!hasPopulatedPositionRatingsMap(precomputedNormalizedRatings)) {
      const posKey = normalizePlayerPositionStringKey(player.position, player.secondaryPositions);
      const cached = ELIGIBLE_ROLES_BY_POS_KEY_CACHE.get(posKey);
      if (cached) return cached;
      const posRatings = resolvePlayerPositionRatingsReadonly(player, null);
      return setBoundedEligibleRolesCache(
        ELIGIBLE_ROLES_BY_POS_KEY_CACHE,
        posKey,
        computeEligibleTouchlineRoles(posRatings),
      );
    }

    const strikerFallback: 0 | 15 | 20 =
      !precomputedNormalizedRatings.has('ST') && !precomputedNormalizedRatings.has('STC')
        ? resolveLegacyStrikerFallbackRating(player.position, player.secondaryPositions)
        : 0;
    const sig = buildPositionRatingsMapEligibilitySignature(
      precomputedNormalizedRatings,
      strikerFallback,
    );
    const cached = ELIGIBLE_ROLES_BY_SIG_CACHE.get(sig);
    if (cached) return cached;
    return setBoundedEligibleRolesCache(
      ELIGIBLE_ROLES_BY_SIG_CACHE,
      sig,
      computeEligibleTouchlineRolesFromMap(precomputedNormalizedRatings, strikerFallback),
    );
  }

  const positionRatings = player.positionRatings;
  if (!hasPopulatedPositionRatings(positionRatings)) {
    const posKey = normalizePlayerPositionStringKey(player.position, player.secondaryPositions);
    const cached = ELIGIBLE_ROLES_BY_POS_KEY_CACHE.get(posKey);
    if (cached) return cached;
    const posRatings = resolvePlayerPositionRatingsReadonly(player, positionRatings ?? null);
    return setBoundedEligibleRolesCache(
      ELIGIBLE_ROLES_BY_POS_KEY_CACHE,
      posKey,
      computeEligibleTouchlineRoles(posRatings),
    );
  }

  const posRatings = resolvePlayerPositionRatingsReadonly(player, positionRatings);
  const sig = buildPositionRatingsEligibilitySignature(posRatings);
  const cached = ELIGIBLE_ROLES_BY_SIG_CACHE.get(sig);
  if (cached) return cached;
  return setBoundedEligibleRolesCache(
    ELIGIBLE_ROLES_BY_SIG_CACHE,
    sig,
    computeEligibleTouchlineRoles(posRatings),
  );
}

function inferPositionRatings(player: PlayerRecord): Readonly<Record<string, number>> {
  return resolvePlayerPositionRatingsReadonly(player);
}

function buildDualPhaseRoleScore(
  role: TouchlineRoleDefinition,
  fit: number,
  posRatings: Readonly<Record<string, number>>,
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
    overall: bestOverall != null ? roundToOneDecimal(bestOverall) : null,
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
  customRoleWeights?: RoleWeightOverridesMap | null,
): DualPhaseRoleScore | null {
  const fit = computeTouchlineAttributeFit(role, player.attributes, customRoleWeights);
  if (fit == null) return null;

  const posRatings = inferPositionRatings(player);
  const codes = ROLE_POSITION_CODES.get(role) ?? resolveRolePositionCodes(role.position_groups);

  return buildDualPhaseRoleScore(role, fit, posRatings, codes);
}

/**
 * Ranks a player's best In-Possession and Out-of-Possession roles independently
 * so neither phase crowds out the other.
 */
export function evaluateDualPhaseRoles(
  player: PlayerRecord,
  topN = 3,
  customRoleWeights?: RoleWeightOverridesMap | null,
  precomputedNormalizedRatings?: ReadonlyMap<string, number> | null,
): DualPhasePlayerProfile {
  const eligibleRoles = resolveEligibleTouchlineRoles(player, precomputedNormalizedRatings);
  const singleTop = topN === 1;
  let bestIn: DualPhaseRoleScore | null = null;
  let bestOut: DualPhaseRoleScore | null = null;
  const inRoles: DualPhaseRoleScore[] = [];
  const outRoles: DualPhaseRoleScore[] = [];

  for (let i = 0; i < eligibleRoles.length; i++) {
    const { role, spec, firstPos, firstPosRating, bestPos, bestPosRating } = eligibleRoles[i];

    const customWeights = customRoleWeights
      ? resolveRoleWeightOverride(customRoleWeights, role.phase, role.name)
      : null;
    const fit = computeWeightedAttributeFit(
      spec,
      player.attributes,
      customWeights ? { customWeights } : undefined,
    );
    if (fit == null) continue;

    const pos = fit === 0 ? firstPos : bestPos;
    const posRating = fit === 0 ? firstPosRating : bestPosRating;
    const overall = roundToOneDecimal(fit * (0.6 + (0.4 * posRating) / 20));
    if (singleTop) {
      const cur = role.phase === 'in' ? bestIn : bestOut;
      if (
        cur !== null &&
        (overall < (cur.overall ?? -1) || (overall === cur.overall && fit <= cur.fit))
      ) {
        continue;
      }
    }
    const scored: DualPhaseRoleScore = {
      name: role.name,
      phase: role.phase,
      fit,
      overall,
      position: pos,
      positionRating: posRating,
      eligible: true,
    };
    if (singleTop) {
      if (role.phase === 'in') bestIn = scored;
      else bestOut = scored;
    } else if (role.phase === 'in') {
      inRoles.push(scored);
    } else {
      outRoles.push(scored);
    }
  }

  if (singleTop) {
    return {
      bestInPossession: bestIn,
      bestOutOfPossession: bestOut,
      topInPossession: bestIn ? [bestIn] : [],
      topOutOfPossession: bestOut ? [bestOut] : [],
    };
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
