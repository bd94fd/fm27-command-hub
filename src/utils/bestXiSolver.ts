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
import {
  normalizeCanonicalPositionCode,
  resolvePositionRatingsWithPrimaryFallback,
} from './fmPositionParser';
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

function normalizePlayerSharpness(
  player: PlayerRecord,
  stamina: number | null = readPlayerAttribute(player, 'stamina'),
  naturalFitness: number | null = readPlayerAttribute(player, 'naturalFitness'),
): number | null {
  const rawSharpness =
    typeof player.sharpness === 'number' && Number.isFinite(player.sharpness)
      ? Math.round(player.sharpness)
      : null;
  // Treat undecoded sharpness === 0 sentinel as absent when physical durability attributes are missing.
  return stamina === null && naturalFitness === null && rawSharpness === 0 ? null : rawSharpness;
}

/**
 * Longer-term FM27 durability & match-readiness metric combining Stamina,
 * Natural Fitness, Match Sharpness, and Injury-Proneness instead of volatile
 * single-day Condition % that fluctuates every in-game day.
 */
export function computeDurabilityProfile(player: PlayerRecord): PlayerDurabilityProfile {
  const stamina = readPlayerAttribute(player, 'stamina');
  const naturalFitness = readPlayerAttribute(player, 'naturalFitness');
  const sharpness = normalizePlayerSharpness(player, stamina, naturalFitness);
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

function slot(
  slotId: string,
  label: string,
  positionGroup: string,
  defaultIpRole: string,
  defaultOopRole: string,
  flank: 'L' | 'C' | 'R',
  x: number,
  y: number,
): FormationSlotTemplate {
  return { slotId, label, positionGroup, defaultIpRole, defaultOopRole, flank, x, y };
}

const GK_STD = slot(
  'GK',
  'GK',
  'Goalkeeper',
  'No-Nonsense Goalkeeper',
  'Line-Holding Keeper',
  'C',
  50,
  90,
);
const GK_BPG = slot(
  'GK',
  'GK',
  'Goalkeeper',
  'Ball-Playing Goalkeeper',
  'Sweeper Keeper',
  'C',
  50,
  90,
);
const DCR_STD = slot(
  'DCR',
  'RCB',
  'Centre-Back',
  'Ball-Playing Centre-Back',
  'Covering Centre-Back',
  'C',
  63,
  78,
);
const DCL_STD = slot(
  'DCL',
  'LCB',
  'Centre-Back',
  'Centre-Back',
  'Stopping Centre-Back',
  'C',
  37,
  78,
);
const BACK4_STD: FormationSlotTemplate[] = [
  GK_STD,
  slot('DR', 'RB', 'Full-Back / Wing-Back', 'Full-Back', 'Holding Full-Back', 'R', 87, 74),
  DCR_STD,
  DCL_STD,
  slot('DL', 'LB', 'Full-Back / Wing-Back', 'Full-Back', 'Holding Full-Back', 'L', 13, 74),
];
const BACK3_STD: FormationSlotTemplate[] = [
  GK_BPG,
  slot('DCR', 'RCB', 'Centre-Back', 'Wide Centre-Back', 'Covering Wide Centre-Back', 'R', 82, 76),
  slot('DC', 'CCB', 'Centre-Back', 'Ball-Playing Centre-Back', 'Stopping Centre-Back', 'C', 50, 79),
  slot('DCL', 'LCB', 'Centre-Back', 'Wide Centre-Back', 'Covering Wide Centre-Back', 'L', 18, 76),
];
const WBR_STD = slot(
  'WBR',
  'RWB',
  'Full-Back / Wing-Back',
  'Wing-Back',
  'Holding Wing-Back',
  'R',
  87,
  52,
);
const WBL_STD = slot(
  'WBL',
  'LWB',
  'Full-Back / Wing-Back',
  'Wing-Back',
  'Holding Wing-Back',
  'L',
  13,
  52,
);
const ST_STD = slot(
  'ST',
  'ST',
  'Striker',
  'Channel Forward',
  'Central Outlet Centre Forward',
  'C',
  50,
  13,
);
const FRONT2_STD: FormationSlotTemplate[] = [
  slot('STR', 'RST', 'Striker', 'Channel Forward', 'Central Outlet Centre Forward', 'R', 64, 16),
  slot('STL', 'LST', 'Striker', 'Deep-Lying Forward', 'Tracking Centre Forward', 'L', 36, 16),
];

export const FORMATION_PRESETS: Record<FormationPresetKey, FormationSlotTemplate[]> = {
  '4-3-3 DM Wide': [
    ...BACK4_STD,
    slot(
      'DM',
      'DM',
      'Defensive Midfielder',
      'Defensive Midfielder',
      'Screening Defensive Midfielder',
      'C',
      50,
      60,
    ),
    slot(
      'MCR',
      'RCM',
      'Central Midfielder',
      'Channel Midfielder',
      'Pressing Central Midfielder',
      'R',
      68,
      46,
    ),
    slot(
      'MCL',
      'LCM',
      'Central Midfielder',
      'Box-to-Box Midfielder',
      'Screening Central Midfielder',
      'L',
      32,
      46,
    ),
    slot('AMR', 'RW', 'Wide Midfielder / Winger', 'Winger', 'Tracking Winger', 'R', 84, 27),
    slot('AML', 'LW', 'Wide Midfielder / Winger', 'Inside Forward', 'Tracking Winger', 'L', 16, 27),
    ST_STD,
  ],
  '4-2-3-1 DM AM Wide': [
    ...BACK4_STD,
    slot(
      'DMR',
      'RDM',
      'Defensive Midfielder',
      'Defensive Midfielder',
      'Screening Defensive Midfielder',
      'R',
      64,
      58,
    ),
    slot(
      'DML',
      'LDM',
      'Defensive Midfielder',
      'Deep-Lying Playmaker',
      'Dropping Defensive Midfielder',
      'L',
      36,
      58,
    ),
    slot('AMR', 'RW', 'Wide Midfielder / Winger', 'Winger', 'Tracking Winger', 'R', 84, 33),
    slot(
      'AMC',
      'AM',
      'Attacking Midfielder',
      'Advanced Playmaker',
      'Tracking Attacking Midfielder',
      'C',
      50,
      33,
    ),
    slot('AML', 'LW', 'Wide Midfielder / Winger', 'Inside Forward', 'Tracking Winger', 'L', 16, 33),
    ST_STD,
  ],
  '4-4-2': [
    ...BACK4_STD,
    slot('MR', 'RM', 'Wide Midfielder / Winger', 'Winger', 'Tracking Wide Midfielder', 'R', 87, 47),
    slot(
      'MCR',
      'RCM',
      'Central Midfielder',
      'Midfield Playmaker',
      'Screening Central Midfielder',
      'C',
      63,
      50,
    ),
    slot(
      'MCL',
      'LCM',
      'Central Midfielder',
      'Box-to-Box Midfielder',
      'Pressing Central Midfielder',
      'C',
      37,
      50,
    ),
    slot(
      'ML',
      'LM',
      'Wide Midfielder / Winger',
      'Wide Midfielder',
      'Tracking Wide Midfielder',
      'L',
      13,
      47,
    ),
    ...FRONT2_STD,
  ],
  '3-4-2-1': [
    ...BACK3_STD,
    WBR_STD,
    slot(
      'MCR',
      'RCM',
      'Central Midfielder',
      'Midfield Playmaker',
      'Screening Central Midfielder',
      'C',
      63,
      55,
    ),
    slot(
      'MCL',
      'LCM',
      'Central Midfielder',
      'Box-to-Box Midfielder',
      'Pressing Central Midfielder',
      'C',
      37,
      55,
    ),
    WBL_STD,
    slot(
      'AMCR',
      'RAM',
      'Attacking Midfielder',
      'Second Striker',
      'Tracking Attacking Midfielder',
      'R',
      67,
      31,
    ),
    slot(
      'AMCL',
      'LAM',
      'Attacking Midfielder',
      'Attacking Midfielder',
      'Tracking Attacking Midfielder',
      'L',
      33,
      31,
    ),
    ST_STD,
  ],
  '3-5-2': [
    ...BACK3_STD,
    WBR_STD,
    slot(
      'DM',
      'DM',
      'Defensive Midfielder',
      'Defensive Midfielder',
      'Screening Defensive Midfielder',
      'C',
      50,
      61,
    ),
    slot(
      'MCR',
      'RCM',
      'Central Midfielder',
      'Channel Midfielder',
      'Pressing Central Midfielder',
      'R',
      67,
      45,
    ),
    slot(
      'MCL',
      'LCM',
      'Central Midfielder',
      'Box-to-Box Midfielder',
      'Screening Central Midfielder',
      'L',
      33,
      45,
    ),
    WBL_STD,
    ...FRONT2_STD,
  ],
  '3-4-3': [
    ...BACK3_STD,
    WBR_STD,
    slot(
      'MCR',
      'RCM',
      'Central Midfielder',
      'Midfield Playmaker',
      'Screening Central Midfielder',
      'C',
      63,
      54,
    ),
    slot(
      'MCL',
      'LCM',
      'Central Midfielder',
      'Box-to-Box Midfielder',
      'Pressing Central Midfielder',
      'C',
      37,
      54,
    ),
    WBL_STD,
    slot('AMR', 'RW', 'Wide Midfielder / Winger', 'Winger', 'Tracking Winger', 'R', 84, 27),
    slot('AML', 'LW', 'Wide Midfielder / Winger', 'Inside Forward', 'Tracking Winger', 'L', 16, 27),
    ST_STD,
  ],
  '4-4-2 Diamond Narrow': [
    GK_STD,
    slot('DR', 'RB', 'Full-Back / Wing-Back', 'Wing-Back', 'Holding Full-Back', 'R', 87, 74),
    DCR_STD,
    DCL_STD,
    slot('DL', 'LB', 'Full-Back / Wing-Back', 'Wing-Back', 'Holding Full-Back', 'L', 13, 74),
    slot(
      'DM',
      'DM',
      'Defensive Midfielder',
      'Defensive Midfielder',
      'Screening Defensive Midfielder',
      'C',
      50,
      61,
    ),
    slot(
      'MCR',
      'RCM',
      'Central Midfielder',
      'Box-to-Box Midfielder',
      'Pressing Central Midfielder',
      'R',
      68,
      47,
    ),
    slot(
      'MCL',
      'LCM',
      'Central Midfielder',
      'Midfield Playmaker',
      'Screening Central Midfielder',
      'L',
      32,
      47,
    ),
    slot(
      'AMC',
      'AM',
      'Attacking Midfielder',
      'Advanced Playmaker',
      'Tracking Attacking Midfielder',
      'C',
      50,
      32,
    ),
    ...FRONT2_STD,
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

function findRoleInCatalog(
  roleMap: ReadonlyMap<string, Fm27RoleItem>,
  roles: readonly Fm27RoleItem[],
  name: string,
  fallbackPositionGroup?: string,
): Fm27RoleItem {
  const found = roleMap.get((name || '').trim().toLowerCase());
  if (found) return found;
  if (fallbackPositionGroup) {
    const target = fallbackPositionGroup.toLowerCase();
    const byGroup = roles.find((r) => r.positionGroup.toLowerCase() === target);
    if (byGroup) return byGroup;
  }
  return roles[0];
}

export function findIpRole(name: string, fallbackPositionGroup?: string): Fm27RoleItem {
  return findRoleInCatalog(IP_ROLE_MAP, IN_POSSESSION_ROLES, name, fallbackPositionGroup);
}

export function findOopRole(name: string, fallbackPositionGroup?: string): Fm27RoleItem {
  return findRoleInCatalog(OOP_ROLE_MAP, OUT_OF_POSSESSION_ROLES, name, fallbackPositionGroup);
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

  if (upper !== null && upper.size > 0 && (flank === 'L' || flank === 'R')) {
    const keys =
      grp.includes('FULL-BACK') || grp.includes('WING-BACK')
        ? flank === 'L'
          ? FLANK_KEYS_FB_L
          : FLANK_KEYS_FB_R
        : grp.includes('WIDE MIDFIELDER') || grp.includes('WINGER')
          ? flank === 'L'
            ? FLANK_KEYS_WING_L
            : FLANK_KEYS_WING_R
          : null;
    const res = keys ? maxOfUpperMap(upper, keys) : null;
    if (res !== null) return res;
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
  const rawRatings = candidate.positionRatings;
  const upper: ReadonlyMap<string, number> = resolvePositionRatingsWithPrimaryFallback(
    rawRatings,
    exactSlot,
  );

  const position = candidate.primaryPosition || 'MC';
  const secondaryPositions = candidate.secondaryPositions
    ? [...candidate.secondaryPositions]
    : undefined;
  return isNaturalForPositionGroup(
    { position, secondaryPositions, positionRatings: rawRatings } as PlayerRecord,
    positionGroup,
    flank,
    upper,
  )
    ? upper
    : null;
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
        const competentOutfield = availableOutfield.filter((p) => getCompetentForSlot(p, slot));
        if (competentOutfield.length > 0) {
          candidates = competentOutfield;
        } else {
          const adjacentGroups = ADJACENT_POSITION_GROUPS[slot.positionGroup] ?? [
            'Attacking Midfielder',
            'Wide Midfielder / Winger',
          ];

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
      .sort(
        (a, b) =>
          Number(b.score.isNaturalPosition) - Number(a.score.isNaturalPosition) ||
          b.score.selectionScore - a.score.selectionScore ||
          b.score.combinedFitPct - a.score.combinedFitPct ||
          b.player.ability - a.player.ability ||
          (b.player.sharpness ?? 80) - (a.player.sharpness ?? 80) ||
          a.player.id.localeCompare(b.player.id),
      );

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
    return buildSolvedSlot(
      slot,
      slot.ipRole,
      slot.oopRole,
      player,
      player ? getSlotScore(player, slot) : null,
      player
        ? buildSlotWarnings(player, slot.label, getSlotScore(player, slot).isNaturalPosition, {
            suspensionLookup,
            isSurplus: getMeta(player).isSurplus,
          })
        : ['No eligible player available for this slot'],
    );
  });
}

function buildSolvedSlot(
  tpl: Pick<FormationSlotTemplate, 'slotId' | 'label' | 'positionGroup' | 'flank' | 'x' | 'y'>,
  ipRole: string,
  oopRole: string,
  player: PlayerRecord | null,
  score: Pick<SlotScore, 'ipFitPct' | 'oopFitPct' | 'combinedFitPct' | 'isNaturalPosition'> | null,
  warnings: string[],
): SolvedSlot {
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
    ipFitPct: score?.ipFitPct ?? 0,
    oopFitPct: score?.oopFitPct ?? 0,
    combinedFitPct: score?.combinedFitPct ?? 0,
    isNaturalPosition: score?.isNaturalPosition ?? false,
    warnings,
  };
}

function resolveTemplatesForSolve(
  baseTemplates: readonly FormationSlotTemplate[],
  customMap: ReadonlyMap<string, CustomSlotOverride> | null,
  slotCaches: SharedSlotCachePool,
): ResolvedSlotTemplate[] {
  return baseTemplates.map((tpl) => {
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
      scoreCache: getOrCreateCacheMap(slotCaches.scoreCaches, scoreKey),
      naturalCache: getOrCreateCacheMap(slotCaches.naturalCaches, posFlankKey),
      competentCache: getOrCreateCacheMap(slotCaches.competentCaches, posFlankKey),
    };
  });
}

interface SharedSlotCachePool {
  scoreCaches: Map<string, Map<PlayerRecord, SlotScore>>;
  naturalCaches: Map<string, Map<PlayerRecord, boolean>>;
  competentCaches: Map<string, Map<PlayerRecord, boolean>>;
}

export interface PreparedSquadSolveContext {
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

interface PlayerEligibilityConfig {
  excludeInjured: boolean;
  excludeSuspended: boolean;
  excludeTrialists: boolean;
  minCondition?: number;
  minSharpness?: number;
  excludeIds: ReadonlySet<string>;
  suspensionLookup: SuspensionLookup;
}

function getPlayerExclusionReasons(
  player: PlayerRecord,
  config: PlayerEligibilityConfig,
): string[] {
  const reasons: string[] = [];
  if (config.excludeIds.has(player.id)) {
    reasons.push('Manually excluded');
  }
  if (config.excludeTrialists && !isActiveClubPlayer(player)) {
    reasons.push('On trial');
  }
  if (config.excludeInjured && player.status === 'Injured') {
    reasons.push('Injured');
  }
  if (config.excludeSuspended && getPlayerSuspension(player, config.suspensionLookup)) {
    reasons.push('Suspended');
  }
  if (
    typeof config.minCondition === 'number' &&
    typeof player.condition === 'number' &&
    player.condition < config.minCondition
  ) {
    reasons.push(`Condition ${player.condition}% < ${config.minCondition}%`);
  }
  if (typeof config.minSharpness === 'number') {
    const sharpness = normalizePlayerSharpness(player);
    if (sharpness !== null && sharpness < config.minSharpness) {
      reasons.push(`Sharpness ${sharpness}% < ${config.minSharpness}%`);
    }
  }
  return reasons;
}

function buildEligibilityConfig(
  players: PlayerRecord[],
  options: {
    excludeInjured?: boolean;
    excludeSuspended?: boolean;
    excludeTrialists?: boolean;
    activeSuspensions?: readonly ActiveSuspensionRecord[];
    nextCompetitionName?: string | null;
    minCondition?: number;
    minSharpness?: number;
    excludePlayerIds?: readonly string[];
  },
): PlayerEligibilityConfig {
  return {
    excludeInjured: options.excludeInjured ?? true,
    excludeSuspended: options.excludeSuspended ?? true,
    excludeTrialists: options.excludeTrialists ?? true,
    minCondition: options.minCondition,
    minSharpness: options.minSharpness,
    excludeIds: new Set(options.excludePlayerIds || []),
    suspensionLookup: buildSuspensionLookup(
      players,
      options.activeSuspensions ? [...options.activeSuspensions] : [],
      options.nextCompetitionName,
    ),
  };
}

function computeAverageFitPct(slots: readonly SolvedSlot[]): number {
  const filled = slots.filter((s) => s.player !== null);
  return filled.length > 0
    ? Math.round(filled.reduce((sum, s) => sum + s.combinedFitPct, 0) / filled.length)
    : 0;
}

function buildSolveContext(
  eligible: readonly PlayerRecord[],
  customRoleWeights?: RoleWeightOverridesMap | null,
  playerMeta = new Map<PlayerRecord, IndexedPlayerMeta>(),
): SolveContext {
  for (let i = 0; i < eligible.length; i++) {
    const p = eligible[i];
    if (!playerMeta.has(p)) {
      playerMeta.set(p, buildIndexedPlayerMeta(p));
    }
  }
  return { playerMeta, customRoleWeights };
}

export function prepareSquadSolveContext(
  players: PlayerRecord[],
  options: Omit<BestXiSolverOptions, 'shape' | 'customSlots' | 'includeBTeam'>,
  shared?: {
    playerMeta: Map<PlayerRecord, IndexedPlayerMeta>;
    slotCaches: SharedSlotCachePool;
  },
): PreparedSquadSolveContext {
  const eligibilityConfig = buildEligibilityConfig(players, options);
  const { suspensionLookup } = eligibilityConfig;

  const eligible: PlayerRecord[] = [];
  const excludedPlayers: ExcludedPlayerInfo[] = [];

  for (const player of players) {
    const reasons = getPlayerExclusionReasons(player, eligibilityConfig);
    if (reasons.length > 0) {
      excludedPlayers.push({ player, reasons });
    } else {
      eligible.push(player);
    }
  }

  return {
    suspensionLookup,
    eligible,
    excludedPlayers,
    solveContext: buildSolveContext(eligible, options.customRoleWeights, shared?.playerMeta),
    slotCaches: shared?.slotCaches ?? {
      scoreCaches: new Map<string, Map<PlayerRecord, SlotScore>>(),
      naturalCaches: new Map<string, Map<PlayerRecord, boolean>>(),
      competentCaches: new Map<string, Map<PlayerRecord, boolean>>(),
    },
  };
}

export function solveShapeWithPreparedContext(
  shape: FormationPresetKey,
  prepared: PreparedSquadSolveContext,
  customSlots: readonly CustomSlotOverride[] | undefined,
  includeBTeam: boolean,
): BestXiResult {
  const baseTemplates = FORMATION_PRESETS[shape] || FORMATION_PRESETS['4-3-3 DM Wide'];
  const customMap =
    customSlots && customSlots.length > 0 ? new Map(customSlots.map((c) => [c.slotId, c])) : null;

  const templates = resolveTemplatesForSolve(baseTemplates, customMap, prepared.slotCaches);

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

  const averageFitPct = computeAverageFitPct(startingXI);

  return {
    shape,
    startingXI,
    rotatedBTeam,
    excludedPlayers: prepared.excludedPlayers,
    averageFitPct,
  };
}

export interface BestXiWarRoomAndFullFitResult {
  warRoomSolved: BestXiResult;
  fullFitSolved: BestXiResult;
  reusedSingleSolve: boolean;
}

/**
 * Solves both the War Room (excluding injured/suspended) and Full-Fit Starting XI
 * while sharing `IndexedPlayerMeta` and per-slot score caches. When no player is
 * excluded for injury or suspension, reuses the single War Room solve directly.
 */
export function solveBestXiWarRoomAndFullFit(
  players: PlayerRecord[],
  options: Omit<BestXiSolverOptions, 'excludeInjured' | 'excludeSuspended'> = {},
): BestXiWarRoomAndFullFitResult {
  const shape: FormationPresetKey = options.shape || '4-3-3 DM Wide';
  const includeBTeam = options.includeBTeam ?? true;

  const warRoomPrepared = prepareSquadSolveContext(players, {
    ...options,
    excludeInjured: true,
    excludeSuspended: true,
  });
  const warRoomSolved = solveShapeWithPreparedContext(
    shape,
    warRoomPrepared,
    options.customSlots,
    includeBTeam,
  );

  const hasAvailabilityExclusions = warRoomPrepared.excludedPlayers.some(
    (ex) => ex.reasons.includes('Injured') || ex.reasons.includes('Suspended'),
  );
  if (!hasAvailabilityExclusions) {
    return {
      warRoomSolved,
      fullFitSolved: warRoomSolved,
      reusedSingleSolve: true,
    };
  }

  const fullFitPrepared = prepareSquadSolveContext(
    players,
    {
      ...options,
      excludeInjured: false,
      excludeSuspended: false,
      activeSuspensions: undefined,
      nextCompetitionName: undefined,
    },
    {
      playerMeta: warRoomPrepared.solveContext.playerMeta,
      slotCaches: warRoomPrepared.slotCaches,
    },
  );
  const fullFitSolved = solveShapeWithPreparedContext(
    shape,
    fullFitPrepared,
    options.customSlots,
    includeBTeam,
  );

  return {
    warRoomSolved,
    fullFitSolved,
    reusedSingleSolve: false,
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
  minCondition?: number;
  minSharpness?: number;
  excludePlayerIds?: readonly string[];
  customRoleWeights?: RoleWeightOverridesMap | null;
}

/**
 * Resolves manual `customSlots` player overrides on top of a solved `BestXiResult`
 * while enforcing unique starters, excluding ineligible players (injured, suspended,
 * trialists, unfit, unsharp, or excluded), re-filling displaced slots from remaining
 * eligible players, and recomputing `ipFitPct`, `oopFitPct`, `combinedFitPct`,
 * warnings, `excludedPlayers`, and `averageFitPct`.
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

  const playerList = [...players];
  const eligibilityConfig = buildEligibilityConfig(playerList, options);
  const { suspensionLookup } = eligibilityConfig;

  const mergedExcluded = new Map<string, ExcludedPlayerInfo>(
    bestXi.excludedPlayers.map((entry) => [
      entry.player.id,
      { player: entry.player, reasons: [...entry.reasons] },
    ]),
  );
  for (const player of playerList) {
    const reasons = getPlayerExclusionReasons(player, eligibilityConfig);
    if (reasons.length === 0) continue;
    const existing = mergedExcluded.get(player.id);
    if (existing) {
      for (const reason of reasons) {
        if (!existing.reasons.includes(reason)) existing.reasons.push(reason);
      }
    } else {
      mergedExcluded.set(player.id, { player, reasons });
    }
  }
  const isPlayerEligible = (player: PlayerRecord): boolean => !mergedExcluded.has(player.id);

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

  const createEmptySlotCaches = (): SharedSlotCachePool => ({
    scoreCaches: new Map<string, Map<PlayerRecord, SlotScore>>(),
    naturalCaches: new Map<string, Map<PlayerRecord, boolean>>(),
    competentCaches: new Map<string, Map<PlayerRecord, boolean>>(),
  });

  const buildTemplatesFromSlots = (slots: readonly SolvedSlot[]): ResolvedSlotTemplate[] =>
    resolveTemplatesForSolve(
      slots.map((s) => ({
        slotId: s.slotId,
        label: s.label,
        positionGroup: s.positionGroup,
        flank: s.flank,
        x: s.x,
        y: s.y,
        defaultIpRole: s.ipRole,
        defaultOopRole: s.oopRole,
      })),
      null,
      createEmptySlotCaches(),
    );

  const displacedBySlotId = new Map<string, SolvedSlot>();
  if (displacedSlots.length > 0) {
    const remainingEligible = playerList.filter(
      (p) => !lockedPlayerIds.has(p.id) && !keptPlayerIds.has(p.id) && isPlayerEligible(p),
    );
    const refilled = solveSingleLineup(
      remainingEligible,
      buildTemplatesFromSlots(displacedSlots),
      suspensionLookup,
      buildSolveContext(remainingEligible, options.customRoleWeights),
    );
    for (const refilledSlot of refilled) {
      displacedBySlotId.set(refilledSlot.slotId, refilledSlot);
    }
  }

  const startingXI: SolvedSlot[] = bestXi.startingXI.map((slot) => {
    const locked = lockedOverrides.get(slot.slotId);
    if (locked) {
      const meta = buildIndexedPlayerMeta(locked.player);
      const score = evaluatePlayerForSlotCore(
        locked.player,
        slot.positionGroup,
        findIpRole(locked.ipRole, slot.positionGroup),
        findOopRole(locked.oopRole, slot.positionGroup),
        slot.flank,
        meta.upperRatings,
        meta.isSurplus,
        meta.isGk,
        options.customRoleWeights,
      );
      return buildSolvedSlot(
        slot,
        locked.ipRole,
        locked.oopRole,
        locked.player,
        score,
        buildSlotWarnings(locked.player, slot.label, score.isNaturalPosition, {
          suspensionLookup,
          isSurplus: meta.isSurplus,
        }),
      );
    }

    return displacedBySlotId.get(slot.slotId) ?? slot;
  });

  const averageFitPct = computeAverageFitPct(startingXI);

  let rotatedBTeam = bestXi.rotatedBTeam;
  if (bestXi.rotatedBTeam.length > 0) {
    const startingXiIds = new Set(
      startingXI.map((s) => s.player?.id).filter((id): id is string => Boolean(id)),
    );
    const remainingForBTeam = playerList.filter(
      (p) => !startingXiIds.has(p.id) && isPlayerEligible(p),
    );
    rotatedBTeam = solveSingleLineup(
      remainingForBTeam,
      buildTemplatesFromSlots(startingXI),
      suspensionLookup,
      buildSolveContext(remainingForBTeam, options.customRoleWeights),
    );
  }

  return {
    ...bestXi,
    startingXI,
    rotatedBTeam,
    excludedPlayers: [...mergedExcluded.values()],
    averageFitPct,
  };
}

const ADJACENT_POSITION_GROUPS: Record<string, readonly string[]> = {
  'Centre-Back': ['Full-Back / Wing-Back', 'Defensive Midfielder'],
  'Full-Back / Wing-Back': ['Centre-Back', 'Defensive Midfielder', 'Wide Midfielder / Winger'],
  'Defensive Midfielder': ['Central Midfielder', 'Centre-Back'],
  'Central Midfielder': ['Defensive Midfielder', 'Attacking Midfielder'],
  'Attacking Midfielder': ['Central Midfielder', 'Wide Midfielder / Winger', 'Striker'],
  'Wide Midfielder / Winger': ['Attacking Midfielder', 'Striker', 'Full-Back / Wing-Back'],
};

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
    const vacantTemplates = resolveTemplatesForSolve(
      baseTemplates.filter((tpl) => !assignedBySlotId.has(tpl.slotId)),
      customMap,
      preparedFallback.slotCaches,
    );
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
      return buildSolvedSlot(tpl, ipRole, oopRole, null, null, ['Unassigned slot']);
    }

    const score = evaluatePlayerForSlot(player, tpl.positionGroup, ipRole, oopRole, tpl.flank);
    return buildSolvedSlot(
      tpl,
      ipRole,
      oopRole,
      player,
      score,
      buildSlotWarnings(player, tpl.label, score.isNaturalPosition, { suspensionLookup }),
    );
  });

  return { slots, matchedCount: assignedBySlotId.size };
}
