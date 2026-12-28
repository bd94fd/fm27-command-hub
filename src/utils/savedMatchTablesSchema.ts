/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight schema and pure normalizer for Match Log saved record tables
 * (`fm27_saved_match_tables_v1`). Kept free of heavy match-filtering helpers
 * (`matchScopeHelpers.ts` and `opponentConquest.ts`) so `companionStores.ts`
 * stays within startup bundle budgets.
 */

import type {
  MatchCompetitionFilter,
  MatchFormationFilter,
  MatchVenueFilter,
} from './matchScopeHelpers';

export const SAVED_MATCH_TABLES_KEY = 'fm27_saved_match_tables_v1';
export const SAVED_MATCH_TABLES_LIMIT = 12;
export const SAVED_MATCH_TABLE_NAME_MAX_LENGTH = 60;

const VALID_COMPETITION_FILTERS: readonly MatchCompetitionFilter[] = [
  'competitive',
  'league',
  'cup',
  'friendly',
  'all',
];

const VALID_VENUE_FILTERS: readonly MatchVenueFilter[] = ['all', 'H', 'A'];

export interface SavedMatchTableFilters {
  season: string;
  competition: MatchCompetitionFilter;
  venue: MatchVenueFilter;
  formation: MatchFormationFilter;
  opponent: string | null;
}

export interface SavedMatchTable extends SavedMatchTableFilters {
  id: string;
  name: string;
  createdAt: number;
}

export function normalizeSavedMatchTableName(name: string): string {
  const trimmed = name.replace(/[\r\n\t]+/g, ' ').trim();
  if (!trimmed) return '';
  return trimmed.length > SAVED_MATCH_TABLE_NAME_MAX_LENGTH
    ? trimmed.slice(0, SAVED_MATCH_TABLE_NAME_MAX_LENGTH).trimEnd()
    : trimmed;
}

function isValidCompetitionFilter(value: unknown): value is MatchCompetitionFilter {
  return (
    typeof value === 'string' && (VALID_COMPETITION_FILTERS as readonly string[]).includes(value)
  );
}

function isValidVenueFilter(value: unknown): value is MatchVenueFilter {
  return typeof value === 'string' && (VALID_VENUE_FILTERS as readonly string[]).includes(value);
}

function normalizeFilterSeason(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 40) return null;
  return trimmed;
}

function normalizeFilterFormation(value: unknown): MatchFormationFilter | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 60) return null;
  return trimmed;
}

export function normalizeFilterOpponent(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 80) return null;
  return trimmed;
}

export function normalizeSavedMatchTables(raw: unknown): SavedMatchTable[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const out: SavedMatchTable[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Partial<Record<keyof SavedMatchTable, unknown>>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || id.length > 80 || seenIds.has(id)) continue;
    const name = typeof item.name === 'string' ? normalizeSavedMatchTableName(item.name) : '';
    if (!name) continue;
    const season = normalizeFilterSeason(item.season);
    if (!season) continue;
    if (!isValidCompetitionFilter(item.competition)) continue;
    if (!isValidVenueFilter(item.venue)) continue;
    const formation = normalizeFilterFormation(item.formation);
    if (!formation) continue;
    const opponent = normalizeFilterOpponent(item.opponent);
    const createdAt =
      typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : 0;
    seenIds.add(id);
    out.push({
      id,
      name,
      season,
      competition: item.competition,
      venue: item.venue,
      formation,
      opponent,
      createdAt,
    });
    if (out.length >= SAVED_MATCH_TABLES_LIMIT) break;
  }
  return out;
}

export function parseSavedMatchTables(raw: string | null): SavedMatchTable[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  return normalizeSavedMatchTables(parsed);
}
