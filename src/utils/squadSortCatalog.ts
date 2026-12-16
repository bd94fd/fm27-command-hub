/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Category-first Squad sorting catalog & active-sort card badge formatter (R132).
 * Uses shared formatters (formatWeeklyWage, formatCompactCurrency, MISSING_VALUE)
 * and zero raw CA/PA.
 */

import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatCompactCurrency,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import {
  readSquadSortNumericValue,
  type EnrichedSquadRow,
  type SquadSortKey,
} from './squadViewHelpers';

export type SquadSortCategoryId = 'core' | 'stats' | 'physical' | 'contracts' | 'attributes';

export interface SquadSortCategoryMeta {
  id: SquadSortCategoryId;
  label: string;
  defaultKey: SquadSortKey;
}

export interface SquadSortOptionMeta {
  value: SquadSortKey;
  label: string;
  shortLabel: string;
  category: SquadSortCategoryId;
}

export const SQUAD_SORT_CATEGORIES: readonly SquadSortCategoryMeta[] = [
  { id: 'core', label: 'Core', defaultKey: 'position' },
  { id: 'stats', label: 'Stats', defaultKey: 'rating' },
  { id: 'physical', label: 'Physical', defaultKey: 'engine' },
  { id: 'contracts', label: 'Contracts', defaultKey: 'wage' },
  { id: 'attributes', label: 'Attributes', defaultKey: 'attr_pace' },
];

export const SQUAD_SORT_OPTIONS: readonly SquadSortOptionMeta[] = [
  // Core (general & overall ratings)
  { value: 'position', label: 'Position (GK → FWD)', shortLabel: 'Pos', category: 'core' },
  { value: 'stars', label: 'Ability Stars', shortLabel: 'Ability', category: 'core' },
  { value: 'potential', label: 'Potential Stars', shortLabel: 'Potential', category: 'core' },
  { value: 'roleFit', label: 'Best Role Fit %', shortLabel: 'Role Fit', category: 'core' },
  { value: 'metaScore', label: 'Meta Score', shortLabel: 'Meta', category: 'core' },
  { value: 'dna', label: 'Club DNA Fit %', shortLabel: 'DNA', category: 'core' },
  { value: 'age', label: 'Age', shortLabel: 'Age', category: 'core' },
  { value: 'name', label: 'Name (A–Z)', shortLabel: 'Name', category: 'core' },

  // Season Stats & Per-90 Output
  { value: 'rating', label: 'Match Rating', shortLabel: 'Rating', category: 'stats' },
  { value: 'apps', label: 'Minutes Played', shortLabel: 'Mins', category: 'stats' },
  { value: 'appearances', label: 'Appearances', shortLabel: 'Apps', category: 'stats' },
  { value: 'goals', label: 'Goals', shortLabel: 'Goals', category: 'stats' },
  { value: 'assists', label: 'Assists', shortLabel: 'Assists', category: 'stats' },
  { value: 'xGI', label: 'xG + xA', shortLabel: 'xG+xA', category: 'stats' },
  { value: 'xG', label: 'Expected Goals (xG)', shortLabel: 'xG', category: 'stats' },
  { value: 'xA', label: 'Expected Assists (xA)', shortLabel: 'xA', category: 'stats' },
  { value: 'xGPer90', label: 'xG / 90', shortLabel: 'xG/90', category: 'stats' },
  { value: 'xAPer90', label: 'xA / 90', shortLabel: 'xA/90', category: 'stats' },
  { value: 'prPassesPer90', label: 'Prog. Passes / 90', shortLabel: 'PrP/90', category: 'stats' },
  { value: 'drbPer90', label: 'Dribbles / 90', shortLabel: 'Drb/90', category: 'stats' },
  { value: 'pressuresPer90', label: 'Pressures / 90', shortLabel: 'Pr/90', category: 'stats' },
  {
    value: 'pressureSuccessPct',
    label: 'Pressure Win %',
    shortLabel: 'Pr Win%',
    category: 'stats',
  },
  { value: 'intPer90', label: 'Interceptions / 90', shortLabel: 'Int/90', category: 'stats' },
  { value: 'tckPct', label: 'Tackle Win %', shortLabel: 'Tck%', category: 'stats' },
  { value: 'hdrPct', label: 'Header Win %', shortLabel: 'Hdr%', category: 'stats' },
  { value: 'xGPrevented', label: 'xG Prevented (GK)', shortLabel: 'xGP', category: 'stats' },
  { value: 'savesTotal', label: 'Saves (GK)', shortLabel: 'Saves', category: 'stats' },

  // Physical, Condition & Availability
  { value: 'engine', label: 'Physical Score', shortLabel: 'Phys', category: 'physical' },
  { value: 'durability', label: 'Durability', shortLabel: 'Durability', category: 'physical' },
  { value: 'condition', label: 'Condition %', shortLabel: 'Cond', category: 'physical' },
  { value: 'sharpness', label: 'Match Sharpness %', shortLabel: 'Sharp', category: 'physical' },
  { value: 'morale', label: 'Morale', shortLabel: 'Morale', category: 'physical' },
  { value: 'heightCm', label: 'Height (cm)', shortLabel: 'Height', category: 'physical' },

  // Contracts & Value
  { value: 'wage', label: 'Weekly Wage', shortLabel: 'Wage', category: 'contracts' },
  { value: 'value', label: 'Market Value', shortLabel: 'Value', category: 'contracts' },
  { value: 'expiry', label: 'Contract Expiry', shortLabel: 'Expires', category: 'contracts' },

  // FM27 Attributes (Physical -> Technical -> Mental -> Goalkeeping)
  { value: 'attr_pace', label: 'Pace', shortLabel: 'Pac', category: 'attributes' },
  { value: 'attr_acceleration', label: 'Acceleration', shortLabel: 'Acc', category: 'attributes' },
  { value: 'attr_stamina', label: 'Stamina', shortLabel: 'Sta', category: 'attributes' },
  {
    value: 'attr_naturalFitness',
    label: 'Natural Fitness',
    shortLabel: 'Nat',
    category: 'attributes',
  },
  { value: 'attr_strength', label: 'Strength', shortLabel: 'Str', category: 'attributes' },
  { value: 'attr_jumpingReach', label: 'Jumping Reach', shortLabel: 'Jum', category: 'attributes' },
  { value: 'attr_agility', label: 'Agility', shortLabel: 'Agi', category: 'attributes' },
  { value: 'attr_balance', label: 'Balance', shortLabel: 'Bal', category: 'attributes' },
  { value: 'attr_passing', label: 'Passing', shortLabel: 'Pas', category: 'attributes' },
  { value: 'attr_firstTouch', label: 'First Touch', shortLabel: 'Fir', category: 'attributes' },
  { value: 'attr_technique', label: 'Technique', shortLabel: 'Tec', category: 'attributes' },
  { value: 'attr_dribbling', label: 'Dribbling', shortLabel: 'Dri', category: 'attributes' },
  { value: 'attr_finishing', label: 'Finishing', shortLabel: 'Fin', category: 'attributes' },
  { value: 'attr_crossing', label: 'Crossing', shortLabel: 'Cro', category: 'attributes' },
  { value: 'attr_longShots', label: 'Long Shots', shortLabel: 'Lon', category: 'attributes' },
  { value: 'attr_heading', label: 'Heading', shortLabel: 'Hea', category: 'attributes' },
  { value: 'attr_tackling', label: 'Tackling', shortLabel: 'Tck', category: 'attributes' },
  { value: 'attr_marking', label: 'Marking', shortLabel: 'Mar', category: 'attributes' },
  { value: 'attr_corners', label: 'Corners', shortLabel: 'Cor', category: 'attributes' },
  { value: 'attr_freeKicks', label: 'Free Kicks', shortLabel: 'Fre', category: 'attributes' },
  { value: 'attr_penalties', label: 'Penalties', shortLabel: 'Pen', category: 'attributes' },
  { value: 'attr_longThrows', label: 'Long Throws', shortLabel: 'LTh', category: 'attributes' },
  { value: 'attr_decisions', label: 'Decisions', shortLabel: 'Dec', category: 'attributes' },
  { value: 'attr_vision', label: 'Vision', shortLabel: 'Vis', category: 'attributes' },
  { value: 'attr_anticipation', label: 'Anticipation', shortLabel: 'Ant', category: 'attributes' },
  { value: 'attr_composure', label: 'Composure', shortLabel: 'Cmp', category: 'attributes' },
  { value: 'attr_offTheBall', label: 'Off The Ball', shortLabel: 'OtB', category: 'attributes' },
  { value: 'attr_positioning', label: 'Positioning', shortLabel: 'Pos', category: 'attributes' },
  { value: 'attr_workRate', label: 'Work Rate', shortLabel: 'Wor', category: 'attributes' },
  { value: 'attr_teamwork', label: 'Teamwork', shortLabel: 'Tea', category: 'attributes' },
  {
    value: 'attr_concentration',
    label: 'Concentration',
    shortLabel: 'Cnt',
    category: 'attributes',
  },
  {
    value: 'attr_determination',
    label: 'Determination',
    shortLabel: 'Det',
    category: 'attributes',
  },
  { value: 'attr_leadership', label: 'Leadership', shortLabel: 'Ldr', category: 'attributes' },
  { value: 'attr_bravery', label: 'Bravery', shortLabel: 'Bra', category: 'attributes' },
  { value: 'attr_aggression', label: 'Aggression', shortLabel: 'Agg', category: 'attributes' },
  { value: 'attr_flair', label: 'Flair', shortLabel: 'Fla', category: 'attributes' },
  { value: 'attr_reflexes', label: 'Reflexes (GK)', shortLabel: 'Ref', category: 'attributes' },
  { value: 'attr_handling', label: 'Handling (GK)', shortLabel: 'Han', category: 'attributes' },
  {
    value: 'attr_aerialReach',
    label: 'Aerial Reach (GK)',
    shortLabel: 'Aer',
    category: 'attributes',
  },
  {
    value: 'attr_commandOfArea',
    label: 'Command of Area (GK)',
    shortLabel: 'Cmd',
    category: 'attributes',
  },
  { value: 'attr_oneOnOnes', label: 'One on Ones (GK)', shortLabel: '1v1', category: 'attributes' },
  {
    value: 'attr_communication',
    label: 'Communication (GK)',
    shortLabel: 'Com',
    category: 'attributes',
  },
  { value: 'attr_kicking', label: 'Kicking (GK)', shortLabel: 'Kic', category: 'attributes' },
  { value: 'attr_throwing', label: 'Throwing (GK)', shortLabel: 'Thr', category: 'attributes' },
  {
    value: 'attr_rushingOut',
    label: 'Rushing Out (GK)',
    shortLabel: 'Rus',
    category: 'attributes',
  },
  { value: 'attr_punching', label: 'Punching (GK)', shortLabel: 'Pun', category: 'attributes' },
  {
    value: 'attr_eccentricity',
    label: 'Eccentricity (GK)',
    shortLabel: 'Ecc',
    category: 'attributes',
  },
];

const OPTION_BY_KEY = new Map<SquadSortKey, SquadSortOptionMeta>(
  SQUAD_SORT_OPTIONS.map((opt) => [opt.value, opt]),
);

export const SQUAD_STATS_SORT_KEYS: ReadonlySet<SquadSortKey> = new Set(
  SQUAD_SORT_OPTIONS.filter((opt) => opt.category === 'stats').map((opt) => opt.value),
);

export function getSortCategoryForKey(key: SquadSortKey): SquadSortCategoryId {
  return OPTION_BY_KEY.get(key)?.category ?? 'core';
}

export function getSortOptionsForCategory(
  category: SquadSortCategoryId,
): readonly SquadSortOptionMeta[] {
  return SQUAD_SORT_OPTIONS.filter((opt) => opt.category === category);
}

export function getDefaultSortKeyForCategory(category: SquadSortCategoryId): SquadSortKey {
  return SQUAD_SORT_CATEGORIES.find((cat) => cat.id === category)?.defaultKey ?? 'position';
}

const ALWAYS_VISIBLE_ON_CARD: ReadonlySet<SquadSortKey> = new Set([
  'position',
  'name',
  'age',
  'stars',
  'potential',
  'wage',
  'expiry',
]);

/**
 * Formats a compact active-sort badge for mobile Squad cards whenever the user
 * sorts by a metric that is not already pinned on the default 3-line card.
 * Returns null for metrics already visible on every card.
 */
export function formatActiveSortBadge(
  row: EnrichedSquadRow,
  sortKey: SquadSortKey,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): { label: string; value: string } | null {
  if (ALWAYS_VISIBLE_ON_CARD.has(sortKey)) return null;
  const meta = OPTION_BY_KEY.get(sortKey);
  if (!meta) return null;

  const p = row.player;
  const num = readSquadSortNumericValue(row, sortKey);

  if (sortKey === 'durability') {
    return { label: meta.shortLabel, value: row.durability.tier };
  }
  if (sortKey === 'morale') {
    return { label: meta.shortLabel, value: p.morale || MISSING_VALUE };
  }
  if (sortKey === 'value') {
    if (p.marketValueCapped || p.marketValueState === 'capped') {
      return { label: meta.shortLabel, value: 'Not for sale' };
    }
    return { label: meta.shortLabel, value: formatCompactCurrency(p.marketValue, currencySymbol) };
  }
  if (num === null) {
    return { label: meta.shortLabel, value: MISSING_VALUE };
  }
  if (sortKey.startsWith('attr_')) {
    return { label: meta.shortLabel, value: String(Math.round(num)) };
  }

  switch (sortKey) {
    case 'roleFit':
    case 'dna':
    case 'condition':
    case 'sharpness':
    case 'pressureSuccessPct':
    case 'tckPct':
    case 'hdrPct':
      return { label: meta.shortLabel, value: `${Math.round(num)}%` };
    case 'metaScore':
      return { label: meta.shortLabel, value: num.toFixed(1) };
    case 'engine':
      return { label: meta.shortLabel, value: String(Math.round(num)) };
    case 'heightCm':
      return { label: meta.shortLabel, value: `${Math.round(num)}cm` };
    case 'rating':
    case 'xG':
    case 'xA':
    case 'xGI':
    case 'xGPer90':
    case 'xAPer90':
      return { label: meta.shortLabel, value: num.toFixed(2) };
    case 'xGPrevented':
      return {
        label: meta.shortLabel,
        value: `${num > 0 ? '+' : ''}${num.toFixed(2)}`,
      };
    case 'prPassesPer90':
    case 'drbPer90':
    case 'pressuresPer90':
    case 'intPer90':
      return { label: meta.shortLabel, value: num.toFixed(1) };
    case 'apps':
      return { label: meta.shortLabel, value: `${Math.round(num)}'` };
    case 'appearances':
    case 'goals':
    case 'assists':
    case 'savesTotal':
      return { label: meta.shortLabel, value: String(Math.round(num)) };
    default:
      return {
        label: meta.shortLabel,
        value: sortKey === 'wage' ? formatWeeklyWage(p.wagePw, currencySymbol) : String(num),
      };
  }
}
