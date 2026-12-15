import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27.ts';
import {
  buildDeepJourneyReport,
  buildSaveCacheKey,
  clearSaveHistoryPoints,
  createSaveHistoryPoint,
  diffSaveHistoryPoints,
  getCachedJourneyBriefing,
  getSaveCacheStats,
  listSaveHistoryPoints,
  MAX_SNAPSHOT_POINTS,
  putCachedJourneyBriefing,
  putSaveHistoryPointsBatch,
  SAVE_CACHE_DB_NAME,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
} from './saveCache.ts';
import { importFmStateBackupJson } from './fmStorage.ts';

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
      makePlayer({ uid: 1001, name: 'Riser Kid', ability: 2.5, wagePw: 400, expires: '30/06/2028' }),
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
      makePlayer({ uid: 1001, name: 'Riser Kid', ability: 3.25, wagePw: 700, expires: '30/06/2030', goals: 11 }),
      makePlayer({ uid: 1002, name: 'Veteran', age: 31, ability: 3.0, wagePw: 1000 }),
      makePlayer({ uid: 1004, name: 'Youth Intake Star', age: 16, ability: 2.0, potential: 5.0, wagePw: 100 }),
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
      makeMatch({ id: 'f1', date: '15/07/2027', competition: 'Friendly', xGFor: 4.0, xGAgainst: 0.1 }),
      makeMatch({ id: 'l1', date: '20/08/2027', competition: 'Challenger Pro League', xGFor: 1.5, xGAgainst: 1.0 }),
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
      makeMatch({ id: 'f1', date: '15/07/2027', competition: 'Friendly', xGFor: 4.0, xGAgainst: 0.1 }),
      makeMatch({ id: 'l1', date: '20/08/2027', competition: 'Challenger Pro League', xGFor: 1.5, xGAgainst: 1.0 }),
      makeMatch({ id: 'l2', date: '12/10/2027', competition: 'Challenger Pro League', xGFor: 2.2, xGAgainst: 0.7 }),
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
              mode === 'readwrite' &&
              names.length === 1 &&
              names[0] === SNAPSHOT_HISTORY_STORE;
            if (isHistoryWriteTx) {
              historyWriteTxCount += 1;
            }
            const shouldFailWithQuota =
              Boolean(options?.failFirstHistoryTxWithQuota) &&
              isHistoryWriteTx &&
              !quotaFailedOnce;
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
    assert.equal(stats.historyWriteTxCount, 1, 'batch write must use a single readwrite transaction');
    assert.equal(stats.cursorOpenCount, 1, 'batch write must run a single cursor prune pass');
    assert.equal(stats.closeCount, 1, 'batch write must close the DB connection in finally');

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
    assert.equal(stats.historyWriteTxCount, 1, 'pruning batch must use a single readwrite transaction');
    assert.equal(stats.cursorOpenCount, 1, 'pruning batch must run a single cursor prune pass');
    assert.equal(stats.closeCount, 1, 'pruning batch must close the DB connection');

    const historyStore = mock.stores.get(SNAPSHOT_HISTORY_STORE)!;
    assert.equal(historyStore.size, MAX_SNAPSHOT_POINTS);

    // Oldest 15 entries must be pruned; newest MAX_SNAPSHOT_POINTS must remain.
    for (let i = 0; i < 15; i += 1) {
      assert.equal(
        historyStore.has(points[i].cacheKey),
        false,
        `expected oldest snapshot #${i + 1} to be pruned`
      );
    }
    for (let i = 15; i < totalCount; i += 1) {
      assert.equal(
        historyStore.has(points[i].cacheKey),
        true,
        `expected newest snapshot #${i + 1} to be retained`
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
    assert.equal(stats.openCount, 1, 'quota recovery retry must reuse the single open DB connection');
    assert.equal(stats.closeCount, 1, 'DB must still be closed once in finally');
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.has('old_save.fm::01_01_2027'), false);
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.size, 5);
  } finally {
    mock.restore();
  }
});

test('importFmStateBackupJson restores multi-snapshot saveHistory with a single save-cache DB open', async () => {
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

    const imported = await importFmStateBackupJson(backupJson);
    assert.ok(imported);

    const stats = mock.getStats();
    assert.equal(
      stats.saveCacheOpenCount,
      1,
      'restoreBackupExtras must open the save-cache DB once for the entire history batch'
    );
    assert.equal(stats.historyWriteTxCount, 1);
    assert.equal(stats.cursorOpenCount, 1);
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
