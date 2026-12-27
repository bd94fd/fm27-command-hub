/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dedicated browser storage module for named Match Log saved record tables
 * (`fm27_saved_match_tables_v1`). Kept separate from `fm27_view_prefs_v1` so
 * short single-string view preferences stay isolated from structured filter
 * tables. Resolves through `resolveBrowserStorage()` to preserve Demo Mode
 * isolation.
 */

import type { MatchLogEntry } from '../types/fm27';
import {
  resolveBrowserStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type StorageLike,
  type StorageWriteResult,
  type WritableStorage,
} from './browserStorage';
import { emitStorageQuotaWarning } from './feedbackBus';
import {
  buildMatchSplitRecord,
  deriveFootballSeasonLabel,
  formatCompetitionFilterLabel,
  matchesEntryCompetitionFilter,
  matchesFormationFilter,
  matchesVenueFilter,
  type MatchCompetitionFilter,
  type MatchFormationFilter,
  type MatchSplitRecord,
  type MatchVenueFilter,
} from './matchScopeHelpers';
import { matchesOpponentFilter } from './opponentConquest';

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

export interface SavedMatchTableSummary {
  table: SavedMatchTable;
  record: MatchSplitRecord;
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

function normalizeFilterOpponent(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 80) return null;
  return trimmed;
}

export function parseSavedMatchTables(raw: string | null): SavedMatchTable[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seenIds = new Set<string>();
  const out: SavedMatchTable[] = [];
  for (const entry of parsed) {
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

export function readSavedMatchTables(
  storage: ReadonlyStorage | null = resolveBrowserStorage(),
): SavedMatchTable[] {
  if (!storage) return [];
  try {
    return parseSavedMatchTables(storage.getItem(SAVED_MATCH_TABLES_KEY));
  } catch {
    return [];
  }
}

export function writeSavedMatchTables(
  tables: SavedMatchTable[],
  storage: WritableStorage | null = resolveBrowserStorage(),
): StorageWriteResult {
  const capped = tables.slice(0, SAVED_MATCH_TABLES_LIMIT);
  const result = writeJsonStorage(SAVED_MATCH_TABLES_KEY, capped, storage);
  if (!result.ok) {
    emitStorageQuotaWarning({
      storeKey: SAVED_MATCH_TABLES_KEY,
      featureLabel: 'Saved match tables',
      quotaExceeded: result.quotaExceeded,
    });
  }
  return result;
}

export function clearSavedMatchTables(
  storage: StorageLike | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return true;
  try {
    storage.removeItem(SAVED_MATCH_TABLES_KEY);
    return true;
  } catch {
    return false;
  }
}

export function createSavedMatchTable(
  existing: SavedMatchTable[],
  input: SavedMatchTableFilters & { name: string; id?: string; createdAt?: number },
): { tables: SavedMatchTable[]; created: SavedMatchTable | null; error?: string } {
  if (existing.length >= SAVED_MATCH_TABLES_LIMIT) {
    return {
      tables: existing,
      created: null,
      error: `Limit of ${SAVED_MATCH_TABLES_LIMIT} saved record tables reached. Delete one before saving another.`,
    };
  }
  const normalizedName = normalizeSavedMatchTableName(input.name);
  if (!normalizedName) {
    return {
      tables: existing,
      created: null,
      error: 'Enter a name for this saved record table.',
    };
  }
  const now = input.createdAt ?? Date.now();
  const baseId = input.id?.trim() || `smt-${now}-${existing.length + 1}`;
  let uniqueId = baseId;
  let suffix = 2;
  const existingIds = new Set(existing.map((t) => t.id));
  while (existingIds.has(uniqueId)) {
    uniqueId = `${baseId}-${suffix}`;
    suffix += 1;
  }
  const created: SavedMatchTable = {
    id: uniqueId,
    name: normalizedName,
    season: input.season.trim() || 'ALL',
    competition: input.competition,
    venue: input.venue,
    formation: input.formation.trim() || 'all',
    opponent: normalizeFilterOpponent(input.opponent),
    createdAt: now,
  };
  return {
    tables: [created, ...existing].slice(0, SAVED_MATCH_TABLES_LIMIT),
    created,
  };
}

export function renameSavedMatchTable(
  tables: SavedMatchTable[],
  id: string,
  nextName: string,
): SavedMatchTable[] {
  const normalizedName = normalizeSavedMatchTableName(nextName);
  if (!normalizedName) return tables;
  return tables.map((table) => (table.id === id ? { ...table, name: normalizedName } : table));
}

export function deleteSavedMatchTable(tables: SavedMatchTable[], id: string): SavedMatchTable[] {
  return tables.filter((table) => table.id !== id);
}

export function filterMatchesForSavedTable(
  matches: MatchLogEntry[],
  table: SavedMatchTableFilters,
): MatchLogEntry[] {
  const seasonScoped =
    !table.season || table.season === 'ALL'
      ? matches
      : matches.filter((m) => deriveFootballSeasonLabel(m.date) === table.season);
  return seasonScoped.filter(
    (m) =>
      matchesEntryCompetitionFilter(m, table.competition, seasonScoped) &&
      matchesVenueFilter(m, table.venue) &&
      matchesFormationFilter(m, table.formation) &&
      matchesOpponentFilter(m, table.opponent),
  );
}

export function computeSavedMatchTableSummary(
  matches: MatchLogEntry[],
  table: SavedMatchTable,
): SavedMatchTableSummary {
  const matched = filterMatchesForSavedTable(matches, table);
  return {
    table,
    record: buildMatchSplitRecord(matched),
  };
}

export function doesSavedTableMatchFilters(
  table: SavedMatchTableFilters,
  active: SavedMatchTableFilters,
): boolean {
  return (
    table.season === active.season &&
    table.competition === active.competition &&
    table.venue === active.venue &&
    table.formation === active.formation &&
    (table.opponent ?? null) === (active.opponent ?? null)
  );
}

export function suggestSavedMatchTableName(
  filters: SavedMatchTableFilters,
  opponentLabel?: string | null,
): string {
  const parts: string[] = [];
  if (filters.venue === 'H') parts.push('Home');
  else if (filters.venue === 'A') parts.push('Away');
  if (filters.competition !== 'all') {
    parts.push(formatCompetitionFilterLabel(filters.competition));
  }
  if (filters.formation && filters.formation !== 'all') {
    parts.push(filters.formation);
  }
  if (filters.opponent) {
    parts.push(`vs ${opponentLabel || filters.opponent}`);
  }
  if (parts.length === 0) {
    parts.push(filters.season === 'ALL' ? 'All Seasons' : `${filters.season} Matches`);
  }
  return normalizeSavedMatchTableName(parts.join(' '));
}
