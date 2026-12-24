/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { PlayerRecord } from '../types/fm27';
import { ActiveSuspensionRecord, DeepTacticRecord } from '../types/fmSave';
import { readPlayerAttribute } from './attributeValidity';
import {
  doesPlayerMatchRolePositionGroup,
  Fm27RoleItem,
  getRolePositionFamiliarity,
  IN_POSSESSION_ROLES,
  indexPositionRatingsUpper,
  isSurplusPlayer,
  OUT_OF_POSSESSION_ROLES,
  scorePlayerForFm27Role,
} from './fm27RoleMatcher';
import { FORMATION_PRESET_KEYS, type FormationPresetKey } from './formationPresetKeys';
import { normalizeCanonicalPositionCode } from './fmPositionParser';
import { isActiveClubPlayer } from './loanSemantics';
import type { RoleWeightOverridesMap } from './roleAttributeFit';
import { classifyCompetitionKind, isSuspensionActiveForCompetition } from './suspensionHelpers';
import { resolveIsGoalkeeperFromIndexedRatings } from './tacticalPositionParity';

export {
  FORMATION_PRESET_KEYS,
  classifyCompetitionKind,
  isSuspensionActiveForCompetition,
  type FormationPresetKey,
};

export interface PlayerDurabilityProfile {
  score: number;
  label: 'Ironman' | 'Durable' | 'Manage Load' | 'Low Sharpness' | 'Injury-Prone' | 'Unrated';
  stamina: number | null;
  naturalFitness: number | null;
  sharpness: number | null;
  isInjuryProne: boolean;
  summary: string;
}

/**
 * Longer-term FM27 durability & match-readiness metric combining Stamina,
 * Natural Fitness, Match Sharpness, and Injury-Proneness instead of volatile
 * single-day Condition % that fluctuates every in-game day.
 */
export function computeDurabilityProfile(player: PlayerRecord): PlayerDurabilityProfile {
  const stamina = readPlayerAttribute(player, 'stamina');
  const naturalFitness = readPlayerAttribute(player, 'naturalFitness');
  const sharpness =
    typeof player.sharpness === 'number' && Number.isFinite(player.sharpness)
      ? Math.round(player.sharpness)
      : null;
  const isInjuryProne = Boolean(
    player.scoutBadges?.some((b) => b.toLowerCase().includes('injury')),
  );

  // Weighted durability score (0–100) from decoded components only:
  // Stamina (45%) + Natural Fitness (35%) + Sharpness (20%), re-normalized to available weights.
  let weightedSum = 0;
  let totalWeight = 0;
  if (stamina !== null) {
    weightedSum += (stamina / 20) * 100 * 0.45;
    totalWeight += 0.45;
  }
  if (naturalFitness !== null) {
    weightedSum += (naturalFitness / 20) * 100 * 0.35;
    totalWeight += 0.35;
  }
  if (sharpness !== null) {
    weightedSum += sharpness * 0.2;
    totalWeight += 0.2;
  } else if (totalWeight > 0) {
    weightedSum += 80 * 0.2;
    totalWeight += 0.2;
  }
  const rawScore = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 50;
  const score = Math.max(10, Math.min(100, isInjuryProne ? rawScore - 12 : rawScore));

  let label: PlayerDurabilityProfile['label'] = 'Durable';
  if (isInjuryProne) {
    label = 'Injury-Prone';
  } else if (sharpness !== null && sharpness < 65) {
    label = 'Low Sharpness';
  } else if (
    (stamina !== null && stamina <= 10) ||
    (naturalFitness !== null && naturalFitness <= 9)
  ) {
    label = 'Manage Load';
  } else if (stamina === null && naturalFitness === null) {
    label = 'Unrated';
  } else if (
    stamina !== null &&
    stamina >= 14 &&
    naturalFitness !== null &&
    naturalFitness >= 13 &&
    (sharpness === null || sharpness >= 80)
  ) {
    label = 'Ironman';
  }

  const sharpPart = sharpness !== null ? `Sharp ${sharpness}%` : 'Sharp --';
  const summary = `Sta ${stamina ?? '--'} · NatFit ${naturalFitness ?? '--'} · ${sharpPart}${isInjuryProne ? ' · Injury-Prone' : ''}`;

  return {
    score,
    label,
    stamina,
    naturalFitness,
    sharpness,
    isInjuryProne,
    summary,
  };
}

export interface FormationSlotTemplate {
  slotId: string;
  label: string;
  positionGroup: string;
  defaultIpRole: string;
  defaultOopRole: string;
  flank: 'L' | 'C' | 'R';
  /** Pitch horizontal percentage (0 = left touchline, 100 = right touchline) */
  x: number;
  /** Pitch vertical percentage (0 = opposition goal, 100 = own goal) */
  y: number;
}

export const FORMATION_PRESETS: Record<FormationPresetKey, FormationSlotTemplate[]> = {
  '4-3-3 DM Wide': [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      defaultIpRole: 'No-Nonsense Goalkeeper',
      defaultOopRole: 'Line-Holding Keeper',
      flank: 'C',
      x: 50,
      y: 90,
    },
    {
      slotId: 'DR',
      label: 'RB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Full-Back',
      defaultOopRole: 'Holding Full-Back',
      flank: 'R',
      x: 87,
      y: 74,
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Ball-Playing Centre-Back',
      defaultOopRole: 'Covering Centre-Back',
      flank: 'C',
      x: 63,
      y: 78,
    },
    {
      slotId: 'DCL',
      label: 'LCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Centre-Back',
      defaultOopRole: 'Stopping Centre-Back',
      flank: 'C',
      x: 37,
      y: 78,
    },
    {
      slotId: 'DL',
      label: 'LB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Full-Back',
      defaultOopRole: 'Holding Full-Back',
      flank: 'L',
      x: 13,
      y: 74,
    },
    {
      slotId: 'DM',
      label: 'DM',
      positionGroup: 'Defensive Midfielder',
      defaultIpRole: 'Defensive Midfielder',
      defaultOopRole: 'Screening Defensive Midfielder',
      flank: 'C',
      x: 50,
      y: 60,
    },
    {
      slotId: 'MCR',
      label: 'RCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Channel Midfielder',
      defaultOopRole: 'Pressing Central Midfielder',
      flank: 'R',
      x: 68,
      y: 46,
    },
    {
      slotId: 'MCL',
      label: 'LCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Box-to-Box Midfielder',
      defaultOopRole: 'Screening Central Midfielder',
      flank: 'L',
      x: 32,
      y: 46,
    },
    {
      slotId: 'AMR',
      label: 'RW',
      positionGroup: 'Wide Midfielder / Winger',
      defaultIpRole: 'Winger',
      defaultOopRole: 'Tracking Winger',
      flank: 'R',
      x: 84,
      y: 27,
    },
    {
      slotId: 'AML',
      label: 'LW',
      positionGroup: 'Wide Midfielder / Winger',
      defaultIpRole: 'Inside Forward',
      defaultOopRole: 'Tracking Winger',
      flank: 'L',
      x: 16,
      y: 27,
    },
    {
      slotId: 'ST',
      label: 'ST',
      positionGroup: 'Striker',
      defaultIpRole: 'Channel Forward',
      defaultOopRole: 'Central Outlet Centre Forward',
      flank: 'C',
      x: 50,
      y: 13,
    },
  ],
  '4-2-3-1 DM AM Wide': [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      defaultIpRole: 'No-Nonsense Goalkeeper',
      defaultOopRole: 'Line-Holding Keeper',
      flank: 'C',
      x: 50,
      y: 90,
    },
    {
      slotId: 'DR',
      label: 'RB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Full-Back',
      defaultOopRole: 'Holding Full-Back',
      flank: 'R',
      x: 87,
      y: 74,
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Ball-Playing Centre-Back',
      defaultOopRole: 'Covering Centre-Back',
      flank: 'C',
      x: 63,
      y: 78,
    },
    {
      slotId: 'DCL',
      label: 'LCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Centre-Back',
      defaultOopRole: 'Stopping Centre-Back',
      flank: 'C',
      x: 37,
      y: 78,
    },
    {
      slotId: 'DL',
      label: 'LB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Full-Back',
      defaultOopRole: 'Holding Full-Back',
      flank: 'L',
      x: 13,
      y: 74,
    },
    {
      slotId: 'DMR',
      label: 'RDM',
      positionGroup: 'Defensive Midfielder',
      defaultIpRole: 'Defensive Midfielder',
      defaultOopRole: 'Screening Defensive Midfielder',
      flank: 'R',
      x: 64,
      y: 58,
    },
    {
      slotId: 'DML',
      label: 'LDM',
      positionGroup: 'Defensive Midfielder',
      defaultIpRole: 'Deep-Lying Playmaker',
      defaultOopRole: 'Dropping Defensive Midfielder',
      flank: 'L',
      x: 36,
      y: 58,
    },
    {
      slotId: 'AMR',
      label: 'RW',
      positionGroup: 'Wide Midfielder / Winger',
      defaultIpRole: 'Winger',
      defaultOopRole: 'Tracking Winger',
      flank: 'R',
      x: 84,
      y: 33,
    },
    {
      slotId: 'AMC',
      label: 'AM',
      positionGroup: 'Attacking Midfielder',
      defaultIpRole: 'Advanced Playmaker',
      defaultOopRole: 'Tracking Attacking Midfielder',
      flank: 'C',
      x: 50,
      y: 33,
    },
    {
      slotId: 'AML',
      label: 'LW',
      positionGroup: 'Wide Midfielder / Winger',
      defaultIpRole: 'Inside Forward',
      defaultOopRole: 'Tracking Winger',
      flank: 'L',
      x: 16,
      y: 33,
    },
    {
      slotId: 'ST',
      label: 'ST',
      positionGroup: 'Striker',
      defaultIpRole: 'Channel Forward',
      defaultOopRole: 'Central Outlet Centre Forward',
      flank: 'C',
      x: 50,
      y: 13,
    },
  ],
  '4-4-2': [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      defaultIpRole: 'No-Nonsense Goalkeeper',
      defaultOopRole: 'Line-Holding Keeper',
      flank: 'C',
      x: 50,
      y: 90,
    },
    {
      slotId: 'DR',
      label: 'RB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Full-Back',
      defaultOopRole: 'Holding Full-Back',
      flank: 'R',
      x: 87,
      y: 74,
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Ball-Playing Centre-Back',
      defaultOopRole: 'Covering Centre-Back',
      flank: 'C',
      x: 63,
      y: 78,
    },
    {
      slotId: 'DCL',
      label: 'LCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Centre-Back',
      defaultOopRole: 'Stopping Centre-Back',
      flank: 'C',
      x: 37,
      y: 78,
    },
    {
      slotId: 'DL',
      label: 'LB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Full-Back',
      defaultOopRole: 'Holding Full-Back',
      flank: 'L',
      x: 13,
      y: 74,
    },
    {
      slotId: 'MR',
      label: 'RM',
      positionGroup: 'Wide Midfielder / Winger',
      defaultIpRole: 'Winger',
      defaultOopRole: 'Tracking Wide Midfielder',
      flank: 'R',
      x: 87,
      y: 47,
    },
    {
      slotId: 'MCR',
      label: 'RCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Midfield Playmaker',
      defaultOopRole: 'Screening Central Midfielder',
      flank: 'C',
      x: 63,
      y: 50,
    },
    {
      slotId: 'MCL',
      label: 'LCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Box-to-Box Midfielder',
      defaultOopRole: 'Pressing Central Midfielder',
      flank: 'C',
      x: 37,
      y: 50,
    },
    {
      slotId: 'ML',
      label: 'LM',
      positionGroup: 'Wide Midfielder / Winger',
      defaultIpRole: 'Wide Midfielder',
      defaultOopRole: 'Tracking Wide Midfielder',
      flank: 'L',
      x: 13,
      y: 47,
    },
    {
      slotId: 'STR',
      label: 'RST',
      positionGroup: 'Striker',
      defaultIpRole: 'Channel Forward',
      defaultOopRole: 'Central Outlet Centre Forward',
      flank: 'R',
      x: 64,
      y: 16,
    },
    {
      slotId: 'STL',
      label: 'LST',
      positionGroup: 'Striker',
      defaultIpRole: 'Deep-Lying Forward',
      defaultOopRole: 'Tracking Centre Forward',
      flank: 'L',
      x: 36,
      y: 16,
    },
  ],
  '3-4-2-1': [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      defaultIpRole: 'Ball-Playing Goalkeeper',
      defaultOopRole: 'Sweeper Keeper',
      flank: 'C',
      x: 50,
      y: 90,
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Wide Centre-Back',
      defaultOopRole: 'Covering Wide Centre-Back',
      flank: 'R',
      x: 77,
      y: 76,
    },
    {
      slotId: 'DC',
      label: 'CCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Ball-Playing Centre-Back',
      defaultOopRole: 'Stopping Centre-Back',
      flank: 'C',
      x: 50,
      y: 79,
    },
    {
      slotId: 'DCL',
      label: 'LCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Wide Centre-Back',
      defaultOopRole: 'Covering Wide Centre-Back',
      flank: 'L',
      x: 23,
      y: 76,
    },
    {
      slotId: 'WBR',
      label: 'RWB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Wing-Back',
      defaultOopRole: 'Holding Wing-Back',
      flank: 'R',
      x: 87,
      y: 52,
    },
    {
      slotId: 'MCR',
      label: 'RCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Midfield Playmaker',
      defaultOopRole: 'Screening Central Midfielder',
      flank: 'C',
      x: 63,
      y: 55,
    },
    {
      slotId: 'MCL',
      label: 'LCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Box-to-Box Midfielder',
      defaultOopRole: 'Pressing Central Midfielder',
      flank: 'C',
      x: 37,
      y: 55,
    },
    {
      slotId: 'WBL',
      label: 'LWB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Wing-Back',
      defaultOopRole: 'Holding Wing-Back',
      flank: 'L',
      x: 13,
      y: 52,
    },
    {
      slotId: 'AMCR',
      label: 'RAM',
      positionGroup: 'Attacking Midfielder',
      defaultIpRole: 'Second Striker',
      defaultOopRole: 'Tracking Attacking Midfielder',
      flank: 'R',
      x: 67,
      y: 31,
    },
    {
      slotId: 'AMCL',
      label: 'LAM',
      positionGroup: 'Attacking Midfielder',
      defaultIpRole: 'Attacking Midfielder',
      defaultOopRole: 'Tracking Attacking Midfielder',
      flank: 'L',
      x: 33,
      y: 31,
    },
    {
      slotId: 'ST',
      label: 'ST',
      positionGroup: 'Striker',
      defaultIpRole: 'Channel Forward',
      defaultOopRole: 'Central Outlet Centre Forward',
      flank: 'C',
      x: 50,
      y: 13,
    },
  ],
  '3-5-2': [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      defaultIpRole: 'Ball-Playing Goalkeeper',
      defaultOopRole: 'Sweeper Keeper',
      flank: 'C',
      x: 50,
      y: 90,
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Wide Centre-Back',
      defaultOopRole: 'Covering Wide Centre-Back',
      flank: 'R',
      x: 77,
      y: 76,
    },
    {
      slotId: 'DC',
      label: 'CCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Ball-Playing Centre-Back',
      defaultOopRole: 'Stopping Centre-Back',
      flank: 'C',
      x: 50,
      y: 79,
    },
    {
      slotId: 'DCL',
      label: 'LCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Wide Centre-Back',
      defaultOopRole: 'Covering Wide Centre-Back',
      flank: 'L',
      x: 23,
      y: 76,
    },
    {
      slotId: 'WBR',
      label: 'RWB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Wing-Back',
      defaultOopRole: 'Holding Wing-Back',
      flank: 'R',
      x: 87,
      y: 52,
    },
    {
      slotId: 'DM',
      label: 'DM',
      positionGroup: 'Defensive Midfielder',
      defaultIpRole: 'Defensive Midfielder',
      defaultOopRole: 'Screening Defensive Midfielder',
      flank: 'C',
      x: 50,
      y: 61,
    },
    {
      slotId: 'MCR',
      label: 'RCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Channel Midfielder',
      defaultOopRole: 'Pressing Central Midfielder',
      flank: 'R',
      x: 67,
      y: 45,
    },
    {
      slotId: 'MCL',
      label: 'LCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Box-to-Box Midfielder',
      defaultOopRole: 'Screening Central Midfielder',
      flank: 'L',
      x: 33,
      y: 45,
    },
    {
      slotId: 'WBL',
      label: 'LWB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Wing-Back',
      defaultOopRole: 'Holding Wing-Back',
      flank: 'L',
      x: 13,
      y: 52,
    },
    {
      slotId: 'STR',
      label: 'RST',
      positionGroup: 'Striker',
      defaultIpRole: 'Channel Forward',
      defaultOopRole: 'Central Outlet Centre Forward',
      flank: 'R',
      x: 64,
      y: 16,
    },
    {
      slotId: 'STL',
      label: 'LST',
      positionGroup: 'Striker',
      defaultIpRole: 'Deep-Lying Forward',
      defaultOopRole: 'Tracking Centre Forward',
      flank: 'L',
      x: 36,
      y: 16,
    },
  ],
  '3-4-3': [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      defaultIpRole: 'Ball-Playing Goalkeeper',
      defaultOopRole: 'Sweeper Keeper',
      flank: 'C',
      x: 50,
      y: 90,
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Wide Centre-Back',
      defaultOopRole: 'Covering Wide Centre-Back',
      flank: 'R',
      x: 77,
      y: 76,
    },
    {
      slotId: 'DC',
      label: 'CCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Ball-Playing Centre-Back',
      defaultOopRole: 'Stopping Centre-Back',
      flank: 'C',
      x: 50,
      y: 79,
    },
    {
      slotId: 'DCL',
      label: 'LCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Wide Centre-Back',
      defaultOopRole: 'Covering Wide Centre-Back',
      flank: 'L',
      x: 23,
      y: 76,
    },
    {
      slotId: 'WBR',
      label: 'RWB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Wing-Back',
      defaultOopRole: 'Holding Wing-Back',
      flank: 'R',
      x: 87,
      y: 52,
    },
    {
      slotId: 'MCR',
      label: 'RCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Midfield Playmaker',
      defaultOopRole: 'Screening Central Midfielder',
      flank: 'C',
      x: 63,
      y: 54,
    },
    {
      slotId: 'MCL',
      label: 'LCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Box-to-Box Midfielder',
      defaultOopRole: 'Pressing Central Midfielder',
      flank: 'C',
      x: 37,
      y: 54,
    },
    {
      slotId: 'WBL',
      label: 'LWB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Wing-Back',
      defaultOopRole: 'Holding Wing-Back',
      flank: 'L',
      x: 13,
      y: 52,
    },
    {
      slotId: 'AMR',
      label: 'RW',
      positionGroup: 'Wide Midfielder / Winger',
      defaultIpRole: 'Winger',
      defaultOopRole: 'Tracking Winger',
      flank: 'R',
      x: 84,
      y: 27,
    },
    {
      slotId: 'AML',
      label: 'LW',
      positionGroup: 'Wide Midfielder / Winger',
      defaultIpRole: 'Inside Forward',
      defaultOopRole: 'Tracking Winger',
      flank: 'L',
      x: 16,
      y: 27,
    },
    {
      slotId: 'ST',
      label: 'ST',
      positionGroup: 'Striker',
      defaultIpRole: 'Channel Forward',
      defaultOopRole: 'Central Outlet Centre Forward',
      flank: 'C',
      x: 50,
      y: 13,
    },
  ],
  '4-4-2 Diamond Narrow': [
    {
      slotId: 'GK',
      label: 'GK',
      positionGroup: 'Goalkeeper',
      defaultIpRole: 'No-Nonsense Goalkeeper',
      defaultOopRole: 'Line-Holding Keeper',
      flank: 'C',
      x: 50,
      y: 90,
    },
    {
      slotId: 'DR',
      label: 'RB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Wing-Back',
      defaultOopRole: 'Holding Full-Back',
      flank: 'R',
      x: 87,
      y: 74,
    },
    {
      slotId: 'DCR',
      label: 'RCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Ball-Playing Centre-Back',
      defaultOopRole: 'Covering Centre-Back',
      flank: 'C',
      x: 63,
      y: 78,
    },
    {
      slotId: 'DCL',
      label: 'LCB',
      positionGroup: 'Centre-Back',
      defaultIpRole: 'Centre-Back',
      defaultOopRole: 'Stopping Centre-Back',
      flank: 'C',
      x: 37,
      y: 78,
    },
    {
      slotId: 'DL',
      label: 'LB',
      positionGroup: 'Full-Back / Wing-Back',
      defaultIpRole: 'Wing-Back',
      defaultOopRole: 'Holding Full-Back',
      flank: 'L',
      x: 13,
      y: 74,
    },
    {
      slotId: 'DM',
      label: 'DM',
      positionGroup: 'Defensive Midfielder',
      defaultIpRole: 'Defensive Midfielder',
      defaultOopRole: 'Screening Defensive Midfielder',
      flank: 'C',
      x: 50,
      y: 61,
    },
    {
      slotId: 'MCR',
      label: 'RCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Box-to-Box Midfielder',
      defaultOopRole: 'Pressing Central Midfielder',
      flank: 'R',
      x: 68,
      y: 47,
    },
    {
      slotId: 'MCL',
      label: 'LCM',
      positionGroup: 'Central Midfielder',
      defaultIpRole: 'Midfield Playmaker',
      defaultOopRole: 'Screening Central Midfielder',
      flank: 'L',
      x: 32,
      y: 47,
    },
    {
      slotId: 'AMC',
      label: 'AM',
      positionGroup: 'Attacking Midfielder',
      defaultIpRole: 'Advanced Playmaker',
      defaultOopRole: 'Tracking Attacking Midfielder',
      flank: 'C',
      x: 50,
      y: 32,
    },
    {
      slotId: 'STR',
      label: 'RST',
      positionGroup: 'Striker',
      defaultIpRole: 'Channel Forward',
      defaultOopRole: 'Central Outlet Centre Forward',
      flank: 'R',
      x: 64,
      y: 16,
    },
    {
      slotId: 'STL',
      label: 'LST',
      positionGroup: 'Striker',
      defaultIpRole: 'Deep-Lying Forward',
      defaultOopRole: 'Tracking Centre Forward',
      flank: 'L',
      x: 36,
      y: 16,
    },
  ],
};

export interface CustomSlotOverride {
  slotId: string;
  ipRole?: string;
  oopRole?: string;
  playerId?: string | null;
}

/**
 * Extracts only the role-related fields (`slotId`, `ipRole`, `oopRole`) that
 * `solveBestXi` consumes, ignoring `playerId` overrides.
 */
export function extractRoleOnlyCustomSlots(
  customSlots?: readonly CustomSlotOverride[],
): CustomSlotOverride[] {
  if (!customSlots || customSlots.length === 0) return [];
  const result: CustomSlotOverride[] = [];
  for (const slot of customSlots) {
    if (slot.ipRole || slot.oopRole) {
      result.push({
        slotId: slot.slotId,
        ...(slot.ipRole ? { ipRole: slot.ipRole } : {}),
        ...(slot.oopRole ? { oopRole: slot.oopRole } : {}),
      });
    }
  }
  return result;
}

/**
 * Builds a canonical cache key for the role-only projection of `customSlots`.
 * Changes when `ipRole`, `oopRole`, or slot order changes, and stays stable
 * across `playerId`-only edits.
 */
export function buildRoleOnlyCustomSlotsKey(customSlots?: readonly CustomSlotOverride[]): string {
  const roleOnly = extractRoleOnlyCustomSlots(customSlots);
  if (roleOnly.length === 0) return '';
  return JSON.stringify(roleOnly);
}

/**
 * Reconstructs a role-only `CustomSlotOverride[]` array from a key produced by
 * `buildRoleOnlyCustomSlotsKey`.
 */
export function parseRoleOnlyCustomSlotsKey(key: string): CustomSlotOverride[] {
  if (!key) return [];
  return JSON.parse(key) as CustomSlotOverride[];
}

export interface BestXiSolverOptions {
  shape?: FormationPresetKey;
  customSlots?: CustomSlotOverride[];
  excludeInjured?: boolean;
  excludeSuspended?: boolean;
  excludeTrialists?: boolean;
  activeSuspensions?: ActiveSuspensionRecord[];
  /** Optional next fixture competition name (e.g. "Eerste Nationale VV") so cup-only bans do not exclude players from league matches */
  nextCompetitionName?: string | null;
  minCondition?: number;
  /** Longer-term Match Sharpness floor (0-100) for readiness filtering */
  minSharpness?: number;
  excludePlayerIds?: string[];
  /** Whether to solve the rotated B-Team after the Starting XI (default true). */
  includeBTeam?: boolean;
  /** Optional per-role custom visible attribute weight overrides (R717). */
  customRoleWeights?: RoleWeightOverridesMap | null;
}

export interface SolvedSlot {
  slotId: string;
  label: string;
  positionGroup: string;
  flank: 'L' | 'C' | 'R';
  x: number;
  y: number;
  ipRole: string;
  oopRole: string;
  player: PlayerRecord | null;
  ipFitPct: number;
  oopFitPct: number;
  combinedFitPct: number;
  isNaturalPosition: boolean;
  warnings: string[];
}

export interface ExcludedPlayerInfo {
  player: PlayerRecord;
  reasons: string[];
}

export interface BestXiResult {
  shape: FormationPresetKey;
  startingXI: SolvedSlot[];
  rotatedBTeam: SolvedSlot[];
  excludedPlayers: ExcludedPlayerInfo[];
  averageFitPct: number;
}

const IP_ROLE_MAP = new Map<string, Fm27RoleItem>(
  IN_POSSESSION_ROLES.map((r) => [r.name.toLowerCase(), r]),
);

const OOP_ROLE_MAP = new Map<string, Fm27RoleItem>(
  OUT_OF_POSSESSION_ROLES.map((r) => [r.name.toLowerCase(), r]),
);

export function findIpRole(name: string, fallbackPositionGroup?: string): Fm27RoleItem {
  const found = IP_ROLE_MAP.get((name || '').trim().toLowerCase());
  if (found) return found;
  if (fallbackPositionGroup) {
    const byGroup = IN_POSSESSION_ROLES.find(
      (r) => r.positionGroup.toLowerCase() === fallbackPositionGroup.toLowerCase(),
    );
    if (byGroup) return byGroup;
  }
  return IN_POSSESSION_ROLES[0];
}

export function findOopRole(name: string, fallbackPositionGroup?: string): Fm27RoleItem {
  const found = OOP_ROLE_MAP.get((name || '').trim().toLowerCase());
  if (found) return found;
  if (fallbackPositionGroup) {
    const byGroup = OUT_OF_POSSESSION_ROLES.find(
      (r) => r.positionGroup.toLowerCase() === fallbackPositionGroup.toLowerCase(),
    );
    if (byGroup) return byGroup;
  }
  return OUT_OF_POSSESSION_ROLES[0];
}

const FLANK_KEYS_FB_L: readonly string[] = ['DL', 'WBL'];
const FLANK_KEYS_FB_R: readonly string[] = ['DR', 'WBR'];
const FLANK_KEYS_WING_L: readonly string[] = ['AML', 'ML'];
const FLANK_KEYS_WING_R: readonly string[] = ['AMR', 'MR'];

function maxOfUpperMap(upper: ReadonlyMap<string, number>, keys: readonly string[]): number | null {
  let best: number | null = null;
  for (let i = 0; i < keys.length; i++) {
    const val = upper.get(keys[i]);
    if (typeof val === 'number' && Number.isFinite(val) && (best === null || val > best)) {
      best = val;
    }
  }
  return best;
}

function getFlankAwareFamiliarity(
  player: PlayerRecord,
  positionGroup: string,
  flank?: 'L' | 'C' | 'R',
  indexedRatings?: ReadonlyMap<string, number> | null,
): number | null {
  const upper =
    indexedRatings !== undefined
      ? indexedRatings
      : indexPositionRatingsUpper(player.positionRatings);
  const grp = (positionGroup || '').toUpperCase();

  if (upper !== null && upper.size > 0) {
    if (grp.includes('FULL-BACK') || grp.includes('WING-BACK')) {
      if (flank === 'L') {
        const res = maxOfUpperMap(upper, FLANK_KEYS_FB_L);
        if (res !== null) return res;
      }
      if (flank === 'R') {
        const res = maxOfUpperMap(upper, FLANK_KEYS_FB_R);
        if (res !== null) return res;
      }
    }
    if (grp.includes('WIDE MIDFIELDER') || grp.includes('WINGER')) {
      if (flank === 'L') {
        const res = maxOfUpperMap(upper, FLANK_KEYS_WING_L);
        if (res !== null) return res;
      }
      if (flank === 'R') {
        const res = maxOfUpperMap(upper, FLANK_KEYS_WING_R);
        if (res !== null) return res;
      }
    }
  }

  return getRolePositionFamiliarity(player, positionGroup, flank, upper);
}

function isNaturalForPositionGroup(
  player: PlayerRecord,
  positionGroup: string,
  flank?: 'L' | 'C' | 'R',
  indexedRatings?: ReadonlyMap<string, number> | null,
): boolean {
  const fam = getFlankAwareFamiliarity(player, positionGroup, flank, indexedRatings);
  if (fam !== null) return fam >= 15;
  return doesPlayerMatchRolePositionGroup(
    player.position,
    player.secondaryPositions,
    positionGroup,
    undefined,
    flank,
  );
}

export interface SuspensionLookup {
  byUid: Map<number, ActiveSuspensionRecord>;
  byNameLower: Map<string, ActiveSuspensionRecord>;
  nextCompetitionName?: string | null;
}

export function buildSuspensionLookup(
  players: PlayerRecord[],
  activeSuspensions: ActiveSuspensionRecord[] = [],
  nextCompetitionName?: string | null,
): SuspensionLookup {
  const byUid = new Map<number, ActiveSuspensionRecord>();
  const byNameLower = new Map<string, ActiveSuspensionRecord>();

  const combined = [...activeSuspensions, ...players.flatMap((p) => p.activeSuspensions || [])];

  for (const ban of combined) {
    if (!isSuspensionActiveForCompetition(ban, nextCompetitionName)) continue;
    if (ban.playerUid && ban.playerUid > 0) {
      byUid.set(ban.playerUid, ban);
    }
    if (ban.playerName) {
      byNameLower.set(ban.playerName.trim().toLowerCase(), ban);
    }
  }

  return { byUid, byNameLower, nextCompetitionName };
}

export function getPlayerSuspension(
  player: PlayerRecord,
  lookup: SuspensionLookup,
): ActiveSuspensionRecord | undefined {
  if (player.uid && lookup.byUid.has(player.uid)) {
    return lookup.byUid.get(player.uid);
  }
  const byName = lookup.byNameLower.get(player.name.trim().toLowerCase());
  if (byName) return byName;
  return player.activeSuspensions?.find((b) =>
    isSuspensionActiveForCompetition(b, lookup.nextCompetitionName),
  );
}

export interface BuildSlotWarningsOptions {
  suspensionLookup?: SuspensionLookup;
  isSurplus?: boolean;
}

/**
 * Computes canonical lineup slot warnings (natural position, injury, surplus,
 * suspension, low match sharpness, and injury-proneness) for a resolved player.
 */
export function buildSlotWarnings(
  player: PlayerRecord,
  slotLabel: string,
  isNaturalPosition: boolean,
  options: BuildSlotWarningsOptions = {},
): string[] {
  const warnings: string[] = [];
  if (!isNaturalPosition) {
    warnings.push(`Out of natural position (${player.position} in ${slotLabel})`);
  }
  if (player.status === 'Injured') {
    warnings.push('Player is currently injured');
  }
  const surplus = options.isSurplus ?? isSurplusPlayer(player);
  if (surplus) {
    warnings.push('Marked Surplus To Requirements (Transfer Listed)');
  }
  const ban = options.suspensionLookup
    ? getPlayerSuspension(player, options.suspensionLookup)
    : undefined;
  if (ban) {
    warnings.push(`Suspended (${ban.matchesRemaining}m · ${ban.competitionName})`);
  }
  const durability = computeDurabilityProfile(player);
  if (durability.sharpness !== null && durability.sharpness < 65) {
    warnings.push(`Low match sharpness (${durability.sharpness}%)`);
  }
  if (durability.isInjuryProne) {
    warnings.push('Injury-Prone — manage double-gameweek load');
  }
  return warnings;
}

interface SlotScore {
  ipFitPct: number;
  oopFitPct: number;
  combinedFitPct: number;
  selectionScore: number;
  isNaturalPosition: boolean;
}

interface IndexedPlayerMeta {
  readonly upperRatings: ReadonlyMap<string, number> | null;
  readonly isGk: boolean;
  readonly isSurplus: boolean;
}

interface ResolvedSlotTemplate extends FormationSlotTemplate {
  readonly ipRole: string;
  readonly oopRole: string;
  readonly ipRoleItem: Fm27RoleItem;
  readonly oopRoleItem: Fm27RoleItem;
  readonly scoreCache: Map<PlayerRecord, SlotScore>;
  readonly naturalCache: Map<PlayerRecord, boolean>;
  readonly competentCache: Map<PlayerRecord, boolean>;
}

interface SolveContext {
  readonly playerMeta: Map<PlayerRecord, IndexedPlayerMeta>;
  readonly customRoleWeights?: RoleWeightOverridesMap | null;
}

function buildIndexedPlayerMeta(player: PlayerRecord): IndexedPlayerMeta {
  const upperRatings = indexPositionRatingsUpper(player.positionRatings);
  const isGk = resolveIsGoalkeeperFromIndexedRatings(player.position, upperRatings);

  return {
    upperRatings,
    isGk,
    isSurplus: isSurplusPlayer(player),
  };
}

function evaluatePlayerForSlotCore(
  player: PlayerRecord,
  positionGroup: string,
  ipRole: Fm27RoleItem,
  oopRole: Fm27RoleItem,
  flank: 'L' | 'C' | 'R' | undefined,
  indexedRatings: ReadonlyMap<string, number> | null,
  surplus: boolean,
  isGoalkeeper: boolean,
  customRoleWeights?: RoleWeightOverridesMap | null,
): SlotScore {
  const slotContext = {
    positionGroup,
    flank,
    indexedPositionRatings: indexedRatings,
    isGoalkeeper,
    customRoleWeights,
  };
  const ipFitPct = scorePlayerForFm27Role(player, ipRole, slotContext) ?? 0;
  const oopFitPct = scorePlayerForFm27Role(player, oopRole, slotContext) ?? 0;
  const fam = getFlankAwareFamiliarity(player, positionGroup, flank, indexedRatings);
  const isNaturalPosition =
    fam !== null
      ? fam >= 15
      : doesPlayerMatchRolePositionGroup(
          player.position,
          player.secondaryPositions,
          positionGroup,
          undefined,
          flank,
        );
  const rawCombined = Math.round(ipFitPct * 0.55 + oopFitPct * 0.45);
  const combinedFitPct = isNaturalPosition
    ? rawCombined
    : Math.max(1, Math.round(rawCombined * 0.72));

  // Weighted selection score blends role attribute fit (58%), star ability (42%),
  // and an exact-natural familiarity bonus (18-20/20 on exact flank edges accomplished 15-17/20).
  // Players explicitly marked Surplus To Requirements are heavily deprioritized so they never
  // take Starting XI or B-Team/bench slots ahead of active first-team or youth options.
  const abilityNorm = Math.min(100, Math.max(0, ((player.ability || 2.5) / 5) * 100));
  const exactNaturalBonus =
    fam !== null ? (fam >= 18 ? 6 : fam >= 15 ? 0 : -20) : isNaturalPosition ? 4 : -20;
  const surplusPenalty = surplus ? -22 : 0;
  const selectionScore = Math.round(
    combinedFitPct * 0.58 + abilityNorm * 0.42 + exactNaturalBonus + surplusPenalty,
  );

  return { ipFitPct, oopFitPct, combinedFitPct, selectionScore, isNaturalPosition };
}

export interface ResolvedSlotEvaluationContext {
  readonly positionGroup: string;
  readonly ipRole: Fm27RoleItem;
  readonly oopRole: Fm27RoleItem;
  readonly flank?: 'L' | 'C' | 'R';
}

export interface NaturalPositionCandidate {
  readonly primaryPosition?: string | null;
  readonly secondaryPositions?: readonly string[];
  readonly positionRatings?: Record<string, number> | null;
  readonly classifiedPrimarySlot?: string;
}

export function resolveSlotEvaluationContext(
  positionGroup: string,
  ipRoleName: string,
  oopRoleName: string,
  flank?: 'L' | 'C' | 'R',
): ResolvedSlotEvaluationContext {
  return {
    positionGroup,
    ipRole: findIpRole(ipRoleName, positionGroup),
    oopRole: findOopRole(oopRoleName, positionGroup),
    flank,
  };
}

/**
 * Evaluates a candidate's natural-position compatibility for a pitch slot before
 * allocating a full PlayerRecord (R752). Mirrors buildScoutTargetPlayerRecord's
 * rating-20 fallback for the classified primaryPosition so partial positionRatings
 * never produce false negatives. Returns the indexed upper-case ratings map when
 * natural (for reuse in evaluatePlayerForResolvedSlot), or null when non-natural.
 */
export function resolveNaturalPositionRatingsForSlot(
  candidate: NaturalPositionCandidate,
  positionGroup: string,
  flank?: 'L' | 'C' | 'R',
): ReadonlyMap<string, number> | null {
  const exactSlot =
    candidate.classifiedPrimarySlot ??
    normalizeCanonicalPositionCode(candidate.primaryPosition || '') ??
    'MC';
  const slotKey = exactSlot === 'STC' ? 'ST' : exactSlot;
  const rawRatings = candidate.positionRatings;
  const needsSlotFallback = !rawRatings || typeof rawRatings[slotKey] !== 'number';
  const needsStcFallback =
    (exactSlot === 'STC' || exactSlot === 'ST') &&
    (!rawRatings || typeof rawRatings.STC !== 'number');

  let upper: ReadonlyMap<string, number>;
  const existing = rawRatings ? indexPositionRatingsUpper(rawRatings) : null;
  if (!needsSlotFallback && !needsStcFallback && existing) {
    upper = existing;
  } else {
    const merged = new Map<string, number>(existing ?? undefined);
    if (needsSlotFallback) {
      merged.set(slotKey, 20);
    }
    if (needsStcFallback) {
      merged.set('STC', 20);
    }
    upper = merged;
  }

  const position = candidate.primaryPosition || 'MC';
  const secondaryPositions = candidate.secondaryPositions
    ? [...candidate.secondaryPositions]
    : undefined;
  const fam = getFlankAwareFamiliarity(
    { position, secondaryPositions, positionRatings: rawRatings } as PlayerRecord,
    positionGroup,
    flank,
    upper,
  );
  const isNatural =
    fam !== null
      ? fam >= 15
      : doesPlayerMatchRolePositionGroup(
          position,
          secondaryPositions,
          positionGroup,
          undefined,
          flank,
        );

  return isNatural ? upper : null;
}

export function isNaturalPositionCandidateForSlot(
  candidate: NaturalPositionCandidate,
  positionGroup: string,
  flank?: 'L' | 'C' | 'R',
): boolean {
  return resolveNaturalPositionRatingsForSlot(candidate, positionGroup, flank) !== null;
}

export function evaluatePlayerForResolvedSlot(
  player: PlayerRecord,
  resolvedSlot: ResolvedSlotEvaluationContext,
  customRoleWeights?: RoleWeightOverridesMap | null,
  preIndexedRatings?: ReadonlyMap<string, number> | null,
): SlotScore {
  const upperRatings =
    preIndexedRatings !== undefined
      ? preIndexedRatings
      : indexPositionRatingsUpper(player.positionRatings);
  const isGk = resolveIsGoalkeeperFromIndexedRatings(player.position, upperRatings);
  return evaluatePlayerForSlotCore(
    player,
    resolvedSlot.positionGroup,
    resolvedSlot.ipRole,
    resolvedSlot.oopRole,
    resolvedSlot.flank,
    upperRatings,
    isSurplusPlayer(player),
    isGk,
    customRoleWeights,
  );
}

export function evaluatePlayerForSlot(
  player: PlayerRecord,
  positionGroup: string,
  ipRoleName: string,
  oopRoleName: string,
  flank?: 'L' | 'C' | 'R',
  customRoleWeights?: RoleWeightOverridesMap | null,
): SlotScore {
  return evaluatePlayerForResolvedSlot(
    player,
    resolveSlotEvaluationContext(positionGroup, ipRoleName, oopRoleName, flank),
    customRoleWeights,
  );
}

function solveSingleLineup(
  eligiblePlayers: PlayerRecord[],
  templates: ResolvedSlotTemplate[],
  suspensionLookup: {
    byUid: Map<number, ActiveSuspensionRecord>;
    byNameLower: Map<string, ActiveSuspensionRecord>;
    nextCompetitionName?: string | null;
  },
  ctx: SolveContext,
): SolvedSlot[] {
  const usedIds = new Set<string>();
  const assigned = new Map<string, PlayerRecord | null>();

  const getMeta = (p: PlayerRecord): IndexedPlayerMeta => {
    let meta = ctx.playerMeta.get(p);
    if (!meta) {
      meta = buildIndexedPlayerMeta(p);
      ctx.playerMeta.set(p, meta);
    }
    return meta;
  };

  const getNaturalForSlot = (p: PlayerRecord, slot: ResolvedSlotTemplate): boolean => {
    const cached = slot.naturalCache.get(p);
    if (cached !== undefined) return cached;
    const isNat = isNaturalForPositionGroup(
      p,
      slot.positionGroup,
      slot.flank,
      getMeta(p).upperRatings,
    );
    slot.naturalCache.set(p, isNat);
    return isNat;
  };

  const getSlotScore = (p: PlayerRecord, slot: ResolvedSlotTemplate): SlotScore => {
    const cached = slot.scoreCache.get(p);
    if (cached !== undefined) return cached;
    const meta = getMeta(p);
    const score = evaluatePlayerForSlotCore(
      p,
      slot.positionGroup,
      slot.ipRoleItem,
      slot.oopRoleItem,
      slot.flank,
      meta.upperRatings,
      meta.isSurplus,
      meta.isGk,
      ctx.customRoleWeights,
    );
    slot.scoreCache.set(p, score);
    if (!slot.naturalCache.has(p)) {
      slot.naturalCache.set(p, score.isNaturalPosition);
    }
    return score;
  };

  const getCompetentForSlot = (p: PlayerRecord, slot: ResolvedSlotTemplate): boolean => {
    const cached = slot.competentCache.get(p);
    if (cached !== undefined) return cached;
    let competent = getNaturalForSlot(p, slot);
    if (!competent) {
      const fam = getRolePositionFamiliarity(
        p,
        slot.positionGroup,
        undefined,
        getMeta(p).upperRatings,
      );
      competent = fam !== null && fam >= 10;
    }
    slot.competentCache.set(p, competent);
    return competent;
  };

  const gkPool: PlayerRecord[] = [];
  const outfieldPool: PlayerRecord[] = [];
  for (let i = 0; i < eligiblePlayers.length; i++) {
    const p = eligiblePlayers[i];
    if (getMeta(p).isGk) {
      gkPool.push(p);
    } else {
      outfieldPool.push(p);
    }
  }

  // Precompute natural candidate counts and peak natural familiarity per slot once so the sort comparator runs in O(1)
  const naturalCountBySlotId = new Map<string, number>();
  const maxNaturalFamBySlotId = new Map<string, number>();
  for (let i = 0; i < templates.length; i++) {
    const tpl = templates[i];
    if (tpl.positionGroup === 'Goalkeeper') continue;
    let count = 0;
    let maxFam = 0;
    for (let j = 0; j < outfieldPool.length; j++) {
      const p = outfieldPool[j];
      if (getNaturalForSlot(p, tpl)) {
        count++;
        const fam =
          getFlankAwareFamiliarity(p, tpl.positionGroup, tpl.flank, getMeta(p).upperRatings) ?? 15;
        if (fam > maxFam) maxFam = fam;
      }
    }
    naturalCountBySlotId.set(tpl.slotId, count);
    maxNaturalFamBySlotId.set(tpl.slotId, maxFam);
  }

  // Order slots by scarcity: GK first, then slots with fewest natural candidates (> 0 before 0),
  // breaking ties by highest natural familiarity so primary 20/20 slots pick before secondary 18/20 slots
  const orderedTemplates = [...templates].sort((a, b) => {
    const aIsGk = a.positionGroup === 'Goalkeeper';
    const bIsGk = b.positionGroup === 'Goalkeeper';
    if (aIsGk !== bIsGk) return aIsGk ? -1 : 1;

    const aNatCount = naturalCountBySlotId.get(a.slotId) ?? 0;
    const bNatCount = naturalCountBySlotId.get(b.slotId) ?? 0;
    const aHasNatural = aNatCount > 0;
    const bHasNatural = bNatCount > 0;
    if (aHasNatural !== bHasNatural) return aHasNatural ? -1 : 1;
    if (aNatCount !== bNatCount) return aNatCount - bNatCount;
    const aMaxFam = maxNaturalFamBySlotId.get(a.slotId) ?? 0;
    const bMaxFam = maxNaturalFamBySlotId.get(b.slotId) ?? 0;
    if (aMaxFam !== bMaxFam) return bMaxFam - aMaxFam;
    return a.slotId.localeCompare(b.slotId);
  });

  for (const slot of orderedTemplates) {
    const isGkSlot = slot.positionGroup === 'Goalkeeper';
    let candidates: PlayerRecord[];

    if (isGkSlot) {
      // Never place an outfielder in GK unless zero GKs are available
      const availableGks = gkPool.filter((p) => !usedIds.has(p.id));
      candidates =
        availableGks.length > 0 ? availableGks : outfieldPool.filter((p) => !usedIds.has(p.id));
    } else {
      // Never place a GK in an outfield slot unless zero outfielders remain.
      // Tier 1: strict flank-aware natural/accomplished familiarity (>= 15/20)
      // Tier 2: competent familiarity (>= 10/20) in the same position group
      // Tier 3: adjacent defensive/midfield cover (never put a pure striker/winger at CB/DM/FB when defenders/DMs exist)
      const availableOutfield = outfieldPool.filter((p) => !usedIds.has(p.id));
      const naturalOutfield = availableOutfield.filter((p) => getNaturalForSlot(p, slot));
      if (naturalOutfield.length > 0) {
        candidates = naturalOutfield;
      } else {
        const competentOutfield = availableOutfield.filter((p) => {
          const fam = getRolePositionFamiliarity(
            p,
            slot.positionGroup,
            undefined,
            getMeta(p).upperRatings,
          );
          return fam !== null && fam >= 10;
        });
        if (competentOutfield.length > 0) {
          candidates = competentOutfield;
        } else {
          const adjacentGroups: string[] =
            slot.positionGroup === 'Centre-Back'
              ? ['Full-Back / Wing-Back', 'Defensive Midfielder']
              : slot.positionGroup === 'Full-Back / Wing-Back'
                ? ['Centre-Back', 'Defensive Midfielder', 'Wide Midfielder / Winger']
                : slot.positionGroup === 'Defensive Midfielder'
                  ? ['Central Midfielder', 'Centre-Back']
                  : slot.positionGroup === 'Central Midfielder'
                    ? ['Defensive Midfielder', 'Attacking Midfielder']
                    : slot.positionGroup === 'Attacking Midfielder'
                      ? ['Central Midfielder', 'Wide Midfielder / Winger', 'Striker']
                      : slot.positionGroup === 'Wide Midfielder / Winger'
                        ? ['Attacking Midfielder', 'Striker', 'Full-Back / Wing-Back']
                        : ['Attacking Midfielder', 'Wide Midfielder / Winger'];

          const adjacentOutfield = availableOutfield.filter((p) => {
            const upper = getMeta(p).upperRatings;
            return adjacentGroups.some((grp) =>
              isNaturalForPositionGroup(p, grp, undefined, upper),
            );
          });

          candidates =
            adjacentOutfield.length > 0
              ? adjacentOutfield
              : availableOutfield.length > 0
                ? availableOutfield
                : gkPool.filter((p) => !usedIds.has(p.id));
        }
      }
    }

    if (candidates.length === 0) {
      assigned.set(slot.slotId, null);
      continue;
    }

    // Surplus & Promoted Youth Law: never start/pick a Surplus player when active cover exists in the same tier
    const nonSurplusCandidates = candidates.filter((p) => !getMeta(p).isSurplus);
    const effectiveCandidates = nonSurplusCandidates.length > 0 ? nonSurplusCandidates : candidates;

    const ranked = effectiveCandidates
      .map((player) => ({
        player,
        score: getSlotScore(player, slot),
      }))
      .sort((a, b) => {
        if (a.score.isNaturalPosition !== b.score.isNaturalPosition) {
          return a.score.isNaturalPosition ? -1 : 1;
        }
        if (b.score.selectionScore !== a.score.selectionScore) {
          return b.score.selectionScore - a.score.selectionScore;
        }
        if (b.score.combinedFitPct !== a.score.combinedFitPct) {
          return b.score.combinedFitPct - a.score.combinedFitPct;
        }
        if (b.player.ability !== a.player.ability) {
          return b.player.ability - a.player.ability;
        }
        const aSharp = a.player.sharpness ?? 80;
        const bSharp = b.player.sharpness ?? 80;
        if (bSharp !== aSharp) return bSharp - aSharp;
        return a.player.id.localeCompare(b.player.id);
      });

    const winner = ranked[0].player;
    usedIds.add(winner.id);
    assigned.set(slot.slotId, winner);
  }

  // Pairwise swap improvement pass for outfield slots (never degrading natural or competent position count)
  const outfieldTemplates = templates.filter((t) => t.positionGroup !== 'Goalkeeper');
  let improved = true;
  let guard = 0;
  while (improved && guard < 20) {
    improved = false;
    guard++;
    for (let i = 0; i < outfieldTemplates.length; i++) {
      for (let j = i + 1; j < outfieldTemplates.length; j++) {
        const sA = outfieldTemplates[i];
        const sB = outfieldTemplates[j];
        const pA = assigned.get(sA.slotId);
        const pB = assigned.get(sB.slotId);
        if (!pA || !pB) continue;

        const curA = getSlotScore(pA, sA);
        const curB = getSlotScore(pB, sB);
        const swpA = getSlotScore(pB, sA);
        const swpB = getSlotScore(pA, sB);

        const currentNaturalCount =
          (curA.isNaturalPosition ? 1 : 0) + (curB.isNaturalPosition ? 1 : 0);
        const swappedNaturalCount =
          (swpA.isNaturalPosition ? 1 : 0) + (swpB.isNaturalPosition ? 1 : 0);

        if (swappedNaturalCount < currentNaturalCount) {
          continue;
        }

        const currentCompetentCount =
          (getCompetentForSlot(pA, sA) ? 1 : 0) + (getCompetentForSlot(pB, sB) ? 1 : 0);
        const swappedCompetentCount =
          (getCompetentForSlot(pB, sA) ? 1 : 0) + (getCompetentForSlot(pA, sB) ? 1 : 0);

        if (
          swappedNaturalCount === currentNaturalCount &&
          swappedCompetentCount < currentCompetentCount
        ) {
          continue;
        }

        const currentSum = curA.selectionScore + curB.selectionScore;
        const swappedSum = swpA.selectionScore + swpB.selectionScore;

        if (
          swappedNaturalCount > currentNaturalCount ||
          (swappedNaturalCount === currentNaturalCount &&
            swappedCompetentCount > currentCompetentCount) ||
          swappedSum > currentSum
        ) {
          assigned.set(sA.slotId, pB);
          assigned.set(sB.slotId, pA);
          improved = true;
        }
      }
    }
  }

  return templates.map((slot) => {
    const player = assigned.get(slot.slotId) ?? null;
    if (!player) {
      return {
        slotId: slot.slotId,
        label: slot.label,
        positionGroup: slot.positionGroup,
        flank: slot.flank,
        x: slot.x,
        y: slot.y,
        ipRole: slot.ipRole,
        oopRole: slot.oopRole,
        player: null,
        ipFitPct: 0,
        oopFitPct: 0,
        combinedFitPct: 0,
        isNaturalPosition: false,
        warnings: ['No eligible player available for this slot'],
      };
    }

    const score = getSlotScore(player, slot);
    const warnings = buildSlotWarnings(player, slot.label, score.isNaturalPosition, {
      suspensionLookup,
      isSurplus: getMeta(player).isSurplus,
    });

    return {
      slotId: slot.slotId,
      label: slot.label,
      positionGroup: slot.positionGroup,
      flank: slot.flank,
      x: slot.x,
      y: slot.y,
      ipRole: slot.ipRole,
      oopRole: slot.oopRole,
      player,
      ipFitPct: score.ipFitPct,
      oopFitPct: score.oopFitPct,
      combinedFitPct: score.combinedFitPct,
      isNaturalPosition: score.isNaturalPosition,
      warnings,
    };
  });
}

interface SharedSlotCachePool {
  scoreCaches: Map<string, Map<PlayerRecord, SlotScore>>;
  naturalCaches: Map<string, Map<PlayerRecord, boolean>>;
  competentCaches: Map<string, Map<PlayerRecord, boolean>>;
}

interface PreparedSquadSolveContext {
  suspensionLookup: ReturnType<typeof buildSuspensionLookup>;
  eligible: PlayerRecord[];
  excludedPlayers: ExcludedPlayerInfo[];
  solveContext: SolveContext;
  slotCaches: SharedSlotCachePool;
}

function getOrCreateCacheMap<V>(
  pool: Map<string, Map<PlayerRecord, V>>,
  key: string,
): Map<PlayerRecord, V> {
  let map = pool.get(key);
  if (!map) {
    map = new Map<PlayerRecord, V>();
    pool.set(key, map);
  }
  return map;
}

function prepareSquadSolveContext(
  players: PlayerRecord[],
  options: Omit<BestXiSolverOptions, 'shape' | 'customSlots' | 'includeBTeam'>,
): PreparedSquadSolveContext {
  const excludeInjured = options.excludeInjured ?? true;
  const excludeSuspended = options.excludeSuspended ?? true;
  const excludeTrialists = options.excludeTrialists ?? true;
  const minCondition = options.minCondition;
  const minSharpness = options.minSharpness;
  const excludeIds = new Set(options.excludePlayerIds || []);
  const suspensionLookup = buildSuspensionLookup(
    players,
    options.activeSuspensions || [],
    options.nextCompetitionName,
  );

  const eligible: PlayerRecord[] = [];
  const excludedPlayers: ExcludedPlayerInfo[] = [];

  for (const player of players) {
    const reasons: string[] = [];
    if (excludeIds.has(player.id)) {
      reasons.push('Manually excluded');
    }
    if (excludeTrialists && !isActiveClubPlayer(player)) {
      reasons.push('On trial');
    }
    if (excludeInjured && player.status === 'Injured') {
      reasons.push('Injured');
    }
    if (excludeSuspended && getPlayerSuspension(player, suspensionLookup)) {
      reasons.push('Suspended');
    }
    if (
      typeof minCondition === 'number' &&
      typeof player.condition === 'number' &&
      player.condition < minCondition
    ) {
      reasons.push(`Condition ${player.condition}% < ${minCondition}%`);
    }
    if (
      typeof minSharpness === 'number' &&
      typeof player.sharpness === 'number' &&
      player.sharpness < minSharpness
    ) {
      reasons.push(`Sharpness ${player.sharpness}% < ${minSharpness}%`);
    }

    if (reasons.length > 0) {
      excludedPlayers.push({ player, reasons });
    } else {
      eligible.push(player);
    }
  }

  const playerMeta = new Map<PlayerRecord, IndexedPlayerMeta>();
  for (let i = 0; i < eligible.length; i++) {
    const p = eligible[i];
    playerMeta.set(p, buildIndexedPlayerMeta(p));
  }

  return {
    suspensionLookup,
    eligible,
    excludedPlayers,
    solveContext: { playerMeta, customRoleWeights: options.customRoleWeights },
    slotCaches: {
      scoreCaches: new Map<string, Map<PlayerRecord, SlotScore>>(),
      naturalCaches: new Map<string, Map<PlayerRecord, boolean>>(),
      competentCaches: new Map<string, Map<PlayerRecord, boolean>>(),
    },
  };
}

function solveShapeWithPreparedContext(
  shape: FormationPresetKey,
  prepared: PreparedSquadSolveContext,
  customSlots: readonly CustomSlotOverride[] | undefined,
  includeBTeam: boolean,
): BestXiResult {
  const baseTemplates = FORMATION_PRESETS[shape] || FORMATION_PRESETS['4-3-3 DM Wide'];
  const customMap =
    customSlots && customSlots.length > 0 ? new Map(customSlots.map((c) => [c.slotId, c])) : null;

  const templates: ResolvedSlotTemplate[] = baseTemplates.map((tpl) => {
    const custom = customMap?.get(tpl.slotId);
    const ipRole = custom?.ipRole || tpl.defaultIpRole;
    const oopRole = custom?.oopRole || tpl.defaultOopRole;
    const scoreKey = `${tpl.positionGroup}|${ipRole}|${oopRole}|${tpl.flank}`;
    const posFlankKey = `${tpl.positionGroup}|${tpl.flank}`;
    return {
      ...tpl,
      ipRole,
      oopRole,
      ipRoleItem: findIpRole(ipRole, tpl.positionGroup),
      oopRoleItem: findOopRole(oopRole, tpl.positionGroup),
      scoreCache: getOrCreateCacheMap(prepared.slotCaches.scoreCaches, scoreKey),
      naturalCache: getOrCreateCacheMap(prepared.slotCaches.naturalCaches, posFlankKey),
      competentCache: getOrCreateCacheMap(prepared.slotCaches.competentCaches, posFlankKey),
    };
  });

  const startingXI = solveSingleLineup(
    prepared.eligible,
    templates,
    prepared.suspensionLookup,
    prepared.solveContext,
  );

  let rotatedBTeam: SolvedSlot[] = [];
  if (includeBTeam) {
    const xiIds = new Set(
      startingXI.map((s) => s.player?.id).filter((id): id is string => Boolean(id)),
    );
    const remainingForBTeam = prepared.eligible.filter((p) => !xiIds.has(p.id));
    rotatedBTeam = solveSingleLineup(
      remainingForBTeam,
      templates,
      prepared.suspensionLookup,
      prepared.solveContext,
    );
  }

  const filledSlots = startingXI.filter((s) => s.player !== null);
  const averageFitPct =
    filledSlots.length > 0
      ? Math.round(filledSlots.reduce((sum, s) => sum + s.combinedFitPct, 0) / filledSlots.length)
      : 0;

  return {
    shape,
    startingXI,
    rotatedBTeam,
    excludedPlayers: prepared.excludedPlayers,
    averageFitPct,
  };
}

/**
 * Solves multiple formation presets for the same squad while sharing suspension
 * lookup, eligible/excluded filtering, `IndexedPlayerMeta`, and per-slot caches
 * across all shapes.
 */
export function solveBestXiBatch(
  players: PlayerRecord[],
  shapes: readonly FormationPresetKey[],
  options: Omit<BestXiSolverOptions, 'shape' | 'customSlots'> = {},
): BestXiResult[] {
  if (shapes.length === 0) return [];
  const includeBTeam = options.includeBTeam ?? true;
  const prepared = prepareSquadSolveContext(players, options);
  return shapes.map((shape) =>
    solveShapeWithPreparedContext(shape, prepared, undefined, includeBTeam),
  );
}

/**
 * Deterministic positional role-fit Starting XI + rotated B-Team solver
 * using the gated scores in fm27RoleMatcher.ts.
 */
export function solveBestXi(
  players: PlayerRecord[],
  options: BestXiSolverOptions = {},
): BestXiResult {
  const shape: FormationPresetKey = options.shape || '4-3-3 DM Wide';
  const includeBTeam = options.includeBTeam ?? true;
  const prepared = prepareSquadSolveContext(players, options);
  return solveShapeWithPreparedContext(shape, prepared, options.customSlots, includeBTeam);
}

export interface ApplyCustomSlotOverridesOptions {
  customSlots?: readonly CustomSlotOverride[];
  excludeInjured?: boolean;
  excludeSuspended?: boolean;
  excludeTrialists?: boolean;
  activeSuspensions?: readonly ActiveSuspensionRecord[];
  nextCompetitionName?: string | null;
  customRoleWeights?: RoleWeightOverridesMap | null;
}

/**
 * Resolves manual `customSlots` player overrides on top of a solved `BestXiResult`
 * while enforcing unique starters, excluding ineligible players (injured, suspended,
 * trialists), re-filling displaced slots from remaining eligible players, and
 * recomputing `ipFitPct`, `oopFitPct`, `combinedFitPct`, warnings, and `averageFitPct`.
 */
export function applyCustomSlotOverrides(
  bestXi: BestXiResult,
  players: readonly PlayerRecord[],
  options: ApplyCustomSlotOverridesOptions = {},
): BestXiResult {
  const customSlots = options.customSlots;
  if (!customSlots || !customSlots.some((c) => Boolean(c.playerId))) {
    return bestXi;
  }

  const excludeInjured = options.excludeInjured ?? true;
  const excludeSuspended = options.excludeSuspended ?? true;
  const excludeTrialists = options.excludeTrialists ?? true;
  const playerList = [...players];
  const suspensionLookup = buildSuspensionLookup(
    playerList,
    options.activeSuspensions ? [...options.activeSuspensions] : [],
    options.nextCompetitionName,
  );

  const isPlayerEligible = (player: PlayerRecord): boolean => {
    if (excludeTrialists && !isActiveClubPlayer(player)) return false;
    if (excludeInjured && player.status === 'Injured') return false;
    if (excludeSuspended && getPlayerSuspension(player, suspensionLookup)) return false;
    return true;
  };

  const playersById = new Map(playerList.map((p) => [p.id, p]));
  const slotsById = new Map(bestXi.startingXI.map((s) => [s.slotId, s]));

  const lockedOverrides = new Map<
    string,
    { player: PlayerRecord; ipRole: string; oopRole: string }
  >();
  const lockedPlayerIds = new Set<string>();

  for (const override of customSlots) {
    if (!override?.playerId || lockedOverrides.has(override.slotId)) continue;
    const slot = slotsById.get(override.slotId);
    if (!slot) continue;
    const manualPlayer = playersById.get(override.playerId);
    if (!manualPlayer || !isPlayerEligible(manualPlayer) || lockedPlayerIds.has(manualPlayer.id)) {
      continue;
    }
    lockedPlayerIds.add(manualPlayer.id);
    lockedOverrides.set(slot.slotId, {
      player: manualPlayer,
      ipRole: override.ipRole || slot.ipRole,
      oopRole: override.oopRole || slot.oopRole,
    });
  }

  if (lockedOverrides.size === 0) {
    return bestXi;
  }

  const keptPlayerIds = new Set<string>();
  const displacedSlots: SolvedSlot[] = [];
  for (const slot of bestXi.startingXI) {
    if (lockedOverrides.has(slot.slotId)) continue;
    if (slot.player && !lockedPlayerIds.has(slot.player.id) && isPlayerEligible(slot.player)) {
      keptPlayerIds.add(slot.player.id);
    } else if (slot.player) {
      displacedSlots.push(slot);
    }
  }

  const buildTemplatesFromSlots = (slots: readonly SolvedSlot[]): ResolvedSlotTemplate[] =>
    slots.map((slot) => ({
      slotId: slot.slotId,
      label: slot.label,
      positionGroup: slot.positionGroup,
      flank: slot.flank,
      x: slot.x,
      y: slot.y,
      defaultIpRole: slot.ipRole,
      defaultOopRole: slot.oopRole,
      ipRole: slot.ipRole,
      oopRole: slot.oopRole,
      ipRoleItem: findIpRole(slot.ipRole, slot.positionGroup),
      oopRoleItem: findOopRole(slot.oopRole, slot.positionGroup),
      scoreCache: new Map<PlayerRecord, SlotScore>(),
      naturalCache: new Map<PlayerRecord, boolean>(),
      competentCache: new Map<PlayerRecord, boolean>(),
    }));

  const displacedBySlotId = new Map<string, SolvedSlot>();
  if (displacedSlots.length > 0) {
    const remainingEligible = playerList.filter(
      (p) => !lockedPlayerIds.has(p.id) && !keptPlayerIds.has(p.id) && isPlayerEligible(p),
    );
    const playerMeta = new Map<PlayerRecord, IndexedPlayerMeta>();
    for (const p of remainingEligible) {
      playerMeta.set(p, buildIndexedPlayerMeta(p));
    }
    const displacedTemplates = buildTemplatesFromSlots(displacedSlots);
    const refilled = solveSingleLineup(remainingEligible, displacedTemplates, suspensionLookup, {
      playerMeta,
      customRoleWeights: options.customRoleWeights,
    });
    for (const refilledSlot of refilled) {
      displacedBySlotId.set(refilledSlot.slotId, refilledSlot);
    }
  }

  const startingXI: SolvedSlot[] = bestXi.startingXI.map((slot) => {
    const locked = lockedOverrides.get(slot.slotId);
    if (locked) {
      const meta = buildIndexedPlayerMeta(locked.player);
      const ipRoleItem = findIpRole(locked.ipRole, slot.positionGroup);
      const oopRoleItem = findOopRole(locked.oopRole, slot.positionGroup);
      const score = evaluatePlayerForSlotCore(
        locked.player,
        slot.positionGroup,
        ipRoleItem,
        oopRoleItem,
        slot.flank,
        meta.upperRatings,
        meta.isSurplus,
        meta.isGk,
        options.customRoleWeights,
      );
      const warnings = buildSlotWarnings(locked.player, slot.label, score.isNaturalPosition, {
        suspensionLookup,
        isSurplus: meta.isSurplus,
      });
      return {
        ...slot,
        ipRole: locked.ipRole,
        oopRole: locked.oopRole,
        player: locked.player,
        ipFitPct: score.ipFitPct,
        oopFitPct: score.oopFitPct,
        combinedFitPct: score.combinedFitPct,
        isNaturalPosition: score.isNaturalPosition,
        warnings,
      };
    }

    const refilled = displacedBySlotId.get(slot.slotId);
    return refilled ?? slot;
  });

  const filledSlots = startingXI.filter((s) => s.player !== null);
  const averageFitPct =
    filledSlots.length > 0
      ? Math.round(filledSlots.reduce((sum, s) => sum + s.combinedFitPct, 0) / filledSlots.length)
      : 0;

  let rotatedBTeam = bestXi.rotatedBTeam;
  if (bestXi.rotatedBTeam.length > 0) {
    const startingXiIds = new Set(
      startingXI.map((s) => s.player?.id).filter((id): id is string => Boolean(id)),
    );
    const remainingForBTeam = playerList.filter(
      (p) => !startingXiIds.has(p.id) && isPlayerEligible(p),
    );
    const bTeamPlayerMeta = new Map<PlayerRecord, IndexedPlayerMeta>();
    for (const p of remainingForBTeam) {
      bTeamPlayerMeta.set(p, buildIndexedPlayerMeta(p));
    }
    const bTeamTemplates = buildTemplatesFromSlots(startingXI);
    rotatedBTeam = solveSingleLineup(remainingForBTeam, bTeamTemplates, suspensionLookup, {
      playerMeta: bTeamPlayerMeta,
    });
  }

  return {
    ...bestXi,
    startingXI,
    rotatedBTeam,
    averageFitPct,
  };
}

const SAVE_POS_TO_SLOT_IDS: Record<string, string[]> = {
  GK: ['GK'],
  DR: ['DR', 'WBR'],
  RB: ['DR', 'WBR'],
  WBR: ['WBR', 'DR'],
  DCR: ['DCR', 'DC'],
  RCB: ['DCR', 'DC'],
  DC: ['DC', 'DCR', 'DCL'],
  DCL: ['DCL', 'DC'],
  LCB: ['DCL', 'DC'],
  DL: ['DL', 'WBL'],
  LB: ['DL', 'WBL'],
  WBL: ['WBL', 'DL'],
  DM: ['DM', 'DMR', 'DML'],
  DMC: ['DM', 'DMR', 'DML'],
  DMR: ['DMR', 'DM'],
  DML: ['DML', 'DM'],
  MCR: ['MCR', 'MR'],
  RCM: ['MCR'],
  MC: ['MCR', 'MCL'],
  MCL: ['MCL', 'ML'],
  LCM: ['MCL'],
  MR: ['MR', 'AMR'],
  ML: ['ML', 'AML'],
  AMR: ['AMR', 'MR', 'AMCR'],
  RW: ['AMR'],
  AML: ['AML', 'ML', 'AMCL'],
  LW: ['AML'],
  AMC: ['AMC', 'AMCR', 'AMCL'],
  AMCR: ['AMCR', 'AMC'],
  AMCL: ['AMCL', 'AMC'],
  STC: ['ST', 'STR', 'STL'],
  ST: ['ST', 'STR', 'STL'],
  STR: ['STR', 'ST'],
  STL: ['STL', 'ST'],
};

/**
 * Maps the live .fm save's active tactic lineup directly onto the pitch slots
 * so the pitch starts on the manager's actual last-match / in-game XI.
 */
export function buildLineupFromSavedTactic(
  savedTactic: DeepTacticRecord | undefined | null,
  players: PlayerRecord[],
  shape: FormationPresetKey,
  options: {
    customSlots?: CustomSlotOverride[];
    activeSuspensions?: ActiveSuspensionRecord[];
    nextCompetitionName?: string | null;
  } = {},
): { slots: SolvedSlot[]; matchedCount: number } | null {
  if (!savedTactic?.slots || savedTactic.slots.length === 0 || players.length === 0) {
    return null;
  }

  const baseTemplates = FORMATION_PRESETS[shape] || FORMATION_PRESETS['4-3-3 DM Wide'];
  const customMap = new Map((options.customSlots || []).map((c) => [c.slotId, c]));
  const suspensionLookup = buildSuspensionLookup(
    players,
    options.activeSuspensions || [],
    options.nextCompetitionName,
  );

  const byUid = new Map<number, PlayerRecord>();
  const byName = new Map<string, PlayerRecord>();
  const byLastName = new Map<string, PlayerRecord[]>();
  for (const p of players) {
    if (!isActiveClubPlayer(p)) continue;
    if (p.uid && p.uid > 0) byUid.set(p.uid, p);
    const norm = p.name.trim().toLowerCase();
    byName.set(norm, p);
    const last = norm.split(/\s+/).slice(-1)[0];
    if (last) {
      const arr = byLastName.get(last) || [];
      arr.push(p);
      byLastName.set(last, arr);
    }
  }

  const assignedBySlotId = new Map<
    string,
    { player: PlayerRecord; ipRole?: string; oopRole?: string }
  >();
  const usedPlayerIds = new Set<string>();

  for (const sl of savedTactic.slots) {
    let matchedPlayer: PlayerRecord | undefined;
    if (sl.playerUid && sl.playerUid > 0) {
      matchedPlayer = byUid.get(sl.playerUid);
    }
    if (!matchedPlayer && sl.playerName) {
      const norm = sl.playerName.trim().toLowerCase();
      matchedPlayer = byName.get(norm);
      if (!matchedPlayer) {
        const last = norm.split(/\s+/).slice(-1)[0];
        const cands = last ? byLastName.get(last) : undefined;
        if (cands && cands.length === 1) {
          matchedPlayer = cands[0];
        }
      }
    }
    if (!matchedPlayer || usedPlayerIds.has(matchedPlayer.id)) continue;

    const posKey = (sl.position || '').trim().toUpperCase();
    const directCandidateIds = SAVE_POS_TO_SLOT_IDS[posKey];
    const canonicalPos = directCandidateIds ? null : normalizeCanonicalPositionCode(posKey);
    const candidateSlotIds = directCandidateIds ??
      (canonicalPos ? SAVE_POS_TO_SLOT_IDS[canonicalPos] : undefined) ?? [posKey];
    const targetSlot = candidateSlotIds.find(
      (sid) => baseTemplates.some((t) => t.slotId === sid) && !assignedBySlotId.has(sid),
    );
    if (targetSlot) {
      usedPlayerIds.add(matchedPlayer.id);
      assignedBySlotId.set(targetSlot, {
        player: matchedPlayer,
        ipRole: sl.inPossessionRole || undefined,
        oopRole: sl.outOfPossessionRole || undefined,
      });
    }
  }

  if (assignedBySlotId.size < 5) {
    return null;
  }

  // Fill only vacant unmatched slots via solveSingleLineup when needed
  let fallbackBySlot: Map<string, SolvedSlot>;
  if (assignedBySlotId.size < baseTemplates.length) {
    const preparedFallback = prepareSquadSolveContext(players, {
      excludeInjured: false,
      excludeSuspended: false,
      activeSuspensions: options.activeSuspensions,
      nextCompetitionName: options.nextCompetitionName,
      excludePlayerIds: Array.from(usedPlayerIds),
    });
    const vacantTemplates: ResolvedSlotTemplate[] = baseTemplates
      .filter((tpl) => !assignedBySlotId.has(tpl.slotId))
      .map((tpl) => {
        const custom = customMap.get(tpl.slotId);
        const ipRole = custom?.ipRole || tpl.defaultIpRole;
        const oopRole = custom?.oopRole || tpl.defaultOopRole;
        const scoreKey = `${tpl.positionGroup}|${ipRole}|${oopRole}|${tpl.flank}`;
        const posFlankKey = `${tpl.positionGroup}|${tpl.flank}`;
        return {
          ...tpl,
          ipRole,
          oopRole,
          ipRoleItem: findIpRole(ipRole, tpl.positionGroup),
          oopRoleItem: findOopRole(oopRole, tpl.positionGroup),
          scoreCache: getOrCreateCacheMap(preparedFallback.slotCaches.scoreCaches, scoreKey),
          naturalCache: getOrCreateCacheMap(preparedFallback.slotCaches.naturalCaches, posFlankKey),
          competentCache: getOrCreateCacheMap(
            preparedFallback.slotCaches.competentCaches,
            posFlankKey,
          ),
        };
      });
    const fallbackSolved = solveSingleLineup(
      preparedFallback.eligible,
      vacantTemplates,
      preparedFallback.suspensionLookup,
      preparedFallback.solveContext,
    );
    fallbackBySlot = new Map(fallbackSolved.map((s) => [s.slotId, s]));
  } else {
    fallbackBySlot = new Map();
  }

  const slots: SolvedSlot[] = baseTemplates.map((tpl) => {
    const custom = customMap.get(tpl.slotId);
    const fromSave = assignedBySlotId.get(tpl.slotId);
    const fb = fallbackBySlot.get(tpl.slotId);
    const player = fromSave?.player ?? fb?.player ?? null;

    const ipRole = custom?.ipRole || fromSave?.ipRole || tpl.defaultIpRole;
    const oopRole = custom?.oopRole || fromSave?.oopRole || tpl.defaultOopRole;

    if (!player) {
      return {
        slotId: tpl.slotId,
        label: tpl.label,
        positionGroup: tpl.positionGroup,
        flank: tpl.flank,
        x: tpl.x,
        y: tpl.y,
        ipRole,
        oopRole,
        player: null,
        ipFitPct: 0,
        oopFitPct: 0,
        combinedFitPct: 0,
        isNaturalPosition: false,
        warnings: ['Unassigned slot'],
      };
    }

    const score = evaluatePlayerForSlot(player, tpl.positionGroup, ipRole, oopRole, tpl.flank);
    const warnings = buildSlotWarnings(player, tpl.label, score.isNaturalPosition, {
      suspensionLookup,
    });

    return {
      slotId: tpl.slotId,
      label: tpl.label,
      positionGroup: tpl.positionGroup,
      flank: tpl.flank,
      x: tpl.x,
      y: tpl.y,
      ipRole,
      oopRole,
      player,
      ipFitPct: score.ipFitPct,
      oopFitPct: score.oopFitPct,
      combinedFitPct: score.combinedFitPct,
      isNaturalPosition: score.isNaturalPosition,
      warnings,
    };
  });

  return { slots, matchedCount: assignedBySlotId.size };
}
