import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27.ts';
import {
  buildDeepJourneyReport,
  buildSaveCacheKey,
  CHRONICLE_CHAPTERS_CLUB_INDEX,
  CHRONICLE_CHAPTERS_STORE,
  clearAllSaveCache,
  clearChronicleChapters,
  clearSaveHistoryPoints,
  collectHistoricalClubPlayerUids,
  createSaveHistoryPoint,
  deleteChronicleChapter,
  deleteSaveHistoryPoint,
  deleteSaveLibraryEntry,
  diffSaveHistoryPoints,
  getCachedJourneyBriefing,
  getSaveCacheRecordCounts,
  getSaveCacheStats,
  invalidateSaveHistoryPointsCache,
  listAllChronicleChapters,
  listChronicleChapters,
  listLatestSaveHistoryPoints,
  listSaveHistoryPoints,
  type SaveHistoryPoint,
  MAX_CACHED_SAVES,
  MAX_SNAPSHOT_POINTS,
  putCachedJourneyBriefing,
  putCachedSavePayload,
  putChronicleChapter,
  putSaveHistoryPointAndList,
  putSaveHistoryPointsBatch,
  putSaveLibraryEntry,
  replaceSaveHistoryAndChronicleChapters,
  SAVE_CACHE_CACHED_AT_INDEX,
  SAVE_CACHE_DB_NAME,
  SAVE_CACHE_DB_VERSION,
  SAVE_CACHE_STORE,
  saveChronicleChaptersOrder,
  SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
  SNAPSHOT_HISTORY_STORE,
  touchSaveLibraryEntryOpened,
  type ChronicleChapter,
  type SaveLibraryEntry,
} from './saveCache.ts';
import {
  evictOldestCachedSavesForQuota,
  openSaveCacheDb,
  putCachedSavePayloadByKey,
  SAVE_LIBRARY_INDEX_STORE,
  SAVE_LIBRARY_LAST_OPENED_INDEX,
} from './saveCacheDb.ts';
import { resetCrossTabSyncForTests } from './crossTabSync.ts';
import { commitFmStateBackup, parseFmStateBackupJson } from './fmBackup.ts';
import { installFaultyHistoryIndexedDb } from '../testUtils/clientRecoveryTestHelpers.ts';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 1001,
    number: 9,
    name: 'Sam Peeters',
    age: 21,
    position: 'STC',
    ability: 3.0,
    potential: 4.5,
    wagePw: 500,
    expires: '30/06/2028',
    marketValue: 200_000,
    nation: 'Belgium',
    personality: 'Balanced',
    status: 'Starter',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    condition: 95,
    morale: 'Good',
    apps: '10',
    minutes: 850,
    goals: 6,
    xG: 5.1,
    xGPer90: 0.54,
    assists: 2,
    xA: 1.8,
    xAPer90: 0.19,
    drbPer90: 1.9,
    prPassesPer90: 2.2,
    hdrPct: 45,
    intPer90: 0.4,
    tckPct: 50,
    rating: 7.2,
    notes: '',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 13,
      determination: 14,
      passing: 12,
      finishing: 14,
      tackling: 8,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 14,
    },
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: 'm1',
    eventNumber: 1,
    date: '20/08/2027',
    opponent: 'RWDM',
    venue: 'H',
    competition: 'Challenger Pro League',
    score: '2-1',
    result: 'W',
    xGFor: 1.9,
    xGAgainst: 0.8,
    possession: 54,
    shotsFor: '14 (6)',
    shotsAgainst: '7 (3)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 83,
    goalTimeline: '',
    potm: 'Sam Peeters',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

test('buildSaveCacheKey produces deterministic lowercase cache keys', () => {
  assert.equal(buildSaveCacheKey('Zelzate S2.fm', '14/03/2027'), 'zelzate_s2.fm::14_03_2027');
  assert.equal(buildSaveCacheKey('   ', ''), 'save::unknown');
});

test('createSaveHistoryPoint persists onLoan for borrowed players and omits it for permanent players', () => {
  const point = createSaveHistoryPoint({
    saveName: 'aug.fm',
    inGameDate: '2026-08-01',
    clubName: 'Test FC',
    players: [
      makePlayer({ uid: 8101, name: 'Borrowed Loanee', onLoan: true }),
      makePlayer({ uid: 8102, name: 'Permanent Player' }),
    ],
  });
  assert.equal(point.players.find((p) => p.uid === 8101)?.onLoan, true);
  assert.equal('onLoan' in (point.players.find((p) => p.uid === 8102) ?? {}), false);
});

test('createSaveHistoryPoint and diffSaveHistoryPoints detect risers, fallers, newgens, departures, and contract changes', () => {
  const prevPoint = createSaveHistoryPoint({
    saveName: 'zelzate.fm',
    inGameDate: '01/09/2027',
    clubName: 'KVV Zelzate',
    balance: '£250K',
    balanceNum: 250_000,
    leaguePosition: 6,
    played: 5,
    won: 2,
    drawn: 2,
    lost: 1,
    points: 8,
    players: [
      makePlayer({
        uid: 1001,
        name: 'Riser Kid',
        ability: 2.5,
        wagePw: 400,
        expires: '30/06/2028',
      }),
      makePlayer({ uid: 1002, name: 'Veteran', age: 31, ability: 3.5, wagePw: 1000 }),
      makePlayer({ uid: 1003, name: 'Sold Striker', ability: 3.0, wagePw: 900 }),
    ],
  });

  const currPoint = createSaveHistoryPoint({
    saveName: 'zelzate.fm',
    inGameDate: '01/12/2027',
    clubName: 'KVV Zelzate',
    balance: '£400K',
    balanceNum: 400_000,
    leaguePosition: 2,
    played: 15,
    won: 10,
    drawn: 3,
    lost: 2,
    points: 33,
    players: [
      makePlayer({
        uid: 1001,
        name: 'Riser Kid',
        ability: 3.25,
        wagePw: 700,
        expires: '30/06/2030',
        goals: 11,
      }),
      makePlayer({ uid: 1002, name: 'Veteran', age: 31, ability: 3.0, wagePw: 1000 }),
      makePlayer({
        uid: 1004,
        name: 'Youth Intake Star',
        age: 16,
        ability: 2.0,
        potential: 5.0,
        wagePw: 100,
      }),
    ],
  });

  const diff = diffSaveHistoryPoints(prevPoint, currPoint);
  assert.equal(diff.risers.length, 1);
  assert.equal(diff.risers[0].name, 'Riser Kid');
  assert.equal(diff.risers[0].abilityDelta, 0.75);

  assert.equal(diff.fallers.length, 1);
  assert.equal(diff.fallers[0].name, 'Veteran');
  assert.equal(diff.fallers[0].abilityDelta, -0.5);

  assert.equal(diff.newgens.length, 1);
  assert.equal(diff.newgens[0].name, 'Youth Intake Star');

  assert.equal(diff.departed.length, 1);
  assert.equal(diff.departed[0].name, 'Sold Striker');

  assert.equal(diff.contractChanges.length, 1);
  assert.equal(diff.contractChanges[0].wageDeltaPw, 300);
  assert.equal(diff.kpiDeltas.fromLeaguePosition, 6);
  assert.equal(diff.kpiDeltas.toLeaguePosition, 2);
});

test('buildDeepJourneyReport isolates competitive matches from friendlies and contains zero raw CA/PA', () => {
  const prev = createSaveHistoryPoint({
    saveName: 'zelzate.fm',
    inGameDate: '01/09/2027',
    clubName: 'KVV Zelzate',
    balanceNum: 200_000,
    leaguePosition: 5,
    played: 4,
    points: 7,
    players: [makePlayer({ uid: 1001, goals: 2, minutes: 360, rating: 7.0 })],
    matches: [
      makeMatch({
        id: 'f1',
        date: '15/07/2027',
        competition: 'Friendly',
        xGFor: 4.0,
        xGAgainst: 0.1,
      }),
      makeMatch({
        id: 'l1',
        date: '20/08/2027',
        competition: 'Challenger Pro League',
        xGFor: 1.5,
        xGAgainst: 1.0,
      }),
    ],
  });

  const curr = createSaveHistoryPoint({
    saveName: 'zelzate.fm',
    inGameDate: '01/11/2027',
    clubName: 'KVV Zelzate',
    balanceNum: 350_000,
    leaguePosition: 2,
    played: 10,
    points: 22,
    players: [makePlayer({ uid: 1001, goals: 8, minutes: 900, rating: 7.5 })],
    matches: [
      makeMatch({
        id: 'f1',
        date: '15/07/2027',
        competition: 'Friendly',
        xGFor: 4.0,
        xGAgainst: 0.1,
      }),
      makeMatch({
        id: 'l1',
        date: '20/08/2027',
        competition: 'Challenger Pro League',
        xGFor: 1.5,
        xGAgainst: 1.0,
      }),
      makeMatch({
        id: 'l2',
        date: '12/10/2027',
        competition: 'Challenger Pro League',
        xGFor: 2.2,
        xGAgainst: 0.7,
      }),
    ],
  });

  const report = buildDeepJourneyReport(prev, curr, [prev, curr]);
  assert.equal(report.sameSeason, true);
  assert.equal(report.fromSeason, '2027/28');
  assert.equal(report.competitionComparison.competitive.to?.played, 2);
  assert.equal(report.competitionComparison.friendly.to?.played, 1);
  assert.equal(report.competitionComparison.competitive.to?.xgFor, 3.7);
  assert.equal(report.playerStatDeltas[0].goalsDelta, 6);

  const serializedAi = JSON.stringify(report.aiPayload);
  assert.equal(/"currentAbility"|"potentialAbility"|"rawCa"|"rawPa"/i.test(serializedAi), false);
});

test('IndexedDB helpers degrade safely in Node/non-IDB environments', async () => {
  const list = await listSaveHistoryPoints();
  assert.deepEqual(list, []);
  const stats = await getSaveCacheStats();
  assert.equal(stats.indexedDbAvailable, false);
  assert.equal(stats.snapshotPointsCount, 0);
  assert.equal(await putSaveHistoryPointsBatch([]), true);
});

test('R922: getSaveCacheStats separates v2 briefings written by putCachedJourneyBriefing, legacy journey_brief keys, and regular save keys', async () => {
  const mock = installBatchMockIndexedDb();
  try {
    const okBriefing = await putCachedJourneyBriefing('save_a', 'save_b', {
      headline: 'Mid-season check',
      executiveSummary: 'Holding steady.',
      whatsWorking: [],
      whatsFading: [],
      immediateActions: [],
    } as never);
    assert.equal(okBriefing, true);

    const okSave = await putCachedSavePayload('zelzate_2027_10_03.fm', 'r15-v110', {
      clubName: 'KVV Zelzate',
    });
    assert.equal(okSave, true);

    // Seed legacy v1 unsanitized & sanitized briefing keys plus an empty key to ensure all are handled cleanly.
    const cacheStore = mock.stores.get(SAVE_CACHE_STORE)!;
    cacheStore.set('journey_brief::legacy_a::legacy_b', { payload: { headline: 'Legacy colon' } });
    cacheStore.set('journey_brief_legacy_c::legacy_d', { payload: { headline: 'Legacy under' } });
    cacheStore.set('', { payload: { ignored: true } });

    const stats = await getSaveCacheStats();
    assert.equal(stats.indexedDbAvailable, true);
    assert.equal(stats.cachedBriefingsCount, 3);
    assert.equal(stats.cachedSavesCount, 1);
    assert.equal(stats.snapshotPointsCount, 0);
  } finally {
    mock.restore();
  }
});

function installBatchMockIndexedDb(options?: { failFirstHistoryTxWithQuota?: boolean }) {
  const stores = new Map<string, Map<string, unknown>>([
    ['hub_state', new Map()],
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
  ]);
  let openCount = 0;
  let saveCacheOpenCount = 0;
  let closeCount = 0;
  let historyWriteTxCount = 0;
  let cursorOpenCount = 0;
  let quotaFailedOnce = false;

  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const mockIndexedDb = {
    open: (dbName: string) => {
      openCount += 1;
      if (dbName === SAVE_CACHE_DB_NAME) {
        saveCacheOpenCount += 1;
      }
      const openReq: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: (name: string) => stores.has(name) },
          createObjectStore: (name: string) => {
            if (!stores.has(name)) stores.set(name, new Map());
          },
          close: () => {
            closeCount += 1;
          },
          transaction: (storeNames: string | string[], mode: string = 'readonly') => {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            const isHistoryWriteTx =
              mode === 'readwrite' && names.length === 1 && names[0] === SNAPSHOT_HISTORY_STORE;
            if (isHistoryWriteTx) {
              historyWriteTxCount += 1;
            }
            const shouldFailWithQuota =
              Boolean(options?.failFirstHistoryTxWithQuota) && isHistoryWriteTx && !quotaFailedOnce;
            if (shouldFailWithQuota) {
              quotaFailedOnce = true;
            }

            let pendingAsyncOps = 0;
            let completeScheduled = false;
            let errored = false;

            const tx: Record<string, unknown> = {
              error: null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore: (name: string) => {
                const storeMap = stores.get(name) ?? new Map<string, unknown>();
                stores.set(name, storeMap);
                return {
                  put: (val: unknown, key: string) => {
                    if (shouldFailWithQuota) {
                      if (!errored) {
                        errored = true;
                        queueMicrotask(() => {
                          const err = new Error('QuotaExceededError');
                          err.name = 'QuotaExceededError';
                          tx.error = err;
                          (tx.onerror as (() => void) | null)?.();
                        });
                      }
                      return;
                    }
                    storeMap.set(key, val);
                    scheduleComplete();
                  },
                  delete: (key: string) => {
                    storeMap.delete(key);
                    scheduleComplete();
                  },
                  clear: () => {
                    storeMap.clear();
                    scheduleComplete();
                  },
                  get: (key: string) => {
                    pendingAsyncOps += 1;
                    const req: Record<string, unknown> = {
                      result: storeMap.get(key),
                      onsuccess: null as (() => void) | null,
                      onerror: null as (() => void) | null,
                    };
                    queueMicrotask(() => {
                      (req.onsuccess as (() => void) | null)?.();
                      pendingAsyncOps -= 1;
                      scheduleComplete();
                    });
                    return req;
                  },
                  getAll: () => {
                    pendingAsyncOps += 1;
                    const req: Record<string, unknown> = {
                      result: Array.from(storeMap.values()),
                      onsuccess: null as (() => void) | null,
                      onerror: null as (() => void) | null,
                    };
                    queueMicrotask(() => {
                      (req.onsuccess as (() => void) | null)?.();
                      pendingAsyncOps -= 1;
                      scheduleComplete();
                    });
                    return req;
                  },
                  getAllKeys: () => {
                    pendingAsyncOps += 1;
                    const req: Record<string, unknown> = {
                      result: Array.from(storeMap.keys()),
                      onsuccess: null as (() => void) | null,
                      onerror: null as (() => void) | null,
                    };
                    queueMicrotask(() => {
                      (req.onsuccess as (() => void) | null)?.();
                      pendingAsyncOps -= 1;
                      scheduleComplete();
                    });
                    return req;
                  },
                  count: () => {
                    pendingAsyncOps += 1;
                    const req: Record<string, unknown> = {
                      result: storeMap.size,
                      onsuccess: null as (() => void) | null,
                      onerror: null as (() => void) | null,
                    };
                    queueMicrotask(() => {
                      (req.onsuccess as (() => void) | null)?.();
                      pendingAsyncOps -= 1;
                      scheduleComplete();
                    });
                    return req;
                  },
                  openCursor: () => {
                    cursorOpenCount += 1;
                    pendingAsyncOps += 1;
                    const cursorReq: Record<string, unknown> = {
                      result: null,
                      onsuccess: null as (() => void) | null,
                      onerror: null as (() => void) | null,
                    };
                    const entries = Array.from(storeMap.entries());
                    let idx = 0;
                    const step = () => {
                      if (errored) {
                        pendingAsyncOps -= 1;
                        return;
                      }
                      if (idx < entries.length) {
                        const [k, v] = entries[idx++];
                        cursorReq.result = {
                          key: k,
                          value: v,
                          continue: () => queueMicrotask(step),
                        };
                        (cursorReq.onsuccess as (() => void) | null)?.();
                      } else {
                        cursorReq.result = null;
                        (cursorReq.onsuccess as (() => void) | null)?.();
                        pendingAsyncOps -= 1;
                        scheduleComplete();
                      }
                    };
                    queueMicrotask(step);
                    return cursorReq;
                  },
                };
              },
            };

            const scheduleComplete = () => {
              if (completeScheduled || errored) return;
              completeScheduled = true;
              queueMicrotask(() => {
                completeScheduled = false;
                if (!errored && pendingAsyncOps === 0) {
                  (tx.oncomplete as (() => void) | null)?.();
                }
              });
            };

            return tx;
          },
        },
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      queueMicrotask(() => (openReq.onsuccess as (() => void) | null)?.());
      return openReq;
    },
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDb;

  return {
    mockIndexedDb,
    stores,
    getStats: () => ({
      openCount,
      saveCacheOpenCount,
      closeCount,
      historyWriteTxCount,
      cursorOpenCount,
    }),
    restore: () => {
      if (originalIndexedDb === undefined) {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      } else {
        (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
      }
    },
  };
}

function makeBatchPoint(index: number) {
  const day = String((index % 28) + 1).padStart(2, '0');
  const month = String((Math.floor(index / 28) % 12) + 1).padStart(2, '0');
  const year = 2027 + Math.floor(index / (28 * 12));
  const capturedAt = new Date(Date.UTC(2027, 0, 1, 0, 0, index)).toISOString();
  return createSaveHistoryPoint({
    saveName: `zelzate_${index}.fm`,
    inGameDate: `${day}/${month}/${year}`,
    clubName: 'KVV Zelzate',
    balanceNum: 100_000 + index * 1_000,
    leaguePosition: 3,
    played: index,
    points: index * 2,
    players: [makePlayer({ uid: 1000 + index })],
    capturedAt,
  });
}

test('putSaveHistoryPointsBatch persists all snapshots in a single DB open, transaction, and cursor pass', async () => {
  const mock = installBatchMockIndexedDb();
  try {
    const emptyOk = await putSaveHistoryPointsBatch([]);
    assert.equal(emptyOk, true);
    assert.equal(mock.getStats().openCount, 0, 'empty batch must not open IndexedDB');

    const points = Array.from({ length: 12 }, (_, idx) => makeBatchPoint(idx + 1));
    const ok = await putSaveHistoryPointsBatch(points);
    assert.equal(ok, true);

    const stats = mock.getStats();
    assert.equal(stats.openCount, 1, 'batch write must open IndexedDB exactly once');
    assert.equal(
      stats.historyWriteTxCount,
      1,
      'batch write must use a single readwrite transaction',
    );
    assert.equal(stats.cursorOpenCount, 1, 'batch write must run a single cursor prune pass');
    assert.equal(
      stats.closeCount,
      0,
      'batch write must keep the shared DB connection open during normal operation',
    );

    const persisted = await listSaveHistoryPoints();
    assert.equal(persisted.length, 12);
    assert.equal(persisted[0].cacheKey, points[points.length - 1].cacheKey);
    assert.equal(persisted[persisted.length - 1].cacheKey, points[0].cacheKey);
  } finally {
    mock.restore();
  }
});

test('putSaveHistoryPointsBatch enforces MAX_SNAPSHOT_POINTS in a single DB open and prunes oldest entries', async () => {
  const mock = installBatchMockIndexedDb();
  try {
    const totalCount = MAX_SNAPSHOT_POINTS + 15;
    const points = Array.from({ length: totalCount }, (_, idx) => makeBatchPoint(idx + 1));

    const ok = await putSaveHistoryPointsBatch(points);
    assert.equal(ok, true);

    const stats = mock.getStats();
    assert.equal(stats.openCount, 1, 'pruning batch must open IndexedDB exactly once');
    assert.equal(
      stats.historyWriteTxCount,
      1,
      'pruning batch must use a single readwrite transaction',
    );
    assert.equal(stats.cursorOpenCount, 1, 'pruning batch must run a single cursor prune pass');
    assert.equal(
      stats.closeCount,
      0,
      'pruning batch must keep the shared DB connection open during normal operation',
    );

    const historyStore = mock.stores.get(SNAPSHOT_HISTORY_STORE)!;
    assert.equal(historyStore.size, MAX_SNAPSHOT_POINTS);

    // Oldest 15 entries must be pruned; newest MAX_SNAPSHOT_POINTS must remain.
    for (let i = 0; i < 15; i += 1) {
      assert.equal(
        historyStore.has(points[i].cacheKey),
        false,
        `expected oldest snapshot #${i + 1} to be pruned`,
      );
    }
    for (let i = 15; i < totalCount; i += 1) {
      assert.equal(
        historyStore.has(points[i].cacheKey),
        true,
        `expected newest snapshot #${i + 1} to be retained`,
      );
    }
  } finally {
    mock.restore();
  }
});

test('putSaveHistoryPointsBatch recovers from QuotaExceededError on the same DB connection', async () => {
  const mock = installBatchMockIndexedDb({ failFirstHistoryTxWithQuota: true });
  mock.stores.get(SAVE_CACHE_STORE)?.set('old_save.fm::01_01_2027', {
    key: 'old_save.fm::01_01_2027',
    cachedAt: '2027-01-01T00:00:00.000Z',
    payload: { stale: true },
  });

  try {
    const points = Array.from({ length: 5 }, (_, idx) => makeBatchPoint(idx + 1));
    const ok = await putSaveHistoryPointsBatch(points);
    assert.equal(ok, true);

    const stats = mock.getStats();
    assert.equal(
      stats.openCount,
      1,
      'quota recovery retry must reuse the single open DB connection',
    );
    assert.equal(stats.closeCount, 0, 'shared DB connection must remain open after quota recovery');
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.has('old_save.fm::01_01_2027'), false);
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.size, 5);
  } finally {
    mock.restore();
  }
});

test('commitFmStateBackup restores multi-snapshot saveHistory with a single save-cache DB open', async () => {
  const mock = installBatchMockIndexedDb();
  const storageMap = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;

  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, val: string) => storageMap.set(key, val),
      removeItem: (key: string) => storageMap.delete(key),
      clear: () => storageMap.clear(),
    },
    indexedDB: mock.mockIndexedDb,
  };

  try {
    const historyPoints = Array.from({ length: 8 }, (_, idx) => makeBatchPoint(idx + 1));
    const backupJson = JSON.stringify({
      version: 1,
      schemaVersion: 2,
      lastSyncedAt: '2027-09-18T12:00:00.000Z',
      saveDate: '18/09/2027',
      nextFixture: 'Dessel Sport',
      leagueStandingSub: '#3',
      wageSpend: '£9.7K',
      balance: '£-710K',
      clubName: 'KVV Zelzate',
      players: [],
      matches: [],
      hydratedFmSave: null,
      saveHistory: historyPoints,
    });

    const parsed = parseFmStateBackupJson(backupJson);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error('Expected backup parse to succeed');
    const committed = await commitFmStateBackup(parsed.backup);
    assert.equal(committed.ok, true);
    assert.ok(committed.state);

    const stats = mock.getStats();
    assert.equal(
      stats.saveCacheOpenCount,
      1,
      'restoreBackupExtras must open the save-cache DB once for the entire history batch',
    );
    assert.equal(stats.historyWriteTxCount, 1);
    assert.equal(stats.cursorOpenCount, 0);
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.size, 8);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    mock.restore();
  }
});

test('replaceSaveHistoryAndChronicleChapters atomically clears prior snapshots and writes incoming points, including empty arrays', async () => {
  const mock = installBatchMockIndexedDb();
  try {
    // Seed prior club snapshots + a cached save that must remain untouched
    const oldPoints = [makeBatchPoint(1), makeBatchPoint(2), makeBatchPoint(3)];
    assert.equal(await putSaveHistoryPointsBatch(oldPoints), true);
    mock.stores.get(SAVE_CACHE_STORE)?.set('keep_me.fm::01_01_2027', {
      cacheKey: 'keep_me.fm::01_01_2027',
      cachedAt: '2027-01-01T00:00:00.000Z',
    });
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.size, 3);

    // Replace with 1 incoming snapshot from a different club
    const incoming = [makeBatchPoint(10)];
    assert.equal(await replaceSaveHistoryAndChronicleChapters(incoming, []), true);
    const afterReplace = Array.from(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.keys() ?? []);
    assert.deepEqual(afterReplace, [incoming[0].cacheKey]);
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.has('keep_me.fm::01_01_2027'), true);

    // Replace with empty saveHistory: [] must clear SNAPSHOT_HISTORY_STORE completely
    assert.equal(await replaceSaveHistoryAndChronicleChapters([], []), true);
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.size, 0);
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.has('keep_me.fm::01_01_2027'), true);
  } finally {
    mock.restore();
  }
});

test('clearSaveHistoryPoints clears SNAPSHOT_HISTORY_STORE while preserving SAVE_CACHE_STORE saves and journey briefings', async () => {
  const mock = installBatchMockIndexedDb();
  try {
    const p1 = makeBatchPoint(1);
    const p2 = makeBatchPoint(2);
    await putSaveHistoryPointsBatch([p1, p2]);

    const saveKey = 'zelzate_1.fm::01_01_2027';
    mock.stores.get(SAVE_CACHE_STORE)?.set(saveKey, {
      key: saveKey,
      cachedAt: '2027-01-01T00:00:00.000Z',
      payload: { clubName: 'KVV Zelzate' },
    });

    await putCachedJourneyBriefing(p1.cacheKey, p2.cacheKey, {
      headline: 'Strong unbeaten run',
      journeyArc: 'Climbing the table',
      whatImproved: ['Pressing intensity'],
      whatWorsened: [],
      thingsToNote: [],
      tacticalEvolution: 'Shifted to 4-2-3-1',
      governanceAndPromisesAudit: 'On track',
      priorityNextActions: ['Extend key midfielder'],
      generatedAtIso: '2027-02-01T00:00:00.000Z',
    });

    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.size, 2);
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.size, 2);

    const cleared = await clearSaveHistoryPoints();
    assert.equal(cleared, true);
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.size, 0);
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.has(saveKey), true);

    const briefing = await getCachedJourneyBriefing(p1.cacheKey, p2.cacheKey);
    assert.ok(briefing);
    assert.equal(briefing.headline, 'Strong unbeaten run');
  } finally {
    mock.restore();
  }
});

interface MockIndexMeta {
  keyPath: string;
  unique: boolean;
}

function installIndexCapableMockIndexedDb(options?: {
  initialVersion?: number;
  initialStores?: Array<[string, Map<string, Record<string, unknown>>]>;
}) {
  let dbVersion = options?.initialVersion ?? 0;
  const stores = new Map<string, Map<string, Record<string, unknown>>>(
    options?.initialStores ?? [],
  );
  const storeIndexes = new Map<string, Map<string, MockIndexMeta>>();
  for (const storeName of stores.keys()) {
    storeIndexes.set(storeName, new Map());
  }

  let lastOpenedVersion = 0;
  let upgradeCount = 0;
  let keyCursorOpenCount = 0;
  let fullCursorOpenCount = 0;
  let getAllCount = 0;
  let payloadDeserializations = 0;
  const keyCursorIndexesOpened: string[] = [];

  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const makeStoreApi = (
    name: string,
    txCallbacks: {
      scheduleComplete: () => void;
      incPending: () => void;
      decPending: () => void;
      isErrored: () => boolean;
    },
  ) => {
    const storeMap = stores.get(name) ?? new Map<string, Record<string, unknown>>();
    stores.set(name, storeMap);
    const indexes = storeIndexes.get(name) ?? new Map<string, MockIndexMeta>();
    storeIndexes.set(name, indexes);

    return {
      indexNames: {
        contains: (indexName: string) => indexes.has(indexName),
      },
      createIndex: (indexName: string, keyPath: string, opts?: { unique?: boolean }) => {
        indexes.set(indexName, { keyPath, unique: Boolean(opts?.unique) });
      },
      index: (indexName: string) => {
        const meta = indexes.get(indexName);
        if (!meta) {
          throw new Error(`Index not found: ${indexName}`);
        }
        return {
          openKeyCursor: () => {
            keyCursorOpenCount += 1;
            keyCursorIndexesOpened.push(`${name}.${indexName}`);
            txCallbacks.incPending();
            const cursorReq: Record<string, unknown> = {
              result: null,
              onsuccess: null as (() => void) | null,
              onerror: null as (() => void) | null,
            };
            // Real IndexedDB omits records missing a valid index key and iterates in ascending index-key order.
            const indexedRows = Array.from(storeMap.entries())
              .map(([primaryKey, record]) => {
                const rawKey = record[meta.keyPath];
                return typeof rawKey === 'string' ? { key: rawKey, primaryKey } : null;
              })
              .filter((row): row is { key: string; primaryKey: string } => row !== null)
              .sort(
                (a, b) => a.key.localeCompare(b.key) || a.primaryKey.localeCompare(b.primaryKey),
              );

            let idx = 0;
            const step = () => {
              if (txCallbacks.isErrored()) {
                txCallbacks.decPending();
                return;
              }
              if (idx < indexedRows.length) {
                const row = indexedRows[idx++];
                cursorReq.result = {
                  key: row.key,
                  primaryKey: row.primaryKey,
                  continue: () => queueMicrotask(step),
                };
                (cursorReq.onsuccess as (() => void) | null)?.();
              } else {
                cursorReq.result = null;
                (cursorReq.onsuccess as (() => void) | null)?.();
                txCallbacks.decPending();
                txCallbacks.scheduleComplete();
              }
            };
            queueMicrotask(step);
            return cursorReq;
          },
        };
      },
      put: (val: Record<string, unknown>, key: string) => {
        storeMap.set(key, val);
        txCallbacks.scheduleComplete();
      },
      delete: (key: string) => {
        storeMap.delete(key);
        txCallbacks.scheduleComplete();
      },
      get: (key: string) => {
        txCallbacks.incPending();
        const req: Record<string, unknown> = {
          result: storeMap.get(key),
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => {
          (req.onsuccess as (() => void) | null)?.();
          txCallbacks.decPending();
          txCallbacks.scheduleComplete();
        });
        return req;
      },
      getAll: () => {
        getAllCount += 1;
        payloadDeserializations += storeMap.size;
        txCallbacks.incPending();
        const req: Record<string, unknown> = {
          result: Array.from(storeMap.values()),
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => {
          (req.onsuccess as (() => void) | null)?.();
          txCallbacks.decPending();
          txCallbacks.scheduleComplete();
        });
        return req;
      },
      openCursor: () => {
        fullCursorOpenCount += 1;
        txCallbacks.incPending();
        const cursorReq: Record<string, unknown> = {
          result: null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        const entries = Array.from(storeMap.entries());
        let idx = 0;
        const step = () => {
          if (txCallbacks.isErrored()) {
            txCallbacks.decPending();
            return;
          }
          if (idx < entries.length) {
            const [k, v] = entries[idx++];
            payloadDeserializations += 1;
            cursorReq.result = {
              key: k,
              value: v,
              continue: () => queueMicrotask(step),
            };
            (cursorReq.onsuccess as (() => void) | null)?.();
          } else {
            cursorReq.result = null;
            (cursorReq.onsuccess as (() => void) | null)?.();
            txCallbacks.decPending();
            txCallbacks.scheduleComplete();
          }
        };
        queueMicrotask(step);
        return cursorReq;
      },
    };
  };

  const noopTxCallbacks = {
    scheduleComplete: () => {},
    incPending: () => {},
    decPending: () => {},
    isErrored: () => false,
  };

  const mockIndexedDb = {
    open: (_dbName: string, version: number = 1) => {
      lastOpenedVersion = version;
      const upgradeTx = {
        objectStore: (name: string) => makeStoreApi(name, noopTxCallbacks),
      };

      const dbObj = {
        objectStoreNames: { contains: (name: string) => stores.has(name) },
        createObjectStore: (name: string) => {
          if (!stores.has(name)) {
            stores.set(name, new Map());
            storeIndexes.set(name, new Map());
          }
          return makeStoreApi(name, noopTxCallbacks);
        },
        close: () => {},
        transaction: () => {
          let pendingAsyncOps = 0;
          let completeScheduled = false;
          const errored = false;

          const tx: Record<string, unknown> = {
            error: null,
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: (name: string) =>
              makeStoreApi(name, {
                scheduleComplete,
                incPending: () => {
                  pendingAsyncOps += 1;
                },
                decPending: () => {
                  pendingAsyncOps -= 1;
                },
                isErrored: () => errored,
              }),
          };

          const scheduleComplete = () => {
            if (completeScheduled || errored) return;
            completeScheduled = true;
            queueMicrotask(() => {
              completeScheduled = false;
              if (!errored && pendingAsyncOps === 0) {
                (tx.oncomplete as (() => void) | null)?.();
              }
            });
          };

          return tx;
        },
      };

      const openReq: Record<string, unknown> = {
        result: dbObj,
        transaction: upgradeTx,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };

      queueMicrotask(() => {
        if (version > dbVersion) {
          upgradeCount += 1;
          (openReq.onupgradeneeded as (() => void) | null)?.();
          dbVersion = version;
        }
        (openReq.onsuccess as (() => void) | null)?.();
      });

      return openReq;
    },
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDb;

  return {
    stores,
    storeIndexes,
    getStats: () => ({
      dbVersion,
      lastOpenedVersion,
      upgradeCount,
      keyCursorOpenCount,
      fullCursorOpenCount,
      getAllCount,
      payloadDeserializations,
      keyCursorIndexesOpened: [...keyCursorIndexesOpened],
    }),
    restore: () => {
      if (originalIndexedDb === undefined) {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      } else {
        (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
      }
    },
  };
}

test('openSaveCacheDb upgrades v1 databases to v2 with timestamp indexes and preserves existing cached records', async () => {
  const existingSaveKey = 'zelzate_v1.fm::01_09_2027';
  const existingHistoryKey = 'zelzate_v1.fm::01_09_2027';
  const mock = installIndexCapableMockIndexedDb({
    initialVersion: 1,
    initialStores: [
      [
        SAVE_CACHE_STORE,
        new Map([
          [
            existingSaveKey,
            {
              key: existingSaveKey,
              cachedAt: '2027-09-01T10:00:00.000Z',
              payload: { clubName: 'KVV Zelzate', bigBlob: 'x'.repeat(1024) },
            },
          ],
        ]),
      ],
      [
        SNAPSHOT_HISTORY_STORE,
        new Map([
          [
            existingHistoryKey,
            {
              cacheKey: existingHistoryKey,
              capturedAt: '2027-09-01T10:00:00.000Z',
              players: [],
            },
          ],
        ]),
      ],
    ],
  });

  try {
    const db = await openSaveCacheDb();
    assert.ok(db, 'openSaveCacheDb must resolve a database handle on v1->v2 upgrade');
    db.close();

    const stats = mock.getStats();
    assert.equal(stats.lastOpenedVersion, SAVE_CACHE_DB_VERSION);
    assert.equal(stats.dbVersion, SAVE_CACHE_DB_VERSION);
    assert.equal(stats.upgradeCount, 1);

    assert.deepEqual(mock.storeIndexes.get(SAVE_CACHE_STORE)?.get(SAVE_CACHE_CACHED_AT_INDEX), {
      keyPath: 'cachedAt',
      unique: false,
    });
    assert.deepEqual(
      mock.storeIndexes.get(SNAPSHOT_HISTORY_STORE)?.get(SNAPSHOT_HISTORY_CAPTURED_AT_INDEX),
      {
        keyPath: 'capturedAt',
        unique: false,
      },
    );

    // Pre-existing v1 records must remain intact after upgrade.
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.has(existingSaveKey), true);
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.has(existingHistoryKey), true);
  } finally {
    mock.restore();
  }
});

test('save cache pruning and quota eviction use openKeyCursor on by_cached_at with zero full-payload deserializations', async () => {
  const mock = installIndexCapableMockIndexedDb();
  try {
    // Seed MAX_CACHED_SAVES existing saves + matching snapshot_history rows + 1 briefing
    const dbInit = await openSaveCacheDb();
    assert.ok(dbInit);
    dbInit.close();

    const saveStore = mock.stores.get(SAVE_CACHE_STORE)!;
    const historyStore = mock.stores.get(SNAPSHOT_HISTORY_STORE)!;
    const seededKeys: string[] = [];
    for (let i = 1; i <= MAX_CACHED_SAVES; i += 1) {
      const key = buildSaveCacheKey(`zelzate_${i}.fm`, `0${i}/09/2025`);
      seededKeys.push(key);
      saveStore.set(key, {
        key,
        cachedAt: `2025-09-0${i}T10:00:00.000Z`,
        payload: { clubName: 'KVV Zelzate', saveIndex: i },
      });
      historyStore.set(key, {
        cacheKey: key,
        capturedAt: `2025-09-0${i}T10:00:00.000Z`,
        players: [],
      });
    }
    const briefingKey = 'journey_brief_v2::save_a::save_b';
    saveStore.set(briefingKey, {
      key: briefingKey,
      cachedAt: '2025-08-01T00:00:00.000Z',
      payload: { headline: 'Briefing' },
    });

    // Write a 6th save: must prune only the oldest full save (seededKeys[0]) + its history via openKeyCursor
    const wrote = await putCachedSavePayload('zelzate_6.fm', '06/09/2027', {
      clubName: 'KVV Zelzate',
      saveIndex: 6,
    });
    assert.equal(wrote, true);

    assert.equal(saveStore.has(seededKeys[0]), false, 'oldest cached save must be pruned');
    assert.equal(
      historyStore.has(seededKeys[0]),
      false,
      'pruned save must also remove its snapshot_history entry',
    );
    assert.equal(saveStore.has(seededKeys[1]), true, 'second-oldest save must be retained');
    assert.equal(saveStore.has(briefingKey), true, 'briefing partition must remain untouched');

    // Quota eviction: evict 2 oldest saves while excluding seededKeys[1] -> should evict seededKeys[2] and seededKeys[3]
    const dbForEvict = await openSaveCacheDb();
    assert.ok(dbForEvict);
    const evicted = await evictOldestCachedSavesForQuota(dbForEvict, seededKeys[1], 2);
    dbForEvict.close();

    assert.equal(evicted, 2);
    assert.equal(saveStore.has(seededKeys[1]), true, 'excluded key must not be evicted');
    assert.equal(saveStore.has(seededKeys[2]), false, 'oldest non-excluded save must be evicted');
    assert.equal(historyStore.has(seededKeys[2]), false, 'evicted save history must be deleted');
    assert.equal(
      saveStore.has(seededKeys[3]),
      false,
      'second oldest non-excluded save must be evicted',
    );
    assert.equal(historyStore.has(seededKeys[3]), false, 'evicted save history must be deleted');
    assert.equal(saveStore.has(briefingKey), true, 'briefings are evicted only after full saves');

    const stats = mock.getStats();
    assert.equal(
      stats.keyCursorOpenCount,
      4,
      'write prune and quota eviction must use openKeyCursor on both parsed_saves and save_library_index',
    );
    assert.deepEqual(stats.keyCursorIndexesOpened, [
      `${SAVE_CACHE_STORE}.${SAVE_CACHE_CACHED_AT_INDEX}`,
      `${SAVE_LIBRARY_INDEX_STORE}.${SAVE_LIBRARY_LAST_OPENED_INDEX}`,
      `${SAVE_CACHE_STORE}.${SAVE_CACHE_CACHED_AT_INDEX}`,
      `${SAVE_LIBRARY_INDEX_STORE}.${SAVE_LIBRARY_LAST_OPENED_INDEX}`,
    ]);
    assert.equal(
      stats.fullCursorOpenCount,
      0,
      'full openCursor must not be called when v2 index exists',
    );
    assert.equal(stats.getAllCount, 0, 'getAll must not be called when v2 index exists');
    assert.equal(
      stats.payloadDeserializations,
      0,
      'key-only cursor pruning and eviction must deserialize zero full payloads',
    );
  } finally {
    mock.restore();
  }
});

test('putSaveHistoryPointsBatch uses openKeyCursor on by_captured_at with exact pruning order and zero payload deserializations', async () => {
  const mock = installIndexCapableMockIndexedDb();
  try {
    const totalCount = MAX_SNAPSHOT_POINTS + 10;
    const points = Array.from({ length: totalCount }, (_, idx) => makeBatchPoint(idx + 1));

    const ok = await putSaveHistoryPointsBatch(points);
    assert.equal(ok, true);

    const historyStore = mock.stores.get(SNAPSHOT_HISTORY_STORE)!;
    assert.equal(historyStore.size, MAX_SNAPSHOT_POINTS);

    for (let i = 0; i < 10; i += 1) {
      assert.equal(
        historyStore.has(points[i].cacheKey),
        false,
        `expected oldest snapshot #${i + 1} to be pruned`,
      );
    }
    for (let i = 10; i < totalCount; i += 1) {
      assert.equal(
        historyStore.has(points[i].cacheKey),
        true,
        `expected newest snapshot #${i + 1} to be retained`,
      );
    }

    const stats = mock.getStats();
    assert.equal(
      stats.keyCursorOpenCount,
      1,
      'history batch prune must run one openKeyCursor pass',
    );
    assert.deepEqual(stats.keyCursorIndexesOpened, [
      `${SNAPSHOT_HISTORY_STORE}.${SNAPSHOT_HISTORY_CAPTURED_AT_INDEX}`,
    ]);
    assert.equal(
      stats.fullCursorOpenCount,
      0,
      'full openCursor must not be used on v2 history store',
    );
    assert.equal(stats.getAllCount, 0, 'getAll must not be used on v2 history store');
    assert.equal(
      stats.payloadDeserializations,
      0,
      'history pruning must deserialize zero SaveHistoryPoint payloads',
    );
  } finally {
    mock.restore();
  }
});

test('R411: putSaveHistoryPointsBatch handles tx.onerror, tx.onabort, sync throws, and empty/unavailable DB guards', async () => {
  // Empty batch short-circuits without touching indexedDB
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  delete (globalThis as { indexedDB?: unknown }).indexedDB;
  try {
    assert.equal(await putSaveHistoryPointsBatch([]), true);
    assert.equal(await putSaveHistoryPointsBatch([makeBatchPoint(1)]), false);
  } finally {
    if (originalIndexedDb !== undefined) {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }

  // Non-quota tx.onerror returns false without retrying
  const errMock = installFaultyHistoryIndexedDb({
    historyWriteFaults: ['onerror_generic'],
    initialSavedSaves: [
      [
        'old_save.fm::01_01_2027',
        { key: 'old_save.fm::01_01_2027', cachedAt: '2027-01-01T00:00:00.000Z', payload: {} },
      ],
    ],
  });
  try {
    const ok = await putSaveHistoryPointsBatch([makeBatchPoint(1)]);
    assert.equal(ok, false);
    assert.equal(errMock.getStats().historyWriteAttempts, 1);
    assert.equal(errMock.getStats().dbCloseCalls, 0);
    assert.equal(
      errMock.stores.get(SAVE_CACHE_STORE)?.size,
      1,
      'non-quota error must not evict cached saves',
    );
  } finally {
    errMock.restore();
  }

  // Non-quota tx.onabort returns false without retrying
  const abortMock = installFaultyHistoryIndexedDb({
    historyWriteFaults: ['onabort_generic'],
  });
  try {
    const ok = await putSaveHistoryPointsBatch([makeBatchPoint(2)]);
    assert.equal(ok, false);
    assert.equal(abortMock.getStats().historyWriteAttempts, 1);
    assert.equal(abortMock.getStats().dbCloseCalls, 0);
  } finally {
    abortMock.restore();
  }

  // Synchronous throw inside db.transaction returns false cleanly
  const syncThrowMock = installFaultyHistoryIndexedDb({
    historyWriteFaults: ['throw_sync'],
  });
  try {
    const ok = await putSaveHistoryPointsBatch([makeBatchPoint(3)]);
    assert.equal(ok, false);
    assert.equal(syncThrowMock.getStats().historyWriteAttempts, 1);
    assert.equal(syncThrowMock.getStats().dbCloseCalls, 0);
  } finally {
    syncThrowMock.restore();
  }
});

test('R411: writeSaveHistoryPointsOnce falls back to store.openCursor and store.getAll when index or cursor is unavailable', async () => {
  // 1. Missing by_captured_at index -> falls back to store.openCursor() and prunes oldest entries
  const cursorFallbackMock = installFaultyHistoryIndexedDb({
    hasTimestampIndex: false,
    hasOpenCursor: true,
    initialHistory: [
      // Entry without val.cacheKey exercises cursor.key fallback
      ['legacy_cursor_key', { capturedAt: '2024-01-01T00:00:00.000Z' }],
    ],
  });
  try {
    const points = Array.from({ length: MAX_SNAPSHOT_POINTS + 2 }, (_, idx) =>
      makeBatchPoint(idx + 1),
    );
    const ok = await putSaveHistoryPointsBatch(points);
    assert.equal(ok, true);

    const stats = cursorFallbackMock.getStats();
    assert.equal(stats.keyCursorOpens, 0);
    assert.equal(stats.openCursorCalls, 1);
    assert.equal(stats.getAllCalls, 0);

    const historyStore = cursorFallbackMock.stores.get(SNAPSHOT_HISTORY_STORE)!;
    assert.equal(historyStore.size, MAX_SNAPSHOT_POINTS);
    assert.equal(
      historyStore.has('legacy_cursor_key'),
      false,
      'oldest legacy entry without val.cacheKey must be pruned via cursor.key fallback',
    );
    assert.equal(historyStore.has(points[0].cacheKey), false);
    assert.equal(historyStore.has(points[1].cacheKey), false);
    assert.equal(historyStore.has(points[2].cacheKey), true);
  } finally {
    cursorFallbackMock.restore();
  }

  // 2. Missing both index and store.openCursor -> falls back to store.getAll() and prunes oldest entries
  const getAllFallbackMock = installFaultyHistoryIndexedDb({
    hasTimestampIndex: false,
    hasOpenCursor: false,
    initialHistory: [
      // Corrupt entry without cacheKey is filtered out safely
      ['corrupt_no_key', { capturedAt: '2023-01-01T00:00:00.000Z' }],
    ],
  });
  try {
    const points = Array.from({ length: MAX_SNAPSHOT_POINTS + 3 }, (_, idx) =>
      makeBatchPoint(idx + 1),
    );
    const ok = await putSaveHistoryPointsBatch(points);
    assert.equal(ok, true);

    const stats = getAllFallbackMock.getStats();
    assert.equal(stats.keyCursorOpens, 0);
    assert.equal(stats.openCursorCalls, 0);
    assert.equal(stats.getAllCalls, 1);

    const historyStore = getAllFallbackMock.stores.get(SNAPSHOT_HISTORY_STORE)!;
    assert.equal(historyStore.has(points[0].cacheKey), false);
    assert.equal(historyStore.has(points[1].cacheKey), false);
    assert.equal(historyStore.has(points[2].cacheKey), false);
    assert.equal(historyStore.has(points[3].cacheKey), true);
  } finally {
    getAllFallbackMock.restore();
  }
});

test('R411: putSaveHistoryPointsBatch QuotaExceededError on tx.onabort evicts cached saves and performs one-shot retry', async () => {
  // 1. tx.onabort with QuotaExceededError -> evicts cached saves -> retry succeeds
  const recoverMock = installFaultyHistoryIndexedDb({
    historyWriteFaults: ['onabort_quota', 'ok'],
    initialSavedSaves: [
      [
        'zelzate_old_1.fm::01_08_2027',
        {
          key: 'zelzate_old_1.fm::01_08_2027',
          cachedAt: '2027-08-01T10:00:00.000Z',
          payload: { clubName: 'KVV Zelzate' },
        },
      ],
      [
        'zelzate_old_2.fm::02_08_2027',
        {
          key: 'zelzate_old_2.fm::02_08_2027',
          cachedAt: '2027-08-02T10:00:00.000Z',
          payload: { clubName: 'KVV Zelzate' },
        },
      ],
    ],
  });
  try {
    const point = makeBatchPoint(1);
    const ok = await putSaveHistoryPointsBatch([point]);
    assert.equal(ok, true);
    assert.equal(recoverMock.getStats().historyWriteAttempts, 2);
    assert.equal(
      recoverMock.stores.get(SAVE_CACHE_STORE)?.size,
      0,
      'quota eviction must clear cached saves to free room for retry',
    );
    assert.equal(recoverMock.stores.get(SNAPSHOT_HISTORY_STORE)?.has(point.cacheKey), true);
  } finally {
    recoverMock.restore();
  }

  // 2. QuotaExceededError when no cached saves exist -> evicted === 0 -> no retry, returns false
  const noEvictMock = installFaultyHistoryIndexedDb({
    historyWriteFaults: ['onerror_quota'],
    initialSavedSaves: [],
  });
  try {
    const ok = await putSaveHistoryPointsBatch([makeBatchPoint(2)]);
    assert.equal(ok, false);
    assert.equal(
      noEvictMock.getStats().historyWriteAttempts,
      1,
      'must not retry when zero cached saves were evicted',
    );
  } finally {
    noEvictMock.restore();
  }

  // 3. QuotaExceededError where eviction frees a save but one-shot retry also fails -> returns false
  const retryFailMock = installFaultyHistoryIndexedDb({
    historyWriteFaults: ['onerror_quota', 'onerror_quota'],
    initialSavedSaves: [
      [
        'zelzate_only.fm::01_08_2027',
        {
          key: 'zelzate_only.fm::01_08_2027',
          cachedAt: '2027-08-01T10:00:00.000Z',
          payload: {},
        },
      ],
    ],
  });
  try {
    const ok = await putSaveHistoryPointsBatch([makeBatchPoint(3)]);
    assert.equal(ok, false);
    assert.equal(
      retryFailMock.getStats().historyWriteAttempts,
      2,
      'quota retry must be strictly one-shot',
    );
  } finally {
    retryFailMock.restore();
  }
});

test('R421: openSaveCacheDb attaches db.onversionchange to close open handles cleanly', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  let closeCalls = 0;
  let throwOnClose = false;
  const dbHandle = {
    onversionchange: null as (() => void) | null,
    close: () => {
      closeCalls += 1;
      if (throwOnClose) {
        throw new Error('close failed');
      }
    },
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const req: Record<string, unknown> = {
        result: dbHandle,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  try {
    const db = await openSaveCacheDb();
    assert.ok(db, 'openSaveCacheDb must resolve the opened database handle');
    assert.equal(
      typeof dbHandle.onversionchange,
      'function',
      'openSaveCacheDb must attach db.onversionchange',
    );

    dbHandle.onversionchange?.();
    assert.equal(closeCalls, 1, 'db.onversionchange must close the open handle');

    throwOnClose = true;
    assert.doesNotThrow(
      () => dbHandle.onversionchange?.(),
      'db.onversionchange must swallow close errors',
    );
    assert.equal(closeCalls, 2);
  } finally {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R421: openSaveCacheDb waits through req.onblocked and resolves when sibling tab unblocks in time', async (t) => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  let closeCalls = 0;
  let upgradeRan = false;
  const stores = new Set<string>();

  const dbObj = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string) => {
      stores.add(name);
      return {
        indexNames: { contains: () => false },
        createIndex: () => {},
      };
    },
    onversionchange: null as (() => void) | null,
    close: () => {
      closeCalls += 1;
    },
  };

  const openReq = {
    result: dbObj,
    transaction: {
      objectStore: () => ({
        indexNames: { contains: () => false },
        createIndex: () => {},
      }),
    },
    onupgradeneeded: null as (() => void) | null,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onblocked: null as (() => void) | null,
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => openReq,
  };

  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const openPromise = openSaveCacheDb(200);

    // Simulate repeated onblocked events while a sibling tab is closing its handle.
    openReq.onblocked?.();
    openReq.onblocked?.();

    // Sibling tab closes its handle before the grace timeout expires.
    t.mock.timers.tick(15);
    openReq.onupgradeneeded?.();
    upgradeRan = stores.has(SAVE_CACHE_STORE) && stores.has(SNAPSHOT_HISTORY_STORE);
    openReq.onsuccess?.();

    const db = await openPromise;
    assert.ok(db, 'openSaveCacheDb must resolve upgraded DB handle after timely unblock');
    assert.equal(upgradeRan, true, 'onupgradeneeded must run after unblock');
    assert.equal(closeCalls, 0, 'resolved handle must remain open for caller');
    assert.equal(
      typeof dbObj.onversionchange,
      'function',
      'recovered handle must also attach db.onversionchange',
    );

    dbObj.onversionchange?.();
    assert.equal(closeCalls, 1);
  } finally {
    t.mock.timers.reset();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R421: openSaveCacheDb settles null on prolonged req.onblocked and closes late req.onsuccess handle', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  let closeCalls = 0;
  let throwOnClose = false;

  const lateDb = {
    onversionchange: null as (() => void) | null,
    close: () => {
      closeCalls += 1;
      if (throwOnClose) {
        throw new Error('late close failed');
      }
    },
  };

  const openReq = {
    result: lateDb,
    onupgradeneeded: null as (() => void) | null,
    onsuccess: null as (() => void) | null,
    onerror: null as (() => void) | null,
    onblocked: null as (() => void) | null,
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => openReq,
  };

  try {
    const openPromise = openSaveCacheDb(20);

    openReq.onblocked?.();
    const db = await openPromise;
    assert.equal(db, null, 'openSaveCacheDb must settle null when blocked timeout expires');
    assert.equal(closeCalls, 0);

    // Late onsuccess after timeout must close the handle instead of leaking it.
    openReq.onsuccess?.();
    assert.equal(closeCalls, 1, 'late onsuccess must close req.result to avoid leaking handle');
    assert.equal(
      lateDb.onversionchange,
      null,
      'late onsuccess must return early without attaching onversionchange',
    );

    // Errors thrown by late close() must be caught safely.
    throwOnClose = true;
    assert.doesNotThrow(() => openReq.onsuccess?.(), 'late onsuccess must swallow close errors');
    assert.equal(closeCalls, 2);
  } finally {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R469: openSaveCacheDb caches one handle per IDBFactory, evicts on onversionchange/onclose, and retries once on InvalidStateError', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  let openCalls = 0;
  let closeCalls = 0;
  let throwInvalidStateOnce = false;
  const handles: Array<{
    onversionchange: (() => void) | null;
    onclose: (() => void) | null;
    close: () => void;
    objectStoreNames: { contains: (name: string) => boolean };
    transaction: (names: string | string[], mode?: string) => unknown;
  }> = [];
  const historyMap = new Map<string, unknown>();

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      openCalls += 1;
      const handle = {
        onversionchange: null as (() => void) | null,
        onclose: null as (() => void) | null,
        close: () => {
          closeCalls += 1;
        },
        objectStoreNames: {
          contains: (name: string) =>
            name === SAVE_CACHE_STORE ||
            name === SNAPSHOT_HISTORY_STORE ||
            name === CHRONICLE_CHAPTERS_STORE,
        },
        transaction: () => {
          if (throwInvalidStateOnce) {
            throwInvalidStateOnce = false;
            const err = new Error('The database connection is closing.');
            err.name = 'InvalidStateError';
            throw err;
          }
          const tx: Record<string, unknown> = {
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: () => ({
              getAll: () => {
                const req: Record<string, unknown> = {
                  result: Array.from(historyMap.values()),
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => {
                  (req.onsuccess as (() => void) | null)?.();
                  (tx.oncomplete as (() => void) | null)?.();
                });
                return req;
              },
              count: () => {
                const req: Record<string, unknown> = {
                  result: historyMap.size,
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => {
                  (req.onsuccess as (() => void) | null)?.();
                  (tx.oncomplete as (() => void) | null)?.();
                });
                return req;
              },
            }),
          };
          return tx;
        },
      };
      handles.push(handle);
      const req: Record<string, unknown> = {
        result: handle,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  try {
    await listSaveHistoryPoints();
    await getSaveCacheRecordCounts();
    await listSaveHistoryPoints();
    assert.equal(openCalls, 1, 'back-to-back saveCache calls must reuse one IDB connection');
    assert.equal(closeCalls, 0, 'normal operations must not close the cached handle');

    // onversionchange evicts cached promise and closes the handle
    handles[0].onversionchange?.();
    assert.equal(closeCalls, 1);
    await listSaveHistoryPoints();
    assert.equal(openCalls, 2, 'next call after onversionchange must reopen cleanly');

    // onclose evicts cached promise so the next call reopens cleanly
    handles[1].onclose?.();
    await listSaveHistoryPoints();
    assert.equal(openCalls, 3, 'next call after onclose must reopen cleanly');

    // InvalidStateError on db.transaction evicts and retries once
    invalidateSaveHistoryPointsCache();
    throwInvalidStateOnce = true;
    const points = await listSaveHistoryPoints();
    assert.deepEqual(points, []);
    assert.equal(openCalls, 4, 'InvalidStateError must trigger a single reopen retry');
  } finally {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R469: getSaveCacheRecordCounts, clearChronicleChapters, saveChronicleChaptersOrder, replaceSaveHistoryAndChronicleChapters, and putSaveHistoryPointAndList optimize IDB access', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const stores = new Map<string, Map<string, Record<string, unknown>>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
  ]);
  let openCalls = 0;
  let txCount = 0;
  let storeGetAllCalls = 0;
  let indexGetAllCalls = 0;
  let indexKeyCursorCalls = 0;
  let storeCountCalls = 0;
  let failNextMultiStoreTx = false;

  const makeChapter = (id: string, clubScope: string, sortOrder: number): ChronicleChapter => ({
    id,
    clubScope,
    title: `Chapter ${id}`,
    kicker: 'Season 1',
    pullQuote: 'Quote',
    body: 'Body',
    startDate: '01/08/2027',
    endDate: '30/05/2028',
    sortOrder,
    createdAt: `2027-08-0${sortOrder + 1}T00:00:00.000Z`,
    updatedAt: `2027-08-0${sortOrder + 1}T00:00:00.000Z`,
  });

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      openCalls += 1;
      const db = {
        onversionchange: null as (() => void) | null,
        onclose: null as (() => void) | null,
        close: () => {},
        objectStoreNames: { contains: (name: string) => stores.has(name) },
        transaction: (storeNames: string | string[], mode: string = 'readonly') => {
          txCount += 1;
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          const snapshots = new Map<string, Map<string, Record<string, unknown>>>();
          if (mode === 'readwrite') {
            for (const name of names) {
              snapshots.set(name, new Map(stores.get(name) ?? []));
            }
          }
          let pendingOps = 0;
          let completeScheduled = false;
          let aborted = false;
          const rollback = () => {
            for (const [name, snap] of snapshots.entries()) {
              stores.set(name, new Map(snap));
            }
          };
          const tx: Record<string, unknown> = {
            error: null,
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: (name: string) => {
              const map = stores.get(name)!;
              return {
                indexNames: {
                  contains: (idxName: string) =>
                    name === CHRONICLE_CHAPTERS_STORE && idxName === CHRONICLE_CHAPTERS_CLUB_INDEX,
                },
                index: (idxName: string) => {
                  assert.equal(idxName, CHRONICLE_CHAPTERS_CLUB_INDEX);
                  return {
                    getAll: (scope: string) => {
                      indexGetAllCalls += 1;
                      pendingOps += 1;
                      const req: Record<string, unknown> = {
                        result: Array.from(map.values()).filter((r) => r.clubScope === scope),
                        onsuccess: null as (() => void) | null,
                        onerror: null as (() => void) | null,
                      };
                      queueMicrotask(() => {
                        (req.onsuccess as (() => void) | null)?.();
                        pendingOps -= 1;
                        scheduleComplete();
                      });
                      return req;
                    },
                    openKeyCursor: (query: unknown) => {
                      indexKeyCursorCalls += 1;
                      pendingOps += 1;
                      const targetScope =
                        query && typeof query === 'object' && 'lower' in (query as object)
                          ? (query as { lower: string }).lower
                          : String(query);
                      const matching = Array.from(map.entries()).filter(
                        ([, val]) => val.clubScope === targetScope,
                      );
                      const cursorReq: Record<string, unknown> = {
                        result: null,
                        onsuccess: null as (() => void) | null,
                        onerror: null as (() => void) | null,
                      };
                      let idx = 0;
                      const step = () => {
                        if (idx < matching.length) {
                          const [pk, val] = matching[idx++];
                          cursorReq.result = {
                            key: val.clubScope,
                            primaryKey: pk,
                            continue: () => queueMicrotask(step),
                          };
                          (cursorReq.onsuccess as (() => void) | null)?.();
                        } else {
                          cursorReq.result = null;
                          (cursorReq.onsuccess as (() => void) | null)?.();
                          pendingOps -= 1;
                          scheduleComplete();
                        }
                      };
                      queueMicrotask(step);
                      return cursorReq;
                    },
                  };
                },
                count: () => {
                  storeCountCalls += 1;
                  pendingOps += 1;
                  const req: Record<string, unknown> = {
                    result: map.size,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    (req.onsuccess as (() => void) | null)?.();
                    pendingOps -= 1;
                    scheduleComplete();
                  });
                  return req;
                },
                getAll: () => {
                  storeGetAllCalls += 1;
                  pendingOps += 1;
                  const req: Record<string, unknown> = {
                    result: Array.from(map.values()),
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  queueMicrotask(() => {
                    (req.onsuccess as (() => void) | null)?.();
                    pendingOps -= 1;
                    scheduleComplete();
                  });
                  return req;
                },
                put: (val: Record<string, unknown>, key: string) => {
                  if (
                    failNextMultiStoreTx &&
                    names.length === 2 &&
                    name === CHRONICLE_CHAPTERS_STORE
                  ) {
                    failNextMultiStoreTx = false;
                    aborted = true;
                    rollback();
                    queueMicrotask(() => {
                      tx.error = new Error('Simulated multi-store write failure');
                      (tx.onabort as (() => void) | null)?.();
                    });
                    return;
                  }
                  map.set(key, val);
                  scheduleComplete();
                },
                delete: (key: string) => {
                  map.delete(key);
                  scheduleComplete();
                },
                clear: () => {
                  map.clear();
                  scheduleComplete();
                },
              };
            },
          };
          const scheduleComplete = () => {
            if (completeScheduled || aborted) return;
            completeScheduled = true;
            queueMicrotask(() => {
              completeScheduled = false;
              if (!aborted && pendingOps === 0) {
                (tx.oncomplete as (() => void) | null)?.();
              }
            });
          };
          return tx;
        },
      };
      const req: Record<string, unknown> = {
        result: db,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  try {
    // 1. Seed via putSaveHistoryPointAndList + putChronicleChapter
    const p1 = makeBatchPoint(1);
    const p2 = makeBatchPoint(2);
    await putSaveHistoryPointsBatch([p1]);
    const timeline = await putSaveHistoryPointAndList(p2);
    assert.equal(timeline.length, 2);
    assert.equal(timeline[0].cacheKey, p2.cacheKey);
    assert.equal(openCalls, 1, 'putSaveHistoryPointAndList must reuse the single cached open');

    await putChronicleChapter(makeChapter('ch-1', 'kvv_zelzate', 0));
    await putChronicleChapter(makeChapter('ch-2', 'kvv_zelzate', 1));
    await putChronicleChapter(makeChapter('ch-other', 'other_club', 0));

    // 2. getSaveCacheRecordCounts uses count() in 1 readonly transaction with 0 store.getAll()
    const getAllBeforeCounts = storeGetAllCalls;
    const txBeforeCounts = txCount;
    const counts = await getSaveCacheRecordCounts();
    assert.deepEqual(counts, { saveHistoryCount: 2, chronicleChaptersCount: 3 });
    assert.equal(txCount - txBeforeCounts, 1, 'record counts must run in one readonly transaction');
    assert.equal(
      storeGetAllCalls,
      getAllBeforeCounts,
      'record counts must never call store.getAll()',
    );
    assert.equal(storeCountCalls, 2);

    // 3. saveChronicleChaptersOrder runs in 1 readwrite transaction using the club index
    const txBeforeReorder = txCount;
    const indexGetAllBeforeReorder = indexGetAllCalls;
    const reorderOk = await saveChronicleChaptersOrder('KVV Zelzate', ['ch-2', 'ch-1']);
    assert.equal(reorderOk, true);
    assert.equal(
      txCount - txBeforeReorder,
      1,
      'reorder must complete in one readwrite transaction',
    );
    assert.equal(indexGetAllCalls - indexGetAllBeforeReorder, 1);
    const reordered = await listChronicleChapters('KVV Zelzate');
    assert.deepEqual(
      reordered.map((c) => c.id),
      ['ch-2', 'ch-1'],
    );

    // 4. clearChronicleChapters(clubName) uses CHRONICLE_CHAPTERS_CLUB_INDEX.openKeyCursor without store.getAll()
    const getAllBeforeClear = storeGetAllCalls;
    const clearOk = await clearChronicleChapters('KVV Zelzate');
    assert.equal(clearOk, true);
    assert.equal(indexKeyCursorCalls, 1, 'club-scoped clear must use openKeyCursor on club index');
    assert.equal(
      storeGetAllCalls,
      getAllBeforeClear,
      'club-scoped clear must not call store.getAll()',
    );
    const remainingChapters = await listAllChronicleChapters();
    assert.deepEqual(
      remainingChapters.map((c) => c.id),
      ['ch-other'],
    );

    // 5. replaceSaveHistoryAndChronicleChapters rolls back both stores atomically on failure
    const txBeforeReplaceFail = txCount;
    failNextMultiStoreTx = true;
    const replaceFailed = await replaceSaveHistoryAndChronicleChapters(
      [makeBatchPoint(99)],
      [makeChapter('ch-new', 'ajax', 0)],
    );
    assert.equal(replaceFailed, false);
    assert.equal(
      txCount - txBeforeReplaceFail,
      1,
      'atomic replace must use one multi-store transaction',
    );
    assert.equal(
      stores.get(SNAPSHOT_HISTORY_STORE)?.size,
      2,
      'history store must roll back intact',
    );
    assert.equal(
      stores.get(CHRONICLE_CHAPTERS_STORE)?.size,
      1,
      'chronicle store must roll back intact',
    );
    assert.equal(openCalls, 1, 'all operations must share the single cached IDB connection');
  } finally {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R487: replaceSaveHistoryAndChronicleChapters evicts only parsed_saves on quota retry and preserves 100% of snapshot_history when retry also fails', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const stores = new Map<string, Map<string, unknown>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
  ]);
  const snap1 = makeBatchPoint(1);
  const snap2 = makeBatchPoint(2);
  const saveStore = stores.get(SAVE_CACHE_STORE)!;
  const historyStore = stores.get(SNAPSHOT_HISTORY_STORE)!;
  saveStore.set(snap1.cacheKey, {
    key: snap1.cacheKey,
    cachedAt: '2026-08-01T10:00:00.000Z',
    payload: { clubName: 'KVV Zelzate' },
  });
  saveStore.set(snap2.cacheKey, {
    key: snap2.cacheKey,
    cachedAt: '2026-09-01T10:00:00.000Z',
    payload: { clubName: 'KVV Zelzate' },
  });
  historyStore.set(snap1.cacheKey, snap1);
  historyStore.set(snap2.cacheKey, snap2);

  let replaceTxAttempts = 0;
  const db = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    close: () => {},
    transaction: (storeNames: string | string[]) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const isMultiStoreReplace =
        names.includes(SNAPSHOT_HISTORY_STORE) && names.includes(CHRONICLE_CHAPTERS_STORE);
      const snapshotsBeforeTx = new Map<string, Map<string, unknown>>();
      for (const n of names) {
        snapshotsBeforeTx.set(n, new Map(stores.get(n) ?? []));
      }
      const tx: {
        error: DOMException | null;
        oncomplete: (() => void) | null;
        onerror: (() => void) | null;
        onabort: (() => void) | null;
        objectStore: (name: string) => unknown;
      } = {
        error: null,
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: (name: string) => {
          const map = stores.get(name)!;
          return {
            clear: () => {
              map.clear();
            },
            put: (value: unknown, key: string) => {
              map.set(key, value);
            },
            delete: (key: string) => {
              map.delete(key);
            },
            getAll: () => {
              const req: { result: unknown[]; onsuccess: (() => void) | null } = {
                result: [...map.values()],
                onsuccess: null,
              };
              queueMicrotask(() => req.onsuccess?.());
              return req;
            },
          };
        },
      };
      if (isMultiStoreReplace) {
        replaceTxAttempts += 1;
        setTimeout(() => {
          // Roll back aborted multi-store transaction (standard IDB atomic abort semantics)
          for (const [n, prev] of snapshotsBeforeTx.entries()) {
            stores.set(n, prev);
          }
          const err = new Error('QuotaExceededError') as DOMException;
          Object.defineProperty(err, 'name', { value: 'QuotaExceededError' });
          tx.error = err;
          tx.onabort?.();
        }, 0);
      } else {
        setTimeout(() => tx.oncomplete?.(), 0);
      }
      return tx;
    },
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const req: { result: unknown; onsuccess: (() => void) | null } = {
        result: db,
        onsuccess: null,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  try {
    const ok = await replaceSaveHistoryAndChronicleChapters([makeBatchPoint(99)], []);
    assert.equal(ok, false);
    assert.equal(replaceTxAttempts, 2, 'must attempt initial write + 1 quota retry');
    assert.equal(
      stores.get(SAVE_CACHE_STORE)!.size,
      0,
      'parsed_saves entries should be evicted on quota retry',
    );
    const remainingHistory = stores.get(SNAPSHOT_HISTORY_STORE)!;
    assert.equal(
      remainingHistory.size,
      2,
      'prior snapshot_history rows must remain 100% intact when replacement fails',
    );
    assert.equal(remainingHistory.has(snap1.cacheKey), true);
    assert.equal(remainingHistory.has(snap2.cacheKey), true);
  } finally {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R487: saveCache IndexedDB mutations broadcast snapshotHistory and chronicleChapters invalidations and respect silentCrossTab', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const originalWindow = (globalThis as { window?: unknown }).window;
  const { resetCrossTabSyncForTests } = await import('./crossTabSync.ts');
  const stores = new Map<string, Map<string, unknown>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
  ]);
  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    close: () => {},
    transaction: () => {
      const tx: {
        error: DOMException | null;
        oncomplete: (() => void) | null;
        onerror: (() => void) | null;
        onabort: (() => void) | null;
        objectStore: (name: string) => unknown;
      } = {
        error: null,
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: (name: string) => {
          const map = stores.get(name)!;
          return {
            clear: () => {
              map.clear();
            },
            put: (value: unknown, key: string) => {
              map.set(key, value);
            },
            delete: (key: string) => {
              map.delete(key);
            },
            getAll: () => {
              const req: { result: unknown[]; onsuccess: (() => void) | null } = {
                result: [...map.values()],
                onsuccess: null,
              };
              queueMicrotask(() => req.onsuccess?.());
              return req;
            },
          };
        },
      };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
  };
  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const req: { result: unknown; onsuccess: (() => void) | null } = {
        result: db,
        onsuccess: null,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  const posted: Array<{ storeId: string; action?: string }> = [];
  class StubBroadcastChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    postMessage(msg: { storeId: string; action?: string }) {
      posted.push(msg);
    }
    close() {}
  }

  (globalThis as { window?: unknown }).window = {
    BroadcastChannel: StubBroadcastChannel,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetCrossTabSyncForTests('tab-savecache-r487');

  try {
    const snap1 = makeBatchPoint(1);
    const snap2 = makeBatchPoint(2);
    const chapter1 = {
      id: 'ch-r487-1',
      clubScope: 'kvv_zelzate',
      kicker: 'Chapter 1',
      title: 'Opening Push',
      startDate: '01/08/2026',
      endDate: '01/09/2026',
      pullQuote: '',
      body: 'Strong start',
      sortOrder: 0,
      createdAt: '2026-08-01T10:00:00.000Z',
      updatedAt: '2026-08-01T10:00:00.000Z',
    };

    assert.equal(await putSaveHistoryPointsBatch([snap1]), true);
    assert.equal(posted.at(-1)?.storeId, 'snapshotHistory');

    await putSaveHistoryPointAndList(snap2);
    assert.equal(posted.at(-1)?.storeId, 'snapshotHistory');

    assert.equal(await deleteSaveHistoryPoint(snap1.cacheKey), true);
    assert.equal(posted.at(-1)?.storeId, 'snapshotHistory');

    assert.equal(await clearSaveHistoryPoints(), true);
    assert.equal(posted.at(-1)?.storeId, 'snapshotHistory');
    assert.equal(posted.at(-1)?.action, 'clear');

    assert.equal(await putChronicleChapter(chapter1), true);
    assert.equal(posted.at(-1)?.storeId, 'chronicleChapters');

    assert.equal(await saveChronicleChaptersOrder('KVV Zelzate', [chapter1.id]), true);
    assert.equal(posted.at(-1)?.storeId, 'chronicleChapters');

    assert.equal(await deleteChronicleChapter(chapter1.id), true);
    assert.equal(posted.at(-1)?.storeId, 'chronicleChapters');

    assert.equal(await clearChronicleChapters('KVV Zelzate'), true);
    assert.equal(posted.at(-1)?.storeId, 'chronicleChapters');

    const beforeSilent = posted.length;
    assert.equal(
      await replaceSaveHistoryAndChronicleChapters([snap1], [chapter1], { silentCrossTab: true }),
      true,
    );
    assert.equal(
      posted.length,
      beforeSilent,
      'silentCrossTab must suppress intermediate IDB broadcasts during atomic backup commit',
    );

    assert.equal(await replaceSaveHistoryAndChronicleChapters([snap2], [chapter1]), true);
    assert.deepEqual(
      posted.slice(-2).map((m) => m.storeId),
      ['snapshotHistory', 'chronicleChapters'],
    );

    assert.equal(await clearAllSaveCache(), true);
    assert.deepEqual(
      posted.slice(-2).map((m) => [m.storeId, m.action]),
      [
        ['snapshotHistory', 'clear'],
        ['chronicleChapters', 'clear'],
      ],
    );
  } finally {
    resetCrossTabSyncForTests();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('R574: putChronicleChapter and saveChronicleChaptersOrder recover from QuotaExceededError by evicting parsed_saves while preserving snapshot_history and publishing chronicleChapters', async () => {
  const { resetCrossTabSyncForTests } = await import('./crossTabSync.ts');
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const originalWindow = (globalThis as { window?: unknown }).window;
  const posted: Array<{ storeId?: string; action?: string }> = [];

  class FakeBroadcastChannel {
    name: string;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor(name: string) {
      this.name = name;
    }
    postMessage(data: { storeId?: string; action?: string }) {
      posted.push(data);
    }
    close() {}
  }

  const stores = new Map<string, Map<string, unknown>>([
    [
      SAVE_CACHE_STORE,
      new Map<string, unknown>([
        [
          'old_save_1.fm::01_08_2027',
          {
            key: 'old_save_1.fm::01_08_2027',
            cachedAt: '2027-08-01T00:00:00.000Z',
            payload: { heavy: 1 },
          },
        ],
      ]),
    ],
    [
      SNAPSHOT_HISTORY_STORE,
      new Map<string, unknown>([
        ['old_save_1.fm::01_08_2027', makeBatchPoint(1)],
        ['old_save_2.fm::02_08_2027', makeBatchPoint(2)],
      ]),
    ],
    [CHRONICLE_CHAPTERS_STORE, new Map<string, unknown>()],
  ]);

  let chronicleWriteAttempts = 0;
  let chronicleFailMode: 'none' | 'quota_once' | 'quota_always' | 'non_quota' = 'quota_once';

  const makeQuotaError = () => {
    const err = new Error('QuotaExceededError');
    err.name = 'QuotaExceededError';
    return err;
  };

  const mockDb = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    close: () => {},
    transaction: (storeNames: string | string[], mode: string) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const tx: Record<string, unknown> = {};
      const staged = new Map<string, Array<{ op: 'put' | 'delete'; key: string; val?: unknown }>>();
      let scheduledCommit = false;

      const scheduleFinish = () => {
        if (scheduledCommit) return;
        scheduledCommit = true;
        queueMicrotask(() => {
          const isChronicleWrite = mode === 'readwrite' && names.includes(CHRONICLE_CHAPTERS_STORE);
          if (isChronicleWrite) {
            chronicleWriteAttempts += 1;
            if (chronicleFailMode === 'quota_once' || chronicleFailMode === 'quota_always') {
              if (chronicleFailMode === 'quota_once') chronicleFailMode = 'none';
              tx.error = makeQuotaError();
              if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
              return;
            }
            if (chronicleFailMode === 'non_quota') {
              const err = new Error('DataError');
              err.name = 'DataError';
              tx.error = err;
              if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
              return;
            }
          }
          for (const [sName, ops] of staged.entries()) {
            const target = stores.get(sName);
            if (!target) continue;
            for (const op of ops) {
              if (op.op === 'put') target.set(op.key, op.val);
              else target.delete(op.key);
            }
          }
          if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
        });
      };

      tx.objectStore = (storeName: string) => {
        const target = stores.get(storeName) ?? new Map<string, unknown>();
        const queueOp = (op: { op: 'put' | 'delete'; key: string; val?: unknown }) => {
          const list = staged.get(storeName) ?? [];
          list.push(op);
          staged.set(storeName, list);
          scheduleFinish();
        };
        return {
          indexNames: { contains: () => false },
          put: (val: unknown, key: string) => queueOp({ op: 'put', key, val }),
          delete: (key: string) => queueOp({ op: 'delete', key }),
          getAll: () => {
            const req: Record<string, unknown> = {};
            queueMicrotask(() => {
              req.result = Array.from(target.values());
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              scheduleFinish();
            });
            return req;
          },
        };
      };
      return tx;
    },
  };

  (globalThis as { indexedDB: unknown }).indexedDB = {
    open: () => {
      const req: Record<string, unknown> = { result: mockDb };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };
  (globalThis as { window: unknown }).window = {
    BroadcastChannel: FakeBroadcastChannel,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetCrossTabSyncForTests('tab-savecache-r574');

  const chapterA: ChronicleChapter = {
    id: 'ch-r574-a',
    clubScope: 'KVV Zelzate',
    kicker: 'Chapter 1',
    title: 'First Push',
    startDate: '01/08/2027',
    endDate: '01/09/2027',
    pullQuote: '',
    body: 'Great start',
    sortOrder: 0,
    createdAt: '2027-08-01T10:00:00.000Z',
    updatedAt: '2027-08-01T10:00:00.000Z',
  };
  const chapterB: ChronicleChapter = {
    ...chapterA,
    id: 'ch-r574-b',
    title: 'Second Push',
    sortOrder: 1,
    createdAt: '2027-08-02T10:00:00.000Z',
  };

  try {
    // 1. putChronicleChapter hits QuotaExceededError -> evicts parsed_saves, preserves snapshot_history, retries once, publishes update
    const putOk = await putChronicleChapter(chapterA);
    assert.equal(putOk, true);
    assert.equal(chronicleWriteAttempts, 2);
    assert.equal(stores.get(SAVE_CACHE_STORE)?.size, 0, 'parsed_saves should be evicted');
    assert.equal(
      stores.get(SNAPSHOT_HISTORY_STORE)?.size,
      2,
      'snapshot_history must remain intact',
    );
    assert.equal(posted.at(-1)?.storeId, 'chronicleChapters');

    // Seed chapter B cleanly and another rebuildable parsed_saves entry for reorder test
    chronicleFailMode = 'none';
    assert.equal(await putChronicleChapter(chapterB), true);
    stores.get(SAVE_CACHE_STORE)?.set('old_save_2.fm::02_08_2027', {
      key: 'old_save_2.fm::02_08_2027',
      cachedAt: '2027-08-02T00:00:00.000Z',
      payload: { heavy: 2 },
    });

    // 2. saveChronicleChaptersOrder hits QuotaExceededError -> evicts parsed_saves, preserves snapshot_history, retries once, publishes update
    chronicleWriteAttempts = 0;
    chronicleFailMode = 'quota_once';
    const broadcastsBeforeOrder = posted.length;
    const orderOk = await saveChronicleChaptersOrder('KVV Zelzate', [chapterB.id, chapterA.id]);
    assert.equal(orderOk, true);
    assert.equal(chronicleWriteAttempts, 2);
    assert.equal(stores.get(SAVE_CACHE_STORE)?.size, 0);
    assert.equal(stores.get(SNAPSHOT_HISTORY_STORE)?.size, 2);
    assert.equal(posted.length, broadcastsBeforeOrder + 1);
    assert.equal(posted.at(-1)?.storeId, 'chronicleChapters');
    const reordered = await listChronicleChapters('KVV Zelzate');
    assert.deepEqual(
      reordered.map((c) => c.id),
      [chapterB.id, chapterA.id],
    );

    // 3. QuotaExceededError when parsed_saves is empty -> no retry, returns false, no broadcast
    chronicleWriteAttempts = 0;
    chronicleFailMode = 'quota_always';
    const broadcastsBeforeFail = posted.length;
    assert.equal(await putChronicleChapter(chapterA), false);
    assert.equal(chronicleWriteAttempts, 1, 'must not retry when parsed_saves is empty');
    assert.equal(posted.length, broadcastsBeforeFail, 'failed write must not publish cross-tab');

    // 4. Non-quota error -> no eviction, no retry, returns false
    stores.get(SAVE_CACHE_STORE)?.set('keep_save.fm::03_08_2027', {
      key: 'keep_save.fm::03_08_2027',
      cachedAt: '2027-08-03T00:00:00.000Z',
      payload: { keep: true },
    });
    chronicleWriteAttempts = 0;
    chronicleFailMode = 'non_quota';
    assert.equal(
      await saveChronicleChaptersOrder('KVV Zelzate', [chapterA.id, chapterB.id]),
      false,
    );
    assert.equal(chronicleWriteAttempts, 1, 'non-quota error must not retry');
    assert.equal(stores.get(SAVE_CACHE_STORE)?.size, 1, 'non-quota error must not evict cache');
    assert.equal(posted.length, broadcastsBeforeFail);
  } finally {
    resetCrossTabSyncForTests();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('R671: listSaveHistoryPoints deduplicates concurrent reads, serves warm shallow clones, and invalidates on writes, quota eviction, and cross-tab events', async () => {
  const { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests } = await import('./crossTabSync');
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const originalWindow = (globalThis as { window?: unknown }).window;
  resetCrossTabSyncForTests('tab-r671-cache');

  const historyStore = new Map<string, SaveHistoryPoint>();
  const saveStore = new Map<string, Record<string, unknown>>();
  const chronicleStore = new Map<string, Record<string, unknown>>();
  let getAllCount = 0;

  const makePoint = (idx: number, clubName = 'KVV Zelzate'): SaveHistoryPoint => ({
    ...makeBatchPoint(idx),
    clubName,
  });
  const p1 = makePoint(1);
  const p2 = makePoint(2);
  historyStore.set(p1.cacheKey, p1);
  historyStore.set(p2.cacheKey, p2);

  const storageListeners = new Set<(event: StorageEvent) => void>();
  const localMap = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => localMap.set(k, v),
      removeItem: (k: string) => localMap.delete(k),
    },
    addEventListener: (event: string, cb: (e: StorageEvent) => void) => {
      if (event === 'storage') storageListeners.add(cb);
    },
    removeEventListener: (event: string, cb: (e: StorageEvent) => void) => {
      if (event === 'storage') storageListeners.delete(cb);
    },
  };

  const makeStore = (
    name: string,
    txCallbacks: { scheduleComplete: () => void },
  ): Record<string, unknown> => {
    const map =
      name === SNAPSHOT_HISTORY_STORE
        ? (historyStore as unknown as Map<string, Record<string, unknown>>)
        : name === SAVE_CACHE_STORE
          ? saveStore
          : chronicleStore;
    return {
      indexNames: { contains: () => false },
      getAll: () => {
        if (name === SNAPSHOT_HISTORY_STORE) getAllCount += 1;
        const req: Record<string, unknown> = {
          result: Array.from(map.values()),
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => {
          (req.onsuccess as (() => void) | null)?.();
          txCallbacks.scheduleComplete();
        });
        return req;
      },
      put: (val: Record<string, unknown>, key?: string) => {
        const k = key ?? String(val.cacheKey ?? val.id ?? val.key ?? '');
        map.set(k, val);
        txCallbacks.scheduleComplete();
      },
      delete: (key: string) => {
        map.delete(key);
        txCallbacks.scheduleComplete();
      },
      clear: () => {
        map.clear();
        txCallbacks.scheduleComplete();
      },
    };
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const dbObj = {
        objectStoreNames: {
          contains: (name: string) =>
            name === SNAPSHOT_HISTORY_STORE ||
            name === SAVE_CACHE_STORE ||
            name === CHRONICLE_CHAPTERS_STORE,
        },
        close: () => {},
        transaction: () => {
          let scheduled = false;
          const tx: Record<string, unknown> = {
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: (name: string) =>
              makeStore(name, {
                scheduleComplete: () => {
                  if (scheduled) return;
                  scheduled = true;
                  queueMicrotask(() => {
                    scheduled = false;
                    (tx.oncomplete as (() => void) | null)?.();
                  });
                },
              }),
          };
          return tx;
        },
      };
      const req: Record<string, unknown> = {
        result: dbObj,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  try {
    invalidateSaveHistoryPointsCache();

    // 1. Concurrent cold calls share a single IndexedDB getAll() and return independent shallow clones
    const [a, b, c] = await Promise.all([
      listSaveHistoryPoints(),
      listSaveHistoryPoints(),
      listSaveHistoryPoints(),
    ]);
    assert.equal(getAllCount, 1, 'Concurrent cold reads must share one IDB getAll()');
    assert.equal(a.length, 2);
    assert.equal(b.length, 2);
    assert.equal(c.length, 2);
    assert.notEqual(a, b, 'Each caller must receive a shallow clone');

    // Mutating caller array must not corrupt the cached array
    a.pop();
    const warm = await listSaveHistoryPoints();
    assert.equal(getAllCount, 1, 'Warm follow-up read must hit in-memory cache');
    assert.equal(warm.length, 2, 'Caller mutation must not poison cache');

    // 2. Writes invalidate the cache
    const p3 = makePoint(3);
    await putSaveHistoryPointsBatch([p3]);
    const getAllAfterBatchWrite = getAllCount;
    const afterBatch = await listSaveHistoryPoints();
    assert.equal(
      getAllCount,
      getAllAfterBatchWrite + 1,
      'putSaveHistoryPointsBatch must invalidate cache',
    );
    assert.equal(afterBatch.length, 3);

    const p4 = makePoint(4);
    const afterPutAndList = await putSaveHistoryPointAndList(p4);
    assert.equal(afterPutAndList.length, 4);
    const afterPutAndListFollowup = await listSaveHistoryPoints();
    assert.equal(afterPutAndListFollowup.length, 4);
    const getAllBeforeDelete = getAllCount;

    await deleteSaveHistoryPoint(p4.cacheKey);
    const afterDelete = await listSaveHistoryPoints();
    assert.equal(getAllCount, getAllBeforeDelete + 1, 'deleteSaveHistoryPoint must invalidate');
    assert.equal(afterDelete.length, 3);

    await replaceSaveHistoryAndChronicleChapters([p1, p2], []);
    const afterReplace = await listSaveHistoryPoints();
    assert.equal(
      getAllCount,
      getAllBeforeDelete + 2,
      'replaceSaveHistoryAndChronicleChapters must invalidate',
    );
    assert.equal(afterReplace.length, 2);

    // 3. Cross-tab snapshotHistory beacon invalidates cache
    const getAllBeforeCrossTab = getAllCount;
    for (const listener of storageListeners) {
      listener({
        key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
        newValue: JSON.stringify({
          storeId: 'snapshotHistory',
          revision: 99,
          sourceTabId: 'tab-remote-r671',
          syncedAt: new Date().toISOString(),
        }),
      } as StorageEvent);
    }
    await listSaveHistoryPoints();
    assert.equal(
      getAllCount,
      getAllBeforeCrossTab + 1,
      'Cross-tab snapshotHistory event must invalidate cache',
    );

    // 4. clearSaveHistoryPoints and clearAllSaveCache invalidate cache
    await clearSaveHistoryPoints();
    assert.deepEqual(await listSaveHistoryPoints(), []);
    historyStore.set(p1.cacheKey, p1);
    await clearAllSaveCache();
    assert.deepEqual(await listSaveHistoryPoints(), []);
  } finally {
    invalidateSaveHistoryPointsCache();
    resetCrossTabSyncForTests();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('R671: listLatestSaveHistoryPoints walks by_captured_at in reverse, stops at limit without getAll, and falls back when index is absent', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const makePoint = (idx: number, clubName: string, capturedAt: string): SaveHistoryPoint => ({
    ...makeBatchPoint(idx),
    clubName,
    capturedAt,
  });

  const seeded: SaveHistoryPoint[] = [
    makePoint(1, 'KVV Zelzate', '2026-01-01T10:00:00.000Z'),
    makePoint(2, 'KVV Zelzate', '2026-02-01T10:00:00.000Z'),
    makePoint(3, 'Other FC', '2026-03-01T10:00:00.000Z'),
    makePoint(4, 'KVV Zelzate', '2026-04-01T10:00:00.000Z'),
    makePoint(5, 'Other FC', '2026-05-01T10:00:00.000Z'),
    makePoint(6, 'KVV Zelzate', '2026-06-01T10:00:00.000Z'),
  ];

  let getAllCount = 0;
  let indexCursorSteps = 0;
  let indexCursorDirections: Array<string | undefined> = [];
  let hasIndex = true;

  const installMock = () => {
    const map = new Map<string, SaveHistoryPoint>(seeded.map((p) => [p.cacheKey, p]));
    (globalThis as { indexedDB?: unknown }).indexedDB = {
      open: () => {
        const dbObj = {
          objectStoreNames: { contains: (name: string) => name === SNAPSHOT_HISTORY_STORE },
          close: () => {},
          transaction: () => ({
            objectStore: () => ({
              indexNames: {
                contains: (idxName: string) =>
                  hasIndex && idxName === SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
              },
              index: () => ({
                openCursor: (_range: unknown, direction?: string) => {
                  indexCursorDirections.push(direction);
                  const sorted = Array.from(map.values()).sort((a, b) =>
                    direction === 'prev'
                      ? b.capturedAt.localeCompare(a.capturedAt)
                      : a.capturedAt.localeCompare(b.capturedAt),
                  );
                  let i = 0;
                  const req: Record<string, unknown> = {
                    result: null,
                    onsuccess: null as (() => void) | null,
                    onerror: null as (() => void) | null,
                  };
                  const step = () => {
                    if (i < sorted.length) {
                      const val = sorted[i++];
                      indexCursorSteps += 1;
                      req.result = {
                        value: val,
                        continue: () => queueMicrotask(step),
                      };
                    } else {
                      req.result = null;
                    }
                    (req.onsuccess as (() => void) | null)?.();
                  };
                  queueMicrotask(step);
                  return req;
                },
              }),
              getAll: () => {
                getAllCount += 1;
                const req: Record<string, unknown> = {
                  result: Array.from(map.values()),
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
                return req;
              },
            }),
          }),
        };
        const openReq: Record<string, unknown> = {
          result: dbObj,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onupgradeneeded: null as (() => void) | null,
          onblocked: null as (() => void) | null,
        };
        queueMicrotask(() => (openReq.onsuccess as (() => void) | null)?.());
        return openReq;
      },
    };
  };

  try {
    installMock();
    invalidateSaveHistoryPointsCache();

    // 1. Reverse cursor stops as soon as 2 matches for KVV Zelzate are collected (steps through #6, #5, #4 = 3 steps, never reads #3/#2/#1)
    const latestTwoZelzate = await listLatestSaveHistoryPoints(2, 'kvv zelzate');
    assert.equal(getAllCount, 0, 'Cold latest-N read must not call getAll() when index exists');
    assert.deepEqual(indexCursorDirections, ['prev']);
    assert.equal(indexCursorSteps, 3, 'Reverse cursor must stop immediately after 2 club matches');
    assert.deepEqual(
      latestTwoZelzate.map((p) => p.capturedAt),
      ['2026-06-01T10:00:00.000Z', '2026-04-01T10:00:00.000Z'],
    );

    // 2. When limit <= 0 returns empty without touching IDB
    assert.deepEqual(await listLatestSaveHistoryPoints(0), []);
    assert.equal(indexCursorSteps, 3);

    // 3. When by_captured_at index is missing, falls back cleanly to listSaveHistoryPoints()
    hasIndex = false;
    invalidateSaveHistoryPointsCache();
    const fallbackTwo = await listLatestSaveHistoryPoints(2, 'Other FC');
    assert.equal(getAllCount, 1, 'Missing index must fall back to listSaveHistoryPoints()');
    assert.deepEqual(
      fallbackTwo.map((p) => p.capturedAt),
      ['2026-05-01T10:00:00.000Z', '2026-03-01T10:00:00.000Z'],
    );

    // 4. Subsequent call while cache is warm serves from memory without any IDB access
    const warmTwo = await listLatestSaveHistoryPoints(2, 'KVV Zelzate');
    assert.equal(getAllCount, 1, 'Warm cache must avoid additional IDB reads');
    assert.deepEqual(
      warmTwo.map((p) => p.capturedAt),
      ['2026-06-01T10:00:00.000Z', '2026-04-01T10:00:00.000Z'],
    );
  } finally {
    invalidateSaveHistoryPointsCache();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R692: pre-dispatch invalidation guarantees UI snapshotHistory subscribers read fresh IndexedDB state after repeated reads and resets', async () => {
  const { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests, subscribeCrossTabStore } =
    await import('./crossTabSync.ts');
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const originalWindow = (globalThis as { window?: unknown }).window;

  const snap1 = createSaveHistoryPoint({
    saveName: 'snap-1.fm',
    clubName: 'Arsenal',
    inGameDate: '01/08/2026',
    capturedAt: '2026-08-01T10:00:00.000Z',
    players: [makePlayer({ uid: 1, name: 'Bukayo Saka' })],
  });
  const snap2 = createSaveHistoryPoint({
    saveName: 'snap-2.fm',
    clubName: 'Arsenal',
    inGameDate: '01/09/2026',
    capturedAt: '2026-09-01T10:00:00.000Z',
    players: [makePlayer({ uid: 1, name: 'Bukayo Saka' })],
  });

  const historyStore = new Map<string, SaveHistoryPoint>([[snap1.cacheKey, snap1]]);
  const storageListeners = new Set<(ev: StorageEvent) => void>();

  (globalThis as { window?: unknown }).window = {
    addEventListener: (type: string, fn: (ev: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.add(fn);
    },
    removeEventListener: (type: string, fn: (ev: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.delete(fn);
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const dbObj = {
        objectStoreNames: { contains: (name: string) => name === SNAPSHOT_HISTORY_STORE },
        close: () => {},
        transaction: () => ({
          objectStore: () => ({
            getAll: () => {
              const req: Record<string, unknown> = {
                result: [...historyStore.values()],
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
              return req;
            },
          }),
        }),
      };
      const req: Record<string, unknown> = {
        result: dbObj,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  const emitRemoteSnapshotEvent = (revision: number) => {
    for (const listener of [...storageListeners]) {
      listener({
        key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
        newValue: JSON.stringify({
          storeId: 'snapshotHistory',
          revision,
          sourceTabId: 'tab-remote-r692',
          syncedAt: new Date(Date.now() + revision * 1000).toISOString(),
        }),
      } as StorageEvent);
    }
  };

  try {
    resetCrossTabSyncForTests('tab-local-r692');
    invalidateSaveHistoryPointsCache();

    // 1. Warm cache with snap-1
    const firstRead = await listSaveHistoryPoints();
    assert.deepEqual(
      firstRead.map((p) => p.saveName),
      ['snap-1.fm'],
    );

    // 2. Register UI subscriber (synchronously triggers listSaveHistoryPoints inside callback)
    const observedPromises: Array<Promise<SaveHistoryPoint[]>> = [];
    const unsubUi = subscribeCrossTabStore('snapshotHistory', () => {
      observedPromises.push(listSaveHistoryPoints());
    });

    // 3. Second read must NOT push cache invalidator behind the UI subscriber
    const secondRead = await listSaveHistoryPoints();
    assert.deepEqual(
      secondRead.map((p) => p.saveName),
      ['snap-1.fm'],
    );

    // 4. Remote tab replaces IndexedDB directly with snap-2 and fires cross-tab event
    historyStore.clear();
    historyStore.set(snap2.cacheKey, snap2);
    emitRemoteSnapshotEvent(1);

    assert.equal(
      observedPromises.length,
      1,
      'UI subscriber must have triggered listSaveHistoryPoints',
    );
    const refreshed = await observedPromises[0];
    assert.deepEqual(
      refreshed.map((p) => p.saveName),
      ['snap-2.fm'],
      'UI subscriber must receive fresh IndexedDB state instead of stale warm cache',
    );
    unsubUi();

    // 5. After resetCrossTabSyncForTests, subsequent reads cleanly re-attach pre-dispatch invalidation
    resetCrossTabSyncForTests('tab-local-r692-after-reset');
    await listSaveHistoryPoints();
    const observedAfterReset: Array<Promise<SaveHistoryPoint[]>> = [];
    const unsubAfterReset = subscribeCrossTabStore('snapshotHistory', () => {
      observedAfterReset.push(listSaveHistoryPoints());
    });
    await listSaveHistoryPoints();
    historyStore.clear();
    historyStore.set(snap1.cacheKey, snap1);
    emitRemoteSnapshotEvent(2);
    assert.equal(observedAfterReset.length, 1);
    assert.deepEqual(
      (await observedAfterReset[0]).map((p) => p.saveName),
      ['snap-1.fm'],
    );
    unsubAfterReset();
  } finally {
    invalidateSaveHistoryPointsCache();
    resetCrossTabSyncForTests();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('R692: replaceSaveHistoryAndChronicleChapters invalidates snapshotHistoryCache before IndexedDB transaction resolves', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const snap1 = createSaveHistoryPoint({
    saveName: 'before-restore.fm',
    clubName: 'Arsenal',
    inGameDate: '01/08/2026',
    capturedAt: '2026-08-01T10:00:00.000Z',
    players: [makePlayer({ uid: 1, name: 'Bukayo Saka' })],
  });
  const snap2 = createSaveHistoryPoint({
    saveName: 'after-restore.fm',
    clubName: 'Arsenal',
    inGameDate: '01/09/2026',
    capturedAt: '2026-09-01T10:00:00.000Z',
    players: [makePlayer({ uid: 1, name: 'Bukayo Saka' })],
  });

  const historyStore = new Map<string, SaveHistoryPoint>([[snap1.cacheKey, snap1]]);
  let getAllCount = 0;
  let releaseWriteTx: (() => void) | null = null;
  let resolveWriteTxStarted!: () => void;
  const writeTxStarted = new Promise<void>((resolve) => {
    resolveWriteTxStarted = resolve;
  });

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const dbObj = {
        objectStoreNames: { contains: (name: string) => name === SNAPSHOT_HISTORY_STORE },
        close: () => {},
        transaction: (_stores: string | string[], mode?: string) => {
          const tx: Record<string, unknown> = {
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: () => ({
              getAll: () => {
                getAllCount += 1;
                const req: Record<string, unknown> = {
                  result: [...historyStore.values()],
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
                return req;
              },
              clear: () => {
                historyStore.clear();
              },
              put: (val: SaveHistoryPoint, key?: string) => {
                historyStore.set(key ?? val.cacheKey, val);
              },
            }),
          };
          if (mode === 'readwrite') {
            releaseWriteTx = () => (tx.oncomplete as (() => void) | null)?.();
            resolveWriteTxStarted();
          }
          return tx;
        },
      };
      const req: Record<string, unknown> = {
        result: dbObj,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onupgradeneeded: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  try {
    invalidateSaveHistoryPointsCache();
    const warm = await listSaveHistoryPoints();
    assert.equal(getAllCount, 1);
    assert.deepEqual(
      warm.map((p) => p.saveName),
      ['before-restore.fm'],
    );

    // Start atomic restore (write transaction stays pending until releaseWriteTx is called)
    const replacePromise = replaceSaveHistoryAndChronicleChapters([snap2], [], {
      silentCrossTab: true,
    });
    await writeTxStarted;
    assert.ok(releaseWriteTx, 'Expected write transaction to be in flight');

    // Reading while restore is in flight must NOT serve stale cached snap1
    const midRestoreRead = await listSaveHistoryPoints();
    assert.equal(
      getAllCount,
      2,
      'Cache must already be invalidated before replaceSaveHistoryAndChronicleChapters resolves',
    );
    assert.deepEqual(
      midRestoreRead.map((p) => p.saveName),
      ['after-restore.fm'],
    );

    (releaseWriteTx as () => void)();
    assert.equal(await replacePromise, true);
  } finally {
    invalidateSaveHistoryPointsCache();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R774: collectHistoricalClubPlayerUids filters by clubName, excludes trialists and invalid UIDs, deduplicates, and enforces limit', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const snapZelzate1 = createSaveHistoryPoint({
    saveName: 'zelzate-oct.fm',
    clubName: 'KVV Zelzate',
    inGameDate: '01/10/2027',
    capturedAt: '2027-10-01T10:00:00.000Z',
    players: [
      makePlayer({ id: 'p1', uid: 1001, name: 'Core Mid' }),
      makePlayer({ id: 'p2', uid: 1002, name: 'Trialist Wing', onTrial: true }),
      makePlayer({ id: 'p3', uid: 0, name: 'Zero UID' }),
      makePlayer({ id: 'p4', uid: -7, name: 'Negative UID' }),
      makePlayer({ id: 'p5', uid: Number.NaN, name: 'NaN UID' }),
      makePlayer({ id: 'p6', uid: 1003.4, name: 'Fractional UID' }),
    ],
    matches: [],
  });
  // Inject a non-number UID and explicit onTrial=true into compact snapshot
  snapZelzate1.players.push(
    {
      uid: 'not-a-num' as unknown as number,
      name: 'String UID',
      position: 'MC',
      age: 22,
      ability: 3,
      potential: 3,
      wagePw: 500,
      marketValue: 500_000,
    },
    {
      uid: 1004,
      name: 'Explicit Trialist',
      position: 'MC',
      age: 20,
      ability: 3,
      potential: 3,
      wagePw: 0,
      marketValue: 0,
      onTrial: true,
    },
  );

  const snapOtherClub = createSaveHistoryPoint({
    saveName: 'gent-oct.fm',
    clubName: 'KAA Gent',
    inGameDate: '02/10/2027',
    capturedAt: '2027-10-02T10:00:00.000Z',
    players: [makePlayer({ id: 'g1', uid: 9001, name: 'Rival Star' })],
    matches: [],
  });

  const snapZelzate2 = createSaveHistoryPoint({
    saveName: 'zelzate-nov.fm',
    clubName: 'KVV Zelzate',
    inGameDate: '01/11/2027',
    capturedAt: '2027-11-01T10:00:00.000Z',
    players: [
      makePlayer({ id: 'p1b', uid: 1001, name: 'Core Mid Duplicate' }),
      makePlayer({ id: 'p7', uid: 1005, name: 'New Signing' }),
      makePlayer({ id: 'p8', uid: 1006, name: 'Youth Grad' }),
    ],
    matches: [],
  });

  const storedSnapshots: SaveHistoryPoint[] = [snapZelzate1, snapOtherClub, snapZelzate2];

  (globalThis as { indexedDB?: unknown }).indexedDB = {
    open: () => {
      const dbObj = {
        objectStoreNames: { contains: () => true },
        close: () => {},
        transaction: () => ({
          objectStore: () => ({
            getAll: () => {
              const req: Record<string, unknown> = { result: [...storedSnapshots] };
              queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
              return req;
            },
          }),
          oncomplete: null,
          onerror: null,
          onabort: null,
        }),
      };
      const req: Record<string, unknown> = { result: dbObj };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  try {
    invalidateSaveHistoryPointsCache();

    // Limit 0 returns immediately without querying
    assert.deepEqual(await collectHistoricalClubPlayerUids('KVV Zelzate', 0), []);
    assert.deepEqual(await collectHistoricalClubPlayerUids('KVV Zelzate', -5), []);

    // Club-name filtered (case-insensitive, trimmed), trialists excluded, invalid UIDs skipped, deduplicated in newest-first order
    const zelzateUids = await collectHistoricalClubPlayerUids('  kvv zelzate  ');
    assert.deepEqual(zelzateUids, [1001, 1005, 1006, 1003]);

    // Unfiltered includes other clubs too (newest-first: snapZelzate2 -> snapOtherClub -> snapZelzate1)
    const allUids = await collectHistoricalClubPlayerUids();
    assert.ok(allUids.includes(9001));
    assert.deepEqual(allUids, [1001, 1005, 1006, 9001, 1003]);

    // Limit capping stops once limit is reached (newest-first)
    const capped = await collectHistoricalClubPlayerUids('KVV Zelzate', 2);
    assert.deepEqual(capped, [1001, 1005]);
  } finally {
    invalidateSaveHistoryPointsCache();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
  }
});

test('R792: saveChronicleChaptersOrder returns false without cross-tab broadcast when IndexedDB is unavailable or chronicle store is missing, and succeeds as a no-op when empty', async () => {
  const { resetCrossTabSyncForTests } = await import('./crossTabSync');
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const originalWindow = (globalThis as { window?: unknown }).window;
  const posted: Array<{ storeId: string }> = [];

  class MockBroadcastChannel {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor(_name: string) {}
    postMessage(data: { storeId: string }) {
      posted.push(data);
    }
    close() {}
  }

  (globalThis as { window?: unknown }).window = {
    BroadcastChannel: MockBroadcastChannel,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetCrossTabSyncForTests('tab-r792-chronicle-order');

  try {
    // 1. indexedDB is undefined -> returns false and emits no broadcast
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
    assert.equal(await saveChronicleChaptersOrder('KVV Zelzate', ['ch-2', 'ch-1']), false);
    assert.equal(posted.length, 0);

    // 2. DB exists but is missing the chronicle_chapters store -> returns false and emits no broadcast
    (globalThis as { indexedDB?: unknown }).indexedDB = {
      open: () => {
        const dbObj = {
          objectStoreNames: { contains: () => false },
          close: () => {},
        };
        const req: Record<string, unknown> = { result: dbObj };
        queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
        return req;
      },
    };
    assert.equal(await saveChronicleChaptersOrder('KVV Zelzate', ['ch-2', 'ch-1']), false);
    assert.equal(posted.length, 0);

    // 3. DB has chronicle_chapters store with zero chapters for the club scope -> succeeds as no-op
    (globalThis as { indexedDB?: unknown }).indexedDB = {
      open: () => {
        const dbObj = {
          objectStoreNames: { contains: (name: string) => name === CHRONICLE_CHAPTERS_STORE },
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
              objectStore: () => ({
                indexNames: { contains: () => false },
                getAll: () => {
                  const req: Record<string, unknown> = { result: [] };
                  queueMicrotask(() => {
                    (req.onsuccess as (() => void) | null)?.();
                    (tx.oncomplete as (() => void) | null)?.();
                  });
                  return req;
                },
              }),
            };
            return tx;
          },
        };
        const req: Record<string, unknown> = { result: dbObj };
        queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
        return req;
      },
    };
    assert.equal(await saveChronicleChaptersOrder('KVV Zelzate', ['ch-2', 'ch-1']), true);
  } finally {
    resetCrossTabSyncForTests();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('saveCache guards async onsuccess throws and settles with valid rows when snapshot_history or chronicle_chapters contain malformed entries', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const originalWindow = (globalThis as { window?: unknown }).window;

  const malformedHistoryRows = [
    { cacheKey: 'missing-captured-at', clubName: 'KVV Zelzate', players: [] },
    { cacheKey: 'non-string-captured-at', capturedAt: 42, clubName: 123, players: [] },
    {
      cacheKey: 'valid-snap',
      capturedAt: '2027-08-15T10:00:00.000Z',
      clubName: 'KVV Zelzate',
      players: [],
    },
  ];

  const malformedChronicleRows = [
    null,
    { id: 'bad-scope', clubScope: 123, sortOrder: 0, createdAt: '2027-08-01T00:00:00.000Z' },
    { id: 'ch-missing-created', clubScope: 'kvv_zelzate', sortOrder: 1, createdAt: null },
    {
      id: 'ch-valid',
      clubScope: 'kvv_zelzate',
      title: 'Opening Day',
      kicker: '',
      pullQuote: '',
      body: '',
      startDate: '',
      endDate: '',
      sortOrder: 0,
      createdAt: '2027-08-01T00:00:00.000Z',
      updatedAt: '2027-08-01T00:00:00.000Z',
    },
  ];

  let throwOnHistoryGetAll = false;
  let invalidStateOnce = false;
  let openCalls = 0;

  const mockIndexedDb = {
    open: () => {
      openCalls += 1;
      const dbObj = {
        objectStoreNames: {
          contains: (name: string) =>
            name === SNAPSHOT_HISTORY_STORE ||
            name === CHRONICLE_CHAPTERS_STORE ||
            name === SAVE_CACHE_STORE,
        },
        close: () => {},
        transaction: (storeNames: string | string[]) => {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          const tx: Record<string, unknown> = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            error: null,
            objectStore: (storeName: string) => ({
              indexNames: { contains: () => false },
              getAll: () => {
                const req: Record<string, unknown> = {};
                if (storeName === SNAPSHOT_HISTORY_STORE && throwOnHistoryGetAll) {
                  Object.defineProperty(req, 'result', {
                    get() {
                      if (invalidStateOnce) {
                        invalidStateOnce = false;
                        const err = new Error('The database connection is closing.');
                        err.name = 'InvalidStateError';
                        throw err;
                      }
                      throw new TypeError('Unexpected getter failure');
                    },
                  });
                } else {
                  req.result =
                    storeName === SNAPSHOT_HISTORY_STORE
                      ? malformedHistoryRows
                      : malformedChronicleRows;
                }
                queueMicrotask(() => {
                  (req.onsuccess as (() => void) | null)?.();
                  if (names.length === 1) {
                    (tx.oncomplete as (() => void) | null)?.();
                  }
                });
                return req;
              },
              put: () => {
                throw new Error('Unexpected put failure');
              },
            }),
          };
          return tx;
        },
      };
      const req: Record<string, unknown> = { result: dbObj };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  try {
    (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDb;
    (globalThis as { window?: unknown }).window = { indexedDB: mockIndexedDb };
    invalidateSaveHistoryPointsCache();

    // 1. Malformed snapshot_history rows are filtered without throwing or hanging
    const history = await listSaveHistoryPoints();
    assert.equal(history.length, 1);
    assert.equal(history[0].cacheKey, 'valid-snap');

    // 2. Malformed chronicle_chapters rows do not crash listChronicleChapters or listAllChronicleChapters
    const clubChapters = await listChronicleChapters('KVV Zelzate');
    assert.equal(clubChapters.length, 2);
    assert.equal(clubChapters[0].id, 'ch-valid');
    assert.equal(clubChapters[1].id, 'ch-missing-created');

    const allChapters = await listAllChronicleChapters();
    assert.equal(allChapters.length, 2);
    assert.equal(allChapters[0].id, 'ch-valid');

    // 3. saveChronicleChaptersOrder catches unexpected errors inside readReq.onsuccess cleanly
    const reordered = await saveChronicleChaptersOrder('KVV Zelzate', ['ch-valid']);
    assert.equal(reordered, false);

    // 4. Unexpected throw inside async req.onsuccess resolves to fallback instead of hanging
    invalidateSaveHistoryPointsCache();
    throwOnHistoryGetAll = true;
    invalidStateOnce = false;
    const fallbackHistory = await listSaveHistoryPoints();
    assert.deepEqual(fallbackHistory, []);

    // 5. InvalidStateError inside async req.onsuccess still rejects to trigger stale-handle retry
    invalidateSaveHistoryPointsCache();
    throwOnHistoryGetAll = true;
    invalidStateOnce = true;
    const opensBeforeRetry = openCalls;
    await listSaveHistoryPoints();
    assert.ok(
      openCalls > opensBeforeRetry,
      'InvalidStateError inside onsuccess must trigger a stale-handle reopen retry',
    );
  } finally {
    invalidateSaveHistoryPointsCache();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('saveLibrary mutations (put, touch hit/miss, delete, clear, prune, quota eviction) publish cross-tab updates', async () => {
  const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
  const originalWindow = (globalThis as { window?: unknown }).window;

  const posted: Array<{ storeId?: string; action?: string }> = [];
  class MockBroadcastChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor(public readonly name: string) {}
    postMessage(message: unknown) {
      posted.push(message as { storeId?: string; action?: string });
    }
    close() {}
  }

  const stores = new Map<string, Map<string, unknown>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
    [SAVE_LIBRARY_INDEX_STORE, new Map()],
  ]);

  const makeMockDb = () => ({
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    transaction: (storeNames: string | string[]) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      let pendingOps = 0;
      let completeScheduled = false;
      const tx: Record<string, unknown> = {
        error: null,
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        objectStore: (name: string) => {
          const map = stores.get(name)!;
          return {
            indexNames: { contains: () => false },
            get: (key: string) => {
              pendingOps += 1;
              const req: Record<string, unknown> = {
                result: map.get(key),
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              queueMicrotask(() => {
                (req.onsuccess as (() => void) | null)?.();
                pendingOps -= 1;
                scheduleComplete();
              });
              return req;
            },
            getAll: () => {
              pendingOps += 1;
              const req: Record<string, unknown> = {
                result: Array.from(map.values()),
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              queueMicrotask(() => {
                (req.onsuccess as (() => void) | null)?.();
                pendingOps -= 1;
                scheduleComplete();
              });
              return req;
            },
            put: (val: unknown, key: string) => {
              map.set(key, val);
              scheduleComplete();
            },
            delete: (key: string) => {
              map.delete(key);
              scheduleComplete();
            },
            clear: () => {
              map.clear();
              scheduleComplete();
            },
          };
        },
      };
      const scheduleComplete = () => {
        if (completeScheduled) return;
        completeScheduled = true;
        queueMicrotask(() => {
          const finish = () => {
            if (pendingOps > 0) {
              queueMicrotask(finish);
              return;
            }
            (tx.oncomplete as (() => void) | null)?.();
          };
          finish();
        });
      };
      if (names.length > 0) {
        queueMicrotask(() => {
          if (!completeScheduled && pendingOps === 0) {
            scheduleComplete();
          }
        });
      }
      return tx;
    },
    close: () => {},
  });

  const dbInstance = makeMockDb();
  const mockIndexedDb = {
    open: () => {
      const req: Record<string, unknown> = { result: dbInstance };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  const makeLibEntry = (key: string, idx: number): SaveLibraryEntry => ({
    id: key,
    cacheKey: key,
    clubName: `Club ${idx}`,
    divisionName: 'Premier League',
    inGameDate: '15/09/2026',
    saveFileName: `save_${idx}.fm`,
    fileSizeBytes: 50_000_000,
    syncMode: 'full',
    lastOpenedAt: `2027-01-0${idx}T12:00:00.000Z`,
    cachedAt: `2027-01-0${idx}T11:00:00.000Z`,
  });

  try {
    (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDb;
    (globalThis as { window?: unknown }).window = {
      indexedDB: mockIndexedDb,
      BroadcastChannel: MockBroadcastChannel,
    };
    resetCrossTabSyncForTests('tab-save-lib-pub');

    const saveLibMsgs = () => posted.filter((m) => m.storeId === 'saveLibrary');

    // 1. putSaveLibraryEntry publishes saveLibrary
    assert.equal(await putSaveLibraryEntry(makeLibEntry('save-1', 1)), true);
    assert.equal(saveLibMsgs().length, 1);

    // 2. touchSaveLibraryEntryOpened publishes on hit, stays silent on miss
    assert.equal(await touchSaveLibraryEntryOpened('save-1', '2027-02-01T00:00:00.000Z'), true);
    assert.equal(saveLibMsgs().length, 2);
    assert.equal(
      await touchSaveLibraryEntryOpened('missing-key', '2027-02-01T00:00:00.000Z'),
      true,
    );
    assert.equal(saveLibMsgs().length, 2, 'Missing key touch must not publish saveLibrary');

    // 3. deleteSaveLibraryEntry publishes saveLibrary
    assert.equal(await deleteSaveLibraryEntry('save-1'), true);
    assert.equal(saveLibMsgs().length, 3);

    // 4. putCachedSavePayloadByKey pruning past MAX_CACHED_SAVES publishes saveLibrary
    for (let i = 1; i <= MAX_CACHED_SAVES; i += 1) {
      const k = `prune-${i}`;
      stores.get(SAVE_CACHE_STORE)!.set(k, {
        key: k,
        cachedAt: `2027-01-0${i}T10:00:00.000Z`,
        payload: { id: k },
      });
      stores.get(SAVE_LIBRARY_INDEX_STORE)!.set(k, makeLibEntry(k, i));
    }
    const beforePrune = saveLibMsgs().length;
    assert.equal(await putCachedSavePayloadByKey('prune-new', { id: 'prune-new' }), true);
    assert.equal(
      saveLibMsgs().length,
      beforePrune + 1,
      'Pruning oldest save must notify saveLibrary subscribers',
    );

    // 5. evictOldestCachedSavesForQuota publishes saveLibrary
    const beforeEvict = saveLibMsgs().length;
    const evicted = await evictOldestCachedSavesForQuota(
      dbInstance as unknown as IDBDatabase,
      'prune-new',
      1,
    );
    assert.equal(evicted, 1);
    assert.equal(
      saveLibMsgs().length,
      beforeEvict + 1,
      'Quota eviction of a full save must notify saveLibrary subscribers',
    );

    // 6. clearAllSaveCache publishes saveLibrary with action: 'clear'
    assert.equal(await clearAllSaveCache(), true);
    const last = saveLibMsgs().at(-1);
    assert.equal(last?.storeId, 'saveLibrary');
    assert.equal(last?.action, 'clear');
  } finally {
    resetCrossTabSyncForTests();
    invalidateSaveHistoryPointsCache();
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = originalIndexedDb;
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});
