import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForCondition } from '../testUtils/asyncSync.ts';
import {
  clearPersistedFmState,
  clearPersistedFmStateFromIndexedDb,
  FM27_HYDRATED_SAVE_KEY,
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_TRACKED_TARGETS_KEY,
  loadPersistedFmState,
  loadPersistedFmStateFromIndexedDb,
  loadTrackedScoutTargets,
  savePersistedFmState,
  saveTrackedScoutTargets,
  setSaveCacheDbLoaderForTests,
  type FmHubPersistedState,
} from './fmStorage.ts';
import { createIndexedDbConnectionManager } from './indexedDbConnection.ts';
import { runIndexedDbWriteWithQuotaRetry } from './saveCacheDb.ts';
import { COMPANION_STORE_REGISTRY, replaceCompanionStores } from './companionStores.ts';
import {
  commitFmStateBackup,
  exportFmStateBackupJson,
  parseFmStateBackupJson,
} from './fmBackup.ts';
import {
  clearSaveHistoryPoints,
  createSaveHistoryPoint,
  listSaveHistoryPoints,
  MAX_CACHED_SAVES,
  putCachedSavePayload,
  putSaveHistoryPoint,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
} from './saveCache.ts';
import { decodeFmSaveViaServer, createUploadController } from './fmSaveReader.ts';
import { hydrateAppFromDecodedFmSave, type DecodedFmSavePayload } from '../utils/fmSaveHydrator.ts';
import { isIndexedDbSnapshotNewer } from '../utils/persistedStateRecency.ts';
import type { RecruitmentTarget } from '../types/fmSave.ts';

function toMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function buildLargeSyntheticDecodedSave(): DecodedFmSavePayload {
  const players = Array.from({ length: 120 }, (_, i) => ({
    uid: 10_000 + i,
    name: `Squad Player ${i + 1}`,
    age: 18 + (i % 15),
    nation: 'Belgium',
    position: i % 11 === 0 ? 'GK' : i % 3 === 0 ? 'DC' : i % 3 === 1 ? 'MC' : 'ST (C)',
    wagePw: 350 + i * 25,
    expires: '30/06/2029',
    personality: 'Balanced',
    status: i < 11 ? 'Starter' : i < 23 ? 'Squad' : 'Youth',
    teamSlot: i < 28 ? 0 : i < 65 ? 1 : 2,
    apps: String(5 + (i % 25)),
    minutes: 450 + (i % 25) * 80,
    goals: i % 10,
    assists: i % 7,
    xG: Number(((i % 10) * 0.85).toFixed(2)),
    xA: Number(((i % 7) * 0.72).toFixed(2)),
    rating: Number((6.6 + (i % 12) * 0.08).toFixed(2)),
    abilityStars: 2.5 + (i % 5) * 0.5,
    potentialStars: 3.0 + (i % 5) * 0.5,
    // Intentionally include forbidden raw fields in input to confirm scrubbing
    ca: 112,
    pa: 138,
    attributes: {
      pace: 12 + (i % 6),
      acceleration: 12 + (i % 6),
      stamina: 13 + (i % 5),
      jumpingReach: 11 + (i % 7),
      determination: 13 + (i % 6),
      passing: 11 + (i % 6),
      finishing: 10 + (i % 7),
      tackling: 10 + (i % 7),
      firstTouch: 12 + (i % 5),
      decisions: 12 + (i % 5),
      workRate: 13 + (i % 5),
      offTheBall: 11 + (i % 6),
    },
  }));

  const playedMatches = Array.from({ length: 60 }, (_, i) => ({
    dateIso: `2027-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
    dateDmy: `${String((i % 27) + 1).padStart(2, '0')}/${String((i % 12) + 1).padStart(2, '0')}/2027`,
    competition: i % 5 === 0 ? 'Belgian Cup' : 'Challenger Pro League',
    opponent: `Opponent Club ${(i % 16) + 1}`,
    venue: i % 2 === 0 ? 'H' : 'A',
    result: i % 3 === 0 ? 'W' : i % 3 === 1 ? 'D' : 'L',
    score: i % 3 === 0 ? '2 - 0' : i % 3 === 1 ? '1 - 1' : '0 - 1',
    xGFor: 1.65,
    xGAgainst: 0.85,
    possession: 54,
    shotsFor: '13 (5)',
    shotsAgainst: '7 (2)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 84,
  }));

  const recruitmentTargets = Array.from({ length: 500 }, (_, i) => ({
    uid: 90_000 + i,
    name: `Scout Target ${i + 1}`,
    age: 19 + (i % 12),
    nationality: 'Belgium',
    primaryPosition: i % 4 === 0 ? 'DC' : i % 4 === 1 ? 'MC' : i % 4 === 2 ? 'AMR' : 'ST (C)',
    isFreeAgent: i % 2 === 0,
    contractExpiryMonths: i % 2 === 0 ? 0 : 4,
    demandedWageEur: 400 + (i % 15) * 50,
    attributes: { pace: 13, acceleration: 13, passing: 12, finishing: 12 },
  }));

  return {
    meta: {
      game: 'Football Manager 27',
      build: '27.4.0',
      fmsaveVersion: '0.14.4',
      saveName: 'stress-multi-season.fm',
      clubName: 'KVV Zelzate',
      managerName: 'Bobby',
      gameDateIso: '2028-04-12',
      gameDateDmy: '12/04/2028',
      decodedAtIso: '2028-04-12T10:00:00.000Z',
    },
    finances: {
      balance: 480_000,
      wageBudgetPw: 18_500,
      wageSpendPw: 14_200,
      transferBudget: 125_000,
    },
    leagueStanding: {
      competitionName: 'Challenger Pro League',
      position: 2,
      totalTeams: 16,
      played: 28,
      won: 18,
      drawn: 6,
      lost: 4,
      goalDiff: 26,
      points: 60,
      rows: [],
    },
    players,
    staff: [],
    playedMatches,
    upcomingFixtures: [
      {
        dateIso: '2028-04-19',
        dateDmy: '19/04/2028',
        competition: 'Challenger Pro League',
        opponent: 'KMSK Deinze',
        venue: 'H',
      },
    ],
    activeInjuries: [],
    activeSuspensions: [],
    mentoring: [],
    tactics: [],
    recruitmentTargets,
    warnings: [],
  } as unknown as DecodedFmSavePayload;
}

function createMockIndexedDb(options?: {
  writeDelayMs?: number;
  failFirstWriteWithQuota?: boolean;
}) {
  const stores = new Map<string, Map<string, unknown>>([
    ['hub_state', new Map()],
    [SAVE_CACHE_STORE, new Map()],
    ['snapshot_history', new Map()],
  ]);
  let putCount = 0;
  let quotaFailedOnce = false;

  const indexedDB = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: {
            contains: (name: string) => stores.has(name),
          },
          createObjectStore: (name: string) => {
            if (!stores.has(name)) stores.set(name, new Map());
          },
          transaction: (storeNames: string | string[]) => {
            const firstStoreName = Array.isArray(storeNames) ? storeNames[0] : storeNames;
            let pendingOps = 0;
            let txFailed = false;
            const completeOp = () => {
              pendingOps -= 1;
              if (pendingOps === 0 && !txFailed && typeof tx.oncomplete === 'function') {
                (tx.oncomplete as () => void)();
              }
            };
            const tx: Record<string, unknown> = {
              error: null,
              objectStore: (name: string) => {
                const map = stores.get(name) ?? new Map<string, unknown>();
                stores.set(name, map);
                return {
                  put: (value: unknown, key: string) => {
                    putCount += 1;
                    pendingOps += 1;
                    const delay = options?.writeDelayMs ?? 2;
                    setTimeout(() => {
                      if (
                        options?.failFirstWriteWithQuota &&
                        !quotaFailedOnce &&
                        (name === SAVE_CACHE_STORE || name === 'snapshot_history')
                      ) {
                        quotaFailedOnce = true;
                        txFailed = true;
                        const err = new Error('QuotaExceededError');
                        err.name = 'QuotaExceededError';
                        tx.error = null;
                        if (typeof tx.onerror === 'function') {
                          (tx.onerror as (ev: { target: { error: Error } }) => void)({
                            target: { error: err },
                          });
                        }
                        tx.error = err;
                        if (typeof tx.onabort === 'function') {
                          (tx.onabort as (ev: { target: unknown }) => void)({ target: tx });
                        }
                        return;
                      }
                      map.set(key, value);
                      completeOp();
                    }, delay);
                  },
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    setTimeout(() => {
                      getReq.result = map.get(key);
                      if (typeof getReq.onsuccess === 'function') {
                        (getReq.onsuccess as () => void)();
                      }
                    }, 0);
                    return getReq;
                  },
                  getAll: () => {
                    const allReq: Record<string, unknown> = {};
                    setTimeout(() => {
                      allReq.result = Array.from(map.values());
                      if (typeof allReq.onsuccess === 'function') {
                        (allReq.onsuccess as () => void)();
                      }
                    }, 0);
                    return allReq;
                  },
                  delete: (key: string) => {
                    pendingOps += 1;
                    map.delete(key);
                    setTimeout(completeOp, 0);
                  },
                  clear: () => {
                    pendingOps += 1;
                    map.clear();
                    setTimeout(completeOp, 0);
                  },
                  openCursor: () => {
                    const cursorReq: Record<string, unknown> = {};
                    const entries = Array.from(map.entries());
                    let idx = 0;
                    const emit = () => {
                      if (idx < entries.length) {
                        const [k, v] = entries[idx++];
                        cursorReq.result = {
                          key: k,
                          value: v,
                          continue: () => setTimeout(emit, 0),
                        };
                      } else {
                        cursorReq.result = null;
                      }
                      if (typeof cursorReq.onsuccess === 'function') {
                        (cursorReq.onsuccess as () => void)();
                      }
                    };
                    setTimeout(emit, 0);
                    return cursorReq;
                  },
                };
              },
            };
            // Avoid unused variable warning
            void firstStoreName;
            return tx;
          },
          close: () => {},
        },
      };
      setTimeout(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      }, 0);
      return req;
    },
  };

  return {
    indexedDB,
    stores,
    getPutCount: () => putCount,
  };
}

test('Synthetic large hydration (120 players, 60 matches, 500 targets) scrubs CA/PA and writes a single compact localStorage shell when IndexedDB is available while IndexedDB retains full fidelity', async () => {
  const t0 = performance.now();
  const decoded = buildLargeSyntheticDecodedSave();
  const hydrated = hydrateAppFromDecodedFmSave(decoded, [], []);

  assert.equal(hydrated.updatedSquad.length, 120);
  assert.equal(hydrated.updatedMatches.length, 60);
  assert.equal(hydrated.recruitmentTargets.length, 500);

  // Zero raw numeric CA/PA invariant in hydrated squad or analyst prompt context
  const hydratedSquadJson = JSON.stringify(hydrated.updatedSquad);
  assert.equal(
    /"(?:currentAbility|potentialAbility|rawCa|rawPa|ca|pa)"\s*:/i.test(hydratedSquadJson),
    false,
  );
  assert.equal(
    /\bCA\s*[:=]?\s*112\b|\bPA\s*[:=]?\s*138\b/i.test(hydrated.analystPromptContext),
    false,
  );

  const storageMap = new Map<string, string>();
  const mockIdb = createMockIndexedDb();
  let setCalls = 0;

  // Enforce a tight 220 KB synthetic Android localStorage ceiling
  const MAX_LOCAL_CHARS = 220_000;
  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      if (key === FM27_STORAGE_KEY) {
        setCalls += 1;
      }
      if (val.length > MAX_LOCAL_CHARS) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(key, val);
    },
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: mockIdb.indexedDB,
  };

  try {
    const ok = await savePersistedFmState({
      saveDate: hydrated.saveDateLabel || '--',
      nextFixture: hydrated.nextFixtureLabel || '--',
      leagueStandingSub: hydrated.leagueStandingLabel || '--',
      wageSpend: hydrated.wageComplianceLabel || '--',
      balance: hydrated.balanceLabel || '--',
      clubName: decoded.meta.clubName,
      players: hydrated.updatedSquad,
      matches: hydrated.updatedMatches,
      staff: hydrated.updatedStaff,
      hydratedFmSave: hydrated,
    });
    assert.equal(ok, true);
    assert.equal(
      setCalls,
      1,
      'with IndexedDB available, savePersistedFmState must write only one compact localStorage shell',
    );

    const localLoaded = loadPersistedFmState();
    const idbLoaded = await loadPersistedFmStateFromIndexedDb();
    assert.ok(localLoaded, 'compacted localStorage shell should still persist cleanly');
    assert.ok(idbLoaded, 'IndexedDB should persist full payload');
    assert.equal(localLoaded.localStorageCompacted, true);
    assert.equal(localLoaded.hydratedFmSave, null);
    assert.equal(idbLoaded.localStorageCompacted, undefined);
    assert.equal(
      localLoaded.lastSyncedAt,
      idbLoaded.lastSyncedAt,
      'localStorage and IndexedDB must share the exact same syncedAt timestamp',
    );
    assert.equal(
      isIndexedDbSnapshotNewer(idbLoaded, localLoaded),
      true,
      'full IndexedDB snapshot must upgrade compacted localStorage shell on reload',
    );
    assert.equal(idbLoaded.hydratedFmSave?.recruitmentTargets?.length, 500);

    const elapsedMs = Math.round(performance.now() - t0);
    const mem = process.memoryUsage();
    console.log(
      `[Phase 4 Stress] Large Hydration + Compact Shell Persistence (120p/60m/500t): ${elapsedMs}ms | RSS=${toMb(mem.rss)} MB | heapUsed=${toMb(mem.heapUsed)} MB | localStorageChars=${storageMap.get('fm27_command_hub_state_v1')?.length ?? 0}`,
    );
  } finally {
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('Fallback without IndexedDB: savePersistedFmState writes full state to localStorage and compacts progressively under quota pressure', async () => {
  const decoded = buildLargeSyntheticDecodedSave();
  const hydrated = hydrateAppFromDecodedFmSave(decoded, [], []);
  const storageMap = new Map<string, string>();
  let setCalls = 0;
  let maxLocalChars = Number.POSITIVE_INFINITY;

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      if (key === FM27_STORAGE_KEY) {
        setCalls += 1;
      }
      if (val.length > maxLocalChars) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(key, val);
    },
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
  };

  const payload = {
    saveDate: hydrated.saveDateLabel || '--',
    nextFixture: hydrated.nextFixtureLabel || '--',
    leagueStandingSub: hydrated.leagueStandingLabel || '--',
    wageSpend: hydrated.wageComplianceLabel || '--',
    balance: hydrated.balanceLabel || '--',
    clubName: decoded.meta.clubName,
    players: hydrated.updatedSquad,
    matches: hydrated.updatedMatches,
    staff: hydrated.updatedStaff,
    hydratedFmSave: hydrated,
  };

  try {
    // 1. Without IndexedDB and with sufficient quota, full state is stored uncompacted in localStorage.
    const fullOk = await savePersistedFmState(payload);
    assert.equal(fullOk, true);
    assert.equal(setCalls, 1);
    const fullLoaded = loadPersistedFmState();
    assert.ok(fullLoaded);
    assert.equal(fullLoaded.localStorageCompacted, undefined);
    assert.equal(fullLoaded.hydratedFmSave?.recruitmentTargets?.length, 500);

    // 2. Without IndexedDB under tight quota pressure, savePersistedFmState compacts progressively across tiers.
    setCalls = 0;
    storageMap.clear();
    maxLocalChars = 220_000;
    const compactedOk = await savePersistedFmState(payload);
    assert.equal(compactedOk, true);
    assert.ok(
      setCalls >= 2,
      'tight quota without IndexedDB should trigger progressive compaction tiers',
    );
    const compactedLoaded = loadPersistedFmState();
    assert.ok(compactedLoaded);
    assert.equal(compactedLoaded.localStorageCompacted, true);
  } finally {
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('fmStorage coalesces rapid concurrent IndexedDB writes (latest-wins) and cancels queued writes on reset', async () => {
  const storageMap = new Map<string, string>();
  const mockIdb = createMockIndexedDb({ writeDelayMs: 15 });
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => storageMap.set(k, v),
      removeItem: (k: string) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    },
    indexedDB: mockIdb.indexedDB,
  };

  try {
    const writes = [1, 2, 3, 4, 5].map((n) =>
      savePersistedFmState({
        saveDate: `0${n}/04/2028`,
        nextFixture: `Match ${n}`,
        leagueStandingSub: `#${n}`,
        wageSpend: '£10K',
        balance: '£500K',
        players: [],
        matches: [],
        hydratedFmSave: null,
      }),
    );
    const results = await Promise.all(writes);
    assert.ok(results.every(Boolean));
    assert.ok(
      mockIdb.getPutCount() < 5,
      `expected rapid concurrent IDB writes to coalesce (puts=${mockIdb.getPutCount()})`,
    );

    const idbFinal = await loadPersistedFmStateFromIndexedDb();
    assert.equal(idbFinal?.saveDate, '05/04/2028', 'latest write must win in IndexedDB');

    // Trigger a write and immediately clear -> cleared state must not be resurrected
    const pendingSave = savePersistedFmState({
      saveDate: '09/04/2028',
      nextFixture: 'Stale',
      leagueStandingSub: '#1',
      wageSpend: '£10K',
      balance: '£500K',
      players: [],
      matches: [],
      hydratedFmSave: null,
    });
    await clearPersistedFmState();
    await pendingSave;
    const afterClear = (await loadPersistedFmStateFromIndexedDb()) as FmHubPersistedState | null;
    assert.equal(afterClear, null, 'queued write must never resurrect state after clear');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('saveCache recovers automatically from IndexedDB QuotaExceededError by evicting old cached saves and retrying once', async () => {
  const mockIdb = createMockIndexedDb({ failFirstWriteWithQuota: true });
  // Seed an older cached save so eviction has something to free
  mockIdb.stores.get(SAVE_CACHE_STORE)?.set('old_save.fm::01_01_2027', {
    key: 'old_save.fm::01_01_2027',
    cachedAt: '2027-01-01T00:00:00.000Z',
    payload: { stale: true },
  });

  const prevIndexedDb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = mockIdb.indexedDB;

  try {
    const cachedOk = await putCachedSavePayload('fresh.fm', '12/04/2028', {
      clubName: 'KVV Zelzate',
    });
    assert.equal(cachedOk, true, 'putCachedSavePayload should succeed after quota eviction retry');
    assert.equal(
      mockIdb.stores.get(SAVE_CACHE_STORE)?.has('old_save.fm::01_01_2027'),
      false,
      'oldest cached save should have been evicted',
    );

    const point = createSaveHistoryPoint({
      saveName: 'fresh.fm',
      inGameDate: '12/04/2028',
      clubName: 'KVV Zelzate',
      balanceNum: 480_000,
      leaguePosition: 2,
      played: 28,
      points: 60,
      players: [],
    });
    const histOk = await putSaveHistoryPoint(point);
    assert.equal(histOk, true);
  } finally {
    if (prevIndexedDb === undefined) {
      delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('fmSaveReader reconciles server receivedRanges strictly and retries partially covered chunks with x-fm-chunk-length header', async () => {
  const ctrl = createUploadController();
  const blob = new Blob([new Uint8Array(20)]); // 2 chunks: [0,10) and [10,20)
  const sentHeaders: Array<{ offset: string | null; length: string | null }> = [];
  let firstChunkAttempt = 0;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/fm27/decode-save/init')) {
      return new Response(
        JSON.stringify({
          uploadId: '66666666-2222-4333-8444-555555555555',
          supportsParallelChunks: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/api/fm27/decode-save/chunk')) {
      const headers = new Headers(init?.headers);
      sentHeaders.push({
        offset: headers.get('x-fm-chunk-offset'),
        length: headers.get('x-fm-chunk-length'),
      });
      if (headers.get('x-fm-chunk-offset') === '0' && firstChunkAttempt === 0) {
        firstChunkAttempt += 1;
        // Pause right before completing chunk 0
        ctrl.pause('manual');
        setImmediate(() => ctrl.resume());
        throw new TypeError('Simulated pause interruption');
      }
      return new Response(JSON.stringify({ ok: true, bytesReceived: 20 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/api/fm27/decode-save/upload/') && url.endsWith('/status')) {
      // Server reports ONLY partial bytes [0, 5) for chunk [0, 10) -> must NOT be skipped!
      return new Response(
        JSON.stringify({
          uploadId: '66666666-2222-4333-8444-555555555555',
          bytesReceived: 5,
          expectedTotalBytes: 20,
          receivedOffsets: [0],
          receivedRanges: [{ offset: 0, length: 5 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/api/fm27/decode-save/finish')) {
      return new Response(JSON.stringify({ jobId: 'eeeeeeee-bbbb-4ccc-8ddd-eeeeeeeeeeee' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/api/fm27/decode-save/job/')) {
      return new Response(
        JSON.stringify({
          status: 'done',
          payload: {
            meta: { clubName: 'Range Verified FC', gameDateDmy: '12/04/2028', filename: 'r.fm' },
            players: [],
            staff: [],
            playedMatches: [],
            upcomingFixtures: [],
            warnings: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const result = await decodeFmSaveViaServer(
    blob,
    {
      chunkSizeBytes: 10,
      uploadConcurrency: 1,
      pollIntervalMs: 10,
      retryBaseDelayMs: 5,
      uploadControl: ctrl,
      enableOfflineAutoPause: false,
    },
    undefined,
    mockFetch,
  );

  assert.equal(result.meta.clubName, 'Range Verified FC');
  const offset0Calls = sentHeaders.filter((h) => h.offset === '0');
  assert.equal(
    offset0Calls.length,
    2,
    'partially covered [0,5) range must cause chunk [0,10) to be re-uploaded',
  );
  assert.ok(
    sentHeaders.every((h) => h.length === '10'),
    'every chunk request must send exact x-fm-chunk-length header',
  );
});

test('pruning cached saves also deletes their snapshot_history entries', async () => {
  const stores = new Map<string, Map<string, unknown>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
  ]);
  const prevIndexedDb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;

  const indexedDB = {
    open: () => {
      const openReq: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: (name: string) => stores.has(name) },
          createObjectStore: (name: string) => {
            if (!stores.has(name)) stores.set(name, new Map());
          },
          close: () => {},
          transaction: (storeNames: string | string[]) => {
            const first = Array.isArray(storeNames) ? storeNames[0] : storeNames;
            const firstMap = stores.get(first) ?? new Map<string, unknown>();
            const tx: Record<string, unknown> = {
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore: (name?: string) => {
                const storeMap = stores.get(name ?? first) ?? firstMap;
                return {
                  put: (val: unknown, key: string) => {
                    storeMap.set(key, val);
                  },
                  get: (key: string) => {
                    const req: Record<string, unknown> = {
                      result: storeMap.get(key),
                      onsuccess: null as (() => void) | null,
                      onerror: null as (() => void) | null,
                    };
                    queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
                    return req;
                  },
                  getAll: () => {
                    const req: Record<string, unknown> = {
                      result: Array.from(storeMap.values()),
                      onsuccess: null as (() => void) | null,
                      onerror: null as (() => void) | null,
                    };
                    queueMicrotask(() => {
                      (req.onsuccess as (() => void) | null)?.();
                      queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
                    });
                    return req;
                  },
                  delete: (key: string) => {
                    storeMap.delete(key);
                  },
                };
              },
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

  (globalThis as unknown as { indexedDB: unknown }).indexedDB = indexedDB;

  try {
    for (let i = 1; i <= MAX_CACHED_SAVES; i++) {
      assert.equal(await putCachedSavePayload('auto_save.fm', `0${i}/08/2027`, { idx: i }), true);
    }

    const parsedStore = stores.get(SAVE_CACHE_STORE)!;
    const historyStore = stores.get(SNAPSHOT_HISTORY_STORE)!;
    assert.equal(parsedStore.size, MAX_CACHED_SAVES);

    const keysBefore = Array.from(parsedStore.keys());
    for (const cacheKey of keysBefore) {
      historyStore.set(cacheKey, { cacheKey, capturedAt: new Date().toISOString() });
    }

    assert.equal(await putCachedSavePayload('auto_save.fm', '06/08/2027', { idx: 6 }), true);

    const evictedKey = keysBefore.find((cacheKey) => !parsedStore.has(cacheKey));
    assert.ok(evictedKey, 'one cached save should have been pruned');
    assert.equal(
      historyStore.has(evictedKey),
      false,
      'a pruned save must not keep its Journey history entry',
    );
    assert.equal(historyStore.size, keysBefore.length - 1);
    assert.ok(
      Array.from(historyStore.keys()).every((cacheKey) => parsedStore.has(cacheKey)),
      'every remaining history entry must belong to a still-cached save',
    );
  } finally {
    if (prevIndexedDb === undefined) {
      delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('a state save enqueued while a clear is draining still reaches IndexedDB', async () => {
  const storageMap = new Map<string, string>();
  const committedDates: string[] = [];
  const hubStore = new Map<string, unknown>();
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  // The first put stays open until the test releases it, so the "write in
  // flight, clear already issued" window is explicit rather than timer-based.
  let releaseFirstWrite: (() => void) | null = null;

  const indexedDB = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: (name: string) => name === 'hub_state' },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: unknown, _key: string) => {
                  const record = val as { saveDate?: string };
                  const commit = () => {
                    hubStore.set('fm27_command_hub_state_v1', val);
                    if (record.saveDate) committedDates.push(record.saveDate);
                    (tx.oncomplete as (() => void) | null)?.();
                  };
                  if (releaseFirstWrite === null) {
                    releaseFirstWrite = commit;
                  } else {
                    setTimeout(commit, 0);
                  }
                },
                delete: () => {
                  setTimeout(() => {
                    hubStore.clear();
                    (tx.oncomplete as (() => void) | null)?.();
                  }, 0);
                },
                get: () => {
                  const getReq: Record<string, unknown> = {};
                  setTimeout(() => {
                    getReq.result = hubStore.get('fm27_command_hub_state_v1');
                    (getReq.onsuccess as (() => void) | null)?.();
                  }, 0);
                  return getReq;
                },
              }),
            };
            return tx;
          },
        },
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      setTimeout(() => (req.onsuccess as (() => void) | null)?.(), 0);
      return req;
    },
  };

  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => storageMap.set(k, v),
      removeItem: (k: string) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    },
    indexedDB,
  };

  const buildState = (saveDate: string) => ({
    saveDate,
    nextFixture: 'Fixture',
    leagueStandingSub: '#1',
    wageSpend: '£10K',
    balance: '£500K',
    players: [],
    matches: [],
    hydratedFmSave: null,
  });

  try {
    const inFlight = savePersistedFmState(buildState('01/05/2028'));
    await waitForCondition(() => releaseFirstWrite !== null, {
      message: 'Expected first write to pause for commit',
    });

    const clearing = clearPersistedFmState();
    const freshSave = savePersistedFmState(buildState('02/05/2028'));
    const release = releaseFirstWrite as (() => void) | null;
    assert.ok(release, 'first write should be waiting to commit');
    release();

    await Promise.all([inFlight, freshSave]);
    await clearing;

    assert.ok(
      committedDates.includes('01/05/2028'),
      'the save already in flight must still be written',
    );
    assert.ok(
      committedDates.includes('02/05/2028'),
      'a save enqueued after the clear began must still reach IndexedDB',
    );
    assert.ok(
      committedDates.indexOf('01/05/2028') < committedDates.indexOf('02/05/2028'),
      'queued writes must stay serialised in arrival order',
    );
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('backup and restore drill restores full hub state, tracked targets, and save history after localStorage failure', async () => {
  const storageMap = new Map<string, string>();
  const mockIdb = createMockIndexedDb();
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;

  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => storageMap.set(key, value),
      removeItem: (key: string) => storageMap.delete(key),
      clear: () => storageMap.clear(),
    },
    indexedDB: mockIdb.indexedDB,
  };
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = mockIdb.indexedDB;

  try {
    const fullState = {
      saveDate: '18/09/2027',
      nextFixture: '02/10/2027 vs KFC Dessel Sport',
      leagueStandingSub: '#3 of 16 | 9 Pts',
      wageSpend: '£9,707 / £10,203 p/w',
      balance: '£-710K',
      clubName: 'KVV Zelzate',
      players: [
        {
          id: 'p1',
          uid: 101,
          name: 'Mbey Epolo',
          position: 'ST (C)',
          age: 26,
          ability: 3.5,
          potential: 4,
          wagePw: 650,
          attributes: {},
        },
      ],
      matches: [
        {
          id: 'm1',
          date: '18/09/2027',
          opponent: 'Jong Cercle',
          result: 'W',
          score: '2 - 0',
        },
      ],
      staff: [
        {
          id: 's1',
          name: 'Karel Fraeye',
          role: 'Assistant Manager',
          department: 'Coaching',
        },
      ],
      recruitmentCases: [{ id: 'r1', playerName: 'Scout Target' }],
      shortlists: [{ id: 'l1', name: 'Shortlist' }],
      hydratedFmSave: {
        saveDateLabel: '18/09/2027',
        updatedSquad: [],
        updatedMatches: [],
        updatedStaff: [],
        recruitmentTargets: [],
        decodedPayload: { finances: { balance: 123 } },
      },
      archivedSaveSnapshots: [
        {
          id: 'snap-1',
          saveDate: '18/09/2027',
          clubName: 'KVV Zelzate',
          savedAt: '2027-09-18T12:00:00.000Z',
          playersCount: 1,
          matchesCount: 1,
        },
      ],
    } as unknown as Omit<FmHubPersistedState, 'version' | 'lastSyncedAt'>;

    assert.equal(await savePersistedFmState(fullState), true);

    // Simulate a quota-compacted localStorage while IndexedDB keeps full fidelity.
    const compactedLocal = JSON.parse(storageMap.get(FM27_STORAGE_KEY) || '{}');
    storageMap.set(
      FM27_STORAGE_KEY,
      JSON.stringify({
        ...compactedLocal,
        players: [],
        staff: [],
        localStorageCompacted: true,
      }),
    );

    const target: RecruitmentTarget = {
      uid: 9001,
      name: 'Lucas Janssens',
      age: 21,
      nationality: 'Belgium',
      primaryPosition: 'AMR',
      isFreeAgent: true,
      contractExpiryMonths: 0,
      demandedWageEur: 350,
      attributes: { pace: 15, acceleration: 15 },
    };
    assert.equal(saveTrackedScoutTargets([target]), true);

    const historyPoint = createSaveHistoryPoint({
      saveName: 'auto_save.fm',
      inGameDate: '18/09/2027',
      clubName: 'KVV Zelzate',
      players: [],
      balanceNum: -710_000,
      leaguePosition: 3,
      played: 5,
      points: 9,
    });
    assert.equal(await putSaveHistoryPoint(historyPoint), true);

    const backup = await exportFmStateBackupJson();
    assert.ok(backup);
    const parsed = JSON.parse(backup);
    assert.equal(parsed.backupFormatVersion, 3);
    assert.equal(
      parsed.players.length,
      1,
      'export must use full IndexedDB state, not compacted localStorage',
    );
    assert.equal(parsed.staff.length, 1);
    assert.equal(parsed.trackedScoutTargets.length, 1);
    assert.equal(parsed.saveHistory.length, 1);
    assert.equal(parsed.archivedSaveSnapshots.length, 1);

    // Simulate a clean profile: wipe the hub state and save history stores.
    storageMap.clear();
    await clearPersistedFmState();
    await clearSaveHistoryPoints();

    const parsedBackup = parseFmStateBackupJson(backup);
    assert.equal(parsedBackup.ok, true);
    if (!parsedBackup.ok) throw new Error('Expected backup parse to succeed');
    const committed = await commitFmStateBackup(parsedBackup.backup);
    assert.equal(committed.ok, true);
    const imported = committed.state;
    assert.equal(imported.players.length, 1);
    assert.equal(imported.staff?.length, 1);
    assert.equal(imported.archivedSaveSnapshots?.length, 1);
    assert.equal(loadTrackedScoutTargets().length, 1);

    const restoredHistory = await listSaveHistoryPoints();
    assert.equal(restoredHistory.length, 1);
    assert.equal(restoredHistory[0].cacheKey, historyPoint.cacheKey);
    assert.equal(restoredHistory[0].balanceNum, -710_000);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R228: split IndexedDB key skips rewriting unchanged hydratedFmSave, reads legacy and split records identically, and reuses one handle', async () => {
  const decoded = buildLargeSyntheticDecodedSave();
  const hydratedV1 = hydrateAppFromDecodedFmSave(decoded, [], []);
  const hydratedV2 = { ...hydratedV1, balanceLabel: '€1.25M' };

  const hubStore = new Map<string, unknown>();
  const putKeys: string[] = [];
  const deleteKeys: string[] = [];
  let openCount = 0;
  let closeCount = 0;
  let lastDbHandle: Record<string, unknown> | null = null;

  const instrumentedIdb = {
    open: () => {
      openCount += 1;
      const db: Record<string, unknown> = {
        objectStoreNames: { contains: () => true },
        createObjectStore: () => {},
        onversionchange: null as (() => void) | null,
        onclose: null as (() => void) | null,
        close: () => {
          closeCount += 1;
          if (typeof db.onclose === 'function') (db.onclose as () => void)();
        },
        transaction: () => {
          const tx: Record<string, unknown> = {
            objectStore: () => ({
              put: (val: unknown, key: string) => {
                putKeys.push(key);
                hubStore.set(key, val);
                queueMicrotask(() => {
                  if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                });
              },
              get: (key: string) => {
                const getReq: Record<string, unknown> = {};
                queueMicrotask(() => {
                  getReq.result = hubStore.get(key);
                  if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                });
                return getReq;
              },
              delete: (key: string) => {
                deleteKeys.push(key);
                hubStore.delete(key);
                queueMicrotask(() => {
                  if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                });
              },
            }),
          };
          return tx;
        },
      };
      lastDbHandle = db;
      const req: Record<string, unknown> = { result: db };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const localMap = new Map<string, string>();
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => localMap.set(k, v),
      removeItem: (k: string) => localMap.delete(k),
      clear: () => localMap.clear(),
    },
    indexedDB: instrumentedIdb,
  };

  try {
    const baseState = {
      saveDate: hydratedV1.saveDateLabel || '--',
      nextFixture: 'vs Lommel',
      leagueStandingSub: '#2',
      wageSpend: hydratedV1.wageComplianceLabel || '--',
      balance: hydratedV1.balanceLabel || '--',
      clubName: decoded.meta.clubName,
      players: hydratedV1.updatedSquad,
      matches: hydratedV1.updatedMatches,
      staff: hydratedV1.updatedStaff,
      hydratedFmSave: hydratedV1,
    };

    // 1. Initial save writes both FM27_STORAGE_KEY and FM27_HYDRATED_SAVE_KEY.
    assert.equal(await savePersistedFmState(baseState), true);
    assert.deepEqual(putKeys, [FM27_STORAGE_KEY, FM27_HYDRATED_SAVE_KEY]);
    assert.equal(
      (hubStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).hydratedFmSave,
      null,
      'campaign record in IndexedDB must not duplicate hydratedFmSave inline',
    );
    assert.ok(hubStore.get(FM27_HYDRATED_SAVE_KEY));

    // 2. Minor UI edit with unchanged hydratedFmSave reference writes ONLY FM27_STORAGE_KEY.
    putKeys.length = 0;
    assert.equal(await savePersistedFmState({ ...baseState, nextFixture: 'vs Patro' }), true);
    assert.deepEqual(putKeys, [FM27_STORAGE_KEY]);

    // 3. Replacing hydratedFmSave with a new reference writes both keys atomically.
    putKeys.length = 0;
    assert.equal(await savePersistedFmState({ ...baseState, hydratedFmSave: hydratedV2 }), true);
    assert.deepEqual(putKeys, [FM27_STORAGE_KEY, FM27_HYDRATED_SAVE_KEY]);

    // 4. Clearing hydratedFmSave to null deletes FM27_HYDRATED_SAVE_KEY atomically.
    putKeys.length = 0;
    deleteKeys.length = 0;
    assert.equal(await savePersistedFmState({ ...baseState, hydratedFmSave: null }), true);
    assert.deepEqual(putKeys, [FM27_STORAGE_KEY]);
    assert.deepEqual(deleteKeys, [FM27_HYDRATED_SAVE_KEY]);
    assert.equal(hubStore.has(FM27_HYDRATED_SAVE_KEY), false);

    // 5. All prior operations reused ONE cached IndexedDB connection.
    assert.equal(openCount, 1);
    assert.equal(closeCount, 0);

    // 6. Legacy single-record DB and split-key DB load into identical FmHubPersistedState objects.
    assert.equal(await savePersistedFmState(baseState), true);
    const splitLoaded = await loadPersistedFmStateFromIndexedDb();
    assert.ok(splitLoaded?.hydratedFmSave);

    const inlineLegacyRecord: FmHubPersistedState = {
      ...(hubStore.get(FM27_STORAGE_KEY) as FmHubPersistedState),
      hydratedFmSave: hubStore.get(FM27_HYDRATED_SAVE_KEY) as FmHubPersistedState['hydratedFmSave'],
    };
    hubStore.delete(FM27_HYDRATED_SAVE_KEY);
    hubStore.set(FM27_STORAGE_KEY, inlineLegacyRecord);

    const legacyLoaded = await loadPersistedFmStateFromIndexedDb();
    assert.deepEqual(legacyLoaded, splitLoaded);

    // 7. onversionchange evicts and closes the cached handle; the next call reopens cleanly.
    const dbBefore = lastDbHandle as { onversionchange?: () => void } | null;
    assert.ok(typeof dbBefore?.onversionchange === 'function');
    dbBefore?.onversionchange?.();
    assert.equal(closeCount, 1);

    const afterReopen = await loadPersistedFmStateFromIndexedDb();
    assert.ok(afterReopen);
    assert.equal(openCount, 2, 'must reopen cleanly after onversionchange evicts cached handle');

    // 8. onclose also evicts the cached handle cleanly.
    const dbAfter = lastDbHandle as { onclose?: () => void } | null;
    dbAfter?.onclose?.();
    const afterCloseReopen = await loadPersistedFmStateFromIndexedDb();
    assert.ok(afterCloseReopen);
    assert.equal(openCount, 3, 'must reopen cleanly after onclose evicts cached handle');
  } finally {
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R270: IndexedDB open failure falls back through hydrated localStorage tiers and preserves hydratedFmSave', async () => {
  const decoded = buildLargeSyntheticDecodedSave();
  const hydrated = hydrateAppFromDecodedFmSave(decoded, [], []);
  const storageMap = new Map<string, string>();
  let maxLocalChars = Number.POSITIVE_INFINITY;
  let setCalls = 0;

  const failingOpenIdb = {
    open: () => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        if (typeof req.onerror === 'function') (req.onerror as () => void)();
      });
      return req;
    },
  };

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      if (key === FM27_STORAGE_KEY) {
        setCalls += 1;
      }
      if (val.length > maxLocalChars) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(key, val);
    },
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: failingOpenIdb,
  };

  const payload = {
    saveDate: hydrated.saveDateLabel || '--',
    nextFixture: hydrated.nextFixtureLabel || '--',
    leagueStandingSub: hydrated.leagueStandingLabel || '--',
    wageSpend: hydrated.wageComplianceLabel || '--',
    balance: hydrated.balanceLabel || '--',
    clubName: decoded.meta.clubName,
    players: hydrated.updatedSquad,
    matches: hydrated.updatedMatches,
    staff: hydrated.updatedStaff,
    hydratedFmSave: hydrated,
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // 1. When localStorage has headroom, tier 1 (full hydrated payload) succeeds after IDB open fails.
    const fullFallbackOk = await savePersistedFmState(payload);
    assert.equal(fullFallbackOk, true);
    assert.equal(
      setCalls,
      1,
      'should skip pre-commit compact shell and write full hydrated fallback directly after IDB open fails',
    );
    const fullLoaded = loadPersistedFmState();
    assert.ok(fullLoaded?.hydratedFmSave, 'hydratedFmSave must survive IDB open failure');
    assert.equal(fullLoaded.localStorageCompacted, undefined);
    assert.equal(fullLoaded.hydratedFmSave.recruitmentTargets.length, 500);

    // 2. Under tighter quota where full payload fails but slimmed hydrated tier fits, tier 2/3 succeeds.
    const fullChars = storageMap.get(FM27_STORAGE_KEY)?.length ?? 0;
    assert.ok(fullChars > 220_000, 'synthetic full hydrated payload should exceed tight quota');
    storageMap.clear();
    setCalls = 0;
    maxLocalChars = 220_000;

    const slimFallbackOk = await savePersistedFmState(payload);
    assert.equal(slimFallbackOk, true);
    assert.ok(
      setCalls >= 2,
      `expected failing full tier + succeeding slim tier after IDB open fails (setCalls=${setCalls})`,
    );
    const slimLoaded = loadPersistedFmState();
    assert.ok(slimLoaded?.hydratedFmSave, 'slimmed hydrated fallback must keep hydratedFmSave');
    assert.equal(slimLoaded.localStorageCompacted, true);
    assert.ok(
      slimLoaded.hydratedFmSave.recruitmentTargets.length <= 150,
      'compacted fallback tier should cap recruitmentTargets',
    );
  } finally {
    console.warn = originalWarn;
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R270: double quota failure rolls back orphaned compact shell, reports storage_write_failed, and preserves reload recovery of older IndexedDB snapshot', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const decoded = buildLargeSyntheticDecodedSave();
  const hydratedV1 = hydrateAppFromDecodedFmSave(decoded, [], []);
  const hydratedV2 = {
    ...hydratedV1,
    saveDateLabel: '19/04/2028',
    balanceLabel: '€999K',
  };

  const storageMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  let failIdbWrites = false;
  let maxLocalChars = Number.POSITIVE_INFINITY;

  const controllableIdb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: unknown, key: string) => {
                  queueMicrotask(() => {
                    if (failIdbWrites) {
                      if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                      return;
                    }
                    idbStore.set(key, val);
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = idbStore.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                delete: (key: string) => {
                  idbStore.delete(key);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      if (val.length > maxLocalChars) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(key, val);
    },
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: controllableIdb,
  };

  const stateV1 = {
    saveDate: '12/04/2028',
    nextFixture: 'vs Deinze',
    leagueStandingSub: '#2',
    wageSpend: hydratedV1.wageComplianceLabel || '--',
    balance: hydratedV1.balanceLabel || '--',
    clubName: decoded.meta.clubName,
    players: hydratedV1.updatedSquad,
    matches: hydratedV1.updatedMatches,
    staff: hydratedV1.updatedStaff,
    hydratedFmSave: hydratedV1,
  };
  const stateV2 = {
    ...stateV1,
    saveDate: '19/04/2028',
    nextFixture: 'vs Beerschot',
    hydratedFmSave: hydratedV2,
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // 1. Seed a healthy V1 snapshot in both IndexedDB and localStorage.
    assert.equal(await savePersistedFmState(stateV1), true);
    const v1LocalRaw = storageMap.get(FM27_STORAGE_KEY);
    assert.ok(v1LocalRaw, 'V1 compact shell should exist in localStorage');
    const v1CompactChars = v1LocalRaw.length;

    // Advance clock slightly so V2 would have a strictly newer lastSyncedAt if left orphaned.
    t.mock.timers.tick(50);

    // 2. Now simulate double quota failure: IDB write errors, and localStorage only fits the compact shell.
    failIdbWrites = true;
    maxLocalChars = v1CompactChars + 2_000;

    const v2Saved = await savePersistedFmState(stateV2);
    assert.equal(
      v2Saved,
      false,
      'must return false when IDB and all hydrated localStorage tiers fail',
    );
    assert.equal(
      storageMap.get(FM27_STORAGE_KEY),
      v1LocalRaw,
      'orphaned V2 compact shell must be rolled back to prior V1 localStorage value',
    );

    // 3. Reload recency check must still restore the older V1 IndexedDB snapshot.
    const localAfterFail = loadPersistedFmState();
    const idbAfterFail = await loadPersistedFmStateFromIndexedDb();
    assert.ok(localAfterFail);
    assert.ok(idbAfterFail);
    assert.equal(localAfterFail.saveDate, '12/04/2028');
    assert.equal(
      isIndexedDbSnapshotNewer(idbAfterFail, localAfterFail),
      true,
      'older IndexedDB snapshot must not be shadowed by a newer failed compact shell',
    );

    // 4. commitFmStateBackup surfaces storage_write_failed on double quota failure.
    const backupResult = await commitFmStateBackup({
      state: {
        ...stateV2,
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: new Date().toISOString(),
      },
      trackedScoutTargets: [],
      saveHistory: [],
      companionStores: {},
      backupFormatVersion: 3,
      exportedAt: new Date().toISOString(),
    });
    assert.equal(backupResult.ok, false);
    assert.equal(backupResult.persisted, false);
    assert.equal(backupResult.error, 'storage_write_failed');

    // 5. When no prior localStorage value existed, rollback removes FM27_STORAGE_KEY cleanly.
    storageMap.clear();
    const freshFail = await savePersistedFmState(stateV2);
    assert.equal(freshFail, false);
    assert.equal(
      storageMap.has(FM27_STORAGE_KEY),
      false,
      'rollback must remove orphaned compact shell when no prior value existed',
    );
  } finally {
    console.warn = originalWarn;
    failIdbWrites = false;
    maxLocalChars = Number.POSITIVE_INFINITY;
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R270: concurrent clear or newer save prevents stale IndexedDB failure fallback or rollback from clobbering localStorage', async () => {
  const decoded = buildLargeSyntheticDecodedSave();
  const hydrated = hydrateAppFromDecodedFmSave(decoded, [], []);
  const storageMap = new Map<string, string>();
  const pendingTxFailures: Array<() => void> = [];

  const deferredFailIdb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: () => {
                  pendingTxFailures.push(() => {
                    if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                  });
                },
                delete: () => {
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => storageMap.set(key, val),
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: deferredFailIdb,
  };

  const baseState = {
    saveDate: '12/04/2028',
    nextFixture: 'vs Deinze',
    leagueStandingSub: '#2',
    wageSpend: hydrated.wageComplianceLabel || '--',
    balance: hydrated.balanceLabel || '--',
    clubName: decoded.meta.clubName,
    players: hydrated.updatedSquad,
    matches: hydrated.updatedMatches,
    staff: hydrated.updatedStaff,
    hydratedFmSave: hydrated,
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // 1. Concurrent clear cancels stale failure fallback/rollback.
    const staleSave = savePersistedFmState({ ...baseState, nextFixture: 'Stale Before Clear' });
    await waitForCondition(() => pendingTxFailures.length > 0, {
      message: 'Expected stale save IDB transaction to be pending',
    });
    const clearPromise = clearPersistedFmState();
    while (pendingTxFailures.length > 0) {
      pendingTxFailures.shift()?.();
    }
    await clearPromise;
    assert.equal(await staleSave, false);
    assert.equal(
      storageMap.has(FM27_STORAGE_KEY),
      false,
      'stale IDB failure must not resurrect cleared localStorage state',
    );

    // 2. A newer save supersedes an older failing save so the older save never overwrites localStorage.
    const olderSave = savePersistedFmState({ ...baseState, nextFixture: 'Older Failing Save' });
    await waitForCondition(() => pendingTxFailures.length > 0, {
      message: 'Expected older failing save IDB transaction to be pending',
    });
    const newerSave = savePersistedFmState({
      ...baseState,
      nextFixture: 'Newer Superseding Save',
      hydratedFmSave: null,
    });
    while (pendingTxFailures.length > 0) {
      pendingTxFailures.shift()?.();
    }
    const [olderResult, newerResult] = await Promise.all([olderSave, newerSave]);
    assert.equal(olderResult, false);
    assert.equal(newerResult, true);
    const localAfterRace = loadPersistedFmState();
    assert.equal(
      localAfterRace?.nextFixture,
      'Newer Superseding Save',
      'older failing save must not overwrite a newer save in localStorage',
    );
  } finally {
    console.warn = originalWarn;
    while (pendingTxFailures.length > 0) {
      pendingTxFailures.shift()?.();
    }
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R270: rollback errors in strict privacy or full storage never throw unhandled rejections', async () => {
  const decoded = buildLargeSyntheticDecodedSave();
  const hydrated = hydrateAppFromDecodedFmSave(decoded, [], []);
  const storageMap = new Map<string, string>([[FM27_STORAGE_KEY, '{"prior":true}']]);
  let setCalls = 0;

  const failingOpenIdb = {
    open: () => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        if (typeof req.onerror === 'function') (req.onerror as () => void)();
      });
      return req;
    },
  };

  const throwingFallbackStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: () => {
      setCalls += 1;
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: () => {
      throw new Error('SecurityError');
    },
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: throwingFallbackStorage,
    indexedDB: failingOpenIdb,
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const ok = await savePersistedFmState({
      saveDate: '12/04/2028',
      nextFixture: 'vs Deinze',
      leagueStandingSub: '#2',
      wageSpend: hydrated.wageComplianceLabel || '--',
      balance: hydrated.balanceLabel || '--',
      clubName: decoded.meta.clubName,
      players: hydrated.updatedSquad,
      matches: hydrated.updatedMatches,
      staff: hydrated.updatedStaff,
      hydratedFmSave: hydrated,
    });
    assert.equal(ok, false, 'failed save with throwing storage must resolve cleanly to false');
    assert.equal(
      storageMap.get(FM27_STORAGE_KEY),
      '{"prior":true}',
      'prior localStorage entry must remain untouched when IDB and fallback tiers fail',
    );
    assert.equal(
      setCalls,
      3,
      'should attempt all three hydrated fallback tiers without a pre-commit shell',
    );
  } finally {
    console.warn = originalWarn;
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R271: companion QuotaExceededError rolls back FM27_STORAGE_KEY, core IndexedDB, tracked targets, and all eight companion stores', async () => {
  const storageMap = new Map<string, string>();
  const mockIdb = createMockIndexedDb();
  let failKey: string | null = null;

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      if (failKey && key === failKey) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(key, val);
    },
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: mockIdb.indexedDB,
  };
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = mockIdb.indexedDB;

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // Seed Club A across core localStorage, core IndexedDB, tracked targets, and companion stores.
    assert.equal(
      await savePersistedFmState({
        saveDate: '10/08/2027',
        nextFixture: 'vs Club A Rival',
        leagueStandingSub: '#1',
        wageSpend: '£1.0M',
        balance: '£10.0M',
        clubName: 'Club Alpha',
        players: [],
        matches: [],
        hydratedFmSave: {
          saveDateLabel: '10/08/2027',
          updatedSquad: [],
          updatedMatches: [],
          updatedStaff: [],
          recruitmentTargets: [],
          decodedPayload: { meta: { clubName: 'Club Alpha' } },
        } as unknown as FmHubPersistedState['hydratedFmSave'],
      }),
      true,
    );
    assert.equal(
      saveTrackedScoutTargets([{ uid: 101, name: 'Alpha Target' } as unknown as RecruitmentTarget]),
      true,
    );
    assert.equal(
      replaceCompanionStores(
        {
          clubDnaWeights: {
            physicalIntensity: 40,
            technicalSecurity: 30,
            tacticalDiscipline: 20,
            aerialDominance: 10,
          },
          contractPlan: { v: 1, clubs: { 'club:alpha': { 'player:1': 'renew' } } },
        },
        mockLocalStorage,
      ),
      true,
    );

    const beforeCoreRaw = storageMap.get(FM27_STORAGE_KEY);
    const beforeTrackedRaw = storageMap.get(FM27_TRACKED_TARGETS_KEY);
    const beforeCompanions = new Map(
      COMPANION_STORE_REGISTRY.map((entry) => [
        entry.storageKey,
        storageMap.get(entry.storageKey) ?? null,
      ]),
    );
    const beforeIdb = await loadPersistedFmStateFromIndexedDb();
    assert.equal(beforeIdb?.clubName, 'Club Alpha');

    // Attempt Club B restore with QuotaExceededError injected on fm27_contract_plan_v1.
    failKey = 'fm27_contract_plan_v1';
    const result = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2027-09-01T12:00:00.000Z',
        saveDate: '01/09/2027',
        nextFixture: 'vs Club B Rival',
        leagueStandingSub: '#4',
        wageSpend: '£2.5M',
        balance: '£25.0M',
        clubName: 'Club Beta',
        players: [],
        matches: [],
        hydratedFmSave: {
          saveDateLabel: '01/09/2027',
          updatedSquad: [],
          updatedMatches: [],
          updatedStaff: [],
          recruitmentTargets: [],
          decodedPayload: { meta: { clubName: 'Club Beta' } },
        } as unknown as FmHubPersistedState['hydratedFmSave'],
      },
      trackedScoutTargets: [{ uid: 202, name: 'Beta Target' } as unknown as RecruitmentTarget],
      saveHistory: [],
      companionStores: {
        clubDnaWeights: {
          physicalIntensity: 10,
          technicalSecurity: 20,
          tacticalDiscipline: 30,
          aerialDominance: 40,
        },
        contractPlan: { v: 1, clubs: { 'club:beta': { 'player:2': 'sell' } } },
      },
      backupFormatVersion: 3,
    });

    assert.equal(result.ok, false);
    assert.equal(result.persisted, false);
    assert.equal(result.error, 'storage_write_failed');
    assert.equal(storageMap.get(FM27_STORAGE_KEY), beforeCoreRaw);
    assert.equal(storageMap.get(FM27_TRACKED_TARGETS_KEY), beforeTrackedRaw);
    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.equal(
        storageMap.get(entry.storageKey) ?? null,
        beforeCompanions.get(entry.storageKey),
      );
    }
    const afterIdb = await loadPersistedFmStateFromIndexedDb();
    assert.equal(afterIdb?.clubName, 'Club Alpha');
    assert.equal(afterIdb?.saveDate, '10/08/2027');
  } finally {
    failKey = null;
    console.warn = originalWarn;
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R271: non-empty saveHistory with unavailable IndexedDB fails and rolls back core and companion stores', async () => {
  const storageMap = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => storageMap.set(key, val),
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
  };
  delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(
      await savePersistedFmState({
        saveDate: '10/08/2027',
        nextFixture: 'vs Club A Rival',
        leagueStandingSub: '#1',
        wageSpend: '£1.0M',
        balance: '£10.0M',
        clubName: 'Club Alpha',
        players: [],
        matches: [],
        hydratedFmSave: null,
      }),
      true,
    );
    assert.equal(
      saveTrackedScoutTargets([{ uid: 101, name: 'Alpha Target' } as unknown as RecruitmentTarget]),
      true,
    );
    assert.equal(
      replaceCompanionStores(
        {
          clubDnaWeights: {
            physicalIntensity: 45,
            technicalSecurity: 25,
            tacticalDiscipline: 20,
            aerialDominance: 10,
          },
        },
        mockLocalStorage,
      ),
      true,
    );

    const beforeCoreRaw = storageMap.get(FM27_STORAGE_KEY);
    const beforeTrackedRaw = storageMap.get(FM27_TRACKED_TARGETS_KEY);
    const beforeCompanions = new Map(
      COMPANION_STORE_REGISTRY.map((entry) => [
        entry.storageKey,
        storageMap.get(entry.storageKey) ?? null,
      ]),
    );

    const incomingHistory = createSaveHistoryPoint({
      saveName: 'beta.fm',
      inGameDate: '01/09/2027',
      clubName: 'Club Beta',
      players: [],
      balanceNum: 500_000,
      leaguePosition: 2,
      played: 4,
      points: 10,
    });

    const result = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2027-09-01T12:00:00.000Z',
        saveDate: '01/09/2027',
        nextFixture: 'vs Club B Rival',
        leagueStandingSub: '#2',
        wageSpend: '£2.0M',
        balance: '£20.0M',
        clubName: 'Club Beta',
        players: [],
        matches: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [{ uid: 202, name: 'Beta Target' } as unknown as RecruitmentTarget],
      saveHistory: [incomingHistory],
      companionStores: {
        clubDnaWeights: {
          physicalIntensity: 15,
          technicalSecurity: 25,
          tacticalDiscipline: 30,
          aerialDominance: 30,
        },
      },
      backupFormatVersion: 3,
    });

    assert.equal(result.ok, false);
    assert.equal(result.persisted, false);
    assert.equal(result.error, 'storage_write_failed');
    assert.equal(storageMap.get(FM27_STORAGE_KEY), beforeCoreRaw);
    assert.equal(storageMap.get(FM27_TRACKED_TARGETS_KEY), beforeTrackedRaw);
    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.equal(
        storageMap.get(entry.storageKey) ?? null,
        beforeCompanions.get(entry.storageKey),
      );
    }
    assert.equal(loadPersistedFmState()?.clubName, 'Club Alpha');
    assert.equal(loadTrackedScoutTargets()[0]?.name, 'Alpha Target');
  } finally {
    console.warn = originalWarn;
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R271: IndexedDB history write failure rolls back core, tracked targets, companion stores, and preserves prior Journey history', async () => {
  const storageMap = new Map<string, string>();
  const stores = new Map<string, Map<string, unknown>>([
    ['hub_state', new Map()],
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
  ]);
  let failHistoryWrite = false;

  const controllableIdb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: (name: string) => stores.has(name) },
          createObjectStore: (name: string) => {
            if (!stores.has(name)) stores.set(name, new Map());
          },
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              error: null,
              objectStore: (name: string) => {
                const map = stores.get(name) ?? new Map<string, unknown>();
                stores.set(name, map);
                return {
                  put: (val: unknown, key: string) => {
                    queueMicrotask(() => {
                      if (name === SNAPSHOT_HISTORY_STORE && failHistoryWrite) {
                        const err = new Error('QuotaExceededError');
                        err.name = 'QuotaExceededError';
                        tx.error = null;
                        if (typeof tx.onerror === 'function') {
                          (tx.onerror as (ev: { target: { error: Error } }) => void)({
                            target: { error: err },
                          });
                        }
                        tx.error = err;
                        if (typeof tx.onabort === 'function') {
                          (tx.onabort as (ev: { target: unknown }) => void)({ target: tx });
                        }
                        return;
                      }
                      map.set(key, val);
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    });
                  },
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = map.get(key);
                      if (typeof getReq.onsuccess === 'function') {
                        (getReq.onsuccess as () => void)();
                      }
                    });
                    return getReq;
                  },
                  getAll: () => {
                    const allReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      allReq.result = Array.from(map.values());
                      if (typeof allReq.onsuccess === 'function') {
                        (allReq.onsuccess as () => void)();
                      }
                    });
                    return allReq;
                  },
                  delete: (key: string) => {
                    map.delete(key);
                    queueMicrotask(() => {
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    });
                  },
                  clear: () => {
                    if (name === SNAPSHOT_HISTORY_STORE && failHistoryWrite) {
                      queueMicrotask(() => {
                        const err = new Error('QuotaExceededError');
                        err.name = 'QuotaExceededError';
                        tx.error = null;
                        if (typeof tx.onerror === 'function') {
                          (tx.onerror as (ev: { target: { error: Error } }) => void)({
                            target: { error: err },
                          });
                        }
                        tx.error = err;
                        if (typeof tx.onabort === 'function') {
                          (tx.onabort as (ev: { target: unknown }) => void)({ target: tx });
                        }
                      });
                      return;
                    }
                    map.clear();
                    queueMicrotask(() => {
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    });
                  },
                  openCursor: () => {
                    const cursorReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      cursorReq.result = null;
                      if (typeof cursorReq.onsuccess === 'function') {
                        (cursorReq.onsuccess as () => void)();
                      }
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    });
                    return cursorReq;
                  },
                  indexNames: { contains: () => false },
                };
              },
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => storageMap.set(key, val),
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: controllableIdb,
  };
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = controllableIdb;

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // Seed Club A + 1 Journey history point
    assert.equal(
      await savePersistedFmState({
        saveDate: '10/08/2027',
        nextFixture: 'vs Club A Rival',
        leagueStandingSub: '#1',
        wageSpend: '£1.0M',
        balance: '£10.0M',
        clubName: 'Club Alpha',
        players: [],
        matches: [],
        hydratedFmSave: null,
      }),
      true,
    );
    assert.equal(
      saveTrackedScoutTargets([{ uid: 101, name: 'Alpha Target' } as unknown as RecruitmentTarget]),
      true,
    );
    const alphaHistory = createSaveHistoryPoint({
      saveName: 'alpha.fm',
      inGameDate: '10/08/2027',
      clubName: 'Club Alpha',
      players: [],
      balanceNum: 100_000,
      leaguePosition: 1,
      played: 3,
      points: 9,
    });
    assert.equal(await putSaveHistoryPoint(alphaHistory), true);

    const beforeCoreRaw = storageMap.get(FM27_STORAGE_KEY);
    const beforeTrackedRaw = storageMap.get(FM27_TRACKED_TARGETS_KEY);

    // Fail clearing existing history when incoming backup has saveHistory: []
    failHistoryWrite = true;
    const clearFailRes = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2027-09-01T12:00:00.000Z',
        saveDate: '01/09/2027',
        nextFixture: 'vs Club B Rival',
        leagueStandingSub: '#4',
        wageSpend: '£2.0M',
        balance: '£20.0M',
        clubName: 'Club Beta',
        players: [],
        matches: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [{ uid: 202, name: 'Beta Target' } as unknown as RecruitmentTarget],
      saveHistory: [],
      companionStores: {},
      backupFormatVersion: 3,
    });

    assert.equal(clearFailRes.ok, false);
    assert.equal(clearFailRes.persisted, false);
    assert.equal(clearFailRes.error, 'storage_write_failed');
    assert.equal(storageMap.get(FM27_STORAGE_KEY), beforeCoreRaw);
    assert.equal(storageMap.get(FM27_TRACKED_TARGETS_KEY), beforeTrackedRaw);
    assert.equal((await loadPersistedFmStateFromIndexedDb())?.clubName, 'Club Alpha');

    const historyAfterFail = await listSaveHistoryPoints();
    assert.equal(historyAfterFail.length, 1);
    assert.equal(historyAfterFail[0]?.cacheKey, alphaHistory.cacheKey);
  } finally {
    failHistoryWrite = false;
    console.warn = originalWarn;
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R420: two-session unload interruption leaves localStorage and IndexedDB at the prior committed revision and never deletes FM27_HYDRATED_SAVE_KEY', async () => {
  const decoded = buildLargeSyntheticDecodedSave();
  const hydrated = hydrateAppFromDecodedFmSave(decoded, [], []);
  const storageMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const deletedIdbKeys: string[] = [];
  let abortNextIdbWrite = false;
  let pendingAbortedTx: (() => void) | null = null;

  const makeSessionIdb = () => ({
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const stagedPuts: Array<[string, unknown]> = [];
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: unknown, key: string) => {
                  stagedPuts.push([key, val]);
                  if (stagedPuts.length === 1) {
                    queueMicrotask(() => {
                      if (abortNextIdbWrite) {
                        // Simulate browser tab termination during pagehide: transaction
                        // never commits staged puts to IndexedDB.
                        pendingAbortedTx = () => {
                          if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
                        };
                        return;
                      }
                      for (const [k, v] of stagedPuts) {
                        idbStore.set(k, v);
                      }
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    });
                  }
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = idbStore.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                delete: (key: string) => {
                  deletedIdbKeys.push(key);
                  idbStore.delete(key);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  });

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => storageMap.set(key, val),
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: makeSessionIdb(),
  };

  const baseState = {
    saveDate: '12/04/2028',
    nextFixture: 'vs Deinze',
    leagueStandingSub: '#2',
    wageSpend: hydrated.wageComplianceLabel || '--',
    balance: hydrated.balanceLabel || '--',
    clubName: decoded.meta.clubName,
    players: hydrated.updatedSquad,
    matches: hydrated.updatedMatches,
    staff: hydrated.updatedStaff,
    hydratedFmSave: hydrated,
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // Session 1: commit rev 1 cleanly to IndexedDB and compact localStorage shell.
    assert.equal(await savePersistedFmState(baseState), true);
    const rev1Local = loadPersistedFmState();
    const rev1Idb = await loadPersistedFmStateFromIndexedDb();
    assert.equal(rev1Local?.syncRevision, 1);
    assert.equal(rev1Local?.localStorageCompacted, true);
    assert.equal(rev1Local?.hydratedFmSave, null);
    assert.equal(rev1Idb?.syncRevision, 1);
    assert.ok(rev1Idb?.hydratedFmSave, 'rev 1 IndexedDB must hold full hydratedFmSave');

    // Trigger rev 2 edit right before tab close (IndexedDB transaction aborted by unload).
    abortNextIdbWrite = true;
    const interruptedSave = savePersistedFmState({
      ...baseState,
      nextFixture: 'vs Beerschot (uncommitted)',
    });
    await waitForCondition(() => pendingAbortedTx !== null, {
      message: 'Expected interruptedSave IDB transaction to pause before abort',
    });

    // Before IDB commits, localStorage MUST still be at rev 1 (never speculatively bumped to rev 2).
    const localDuringUnload = loadPersistedFmState();
    assert.equal(localDuringUnload?.syncRevision, 1);
    assert.equal(localDuringUnload?.nextFixture, 'vs Deinze');

    // Snapshot on-disk storage at the exact moment Session 1's tab terminates.
    const session2LocalMap = new Map(storageMap);
    const session2IdbStore = new Map(idbStore);

    // Drain Session 1's aborted mock transaction against Session 1's dead-tab storage
    // so the shared module queue is idle before Session 2 boots.
    const abortCallback = pendingAbortedTx as (() => void) | null;
    pendingAbortedTx = null;
    if (abortCallback) abortCallback();
    await interruptedSave;

    // Boot Session 2 from the exact on-disk state captured at Session 1 tab termination.
    abortNextIdbWrite = false;
    storageMap.clear();
    for (const [k, v] of session2LocalMap) storageMap.set(k, v);
    idbStore.clear();
    for (const [k, v] of session2IdbStore) idbStore.set(k, v);
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: mockLocalStorage,
      indexedDB: makeSessionIdb(),
    };

    const session2Local = loadPersistedFmState();
    const session2Idb = await loadPersistedFmStateFromIndexedDb();
    assert.equal(session2Local?.syncRevision, 1);
    assert.equal(session2Idb?.syncRevision, 1);
    assert.ok(session2Idb?.hydratedFmSave);
    assert.equal(
      isIndexedDbSnapshotNewer(session2Idb, session2Local),
      true,
      'Session 2 reload must upgrade from rev 1 compact shell to full IndexedDB save',
    );

    // Backup export in Session 2 must include full hydratedFmSave.
    const backupJson = await exportFmStateBackupJson();
    assert.ok(backupJson);
    const parsedBackup = JSON.parse(backupJson) as { hydratedFmSave?: unknown };
    assert.ok(parsedBackup.hydratedFmSave, 'backup export must retain hydratedFmSave');

    // Subsequent edit in Session 2 updates IndexedDB cleanly without deleting FM27_HYDRATED_SAVE_KEY.
    assert.ok(session2Idb);
    const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...restoredEditable } = session2Idb;
    const rev2Ok = await savePersistedFmState(
      { ...restoredEditable, nextFixture: 'vs Club NXT (committed)' },
      { expectedRevision: session2Idb.syncRevision },
    );
    assert.equal(rev2Ok, true);
    assert.equal(
      deletedIdbKeys.includes(FM27_HYDRATED_SAVE_KEY),
      false,
      'FM27_HYDRATED_SAVE_KEY must never be deleted after reload + edit',
    );

    const finalIdb = await loadPersistedFmStateFromIndexedDb();
    const finalLocal = loadPersistedFmState();
    assert.equal(finalIdb?.syncRevision, 2);
    assert.equal(finalLocal?.syncRevision, 2);
    assert.equal(finalIdb?.nextFixture, 'vs Club NXT (committed)');
    assert.ok(finalIdb?.hydratedFmSave, 'hydratedFmSave must remain intact after subsequent edit');
  } finally {
    console.warn = originalWarn;
    abortNextIdbWrite = false;
    const abortCallback = pendingAbortedTx as (() => void) | null;
    if (abortCallback) abortCallback();
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R420: stranded higher-revision localStorageCompacted shell recovers full IndexedDB save on reload, backup export, and subsequent edit', async () => {
  const decoded = buildLargeSyntheticDecodedSave();
  const hydrated = hydrateAppFromDecodedFmSave(decoded, [], []);
  const storageMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const deletedIdbKeys: string[] = [];

  const mockIdb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: unknown, key: string) => {
                  idbStore.set(key, val);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = idbStore.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                delete: (key: string) => {
                  deletedIdbKeys.push(key);
                  idbStore.delete(key);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => storageMap.set(key, val),
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: mockIdb,
  };

  // Seed an already-stranded profile from before R420:
  // - IndexedDB has full rev 1 snapshot with hydratedFmSave
  // - localStorage has stranded rev 2 compacted shell with hydratedFmSave: null
  const rev1IdbRecord = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-15T12:00:00.000Z',
    syncRevision: 1,
    saveDate: '12/04/2028',
    nextFixture: 'vs Deinze',
    leagueStandingSub: '#2',
    wageSpend: hydrated.wageComplianceLabel || '--',
    balance: hydrated.balanceLabel || '--',
    clubName: decoded.meta.clubName,
    players: hydrated.updatedSquad,
    matches: hydrated.updatedMatches,
    staff: hydrated.updatedStaff,
    hydratedFmSave: null,
  };
  const strandedRev2Local = {
    ...rev1IdbRecord,
    lastSyncedAt: '2026-12-15T12:05:00.000Z',
    syncRevision: 2,
    nextFixture: 'vs Stranded Shell',
    localStorageCompacted: true,
    hydratedFmSave: null,
  };
  idbStore.set(FM27_STORAGE_KEY, rev1IdbRecord);
  idbStore.set(FM27_HYDRATED_SAVE_KEY, hydrated);
  storageMap.set(FM27_STORAGE_KEY, JSON.stringify(strandedRev2Local));

  try {
    const localLoaded = loadPersistedFmState();
    const idbLoaded = await loadPersistedFmStateFromIndexedDb();
    assert.ok(localLoaded);
    assert.ok(idbLoaded);
    assert.equal(localLoaded.syncRevision, 2);
    assert.equal(idbLoaded.syncRevision, 1);
    assert.ok(idbLoaded.hydratedFmSave);

    assert.equal(
      isIndexedDbSnapshotNewer(idbLoaded, localLoaded),
      true,
      'full rev 1 IndexedDB save must beat stranded rev 2 localStorageCompacted shell',
    );

    const backupJson = await exportFmStateBackupJson();
    assert.ok(backupJson);
    const parsedBackup = JSON.parse(backupJson) as {
      hydratedFmSave?: { saveDateLabel?: string } | null;
      nextFixture?: string;
    };
    assert.ok(
      parsedBackup.hydratedFmSave,
      'exportFmStateBackupJson must prefer full IndexedDB save over stranded compact shell',
    );
    assert.equal(parsedBackup.nextFixture, 'vs Deinze');

    // Subsequent edit after recovery advances monotonically to rev 3 without deleting FM27_HYDRATED_SAVE_KEY.
    const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...editable } = idbLoaded;
    const savedRev3 = await savePersistedFmState(
      { ...editable, nextFixture: 'vs Recovered Edit' },
      { expectedRevision: Math.max(localLoaded.syncRevision ?? 0, idbLoaded.syncRevision ?? 0) },
    );
    assert.equal(savedRev3, true);
    assert.equal(
      deletedIdbKeys.includes(FM27_HYDRATED_SAVE_KEY),
      false,
      'subsequent edit after stranded-shell recovery must not delete FM27_HYDRATED_SAVE_KEY',
    );

    const finalIdb = await loadPersistedFmStateFromIndexedDb();
    const finalLocal = loadPersistedFmState();
    assert.equal(finalIdb?.syncRevision, 3);
    assert.equal(finalLocal?.syncRevision, 3);
    assert.ok(finalIdb?.hydratedFmSave);
  } finally {
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R427: mid-write failure restoring non-empty saveHistory restores prior history, core state, tracked targets, and all 14 companion stores', async () => {
  const storageMap = new Map<string, string>();
  const coreIdbStore = new Map<string, unknown>();
  const historyStore = new Map<string, unknown>();
  const cacheStore = new Map<string, unknown>();
  const chronicleStore = new Map<string, unknown>();
  let failOnSecondHistoryPut = false;

  const controllableIdb = {
    open: (dbName: string) => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: {
            contains: (name: string) =>
              dbName === 'fm27_command_hub_idb'
                ? name === 'hub_state'
                : name === SAVE_CACHE_STORE ||
                  name === SNAPSHOT_HISTORY_STORE ||
                  name === 'chronicle_chapters',
          },
          createObjectStore: () => {},
          close: () => {},
          transaction: (storeNames: string | string[]) => {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            const historySnapshot = new Map(historyStore);
            const chronicleSnapshot = new Map(chronicleStore);
            const cacheSnapshot = new Map(cacheStore);
            let txScheduled = false;
            let txFailed = false;
            const tx: Record<string, unknown> = {
              error: null,
              objectStore: (name: string) => {
                if (dbName === 'fm27_command_hub_idb') {
                  return {
                    put: (val: unknown, key: string) => {
                      coreIdbStore.set(key, val);
                      queueMicrotask(() => {
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    },
                    get: (key: string) => {
                      const getReq: Record<string, unknown> = {};
                      queueMicrotask(() => {
                        getReq.result = coreIdbStore.get(key);
                        if (typeof getReq.onsuccess === 'function')
                          (getReq.onsuccess as () => void)();
                      });
                      return getReq;
                    },
                    delete: (key: string) => {
                      coreIdbStore.delete(key);
                      queueMicrotask(() => {
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    },
                  };
                }

                const targetMap =
                  name === SNAPSHOT_HISTORY_STORE
                    ? historyStore
                    : name === 'chronicle_chapters'
                      ? chronicleStore
                      : cacheStore;
                let putCount = 0;
                const scheduleEnd = () => {
                  if (txScheduled) return;
                  txScheduled = true;
                  queueMicrotask(() => {
                    if (txFailed) {
                      historyStore.clear();
                      for (const [k, v] of historySnapshot.entries()) historyStore.set(k, v);
                      chronicleStore.clear();
                      for (const [k, v] of chronicleSnapshot.entries()) chronicleStore.set(k, v);
                      cacheStore.clear();
                      for (const [k, v] of cacheSnapshot.entries()) cacheStore.set(k, v);
                      tx.error = new Error('Simulated mid-write history failure');
                      if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                      return;
                    }
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                };

                return {
                  clear: () => {
                    targetMap.clear();
                    scheduleEnd();
                  },
                  put: (val: unknown, key: string) => {
                    putCount += 1;
                    if (
                      names.includes(SNAPSHOT_HISTORY_STORE) &&
                      failOnSecondHistoryPut &&
                      putCount === 2
                    ) {
                      txFailed = true;
                      failOnSecondHistoryPut = false;
                      scheduleEnd();
                      return;
                    }
                    targetMap.set(key, val);
                    scheduleEnd();
                  },
                  getAll: () => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = Array.from(targetMap.values());
                      if (typeof getReq.onsuccess === 'function')
                        (getReq.onsuccess as () => void)();
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    });
                    return getReq;
                  },
                  indexNames: { contains: () => false },
                };
              },
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => storageMap.set(key, val),
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: controllableIdb,
  };
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = controllableIdb;

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(
      await savePersistedFmState({
        saveDate: '10/08/2027',
        nextFixture: 'vs Alpha Rival',
        leagueStandingSub: '#1',
        wageSpend: '£1.0M',
        balance: '£10.0M',
        clubName: 'Club Alpha',
        players: [],
        matches: [],
        hydratedFmSave: null,
      }),
      true,
    );
    assert.equal(
      saveTrackedScoutTargets([{ uid: 101, name: 'Alpha Target' } as unknown as RecruitmentTarget]),
      true,
    );
    for (const entry of COMPANION_STORE_REGISTRY) {
      storageMap.set(entry.storageKey, JSON.stringify({ club: 'Alpha', store: entry.id }));
    }

    const alphaPoint1 = createSaveHistoryPoint({
      saveName: 'alpha_1.fm',
      inGameDate: '10/08/2027',
      clubName: 'Club Alpha',
      players: [],
    });
    const alphaPoint2 = createSaveHistoryPoint({
      saveName: 'alpha_2.fm',
      inGameDate: '20/08/2027',
      clubName: 'Club Alpha',
      players: [],
    });
    assert.equal(await putSaveHistoryPoint(alphaPoint1), true);
    assert.equal(await putSaveHistoryPoint(alphaPoint2), true);

    const beforeCoreRaw = storageMap.get(FM27_STORAGE_KEY);
    const beforeTrackedRaw = storageMap.get(FM27_TRACKED_TARGETS_KEY);
    const beforeCompanions = new Map(
      COMPANION_STORE_REGISTRY.map((entry) => [entry.storageKey, storageMap.get(entry.storageKey)]),
    );

    const betaPoint1 = createSaveHistoryPoint({
      saveName: 'beta_1.fm',
      inGameDate: '01/09/2027',
      clubName: 'Club Beta',
      players: [],
    });
    const betaPoint2 = createSaveHistoryPoint({
      saveName: 'beta_2.fm',
      inGameDate: '15/09/2027',
      clubName: 'Club Beta',
      players: [],
    });

    failOnSecondHistoryPut = true;
    const res = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2027-09-15T12:00:00.000Z',
        saveDate: '15/09/2027',
        nextFixture: 'vs Beta Rival',
        leagueStandingSub: '#5',
        wageSpend: '£2.5M',
        balance: '£25.0M',
        clubName: 'Club Beta',
        players: [],
        matches: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [{ uid: 202, name: 'Beta Target' } as unknown as RecruitmentTarget],
      saveHistory: [betaPoint1, betaPoint2],
      chronicleChapters: [],
      companionStores: {},
      backupFormatVersion: 3,
    });

    assert.equal(res.ok, false);
    assert.equal(res.persisted, false);
    assert.equal(res.error, 'storage_write_failed');
    assert.equal(storageMap.get(FM27_STORAGE_KEY), beforeCoreRaw);
    assert.equal(storageMap.get(FM27_TRACKED_TARGETS_KEY), beforeTrackedRaw);
    assert.equal((await loadPersistedFmStateFromIndexedDb())?.clubName, 'Club Alpha');

    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.equal(
        storageMap.get(entry.storageKey),
        beforeCompanions.get(entry.storageKey),
        `companion store ${entry.id} must be restored intact`,
      );
    }

    const restoredHistory = await listSaveHistoryPoints();
    assert.deepEqual(
      restoredHistory.map((p) => p.cacheKey).sort(),
      [alphaPoint1.cacheKey, alphaPoint2.cacheKey].sort(),
      'prior Save Journey history must be fully restored even when partial write left non-empty incoming entries',
    );
  } finally {
    failOnSecondHistoryPut = false;
    console.warn = originalWarn;
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as unknown as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R427: companion QuotaExceededError after larger incoming core write rolls back core state first to free quota and restores all 14 companion stores', async () => {
  const storageMap = new Map<string, string>();
  const coreIdbStore = new Map<string, unknown>();
  let quotaBytes = Number.POSITIVE_INFINITY;
  const totalBytes = (): number => {
    let sum = 0;
    for (const [k, v] of storageMap.entries()) sum += k.length + v.length;
    return sum;
  };

  const quotaStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      const prev = storageMap.get(key);
      const prevSize = prev === undefined ? 0 : key.length + prev.length;
      const nextTotal = totalBytes() - prevSize + key.length + val.length;
      if (nextTotal > quotaBytes) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(key, val);
    },
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const mockIdb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: unknown, key: string) => {
                  coreIdbStore.set(key, val);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = coreIdbStore.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                delete: (key: string) => {
                  coreIdbStore.delete(key);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: quotaStorage,
    indexedDB: mockIdb,
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // Seed compact Club Alpha core state + tracked targets + all 14 companion stores
    assert.equal(
      await savePersistedFmState({
        saveDate: '10/08/2027',
        nextFixture: 'vs Alpha Rival',
        leagueStandingSub: '#1',
        wageSpend: '£1.0M',
        balance: '£10.0M',
        clubName: 'Club Alpha',
        players: [],
        matches: [],
        hydratedFmSave: null,
      }),
      true,
    );
    assert.equal(
      saveTrackedScoutTargets([{ uid: 101, name: 'Alpha Target' } as unknown as RecruitmentTarget]),
      true,
    );
    for (const entry of COMPANION_STORE_REGISTRY) {
      quotaStorage.setItem(
        entry.storageKey,
        JSON.stringify({ club: 'Alpha', store: entry.id, pad: 'a'.repeat(180) }),
      );
    }

    const alphaBytes = totalBytes();
    const beforeCoreRaw = storageMap.get(FM27_STORAGE_KEY);
    const beforeTrackedRaw = storageMap.get(FM27_TRACKED_TARGETS_KEY);
    const beforeCompanions = new Map(
      COMPANION_STORE_REGISTRY.map((entry) => [entry.storageKey, storageMap.get(entry.storageKey)]),
    );

    // Build a much larger Club Beta core state (~6 KB) and set quota so Club Beta core +
    // tracked targets + partial companions fit, but the last companion store throws QuotaExceededError
    // AND replaceCompanionStores's internal rollback cannot fit Club Alpha's companions until core is rolled back first.
    const largePlayers = Array.from({ length: 40 }, (_, i) => ({
      id: `beta-p-${i}`,
      name: `Beta Player ${i} ${'X'.repeat(80)}`,
      position: 'MC',
      age: 23,
    })) as unknown as FmHubPersistedState['players'];

    // Measure incoming core state delta so quota triggers mid-companion write
    const estimatedIncomingCoreBytes = JSON.stringify(largePlayers).length + 600;
    quotaBytes = alphaBytes + estimatedIncomingCoreBytes - 400;

    const incomingCompanions: Record<string, unknown> = {
      chatHistory: {
        version: 1,
        clubs: {
          club_beta: {
            clubName: 'Club Beta',
            updatedAt: '2027-09-01T00:00:00.000Z',
            turns: [
              {
                id: 't1',
                role: 'user',
                content: 'B'.repeat(400),
                timestamp: '2027-09-01T00:00:00.000Z',
              },
            ],
          },
        },
      },
      clubDnaWeights: {
        physicalIntensity: 25,
        technicalSecurity: 25,
        tacticalDiscipline: 25,
        aerialDominance: 25,
      },
      shortlistAgentQuotes: {
        'beta-1': {
          playerName: 'Beta Quote',
          askingPriceText: '£5M',
          demandedWageText: '£20K',
          notes: 'B'.repeat(600),
          updatedAt: '2027-09-01T00:00:00.000Z',
        },
      },
      progressionArchive: Array.from({ length: 8 }, (_, idx) => ({
        clubName: 'Club Beta',
        saveDate: `0${idx + 1}/09/2027`,
        capturedAt: `2027-09-0${idx + 1}T00:00:00.000Z`,
        players: [{ name: `Beta Prog ${idx}`, rating: 7.2, notes: 'B'.repeat(120) }],
      })),
    };

    const res = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2027-09-01T12:00:00.000Z',
        saveDate: '01/09/2027',
        nextFixture: 'vs Beta Rival',
        leagueStandingSub: '#4',
        wageSpend: '£2.0M',
        balance: '£20.0M',
        clubName: 'Club Beta',
        players: largePlayers,
        matches: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [{ uid: 202, name: 'Beta Target' } as unknown as RecruitmentTarget],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: incomingCompanions as never,
      backupFormatVersion: 3,
    });

    assert.equal(res.ok, false);
    assert.equal(res.persisted, false);
    assert.equal(res.error, 'storage_write_failed');
    assert.equal(storageMap.get(FM27_STORAGE_KEY), beforeCoreRaw);
    assert.equal(storageMap.get(FM27_TRACKED_TARGETS_KEY), beforeTrackedRaw);
    assert.equal((await loadPersistedFmStateFromIndexedDb())?.clubName, 'Club Alpha');

    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.equal(
        storageMap.get(entry.storageKey),
        beforeCompanions.get(entry.storageKey),
        `companion store ${entry.id} must be restored after core rollback frees quota`,
      );
    }
  } finally {
    quotaBytes = Number.POSITIVE_INFINITY;
    console.warn = originalWarn;
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R427: core persist failure runs rollbackCoreState and restores both FM27_STORAGE_KEY and IndexedDB core state', async () => {
  const storageMap = new Map<string, string>();
  const coreIdbStore = new Map<string, unknown>();
  let failIncomingCoreWrite = false;

  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      if (failIncomingCoreWrite && key === FM27_STORAGE_KEY && val.includes('Club Beta')) {
        // Simulate a failed core write that clears FM27_STORAGE_KEY before failing
        storageMap.delete(FM27_STORAGE_KEY);
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(key, val);
    },
    removeItem: (key: string) => storageMap.delete(key),
    clear: () => storageMap.clear(),
  };

  const mockIdb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: unknown, key: string) => {
                  const rec = val as { clubName?: string } | null;
                  if (
                    failIncomingCoreWrite &&
                    key === FM27_STORAGE_KEY &&
                    rec?.clubName === 'Club Beta'
                  ) {
                    coreIdbStore.delete(FM27_STORAGE_KEY);
                    queueMicrotask(() => {
                      if (typeof tx.onerror === 'function') (tx.onerror as () => void)();
                    });
                    return;
                  }
                  coreIdbStore.set(key, val);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = coreIdbStore.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                delete: (key: string) => {
                  coreIdbStore.delete(key);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: mockIdb,
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(
      await savePersistedFmState({
        saveDate: '10/08/2027',
        nextFixture: 'vs Alpha Rival',
        leagueStandingSub: '#1',
        wageSpend: '£1.0M',
        balance: '£10.0M',
        clubName: 'Club Alpha',
        players: [],
        matches: [],
        hydratedFmSave: null,
      }),
      true,
    );

    const beforeCoreRaw = storageMap.get(FM27_STORAGE_KEY);
    assert.ok(beforeCoreRaw);

    failIncomingCoreWrite = true;
    const res = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2027-09-01T12:00:00.000Z',
        saveDate: '01/09/2027',
        nextFixture: 'vs Beta Rival',
        leagueStandingSub: '#4',
        wageSpend: '£2.0M',
        balance: '£20.0M',
        clubName: 'Club Beta',
        players: [],
        matches: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: {},
      backupFormatVersion: 3,
    });

    assert.equal(res.ok, false);
    assert.equal(res.persisted, false);
    assert.equal(res.error, 'storage_write_failed');
    assert.equal(
      storageMap.get(FM27_STORAGE_KEY),
      beforeCoreRaw,
      'rollbackCoreState must restore FM27_STORAGE_KEY when savePersistedFmState returns false',
    );
    assert.equal(
      (await loadPersistedFmStateFromIndexedDb())?.clubName,
      'Club Alpha',
      'rollbackCoreState must restore IndexedDB core state when savePersistedFmState returns false',
    );
  } finally {
    failIncomingCoreWrite = false;
    console.warn = originalWarn;
    await clearPersistedFmState();
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R483: synchronous indexedDB.open throw avoids TDZ ReferenceError, resolves drain() waiters, and falls back to localStorage', async () => {
  const storageMap = new Map<string, string>();
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => storageMap.set(k, v),
      removeItem: (k: string) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    },
    indexedDB: {
      open: () => {
        const err = new Error('Blocked by browser privacy settings');
        err.name = 'SecurityError';
        throw err;
      },
    },
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const saved = await savePersistedFmState({
      saveDate: '18/12/2026',
      nextFixture: 'vs Privacy Mode',
      leagueStandingSub: '#2',
      wageSpend: '£12K',
      balance: '£600K',
      clubName: 'Fallback FC',
      players: [{ id: 'p1', name: 'Keeper' }] as never,
      matches: [],
      hydratedFmSave: {
        saveDateLabel: '18/12/2026',
        updatedSquad: [{ id: 'p1', name: 'Keeper' }],
        updatedMatches: [],
        updatedStaff: [],
        recruitmentTargets: [],
        analystPromptContext: 'context',
        decodedPayload: { meta: { clubName: 'Fallback FC' } },
      } as never,
    });
    assert.equal(saved, true, 'savePersistedFmState must resolve via localStorage fallback');
    const loaded = loadPersistedFmState();
    assert.equal(loaded?.clubName, 'Fallback FC');
    assert.equal(
      (loaded?.hydratedFmSave?.decodedPayload as { meta?: { clubName?: string } })?.meta?.clubName,
      'Fallback FC',
    );
  } finally {
    console.warn = originalWarn;
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R483: InvalidStateError on closed IndexedDB handle evicts, reopens once, and succeeds across save, load, and clear', async () => {
  const storageMap = new Map<string, string>();
  const hubStore = new Map<string, unknown>();
  let openCount = 0;
  let throwInvalidStateOnNextTx = false;

  const mockIndexedDb = {
    open: () => {
      openCount += 1;
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            if (throwInvalidStateOnNextTx) {
              throwInvalidStateOnNextTx = false;
              const err = new Error('The database connection is closing.');
              err.name = 'InvalidStateError';
              throw err;
            }
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: unknown, key: string) => {
                  hubStore.set(key, val);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = hubStore.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                delete: (key: string) => {
                  hubStore.delete(key);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => storageMap.set(k, v),
      removeItem: (k: string) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    },
    indexedDB: mockIndexedDb,
  };

  try {
    // 1. Save hits InvalidStateError -> reopens once and succeeds
    throwInvalidStateOnNextTx = true;
    const saved = await savePersistedFmState({
      saveDate: '18/12/2026',
      nextFixture: 'vs Retry FC',
      leagueStandingSub: '#1',
      wageSpend: '£10K',
      balance: '£500K',
      clubName: 'Retry FC',
      players: [],
      matches: [],
      hydratedFmSave: null,
    });
    assert.equal(saved, true);
    assert.equal(
      openCount,
      2,
      'save should open initial handle then reopen once after InvalidStateError',
    );

    // 2. Load hits InvalidStateError -> reopens once and succeeds
    throwInvalidStateOnNextTx = true;
    const loaded = await loadPersistedFmStateFromIndexedDb();
    assert.equal(loaded?.clubName, 'Retry FC');
    assert.equal(openCount, 3, 'load should reopen once after InvalidStateError');

    // 3. Clear hits InvalidStateError -> reopens once and deletes keys
    throwInvalidStateOnNextTx = true;
    await clearPersistedFmStateFromIndexedDb();
    assert.equal(openCount, 4, 'clear should reopen once after InvalidStateError');
    assert.equal(hubStore.size, 0, 'clear retry must remove IndexedDB records');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R483: onblocked followed by late onsuccess resolves null and closes the late handle', async () => {
  const storageMap = new Map<string, string>();
  let lateCloseCount = 0;
  let triggerLateSuccess: (() => void) | null = null;

  const mockIndexedDb = {
    open: () => {
      const lateDb = {
        objectStoreNames: { contains: () => true },
        close: () => {
          lateCloseCount += 1;
        },
        transaction: () => {
          throw new Error('should not be used');
        },
      };
      const req: Record<string, unknown> = { result: lateDb };
      queueMicrotask(() => {
        if (typeof req.onblocked === 'function') (req.onblocked as () => void)();
        triggerLateSuccess = () => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        };
      });
      return req;
    },
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => storageMap.set(k, v),
      removeItem: (k: string) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    },
    indexedDB: mockIndexedDb,
  };

  try {
    const loaded = await loadPersistedFmStateFromIndexedDb();
    assert.equal(loaded, null, 'blocked open must resolve null');
    assert.ok(triggerLateSuccess, 'late onsuccess callback should be captured');
    (triggerLateSuccess as () => void)();
    assert.equal(lateCloseCount, 1, 'late onsuccess after onblocked must close the leaked handle');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R483: latest-wins queue coalescing preserves forceHydratedWrite and failed forced tx resets lastPersistedHydratedRef', async () => {
  const storageMap = new Map<string, string>();
  const hubStore = new Map<string, unknown>();
  let releaseFirstTx: (() => void) | null = null;
  let holdFirstTx = false;
  let abortNextTx = false;
  let hydratedPutCount = 0;

  const mockIndexedDb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: () => {
            const staged: Array<[string, unknown]> = [];
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                put: (val: unknown, key: string) => {
                  staged.push([key, val]);
                  if (staged.length === 1) {
                    const finishTx = () => {
                      if (abortNextTx) {
                        abortNextTx = false;
                        if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
                        return;
                      }
                      for (const [k, v] of staged) {
                        if (k === FM27_HYDRATED_SAVE_KEY) hydratedPutCount += 1;
                        hubStore.set(k, v);
                      }
                      if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                    };
                    if (holdFirstTx) {
                      holdFirstTx = false;
                      releaseFirstTx = finishTx;
                    } else {
                      queueMicrotask(finishTx);
                    }
                  }
                },
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = hubStore.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                delete: (key: string) => {
                  hubStore.delete(key);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => storageMap.set(k, v),
      removeItem: (k: string) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    },
    indexedDB: mockIndexedDb,
  };

  try {
    const sharedHydrated = {
      saveDateLabel: '18/12/2026',
      updatedSquad: [{ id: 'p1', name: 'Keeper' }],
      decodedPayload: { meta: { clubName: 'Coalesce FC' } },
    } as never;

    const baseState = {
      saveDate: '18/12/2026',
      nextFixture: 'vs One',
      leagueStandingSub: '#1',
      wageSpend: '£10K',
      balance: '£500K',
      clubName: 'Coalesce FC',
      players: [{ id: 'p1', name: 'Keeper' }] as never,
      matches: [],
      hydratedFmSave: sharedHydrated,
    };

    // Initial write populates lastPersistedHydratedRef = sharedHydrated
    assert.equal(await savePersistedFmState(baseState), true);
    assert.equal(hydratedPutCount, 1);

    // Hold an in-flight write, then enqueue a forced write followed by a non-forced write
    holdFirstTx = true;
    const p1 = savePersistedFmState({ ...baseState, nextFixture: 'vs InFlight' });
    await waitForCondition(() => releaseFirstTx !== null, {
      message: 'Expected first transaction to hold before enqueueing coalesced writes',
    });
    const p2 = savePersistedFmState({ ...baseState, nextFixture: 'vs Forced' }, { force: true });
    const p3 = savePersistedFmState({ ...baseState, nextFixture: 'vs TrailingAutosave' });
    assert.ok(releaseFirstTx);
    (releaseFirstTx as () => void)();
    releaseFirstTx = null;
    await Promise.all([p1, p2, p3]);
    assert.equal(
      hydratedPutCount,
      2,
      'coalesced trailing autosave must preserve forceHydratedWrite=true from superseded forced write',
    );

    // Forced write whose IndexedDB transaction aborts must reset lastPersistedHydratedRef so next non-forced write retries
    abortNextTx = true;
    await savePersistedFmState({ ...baseState, nextFixture: 'vs AbortedForce' }, { force: true });
    assert.equal(hydratedPutCount, 2);

    assert.equal(
      await savePersistedFmState({ ...baseState, nextFixture: 'vs RecoveryAfterAbort' }),
      true,
    );
    assert.equal(
      hydratedPutCount,
      3,
      'next write after failed forced tx must rewrite FM27_HYDRATED_SAVE_KEY',
    );
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R907: runIndexedDbWriteWithQuotaRetry and savePersistedFmState evict and retry on W3C onerror (tx.error=null, event.target.error) and commit-level tx.onabort, while failing fast on non-quota errors', async () => {
  const makeError = (name: string) => {
    const err = new Error(name);
    err.name = name;
    return err;
  };

  for (const mode of ['w3c_onerror', 'commit_onabort', 'non_quota_onerror'] as const) {
    const cacheEntries = new Map<string, { key: string; cachedAt: string; payload: string }>([
      ['old_save', { key: 'old_save', cachedAt: '2026-01-01T00:00:00.000Z', payload: 'x' }],
    ]);
    let writeAttempts = 0;
    let evictionDeletes = 0;

    const fakeCacheDb = {
      objectStoreNames: { contains: (name: string) => name === SAVE_CACHE_STORE },
      transaction: () => {
        const tx: Record<string, unknown> = {
          error: null,
          objectStore: () => ({
            indexNames: { contains: () => false },
            openCursor: () => {
              const req: Record<string, unknown> = {};
              const items = Array.from(cacheEntries.entries());
              let idx = 0;
              const step = () => {
                if (idx < items.length) {
                  const [k, v] = items[idx++];
                  req.result = { key: k, value: v, continue: () => queueMicrotask(step) };
                } else {
                  req.result = null;
                }
                if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
              };
              queueMicrotask(step);
              return req;
            },
            delete: (key: string) => {
              evictionDeletes += 1;
              cacheEntries.delete(key);
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
              });
            },
          }),
        };
        return tx;
      },
    } as unknown as IDBDatabase;

    const ok = await runIndexedDbWriteWithQuotaRetry(
      () => {
        writeAttempts += 1;
        const tx: Record<string, unknown> = { error: null };
        queueMicrotask(() => {
          if (writeAttempts === 1) {
            const err = makeError(
              mode === 'non_quota_onerror' ? 'ConstraintError' : 'QuotaExceededError',
            );
            if (mode === 'commit_onabort') {
              tx.error = err;
              if (typeof tx.onabort === 'function') {
                (tx.onabort as (ev: { target: unknown }) => void)({ target: tx });
              }
            } else {
              tx.error = null;
              if (typeof tx.onerror === 'function') {
                (tx.onerror as (ev: { target: { error: Error } }) => void)({
                  target: { error: err },
                });
              }
              tx.error = err;
              if (typeof tx.onabort === 'function') {
                (tx.onabort as (ev: { target: unknown }) => void)({ target: tx });
              }
            }
            return;
          }
          if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
        });
        return tx as unknown as IDBTransaction;
      },
      { saveCacheDb: fakeCacheDb },
    );

    if (mode === 'non_quota_onerror') {
      assert.equal(ok, false);
      assert.equal(writeAttempts, 1, 'non-quota error must fail fast without retrying');
      assert.equal(evictionDeletes, 0, 'non-quota error must not evict cached saves');
    } else {
      assert.equal(ok, true, `${mode} must recover after cache eviction`);
      assert.equal(writeAttempts, 2, `${mode} must retry once after cache eviction`);
      assert.equal(evictionDeletes, 1, `${mode} must evict cached save before retry`);
    }
  }

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  try {
    for (const mode of ['w3c_onerror', 'commit_onabort'] as const) {
      const idbMap = new Map<string, unknown>();
      const localMap = new Map<string, string>();
      let writeAttempts = 0;
      let evictionCalls = 0;

      setSaveCacheDbLoaderForTests(async () => ({
        MAX_CACHED_SAVES: 5,
        evictOldestCachedSavesForQuota: async () => {
          evictionCalls += 1;
          return 1;
        },
        runWithSaveCacheDb: async (op) => op({} as IDBDatabase),
      }));

      (globalThis as unknown as { window: unknown }).window = {
        localStorage: {
          getItem: (k: string) => localMap.get(k) ?? null,
          setItem: (k: string, v: string) => localMap.set(k, v),
          removeItem: (k: string) => localMap.delete(k),
        },
        indexedDB: {
          open: () => {
            const req: Record<string, unknown> = {
              result: {
                objectStoreNames: { contains: () => true },
                close: () => {},
                transaction: (_stores: string | string[], txMode = 'readonly') => {
                  const tx: Record<string, unknown> = {
                    error: null,
                    objectStore: () => ({
                      get: (key: string) => {
                        const getReq: Record<string, unknown> = {};
                        queueMicrotask(() => {
                          getReq.result = idbMap.get(key);
                          if (typeof getReq.onsuccess === 'function') {
                            (getReq.onsuccess as () => void)();
                          }
                        });
                        return getReq;
                      },
                      put: (val: unknown, key: string) => {
                        if (key !== FM27_STORAGE_KEY || txMode !== 'readwrite') return;
                        writeAttempts += 1;
                        queueMicrotask(() => {
                          if (writeAttempts === 1) {
                            const err = makeError('QuotaExceededError');
                            if (mode === 'commit_onabort') {
                              tx.error = err;
                              if (typeof tx.onabort === 'function') {
                                (tx.onabort as (ev: { target: unknown }) => void)({ target: tx });
                              }
                            } else {
                              tx.error = null;
                              if (typeof tx.onerror === 'function') {
                                (tx.onerror as (ev: { target: { error: Error } }) => void)({
                                  target: { error: err },
                                });
                              }
                              tx.error = err;
                              if (typeof tx.onabort === 'function') {
                                (tx.onabort as (ev: { target: unknown }) => void)({ target: tx });
                              }
                            }
                            return;
                          }
                          idbMap.set(key, val);
                          if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                        });
                      },
                      delete: () => {},
                    }),
                  };
                  return tx;
                },
              },
            };
            queueMicrotask(() => {
              if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
            });
            return req;
          },
        },
      };

      const saved = await savePersistedFmState({
        saveDate: '2026-12-28',
        nextFixture: 'vs Quota FC',
        leagueStandingSub: '1st',
        wageSpend: '£10k',
        balance: '£1m',
        players: [{ id: 'p-q', name: 'Quota Striker' }] as never,
        matches: [],
        staff: [],
        recruitmentCases: [],
        shortlists: [],
        hydratedFmSave: null,
      });
      assert.equal(saved, true);
      assert.equal(evictionCalls, 1, `fmStorage ${mode} must evict cached saves`);
      assert.equal(writeAttempts, 2, `fmStorage ${mode} must retry once after eviction`);
      assert.ok(idbMap.get(FM27_STORAGE_KEY), `fmStorage ${mode} must persist state on retry`);
    }
  } finally {
    setSaveCacheDbLoaderForTests(null);
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R907: IndexedDbConnectionManager.getCachedDb clears on evict, onclose, onversionchange, and factory reset, and clearPersistedFmState cancels superseded flushOnUnload writes', async () => {
  let closeCalls = 0;
  let lastDb: { close: () => void; onclose?: () => void; onversionchange?: () => void } | null =
    null;
  let activeFactory: IDBFactory | null = {
    open: () => {
      const db: { close: () => void; onclose?: () => void; onversionchange?: () => void } = {
        close: () => {
          closeCalls += 1;
        },
      };
      lastDb = db;
      const req: Record<string, unknown> = { result: db };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  let resetCount = 0;
  const conn = createIndexedDbConnectionManager({
    dbName: 'test_cached_db',
    version: 1,
    getFactory: () => activeFactory,
    onUpgradeNeeded: () => {},
    onFactoryReset: () => {
      resetCount += 1;
    },
  });

  assert.equal(conn.getCachedDb(), null);
  const db1 = await conn.open();
  assert.equal(conn.getCachedDb(), db1);

  conn.evict();
  assert.equal(conn.getCachedDb(), null);

  const db2 = await conn.open();
  assert.equal(conn.getCachedDb(), db2);
  lastDb!.onclose?.();
  assert.equal(conn.getCachedDb(), null);

  const db3 = await conn.open();
  assert.equal(conn.getCachedDb(), db3);
  lastDb!.onversionchange?.();
  assert.equal(conn.getCachedDb(), null);
  assert.equal(closeCalls, 1);

  const db4 = await conn.open();
  assert.equal(conn.getCachedDb(), db4);
  activeFactory = { ...activeFactory } as IDBFactory;
  assert.equal(conn.getCachedDb(), null);
  assert.ok(resetCount >= 2);

  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  try {
    const localMap = new Map<string, string>();
    const idbMap = new Map<string, unknown>();
    let releaseTx: (() => void) | null = null;
    (globalThis as unknown as { window: unknown }).window = {
      localStorage: {
        getItem: (k: string) => localMap.get(k) ?? null,
        setItem: (k: string, v: string) => localMap.set(k, v),
        removeItem: (k: string) => localMap.delete(k),
      },
      indexedDB: {
        open: () => {
          const req: Record<string, unknown> = {
            result: {
              objectStoreNames: { contains: () => true },
              close: () => {},
              transaction: (_stores: string | string[], mode = 'readonly') => {
                const tx: Record<string, unknown> = {
                  objectStore: () => ({
                    get: (key: string) => {
                      const getReq: Record<string, unknown> = {};
                      queueMicrotask(() => {
                        getReq.result = idbMap.get(key);
                        if (typeof getReq.onsuccess === 'function') {
                          (getReq.onsuccess as () => void)();
                        }
                      });
                      return getReq;
                    },
                    put: (val: unknown, key: string) => {
                      if (
                        mode === 'readwrite' &&
                        key === FM27_STORAGE_KEY &&
                        !releaseTx &&
                        idbMap.size > 0
                      ) {
                        releaseTx = () => {
                          idbMap.set(key, val);
                          if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                        };
                        return;
                      }
                      idbMap.set(key, val);
                      queueMicrotask(() => {
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    },
                    delete: (key: string) => {
                      idbMap.delete(key);
                      queueMicrotask(() => {
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    },
                    clear: () => {
                      idbMap.clear();
                      queueMicrotask(() => {
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    },
                  }),
                };
                return tx;
              },
            },
          };
          queueMicrotask(() => {
            if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
          });
          return req;
        },
      },
    };

    assert.equal(
      await savePersistedFmState({
        saveDate: '2026-12-28',
        nextFixture: 'vs Warm FC',
        leagueStandingSub: '1st',
        wageSpend: '£10k',
        balance: '£1m',
        players: [{ id: 'p-1', name: 'Warm' }] as never,
        matches: [],
        staff: [],
        recruitmentCases: [],
        shortlists: [],
        hydratedFmSave: null,
      }),
      true,
    );

    const unloadPromise = savePersistedFmState(
      {
        saveDate: '2026-12-28',
        nextFixture: 'vs Unload FC',
        leagueStandingSub: '1st',
        wageSpend: '£10k',
        balance: '£1m',
        players: [{ id: 'p-2', name: 'Unload' }] as never,
        matches: [],
        staff: [],
        recruitmentCases: [],
        shortlists: [],
        hydratedFmSave: { clubName: 'Zelzate' } as never,
      },
      { flushOnUnload: true },
    );
    assert.ok(releaseTx, 'flushOnUnload must start readwrite tx synchronously');
    const clearPromise = clearPersistedFmState();
    (releaseTx as () => void)();
    const [unloadResult] = await Promise.all([unloadPromise, clearPromise]);
    assert.equal(unloadResult, false, 'clearPersistedFmState must cancel superseded flushOnUnload');
    assert.equal(localMap.has(FM27_STORAGE_KEY), false);
    assert.equal(idbMap.size, 0);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R922: flushOnUnload guards IndexedDB atomically across IndexedDB-only commits, quota-frozen stale-tab newer_revision conflicts, and true dual-store storage_cleared', async () => {
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;

  const makeState = (
    nextFixture: string,
    hydratedFmSave: FmHubPersistedState['hydratedFmSave'] = null,
  ): Omit<FmHubPersistedState, 'version' | 'lastSyncedAt'> => ({
    saveDate: '2026-12-29',
    nextFixture,
    leagueStandingSub: '1st',
    wageSpend: '£10k',
    balance: '£1m',
    players: [{ id: 'p-1', name: 'Guard Tester' }] as never,
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave,
  });

  const installMockEnv = (opts: {
    localMap: Map<string, string>;
    idbMap: Map<string, unknown>;
    blockLocalWrites?: boolean;
  }) => {
    let openCalls = 0;
    let readwriteTxCount = 0;
    let idbPutCalls = 0;
    (globalThis as unknown as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => opts.localMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          if (opts.blockLocalWrites) {
            const err = new Error('QuotaExceededError');
            err.name = 'QuotaExceededError';
            throw err;
          }
          opts.localMap.set(k, v);
        },
        removeItem: (k: string) => opts.localMap.delete(k),
      },
      indexedDB: {
        open: () => {
          openCalls += 1;
          const req: Record<string, unknown> = {
            result: {
              objectStoreNames: { contains: () => true },
              close: () => {},
              transaction: (_storeNames?: string | string[], mode = 'readonly') => {
                if (mode === 'readwrite') readwriteTxCount += 1;
                const staged: Array<{ op: 'put' | 'delete'; key: string; val?: unknown }> = [];
                const tx: Record<string, unknown> = {
                  objectStore: () => ({
                    get: (key: string) => {
                      const getReq: Record<string, unknown> = {};
                      queueMicrotask(() => {
                        getReq.result = opts.idbMap.get(key);
                        if (typeof getReq.onsuccess === 'function') {
                          (getReq.onsuccess as () => void)();
                        }
                      });
                      return getReq;
                    },
                    put: (val: unknown, key: string) => {
                      idbPutCalls += 1;
                      staged.push({ op: 'put', key, val });
                      if (staged.length === 1) {
                        queueMicrotask(() => {
                          for (const item of staged) {
                            if (item.op === 'put') opts.idbMap.set(item.key, item.val);
                            else opts.idbMap.delete(item.key);
                          }
                          if (typeof tx.oncomplete === 'function') {
                            (tx.oncomplete as () => void)();
                          }
                        });
                      }
                    },
                    delete: (key: string) => {
                      staged.push({ op: 'delete', key });
                    },
                  }),
                };
                return tx;
              },
            },
          };
          queueMicrotask(() => {
            if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
          });
          return req;
        },
      },
    };
    return {
      getOpenCalls: () => openCalls,
      getReadwriteTxCount: () => readwriteTxCount,
      getIdbPutCalls: () => idbPutCalls,
    };
  };

  try {
    // 1. IndexedDB-only flushOnUnload (localStorage empty & quota-blocked, IDB at rev 3) commits rev 4 without false storage_cleared.
    const idbOnlyLocal = new Map<string, string>();
    const idbOnlyStore = new Map<string, unknown>([
      [
        FM27_STORAGE_KEY,
        {
          ...makeState('vs Rev 3'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: '2026-12-29T09:00:00.000Z',
          syncRevision: 3,
        },
      ],
    ]);
    const env1 = installMockEnv({
      localMap: idbOnlyLocal,
      idbMap: idbOnlyStore,
      blockLocalWrites: true,
    });
    // Warm cached IDB handle via cold-start load.
    assert.equal((await loadPersistedFmStateFromIndexedDb())?.syncRevision, 3);
    assert.equal(env1.getOpenCalls(), 1);

    const conflicts1: Array<{ reason: string; storedRevision: number }> = [];
    const committed1: number[] = [];
    const txBefore1 = env1.getReadwriteTxCount();
    const savePromise1 = savePersistedFmState(makeState('vs IDB Only Unload Edit'), {
      expectedRevision: 3,
      flushOnUnload: true,
      onConflict: (c) => conflicts1.push({ reason: c.reason, storedRevision: c.storedRevision }),
      onRevisionCommitted: (rev) => committed1.push(rev),
    });
    assert.equal(
      env1.getReadwriteTxCount(),
      txBefore1 + 1,
      'flushOnUnload must open readwrite IDB transaction synchronously on cached handle',
    );
    assert.equal(await savePromise1, true);
    assert.equal(env1.getOpenCalls(), 1, 'flushOnUnload must reuse cached IDB handle');
    assert.deepEqual(conflicts1, []);
    assert.deepEqual(committed1, [4]);
    const saved1 = idbOnlyStore.get(FM27_STORAGE_KEY) as FmHubPersistedState;
    assert.equal(saved1.syncRevision, 4);
    assert.equal(saved1.nextFixture, 'vs IDB Only Unload Edit');

    // 2. Stale-tab flushOnUnload under quota-frozen localStorage (local rev 1, IDB rev 5) detects newer_revision and preserves IDB rev 5.
    const frozenLocal = new Map<string, string>([
      [
        FM27_STORAGE_KEY,
        JSON.stringify({
          ...makeState('vs Frozen Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: '2026-12-29T08:00:00.000Z',
          syncRevision: 1,
        }),
      ],
    ]);
    const newerIdbStore = new Map<string, unknown>([
      [
        FM27_STORAGE_KEY,
        {
          ...makeState('vs Newer Tab Rev 5'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: '2026-12-29T12:00:00.000Z',
          syncRevision: 5,
        },
      ],
    ]);
    const env2 = installMockEnv({
      localMap: frozenLocal,
      idbMap: newerIdbStore,
      blockLocalWrites: true,
    });
    await loadPersistedFmStateFromIndexedDb();
    const putsBefore2 = env2.getIdbPutCalls();
    const conflicts2: Array<{
      reason: string;
      expectedRevision: number;
      storedRevision: number;
      storedSyncedAt: string | null;
    }> = [];
    const committed2: number[] = [];
    const saved2 = await savePersistedFmState(makeState('vs Stale Tab Edit'), {
      expectedRevision: 1,
      flushOnUnload: true,
      onConflict: (c) => conflicts2.push(c),
      onRevisionCommitted: (rev) => committed2.push(rev),
    });
    assert.equal(saved2, false);
    assert.equal(env2.getIdbPutCalls(), putsBefore2, 'stale unload must skip store.put');
    assert.deepEqual(committed2, []);
    assert.deepEqual(conflicts2, [
      {
        reason: 'newer_revision',
        expectedRevision: 1,
        storedRevision: 5,
        storedSyncedAt: '2026-12-29T12:00:00.000Z',
      },
    ]);
    const intactIdb = newerIdbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState;
    assert.equal(intactIdb.syncRevision, 5);
    assert.equal(intactIdb.nextFixture, 'vs Newer Tab Rev 5');

    // Hydrated flushOnUnload conflict must also refuse to fall back to writable localStorage.
    const writableLocalForHydrated = new Map<string, string>([
      [
        FM27_STORAGE_KEY,
        JSON.stringify({
          ...makeState('vs Frozen Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: '2026-12-29T08:00:00.000Z',
          syncRevision: 1,
        }),
      ],
    ]);
    installMockEnv({
      localMap: writableLocalForHydrated,
      idbMap: newerIdbStore,
      blockLocalWrites: false,
    });
    const hydratedConflicts: string[] = [];
    const hydratedSaved = await savePersistedFmState(
      makeState('vs Stale Hydrated Unload', { clubName: 'Zelzate' } as never),
      {
        expectedRevision: 1,
        flushOnUnload: true,
        onConflict: (c) => hydratedConflicts.push(c.reason),
      },
    );
    assert.equal(hydratedSaved, false);
    assert.deepEqual(hydratedConflicts, ['newer_revision']);
    assert.equal(
      (JSON.parse(writableLocalForHydrated.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState)
        .syncRevision,
      1,
      'hydrated flushOnUnload conflict must not overwrite localStorage via fallback',
    );

    // 3. True dual-store storage_cleared on flushOnUnload (both localStorage and IDB empty, expectedRevision > 0).
    const clearedLocal = new Map<string, string>();
    const clearedIdb = new Map<string, unknown>();
    const env3 = installMockEnv({
      localMap: clearedLocal,
      idbMap: clearedIdb,
      blockLocalWrites: false,
    });
    await loadPersistedFmStateFromIndexedDb();
    const putsBefore3 = env3.getIdbPutCalls();
    const conflicts3: Array<{
      reason: string;
      expectedRevision: number;
      storedRevision: number;
      storedSyncedAt: string | null;
    }> = [];
    const committed3: number[] = [];
    const saved3 = await savePersistedFmState(makeState('vs Cleared Dual Store'), {
      expectedRevision: 3,
      flushOnUnload: true,
      onConflict: (c) => conflicts3.push(c),
      onRevisionCommitted: (rev) => committed3.push(rev),
    });
    assert.equal(saved3, false);
    assert.equal(env3.getIdbPutCalls(), putsBefore3);
    assert.deepEqual(committed3, []);
    assert.deepEqual(conflicts3, [
      {
        reason: 'storage_cleared',
        expectedRevision: 3,
        storedRevision: 0,
        storedSyncedAt: null,
      },
    ]);
    assert.equal(
      clearedLocal.has(FM27_STORAGE_KEY),
      false,
      'dual-store storage_cleared must not write stale state back into localStorage',
    );
    assert.equal(clearedIdb.has(FM27_STORAGE_KEY), false);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('unload flush defers non-hydrated localStorage writes until atomic IndexedDB guard succeeds, skips local mutations on conflict, and falls back on non-conflict IDB failure', async () => {
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  const makeState = (nextFixture: string) => ({
    saveDate: '30/12/2026',
    nextFixture,
    leagueStandingSub: '#1',
    wageSpend: '£50K',
    balance: '£2.5M',
    players: [{ id: 'p1', name: 'Striker', position: 'ST', rating: 7.4 }] as never,
    matches: [],
    hydratedFmSave: null,
  });

  const installEnv = (opts: {
    localMap: Map<string, string>;
    idbMap: Map<string, unknown>;
    failIdbWrite?: boolean;
    eventLog?: string[];
  }) => {
    let readwriteTxCount = 0;
    const localStorage = {
      getItem: (k: string) => opts.localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === FM27_STORAGE_KEY) opts.eventLog?.push('local:setItem');
        opts.localMap.set(k, v);
      },
      removeItem: (k: string) => opts.localMap.delete(k),
      clear: () => opts.localMap.clear(),
    };
    const indexedDB = {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => {},
            close: () => {},
            transaction: (_stores?: string | string[], mode = 'readonly') => {
              if (mode === 'readwrite') readwriteTxCount += 1;
              const staged: Array<{ op: 'put' | 'delete'; key: string; val?: unknown }> = [];
              let scheduled = false;
              const tx: Record<string, unknown> = {
                error: null,
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = opts.idbMap.get(key);
                      if (typeof getReq.onsuccess === 'function') {
                        (getReq.onsuccess as () => void)();
                      }
                    });
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
                    if (key === FM27_STORAGE_KEY) opts.eventLog?.push('idb:put');
                    staged.push({ op: 'put', key, val });
                    if (!scheduled) {
                      scheduled = true;
                      queueMicrotask(() => {
                        if (opts.failIdbWrite) {
                          const err = new Error('UnknownError');
                          err.name = 'UnknownError';
                          tx.error = err;
                          if (typeof tx.onerror === 'function') {
                            (tx.onerror as (ev: { target: { error: Error } }) => void)({
                              target: { error: err },
                            });
                          }
                          return;
                        }
                        for (const item of staged) {
                          if (item.op === 'put') opts.idbMap.set(item.key, item.val);
                          else opts.idbMap.delete(item.key);
                        }
                        opts.eventLog?.push('idb:complete');
                        if (typeof tx.oncomplete === 'function') {
                          (tx.oncomplete as () => void)();
                        }
                      });
                    }
                  },
                  delete: (key: string) => {
                    staged.push({ op: 'delete', key });
                  },
                }),
              };
              return tx;
            },
          },
        };
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req;
      },
    };
    (globalThis as unknown as { window: unknown }).window = { localStorage, indexedDB };
    return {
      getReadwriteTxCount: () => readwriteTxCount,
    };
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // 1. Stale non-hydrated flushOnUnload with writable localStorage at rev 1 vs IndexedDB at rev 2.
    const origLocalTs = '2026-12-29T08:00:00.000Z';
    const newerIdbTs = '2026-12-29T12:00:00.000Z';
    const staleLocal = new Map<string, string>([
      [
        FM27_STORAGE_KEY,
        JSON.stringify({
          ...makeState('vs Original Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: origLocalTs,
          syncRevision: 1,
        }),
      ],
      [
        FM27_STORAGE_META_KEY,
        JSON.stringify({ revision: 1, syncedAt: origLocalTs, payloadBytes: 256 }),
      ],
    ]);
    const newerIdb = new Map<string, unknown>([
      [
        FM27_STORAGE_KEY,
        {
          ...makeState('vs Newer Tab Rev 2'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: newerIdbTs,
          syncRevision: 2,
        },
      ],
    ]);
    installEnv({ localMap: staleLocal, idbMap: newerIdb });
    await loadPersistedFmStateFromIndexedDb();

    const conflicts: Array<{ reason: string; storedRevision: number; expectedRevision: number }> =
      [];
    const localCommitted: number[] = [];
    const revCommitted: number[] = [];
    const staleResult = await savePersistedFmState(makeState('vs Stale Closing Tab'), {
      expectedRevision: 1,
      flushOnUnload: true,
      onConflict: (c) =>
        conflicts.push({
          reason: c.reason,
          storedRevision: c.storedRevision,
          expectedRevision: c.expectedRevision,
        }),
      onLocalRevisionCommitted: (rev) => localCommitted.push(rev),
      onRevisionCommitted: (rev) => revCommitted.push(rev),
    });

    assert.equal(staleResult, false);
    assert.deepEqual(conflicts, [
      { reason: 'newer_revision', storedRevision: 2, expectedRevision: 1 },
    ]);
    assert.deepEqual(
      localCommitted,
      [],
      'conflict-rejected unload must skip onLocalRevisionCommitted',
    );
    assert.deepEqual(revCommitted, [], 'conflict-rejected unload must skip onRevisionCommitted');

    const localAfter = JSON.parse(staleLocal.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState;
    const metaAfter = JSON.parse(staleLocal.get(FM27_STORAGE_META_KEY) || '{}') as {
      revision: number;
      syncedAt: string;
    };
    const idbAfter = newerIdb.get(FM27_STORAGE_KEY) as FmHubPersistedState;
    assert.equal(localAfter.syncRevision, 1, 'FM27_STORAGE_KEY must retain revision 1');
    assert.equal(
      localAfter.lastSyncedAt,
      origLocalTs,
      'FM27_STORAGE_KEY must retain original timestamp',
    );
    assert.equal(localAfter.nextFixture, 'vs Original Rev 1');
    assert.equal(metaAfter.revision, 1, 'FM27_STORAGE_META_KEY must retain revision 1');
    assert.equal(
      metaAfter.syncedAt,
      origLocalTs,
      'FM27_STORAGE_META_KEY must retain original timestamp',
    );
    assert.equal(idbAfter.syncRevision, 2);
    assert.equal(idbAfter.nextFixture, 'vs Newer Tab Rev 2');
    assert.equal(
      isIndexedDbSnapshotNewer(idbAfter, localAfter),
      true,
      'reload must select newer IndexedDB snapshot over untouched localStorage',
    );

    // 2. Non-conflicting non-hydrated flushOnUnload commits IndexedDB first, then localStorage.
    const cleanLocal = new Map<string, string>([
      [
        FM27_STORAGE_KEY,
        JSON.stringify({
          ...makeState('vs Base Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: origLocalTs,
          syncRevision: 1,
        }),
      ],
      [
        FM27_STORAGE_META_KEY,
        JSON.stringify({ revision: 1, syncedAt: origLocalTs, payloadBytes: 256 }),
      ],
    ]);
    const cleanIdb = new Map<string, unknown>([
      [
        FM27_STORAGE_KEY,
        {
          ...makeState('vs Base Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: origLocalTs,
          syncRevision: 1,
        },
      ],
    ]);
    const eventLog: string[] = [];
    const env2 = installEnv({ localMap: cleanLocal, idbMap: cleanIdb, eventLog });
    await loadPersistedFmStateFromIndexedDb();
    const txBefore = env2.getReadwriteTxCount();
    const savePromise = savePersistedFmState(makeState('vs Valid Unload Edit'), {
      expectedRevision: 1,
      flushOnUnload: true,
    });
    assert.equal(
      env2.getReadwriteTxCount(),
      txBefore + 1,
      'flushOnUnload must still open readwrite IDB transaction synchronously on cached handle',
    );
    assert.deepEqual(eventLog, [], 'localStorage must not be written before IDB guard completes');
    assert.equal(await savePromise, true);
    assert.deepEqual(eventLog, ['idb:put', 'idb:complete', 'local:setItem']);
    const committedLocal = JSON.parse(
      cleanLocal.get(FM27_STORAGE_KEY) || '{}',
    ) as FmHubPersistedState;
    const committedIdb = cleanIdb.get(FM27_STORAGE_KEY) as FmHubPersistedState;
    assert.equal(committedIdb.syncRevision, 2);
    assert.equal(committedLocal.syncRevision, 2);
    assert.equal(committedLocal.nextFixture, 'vs Valid Unload Edit');

    // 3. Non-conflicting flushOnUnload where IndexedDB fails without conflict falls back to localStorage.
    const fallbackLocal = new Map<string, string>([
      [
        FM27_STORAGE_KEY,
        JSON.stringify({
          ...makeState('vs Base Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: origLocalTs,
          syncRevision: 1,
        }),
      ],
    ]);
    const fallbackIdb = new Map<string, unknown>([
      [
        FM27_STORAGE_KEY,
        {
          ...makeState('vs Base Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: origLocalTs,
          syncRevision: 1,
        },
      ],
    ]);
    installEnv({ localMap: fallbackLocal, idbMap: fallbackIdb, failIdbWrite: true });
    await loadPersistedFmStateFromIndexedDb();
    const fallbackConflicts: string[] = [];
    const fallbackResult = await savePersistedFmState(makeState('vs IDB Error Fallback'), {
      expectedRevision: 1,
      flushOnUnload: true,
      onConflict: (c) => fallbackConflicts.push(c.reason),
    });
    assert.equal(fallbackResult, true);
    assert.deepEqual(fallbackConflicts, []);
    const fallbackLocalAfter = JSON.parse(
      fallbackLocal.get(FM27_STORAGE_KEY) || '{}',
    ) as FmHubPersistedState;
    assert.equal(fallbackLocalAfter.syncRevision, 2);
    assert.equal(fallbackLocalAfter.nextFixture, 'vs IDB Error Fallback');

    // 3b. R969: Non-hydrated flushOnUnload with cleared localStorage and non-conflict IDB failure
    // must emit storage_cleared and leave localStorage empty instead of resurrecting stale state.
    const clearedNonHydratedLocal = new Map<string, string>();
    const clearedNonHydratedIdb = new Map<string, unknown>([
      [
        FM27_STORAGE_KEY,
        {
          ...makeState('vs Base Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: origLocalTs,
          syncRevision: 1,
        },
      ],
    ]);
    installEnv({
      localMap: clearedNonHydratedLocal,
      idbMap: clearedNonHydratedIdb,
      failIdbWrite: true,
    });
    await loadPersistedFmStateFromIndexedDb();
    const clearedNonHydratedConflicts: Array<{
      reason: string;
      expectedRevision: number;
      storedRevision: number;
      storedSyncedAt: string | null;
    }> = [];
    const clearedNonHydratedLocalCommitted: number[] = [];
    const clearedNonHydratedRevCommitted: number[] = [];
    const clearedNonHydratedResult = await savePersistedFmState(
      makeState('vs Cleared NonHydrated Unload'),
      {
        expectedRevision: 1,
        flushOnUnload: true,
        onConflict: (c) => clearedNonHydratedConflicts.push(c),
        onLocalRevisionCommitted: (rev) => clearedNonHydratedLocalCommitted.push(rev),
        onRevisionCommitted: (rev) => clearedNonHydratedRevCommitted.push(rev),
      },
    );
    assert.equal(clearedNonHydratedResult, false);
    assert.deepEqual(clearedNonHydratedConflicts, [
      {
        reason: 'storage_cleared',
        expectedRevision: 1,
        storedRevision: 0,
        storedSyncedAt: null,
      },
    ]);
    assert.equal(
      clearedNonHydratedLocal.has(FM27_STORAGE_KEY),
      false,
      'non-hydrated unload fallback must not resurrect cleared localStorage on IDB failure',
    );
    assert.deepEqual(clearedNonHydratedLocalCommitted, []);
    assert.deepEqual(clearedNonHydratedRevCommitted, []);

    // 3c. R969: Hydrated flushOnUnload with cleared localStorage and non-conflict IDB failure
    // must emit storage_cleared and leave localStorage empty instead of writing hydrated fallback.
    const clearedHydratedLocal = new Map<string, string>();
    const clearedHydratedIdb = new Map<string, unknown>([
      [
        FM27_STORAGE_KEY,
        {
          ...makeState('vs Base Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: origLocalTs,
          syncRevision: 1,
        },
      ],
    ]);
    installEnv({
      localMap: clearedHydratedLocal,
      idbMap: clearedHydratedIdb,
      failIdbWrite: true,
    });
    await loadPersistedFmStateFromIndexedDb();
    const clearedHydratedConflicts: Array<{
      reason: string;
      expectedRevision: number;
      storedRevision: number;
      storedSyncedAt: string | null;
    }> = [];
    const clearedHydratedLocalCommitted: number[] = [];
    const clearedHydratedRevCommitted: number[] = [];
    const clearedHydratedResult = await savePersistedFmState(
      {
        ...makeState('vs Cleared Hydrated Unload'),
        hydratedFmSave: { clubName: 'Test FC', saveDate: '30/12/2026' } as never,
      },
      {
        expectedRevision: 1,
        flushOnUnload: true,
        onConflict: (c) => clearedHydratedConflicts.push(c),
        onLocalRevisionCommitted: (rev) => clearedHydratedLocalCommitted.push(rev),
        onRevisionCommitted: (rev) => clearedHydratedRevCommitted.push(rev),
      },
    );
    assert.equal(clearedHydratedResult, false);
    assert.deepEqual(clearedHydratedConflicts, [
      {
        reason: 'storage_cleared',
        expectedRevision: 1,
        storedRevision: 0,
        storedSyncedAt: null,
      },
    ]);
    assert.equal(
      clearedHydratedLocal.has(FM27_STORAGE_KEY),
      false,
      'hydrated unload fallback must not resurrect cleared localStorage on IDB failure',
    );
    assert.deepEqual(clearedHydratedLocalCommitted, []);
    assert.deepEqual(clearedHydratedRevCommitted, []);

    // 3d. R969: Same-tab clear superseding an in-flight unload save with cleared localStorage and IDB failure
    // must return false without writing localStorage or emitting storage_cleared.
    const sameTabClearedLocal = new Map<string, string>();
    const sameTabClearedIdb = new Map<string, unknown>([
      [
        FM27_STORAGE_KEY,
        {
          ...makeState('vs Base Rev 1'),
          version: 1,
          schemaVersion: 3,
          lastSyncedAt: origLocalTs,
          syncRevision: 1,
        },
      ],
    ]);
    installEnv({
      localMap: sameTabClearedLocal,
      idbMap: sameTabClearedIdb,
      failIdbWrite: true,
    });
    await loadPersistedFmStateFromIndexedDb();
    const sameTabClearedConflicts: string[] = [];
    const sameTabPending = savePersistedFmState(makeState('vs Superseded By Same-Tab Clear'), {
      expectedRevision: 1,
      flushOnUnload: true,
      onConflict: (c) => sameTabClearedConflicts.push(c.reason),
    });
    clearPersistedFmState();
    assert.equal(await sameTabPending, false);
    assert.deepEqual(sameTabClearedConflicts, []);
    assert.equal(sameTabClearedLocal.has(FM27_STORAGE_KEY), false);

    // 4. Forced flushOnUnload (force: true) keeps synchronous localStorage writes.
    const forcedEventLog: string[] = [];
    installEnv({
      localMap: new Map<string, string>(),
      idbMap: new Map<string, unknown>(),
      eventLog: forcedEventLog,
    });
    await loadPersistedFmStateFromIndexedDb();
    const forcedPromise = savePersistedFmState(makeState('vs Forced Unload'), {
      expectedRevision: 1,
      flushOnUnload: true,
      force: true,
    });
    assert.equal(
      forcedEventLog.includes('local:setItem'),
      true,
      'forced flushOnUnload must keep synchronous localStorage write',
    );
    assert.equal(
      forcedEventLog.includes('idb:complete'),
      false,
      'forced flushOnUnload must write localStorage before IDB completes',
    );
    assert.equal(await forcedPromise, true);
  } finally {
    console.warn = originalWarn;
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});

test('same-tab unload races reconcile in-flight commits in idbRevisionGuard (Window A) and abort superseded post-lookup writes (Window B)', async () => {
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  const makeState = (nextFixture: string, hydratedFmSave: unknown = null) => ({
    saveDate: '30/12/2026',
    nextFixture,
    leagueStandingSub: '#1',
    wageSpend: '£50K',
    balance: '£2.5M',
    players: [{ id: 'p1', name: 'Midfielder', position: 'MC', rating: 7.3 }] as never,
    matches: [],
    hydratedFmSave: hydratedFmSave as never,
  });

  const installControllableEnv = (localMap: Map<string, string>, idbMap: Map<string, unknown>) => {
    let pauseNextReadwriteCommit = false;
    let pauseNextReadonlyGet = false;
    let releaseReadwriteCommit: ((outcome: 'complete' | 'error') => void) | null = null;
    let releaseReadonlyGet: (() => void) | null = null;
    let onReadwritePaused: (() => void) | null = null;
    let onReadonlyPaused: (() => void) | null = null;

    const localStorage = {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => localMap.set(k, v),
      removeItem: (k: string) => localMap.delete(k),
      clear: () => localMap.clear(),
    };
    const indexedDB = {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => {},
            close: () => {},
            transaction: (_stores?: string | string[], mode = 'readonly') => {
              const staged: Array<{ op: 'put' | 'delete'; key: string; val?: unknown }> = [];
              let scheduled = false;
              const shouldPauseThisWrite = mode === 'readwrite' && pauseNextReadwriteCommit;
              if (shouldPauseThisWrite) pauseNextReadwriteCommit = false;
              const shouldPauseThisRead = mode === 'readonly' && pauseNextReadonlyGet;
              if (shouldPauseThisRead) pauseNextReadonlyGet = false;

              const tx: Record<string, unknown> = {
                error: null,
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    const deliver = () => {
                      getReq.result = idbMap.get(key);
                      if (typeof getReq.onsuccess === 'function') {
                        (getReq.onsuccess as () => void)();
                      }
                    };
                    if (shouldPauseThisRead) {
                      releaseReadonlyGet = deliver;
                      onReadonlyPaused?.();
                    } else {
                      queueMicrotask(deliver);
                    }
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
                    staged.push({ op: 'put', key, val });
                    if (!scheduled) {
                      scheduled = true;
                      const finishTx = (outcome: 'complete' | 'error') => {
                        if (outcome === 'error') {
                          const err = new Error('AbortError');
                          err.name = 'AbortError';
                          tx.error = err;
                          if (typeof tx.onerror === 'function') {
                            (tx.onerror as (ev: { target: { error: Error } }) => void)({
                              target: { error: err },
                            });
                          }
                          return;
                        }
                        for (const item of staged) {
                          if (item.op === 'put') idbMap.set(item.key, item.val);
                          else idbMap.delete(item.key);
                        }
                        if (typeof tx.oncomplete === 'function') {
                          (tx.oncomplete as () => void)();
                        }
                      };
                      if (shouldPauseThisWrite) {
                        releaseReadwriteCommit = finishTx;
                        onReadwritePaused?.();
                      } else {
                        queueMicrotask(() => finishTx('complete'));
                      }
                    }
                  },
                  delete: (key: string) => {
                    staged.push({ op: 'delete', key });
                  },
                }),
              };
              return tx;
            },
          },
        };
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req;
      },
    };
    (globalThis as unknown as { window: unknown }).window = { localStorage, indexedDB };
    return {
      pauseNextReadwrite: () => {
        pauseNextReadwriteCommit = true;
        return new Promise<void>((resolve) => {
          onReadwritePaused = () => {
            onReadwritePaused = null;
            resolve();
          };
        });
      },
      releaseReadwrite: (outcome: 'complete' | 'error') => {
        const fn = releaseReadwriteCommit;
        releaseReadwriteCommit = null;
        assert.ok(fn, 'expected paused readwrite transaction');
        fn(outcome);
      },
      pauseNextReadonly: () => {
        pauseNextReadonlyGet = true;
        return new Promise<void>((resolve) => {
          onReadonlyPaused = () => {
            onReadonlyPaused = null;
            resolve();
          };
        });
      },
      releaseReadonly: () => {
        const fn = releaseReadonlyGet;
        releaseReadonlyGet = null;
        assert.ok(fn, 'expected paused readonly get');
        fn();
      },
    };
  };

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const seedRecord = {
      ...makeState('vs Seed Rev 1'),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-29T08:00:00.000Z',
      syncRevision: 1,
    };
    const fakeHydrated = { clubName: 'Zelzate', recruitmentTargets: [] };

    // 1. Window A (happy path): hydrated W1 paused in IDB while flushOnUnload W2 runs -> W2 succeeds with zero conflicts and wins.
    const localA1 = new Map<string, string>([[FM27_STORAGE_KEY, JSON.stringify(seedRecord)]]);
    const idbA1 = new Map<string, unknown>([[FM27_STORAGE_KEY, { ...seedRecord }]]);
    const ctrlA1 = installControllableEnv(localA1, idbA1);
    await loadPersistedFmStateFromIndexedDb();

    const w1Paused = ctrlA1.pauseNextReadwrite();
    const w1Conflicts: string[] = [];
    const w1Promise = savePersistedFmState(makeState('vs Hydrated W1', fakeHydrated), {
      expectedRevision: 1,
      onConflict: (c) => w1Conflicts.push(c.reason),
    });
    await w1Paused;

    const w2Conflicts: string[] = [];
    const w2Promise = savePersistedFmState(makeState('vs Final Unload W2', fakeHydrated), {
      expectedRevision: 1,
      flushOnUnload: true,
      onConflict: (c) => w2Conflicts.push(c.reason),
    });

    ctrlA1.releaseReadwrite('complete');
    const [w1Ok, w2Ok] = await Promise.all([w1Promise, w2Promise]);
    assert.equal(w1Ok, true);
    assert.equal(w2Ok, true);
    assert.deepEqual(w1Conflicts, []);
    assert.deepEqual(
      w2Conflicts,
      [],
      'same-tab in-flight commit must not trigger false newer_revision',
    );

    const finalIdbA1 = idbA1.get(FM27_STORAGE_KEY) as FmHubPersistedState;
    const finalLocalA1 = JSON.parse(localA1.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState;
    assert.equal(finalIdbA1.syncRevision, 3);
    assert.equal(finalIdbA1.nextFixture, 'vs Final Unload W2');
    assert.equal(finalLocalA1.syncRevision, 3);
    assert.equal(finalLocalA1.nextFixture, 'vs Final Unload W2');

    // 2. Window A (failed W1 + external tab write at rev 2): W2 must report newer_revision and preserve external rev 2.
    const localA2 = new Map<string, string>([[FM27_STORAGE_KEY, JSON.stringify(seedRecord)]]);
    const idbA2 = new Map<string, unknown>([[FM27_STORAGE_KEY, { ...seedRecord }]]);
    const ctrlA2 = installControllableEnv(localA2, idbA2);
    await loadPersistedFmStateFromIndexedDb();

    const w1FailPaused = ctrlA2.pauseNextReadwrite();
    const w1FailPromise = savePersistedFmState(makeState('vs Failing W1', fakeHydrated), {
      expectedRevision: 1,
    });
    await w1FailPaused;

    const w2ExtConflicts: Array<{ reason: string; storedRevision: number }> = [];
    const w2ExtPromise = savePersistedFmState(makeState('vs Unload W2 After Fail'), {
      expectedRevision: 1,
      flushOnUnload: true,
      onConflict: (c) =>
        w2ExtConflicts.push({ reason: c.reason, storedRevision: c.storedRevision }),
    });

    // External tab commits rev 2 while W1 fails its IDB transaction.
    idbA2.set(FM27_STORAGE_KEY, {
      ...seedRecord,
      nextFixture: 'vs External Tab Rev 2',
      lastSyncedAt: '2026-12-29T12:00:00.000Z',
      syncRevision: 2,
    });
    ctrlA2.releaseReadwrite('error');
    const [w1FailOk, w2ExtOk] = await Promise.all([w1FailPromise, w2ExtPromise]);
    assert.equal(w1FailOk, false);
    assert.equal(w2ExtOk, false);
    assert.deepEqual(w2ExtConflicts, [{ reason: 'newer_revision', storedRevision: 2 }]);
    assert.equal(
      (idbA2.get(FM27_STORAGE_KEY) as FmHubPersistedState).nextFixture,
      'vs External Tab Rev 2',
      'external tab rev 2 must be preserved when failed W1 leaves committedRevision unset',
    );
    assert.equal(
      (JSON.parse(localA2.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState).syncRevision,
      1,
      'localStorage must stay untouched on conflict',
    );

    // 3. Window A (same-tab W1 commits rev 2 + external tab writes rev 3): same-tab N must not mask external N + 1.
    const localA3 = new Map<string, string>([[FM27_STORAGE_KEY, JSON.stringify(seedRecord)]]);
    const idbA3 = new Map<string, unknown>([[FM27_STORAGE_KEY, { ...seedRecord }]]);
    const ctrlA3 = installControllableEnv(localA3, idbA3);
    await loadPersistedFmStateFromIndexedDb();

    const w1MaskPaused = ctrlA3.pauseNextReadwrite();
    const w1MaskPromise = savePersistedFmState(makeState('vs W1 Rev 2', fakeHydrated), {
      expectedRevision: 1,
    });
    await w1MaskPaused;

    const w2MaskConflicts: Array<{ reason: string; storedRevision: number }> = [];
    const w2MaskPromise = savePersistedFmState(makeState('vs W2 Unload'), {
      expectedRevision: 1,
      flushOnUnload: true,
      onConflict: (c) =>
        w2MaskConflicts.push({ reason: c.reason, storedRevision: c.storedRevision }),
    });

    ctrlA3.releaseReadwrite('complete');
    // Immediately after W1 commits rev 2, external tab writes rev 3 before W2's getReq.onsuccess fires.
    idbA3.set(FM27_STORAGE_KEY, {
      ...seedRecord,
      nextFixture: 'vs External Tab Rev 3',
      lastSyncedAt: '2026-12-29T13:00:00.000Z',
      syncRevision: 3,
    });
    const [w1MaskOk, w2MaskOk] = await Promise.all([w1MaskPromise, w2MaskPromise]);
    assert.equal(w1MaskOk, true);
    assert.equal(w2MaskOk, false);
    assert.deepEqual(w2MaskConflicts, [{ reason: 'newer_revision', storedRevision: 3 }]);
    assert.equal(
      (idbA3.get(FM27_STORAGE_KEY) as FmHubPersistedState).nextFixture,
      'vs External Tab Rev 3',
    );

    // 4. Window B: normal W1 paused in readLatestStoredCampaignRevision while flushOnUnload W2 commits -> W1 exits cleanly without overwriting W2.
    const localB = new Map<string, string>([[FM27_STORAGE_KEY, JSON.stringify(seedRecord)]]);
    const idbB = new Map<string, unknown>([[FM27_STORAGE_KEY, { ...seedRecord }]]);
    const ctrlB = installControllableEnv(localB, idbB);
    await loadPersistedFmStateFromIndexedDb();

    const w1LookupPaused = ctrlB.pauseNextReadonly();
    const w1BConflicts: string[] = [];
    const w1BPromise = savePersistedFmState(makeState('vs Stale Resumed W1'), {
      expectedRevision: 1,
      onConflict: (c) => w1BConflicts.push(c.reason),
    });
    await w1LookupPaused;

    const w2BConflicts: string[] = [];
    const w2BOk = await savePersistedFmState(makeState('vs Winning Unload W2'), {
      expectedRevision: 1,
      flushOnUnload: true,
      onConflict: (c) => w2BConflicts.push(c.reason),
    });
    assert.equal(w2BOk, true);
    assert.deepEqual(w2BConflicts, []);

    // Release W1's stale revision lookup after W2 has already committed rev 2.
    ctrlB.releaseReadonly();
    const w1BOk = await w1BPromise;
    assert.equal(
      w1BOk,
      true,
      'same-generation superseded W1 must resolve with superseding W2 outcome',
    );
    assert.deepEqual(w1BConflicts, [], 'superseded W1 must not fire stale onConflict');

    const finalIdbB = idbB.get(FM27_STORAGE_KEY) as FmHubPersistedState;
    const finalLocalB = JSON.parse(localB.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState;
    assert.equal(finalIdbB.syncRevision, 2);
    assert.equal(finalIdbB.nextFixture, 'vs Winning Unload W2');
    assert.equal(finalLocalB.syncRevision, 2);
    assert.equal(finalLocalB.nextFixture, 'vs Winning Unload W2');
  } finally {
    console.warn = originalWarn;
    if (prevWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      (globalThis as unknown as { window?: unknown }).window = prevWindow;
    }
  }
});
