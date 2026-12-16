import { PlayerRecord } from '../types/fm27';
import { isPlaceholderValue } from './displayValue';
import { classifyPositionGroup } from './positionGroup';

import { isSuspensionActiveForCompetition } from './bestXiSolver';
import {
  ClubDnaPillarWeights,
  DEFAULT_CLUB_DNA_WEIGHTS,
  evaluatePlayerClubDna,
  loadPersistedClubDnaWeights,
} from './clubDnaEngine';
import {
  ContractStandingInsight,
  DevelopmentAdvice,
  DurabilityAssessment,
  PhysicalVerdictCard,
  evaluateContractStanding,
  evaluateDevelopmentAdvice,
  evaluateDurability,
  evaluatePhysicalVerdict,
  getRealShirtNumber,
} from './playerCardAnalysis';

export {
  MISSING_VALUE,
  formatAge,
  formatContractExpiry,
  formatNation,
  formatShortContractExpiry,
  isPlaceholderValue,
} from './displayValue';

export type SquadViewPresetId =
  'overview' | 'durability' | 'stats' | 'physical' | 'attributes' | 'contracts';

export type PositionGroupFilter = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';
export type SquadUnitFilter = 'FIRST_TEAM' | 'YOUTH_RESERVES' | 'ALL';
export type AvailabilityFilter = 'ALL' | 'AVAILABLE' | 'UNAVAILABLE' | 'EXPIRING';

export type SquadAttributeSortKey =
  | 'attr_pace'
  | 'attr_acceleration'
  | 'attr_stamina'
  | 'attr_naturalFitness'
  | 'attr_strength'
  | 'attr_jumpingReach'
  | 'attr_agility'
  | 'attr_balance'
  | 'attr_passing'
  | 'attr_firstTouch'
  | 'attr_technique'
  | 'attr_dribbling'
  | 'attr_finishing'
  | 'attr_crossing'
  | 'attr_longShots'
  | 'attr_heading'
  | 'attr_tackling'
  | 'attr_marking'
  | 'attr_corners'
  | 'attr_freeKicks'
  | 'attr_penalties'
  | 'attr_longThrows'
  | 'attr_decisions'
  | 'attr_vision'
  | 'attr_anticipation'
  | 'attr_composure'
  | 'attr_offTheBall'
  | 'attr_positioning'
  | 'attr_workRate'
  | 'attr_teamwork'
  | 'attr_concentration'
  | 'attr_determination'
  | 'attr_leadership'
  | 'attr_bravery'
  | 'attr_aggression'
  | 'attr_flair'
  | 'attr_reflexes'
  | 'attr_handling'
  | 'attr_aerialReach'
  | 'attr_commandOfArea'
  | 'attr_oneOnOnes'
  | 'attr_communication'
  | 'attr_kicking'
  | 'attr_throwing'
  | 'attr_rushingOut'
  | 'attr_punching'
  | 'attr_eccentricity';

export type SquadSortKey =
  | 'position'
  | 'stars'
  | 'potential'
  | 'roleFit'
  | 'metaScore'
  | 'dna'
  | 'age'
  | 'name'
  | 'rating'
  | 'apps'
  | 'appearances'
  | 'goals'
  | 'assists'
  | 'xGI'
  | 'xG'
  | 'xA'
  | 'xGPer90'
  | 'xAPer90'
  | 'prPassesPer90'
  | 'drbPer90'
  | 'pressuresPer90'
  | 'pressureSuccessPct'
  | 'intPer90'
  | 'tckPct'
  | 'hdrPct'
  | 'xGPrevented'
  | 'savesTotal'
  | 'engine'
  | 'durability'
  | 'condition'
  | 'sharpness'
  | 'morale'
  | 'heightCm'
  | 'wage'
  | 'value'
  | 'expiry'
  | SquadAttributeSortKey;

export type SquadColumnId =
  | 'pos'
  | 'age'
  | 'stars'
  | 'roles'
  | 'durability'
  | 'dna'
  | 'availability'
  | 'staminaFit'
  | 'badges'
  | 'foot'
  | 'condSharp'
  | 'morale'
  | 'apps'
  | 'rating'
  | 'goalsXg'
  | 'assistsXa'
  | 'prPasses'
  | 'duels'
  | 'last5'
  | 'engine'
  | 'physCore'
  | 'speedJump'
  | 'heightFoot'
  | 'mentalKey'
  | 'techKey'
  | 'wage'
  | 'expiry'
  | 'renewalRisk'
  | 'value'
  | 'status'
  | 'devStage';

export interface SquadColumnMeta {
  id: SquadColumnId;
  label: string;
  shortLabel: string;
  align: 'left' | 'right';
  sortKey?: SquadSortKey;
  group: SquadViewPresetId;
}

export interface SquadViewPreset {
  id: SquadViewPresetId;
  label: string;
  shortLabel: string;
  description: string;
  defaultColumns: SquadColumnId[];
  cardMetrics: SquadColumnId[];
}

export const SQUAD_COLUMNS: Record<SquadColumnId, SquadColumnMeta> = {
  pos: {
    id: 'pos',
    label: 'Position',
    shortLabel: 'Pos',
    align: 'left',
    sortKey: 'position',
    group: 'overview',
  },
  age: {
    id: 'age',
    label: 'Age',
    shortLabel: 'Age',
    align: 'right',
    sortKey: 'age',
    group: 'overview',
  },
  stars: {
    id: 'stars',
    label: 'Ability / Pot',
    shortLabel: 'Stars',
    align: 'right',
    sortKey: 'stars',
    group: 'overview',
  },
  roles: {
    id: 'roles',
    label: 'IP / OOP Role',
    shortLabel: 'Role',
    align: 'left',
    group: 'overview',
  },
  durability: {
    id: 'durability',
    label: 'Durability',
    shortLabel: 'Durability',
    align: 'left',
    sortKey: 'durability',
    group: 'durability',
  },
  dna: {
    id: 'dna',
    label: 'Club DNA Fit',
    shortLabel: 'DNA Fit',
    align: 'right',
    sortKey: 'dna',
    group: 'overview',
  },
  availability: {
    id: 'availability',
    label: 'Availability',
    shortLabel: 'Avail.',
    align: 'left',
    group: 'durability',
  },
  staminaFit: {
    id: 'staminaFit',
    label: 'Stamina / Nat Fit',
    shortLabel: 'Sta / Fit',
    align: 'right',
    group: 'durability',
  },
  badges: {
    id: 'badges',
    label: 'Scout Badges',
    shortLabel: 'Badges',
    align: 'left',
    group: 'durability',
  },
  foot: {
    id: 'foot',
    label: 'Preferred Foot',
    shortLabel: 'Foot',
    align: 'left',
    group: 'durability',
  },
  condSharp: {
    id: 'condSharp',
    label: 'Condition / Sharpness',
    shortLabel: 'Cond / Sharp',
    align: 'right',
    group: 'durability',
  },
  morale: {
    id: 'morale',
    label: 'Morale',
    shortLabel: 'Morale',
    align: 'left',
    group: 'durability',
  },
  apps: {
    id: 'apps',
    label: 'Apps (Mins)',
    shortLabel: 'Apps',
    align: 'right',
    sortKey: 'apps',
    group: 'stats',
  },
  rating: {
    id: 'rating',
    label: 'Avg Rating',
    shortLabel: 'Rating',
    align: 'right',
    sortKey: 'rating',
    group: 'stats',
  },
  goalsXg: {
    id: 'goalsXg',
    label: 'Goals (xG)',
    shortLabel: 'Gls (xG)',
    align: 'right',
    sortKey: 'goals',
    group: 'stats',
  },
  assistsXa: {
    id: 'assistsXa',
    label: 'Assists (xA)',
    shortLabel: 'Ast (xA)',
    align: 'right',
    sortKey: 'assists',
    group: 'stats',
  },
  prPasses: {
    id: 'prPasses',
    label: 'Prog. Passes /90',
    shortLabel: 'PrP/90',
    align: 'right',
    group: 'stats',
  },
  duels: {
    id: 'duels',
    label: 'Header / Tackle %',
    shortLabel: 'Hdr / Tck',
    align: 'right',
    group: 'stats',
  },
  last5: {
    id: 'last5',
    label: 'Last 5 Form',
    shortLabel: 'Last 5',
    align: 'right',
    group: 'stats',
  },
  engine: {
    id: 'engine',
    label: 'Physical Verdict',
    shortLabel: 'Engine',
    align: 'right',
    sortKey: 'engine',
    group: 'physical',
  },
  physCore: {
    id: 'physCore',
    label: 'Pac / Acc / Sta / JR',
    shortLabel: 'P/A/S/J',
    align: 'right',
    sortKey: 'engine',
    group: 'physical',
  },
  speedJump: {
    id: 'speedJump',
    label: 'Speed / Aerial',
    shortLabel: 'Spd / Air',
    align: 'right',
    group: 'physical',
  },
  heightFoot: {
    id: 'heightFoot',
    label: 'Height / Foot',
    shortLabel: 'Ht / Foot',
    align: 'right',
    group: 'physical',
  },
  mentalKey: {
    id: 'mentalKey',
    label: 'Det / WR / Dec / OtB',
    shortLabel: 'Mental',
    align: 'right',
    group: 'attributes',
  },
  techKey: {
    id: 'techKey',
    label: 'Pas / FT / Fin / Tck',
    shortLabel: 'Technical / GK',
    align: 'right',
    group: 'attributes',
  },
  wage: {
    id: 'wage',
    label: 'Weekly Wage',
    shortLabel: 'Wage',
    align: 'right',
    sortKey: 'wage',
    group: 'contracts',
  },
  expiry: {
    id: 'expiry',
    label: 'Contract Expiry',
    shortLabel: 'Expires',
    align: 'right',
    sortKey: 'expiry',
    group: 'contracts',
  },
  renewalRisk: {
    id: 'renewalRisk',
    label: 'Renewal Risk',
    shortLabel: 'Risk',
    align: 'left',
    sortKey: 'expiry',
    group: 'contracts',
  },
  value: {
    id: 'value',
    label: 'Market Value',
    shortLabel: 'Value',
    align: 'right',
    sortKey: 'value',
    group: 'contracts',
  },
  status: {
    id: 'status',
    label: 'Squad Status',
    shortLabel: 'Status',
    align: 'left',
    group: 'contracts',
  },
  devStage: {
    id: 'devStage',
    label: 'Dev Stage',
    shortLabel: 'Stage',
    align: 'left',
    group: 'contracts',
  },
};

export const SQUAD_VIEW_PRESETS: SquadViewPreset[] = [
  {
    id: 'overview',
    label: 'Overview',
    shortLabel: 'Overview',
    description: 'Core squad snapshot: position, age, stars, durability, Club DNA fit and roles.',
    defaultColumns: ['pos', 'age', 'stars', 'durability', 'dna', 'roles', 'wage'],
    cardMetrics: ['durability', 'dna', 'wage'],
  },
  {
    id: 'durability',
    label: 'Durability & Selection',
    shortLabel: 'Durability',
    description:
      'Stamina, natural fitness, condition/sharpness, injury risk, bans, scout badges and preferred foot.',
    defaultColumns: [
      'pos',
      'durability',
      'staminaFit',
      'condSharp',
      'availability',
      'badges',
      'foot',
    ],
    cardMetrics: ['durability', 'staminaFit', 'condSharp'],
  },
  {
    id: 'stats',
    label: 'Season Stats & Form',
    shortLabel: 'Stats',
    description:
      'Appearances, minutes, average match rating, goals/xG, assists/xA and recent form.',
    defaultColumns: ['pos', 'apps', 'rating', 'goalsXg', 'assistsXa', 'prPasses', 'duels', 'last5'],
    cardMetrics: ['apps', 'rating', 'goalsXg', 'assistsXa'],
  },
  {
    id: 'physical',
    label: 'Physical & Engine',
    shortLabel: 'Physical',
    description:
      'FM27 physical engine score, pace/acceleration/stamina/jumping reach, top speed and height.',
    defaultColumns: ['pos', 'engine', 'physCore', 'speedJump', 'heightFoot', 'durability'],
    cardMetrics: ['engine', 'physCore', 'speedJump'],
  },
  {
    id: 'attributes',
    label: 'Key Attributes',
    shortLabel: 'Attributes',
    description:
      'Core mental and technical attributes (automatically shows GK attributes for goalkeepers).',
    defaultColumns: ['pos', 'age', 'stars', 'mentalKey', 'techKey', 'physCore'],
    cardMetrics: ['mentalKey', 'techKey', 'physCore'],
  },
  {
    id: 'contracts',
    label: 'Contracts & Value',
    shortLabel: 'Contracts',
    description:
      'Weekly wages, contract expiry, renewal risk, market value, squad status and development stage.',
    defaultColumns: ['pos', 'age', 'wage', 'expiry', 'renewalRisk', 'value', 'status', 'devStage'],
    cardMetrics: ['wage', 'expiry', 'renewalRisk', 'value'],
  },
];

export const ALL_CUSTOMISABLE_COLUMNS: SquadColumnId[] = [
  'pos',
  'age',
  'stars',
  'roles',
  'durability',
  'dna',
  'availability',
  'staminaFit',
  'condSharp',
  'badges',
  'foot',
  'morale',
  'apps',
  'rating',
  'goalsXg',
  'assistsXa',
  'prPasses',
  'duels',
  'last5',
  'engine',
  'physCore',
  'speedJump',
  'heightFoot',
  'mentalKey',
  'techKey',
  'wage',
  'expiry',
  'renewalRisk',
  'value',
  'status',
  'devStage',
];

const COLUMN_PREFS_STORAGE_KEY = 'fm27_squad_custom_columns_v1';

export type PersistedColumnMap = Partial<Record<SquadViewPresetId, SquadColumnId[]>>;

export function loadPersistedSquadColumns(): PersistedColumnMap {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(COLUMN_PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: PersistedColumnMap = {};
    for (const preset of SQUAD_VIEW_PRESETS) {
      const list = (parsed as Record<string, unknown>)[preset.id];
      if (Array.isArray(list)) {
        const valid = list.filter(
          (id): id is SquadColumnId => typeof id === 'string' && id in SQUAD_COLUMNS,
        );
        if (valid.length > 0) out[preset.id] = valid;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePersistedSquadColumns(map: PersistedColumnMap): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(COLUMN_PREFS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function getPositionGroup(pos: string): Exclude<PositionGroupFilter, 'ALL'> {
  return classifyPositionGroup(pos);
}

function rankSinglePositionToken(token: string): number {
  const p = token.toUpperCase().trim();
  if (!p) return 8;
  if (p.includes('GK')) return 0;
  if (/\b(DL|LB|WBL)\b/.test(p)) return 1;
  if (/\b(DC|CB)\b|^D\s*\(C\)/.test(p)) return 2;
  if (/\b(DR|RB|WBR)\b/.test(p)) return 3;
  if (/^D\s*\(/.test(p)) return 2;
  if (/\bDM\b/.test(p)) return 4;
  if (/\b(MC|CM|ML|MR|M\s*\()/.test(p)) return 5;
  if (/\b(AMC|AM|AML|AMR|LW|RW)\b/.test(p)) return 6;
  if (/\b(ST|STC|CF|SC)\b/.test(p)) return 7;
  return 8;
}

export function getSquadPositionOrder(pos: string): number {
  const raw = (pos || '').trim();
  if (!raw) return 8;
  const primaryToken = raw.split(/[,/]/)[0]?.trim() || raw;
  const primaryRank = rankSinglePositionToken(primaryToken);
  if (primaryRank < 8) return primaryRank;
  return rankSinglePositionToken(raw);
}

export function extractExpiryYear(expires?: string): string | null {
  if (!expires || isPlaceholderValue(expires)) return null;
  const m = expires.match(/\b(20\d{2})\b/);
  return m ? m[1] : null;
}

export function cleanPlayerNote(notes?: string): string | null {
  if (!notes) return null;
  const trimmed = notes.trim();
  if (!trimmed) return null;
  if (/^synced directly from \.fm save\.?$/i.test(trimmed)) return null;
  if (/^imported from (csv|html|save)\.?$/i.test(trimmed)) return null;
  return trimmed;
}

/**
 * The ONE "has played" predicate. The Squad table and the Analyst squad profile both use it,
 * so a player with 0 recorded minutes can never look "played" in one place and blank in the other.
 */
export function hasPlayerMatchStats(player: PlayerRecord): boolean {
  return (
    (player.minutes || 0) > 0 ||
    (Boolean(player.apps) && player.apps !== '0') ||
    (player.goals || 0) > 0 ||
    (player.assists || 0) > 0 ||
    (typeof player.rating === 'number' && player.rating > 0)
  );
}

export {
  isFirstTeamPlayer,
  countSquadPool,
  describeSquadPool,
  type SquadPoolCounts,
} from './squadPoolSummary';

export function isSquadMissingMatchStats(players: PlayerRecord[]): boolean {
  return players.length > 0 && players.every((p) => !hasPlayerMatchStats(p));
}

export { formatCompactCurrency, formatWeeklyWage } from './formatting';

export function parseAppsCount(apps?: string): number {
  if (!apps) return 0;
  const m = String(apps).match(/\d+/);
  return m ? Number(m[0]) : 0;
}

const DURABILITY_RANK: Record<DurabilityAssessment['tier'], number> = {
  Ironman: 4,
  Reliable: 3,
  'Manage Load': 2,
  Fragile: 1,
  Unrated: 0,
};

export interface EnrichedSquadRow {
  player: PlayerRecord;
  shirtNumber: number | null;
  posGroup: Exclude<PositionGroupFilter, 'ALL'>;
  posOrder: number;
  isGoalkeeper: boolean;
  durability: DurabilityAssessment;
  durabilityRank: number;
  physical: PhysicalVerdictCard;
  dnaFitPct: number;
  dnaArchetype: string;
  bestRoleFitPct: number | null;
  metaCurrent: number | null;
  contract: ContractStandingInsight;
  development: DevelopmentAdvice;
  hasPlayed: boolean;
  isBanned: boolean;
  hasOtherCompBan: boolean;
  otherCompBanLabel: string | null;
  activeBanMatches: number;
  activeBanTooltip: string | null;
  isInjured: boolean;
  isExpiringSoon: boolean;
  expiryYear: string | null;
  optYears: number;
  cleanNote: string | null;
}

export interface SquadExtraScoreMaps {
  roleFitById?: ReadonlyMap<string, number>;
  metaScoreById?: ReadonlyMap<string, number>;
}

export function buildEnrichedSquadRows(
  players: PlayerRecord[],
  dnaWeights?: ClubDnaPillarWeights,
  nextCompetitionName?: string | null,
  divisionBenchmarks?: Parameters<typeof evaluatePlayerClubDna>[3],
  extraScores?: SquadExtraScoreMaps,
  saveDate?: string | null,
): EnrichedSquadRow[] {
  const weights = dnaWeights || loadPersistedClubDnaWeights() || DEFAULT_CLUB_DNA_WEIGHTS;
  return players.map((player) => {
    const posGroup = getPositionGroup(player.position);
    const durability = evaluateDurability(player);
    const physical = evaluatePhysicalVerdict(player);
    const dna = evaluatePlayerClubDna(
      player.position,
      player.attributes,
      weights,
      divisionBenchmarks ?? null,
    );
    const contract = evaluateContractStanding(player, saveDate);
    const development = evaluateDevelopmentAdvice(player, null);
    const bans = Array.isArray(player.activeSuspensions) ? player.activeSuspensions : [];
    const activeNextBan =
      bans.find((b) => isSuspensionActiveForCompetition(b, nextCompetitionName)) || null;
    const otherCompBan = !activeNextBan && bans.length > 0 ? bans[0] : null;
    const displayBan = activeNextBan || otherCompBan;
    const expiryYear = player.onTrial ? null : extractExpiryYear(player.expires);
    const isExpiringSoon = !player.onTrial && contract.renewalRisk === 'Expiring Soon';
    const roleFitRaw = extraScores?.roleFitById?.get(player.id);
    const metaRaw = extraScores?.metaScoreById?.get(player.id);

    return {
      player,
      shirtNumber: getRealShirtNumber(player),
      posGroup,
      posOrder: getSquadPositionOrder(player.position),
      isGoalkeeper: posGroup === 'GK',
      durability,
      durabilityRank: DURABILITY_RANK[durability.tier],
      physical,
      dnaFitPct: dna.overallDnaScore,
      dnaArchetype: dna.bestArchetypeShortLabel,
      bestRoleFitPct:
        typeof roleFitRaw === 'number' && Number.isFinite(roleFitRaw) ? roleFitRaw : null,
      metaCurrent: typeof metaRaw === 'number' && Number.isFinite(metaRaw) ? metaRaw : null,
      contract,
      development,
      hasPlayed: hasPlayerMatchStats(player),
      isBanned: Boolean(activeNextBan),
      hasOtherCompBan: Boolean(otherCompBan),
      otherCompBanLabel: otherCompBan
        ? otherCompBan.scope === 'cup'
          ? 'Cup Ban Only'
          : otherCompBan.scope === 'league'
            ? 'League Ban Only'
            : 'Other-Comp Ban'
        : null,
      activeBanMatches: displayBan?.matchesRemaining ?? 0,
      activeBanTooltip: activeNextBan
        ? `${activeNextBan.competitionName}: ${activeNextBan.reason}`
        : otherCompBan
          ? `${otherCompBan.competitionName} (${otherCompBan.reason}) — Eligible for next match`
          : null,
      isInjured: player.status === 'Injured',
      isExpiringSoon,
      expiryYear,
      optYears: player.contractDetails?.optionalExtensionYears ?? 0,
      cleanNote: cleanPlayerNote(player.notes),
    };
  });
}

export interface NumericRangeFilter {
  min?: number | null;
  max?: number | null;
}

export interface SquadNumericRangeFilters {
  age?: NumericRangeFilter;
  wage?: NumericRangeFilter;
  rating?: NumericRangeFilter;
  ability?: NumericRangeFilter;
  potential?: NumericRangeFilter;
}

export type SquadRoleMatchMode = 'assigned' | 'fit';

export interface SquadAttributeFilterRule {
  id: string;
  key: SquadAttributeSortKey;
  min?: number | null;
  max?: number | null;
}

export const EMPTY_SQUAD_NUMERIC_RANGES: SquadNumericRangeFilters = {
  age: { min: null, max: null },
  wage: { min: null, max: null },
  rating: { min: null, max: null },
  ability: { min: null, max: null },
  potential: { min: null, max: null },
};

export interface SquadFilterOptions {
  unit: SquadUnitFilter;
  search: string;
  posGroup: PositionGroupFilter;
  status: string;
  expiryYear: string;
  availability: AvailabilityFilter;
  sortKey: SquadSortKey;
  sortDir: 'asc' | 'desc';
  ranges?: SquadNumericRangeFilters;
  ipRole?: string;
  oopRole?: string;
  roleMatchMode?: SquadRoleMatchMode;
  roleFitMinPct?: number;
  ipRoleFitById?: ReadonlyMap<string, number>;
  oopRoleFitById?: ReadonlyMap<string, number>;
  attributeRules?: readonly SquadAttributeFilterRule[];
}

export function hasActiveNumericRange(range?: NumericRangeFilter): boolean {
  if (!range) return false;
  return isValidFiniteNumber(range.min) || isValidFiniteNumber(range.max);
}

function matchesNumericRange(value: number | null, range?: NumericRangeFilter): boolean {
  if (!range) return true;
  const hasMin = isValidFiniteNumber(range.min);
  const hasMax = isValidFiniteNumber(range.max);
  if (!hasMin && !hasMax) return true;
  if (value === null) return false;
  if (hasMin && value < (range.min as number)) return false;
  if (hasMax && value > (range.max as number)) return false;
  return true;
}

export function countActiveSecondaryFilters(opts: {
  posGroup: PositionGroupFilter;
  status: string;
  expiryYear: string;
  availability: AvailabilityFilter;
  ranges?: SquadNumericRangeFilters;
  ipRole?: string;
  oopRole?: string;
  attributeRules?: readonly SquadAttributeFilterRule[];
}): number {
  let n = 0;
  if (opts.posGroup !== 'ALL') n += 1;
  if (opts.status !== 'ALL') n += 1;
  if (opts.expiryYear !== 'ALL') n += 1;
  if (opts.availability !== 'ALL') n += 1;
  if (opts.ranges) {
    if (hasActiveNumericRange(opts.ranges.age)) n += 1;
    if (hasActiveNumericRange(opts.ranges.wage)) n += 1;
    if (hasActiveNumericRange(opts.ranges.rating)) n += 1;
    if (hasActiveNumericRange(opts.ranges.ability)) n += 1;
    if (hasActiveNumericRange(opts.ranges.potential)) n += 1;
  }
  if (opts.ipRole && opts.ipRole !== 'ALL') n += 1;
  if (opts.oopRole && opts.oopRole !== 'ALL') n += 1;
  if (opts.attributeRules) {
    for (const rule of opts.attributeRules) {
      if (hasActiveNumericRange(rule)) n += 1;
    }
  }
  return n;
}

function isValidFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function readSquadSortNumericValue(
  row: EnrichedSquadRow,
  sortKey: SquadSortKey,
): number | null {
  const p = row.player;
  if (sortKey.startsWith('attr_')) {
    const attrName = sortKey.slice(5) as keyof PlayerRecord['attributes'];
    const raw = p.attributes?.[attrName];
    return isValidFiniteNumber(raw) && raw > 0 ? raw : null;
  }

  switch (sortKey) {
    case 'position':
      return row.posOrder;
    case 'stars':
      return isValidFiniteNumber(p.ability) && p.ability > 0 ? p.ability : null;
    case 'potential':
      return isValidFiniteNumber(p.potential) && p.potential > 0 ? p.potential : null;
    case 'roleFit':
      return row.bestRoleFitPct;
    case 'metaScore':
      return row.metaCurrent;
    case 'dna':
      return isValidFiniteNumber(row.dnaFitPct) ? row.dnaFitPct : null;
    case 'age':
      return isValidFiniteNumber(p.age) && p.age > 0 ? p.age : null;
    case 'rating':
      return isValidFiniteNumber(p.rating) && p.rating > 0 ? p.rating : null;
    case 'apps':
      return isValidFiniteNumber(p.minutes) ? p.minutes : 0;
    case 'appearances':
      return parseAppsCount(p.apps);
    case 'goals':
      return isValidFiniteNumber(p.goals) ? p.goals : 0;
    case 'assists':
      return isValidFiniteNumber(p.assists) ? p.assists : 0;
    case 'xGI':
      return (isValidFiniteNumber(p.xG) ? p.xG : 0) + (isValidFiniteNumber(p.xA) ? p.xA : 0);
    case 'xG':
      return isValidFiniteNumber(p.xG) ? p.xG : 0;
    case 'xA':
      return isValidFiniteNumber(p.xA) ? p.xA : 0;
    case 'xGPer90':
      return row.hasPlayed && isValidFiniteNumber(p.xGPer90) ? p.xGPer90 : null;
    case 'xAPer90':
      return row.hasPlayed && isValidFiniteNumber(p.xAPer90) ? p.xAPer90 : null;
    case 'prPassesPer90':
      return row.hasPlayed && isValidFiniteNumber(p.prPassesPer90) ? p.prPassesPer90 : null;
    case 'drbPer90':
      return row.hasPlayed && isValidFiniteNumber(p.drbPer90) ? p.drbPer90 : null;
    case 'pressuresPer90':
      if (isValidFiniteNumber(p.pressuresPer90) && p.pressuresPer90 >= 0) {
        return p.pressuresPer90;
      }
      if (
        isValidFiniteNumber(p.pressuresAttempted) &&
        isValidFiniteNumber(p.minutes) &&
        p.minutes > 0
      ) {
        return (p.pressuresAttempted * 90) / p.minutes;
      }
      return null;
    case 'pressureSuccessPct':
      return isValidFiniteNumber(p.pressureSuccessPct) ? p.pressureSuccessPct : null;
    case 'intPer90':
      return row.hasPlayed && isValidFiniteNumber(p.intPer90) ? p.intPer90 : null;
    case 'tckPct':
      return row.hasPlayed && isValidFiniteNumber(p.tckPct) && p.tckPct > 0 ? p.tckPct : null;
    case 'hdrPct':
      return row.hasPlayed && isValidFiniteNumber(p.hdrPct) && p.hdrPct > 0 ? p.hdrPct : null;
    case 'xGPrevented':
      return isValidFiniteNumber(p.xGPrevented) ? p.xGPrevented : null;
    case 'savesTotal':
      return isValidFiniteNumber(p.savesTotal) ? p.savesTotal : null;
    case 'engine':
      return row.physical.score;
    case 'durability':
      return row.durabilityRank;
    case 'condition':
      return isValidFiniteNumber(p.condition) && p.condition > 0 ? p.condition : null;
    case 'sharpness':
      return isValidFiniteNumber(p.sharpness) && p.sharpness > 0 ? p.sharpness : null;
    case 'morale':
      return isValidFiniteNumber(p.rawMorale) && p.rawMorale > 0 ? p.rawMorale : null;
    case 'heightCm':
      return isValidFiniteNumber(p.heightCm) && p.heightCm > 0 ? p.heightCm : null;
    case 'wage':
      return isValidFiniteNumber(p.wagePw) && p.wagePw > 0 ? p.wagePw : null;
    case 'value':
      if (p.marketValueCapped || p.marketValueState === 'capped') return null;
      return isValidFiniteNumber(p.marketValue) && p.marketValue > 0 ? p.marketValue : null;
    case 'expiry':
      return row.expiryYear ? Number(row.expiryYear) : null;
    case 'name':
      return null;
    default:
      return null;
  }
}

function compareNullableNumbers(av: number | null, bv: number | null, dir: 1 | -1): number {
  if (av === null && bv === null) return 0;
  if (av === null) return 1;
  if (bv === null) return -1;
  return (av - bv) * dir;
}

function fallbackAbilityAndNameTieBreak(a: EnrichedSquadRow, b: EnrichedSquadRow): number {
  const starDiff = (b.player.ability || 0) - (a.player.ability || 0);
  if (starDiff !== 0) return starDiff;
  return (a.player.name || '').localeCompare(b.player.name || '');
}

export function filterAndSortSquadRows(
  rows: EnrichedSquadRow[],
  opts: SquadFilterOptions,
): EnrichedSquadRow[] {
  const query = opts.search.trim().toLowerCase();
  const activeIpRole = opts.ipRole && opts.ipRole !== 'ALL' ? opts.ipRole.trim() : '';
  const activeOopRole = opts.oopRole && opts.oopRole !== 'ALL' ? opts.oopRole.trim() : '';
  const activeIpRoleLower = activeIpRole.toLowerCase();
  const activeOopRoleLower = activeOopRole.toLowerCase();
  const roleMatchMode: SquadRoleMatchMode = opts.roleMatchMode ?? 'assigned';
  const roleFitMinPct = isValidFiniteNumber(opts.roleFitMinPct) ? opts.roleFitMinPct : 75;
  const activeAttributeRules = (opts.attributeRules ?? []).filter((rule) =>
    hasActiveNumericRange(rule),
  );

  const filtered = rows.filter((row) => {
    const p = row.player;
    const isFirstTeam = p.teamSlot === undefined || p.teamSlot === 0;
    const matchesUnit =
      opts.unit === 'ALL' || (opts.unit === 'FIRST_TEAM' ? isFirstTeam : !isFirstTeam);
    if (!matchesUnit) return false;

    if (opts.posGroup !== 'ALL' && row.posGroup !== opts.posGroup) return false;
    if (opts.status !== 'ALL' && p.status !== opts.status) return false;
    if (opts.expiryYear !== 'ALL' && row.expiryYear !== opts.expiryYear) return false;

    if (opts.availability === 'AVAILABLE' && (row.isBanned || row.isInjured)) {
      return false;
    }
    if (opts.availability === 'UNAVAILABLE' && !row.isBanned && !row.isInjured) {
      return false;
    }
    if (opts.availability === 'EXPIRING' && !row.isExpiringSoon) {
      return false;
    }

    if (opts.ranges) {
      if (
        hasActiveNumericRange(opts.ranges.age) &&
        !matchesNumericRange(readSquadSortNumericValue(row, 'age'), opts.ranges.age)
      ) {
        return false;
      }
      if (
        hasActiveNumericRange(opts.ranges.wage) &&
        !matchesNumericRange(readSquadSortNumericValue(row, 'wage'), opts.ranges.wage)
      ) {
        return false;
      }
      if (
        hasActiveNumericRange(opts.ranges.rating) &&
        !matchesNumericRange(readSquadSortNumericValue(row, 'rating'), opts.ranges.rating)
      ) {
        return false;
      }
      if (
        hasActiveNumericRange(opts.ranges.ability) &&
        !matchesNumericRange(readSquadSortNumericValue(row, 'stars'), opts.ranges.ability)
      ) {
        return false;
      }
      if (
        hasActiveNumericRange(opts.ranges.potential) &&
        !matchesNumericRange(readSquadSortNumericValue(row, 'potential'), opts.ranges.potential)
      ) {
        return false;
      }
    }

    if (activeIpRole) {
      if (roleMatchMode === 'fit') {
        const fit = opts.ipRoleFitById?.get(p.id);
        if (!isValidFiniteNumber(fit) || fit < roleFitMinPct) return false;
      } else if ((p.ipRole || '').trim().toLowerCase() !== activeIpRoleLower) {
        return false;
      }
    }

    if (activeOopRole) {
      if (roleMatchMode === 'fit') {
        const fit = opts.oopRoleFitById?.get(p.id);
        if (!isValidFiniteNumber(fit) || fit < roleFitMinPct) return false;
      } else if ((p.oopRole || '').trim().toLowerCase() !== activeOopRoleLower) {
        return false;
      }
    }

    for (const rule of activeAttributeRules) {
      if (!matchesNumericRange(readSquadSortNumericValue(row, rule.key), rule)) {
        return false;
      }
    }

    if (query) {
      const hay = [
        p.name,
        p.position,
        p.ipRole,
        p.oopRole,
        p.nation,
        row.durability.tier,
        ...(p.scoutBadges || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }

    return true;
  });

  const dir: 1 | -1 = opts.sortDir === 'asc' ? 1 : -1;

  return filtered.sort((a, b) => {
    if (opts.sortKey === 'name') {
      return (a.player.name || '').localeCompare(b.player.name || '') * dir;
    }
    if (opts.sortKey === 'position') {
      const cmp = a.posOrder - b.posOrder;
      if (cmp !== 0) return cmp * dir;
      return fallbackAbilityAndNameTieBreak(a, b);
    }

    const primaryCmp = compareNullableNumbers(
      readSquadSortNumericValue(a, opts.sortKey),
      readSquadSortNumericValue(b, opts.sortKey),
      dir,
    );
    if (primaryCmp !== 0) return primaryCmp;

    // Smart metric-specific secondary tie-breakers
    if (opts.sortKey === 'stars') {
      const pot = (a.player.potential || 0) - (b.player.potential || 0);
      if (pot !== 0) return pot * dir;
    } else if (opts.sortKey === 'durability') {
      const sta = compareNullableNumbers(a.durability.stamina, b.durability.stamina, dir);
      if (sta !== 0) return sta;
    } else if (opts.sortKey === 'apps') {
      const appDiff = parseAppsCount(a.player.apps) - parseAppsCount(b.player.apps);
      if (appDiff !== 0) return appDiff * dir;
    } else if (opts.sortKey === 'appearances') {
      const minDiff = (a.player.minutes || 0) - (b.player.minutes || 0);
      if (minDiff !== 0) return minDiff * dir;
    } else if (opts.sortKey === 'goals') {
      const xgDiff = (a.player.xG || 0) - (b.player.xG || 0);
      if (xgDiff !== 0) return xgDiff * dir;
    } else if (opts.sortKey === 'assists') {
      const xaDiff = (a.player.xA || 0) - (b.player.xA || 0);
      if (xaDiff !== 0) return xaDiff * dir;
    }

    return fallbackAbilityAndNameTieBreak(a, b);
  });
}

export interface SquadSummaryStats {
  count: number;
  avgAge: number | null;
  totalWagePw: number;
  bannedCount: number;
  injuredCount: number;
  expiringSoonCount: number;
}

export function computeSquadSummary(rows: EnrichedSquadRow[]): SquadSummaryStats {
  if (rows.length === 0) {
    return {
      count: 0,
      avgAge: null,
      totalWagePw: 0,
      bannedCount: 0,
      injuredCount: 0,
      expiringSoonCount: 0,
    };
  }
  let ageSum = 0;
  let ageCount = 0;
  let totalWagePw = 0;
  let bannedCount = 0;
  let injuredCount = 0;
  let expiringSoonCount = 0;

  for (const r of rows) {
    if (typeof r.player.age === 'number' && r.player.age > 0) {
      ageSum += r.player.age;
      ageCount += 1;
    }
    totalWagePw += r.player.wagePw || 0;
    if (r.isBanned) bannedCount += 1;
    if (r.isInjured) injuredCount += 1;
    if (r.isExpiringSoon) expiringSoonCount += 1;
  }

  return {
    count: rows.length,
    avgAge: ageCount > 0 ? Number((ageSum / ageCount).toFixed(1)) : null,
    totalWagePw,
    bannedCount,
    injuredCount,
    expiringSoonCount,
  };
}

export function getDefaultSortDirForKey(key: SquadSortKey): 'asc' | 'desc' {
  if (key === 'position' || key === 'name' || key === 'age' || key === 'expiry') {
    return 'asc';
  }
  return 'desc';
}
