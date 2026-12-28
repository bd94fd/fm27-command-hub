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
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type StorageLike,
  type StorageWriteResult,
  type WritableStorage,
} from './browserStorage';
import { publishCrossTabUpdate } from '../services/crossTabSync';
import { emitStorageQuotaWarning } from './feedbackBus';
import {
  buildMatchSplitRecord,
  deriveFootballSeasonLabel,
  formatCompetitionFilterLabel,
  matchesEntryCompetitionFilter,
  matchesFormationFilter,
  matchesVenueFilter,
  type MatchSplitRecord,
} from './matchScopeHelpers';
import { matchesOpponentFilter } from './opponentConquest';
import {
  normalizeFilterOpponent,
  normalizeSavedMatchTableName,
  normalizeSavedMatchTables,
  parseSavedMatchTables,
  SAVED_MATCH_TABLE_NAME_MAX_LENGTH,
  SAVED_MATCH_TABLES_KEY,
  SAVED_MATCH_TABLES_LIMIT,
  type SavedMatchTable,
  type SavedMatchTableFilters,
} from './savedMatchTablesSchema';

export {
  normalizeSavedMatchTableName,
  normalizeSavedMatchTables,
  parseSavedMatchTables,
  SAVED_MATCH_TABLE_NAME_MAX_LENGTH,
  SAVED_MATCH_TABLES_KEY,
  SAVED_MATCH_TABLES_LIMIT,
  type SavedMatchTable,
  type SavedMatchTableFilters,
};

export interface SavedMatchTableSummary {
  table: SavedMatchTable;
  record: MatchSplitRecord;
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
  } else if (storage && !isMemoryStorage(storage)) {
    publishCrossTabUpdate('savedMatchTables');
  }
  return result;
}

export function clearSavedMatchTables(
  storage: StorageLike | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return true;
  try {
    storage.removeItem(SAVED_MATCH_TABLES_KEY);
    if (!isMemoryStorage(storage)) {
      publishCrossTabUpdate('savedMatchTables', { action: 'clear', revision: 0 });
    }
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
