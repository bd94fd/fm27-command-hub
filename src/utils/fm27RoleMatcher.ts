import fm27RolesData from '../data/fm27Roles.json';
import { PlayerRecord } from '../types/fm27';
import {
  FM27_ATTRIBUTE_LABELS,
  FM27_LEGACY_ATTR_MAP,
  resolveCanonicalAttributeKey,
  type PlayerAttributeKey,
} from './fm27AttributeRegistry';
import {
  normalizePositionRatingsMap,
  parseFmPositions,
  parseFmPositionSet,
  type CanonicalFmPositionCode,
} from './fmPositionParser';
import { hasPopulatedPositionRatings } from './goalkeeperHelpers';
import { isActiveClubPlayer } from './loanSemantics';
import {
  computeWeightedAttributeFit,
  resolveRoleWeightOverride,
  roundToOneDecimal,
  type RoleAttributeSpec,
  type RoleWeightOverridesMap,
} from './roleAttributeFit';
import { resolveIsGoalkeeperPlayer } from './tacticalPositionParity';

export { hasPopulatedPositionRatings };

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

const IP_ROLE_BY_LOWER_NAME = new Map<string, Fm27RoleItem>(
  IN_POSSESSION_ROLES.map((role) => [role.name.toLowerCase(), role]),
);

const OOP_ROLE_BY_LOWER_NAME = new Map<string, Fm27RoleItem>(
  OUT_OF_POSSESSION_ROLES.map((role) => [role.name.toLowerCase(), role]),
);

/**
 * Resolves a canonical FM27 role by `(name, phase)` using exact case-insensitive
 * matching first, falling back to the longest matching canonical role name in the
 * same phase only when no exact match exists.
 */
export function findCanonicalFm27Role(
  name: string,
  phase: 'In Possession' | 'Out of Possession',
): Fm27RoleItem | undefined {
  const normalized = (name || '').trim().toLowerCase();
  if (!normalized) return undefined;

  const exactMap = phase === 'In Possession' ? IP_ROLE_BY_LOWER_NAME : OOP_ROLE_BY_LOWER_NAME;
  const exact = exactMap.get(normalized);
  if (exact) return exact;

  const catalog = phase === 'In Possession' ? IN_POSSESSION_ROLES : OUT_OF_POSSESSION_ROLES;
  let bestMatch: Fm27RoleItem | undefined;
  let bestLength = 0;
  for (let i = 0; i < catalog.length; i++) {
    const candidate = catalog[i];
    const candidateLower = candidate.name.toLowerCase();
    if (candidateLower.length > bestLength && normalized.includes(candidateLower)) {
      bestMatch = candidate;
      bestLength = candidateLower.length;
    }
  }
  return bestMatch;
}

export const CANONICAL_POSITION_GROUP_TO_CODES: Readonly<Record<string, readonly string[]>> = {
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

/**
 * Resolves deduplicated canonical position codes across all declared FM27 role
 * `positionGroups`. Shared by `fm27RoleMatcher.ts` and `dualPhaseRoleEngine.ts`.
 */
export function resolveRolePositionCodes(positionGroups: readonly string[]): string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  for (let i = 0; i < positionGroups.length; i++) {
    const groupCodes = CANONICAL_POSITION_GROUP_TO_CODES[positionGroups[i]];
    if (!groupCodes) continue;
    for (let j = 0; j < groupCodes.length; j++) {
      const code = groupCodes[j];
      if (!seen.has(code)) {
        seen.add(code);
        codes.push(code);
      }
    }
  }
  return codes;
}

/**
 * Returns the canonical list of position groups declared by an FM27 role,
 * falling back to `[role.positionGroup]` for ad-hoc role objects without `positionGroups`.
 */
export function getRolePositionGroups(
  role: Pick<Fm27RoleItem, 'positionGroup' | 'positionGroups'>,
): readonly string[] {
  return role.positionGroups && role.positionGroups.length > 0
    ? role.positionGroups
    : [role.positionGroup];
}

export const CANONICAL_POSITION_GROUP_TO_UI_BUCKET: Readonly<Record<string, string>> = {
  Goalkeeper: 'Goalkeeper',
  'Centre-back': 'Centre-Back',
  'Wide centre-back': 'Centre-Back',
  'Full-back': 'Full-Back / Wing-Back',
  'Wing-back': 'Full-Back / Wing-Back',
  'Defensive midfield': 'Defensive Midfielder',
  'Central midfield': 'Central Midfielder',
  'Attacking midfield': 'Attacking Midfielder',
  'Wide midfield': 'Wide Midfielder / Winger',
  'Wide attack': 'Wide Midfielder / Winger',
  Striker: 'Striker',
};

/**
 * Resolves the deduplicated UI position buckets a role is eligible for,
 * derived from its canonical `positionGroups` (falling back to `role.positionGroup`).
 */
export function getRoleUiPositionBuckets(
  role: Pick<Fm27RoleItem, 'positionGroup' | 'positionGroups'>,
): string[] {
  const canonicalGroups = getRolePositionGroups(role);
  const seen = new Set<string>();
  const buckets: string[] = [];
  for (let i = 0; i < canonicalGroups.length; i++) {
    const group = canonicalGroups[i];
    const bucket = CANONICAL_POSITION_GROUP_TO_UI_BUCKET[group] ?? group;
    const key = bucket.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      buckets.push(bucket);
    }
  }
  return buckets;
}

/**
 * Returns true when an FM27 role is eligible for the target UI position bucket
 * (e.g., `'Attacking Midfielder'`, `'Central Midfielder'`, `'Defensive Midfielder'`),
 * matching case-insensitively across all canonical `positionGroups`.
 */
export function isRoleEligibleForPositionGroup(
  role: Pick<Fm27RoleItem, 'positionGroup' | 'positionGroups'>,
  targetPositionGroup: string,
): boolean {
  const normalizedTarget = (targetPositionGroup || '').trim().toLowerCase();
  if (!normalizedTarget) return false;
  const buckets = getRoleUiPositionBuckets(role);
  for (let i = 0; i < buckets.length; i++) {
    if (buckets[i].toLowerCase() === normalizedTarget) {
      return true;
    }
  }
  return false;
}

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
  const codeSet = new Set(parseFmPositions(effectivePos));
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
  if (codeSet.has('GK')) {
    const isPassingGk = (attrs.passing || 0) >= 11 && (attrs.decisions || 0) >= 12;
    return {
      ipRole: isPassingGk ? 'Ball-Playing Goalkeeper' : 'No-Nonsense Goalkeeper',
      oopRole: isPassingGk ? 'Sweeper Keeper' : 'Line-Holding Keeper',
    };
  }

  // 2. Centre-Back
  if (codeSet.has('DC')) {
    const isBallPlayer = (attrs.passing || 0) >= 11 && (attrs.firstTouch || 0) >= 10;
    const isCovering = (attrs.pace || 0) >= 12 && (attrs.decisions || 0) >= 11;
    return {
      ipRole: isBallPlayer ? 'Ball-Playing Centre-Back' : 'Centre-Back',
      oopRole: isCovering ? 'Covering Centre-Back' : 'Stopping Centre-Back',
    };
  }

  // 3. Full-Back / Wing-Back
  if (codeSet.has('WBL') || codeSet.has('WBR') || codeSet.has('DL') || codeSet.has('DR')) {
    const isAttackingWb = (attrs.pace || 0) >= 13 && (attrs.stamina || 0) >= 11;
    return {
      ipRole: isAttackingWb ? 'Wing-Back' : 'Full-Back',
      oopRole: isAttackingWb ? 'Holding Wing-Back' : 'Holding Full-Back',
    };
  }

  // 4. Defensive Midfielder
  if (codeSet.has('DM') && !codeSet.has('AMC') && !codeSet.has('AML') && !codeSet.has('AMR')) {
    const isHalfBack = (attrs.passing || 0) >= 12 && (attrs.decisions || 0) >= 12;
    const isScreening = (attrs.tackling || 0) >= 11 && (attrs.decisions || 10) >= 11;
    return {
      ipRole: isHalfBack ? 'Half-Back' : 'Defensive Midfielder',
      oopRole: isScreening ? 'Screening Defensive Midfielder' : 'Dropping Defensive Midfielder',
    };
  }

  // 5. Attacking Midfielder (C) — check BEFORE MC so 'AMC' never matches 'MC'
  if (codeSet.has('AMC')) {
    const isPlaymaker = (attrs.passing || 0) >= 13 && (attrs.decisions || 0) >= 12;
    return {
      ipRole: isPlaymaker ? 'Advanced Playmaker' : 'Attacking Midfielder',
      oopRole: 'Tracking Attacking Midfielder',
    };
  }

  // 6. Central Midfielder
  if (codeSet.has('MC')) {
    if ((attrs.passing || 0) >= 13 && (attrs.firstTouch || 0) >= 11) {
      return {
        ipRole: 'Midfield Playmaker',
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
  if (codeSet.has('AML') || codeSet.has('AMR') || codeSet.has('ML') || codeSet.has('MR')) {
    const isInsideForward = (attrs.finishing || 0) >= 11;
    return {
      ipRole: isInsideForward ? 'Inside Forward' : 'Winger',
      oopRole: 'Tracking Winger',
    };
  }

  // 8. Striker / Centre-Forward
  if (codeSet.has('ST')) {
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
    if (!Object.hasOwn(priorities, rawKey)) continue;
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
const KEYS_FB_L: readonly string[] = ['DL'];
const KEYS_FB_R: readonly string[] = ['DR'];
const KEYS_FB_ANY: readonly string[] = ['DL', 'DR'];
const KEYS_WB_L: readonly string[] = ['WBL'];
const KEYS_WB_R: readonly string[] = ['WBR'];
const KEYS_WB_ANY: readonly string[] = ['WBL', 'WBR'];
const KEYS_FB_WB_L: readonly string[] = ['DL', 'WBL'];
const KEYS_FB_WB_R: readonly string[] = ['DR', 'WBR'];
const KEYS_FB_WB_ANY: readonly string[] = ['DL', 'DR', 'WBL', 'WBR'];
const KEYS_DM: readonly string[] = ['DM'];
const KEYS_MC: readonly string[] = ['MC', 'CM'];
const KEYS_WM_L: readonly string[] = ['ML'];
const KEYS_WM_R: readonly string[] = ['MR'];
const KEYS_WM_ANY: readonly string[] = ['ML', 'MR'];
const KEYS_AMC: readonly string[] = ['AMC', 'AM'];
const KEYS_WING_L: readonly string[] = ['AML'];
const KEYS_WING_R: readonly string[] = ['AMR'];
const KEYS_WING_ANY: readonly string[] = ['AML', 'AMR'];
const KEYS_WM_WING_L: readonly string[] = ['ML', 'AML'];
const KEYS_WM_WING_R: readonly string[] = ['MR', 'AMR'];
const KEYS_WM_WING_ANY: readonly string[] = ['ML', 'MR', 'AML', 'AMR'];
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
  if (grp.includes('FULL-BACK') && grp.includes('WING-BACK')) {
    const keys = flank === 'L' ? KEYS_FB_WB_L : flank === 'R' ? KEYS_FB_WB_R : KEYS_FB_WB_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'DL/DR' || grp.includes('FULL-BACK')) {
    const keys = flank === 'L' ? KEYS_FB_L : flank === 'R' ? KEYS_FB_R : KEYS_FB_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'WBL/WBR' || grp.includes('WING-BACK')) {
    const keys = flank === 'L' ? KEYS_WB_L : flank === 'R' ? KEYS_WB_R : KEYS_WB_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'DM' || grp.includes('DEFENSIVE MIDFIELD')) {
    return { keys: KEYS_DM, returnNullIfMissing: false };
  }
  if (grp === 'MC' || grp === 'CM' || grp.includes('CENTRAL MIDFIELD')) {
    return { keys: KEYS_MC, returnNullIfMissing: false };
  }
  if (grp.includes('WIDE MIDFIELD') && (grp.includes('WINGER') || grp.includes('WIDE ATTACK'))) {
    const keys = flank === 'L' ? KEYS_WM_WING_L : flank === 'R' ? KEYS_WM_WING_R : KEYS_WM_WING_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'ML/MR' || grp.includes('WIDE MIDFIELD')) {
    const keys = flank === 'L' ? KEYS_WM_L : flank === 'R' ? KEYS_WM_R : KEYS_WM_ANY;
    return { keys, returnNullIfMissing: false };
  }
  if (grp === 'AMC' || grp === 'AM' || grp.includes('ATTACKING MIDFIELD')) {
    return { keys: KEYS_AMC, returnNullIfMissing: false };
  }
  if (grp === 'AML/AMR' || grp.includes('WINGER') || grp.includes('WIDE ATTACK')) {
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
  return normalizePositionRatingsMap(ratings);
}

function getCombinedPlayerPositionCodes(
  position: string,
  secondaryPositions: string[] | undefined,
): Set<CanonicalFmPositionCode> {
  if (!secondaryPositions || secondaryPositions.length === 0) {
    return parseFmPositionSet(position);
  }
  const combined = [position || '', ...secondaryPositions].filter(Boolean).join(', ');
  return parseFmPositionSet(combined);
}

export function doesPlayerMatchRolePositionGroup(
  position: string,
  secondaryPositions: string[] | undefined,
  positionGroup: string,
  parsedCodes?: ReadonlySet<CanonicalFmPositionCode>,
  flank?: 'L' | 'C' | 'R',
): boolean {
  const codes = parsedCodes ?? getCombinedPlayerPositionCodes(position, secondaryPositions);
  if (codes.size === 0) return false;
  const grp = (positionGroup || '').toUpperCase();
  if (grp === 'GK' || grp.includes('GOALKEEPER')) {
    return codes.has('GK');
  }
  if (grp === 'DC' || grp.includes('CENTRE-BACK') || grp.includes('CENTER-BACK')) {
    return codes.has('DC');
  }
  if (grp.includes('FULL-BACK') && grp.includes('WING-BACK')) {
    if (flank === 'L') return codes.has('DL') || codes.has('WBL');
    if (flank === 'R') return codes.has('DR') || codes.has('WBR');
    return codes.has('DL') || codes.has('DR') || codes.has('WBL') || codes.has('WBR');
  }
  if (grp === 'DL/DR' || grp.includes('FULL-BACK')) {
    if (flank === 'L') return codes.has('DL');
    if (flank === 'R') return codes.has('DR');
    return codes.has('DL') || codes.has('DR');
  }
  if (grp === 'WBL/WBR' || grp.includes('WING-BACK')) {
    if (flank === 'L') return codes.has('WBL');
    if (flank === 'R') return codes.has('WBR');
    return codes.has('WBL') || codes.has('WBR');
  }
  if (grp === 'DM' || grp.includes('DEFENSIVE MIDFIELD')) {
    return codes.has('DM');
  }
  if (grp === 'MC' || grp === 'CM' || grp.includes('CENTRAL MIDFIELD')) {
    return codes.has('MC');
  }
  if (grp.includes('WIDE MIDFIELD') && (grp.includes('WINGER') || grp.includes('WIDE ATTACK'))) {
    if (flank === 'L') return codes.has('ML') || codes.has('AML');
    if (flank === 'R') return codes.has('MR') || codes.has('AMR');
    return codes.has('ML') || codes.has('MR') || codes.has('AML') || codes.has('AMR');
  }
  if (grp === 'ML/MR' || grp.includes('WIDE MIDFIELD')) {
    if (flank === 'L') return codes.has('ML');
    if (flank === 'R') return codes.has('MR');
    return codes.has('ML') || codes.has('MR');
  }
  if (grp === 'AMC' || grp === 'AM' || grp.includes('ATTACKING MIDFIELD')) {
    return codes.has('AMC');
  }
  if (grp === 'AML/AMR' || grp.includes('WINGER') || grp.includes('WIDE ATTACK')) {
    if (flank === 'L') return codes.has('AML');
    if (flank === 'R') return codes.has('AMR');
    return codes.has('AML') || codes.has('AMR');
  }
  if (grp === 'ST' || grp === 'STC' || grp.includes('STRIKER') || grp.includes('FORWARD')) {
    return codes.has('ST');
  }
  return false;
}

export function getRolePositionFamiliarity(
  player: Pick<PlayerRecord, 'position' | 'secondaryPositions' | 'positionRatings'>,
  positionGroup: string,
  flank?: 'L' | 'C' | 'R',
  indexedRatings?: ReadonlyMap<string, number> | null,
): number | null {
  const resolvedRatings =
    indexedRatings !== undefined
      ? indexedRatings
      : indexPositionRatingsUpper(player.positionRatings);
  if (resolvedRatings === null || resolvedRatings.size === 0) return null;
  const { keys, returnNullIfMissing } = getPositionGroupRatingSpec(positionGroup, flank);
  let best: number | null = null;
  for (let i = 0; i < keys.length; i++) {
    const val = resolvedRatings.get(keys[i]);
    if (typeof val === 'number' && (best === null || val > best)) {
      best = val;
    }
  }
  // If an older cached save omitted ST/STC from positionRatings altogether, fall back
  // to the player's position text instead of erroneously scoring strikers as 1/20.
  if (returnNullIfMissing && best === null) return null;
  return best ?? 1;
}

export function doesPlayerMatchRolePositionGroups(
  position: string,
  secondaryPositions: string[] | undefined,
  positionGroups: readonly string[],
  parsedCodes?: ReadonlySet<CanonicalFmPositionCode>,
  flank?: 'L' | 'C' | 'R',
): boolean {
  if (positionGroups.length === 0) return false;
  const codes = parsedCodes ?? getCombinedPlayerPositionCodes(position, secondaryPositions);
  if (codes.size === 0) return false;
  for (let i = 0; i < positionGroups.length; i++) {
    if (
      doesPlayerMatchRolePositionGroup(
        position,
        secondaryPositions,
        positionGroups[i],
        codes,
        flank,
      )
    ) {
      return true;
    }
  }
  return false;
}

export function getBestRolePositionFamiliarity(
  player: Pick<PlayerRecord, 'position' | 'secondaryPositions' | 'positionRatings'>,
  positionGroups: readonly string[],
  flank?: 'L' | 'C' | 'R',
  indexedRatings?: ReadonlyMap<string, number> | null,
): number | null {
  let best: number | null = null;
  for (let i = 0; i < positionGroups.length; i++) {
    const fam = getRolePositionFamiliarity(player, positionGroups[i], flank, indexedRatings);
    if (fam !== null && (best === null || fam > best)) {
      best = fam;
    }
  }
  return best;
}

function isGoalkeeperPositionGroup(positionGroup: string): boolean {
  const upper = (positionGroup || '').toUpperCase();
  return upper === 'GK' || upper.includes('GOALKEEPER');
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
    primaryPositionCodes?: ReadonlySet<CanonicalFmPositionCode>;
    combinedPositionCodes?: ReadonlySet<CanonicalFmPositionCode>;
    isGoalkeeper?: boolean;
    customRoleWeights?: RoleWeightOverridesMap | null;
  },
): number | null {
  const spec = COMPILED_ROLE_ATTRIBUTES.get(role) ?? compileRoleAttributeSpec(role);
  if (spec.primary.length === 0 && spec.secondary.length === 0) return null;

  const customWeights = resolveRoleWeightOverride(
    slotContext?.customRoleWeights,
    role.phase === 'Out of Possession' ? 'out' : 'in',
    role.name,
  );
  let baseScore = computeWeightedAttributeFit(
    spec,
    player.attributes,
    customWeights ? { customWeights } : undefined,
  );
  if (baseScore === null) return null;
  const isGkPlayer = resolveIsGoalkeeperPlayer(
    player,
    slotContext?.isGoalkeeper,
    slotContext?.indexedPositionRatings,
  );
  const effectivePosGroups = slotContext?.positionGroup
    ? [slotContext.positionGroup]
    : getRolePositionGroups(role);
  const effectiveFlank = slotContext?.flank;
  const isGkRole = effectivePosGroups.some(isGoalkeeperPositionGroup);
  const familiarity = getBestRolePositionFamiliarity(
    player,
    effectivePosGroups,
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
    doesPlayerMatchRolePositionGroups(
      player.position,
      player.secondaryPositions,
      effectivePosGroups,
      slotContext?.combinedPositionCodes,
      effectiveFlank,
    )
  ) {
    baseScore = Math.min(99, baseScore + 8);
  } else {
    baseScore *= 0.4;
  }

  return Math.round(Math.min(99, Math.max(1, baseScore)));
}

export interface VisibleAttributeHighlight {
  readonly key: PlayerAttributeKey;
  readonly label: string;
  readonly value: number;
}

export interface PureVisibleAttributeFitResult {
  /** Unweighted mean of visible 1–20 key attributes for the role (rounded to 1 decimal place). */
  readonly keyAttrAvg: number;
  /** 0–99 fit percentage derived solely from visible 1–20 key attributes with zero familiarity weighting. */
  readonly fitPct: number;
  /** Up to 3 highest-scoring visible attributes supporting this role. */
  readonly topAttributes: readonly VisibleAttributeHighlight[];
}

/**
 * Pure visible 1–20 attribute scorer for cross-position retraining audits.
 * Evaluates unweighted familiarity fit (no positional familiarity bonus or penalty)
 * and strictly isolates goalkeepers from outfield roles (returns null if GK status mismatches).
 * Uses only visible 1–20 attributes; never reads CA/PA or hidden attributes.
 */
export function scorePlayerPureVisibleAttributeFit(
  player: Pick<PlayerRecord, 'position' | 'attributes'> &
    Partial<Pick<PlayerRecord, 'positionRatings'>>,
  role: Fm27RoleItem,
  precomputed?: {
    primaryPositionCodes?: ReadonlySet<CanonicalFmPositionCode>;
    isGoalkeeper?: boolean;
  },
): PureVisibleAttributeFitResult | null {
  const isGkPlayer = resolveIsGoalkeeperPlayer(player, precomputed?.isGoalkeeper);
  const isGkRole = getRolePositionGroups(role).some(isGoalkeeperPositionGroup);
  if (isGkPlayer !== isGkRole) {
    return null;
  }

  const spec = COMPILED_ROLE_ATTRIBUTES.get(role) ?? compileRoleAttributeSpec(role);
  if (spec.primary.length === 0 && spec.secondary.length === 0) return null;

  const attrs = player.attributes;
  if (!attrs) return null;

  const primaryEntries: Array<VisibleAttributeHighlight & { isPrimary: boolean }> = [];
  let primarySum = 0;
  for (let i = 0; i < spec.primary.length; i++) {
    const key = spec.primary[i];
    const rawVal = attrs[key];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
      const clamped = Math.min(20, Math.max(1, rawVal));
      primarySum += clamped;
      primaryEntries.push({
        key,
        label: FM27_ATTRIBUTE_LABELS[key] ?? key,
        value: clamped,
        isPrimary: true,
      });
    }
  }

  const secondaryEntries: Array<VisibleAttributeHighlight & { isPrimary: boolean }> = [];
  let secondarySum = 0;
  for (let i = 0; i < spec.secondary.length; i++) {
    const key = spec.secondary[i];
    const rawVal = attrs[key];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
      const clamped = Math.min(20, Math.max(1, rawVal));
      secondarySum += clamped;
      secondaryEntries.push({
        key,
        label: FM27_ATTRIBUTE_LABELS[key] ?? key,
        value: clamped,
        isPrimary: false,
      });
    }
  }

  if (primaryEntries.length === 0 && secondaryEntries.length === 0) {
    return null;
  }

  const rawAvg =
    primaryEntries.length > 0
      ? primarySum / primaryEntries.length
      : secondarySum / secondaryEntries.length;
  const keyAttrAvg = roundToOneDecimal(rawAvg);
  const fitPct = Math.round(Math.min(99, Math.max(1, ((rawAvg - 1) / 19) * 100)));

  const candidateAttrs =
    primaryEntries.length >= 3 ? primaryEntries : [...primaryEntries, ...secondaryEntries];
  candidateAttrs.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.label.localeCompare(b.label);
  });

  const topAttributes: VisibleAttributeHighlight[] = candidateAttrs
    .slice(0, 3)
    .map(({ key, label, value }) => ({ key, label, value }));

  return {
    keyAttrAvg,
    fitPct,
    topAttributes,
  };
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

export function isSurplusPlayer(player: PlayerRecord): boolean {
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

export interface RankSquadForRoleOptions {
  /** Exclude unsigned trialists (`onTrial === true`). Defaults to `true`. */
  readonly excludeTrialists?: boolean;
}

export function rankSquadForFm27Role(
  players: PlayerRecord[],
  role: Fm27RoleItem,
  limit = 5,
  indexedSquad?: IndexedSquadContext,
  options?: RankSquadForRoleOptions,
): RankedRoleCandidate[] {
  if (limit <= 0) return [];
  const entries = indexedSquad ? indexedSquad.players : null;
  const count = entries ? entries.length : players.length;
  if (count === 0) return [];

  const excludeTrialists = options?.excludeTrialists ?? true;
  const roleGroups = getRolePositionGroups(role);
  const matched: Array<RankedRoleCandidate & { isSurplus: boolean }> = [];
  for (let i = 0; i < count; i++) {
    const entry = entries ? entries[i] : null;
    const player = entry ? entry.player : players[i];
    if (excludeTrialists && !isActiveClubPlayer(player)) continue;
    const indexedRatings = entry
      ? entry.indexedPositionRatings
      : indexPositionRatingsUpper(player.positionRatings);
    const familiarity = getBestRolePositionFamiliarity(
      player,
      roleGroups,
      undefined,
      indexedRatings,
    );
    const matchedPosition =
      familiarity !== null
        ? familiarity >= 15
        : doesPlayerMatchRolePositionGroups(player.position, player.secondaryPositions, roleGroups);
    if (!matchedPosition) continue;

    const fitPct = scorePlayerForFm27Role(player, role, {
      indexedPositionRatings: indexedRatings,
    });
    if (fitPct === null) continue;

    matched.push({
      player,
      fitPct,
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
  options?: RankSquadForRoleOptions,
): Map<string, RankedRoleCandidate[]> {
  const results = new Map<string, RankedRoleCandidate[]>();
  if (players.length === 0 || limit <= 0 || roles.length === 0) {
    return results;
  }
  const excludeTrialists = options?.excludeTrialists ?? true;
  const eligiblePlayers = excludeTrialists ? players.filter(isActiveClubPlayer) : players;
  const indexedSquad = createIndexedSquadContext(eligiblePlayers);
  for (let i = 0; i < roles.length; i++) {
    const entry = roles[i];
    results.set(
      entry.id,
      rankSquadForFm27Role(eligiblePlayers, entry.role, limit, indexedSquad, options),
    );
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
  precomputed?: {
    indexedPositionRatings?: ReadonlyMap<string, number> | null;
    combinedPositionCodes?: ReadonlySet<CanonicalFmPositionCode>;
  },
): Fm27RoleItem[] {
  const catalog = phase === 'In Possession' ? IN_POSSESSION_ROLES : OUT_OF_POSSESSION_ROLES;
  const indexedRatings =
    precomputed?.indexedPositionRatings !== undefined
      ? precomputed.indexedPositionRatings
      : indexPositionRatingsUpper(player.positionRatings);
  let combinedCodes: ReadonlySet<CanonicalFmPositionCode> | undefined =
    precomputed?.combinedPositionCodes;
  const naturalPool = catalog.filter((role) => {
    const roleGroups = getRolePositionGroups(role);
    const fam = getBestRolePositionFamiliarity(player, roleGroups, undefined, indexedRatings);
    if (fam !== null) return fam >= 15;
    if (combinedCodes === undefined) {
      combinedCodes = getCombinedPlayerPositionCodes(player.position, player.secondaryPositions);
    }
    return doesPlayerMatchRolePositionGroups(
      player.position,
      player.secondaryPositions,
      roleGroups,
      combinedCodes,
    );
  });
  return naturalPool.length > 0 ? naturalPool : catalog;
}

/**
 * Resolves default IP/OOP roles for a player restricted to positions where the player
 * has natural/accomplished familiarity (>= 15/20 when positionRatings is present).
 */
export interface PlayerPositionContext {
  indexedPositionRatings: ReadonlyMap<string, number> | null;
  primaryPositionCodes: ReadonlySet<CanonicalFmPositionCode>;
  combinedPositionCodes: ReadonlySet<CanonicalFmPositionCode>;
}

export interface PrimaryIpRoleFit {
  role: Fm27RoleItem;
  fitPct: number;
}

export interface ResolvePrimaryIpRoleFitOptions {
  allowCanonicalIpRoleFallback?: boolean;
  nullScoreFallback?: 'infer' | 'firstPoolRole';
  positionContext?: Partial<PlayerPositionContext>;
}

export function buildPlayerPositionContext(
  player: PlayerRecord,
  precomputed?: Partial<PlayerPositionContext>,
): PlayerPositionContext {
  const indexedPositionRatings =
    precomputed?.indexedPositionRatings !== undefined
      ? precomputed.indexedPositionRatings
      : indexPositionRatingsUpper(player.positionRatings);
  const primaryPositionCodes =
    precomputed?.primaryPositionCodes ?? parseFmPositionSet(player.position);
  const combinedPositionCodes =
    precomputed?.combinedPositionCodes ??
    (player.secondaryPositions && player.secondaryPositions.length > 0
      ? getCombinedPlayerPositionCodes(player.position, player.secondaryPositions)
      : primaryPositionCodes);
  return {
    indexedPositionRatings,
    primaryPositionCodes,
    combinedPositionCodes,
  };
}

export function resolvePrimaryIpRoleFit(
  player: PlayerRecord,
  options: ResolvePrimaryIpRoleFitOptions = {},
): PrimaryIpRoleFit | null {
  const slotContext = buildPlayerPositionContext(player, options.positionContext);
  const naturalRoles = getNaturalRolesForPlayer(player, 'In Possession', {
    indexedPositionRatings: slotContext.indexedPositionRatings,
    combinedPositionCodes: slotContext.combinedPositionCodes,
  });
  const pool =
    naturalRoles.length > 0 ? naturalRoles : FM27_ROLES.filter((r) => r.phase === 'In Possession');

  const trimmedIpRole = player.ipRole?.trim();
  if (trimmedIpRole) {
    const lowerIpRole = trimmedIpRole.toLowerCase();
    const fromPool = pool.find((r) => r.name.toLowerCase() === lowerIpRole);
    if (fromPool) {
      return {
        role: fromPool,
        fitPct: scorePlayerForFm27Role(player, fromPool, slotContext) ?? 0,
      };
    }
    if (options.allowCanonicalIpRoleFallback) {
      const canonical = findCanonicalFm27Role(trimmedIpRole, 'In Possession');
      if (canonical) {
        return {
          role: canonical,
          fitPct: scorePlayerForFm27Role(player, canonical, slotContext) ?? 0,
        };
      }
    }
  }

  if (pool.length === 0) return null;

  let bestRole: Fm27RoleItem | null = null;
  let bestScore = -1;
  for (let i = 0; i < pool.length; i++) {
    const role = pool[i];
    const score = scorePlayerForFm27Role(player, role, slotContext);
    if (score !== null && score > bestScore) {
      bestScore = score;
      bestRole = role;
    }
  }

  if (bestRole !== null) {
    return { role: bestRole, fitPct: bestScore };
  }

  if (options.nullScoreFallback === 'firstPoolRole') {
    return { role: pool[0], fitPct: 0 };
  }

  const inferred = inferFm27Roles(player.position, player.attributes, player.positionRatings);
  const fallbackRole = pool.find((r) => r.name === inferred.ipRole) ?? pool[0];
  return fallbackRole ? { role: fallbackRole, fitPct: 0 } : null;
}

export function resolveNaturalDefaultRoles(
  player: PlayerRecord,
  precomputed?: {
    ipNaturalRoles?: readonly Fm27RoleItem[];
    oopNaturalRoles?: readonly Fm27RoleItem[];
    indexedPositionRatings?: ReadonlyMap<string, number> | null;
    primaryPositionCodes?: ReadonlySet<CanonicalFmPositionCode>;
    combinedPositionCodes?: ReadonlySet<CanonicalFmPositionCode>;
    customRoleWeights?: RoleWeightOverridesMap | null;
  },
): {
  ipRole: string;
  oopRole: string;
} {
  const slotContext = buildPlayerPositionContext(player, precomputed);
  const { indexedPositionRatings, combinedPositionCodes } = slotContext;
  const scoreContext = precomputed?.customRoleWeights
    ? { ...slotContext, customRoleWeights: precomputed.customRoleWeights }
    : slotContext;

  let cachedInferred: { ipRole: string; oopRole: string } | null = null;
  const getInferred = () => {
    if (cachedInferred === null) {
      cachedInferred = inferFm27Roles(player.position, player.attributes, player.positionRatings);
    }
    return cachedInferred;
  };

  const pickRole = (
    currentName: string | undefined,
    phase: 'In Possession' | 'Out of Possession',
    precomputedPool: readonly Fm27RoleItem[] | undefined,
  ): string => {
    const naturalPool =
      precomputedPool ??
      getNaturalRolesForPlayer(player, phase, {
        indexedPositionRatings,
        combinedPositionCodes,
      });
    const trimmedName = currentName?.trim();
    const existing = trimmedName
      ? naturalPool.find((r) => r.name.toLowerCase() === trimmedName.toLowerCase())
      : undefined;
    if (existing) {
      return existing.name;
    }

    let bestName: string | null = null;
    let bestScore = -1;
    for (let i = 0; i < naturalPool.length; i++) {
      const role = naturalPool[i];
      const score = scorePlayerForFm27Role(player, role, scoreContext);
      if (score !== null && score > bestScore) {
        bestScore = score;
        bestName = role.name;
      }
    }
    if (bestName !== null) return bestName;
    const inferred = getInferred();
    return phase === 'In Possession' ? inferred.ipRole : inferred.oopRole;
  };

  return {
    ipRole: pickRole(player.ipRole, 'In Possession', precomputed?.ipNaturalRoles),
    oopRole: pickRole(player.oopRole, 'Out of Possession', precomputed?.oopNaturalRoles),
  };
}
