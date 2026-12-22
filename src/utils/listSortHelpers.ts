/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, deterministic list sorting and filtering helpers shared across
 * Staff Directory, Transfers Squad Advice, Contract Expiry Centre, and Shortlist.
 * Missing numbers (unknown wages, ages, ratings, or contract dates) always sink
 * to the bottom in both ascending and descending modes so `--` rows never crowd
 * the top of a sorted list.
 */

import type { StaffRecord } from '../types/fm27';
import type { ContractCentreRow } from './contractExpiryCentre';
import type { ShortlistTargetAdvice } from './shortlistAdviceEngine';
import type { PlayerTransferAdvice } from './transferAudit';
import { getStaffHeadlineDisplay, staffContractDaysRemaining } from './staffRatings';

export type SortDirection = 'asc' | 'desc';

export interface SortOption<K extends string> {
  readonly id: K;
  readonly label: string;
  readonly defaultDir: SortDirection;
}

function compareNullableNumber(
  a: number | null | undefined,
  b: number | null | undefined,
  dir: SortDirection,
): number {
  const aValid = typeof a === 'number' && Number.isFinite(a);
  const bValid = typeof b === 'number' && Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1;
  if (!bValid) return -1;
  return dir === 'asc' ? a - b : b - a;
}

function comparePositiveNumber(
  a: number | null | undefined,
  b: number | null | undefined,
  dir: SortDirection,
): number {
  const aVal = typeof a === 'number' && Number.isFinite(a) && a > 0 ? a : null;
  const bVal = typeof b === 'number' && Number.isFinite(b) && b > 0 ? b : null;
  return compareNullableNumber(aVal, bVal, dir);
}

const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' });

function compareName(a: string, b: string, dir: SortDirection): number {
  const cmp = NAME_COLLATOR.compare(a, b);
  return dir === 'asc' ? cmp : -cmp;
}

// ---------------------------------------------------------------------------
// 1. Staff Directory
// ---------------------------------------------------------------------------

export type StaffSortKey = 'rating' | 'wage' | 'expiry' | 'age' | 'name';

export const STAFF_SORT_OPTIONS: readonly SortOption<StaffSortKey>[] = [
  { id: 'rating', label: 'Rating', defaultDir: 'desc' },
  { id: 'wage', label: 'Wage', defaultDir: 'desc' },
  { id: 'expiry', label: 'Contract Expiry', defaultDir: 'asc' },
  { id: 'age', label: 'Age', defaultDir: 'asc' },
  { id: 'name', label: 'Name', defaultDir: 'asc' },
];

export function getDefaultSortDir<K extends string>(
  options: readonly SortOption<K>[],
  key: K,
): SortDirection {
  return options.find((opt) => opt.id === key)?.defaultDir ?? 'desc';
}

export function sortStaffDirectory(
  staff: readonly StaffRecord[],
  sortBy: StaffSortKey,
  sortDir: SortDirection,
  saveDate?: string,
): StaffRecord[] {
  return [...staff].sort((a, b) => {
    let diff = 0;
    switch (sortBy) {
      case 'rating':
        diff = compareNullableNumber(
          getStaffHeadlineDisplay(a).stars,
          getStaffHeadlineDisplay(b).stars,
          sortDir,
        );
        break;
      case 'wage':
        diff = comparePositiveNumber(a.wagePw, b.wagePw, sortDir);
        break;
      case 'expiry':
        diff = compareNullableNumber(
          staffContractDaysRemaining(a.expires, saveDate),
          staffContractDaysRemaining(b.expires, saveDate),
          sortDir,
        );
        break;
      case 'age':
        diff = comparePositiveNumber(a.age, b.age, sortDir);
        break;
      case 'name':
        diff = compareName(a.name, b.name, sortDir);
        break;
    }
    if (diff !== 0) return diff;
    return compareName(a.name, b.name, 'asc');
  });
}

// ---------------------------------------------------------------------------
// 2. Transfers -> Squad Advice
// ---------------------------------------------------------------------------

export type SquadAdviceSortKey = 'priority' | 'wage' | 'rating' | 'age' | 'expiry';

export const SQUAD_ADVICE_SORT_OPTIONS: readonly SortOption<SquadAdviceSortKey>[] = [
  { id: 'priority', label: 'Advice Priority', defaultDir: 'asc' },
  { id: 'wage', label: 'Wage', defaultDir: 'desc' },
  { id: 'rating', label: 'Rating', defaultDir: 'desc' },
  { id: 'age', label: 'Age', defaultDir: 'asc' },
  { id: 'expiry', label: 'Contract Expiry', defaultDir: 'asc' },
];

export function sortSquadAdviceItems(
  items: readonly PlayerTransferAdvice[],
  sortBy: SquadAdviceSortKey,
  sortDir: SortDirection,
): PlayerTransferAdvice[] {
  if (sortBy === 'priority') {
    return sortDir === 'asc' ? [...items] : [...items].reverse();
  }

  return [...items].sort((a, b) => {
    let diff = 0;
    switch (sortBy) {
      case 'wage':
        diff = comparePositiveNumber(a.player.wagePw, b.player.wagePw, sortDir);
        break;
      case 'rating':
        diff = comparePositiveNumber(a.player.ability, b.player.ability, sortDir);
        if (diff === 0) {
          diff = comparePositiveNumber(a.player.rating, b.player.rating, sortDir);
        }
        break;
      case 'age':
        diff = comparePositiveNumber(a.player.age, b.player.age, sortDir);
        break;
      case 'expiry':
        diff = compareNullableNumber(a.monthsLeft, b.monthsLeft, sortDir);
        break;
    }
    if (diff !== 0) return diff;
    return compareName(a.player.name, b.player.name, 'asc');
  });
}

// ---------------------------------------------------------------------------
// 3. Transfers -> Contract Expiry Centre
// ---------------------------------------------------------------------------

export type ContractExpiryKindFilter = 'all' | 'player' | 'staff';
export type ContractExpirySortKey = 'expiry' | 'wage' | 'name';

export const CONTRACT_EXPIRY_SORT_OPTIONS: readonly SortOption<ContractExpirySortKey>[] = [
  { id: 'expiry', label: 'Expiry Soonest', defaultDir: 'asc' },
  { id: 'wage', label: 'Wage', defaultDir: 'desc' },
  { id: 'name', label: 'Name', defaultDir: 'asc' },
];

function contractRowDaysLeft(row: ContractCentreRow): number | null {
  if (typeof row.daysLeft === 'number' && Number.isFinite(row.daysLeft)) {
    return row.daysLeft;
  }
  if (typeof row.monthsLeft === 'number' && Number.isFinite(row.monthsLeft)) {
    return row.monthsLeft * 30.44;
  }
  return null;
}

export function filterAndSortContractExpiryRows(
  rows: readonly ContractCentreRow[],
  kindFilter: ContractExpiryKindFilter,
  search: string,
  sortBy: ContractExpirySortKey,
  sortDir: SortDirection,
): ContractCentreRow[] {
  const q = search.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (kindFilter !== 'all' && row.kind !== kindFilter) return false;
    if (!q) return true;
    const hay = `${row.name} ${row.roleLabel} ${row.recommendation} ${row.kind}`.toLowerCase();
    return hay.includes(q);
  });

  return filtered.sort((a, b) => {
    let diff = 0;
    switch (sortBy) {
      case 'expiry':
        diff = compareNullableNumber(contractRowDaysLeft(a), contractRowDaysLeft(b), sortDir);
        if (diff === 0) {
          diff = comparePositiveNumber(a.weeklyWage, b.weeklyWage, 'desc');
        }
        break;
      case 'wage':
        diff = comparePositiveNumber(a.weeklyWage, b.weeklyWage, sortDir);
        break;
      case 'name':
        diff = compareName(a.name, b.name, sortDir);
        break;
    }
    if (diff !== 0) return diff;
    return compareName(a.name, b.name, 'asc');
  });
}

// ---------------------------------------------------------------------------
// 4. Transfers -> Shortlist
// ---------------------------------------------------------------------------

export type ShortlistSortKey =
  | 'upgrade'
  | 'role_fit'
  | 'avg_rating'
  | 'rating_vs_peers'
  | 'goals_per_90'
  | 'assists_per_90'
  | 'xg_delta'
  | 'key_passes_per_90'
  | 'tackles_int_per_90'
  | 'wage'
  | 'age'
  | 'name';

export const SHORTLIST_SORT_OPTIONS: readonly SortOption<ShortlistSortKey>[] = [
  { id: 'upgrade', label: 'Upgrade Score', defaultDir: 'desc' },
  { id: 'role_fit', label: 'Role Fit', defaultDir: 'desc' },
  { id: 'avg_rating', label: 'Avg Rating', defaultDir: 'desc' },
  { id: 'rating_vs_peers', label: 'Rating vs Peers', defaultDir: 'desc' },
  { id: 'goals_per_90', label: 'Goals/90', defaultDir: 'desc' },
  { id: 'assists_per_90', label: 'Assists/90', defaultDir: 'desc' },
  { id: 'xg_delta', label: 'Goals vs xG', defaultDir: 'desc' },
  { id: 'key_passes_per_90', label: 'Key Passes/90', defaultDir: 'desc' },
  { id: 'tackles_int_per_90', label: 'Tck+Int/90', defaultDir: 'desc' },
  { id: 'wage', label: 'Wage', defaultDir: 'asc' },
  { id: 'age', label: 'Age', defaultDir: 'asc' },
  { id: 'name', label: 'Name', defaultDir: 'asc' },
];

export function sortShortlistItems(
  items: readonly ShortlistTargetAdvice[],
  sortBy: ShortlistSortKey,
  sortDir: SortDirection,
): ShortlistTargetAdvice[] {
  return [...items].sort((a, b) => {
    let diff = 0;
    const statsA = a.target.seasonStats;
    const statsB = b.target.seasonStats;
    switch (sortBy) {
      case 'upgrade':
        diff = compareNullableNumber(a.priorityScore, b.priorityScore, sortDir);
        if (diff === 0) {
          diff = compareNullableNumber(a.footballDelta, b.footballDelta, sortDir);
        }
        break;
      case 'role_fit':
        diff = compareNullableNumber(
          Math.max(a.ipRoleFitPct, a.oopRoleFitPct),
          Math.max(b.ipRoleFitPct, b.oopRoleFitPct),
          sortDir,
        );
        if (diff === 0) {
          diff = compareNullableNumber(a.dnaFitPct, b.dnaFitPct, sortDir);
        }
        break;
      case 'avg_rating':
        diff = compareNullableNumber(statsA?.averageRating, statsB?.averageRating, sortDir);
        break;
      case 'rating_vs_peers':
        diff = compareNullableNumber(
          statsA?.ratingVsLeaguePeer,
          statsB?.ratingVsLeaguePeer,
          sortDir,
        );
        break;
      case 'goals_per_90':
        diff = compareNullableNumber(statsA?.goalsPer90, statsB?.goalsPer90, sortDir);
        break;
      case 'assists_per_90':
        diff = compareNullableNumber(statsA?.assistsPer90, statsB?.assistsPer90, sortDir);
        break;
      case 'xg_delta':
        diff = compareNullableNumber(statsA?.goalsMinusXg, statsB?.goalsMinusXg, sortDir);
        break;
      case 'key_passes_per_90':
        diff = compareNullableNumber(statsA?.keyPassesPer90, statsB?.keyPassesPer90, sortDir);
        break;
      case 'tackles_int_per_90':
        diff = compareNullableNumber(statsA?.tacklesIntPer90, statsB?.tacklesIntPer90, sortDir);
        break;
      case 'wage':
        diff = comparePositiveNumber(a.budget.expectedWagePw, b.budget.expectedWagePw, sortDir);
        break;
      case 'age':
        diff = comparePositiveNumber(a.target.age, b.target.age, sortDir);
        break;
      case 'name':
        diff = compareName(a.target.name, b.target.name, sortDir);
        break;
    }
    if (diff !== 0) return diff;
    return compareName(a.target.name, b.target.name, 'asc');
  });
}
