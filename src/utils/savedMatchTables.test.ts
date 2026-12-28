/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry } from '../types/fm27';
import { createMemoryStorage, type StorageLike } from './browserStorage';
import { subscribeFeedback, __resetFeedbackBusForTests } from './feedbackBus';
import { resetCrossTabSyncForTests } from '../services/crossTabSync';
import { VIEW_PREFS_KEY } from './viewPreferences';
import {
  SAVED_MATCH_TABLE_NAME_MAX_LENGTH,
  SAVED_MATCH_TABLES_KEY,
  SAVED_MATCH_TABLES_LIMIT,
  clearSavedMatchTables,
  computeSavedMatchTableSummary,
  createSavedMatchTable,
  deleteSavedMatchTable,
  doesSavedTableMatchFilters,
  filterMatchesForSavedTable,
  normalizeSavedMatchTableName,
  normalizeSavedMatchTables,
  parseSavedMatchTables,
  readSavedMatchTables,
  renameSavedMatchTable,
  suggestSavedMatchTableName,
  writeSavedMatchTables,
  type SavedMatchTable,
} from './savedMatchTables';

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: overrides.id ?? 'm-1',
    eventNumber: overrides.eventNumber ?? 1,
    date: overrides.date ?? '15/09/2026',
    competition: overrides.competition ?? 'Premier League',
    opponent: overrides.opponent ?? 'Arsenal',
    venue: overrides.venue ?? 'H',
    result: overrides.result ?? 'W',
    score: overrides.score ?? '2 - 0',
    formation: overrides.formation,
    xGFor: overrides.xGFor !== undefined ? overrides.xGFor : 2.1,
    xGAgainst: overrides.xGAgainst !== undefined ? overrides.xGAgainst : 0.7,
    possession: overrides.possession !== undefined ? overrides.possession : 58,
    shotsFor: overrides.shotsFor ?? '16 (7)',
    shotsAgainst: overrides.shotsAgainst ?? '6 (2)',
    cccFor: null,
    cccAgainst: null,
    passCompletion: overrides.passCompletion !== undefined ? overrides.passCompletion : 88,
    goalTimeline: '',
    potm: '',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

test('R882: read/write/clear round-trips fm27_saved_match_tables_v1 without touching fm27_view_prefs_v1', () => {
  const storage = createMemoryStorage({
    [VIEW_PREFS_KEY]: JSON.stringify({ matchesSeason: '2026/27' }),
  });

  const { tables, created } = createSavedMatchTable([], {
    name: 'Home League 4-3-3',
    season: '2026/27',
    competition: 'league',
    venue: 'H',
    formation: '4-3-3 DM Wide',
    opponent: null,
    id: 'tbl-1',
    createdAt: 1_700_000_000_000,
  });
  assert.ok(created);
  assert.equal(tables.length, 1);

  const writeRes = writeSavedMatchTables(tables, storage);
  assert.equal(writeRes.ok, true);
  assert.deepEqual(readSavedMatchTables(storage), tables);
  assert.equal(storage.getItem(VIEW_PREFS_KEY), JSON.stringify({ matchesSeason: '2026/27' }));

  assert.equal(clearSavedMatchTables(storage), true);
  assert.deepEqual(readSavedMatchTables(storage), []);
  assert.equal(storage.getItem(VIEW_PREFS_KEY), JSON.stringify({ matchesSeason: '2026/27' }));
});

test('R882: parseSavedMatchTables ignores corrupt payloads, deduplicates IDs, and caps at 12 entries', () => {
  assert.deepEqual(parseSavedMatchTables(null), []);
  assert.deepEqual(parseSavedMatchTables('{invalid json'), []);
  assert.deepEqual(parseSavedMatchTables(JSON.stringify({ not: 'an array' })), []);

  const many: unknown[] = [
    null,
    'bad',
    {
      id: '',
      name: 'Missing id',
      season: 'ALL',
      competition: 'all',
      venue: 'all',
      formation: 'all',
    },
    {
      id: 'bad-comp',
      name: 'Bad comp',
      season: 'ALL',
      competition: 'bogus',
      venue: 'all',
      formation: 'all',
    },
    {
      id: 'bad-venue',
      name: 'Bad venue',
      season: 'ALL',
      competition: 'all',
      venue: 'N',
      formation: 'all',
    },
    {
      id: 'bad-season',
      name: 'Bad season',
      season: '',
      competition: 'all',
      venue: 'all',
      formation: 'all',
    },
    {
      id: 'bad-form',
      name: 'Bad form',
      season: 'ALL',
      competition: 'all',
      venue: 'all',
      formation: '',
    },
    {
      id: 'dup',
      name: 'First Dup',
      season: 'ALL',
      competition: 'all',
      venue: 'all',
      formation: 'all',
      opponent: '  Arsenal  ',
      createdAt: 10,
    },
    {
      id: 'dup',
      name: 'Second Dup',
      season: 'ALL',
      competition: 'all',
      venue: 'all',
      formation: 'all',
      opponent: null,
      createdAt: 20,
    },
  ];
  for (let i = 1; i <= 15; i += 1) {
    many.push({
      id: `extra-${i}`,
      name: `Table ${i}`,
      season: '2026/27',
      competition: 'league',
      venue: 'H',
      formation: 'all',
      opponent: null,
      createdAt: i,
    });
  }

  const parsed = parseSavedMatchTables(JSON.stringify(many));
  assert.equal(parsed.length, SAVED_MATCH_TABLES_LIMIT);
  assert.equal(parsed[0].id, 'dup');
  assert.equal(parsed[0].name, 'First Dup');
  assert.equal(parsed[0].opponent, 'arsenal');
});

test('R882: createSavedMatchTable enforces 12-entry cap, blank name validation, and unique IDs', () => {
  const blank = createSavedMatchTable([], {
    name: '   ',
    season: 'ALL',
    competition: 'all',
    venue: 'all',
    formation: 'all',
    opponent: null,
  });
  assert.equal(blank.created, null);
  assert.match(blank.error ?? '', /Enter a name/i);

  let list: SavedMatchTable[] = [];
  for (let i = 0; i < SAVED_MATCH_TABLES_LIMIT; i += 1) {
    const res = createSavedMatchTable(list, {
      name: `View ${i + 1}`,
      season: '2026/27',
      competition: 'league',
      venue: 'all',
      formation: 'all',
      opponent: null,
      id: 'same-id',
      createdAt: 100 + i,
    });
    assert.ok(res.created);
    list = res.tables;
  }
  assert.equal(list.length, SAVED_MATCH_TABLES_LIMIT);
  assert.equal(new Set(list.map((t) => t.id)).size, SAVED_MATCH_TABLES_LIMIT);

  const overflow = createSavedMatchTable(list, {
    name: '13th View',
    season: '2026/27',
    competition: 'league',
    venue: 'all',
    formation: 'all',
    opponent: null,
  });
  assert.equal(overflow.created, null);
  assert.equal(overflow.tables.length, SAVED_MATCH_TABLES_LIMIT);
  assert.match(overflow.error ?? '', /Limit of 12/);
});

test('R882: renameSavedMatchTable, deleteSavedMatchTable, and normalizeSavedMatchTableName behave safely', () => {
  assert.equal(normalizeSavedMatchTableName('  Home\n\tLeague  '), 'Home League');
  assert.equal(
    normalizeSavedMatchTableName('x'.repeat(100)).length,
    SAVED_MATCH_TABLE_NAME_MAX_LENGTH,
  );

  const { tables } = createSavedMatchTable([], {
    name: 'Old Name',
    season: '2026/27',
    competition: 'league',
    venue: 'H',
    formation: 'all',
    opponent: null,
    id: 't1',
  });
  assert.equal(renameSavedMatchTable(tables, 't1', '   ')[0].name, 'Old Name');
  const renamed = renameSavedMatchTable(tables, 't1', 'New Name');
  assert.equal(renamed[0].name, 'New Name');
  assert.deepEqual(deleteSavedMatchTable(renamed, 't1'), []);
});

test('R882: writeSavedMatchTables emits quota warning when storage throws QuotaExceededError and handles null/throwing storage', () => {
  __resetFeedbackBusForTests();
  const warnings: string[] = [];
  const unsubscribe = subscribeFeedback((msg) => {
    warnings.push(msg.text);
  });

  try {
    const quotaStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };

    assert.deepEqual(readSavedMatchTables(null), []);
    assert.deepEqual(readSavedMatchTables(quotaStorage), []);
    assert.equal(clearSavedMatchTables(null), true);
    assert.equal(clearSavedMatchTables(quotaStorage), false);

    const res = writeSavedMatchTables([], quotaStorage);
    assert.equal(res.ok, false);
    assert.equal(res.quotaExceeded, true);
    assert.ok(
      warnings.some((text) => text.includes('Saved match tables') && text.includes('full')),
      `Expected storage quota warning, got: ${JSON.stringify(warnings)}`,
    );
  } finally {
    unsubscribe();
  }
});

test('R882: computeSavedMatchTableSummary computes live GP, W-D-L, winPct, PPG, and xGD via buildMatchSplitRecord and updates when matches change', () => {
  const table: SavedMatchTable = {
    id: 'home-league-433',
    name: 'Home League 4-3-3',
    season: '2026/27',
    competition: 'league',
    venue: 'H',
    formation: '4-3-3 DM Wide',
    opponent: null,
    createdAt: 1,
  };

  const initialMatches: MatchLogEntry[] = [
    makeMatch({
      id: 'm1',
      date: '15/09/2026',
      competition: 'Premier League',
      venue: 'H',
      formation: '4-3-3 DM Wide',
      result: 'W',
      score: '3 - 1',
      xGFor: 2.4,
      xGAgainst: 0.9,
    }),
    makeMatch({
      id: 'm2',
      date: '22/09/2026',
      competition: 'Premier League',
      venue: 'H',
      formation: '4-3-3 DM Wide',
      result: 'D',
      score: '1 - 1',
      xGFor: 1.5,
      xGAgainst: 1.2,
    }),
    // Excluded: Away
    makeMatch({
      id: 'm3',
      date: '29/09/2026',
      competition: 'Premier League',
      venue: 'A',
      formation: '4-3-3 DM Wide',
      result: 'L',
      score: '0 - 2',
      xGFor: 0.6,
      xGAgainst: 2.1,
    }),
    // Excluded: Cup
    makeMatch({
      id: 'm4',
      date: '05/10/2026',
      competition: 'FA Cup',
      venue: 'H',
      formation: '4-3-3 DM Wide',
      result: 'W',
      score: '4 - 0',
      xGFor: 3.1,
      xGAgainst: 0.3,
    }),
    // Excluded: Different formation
    makeMatch({
      id: 'm5',
      date: '12/10/2026',
      competition: 'Premier League',
      venue: 'H',
      formation: '4-2-3-1',
      result: 'L',
      score: '0 - 1',
      xGFor: 0.8,
      xGAgainst: 1.1,
    }),
  ];

  const first = computeSavedMatchTableSummary(initialMatches, table);
  assert.equal(first.record.played, 2);
  assert.equal(first.record.won, 1);
  assert.equal(first.record.drawn, 1);
  assert.equal(first.record.lost, 0);
  assert.equal(first.record.winPct, 50);
  assert.equal(first.record.ppg, 2);
  assert.equal(first.record.xgDiff, 1.8);

  // Add a new home league 4-3-3 win -> recalculates automatically
  const updatedMatches = [
    ...initialMatches,
    makeMatch({
      id: 'm6',
      date: '19/10/2026',
      competition: 'Premier League',
      venue: 'H',
      formation: '4-3-3 DM Wide',
      result: 'W',
      score: '2 - 0',
      xGFor: 2.2,
      xGAgainst: 0.5,
    }),
  ];
  const second = computeSavedMatchTableSummary(updatedMatches, table);
  assert.equal(second.record.played, 3);
  assert.equal(second.record.won, 2);
  assert.equal(second.record.drawn, 1);
  assert.equal(second.record.lost, 0);
  assert.equal(second.record.winPct, 67);
  assert.equal(second.record.ppg, 2.33);
  assert.equal(second.record.xgDiff, 3.5);

  // Opponent filter test
  const oppMatches = filterMatchesForSavedTable(updatedMatches, {
    season: 'ALL',
    competition: 'all',
    venue: 'all',
    formation: 'all',
    opponent: 'arsenal',
  });
  assert.equal(oppMatches.length, 6);
});

test('R882: doesSavedTableMatchFilters and suggestSavedMatchTableName cover all filter combinations', () => {
  const filters = {
    season: '2026/27',
    competition: 'league' as const,
    venue: 'H' as const,
    formation: '4-3-3 DM Wide',
    opponent: 'arsenal',
  };
  assert.equal(doesSavedTableMatchFilters(filters, { ...filters }), true);
  assert.equal(doesSavedTableMatchFilters(filters, { ...filters, venue: 'A' }), false);

  assert.equal(
    suggestSavedMatchTableName(filters, 'Arsenal'),
    'Home League Only 4-3-3 DM Wide vs Arsenal',
  );
  assert.equal(
    suggestSavedMatchTableName({
      season: 'ALL',
      competition: 'all',
      venue: 'all',
      formation: 'all',
      opponent: null,
    }),
    'All Seasons',
  );
  assert.equal(
    suggestSavedMatchTableName({
      season: '2026/27',
      competition: 'all',
      venue: 'A',
      formation: 'all',
      opponent: null,
    }),
    'Away',
  );
  assert.equal(
    suggestSavedMatchTableName({
      season: '2026/27',
      competition: 'all',
      venue: 'all',
      formation: 'all',
      opponent: null,
    }),
    '2026/27 Matches',
  );
  assert.equal(SAVED_MATCH_TABLES_KEY, 'fm27_saved_match_tables_v1');
});

test('writeSavedMatchTables and clearSavedMatchTables publish cross-tab updates for persistent storage only', () => {
  const posted: Array<{ storeId?: string; action?: string }> = [];
  class MockBroadcastChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor(public readonly name: string) {}
    postMessage(message: unknown) {
      posted.push(message as { storeId?: string; action?: string });
    }
    close() {}
  }

  const prevWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { BroadcastChannel: MockBroadcastChannel },
  });
  resetCrossTabSyncForTests('tab-smt-test');

  try {
    const sampleTable: SavedMatchTable = {
      id: 'smt-cross-tab',
      name: 'Home League',
      season: '2026/27',
      competition: 'league',
      venue: 'H',
      formation: 'all',
      opponent: null,
      createdAt: 1_700_000_000_000,
    };

    // Pure normalizer handles unknown payloads directly
    assert.equal(normalizeSavedMatchTables([sampleTable, null, { id: '' }]).length, 1);

    // Memory storage (Demo Mode) must not broadcast
    const demoStorage = createMemoryStorage();
    assert.equal(writeSavedMatchTables([sampleTable], demoStorage).ok, true);
    assert.equal(clearSavedMatchTables(demoStorage), true);
    assert.equal(posted.length, 0);

    // Persistent storage broadcasts update and clear
    const backing = new Map<string, string>();
    const persistentStorage: StorageLike = {
      getItem: (key) => backing.get(key) ?? null,
      setItem: (key, value) => {
        backing.set(key, value);
      },
      removeItem: (key) => {
        backing.delete(key);
      },
    };
    assert.equal(writeSavedMatchTables([sampleTable], persistentStorage).ok, true);
    assert.equal(clearSavedMatchTables(persistentStorage), true);
    assert.deepEqual(
      posted.map((msg) => ({ storeId: msg.storeId, action: msg.action })),
      [
        { storeId: 'savedMatchTables', action: undefined },
        { storeId: 'savedMatchTables', action: 'clear' },
      ],
    );
  } finally {
    resetCrossTabSyncForTests();
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: prevWindow,
      });
    }
  }
});
