import fm27RolesData from '../data/fm27Roles.json';
import { PlayerRecord } from '../types/fm27';
import {
  FM27_LEGACY_ATTR_MAP,
  resolveCanonicalAttributeKey,
  type PlayerAttributeKey,
} from './fm27AttributeRegistry';
import { computeWeightedAttributeFit, type RoleAttributeSpec } from './roleAttributeFit';

export interface Fm27RoleItem {
  positionGroup: string;
  positionGroups?: string[];
  name: string;
  phase: 'In Possession' | 'Out of Possession';
  attributes?: RoleAttributeSpec;
  priorities?: Record<string, string>;
  patchVerified?: string;
  verificationTier?: string;
  sources?: Array<{ label: string; url: string; retrievedAt: string }>;
  lastVerifiedBuild?: string;
}

export const FM27_ROLES: Fm27RoleItem[] = fm27RolesData as unknown as Fm27RoleItem[];

export const IN_POSSESSION_ROLES = FM27_ROLES.filter((r) => r.phase === 'In Possession');

export const OUT_OF_POSSESSION_ROLES = FM27_ROLES.filter((r) => r.phase === 'Out of Possession');

export const IP_ROLE_NAMES = new Set(IN_POSSESSION_ROLES.map((r) => r.name));
export const OOP_ROLE_NAMES = new Set(OUT_OF_POSSESSION_ROLES.map((r) => r.name));

/**
 * Infer authentic FM27 Dual-Phase roles (separate In-Possession and Out-of-Possession)
 * from a player's natural position and attributes.
 * Guarantee ZERO retired FM24 duties (Defend/Support/Attack) and ZERO retired roles
 * (Mezzala/Enganche/Trequartista).
 */
export function inferFm27Roles(
  position: string,
  attributes?: Partial<PlayerRecord['attributes']> | null,
  positionRatings?: Record<string, number> | null,
): { ipRole: string; oopRole: string } {
  let effectivePos = (position || '').toUpperCase();
  if (positionRatings) {
    const entries = Object.entries(positionRatings).filter(
      ([, v]) => typeof v === 'number' && Number.isFinite(v),
    );
    if (entries.length > 0) {
      entries.sort((a, b) => b[1] - a[1]);
      if (entries[0][1] >= 15) {
        effectivePos = entries[0][0].toUpperCase();
      }
    }
  }
  const p = effectivePos;
  const attrs = attributes || {
    pace: 10,
    acceleration: 10,
    stamina: 10,
    jumpingReach: 10,
    determination: 10,
    passing: 10,
    finishing: 10,
    tackling: 10,
    firstTouch: 10,
    decisions: 10,
    workRate: 10,
    offTheBall: 10,
  };

  // 1. Goalkeeper
  if (p.includes('GK')) {
    const isPassingGk = (attrs.passing || 0) >= 11 && (attrs.decisions || 0) >= 12;
    return {
      ipRole: isPassingGk ? 'Ball-Playing Goalkeeper' : 'No-Nonsense Goalkeeper',
      oopRole: isPassingGk ? 'Sweeper Keeper' : 'Line-Holding Keeper',
    };
  }

  // 2. Centre-Back
  if (p.includes('DC') || p.includes('D (C)') || p.includes('CB')) {
    const isBallPlayer = (attrs.passing || 0) >= 11 && (attrs.firstTouch || 0) >= 10;
    const isCovering = (attrs.pace || 0) >= 12 && (attrs.decisions || 0) >= 11;
    return {
      ipRole: isBallPlayer ? 'Ball-Playing Centre-Back' : 'Centre-Back',
      oopRole: isCovering ? 'Covering Centre-Back' : 'Stopping Centre-Back',
    };
  }

  // 3. Full-Back / Wing-Back
  if (
    p.includes('D/WB') ||
    p.includes('WB') ||
    p.includes('DR') ||
    p.includes('DL') ||
    p.includes('D (R') ||
    p.includes('D (L')
  ) {
    const isAttackingWb = (attrs.pace || 0) >= 13 && (attrs.stamina || 0) >= 11;
    return {
      ipRole: isAttackingWb ? 'Wing-Back' : 'Full-Back',
      oopRole: isAttackingWb ? 'Holding Wing-Back' : 'Holding Full-Back',
    };
  }

  // 4. Defensive Midfielder
  if (p.includes('DM') && !p.includes('AM')) {
    const isHalfBack = (attrs.passing || 0) >= 12 && (attrs.decisions || 0) >= 12;
    const isScreening = (attrs.tackling || 0) >= 11 && (attrs.decisions || 10) >= 11;
    return {
      ipRole: isHalfBack ? 'Half-Back' : 'Defensive Midfielder',
      oopRole: isScreening ? 'Screening Defensive Midfielder' : 'Dropping Defensive Midfielder',
    };
  }

  // 5. Attacking Midfielder (C) — check BEFORE MC so 'AMC' never matches 'MC'
  if (p.includes('AMC') || p.includes('AM (C)')) {
    const isPlaymaker = (attrs.passing || 0) >= 13 && (attrs.decisions || 0) >= 12;
    return {
      ipRole: isPlaymaker ? 'Advanced Playmaker' : 'Attacking Midfielder',
      oopRole: 'Tracking Attacking Midfielder',
    };
  }

  // 6. Central Midfielder
  if (/\bMC\b|M\s*\(C\)/.test(p)) {
    if ((attrs.passing || 0) >= 13 && (attrs.firstTouch || 0) >= 11) {
      return {
        ipRole: 'Deep-Lying Playmaker',
        oopRole: 'Screening Central Midfielder',
      };
    }
    if ((attrs.workRate || 0) >= 13 && (attrs.stamina || 0) >= 12) {
      return {
        ipRole: 'Box-to-Box Midfielder',
        oopRole: 'Pressing Central Midfielder',
      };
    }
    return {
      ipRole: 'Central Midfielder',
      oopRole: 'Pressing Central Midfielder',
    };
  }

  // 7. Wide Midfielder / Winger
  if (
    p.includes('AM (R') ||
    p.includes('AM (L') ||
    p.includes('AML') ||
    p.includes('AMR') ||
    p.includes('ML') ||
    p.includes('MR') ||
    p.includes('M/AM')
  ) {
    const isInsideForward = (attrs.finishing || 0) >= 11;
    return {
      ipRole: isInsideForward ? 'Inside Forward' : 'Winger',
      oopRole: 'Tracking Winger',
    };
  }

  // 8. Striker / Centre-Forward
  if (p.includes('ST') || p.includes('CF')) {
    if ((attrs.jumpingReach || 0) >= 14 && (attrs.finishing || 0) >= 11) {
      return {
        ipRole: 'Target Forward',
        oopRole: 'Central Outlet Centre Forward',
      };
    }
    if ((attrs.pace || 0) >= 12 && (attrs.offTheBall || 0) >= 12) {
      return {
        ipRole: 'Channel Forward',
        oopRole: 'Central Outlet Centre Forward',
      };
    }
    if ((attrs.finishing || 0) >= 12) {
      return {
        ipRole: 'Poacher',
        oopRole: 'Central Outlet Centre Forward',
      };
    }
    return {
      ipRole: 'Centre Forward',
      oopRole: 'Central Outlet Centre Forward',
    };
  }

  // Default fallback
  return {
    ipRole: 'Central Midfielder',
    oopRole: 'Pressing Central Midfielder',
  };
}

/**
 * Maps legacy snake_case attribute priority keys to canonical camelCase keys
 * on PlayerRecord['attributes']. Maintained for compatibility with ad-hoc callers.
 */
export const FM27_ROLE_ATTR_MAP: Record<string, keyof PlayerRecord['attributes']> = {
  ...FM27_LEGACY_ATTR_MAP,
};

function compileRoleAttributeSpec(role: Fm27RoleItem): RoleAttributeSpec {
  if (role.attributes) {
    return role.attributes;
  }
  const priorities = role.priorities;
  if (!priorities) {
    return { primary: [], secondary: [] };
  }
  const primary: PlayerAttributeKey[] = [];
  const secondary: PlayerAttributeKey[] = [];
  for (const rawKey in priorities) {
    if (!Object.prototype.hasOwnProperty.call(priorities, rawKey)) continue;
    const resolved = resolveCanonicalAttributeKey(rawKey);
    if (!resolved) continue;
    if (priorities[rawKey] === 'primary') {
      primary.push(resolved);
    } else {
      secondary.push(resolved);
    }
  }
  return { primary, secondary };
}

const COMPILED_ROLE_ATTRIBUTES = new Map<Fm27RoleItem, RoleAttributeSpec>(
  FM27_ROLES.map((role) => [role, compileRoleAttributeSpec(role)]),
);

const KEYS_EMPTY: readonly string[] = [];
const KEYS_GK: readonly string[] = ['GK'];
const KEYS_DC: readonly string[] = ['DC', 'CB'];
const KEYS_FB_L: readonly string[] = ['DL', 'WBL'];
const KEYS_FB_R: readonly string[] = ['DR', 'WBR'];
const KEYS_FB_ANY: readonly string[] = ['DL', 'DR'];
const KEYS_WB_ANY: readonly string[] = ['DL', 'DR', 'WBL', 'WBR'];
const KEYS_DM: readonly string[] = ['DM'];
const KEYS_MC: readonly string[] = ['MC', 'CM'];
const KEYS_WM_L: readonly string[] = ['ML', 'AML'];
const KEYS_WM_R: readonly string[] = ['MR', 'AMR'];
const KEYS_WM_ANY: readonly string[] = ['ML', 'MR'];
const KEYS_AMC: readonly string[] = ['AMC', 'AM'];
const KEYS_WING_L: readonly string[] = ['AML', 'ML'];
const KEYS_WING_R: readonly string[] = ['AMR', 'MR'];
const KEYS_WING_ANY: readonly string[] = ['AML', 'AMR', 'ML', 'MR'];
const KEYS_ST: readonly string[] = ['ST', 'STC', 'CF'];

interface PositionGroupRatingSpec {
  readonly keys: readonly string[];
  readonly returnNullIfMissing: boolean;
}

function getPositionGroupRatingSpec(
  positionGroup: string,
  flank?: 'L' | 'C' | 'R',
): PositionGroupRatingSpec {
  const grp = (positionGroup || '').toUpperCase();
  if (grp === 'GK' || grp.includes('GOALKEEPER')) {
    return { keys: KEYS_GK, returnNullIfMissing: false };
  }
  if (grp === 'DC' || grp.includes('CENTRE-BACK') || grp.includes('CENTER-BACK')) {
    return { keys: KEYS_DC, returnNullIfMissing: false };
  }
  if (grp === 'DL/DR' || (grp.includes('FULL-BACK') && !grp.includes('WING-BACK'))) {
    const keys = flank === 'L' ? KEYS_FB_L : flank === 'R' ? KEYS_FB_R : KEYS_FB_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'WBL/WBR' || grp.includes('WING-BACK')) {
    const keys = flank === 'L' ? KEYS_FB_L : flank === 'R' ? KEYS_FB_R : KEYS_WB_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'DM' || grp.includes('DEFENSIVE MIDFIELDER')) {
    return { keys: KEYS_DM, returnNullIfMissing: false };
  }
  if (grp === 'MC' || grp === 'CM' || grp.includes('CENTRAL MIDFIELDER')) {
    return { keys: KEYS_MC, returnNullIfMissing: false };
  }
  if (grp === 'ML/MR' || (grp.includes('WIDE MIDFIELDER') && !grp.includes('WINGER'))) {
    const keys = flank === 'L' ? KEYS_WM_L : flank === 'R' ? KEYS_WM_R : KEYS_WM_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'AMC' || grp === 'AM' || grp.includes('ATTACKING MIDFIELDER')) {
    return { keys: KEYS_AMC, returnNullIfMissing: false };
  }
  if (grp === 'AML/AMR' || grp.includes('WINGER')) {
    const keys = flank === 'L' ? KEYS_WING_L : flank === 'R' ? KEYS_WING_R : KEYS_WING_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'ST' || grp === 'STC' || grp.includes('STRIKER') || grp.includes('FORWARD')) {
    return { keys: KEYS_ST, returnNullIfMissing: true };
  }
  return { keys: KEYS_EMPTY, returnNullIfMissing: false };
}

export function indexPositionRatingsUpper(
  ratings: Record<string, number> | null | undefined,
): ReadonlyMap<string, number> | null {
  if (!ratings) return null;
  let upperMap: Map<string, number> | null = null;
  for (const k in ratings) {
    if (!Object.prototype.hasOwnProperty.call(ratings, k)) continue;
    const v = ratings[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      if (upperMap === null) upperMap = new Map<string, number>();
      upperMap.set(k.toUpperCase(), v);
    }
  }
  return upperMap;
}

export function doesPlayerMatchRolePositionGroup(
  position: string,
  secondaryPositions: string[] | undefined,
  positionGroup: string,
): boolean {
  const combined = [position || '', ...(secondaryPositions || [])].join(' ').toUpperCase();
  const grp = (positionGroup || '').toUpperCase();
  if (grp === 'GK' || grp.includes('GOALKEEPER')) return combined.includes('GK');
  if (grp === 'DC' || grp.includes('CENTRE-BACK') || grp.includes('CENTER-BACK')) {
    return (
      /\b(DC|CB|D\s*\(C)\b/.test(combined) || combined.includes('DC') || combined.includes('D (C')
    );
  }
  if (
    grp === 'DL/DR' ||
    grp === 'WBL/WBR' ||
    grp.includes('FULL-BACK') ||
    grp.includes('WING-BACK')
  ) {
    return (
      combined.includes('DL') ||
      combined.includes('DR') ||
      combined.includes('WB') ||
      combined.includes('D (L') ||
      combined.includes('D (R')
    );
  }
  if (grp === 'DM' || grp.includes('DEFENSIVE MIDFIELDER')) {
    return combined.includes('DM');
  }
  if (grp === 'MC' || grp.includes('CENTRAL MIDFIELDER')) {
    return /\bMC\b|\bCM\b|(?<!A)M\s*\(C/.test(combined);
  }
  if (grp === 'ML/MR' || grp.includes('WIDE MIDFIELDER') || grp.includes('WINGER')) {
    return (
      combined.includes('ML') ||
      combined.includes('MR') ||
      combined.includes('M (L') ||
      combined.includes('M (R') ||
      combined.includes('AML') ||
      combined.includes('AMR') ||
      combined.includes('AM (L') ||
      combined.includes('AM (R') ||
      combined.includes('M/AM')
    );
  }
  if (grp === 'AMC' || grp.includes('ATTACKING MIDFIELDER')) {
    return combined.includes('AMC') || combined.includes('AM (C');
  }
  if (grp === 'AML/AMR') {
    return (
      combined.includes('AML') ||
      combined.includes('AMR') ||
      combined.includes('AM (L') ||
      combined.includes('AM (R') ||
      combined.includes('ML') ||
      combined.includes('MR')
    );
  }
  if (grp === 'ST' || grp.includes('STRIKER') || grp.includes('FORWARD')) {
    return combined.includes('ST') || combined.includes('CF');
  }
  return false;
}

export function getRolePositionFamiliarity(
  player: Pick<PlayerRecord, 'position' | 'secondaryPositions' | 'positionRatings'>,
  positionGroup: string,
  flank?: 'L' | 'C' | 'R',
  indexedRatings?: ReadonlyMap<string, number> | null,
): number | null {
  if (indexedRatings !== undefined) {
    if (indexedRatings === null || indexedRatings.size === 0) return null;
    const { keys, returnNullIfMissing } = getPositionGroupRatingSpec(positionGroup, flank);
    let best: number | null = null;
    for (let i = 0; i < keys.length; i++) {
      const val = indexedRatings.get(keys[i]);
      if (typeof val === 'number' && (best === null || val > best)) {
        best = val;
      }
    }
    if (returnNullIfMissing && best === null) return null;
    return best ?? 1;
  }

  const ratings = player.positionRatings;
  if (!ratings) return null;

  const { keys, returnNullIfMissing } = getPositionGroupRatingSpec(positionGroup, flank);
  let hasFinite = false;
  let best: number | null = null;

  for (const k in ratings) {
    if (!Object.prototype.hasOwnProperty.call(ratings, k)) continue;
    const v = ratings[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    hasFinite = true;
    if (keys.length > 0) {
      const upperK = k.toUpperCase();
      for (let i = 0; i < keys.length; i++) {
        if (keys[i] === upperK) {
          if (best === null || v > best) {
            best = v;
          }
          break;
        }
      }
    }
  }

  if (!hasFinite) return null;
  // If an older cached save omitted ST/STC from positionRatings altogether, fall back
  // to the player's position text instead of erroneously scoring strikers as 1/20.
  if (returnNullIfMissing && best === null) return null;
  return best ?? 1;
}

/**
 * Computes a 0–100 role-fit percentage for a PlayerRecord against any pure FM27 IP/OOP role
 * from src/data/fm27Roles.json using the shared 3:1 (primary : secondary) weighted
 * attribute-fit helper plus a strong positional-familiarity gate/multiplier.
 */
export function scorePlayerForFm27Role(
  player: PlayerRecord,
  role: Fm27RoleItem,
  slotContext?: {
    positionGroup?: string;
    flank?: 'L' | 'C' | 'R';
    indexedPositionRatings?: ReadonlyMap<string, number> | null;
  },
): number {
  const spec = COMPILED_ROLE_ATTRIBUTES.get(role) ?? compileRoleAttributeSpec(role);
  if (spec.primary.length === 0 && spec.secondary.length === 0) return 50;

  let baseScore =
    computeWeightedAttributeFit(spec, player.attributes, { missingFallback: 9 }) ?? 50;
  const isGkPlayer = (player.position || '').toUpperCase().includes('GK');
  const effectivePosGroup = slotContext?.positionGroup || role.positionGroup;
  const effectiveFlank = slotContext?.flank;
  const roleGrpUpper = effectivePosGroup.toUpperCase();
  const isGkRole = roleGrpUpper === 'GK' || roleGrpUpper.includes('GOALKEEPER');
  const familiarity = getRolePositionFamiliarity(
    player,
    effectivePosGroup,
    effectiveFlank,
    slotContext?.indexedPositionRatings,
  );

  if (isGkRole !== isGkPlayer) {
    baseScore *= 0.25;
  } else if (familiarity !== null) {
    if (familiarity >= 18) {
      baseScore = Math.min(99, baseScore + 8);
    } else if (familiarity >= 15) {
      baseScore = Math.min(99, baseScore + 3);
    } else if (familiarity >= 12) {
      baseScore *= 0.75;
    } else if (familiarity >= 9) {
      baseScore *= 0.5;
    } else {
      baseScore *= 0.25;
    }
  } else if (
    doesPlayerMatchRolePositionGroup(player.position, player.secondaryPositions, effectivePosGroup)
  ) {
    baseScore = Math.min(99, baseScore + 8);
  } else {
    baseScore *= 0.4;
  }

  return Math.round(Math.min(99, Math.max(1, baseScore)));
}

export interface RankedRoleCandidate {
  player: PlayerRecord;
  fitPct: number;
  matchedPosition: boolean;
}

export interface IndexedSquadPlayer {
  readonly player: PlayerRecord;
  readonly indexedPositionRatings: ReadonlyMap<string, number> | null;
  readonly isSurplus: boolean;
}

export interface IndexedSquadContext {
  readonly players: readonly IndexedSquadPlayer[];
}

export interface BatchRoleRankingEntry {
  readonly id: string;
  readonly role: Fm27RoleItem;
}

function isSurplusPlayer(player: PlayerRecord): boolean {
  return (
    player.status === 'Surplus' ||
    /surplus/i.test(player.contractDetails?.promisedPlayingTime || '')
  );
}

export function createIndexedSquadContext(players: readonly PlayerRecord[]): IndexedSquadContext {
  const indexedPlayers: IndexedSquadPlayer[] = new Array(players.length);
  for (let i = 0; i < players.length; i++) {
    const player = players[i];
    indexedPlayers[i] = {
      player,
      indexedPositionRatings: indexPositionRatingsUpper(player.positionRatings),
      isSurplus: isSurplusPlayer(player),
    };
  }
  return { players: indexedPlayers };
}

export function rankSquadForFm27Role(
  players: PlayerRecord[],
  role: Fm27RoleItem,
  limit = 5,
  indexedSquad?: IndexedSquadContext,
): RankedRoleCandidate[] {
  if (limit <= 0) return [];
  const entries = indexedSquad ? indexedSquad.players : null;
  const count = entries ? entries.length : players.length;
  if (count === 0) return [];

  const matched: Array<RankedRoleCandidate & { isSurplus: boolean }> = [];
  for (let i = 0; i < count; i++) {
    const entry = entries ? entries[i] : null;
    const player = entry ? entry.player : players[i];
    const indexedRatings = entry
      ? entry.indexedPositionRatings
      : indexPositionRatingsUpper(player.positionRatings);
    const familiarity = getRolePositionFamiliarity(
      player,
      role.positionGroup,
      undefined,
      indexedRatings,
    );
    const matchedPosition =
      familiarity !== null
        ? familiarity >= 15
        : doesPlayerMatchRolePositionGroup(
            player.position,
            player.secondaryPositions,
            role.positionGroup,
          );
    if (!matchedPosition) continue;

    matched.push({
      player,
      fitPct: scorePlayerForFm27Role(player, role, {
        indexedPositionRatings: indexedRatings,
      }),
      matchedPosition: true,
      isSurplus: entry ? entry.isSurplus : isSurplusPlayer(player),
    });
  }

  matched.sort((a, b) => {
    if (a.isSurplus !== b.isSurplus) return a.isSurplus ? 1 : -1;
    if (b.fitPct !== a.fitPct) return b.fitPct - a.fitPct;
    return b.player.ability - a.player.ability;
  });

  const outLength = Math.min(limit, matched.length);
  const result: RankedRoleCandidate[] = new Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const { player, fitPct, matchedPosition } = matched[i];
    result[i] = { player, fitPct, matchedPosition };
  }
  return result;
}

export function rankSquadForFm27Roles(
  players: PlayerRecord[],
  roles: readonly BatchRoleRankingEntry[],
  limit = 5,
): Map<string, RankedRoleCandidate[]> {
  const results = new Map<string, RankedRoleCandidate[]>();
  if (players.length === 0 || limit <= 0 || roles.length === 0) {
    return results;
  }
  const indexedSquad = createIndexedSquadContext(players);
  for (let i = 0; i < roles.length; i++) {
    const entry = roles[i];
    results.set(entry.id, rankSquadForFm27Role(players, entry.role, limit, indexedSquad));
  }
  return results;
}

/**
 * Returns the subset of FM27 IP or OOP roles compatible with the player's
 * natural/accomplished position group (>= 15/20 familiarity when positionRatings
 * is present, or primary/secondary position fallback).
 */
export function getNaturalRolesForPlayer(
  player: Pick<PlayerRecord, 'position' | 'secondaryPositions' | 'positionRatings'>,
  phase: 'In Possession' | 'Out of Possession',
): Fm27RoleItem[] {
  const catalog = phase === 'In Possession' ? IN_POSSESSION_ROLES : OUT_OF_POSSESSION_ROLES;
  const naturalPool = catalog.filter((role) => {
    const fam = getRolePositionFamiliarity(player, role.positionGroup);
    if (fam !== null) return fam >= 15;
    return doesPlayerMatchRolePositionGroup(
      player.position,
      player.secondaryPositions,
      role.positionGroup,
    );
  });
  return naturalPool.length > 0 ? naturalPool : catalog;
}

/**
 * Resolves default IP/OOP roles for a player restricted to positions where the player
 * has natural/accomplished familiarity (>= 15/20 when positionRatings is present).
 */
export function resolveNaturalDefaultRoles(player: PlayerRecord): {
  ipRole: string;
  oopRole: string;
} {
  const pickRole = (
    currentName: string | undefined,
    phase: 'In Possession' | 'Out of Possession',
    fallback: string,
  ): string => {
    const naturalPool = getNaturalRolesForPlayer(player, phase);
    const existing = currentName
      ? naturalPool.find((r) => r.name.toLowerCase() === currentName.toLowerCase())
      : undefined;
    if (existing) {
      return existing.name;
    }

    let bestName = fallback;
    let bestScore = -1;
    for (const role of naturalPool) {
      const score = scorePlayerForFm27Role(player, role);
      if (score > bestScore) {
        bestScore = score;
        bestName = role.name;
      }
    }
    return bestName;
  };

  const inferred = inferFm27Roles(player.position, player.attributes, player.positionRatings);

  return {
    ipRole: pickRole(player.ipRole, 'In Possession', inferred.ipRole),
    oopRole: pickRole(player.oopRole, 'Out of Possession', inferred.oopRole),
  };
}
