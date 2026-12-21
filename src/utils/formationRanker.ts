/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified multi-formation ranker and cross-position retraining auditor (Roadmap: R520).
 * Operates strictly in frontend TypeScript using visible 1–20 attributes and decoded
 * positional familiarity — zero raw CA/PA and zero hidden attributes.
 */

import type { PlayerRecord } from '../types/fm27';
import {
  FORMATION_PRESET_KEYS,
  solveBestXiBatch,
  type BestXiResult,
  type BestXiSolverOptions,
  type FormationPresetKey,
  type SolvedSlot,
} from './bestXiSolver';
import {
  doesPlayerMatchRolePositionGroups,
  findCanonicalFm27Role,
  getBestRolePositionFamiliarity,
  getRolePositionGroups,
  getRoleUiPositionBuckets,
  IN_POSSESSION_ROLES,
  indexPositionRatingsUpper,
  scorePlayerPureVisibleAttributeFit,
  type VisibleAttributeHighlight,
} from './fm27RoleMatcher';
import { parseFmPositionSet } from './fmPositionParser';
import { isGoalkeeperPosition } from './goalkeeperHelpers';
import { roundToOneDecimal } from './roleAttributeFit';

export const RANKED_FORMATION_SHAPES: readonly FormationPresetKey[] = FORMATION_PRESET_KEYS;

export const RETRAINING_GAIN_THRESHOLD = 1.0;

export interface RankedFormationWeakestSlot {
  readonly slotId: string;
  readonly label: string;
  readonly fitPct: number;
  readonly playerName: string | null;
}

export interface RankedFormationEntry {
  readonly rank: number;
  readonly shape: FormationPresetKey;
  readonly averageFitPct: number;
  readonly naturalStarterCount: number;
  readonly starterCount: number;
  readonly weakestSlot: RankedFormationWeakestSlot | null;
  readonly result: BestXiResult;
}

export interface RankFormationsOptions extends Omit<BestXiSolverOptions, 'shape' | 'customSlots'> {
  readonly shapes?: readonly FormationPresetKey[];
}

/**
 * Evaluates `solveBestXi` across all 7 candidate formations (or a supplied subset)
 * respecting active availability/sharpness filters, then ranks deterministically by:
 *   1. averageFitPct (descending)
 *   2. naturalStarterCount out of 11 (descending)
 *   3. weakestSlot.fitPct (descending)
 *   4. original template order (stable tie-break)
 */
export function rankFormationsForSquad(
  players: PlayerRecord[],
  options: RankFormationsOptions = {},
): RankedFormationEntry[] {
  const shapes = options.shapes ?? RANKED_FORMATION_SHAPES;
  const solverBaseOptions: Omit<BestXiSolverOptions, 'shape' | 'customSlots'> = {
    excludeInjured: options.excludeInjured,
    excludeSuspended: options.excludeSuspended,
    excludeTrialists: options.excludeTrialists,
    activeSuspensions: options.activeSuspensions,
    nextCompetitionName: options.nextCompetitionName,
    minCondition: options.minCondition,
    minSharpness: options.minSharpness,
    excludePlayerIds: options.excludePlayerIds,
  };

  const batchResults = solveBestXiBatch(players, shapes, {
    ...solverBaseOptions,
    includeBTeam: false,
  });

  const rawEntries = batchResults.map((result, originalIndex) => {
    const shape = shapes[originalIndex]!;

    let naturalStarterCount = 0;
    let starterCount = 0;
    let weakestSlot: RankedFormationWeakestSlot | null = null;

    for (let i = 0; i < result.startingXI.length; i++) {
      const slot = result.startingXI[i];
      if (!slot.player) continue;
      starterCount += 1;
      if (slot.isNaturalPosition) {
        naturalStarterCount += 1;
      }
      if (weakestSlot === null || slot.combinedFitPct < weakestSlot.fitPct) {
        weakestSlot = {
          slotId: slot.slotId,
          label: slot.label,
          fitPct: slot.combinedFitPct,
          playerName: slot.player.name,
        };
      }
    }

    return {
      shape,
      averageFitPct: result.averageFitPct,
      naturalStarterCount,
      starterCount,
      weakestSlot,
      result,
      originalIndex,
    };
  });

  rawEntries.sort((a, b) => {
    if (b.averageFitPct !== a.averageFitPct) {
      return b.averageFitPct - a.averageFitPct;
    }
    if (b.naturalStarterCount !== a.naturalStarterCount) {
      return b.naturalStarterCount - a.naturalStarterCount;
    }
    const aWeak = a.weakestSlot?.fitPct ?? -1;
    const bWeak = b.weakestSlot?.fitPct ?? -1;
    if (bWeak !== aWeak) {
      return bWeak - aWeak;
    }
    return a.originalIndex - b.originalIndex;
  });

  return rawEntries.map((entry, idx) => ({
    rank: idx + 1,
    shape: entry.shape,
    averageFitPct: entry.averageFitPct,
    naturalStarterCount: entry.naturalStarterCount,
    starterCount: entry.starterCount,
    weakestSlot: entry.weakestSlot,
    result: entry.result,
  }));
}

export interface RetrainingAuditCandidate {
  readonly playerId: string;
  readonly playerName: string;
  readonly currentSlotId: string;
  readonly currentSlotLabel: string;
  readonly currentRole: string;
  readonly currentSlotFitPct: number;
  readonly currentKeyAttrAvg: number;
  readonly targetRole: string;
  readonly targetPositionGroup: string;
  readonly targetKeyAttrAvg: number;
  readonly attributeGainDelta: number;
  readonly topSupportingAttributes: readonly VisibleAttributeHighlight[];
}

function isGoalkeeperRoleGroup(positionGroup: string): boolean {
  const upper = (positionGroup || '').toUpperCase();
  return upper === 'GK' || upper.includes('GOALKEEPER');
}

const OUTFIELD_IP_ROLES = IN_POSSESSION_ROLES.filter(
  (role) => !getRolePositionGroups(role).some(isGoalkeeperRoleGroup),
);

/**
 * Audits starting XI outfield players for cross-position retraining upside using
 * strictly visible 1–20 attributes (no CA/PA, no hidden attributes).
 *
 * Flags any outfield starter whose visible 1–20 key attribute average scores at least
 * `minGainDelta` (default 1.0) higher in an alternate non-natural role than in their
 * assigned slot role. Goalkeepers are strictly isolated from outfield retraining.
 */
export function auditStartersForRetraining(
  startingXI: readonly SolvedSlot[],
  minGainDelta: number = RETRAINING_GAIN_THRESHOLD,
): RetrainingAuditCandidate[] {
  const candidates: RetrainingAuditCandidate[] = [];

  for (let i = 0; i < startingXI.length; i++) {
    const slot = startingXI[i];
    const player = slot.player;
    if (!player) continue;

    // Strict goalkeeper isolation (slot & player position)
    if (isGoalkeeperRoleGroup(slot.positionGroup) || isGoalkeeperPosition(player.position)) {
      continue;
    }
    const primaryPositionCodes = parseFmPositionSet(player.position);
    if (primaryPositionCodes.has('GK')) {
      continue;
    }

    const currentRoleItem = findCanonicalFm27Role(slot.ipRole, 'In Possession');
    if (!currentRoleItem) continue;

    const currentPureFit = scorePlayerPureVisibleAttributeFit(player, currentRoleItem, {
      primaryPositionCodes,
    });
    if (!currentPureFit) continue;

    const indexedRatings = indexPositionRatingsUpper(player.positionRatings);
    const currentRoleLower = slot.ipRole.trim().toLowerCase();

    let bestTarget: {
      roleName: string;
      positionGroup: string;
      keyAttrAvg: number;
      fitPct: number;
      topAttributes: readonly VisibleAttributeHighlight[];
    } | null = null;

    for (let r = 0; r < OUTFIELD_IP_ROLES.length; r++) {
      const candidateRole = OUTFIELD_IP_ROLES[r];
      if (candidateRole.name.toLowerCase() === currentRoleLower) {
        continue;
      }

      const roleGroups = getRolePositionGroups(candidateRole);
      const familiarity = getBestRolePositionFamiliarity(
        player,
        roleGroups,
        undefined,
        indexedRatings,
      );
      const isNaturalForRole =
        familiarity !== null
          ? familiarity >= 15
          : doesPlayerMatchRolePositionGroups(
              player.position,
              player.secondaryPositions,
              roleGroups,
            );

      // Only evaluate non-natural roles for retraining upside
      if (isNaturalForRole) {
        continue;
      }

      const pureFit = scorePlayerPureVisibleAttributeFit(player, candidateRole, {
        primaryPositionCodes,
      });
      if (!pureFit) continue;

      if (
        bestTarget === null ||
        pureFit.keyAttrAvg > bestTarget.keyAttrAvg ||
        (pureFit.keyAttrAvg === bestTarget.keyAttrAvg && pureFit.fitPct > bestTarget.fitPct) ||
        (pureFit.keyAttrAvg === bestTarget.keyAttrAvg &&
          pureFit.fitPct === bestTarget.fitPct &&
          candidateRole.name.localeCompare(bestTarget.roleName) < 0)
      ) {
        const uiBuckets = getRoleUiPositionBuckets(candidateRole);
        bestTarget = {
          roleName: candidateRole.name,
          positionGroup: uiBuckets[0] ?? candidateRole.positionGroup,
          keyAttrAvg: pureFit.keyAttrAvg,
          fitPct: pureFit.fitPct,
          topAttributes: pureFit.topAttributes,
        };
      }
    }

    if (!bestTarget) continue;

    const delta = roundToOneDecimal(bestTarget.keyAttrAvg - currentPureFit.keyAttrAvg);
    if (delta < minGainDelta) continue;

    candidates.push({
      playerId: player.id,
      playerName: player.name,
      currentSlotId: slot.slotId,
      currentSlotLabel: slot.label,
      currentRole: slot.ipRole,
      currentSlotFitPct: slot.combinedFitPct,
      currentKeyAttrAvg: currentPureFit.keyAttrAvg,
      targetRole: bestTarget.roleName,
      targetPositionGroup: bestTarget.positionGroup,
      targetKeyAttrAvg: bestTarget.keyAttrAvg,
      attributeGainDelta: delta,
      topSupportingAttributes: bestTarget.topAttributes,
    });
  }

  candidates.sort((a, b) => {
    if (b.attributeGainDelta !== a.attributeGainDelta) {
      return b.attributeGainDelta - a.attributeGainDelta;
    }
    if (b.targetKeyAttrAvg !== a.targetKeyAttrAvg) {
      return b.targetKeyAttrAvg - a.targetKeyAttrAvg;
    }
    return a.playerName.localeCompare(b.playerName);
  });

  return candidates;
}
