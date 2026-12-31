/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure selectors for the Hire Targets tab (R523 Part B).
 * Reuses `calculateAllStaffRoleRatings` and `formatStaffJobRatings` from `staffRatings.ts`.
 * Preferred job affinity (0–20) is strictly display/filter preference and NEVER blended
 * into 5-star visible-attribute suitability scores.
 */

import type { StaffJobRatings } from '../types/fm27';
import type { StaffMarketAvailability, StaffMarketCandidate } from '../types/fmSave';
import {
  calculateAllStaffRoleRatings,
  formatCompactStaffJobRatings,
  formatStaffJobRatings,
  type StaffRoleRating,
  type StaffRoleRatingKey,
} from './staffRatings';

export type HireAvailabilityFilter = 'all' | StaffMarketAvailability;

export interface HireTargetFilterState {
  availability: HireAvailabilityFilter;
  roleFilter: string; // 'all' or role/department key
  unitFilter: StaffRoleRatingKey | 'all';
  minStars: number; // 0, 2.5, 3, 3.5, 4
  preferredAffinityKey: keyof StaffJobRatings | 'all';
  search: string;
}

export interface ScoredStaffCandidate {
  candidate: StaffMarketCandidate;
  bestRole: StaffRoleRating | null;
  focusedRating: StaffRoleRating | null;
  displayStars: number;
  displayLabel: string;
  affinitySummary: string;
  compactAffinitySummary: string;
  focusedAffinity: number | null;
}

export interface PreScoredStaffCandidate {
  readonly candidate: StaffMarketCandidate;
  readonly ratings: readonly StaffRoleRating[];
  readonly ratingsByKey: ReadonlyMap<StaffRoleRatingKey, StaffRoleRating>;
  readonly bestRole: StaffRoleRating | null;
  readonly affinitySummary: string;
  readonly compactAffinitySummary: string;
  readonly roleLower: string;
  readonly searchText: string;
}

export const HIRE_ROLE_FILTER_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'all', label: 'All Roles' },
  { id: 'coaching', label: 'Coaching (Any)' },
  { id: 'set_piece_coach', label: 'Set Piece Coach' },
  { id: 'goalkeeping_coach', label: 'Goalkeeping Coach' },
  { id: 'fitness_coach', label: 'Fitness Coach' },
  { id: 'scouting', label: 'Scouting & Analysis' },
  { id: 'medical', label: 'Medical & Sports Science' },
];

export const HIRE_UNIT_FILTER_OPTIONS: ReadonlyArray<{
  id: StaffRoleRatingKey | 'all';
  label: string;
}> = [
  { id: 'all', label: 'Any Training Unit' },
  { id: 'att_tac', label: 'Attacking · Tactical' },
  { id: 'att_tech', label: 'Attacking · Technical' },
  { id: 'def_tac', label: 'Defending · Tactical' },
  { id: 'def_tech', label: 'Defending · Technical' },
  { id: 'pos_tac', label: 'Possession · Tactical' },
  { id: 'pos_tech', label: 'Possession · Technical' },
  { id: 'set_pieces', label: 'Set Pieces' },
  { id: 'goalkeeping', label: 'Goalkeeping Coaching' },
  { id: 'fitness', label: 'Fitness · Strength & Quickness' },
  { id: 'scouting', label: 'Scouting (JPA / JPP)' },
  { id: 'analysis', label: 'Performance Analysis' },
  { id: 'medical', label: 'Medical & Sports Science' },
];

export const HIRE_AFFINITY_FILTER_OPTIONS: ReadonlyArray<{
  id: keyof StaffJobRatings | 'all';
  label: string;
}> = [
  { id: 'all', label: 'Any Preferred Job' },
  { id: 'coach', label: 'Prefers Coach (12+)' },
  { id: 'assistant_manager', label: 'Prefers Asst. Manager (12+)' },
  { id: 'set_piece_coach', label: 'Prefers Set Piece Coach (12+)' },
  { id: 'goalkeeping_coach', label: 'Prefers GK Coach (12+)' },
  { id: 'fitness_coach', label: 'Prefers Fitness Coach (12+)' },
  { id: 'scout', label: 'Prefers Scout (12+)' },
  { id: 'chief_data_analyst', label: 'Prefers Data Analyst (12+)' },
  { id: 'physio', label: 'Prefers Physio (12+)' },
  { id: 'sports_scientist', label: 'Prefers Sports Scientist (12+)' },
  { id: 'head_of_youth_development', label: 'Prefers HoYD (12+)' },
];

export const DEFAULT_HIRE_FILTER_STATE: HireTargetFilterState = {
  availability: 'all',
  roleFilter: 'all',
  unitFilter: 'all',
  minStars: 0,
  preferredAffinityKey: 'all',
  search: '',
};

/** Maps a Backroom Action Plan missing role name to a Hire Targets filter preset. */
export function buildFilterPresetForMissingRole(
  roleName: string,
  department?: string,
): Partial<HireTargetFilterState> {
  const r = roleName.toLowerCase();
  const d = (department ?? '').toLowerCase();
  if (r.includes('set piece') || r.includes('set-piece')) {
    return { roleFilter: 'set_piece_coach', unitFilter: 'set_pieces', preferredAffinityKey: 'all' };
  }
  if (r.includes('goalkeep') || r.includes('gk')) {
    return {
      roleFilter: 'goalkeeping_coach',
      unitFilter: 'goalkeeping',
      preferredAffinityKey: 'all',
    };
  }
  if (r.includes('fitness')) {
    return { roleFilter: 'fitness_coach', unitFilter: 'fitness', preferredAffinityKey: 'all' };
  }
  if (r.includes('physio') || r.includes('doctor') || r.includes('sports scien')) {
    return { roleFilter: 'medical', unitFilter: 'medical', preferredAffinityKey: 'all' };
  }
  if (r.includes('analyst')) {
    return { roleFilter: 'scouting', unitFilter: 'analysis', preferredAffinityKey: 'all' };
  }
  if (r.includes('scout') || r.includes('recruitment') || d.includes('scout')) {
    return { roleFilter: 'scouting', unitFilter: 'scouting', preferredAffinityKey: 'all' };
  }
  if (d.includes('medical')) {
    return { roleFilter: 'medical', unitFilter: 'medical', preferredAffinityKey: 'all' };
  }
  return { roleFilter: 'coaching', unitFilter: 'all', preferredAffinityKey: 'all' };
}

/** Maps a Backroom Action Plan weak training unit key to a Hire Targets filter preset. */
export function buildFilterPresetForWeakUnit(unitKey: string): Partial<HireTargetFilterState> {
  const matchedOption = HIRE_UNIT_FILTER_OPTIONS.find((o) => o.id !== 'all' && o.id === unitKey);
  if (matchedOption && matchedOption.id !== 'all') {
    const validKey: StaffRoleRatingKey = matchedOption.id;
    const roleFilter =
      validKey === 'set_pieces'
        ? 'set_piece_coach'
        : validKey === 'goalkeeping'
          ? 'goalkeeping_coach'
          : validKey === 'fitness'
            ? 'fitness_coach'
            : validKey === 'scouting' || validKey === 'analysis'
              ? 'scouting'
              : validKey === 'medical'
                ? 'medical'
                : 'coaching';
    return { roleFilter, unitFilter: validKey, preferredAffinityKey: 'all' };
  }
  return { roleFilter: 'coaching', unitFilter: 'all', preferredAffinityKey: 'all' };
}

function matchesRoleFilter(entry: PreScoredStaffCandidate, roleFilter: string): boolean {
  if (roleFilter === 'all') return true;
  const { candidate, roleLower, ratingsByKey } = entry;
  if (roleFilter === 'set_piece_coach') {
    const rating = ratingsByKey.get('set_pieces');
    return (
      roleLower.includes('set piece') ||
      roleLower.includes('set-piece') ||
      (rating?.stars ?? 0) >= 3.0 ||
      (candidate.jobRatings?.set_piece_coach ?? 0) >= 12
    );
  }
  if (roleFilter === 'goalkeeping_coach') {
    const rating = ratingsByKey.get('goalkeeping');
    return (
      roleLower.includes('goalkeep') ||
      roleLower.includes('gk') ||
      (rating?.stars ?? 0) >= 3.0 ||
      (candidate.jobRatings?.goalkeeping_coach ?? 0) >= 12
    );
  }
  if (roleFilter === 'fitness_coach') {
    const rating = ratingsByKey.get('fitness');
    return (
      roleLower.includes('fitness') ||
      (rating?.stars ?? 0) >= 3.0 ||
      (candidate.jobRatings?.fitness_coach ?? 0) >= 12
    );
  }
  if (roleFilter === 'scouting') {
    return (
      candidate.marketCohort === 'scouting' ||
      roleLower.includes('scout') ||
      roleLower.includes('analyst') ||
      roleLower.includes('recruitment')
    );
  }
  if (roleFilter === 'medical') {
    return (
      candidate.marketCohort === 'medical' ||
      roleLower.includes('physio') ||
      roleLower.includes('doctor') ||
      roleLower.includes('sports scien')
    );
  }
  if (roleFilter === 'coaching') {
    return (
      candidate.marketCohort === 'coaching' ||
      roleLower.includes('coach') ||
      roleLower.includes('manager')
    );
  }
  return true;
}

/**
 * Pre-computes role ratings, key-indexed rating lookup, best role, preferred job
 * affinity summary, and lowercased search fields once per `candidates` reference.
 */
export function preScoreStaffCandidates(
  candidates: readonly StaffMarketCandidate[],
): PreScoredStaffCandidate[] {
  return candidates.map((candidate) => {
    const ratings = calculateAllStaffRoleRatings(candidate.attributes);
    const ratingsByKey = new Map<StaffRoleRatingKey, StaffRoleRating>();
    for (let i = 0; i < ratings.length; i += 1) {
      const rating = ratings[i]!;
      ratingsByKey.set(rating.key, rating);
    }
    // `calculateAllStaffRoleRatings` returns ratings sorted by score descending (non-null first)
    const bestRole = ratings.find((r) => typeof r.stars === 'number') ?? null;
    const roleLower = candidate.role.toLowerCase();
    const searchText =
      `${candidate.name}\0${candidate.role}\0${candidate.club}\0${candidate.nation}`.toLowerCase();

    return {
      candidate,
      ratings,
      ratingsByKey,
      bestRole,
      affinitySummary: formatStaffJobRatings(candidate.jobRatings),
      compactAffinitySummary: formatCompactStaffJobRatings(candidate.jobRatings),
      roleLower,
      searchText,
    };
  });
}

/**
 * Filters and ranks pre-scored staff candidates without recomputing role ratings
 * or formatting job affinity strings.
 */
export function filterPreScoredStaffCandidates(
  preScoredCandidates: readonly PreScoredStaffCandidate[],
  filters: HireTargetFilterState,
): ScoredStaffCandidate[] {
  const q = filters.search.trim().toLowerCase();
  const scored: ScoredStaffCandidate[] = [];

  for (let i = 0; i < preScoredCandidates.length; i += 1) {
    const entry = preScoredCandidates[i]!;
    const { candidate } = entry;
    if (filters.availability !== 'all' && candidate.availability !== filters.availability) {
      continue;
    }
    if (q && !entry.searchText.includes(q)) {
      continue;
    }

    if (!matchesRoleFilter(entry, filters.roleFilter)) {
      continue;
    }

    if (filters.preferredAffinityKey !== 'all') {
      const affVal = candidate.jobRatings?.[filters.preferredAffinityKey];
      if (typeof affVal !== 'number' || affVal < 12) continue;
    }

    const focusedRating =
      filters.unitFilter !== 'all'
        ? (entry.ratingsByKey.get(filters.unitFilter) ?? null)
        : entry.bestRole;

    const displayStars = focusedRating?.stars ?? 0;
    if (filters.minStars > 0 && displayStars < filters.minStars) {
      continue;
    }

    const focusedAffinity =
      filters.preferredAffinityKey !== 'all'
        ? (candidate.jobRatings?.[filters.preferredAffinityKey] ?? null)
        : null;

    scored.push({
      candidate,
      bestRole: entry.bestRole,
      focusedRating,
      displayStars,
      displayLabel: focusedRating?.label ?? candidate.role,
      affinitySummary: entry.affinitySummary,
      compactAffinitySummary: entry.compactAffinitySummary,
      focusedAffinity,
    });
  }

  return scored.sort((a, b) => {
    if (b.displayStars !== a.displayStars) return b.displayStars - a.displayStars;
    if (a.candidate.availability !== b.candidate.availability) {
      return a.candidate.availability === 'free_agent' ? -1 : 1;
    }
    const wageA =
      typeof a.candidate.wagePw === 'number' &&
      Number.isFinite(a.candidate.wagePw) &&
      a.candidate.wagePw > 0
        ? a.candidate.wagePw
        : Number.POSITIVE_INFINITY;
    const wageB =
      typeof b.candidate.wagePw === 'number' &&
      Number.isFinite(b.candidate.wagePw) &&
      b.candidate.wagePw > 0
        ? b.candidate.wagePw
        : Number.POSITIVE_INFINITY;
    if (wageA !== wageB) return wageA - wageB;
    return a.candidate.name.localeCompare(b.candidate.name);
  });
}

export function countStaffMarketAvailability(candidates: readonly StaffMarketCandidate[]): {
  all: number;
  freeAgent: number;
  expiring: number;
} {
  let freeAgent = 0;
  let expiring = 0;
  for (const c of candidates) {
    if (c.availability === 'free_agent') freeAgent += 1;
    else expiring += 1;
  }
  return { all: candidates.length, freeAgent, expiring };
}
