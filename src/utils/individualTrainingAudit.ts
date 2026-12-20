/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure TypeScript Individual Training Focus, Intensity Safety, and Player Trait
 * audit rule engine (Roadmap: R519), matching mezzala's training_plan.py.
 *
 * Strictly uses visible 1–20 attributes, age, natural fitness, active/recurring
 * injury records, hydrated individualTrainingIntensity, hydrated weakerFootTraining,
 * and hydrated traits. Never reads, infers, or displays raw CA/PA or hidden attributes.
 */

import type { PlayerRecord } from '../types/fm27';
import { readPlayerAttribute } from './attributeValidity';
import {
  getCanonicalAttributeLabel,
  resolveCanonicalAttributeKey,
  type PlayerAttributeKey,
} from './fm27AttributeRegistry';
import {
  FM27_ROLES,
  findCanonicalFm27Role,
  getNaturalRolesForPlayer,
  indexPositionRatingsUpper,
  scorePlayerForFm27Role,
  type Fm27RoleItem,
} from './fm27RoleMatcher';
import { parseFmPositionSet } from './fmPositionParser';
import { isActiveClubPlayer } from './loanSemantics';
import { classifyPositionSlot } from './recruitmentHelpers';
import {
  VISIBLE_TRAIT_RULES,
  evaluateIntensityAudit,
  evaluateVisibleTraitRules,
  summarizeSquadTrainingAudit,
  type ActiveInjuryLike,
  type IntensityAuditStatus,
  type NormalizedIntensity,
  type SquadTrainingAuditSummary,
  type TraitRecommendation,
} from './individualTrainingAuditSummary';

export {
  VISIBLE_TRAIT_RULES,
  evaluateIntensityAudit,
  evaluateVisibleTraitRules,
  summarizeSquadTrainingAudit,
  type ActiveInjuryLike,
  type IntensityAuditStatus,
  type NormalizedIntensity,
  type SquadTrainingAuditSummary,
  type TraitRecommendation,
};

export interface RecommendedFocusAttribute {
  key: PlayerAttributeKey;
  label: string;
  value: number;
  isPrimary: boolean;
}

export interface PlayerTrainingAuditResult {
  player: PlayerRecord;
  primaryRoleName: string;
  naturalFitness: number | null;
  recommendedFocus: RecommendedFocusAttribute[];
  intensity: IntensityAuditStatus;
  traitsToLearn: TraitRecommendation[];
  traitsToUnlearn: TraitRecommendation[];
  isFlagged: boolean;
  hasTraitActions: boolean;
}

export interface SquadTrainingAuditResult {
  rows: PlayerTrainingAuditResult[];
  summary: SquadTrainingAuditSummary;
}

export interface IndividualTrainingAuditOptions {
  activeInjuries?: readonly ActiveInjuryLike[] | null;
  primaryRole?: Fm27RoleItem | null;
}

const MAX_FOCUS_ATTRIBUTES = 3;

function getFallbackCoreAttributesForPosition(position: string): PlayerAttributeKey[] {
  const slot = classifyPositionSlot(position);
  if (slot === 'GK') {
    return ['reflexes', 'handling', 'oneOnOnes', 'commandOfArea', 'aerialReach', 'positioning'];
  }
  if (slot === 'DC') {
    return ['tackling', 'marking', 'positioning', 'heading', 'jumpingReach', 'concentration'];
  }
  if (slot === 'FB') {
    return ['pace', 'acceleration', 'stamina', 'tackling', 'positioning', 'crossing'];
  }
  if (slot === 'DM_MC') {
    return ['passing', 'decisions', 'workRate', 'stamina', 'firstTouch', 'positioning'];
  }
  if (slot === 'AM_W') {
    return ['dribbling', 'firstTouch', 'offTheBall', 'pace', 'acceleration', 'passing'];
  }
  return ['finishing', 'offTheBall', 'composure', 'firstTouch', 'anticipation', 'pace'];
}

function resolvePrimaryIpRole(
  player: PlayerRecord,
  overrideRole?: Fm27RoleItem | null,
): Fm27RoleItem | null {
  if (overrideRole) return overrideRole;

  const indexedPositionRatings = indexPositionRatingsUpper(player.positionRatings);
  const primaryPositionCodes = parseFmPositionSet(player.position);
  const combinedPositionCodes =
    player.secondaryPositions && player.secondaryPositions.length > 0
      ? parseFmPositionSet(
          [player.position || '', ...player.secondaryPositions].filter(Boolean).join(', '),
        )
      : primaryPositionCodes;

  const naturalRoles = getNaturalRolesForPlayer(player, 'In Possession', {
    indexedPositionRatings,
    combinedPositionCodes,
  });
  const pool =
    naturalRoles.length > 0 ? naturalRoles : FM27_ROLES.filter((r) => r.phase === 'In Possession');

  if (player.ipRole) {
    const lowerIpRole = player.ipRole.trim().toLowerCase();
    const fromPool = pool.find((r) => r.name.toLowerCase() === lowerIpRole);
    if (fromPool) return fromPool;
    const canonical = findCanonicalFm27Role(player.ipRole, 'In Possession');
    if (canonical) return canonical;
  }

  if (pool.length === 0) return null;

  const slotContext = {
    indexedPositionRatings,
    primaryPositionCodes,
    combinedPositionCodes,
  };
  let bestRole = pool[0];
  let bestScore = scorePlayerForFm27Role(player, bestRole, slotContext) ?? -1;
  for (let i = 1; i < pool.length; i++) {
    const candidate = pool[i];
    const score = scorePlayerForFm27Role(player, candidate, slotContext) ?? -1;
    if (score > bestScore) {
      bestRole = candidate;
      bestScore = score;
    }
  }
  return bestRole;
}

function collectRoleKeyAttributes(
  role: Fm27RoleItem | null,
  position: string,
): Array<{ key: PlayerAttributeKey; isPrimary: boolean }> {
  const seen = new Set<PlayerAttributeKey>();
  const collected: Array<{ key: PlayerAttributeKey; isPrimary: boolean }> = [];

  const addRawKey = (raw: string, isPrimary: boolean) => {
    const canonical = resolveCanonicalAttributeKey(raw);
    if (!canonical || seen.has(canonical)) return;
    seen.add(canonical);
    collected.push({ key: canonical, isPrimary });
  };

  if (role?.attributes) {
    for (const raw of role.attributes.primary ?? []) addRawKey(raw, true);
    for (const raw of role.attributes.secondary ?? []) addRawKey(raw, false);
  }
  if (collected.length === 0 && role?.priorities) {
    for (const [raw, tier] of Object.entries(role.priorities)) {
      addRawKey(raw, tier.toLowerCase() === 'primary');
    }
  }
  if (collected.length === 0) {
    for (const fallbackKey of getFallbackCoreAttributesForPosition(position)) {
      addRawKey(fallbackKey, true);
    }
  }

  return collected;
}

export function selectRecommendedFocusAttributes(
  player: PlayerRecord,
  role: Fm27RoleItem | null,
): RecommendedFocusAttribute[] {
  const candidates = collectRoleKeyAttributes(role, player.position);
  const scored: RecommendedFocusAttribute[] = [];

  for (const { key, isPrimary } of candidates) {
    const value = readPlayerAttribute(player, key);
    if (value === null || value >= 20) continue;
    scored.push({
      key,
      label: getCanonicalAttributeLabel(key),
      value,
      isPrimary,
    });
  }

  scored.sort((a, b) => {
    if (a.value !== b.value) return a.value - b.value;
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.label.localeCompare(b.label);
  });

  return scored.slice(0, MAX_FOCUS_ATTRIBUTES);
}

export function auditPlayerIndividualTraining(
  player: PlayerRecord,
  options?: IndividualTrainingAuditOptions,
): PlayerTrainingAuditResult {
  const primaryRole = resolvePrimaryIpRole(player, options?.primaryRole);
  const primaryRoleName = primaryRole?.name ?? (player.ipRole || player.position || 'Unassigned');
  const naturalFitness = readPlayerAttribute(player, 'naturalFitness');
  const recommendedFocus = selectRecommendedFocusAttributes(player, primaryRole);
  const intensity = evaluateIntensityAudit(player, naturalFitness, options?.activeInjuries);
  const { traitsToLearn, traitsToUnlearn } = evaluateVisibleTraitRules(player);
  const hasTraitActions = traitsToLearn.length > 0 || traitsToUnlearn.length > 0;
  const isFlagged = intensity.isMismatch;

  return {
    player,
    primaryRoleName,
    naturalFitness,
    recommendedFocus,
    intensity,
    traitsToLearn,
    traitsToUnlearn,
    isFlagged,
    hasTraitActions,
  };
}

export function auditSquadIndividualTraining(
  players: readonly PlayerRecord[],
  activeInjuries?: readonly ActiveInjuryLike[] | null,
): SquadTrainingAuditResult {
  const rows = players
    .filter(isActiveClubPlayer)
    .map((player) => auditPlayerIndividualTraining(player, { activeInjuries }));

  const severityRank: Record<IntensityAuditStatus['severity'], number> = {
    critical: 0,
    warning: 1,
    optimal: 2,
    neutral: 3,
  };

  rows.sort((a, b) => {
    const sevDiff = severityRank[a.intensity.severity] - severityRank[b.intensity.severity];
    if (sevDiff !== 0) return sevDiff;
    const actionDiff = Number(b.hasTraitActions) - Number(a.hasTraitActions);
    if (actionDiff !== 0) return actionDiff;
    return a.player.name.localeCompare(b.player.name);
  });

  let intensityAlertCount = 0;
  let traitActionCount = 0;
  for (const row of rows) {
    if (row.intensity.isMismatch) intensityAlertCount += 1;
    traitActionCount += row.traitsToLearn.length + row.traitsToUnlearn.length;
  }

  return {
    rows,
    summary: {
      totalAudited: rows.length,
      intensityAlertCount,
      traitActionCount,
      flaggedCount: intensityAlertCount,
    },
  };
}
