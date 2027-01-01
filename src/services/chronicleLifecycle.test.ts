/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap: R424 — End-to-end lifecycle tests for IndexedDB `chronicle_chapters`:
 * bulk replace + quota-eviction retry + rollback, `clearAllSaveCache` /
 * `clearAllBrowserStorage` cleanup, backup export/parse/commit round-trip,
 * legacy backup compatibility, cross-store rollback on Chronicle write failure,
 * and Demo Mode session-scoped Chronicle adapter isolation.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHRONICLE_CHAPTERS_CLUB_INDEX,
  CHRONICLE_CHAPTERS_STORE,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  clearAllSaveCache,
  createSaveHistoryPoint,
  listAllChronicleChapters,
  listChronicleChapters,
  listSaveHistoryPoints,
  putChronicleChapter,
  putSaveHistoryPoint,
  replaceSaveHistoryAndChronicleChapters,
  type ChronicleChapter,
} from './saveCache.ts';
import {
  buildFmStateBackupJson,
  commitFmStateBackup,
  exportFmStateBackupJson,
  normalizeChronicleChapters,
  parseFmStateBackupJson,
} from './fmBackup.ts';
import {
  FM27_STORAGE_KEY,
  FM27_TRACKED_TARGETS_KEY,
  loadPersistedFmState,
  loadTrackedScoutTargets,
  savePersistedFmState,
  saveTrackedScoutTargets,
  type FmHubPersistedState,
} from './fmStorage.ts';
import { COMPANION_STORE_REGISTRY } from './companionStores.ts';
import { clearAllBrowserStorage } from '../hooks/clearAllDataRuntime.ts';
import { createChronicleStorageAdapter } from './chronicleStorage.ts';
import { createMemoryStorage } from '../utils/browserStorage.ts';

function makeChapter(overrides: Partial<ChronicleChapter> = {}): ChronicleChapter {
  return {
    id: 'ch-1',
    clubScope: 'ajax',
    title: 'The Youth Reset',
    kicker: '2026/27 · Rebuild',
    pullQuote: 'Kids won the derby.',
    body: 'Promoted four academy graduates into the senior XI.',
    startDate: '01/08/2026',
    endDate: '18/05/2027',
    sortOrder: 0,
    createdAt: '2026-08-01T10:00:00.000Z',
    updatedAt: '2027-05-18T10:00:00.000Z',
    ...overrides,
  };
}

function makeBaseState(clubName: string): FmHubPersistedState {
  return {
    version: 1,
    lastSyncedAt: '2027-05-18T12:00:00.000Z',
    saveDate: '18/05/2027',
    nextFixture: 'PSV',
    leagueStandingSub: '#1',
    wageSpend: '£950K',
    balance: '£42.0M',
    clubName,
    players: [],
    matches: [],
    hydratedFmSave: null,
  };
}

interface MockDbOptions {
  failChronicleWritesRemaining?: number;
  failChronicleErrorName?: string;
}

function installChronicleLifecycleEnv(options: MockDbOptions = {}) {
  const stores = new Map<string, Map<string, unknown>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
    ['persisted_state', new Map()],
  ]);
  const localMap = new Map<string, string>();
  let chronicleFailuresLeft = options.failChronicleWritesRemaining ?? 0;
  const failErrorName = options.failChronicleErrorName ?? 'QuotaExceededError';
  let idbOpenCount = 0;

  const mockLocalStorage = {
    getItem: (key: string) => localMap.get(key) ?? null,
    setItem: (key: string, val: string) => {
      localMap.set(key, String(val));
    },
    removeItem: (key: string) => {
      localMap.delete(key);
    },
    clear: () => {
      localMap.clear();
    },
    key: (index: number) => Array.from(localMap.keys())[index] ?? null,
    get length() {
      return localMap.size;
    },
  };

  function makeReq<T>(fn: () => T): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    };
    queueMicrotask(() => {
      try {
        req.result = fn();
        req.onsuccess?.({ target: req } as unknown as Event);
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.({ target: req } as unknown as Event);
      }
    });
    return req as unknown as IDBRequest<T>;
  }

  function makeStore(name: string, failThisTx: { value: boolean; err: DOMException | null }) {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name)!;
    return {
      indexNames: { contains: () => true },
      createIndex: () => ({}),
      get: (k: string) => makeReq(() => structuredClone(map.get(String(k)))),
      getAll: () => makeReq(() => [...map.values()].map((v) => structuredClone(v))),
      getAllKeys: () => makeReq(() => [...map.keys()]),
      count: () => makeReq(() => map.size),
      put: (val: unknown, key?: string) =>
        makeReq(() => {
          if (name === CHRONICLE_CHAPTERS_STORE && chronicleFailuresLeft > 0) {
            chronicleFailuresLeft -= 1;
            const err = new Error(
              `${failErrorName} during chronicle write`,
            ) as unknown as DOMException;
            (err as { name: string }).name = failErrorName;
            failThisTx.value = true;
            failThisTx.err = err;
            return undefined;
          }
          const rec = val as Record<string, unknown>;
          const k = String(key ?? rec?.id ?? rec?.cacheKey ?? rec?.key ?? '');
          map.set(k, structuredClone(val));
          return k;
        }),
      delete: (k: string) =>
        makeReq(() => {
          map.delete(String(k));
          return undefined;
        }),
      clear: () =>
        makeReq(() => {
          map.clear();
          return undefined;
        }),
      index: (idx: string) => ({
        getAll: (query?: string) =>
          makeReq(() => {
            const all = [...map.values()].map((v) => structuredClone(v));
            if (idx === CHRONICLE_CHAPTERS_CLUB_INDEX && typeof query === 'string') {
              return all.filter((v) => (v as ChronicleChapter).clubScope === query);
            }
            return all;
          }),
      }),
    };
  }

  const mockIndexedDb = {
    open: () => {
      idbOpenCount += 1;
      const db = {
        objectStoreNames: { contains: (n: string) => stores.has(n) },
        createObjectStore: (n: string) => {
          if (!stores.has(n)) stores.set(n, new Map());
          return makeStore(n, { value: false, err: null });
        },
        transaction: (storeNames: string | string[]) => {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          const snapshots = new Map<string, Map<string, unknown>>();
          for (const n of names) {
            const existing = stores.get(n);
            if (existing) {
              snapshots.set(n, new Map(existing));
            }
          }
          const failThisTx = { value: false, err: null as DOMException | null };
          const tx = {
            error: null as DOMException | null,
            oncomplete: null as ((ev: Event) => void) | null,
            onerror: null as ((ev: Event) => void) | null,
            onabort: null as ((ev: Event) => void) | null,
            objectStore: (n: string) => makeStore(n, failThisTx),
          };
          setTimeout(() => {
            if (failThisTx.value) {
              for (const [n, snap] of snapshots.entries()) {
                stores.set(n, snap);
              }
              tx.error = failThisTx.err;
              tx.onerror?.({ target: tx } as unknown as Event);
            } else {
              tx.oncomplete?.({ target: tx } as unknown as Event);
            }
          }, 0);
          return tx;
        },
        close: () => {},
      };
      const req = {
        result: db as unknown as IDBDatabase,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onblocked: null as ((ev: Event) => void) | null,
      };
      queueMicrotask(() => req.onsuccess?.({ target: req } as unknown as Event));
      return req;
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIdb = (globalThis as { indexedDB?: unknown }).indexedDB;
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockLocalStorage, indexedDB: mockIndexedDb },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    value: mockIndexedDb,
    configurable: true,
    writable: true,
  });

  return {
    stores,
    localMap,
    setChronicleFailuresRemaining: (count: number) => {
      chronicleFailuresLeft = count;
    },
    getIdbOpenCount: () => idbOpenCount,
    restore: () => {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          value: prevWindow,
          configurable: true,
          writable: true,
        });
      }
      if (prevIdb === undefined) {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      } else {
        Object.defineProperty(globalThis, 'indexedDB', {
          value: prevIdb,
          configurable: true,
          writable: true,
        });
      }
    },
  };
}

test('R424: listAllChronicleChapters & replaceSaveHistoryAndChronicleChapters support quota eviction retry and prior-state rollback', async () => {
  const env = installChronicleLifecycleEnv();
  try {
    const ch1 = makeChapter({ id: 'ch-a2', clubScope: 'Ajax', sortOrder: 1, title: 'Title Race' });
    const ch2 = makeChapter({ id: 'ch-a1', clubScope: 'Ajax', sortOrder: 0, title: 'Rebuild' });
    const ch3 = makeChapter({ id: 'ch-p1', clubScope: 'PSV', sortOrder: 0, title: 'Eindhoven' });
    assert.equal(await putChronicleChapter(ch1), true);
    assert.equal(await putChronicleChapter(ch2), true);
    assert.equal(await putChronicleChapter(ch3), true);

    const all = await listAllChronicleChapters();
    assert.deepEqual(
      all.map((c) => `${c.clubScope}:${c.id}`),
      ['ajax:ch-a1', 'ajax:ch-a2', 'psv:ch-p1'],
    );

    // Seed an evictable cached save and trigger 1-shot QuotaExceededError recovery
    env.stores.get(SAVE_CACHE_STORE)!.set('old_save.fm::01_01_2027', {
      key: 'old_save.fm::01_01_2027',
      cachedAt: '2027-01-01T00:00:00.000Z',
      payload: { huge: true },
    });
    env.setChronicleFailuresRemaining(1);
    const replacement = [makeChapter({ id: 'ch-new', clubScope: 'Ajax', title: 'New Era' })];
    assert.equal(await replaceSaveHistoryAndChronicleChapters([], replacement), true);
    assert.equal(env.stores.get(SAVE_CACHE_STORE)!.size, 0, 'Cached save evicted on quota error');
    assert.deepEqual(
      (await listAllChronicleChapters()).map((c) => c.id),
      ['ch-new'],
    );

    // Persistent failure rolls back to prior chapters ('ch-new')
    env.setChronicleFailuresRemaining(1);
    const failed = await replaceSaveHistoryAndChronicleChapters(
      [],
      [makeChapter({ id: 'ch-broken', clubScope: 'Ajax', title: 'Should Roll Back' })],
    );
    assert.equal(failed, false);
    assert.deepEqual(
      (await listAllChronicleChapters()).map((c) => c.id),
      ['ch-new'],
    );
  } finally {
    env.restore();
  }
});

test('R424: clearAllSaveCache and clearAllBrowserStorage wipe parsed_saves, snapshot_history, and chronicle_chapters to zero entries', async () => {
  const env = installChronicleLifecycleEnv();
  try {
    env.stores.get(SAVE_CACHE_STORE)!.set('ajax.fm::18_05_2027', {
      key: 'ajax.fm::18_05_2027',
      cachedAt: '2027-05-18T00:00:00.000Z',
      payload: {},
    });
    assert.equal(
      await putSaveHistoryPoint(
        createSaveHistoryPoint({
          saveName: 'ajax.fm',
          inGameDate: '18/05/2027',
          clubName: 'Ajax',
          players: [],
        }),
      ),
      true,
    );
    assert.equal(await putChronicleChapter(makeChapter({ id: 'ch-wipe-1' })), true);

    assert.equal(await clearAllSaveCache(), true);
    assert.equal(env.stores.get(SAVE_CACHE_STORE)!.size, 0);
    assert.equal(env.stores.get(SNAPSHOT_HISTORY_STORE)!.size, 0);
    assert.equal(env.stores.get(CHRONICLE_CHAPTERS_STORE)!.size, 0);

    // Re-seed and verify clearAllBrowserStorage clears all three IndexedDB stores too
    env.stores.get(SAVE_CACHE_STORE)!.set('ajax2.fm::19_05_2027', {
      key: 'ajax2.fm::19_05_2027',
      cachedAt: '2027-05-19T00:00:00.000Z',
      payload: {},
    });
    assert.equal(
      await putSaveHistoryPoint(
        createSaveHistoryPoint({
          saveName: 'ajax2.fm',
          inGameDate: '19/05/2027',
          clubName: 'Ajax',
          players: [],
        }),
      ),
      true,
    );
    assert.equal(await putChronicleChapter(makeChapter({ id: 'ch-wipe-2' })), true);

    await clearAllBrowserStorage();
    assert.equal(env.stores.get(SAVE_CACHE_STORE)!.size, 0);
    assert.equal(env.stores.get(SNAPSHOT_HISTORY_STORE)!.size, 0);
    assert.equal(env.stores.get(CHRONICLE_CHAPTERS_STORE)!.size, 0);
  } finally {
    env.restore();
  }
});

test('R424: backup export/restore round-trip preserves Chronicle chapters & order, and legacy backups clear existing chapters', async () => {
  const env = installChronicleLifecycleEnv();
  try {
    await savePersistedFmState(makeBaseState('Ajax'), { force: true });
    const ch1 = makeChapter({ id: 'ch-1', clubScope: 'Ajax', sortOrder: 0, title: 'Chapter One' });
    const ch2 = makeChapter({ id: 'ch-2', clubScope: 'Ajax', sortOrder: 1, title: 'Chapter Two' });
    assert.equal(await putChronicleChapter(ch2), true);
    assert.equal(await putChronicleChapter(ch1), true);

    const exportedJson = await exportFmStateBackupJson();
    assert.ok(exportedJson);
    const parsed = parseFmStateBackupJson(exportedJson);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error('Expected backup parse to succeed');
    assert.equal(parsed.backup.chronicleChapters?.length, 2);

    // Wipe profile to simulate clean device, then restore
    await clearAllBrowserStorage();
    assert.equal((await listAllChronicleChapters()).length, 0);

    const committed = await commitFmStateBackup(parsed.backup);
    assert.equal(committed.ok, true);
    assert.equal(committed.persisted, true);

    const restored = await listChronicleChapters('Ajax');
    assert.equal(restored.length, 2);
    assert.deepEqual(
      restored.map((c) => ({ id: c.id, title: c.title, sortOrder: c.sortOrder })),
      [
        { id: 'ch-1', title: 'Chapter One', sortOrder: 0 },
        { id: 'ch-2', title: 'Chapter Two', sortOrder: 1 },
      ],
    );

    // Legacy backup omitting chronicleChapters clears existing chapters on restore
    const legacyJson = JSON.stringify({
      ...makeBaseState('Legacy FC'),
      backupFormatVersion: 2,
      trackedScoutTargets: [],
      saveHistory: [],
    });
    const legacyParsed = parseFmStateBackupJson(legacyJson);
    assert.equal(legacyParsed.ok, true);
    if (!legacyParsed.ok) throw new Error('Expected legacy backup parse to succeed');
    assert.deepEqual(legacyParsed.backup.chronicleChapters, []);

    const legacyCommitted = await commitFmStateBackup(legacyParsed.backup);
    assert.equal(legacyCommitted.ok, true);
    assert.equal((await listAllChronicleChapters()).length, 0);

    // Pure normalizer drops malformed rows and deduplicates by id
    const normalized = normalizeChronicleChapters([
      null,
      { id: '' },
      { id: 'dup', clubScope: 'AC Milan', title: 'Old', sortOrder: 2 },
      { id: 'dup', clubScope: 'AC Milan', title: 'Latest', sortOrder: 0 },
    ]);
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0]?.clubScope, 'ac_milan');
    assert.equal(normalized[0]?.title, 'Latest');
  } finally {
    env.restore();
  }
});

test('R424: simulated Chronicle write failure during commitFmStateBackup rolls back core state, targets, companions, saveHistory, and chronicle_chapters', async () => {
  const env = installChronicleLifecycleEnv();
  try {
    // Seed existing campaign across all stores
    await savePersistedFmState(makeBaseState('Existing FC'), { force: true });
    saveTrackedScoutTargets([
      {
        uid: 9001,
        name: 'Old Target',
        age: 21,
        nationality: 'Netherlands',
        primaryPosition: 'CM',
        currentClub: 'Feyenoord',
        isFreeAgent: false,
        contractExpiryMonths: 18,
        demandedWageEur: 12_000,
        attributes: {},
      },
    ]);
    const companionKey = COMPANION_STORE_REGISTRY[0]!.storageKey;
    env.localMap.set(companionKey, JSON.stringify({ seeded: 'existing-companion' }));
    const oldHistory = createSaveHistoryPoint({
      saveName: 'existing.fm',
      inGameDate: '01/08/2026',
      clubName: 'Existing FC',
      players: [],
    });
    assert.equal(await putSaveHistoryPoint(oldHistory), true);
    const oldChapter = makeChapter({
      id: 'ch-old',
      clubScope: 'Existing FC',
      title: 'Original Chapter',
    });
    assert.equal(await putChronicleChapter(oldChapter), true);

    // Build incoming backup with new state, history, and chronicle chapters
    const incomingHistory = createSaveHistoryPoint({
      saveName: 'incoming.fm',
      inGameDate: '18/05/2027',
      clubName: 'Incoming FC',
      players: [],
    });
    const incomingJson = buildFmStateBackupJson(makeBaseState('Incoming FC'), {
      trackedScoutTargets: [
        {
          uid: 9002,
          name: 'New Target',
          age: 22,
          nationality: 'Netherlands',
          primaryPosition: 'ST',
          currentClub: 'AZ',
          isFreeAgent: false,
          contractExpiryMonths: 24,
          demandedWageEur: 15_000,
          attributes: {},
        },
      ],
      saveHistory: [incomingHistory],
      chronicleChapters: [
        makeChapter({ id: 'ch-incoming', clubScope: 'Incoming FC', title: 'Incoming Chapter' }),
      ],
      companionStores: {},
    });
    const parsed = parseFmStateBackupJson(incomingJson);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error('Expected incoming backup parse to succeed');

    // Force chronicle write failure (non-evictable because no cached saves exist)
    env.setChronicleFailuresRemaining(1);
    const result = await commitFmStateBackup(parsed.backup);
    assert.equal(result.ok, false);
    assert.equal(result.persisted, false);
    assert.equal(result.error, 'storage_write_failed');

    // Verify full cross-store rollback
    assert.equal(loadPersistedFmState()?.clubName, 'Existing FC');
    assert.equal(env.localMap.get(FM27_STORAGE_KEY)?.includes('Existing FC'), true);
    assert.deepEqual(
      loadTrackedScoutTargets().map((t) => t.name),
      ['Old Target'],
    );
    assert.equal(env.localMap.get(FM27_TRACKED_TARGETS_KEY)?.includes('Old Target'), true);
    assert.equal(env.localMap.get(companionKey), JSON.stringify({ seeded: 'existing-companion' }));
    assert.deepEqual(
      (await listSaveHistoryPoints()).map((p) => p.clubName),
      ['Existing FC'],
    );
    assert.deepEqual(
      (await listAllChronicleChapters()).map((c) => c.id),
      ['ch-old'],
    );
  } finally {
    env.restore();
  }
});

test('R424: createChronicleStorageAdapter isolates Demo Mode in memory without touching IndexedDB or localStorage', async () => {
  const env = installChronicleLifecycleEnv();
  try {
    // Seed real IndexedDB chapter
    assert.equal(
      await putChronicleChapter(makeChapter({ id: 'real-ch', clubScope: 'Ajax' })),
      true,
    );
    const openCountAfterSeed = env.getIdbOpenCount();

    const memoryStorage = createMemoryStorage();
    const demoAdapter1 = createChronicleStorageAdapter({
      isDemoMode: true,
      storage: memoryStorage,
      sessionResetNonce: 1,
    });

    // Real IndexedDB chapters must never be exposed in Demo Mode
    assert.deepEqual(await demoAdapter1.listChapters('Ajax'), []);
    assert.deepEqual(await demoAdapter1.listHistoryPoints(), []);

    // Demo CRUD stays in memory
    const demoCh1 = makeChapter({ id: 'demo-1', clubScope: 'Ajax', sortOrder: 0, title: 'Demo 1' });
    const demoCh2 = makeChapter({ id: 'demo-2', clubScope: 'Ajax', sortOrder: 1, title: 'Demo 2' });
    assert.equal(await demoAdapter1.putChapter(demoCh1), true);
    assert.equal(await demoAdapter1.putChapter(demoCh2), true);
    assert.equal(await demoAdapter1.saveChaptersOrder('Ajax', ['demo-2', 'demo-1']), true);
    assert.deepEqual(
      (await demoAdapter1.listChapters('Ajax')).map((c) => c.id),
      ['demo-2', 'demo-1'],
    );

    // Zero IndexedDB opens and zero localStorage writes during Demo Mode
    assert.equal(env.getIdbOpenCount(), openCountAfterSeed);
    assert.equal(env.localMap.size, 0);

    // Changing sessionResetNonce clears Demo Mode chapters cleanly
    const demoAdapter2 = createChronicleStorageAdapter({
      isDemoMode: true,
      storage: memoryStorage,
      sessionResetNonce: 2,
    });
    assert.deepEqual(await demoAdapter2.listChapters('Ajax'), []);

    // Real IndexedDB still holds only the untouched real chapter
    assert.deepEqual(
      (await listAllChronicleChapters()).map((c) => c.id),
      ['real-ch'],
    );
  } finally {
    env.restore();
  }
});

test('R883: ChronicleStorageAdapter.listAllChapters lists all clubs in real IndexedDB and Demo Mode with strict isolation', async () => {
  const env = installChronicleLifecycleEnv();
  try {
    const realAdapter = createChronicleStorageAdapter({
      isDemoMode: false,
      storage: null,
      sessionResetNonce: 0,
    });
    assert.equal(
      await realAdapter.putChapter(
        makeChapter({ id: 'wrexham-1', clubScope: 'Wrexham AFC', sortOrder: 0 }),
      ),
      true,
    );
    assert.equal(
      await realAdapter.putChapter(
        makeChapter({ id: 'coventry-1', clubScope: 'Coventry City', sortOrder: 0 }),
      ),
      true,
    );
    const allReal = await realAdapter.listAllChapters();
    assert.deepEqual(
      allReal.map((c) => c.id),
      ['coventry-1', 'wrexham-1'],
    );
    const wrexhamReal = await realAdapter.listChapters('Wrexham AFC');
    assert.deepEqual(
      wrexhamReal.map((c) => c.id),
      ['wrexham-1'],
    );
    assert.equal(await realAdapter.saveChaptersOrder('Wrexham AFC', ['wrexham-1']), true);
    assert.equal(await realAdapter.deleteChapter('coventry-1'), true);
    assert.equal(await realAdapter.clearChapters('Wrexham AFC'), true);
    assert.deepEqual(await realAdapter.listHistoryPoints(), []);

    const openCountBeforeDemo = env.getIdbOpenCount();
    const memoryStorage = createMemoryStorage();
    const demoAdapter = createChronicleStorageAdapter({
      isDemoMode: true,
      storage: memoryStorage,
      sessionResetNonce: 7,
    });
    assert.deepEqual(await demoAdapter.listAllChapters(), []);
    assert.equal(
      await demoAdapter.putChapter(
        makeChapter({ id: 'demo-b', clubScope: 'Club B', sortOrder: 0 }),
      ),
      true,
    );
    assert.equal(
      await demoAdapter.putChapter(
        makeChapter({ id: 'demo-a', clubScope: 'Club A', sortOrder: 0 }),
      ),
      true,
    );
    const allDemo = await demoAdapter.listAllChapters();
    assert.deepEqual(
      allDemo.map((c) => c.id),
      ['demo-a', 'demo-b'],
    );
    // Zero IndexedDB or localStorage touches from Demo Mode listAllChapters
    assert.equal(env.getIdbOpenCount(), openCountBeforeDemo);
    assert.equal(env.localMap.size, 0);
  } finally {
    env.restore();
  }
});

test('R958: Demo Mode ChronicleStorageAdapter covers update, sort tie-breaking, partial/empty reorder, delete, and scoped/full clear', async () => {
  const memoryStorage = createMemoryStorage();
  const demoAdapter = createChronicleStorageAdapter({
    isDemoMode: true,
    storage: memoryStorage,
    sessionResetNonce: 11,
  });

  // Reordering an empty club is a safe no-op
  assert.equal(await demoAdapter.saveChaptersOrder('Ajax', ['missing-id']), true);

  // Equal sortOrder chapters tie-break by createdAt; blank updatedAt is auto-filled
  assert.equal(
    await demoAdapter.putChapter(
      makeChapter({
        id: 'ajax-late',
        clubScope: 'Ajax',
        sortOrder: 0,
        createdAt: '2026-09-01T10:00:00.000Z',
        updatedAt: '',
      }),
    ),
    true,
  );
  assert.equal(
    await demoAdapter.putChapter(
      makeChapter({
        id: 'ajax-early',
        clubScope: 'Ajax',
        sortOrder: 0,
        createdAt: '2026-08-01T10:00:00.000Z',
      }),
    ),
    true,
  );
  assert.equal(
    await demoAdapter.putChapter(
      makeChapter({
        id: 'psv-1',
        clubScope: 'PSV',
        sortOrder: 0,
      }),
    ),
    true,
  );

  // Update existing chapter in place
  assert.equal(
    await demoAdapter.putChapter(
      makeChapter({
        id: 'ajax-early',
        clubScope: 'Ajax',
        title: 'Updated Early',
        sortOrder: 0,
        createdAt: '2026-08-01T10:00:00.000Z',
      }),
    ),
    true,
  );

  const ajaxBefore = await demoAdapter.listChapters('Ajax');
  assert.deepEqual(
    ajaxBefore.map((c) => ({ id: c.id, title: c.title })),
    [
      { id: 'ajax-early', title: 'Updated Early' },
      { id: 'ajax-late', title: 'The Youth Reset' },
    ],
  );
  assert.ok(ajaxBefore[1]?.updatedAt, 'blank updatedAt should be defaulted');

  // Partial orderedIds places omitted club chapters after listed ones without touching other clubs
  assert.equal(await demoAdapter.saveChaptersOrder('Ajax', ['ajax-late']), true);
  assert.deepEqual(
    (await demoAdapter.listChapters('Ajax')).map((c) => c.id),
    ['ajax-late', 'ajax-early'],
  );
  assert.deepEqual(
    (await demoAdapter.listChapters('PSV')).map((c) => c.id),
    ['psv-1'],
  );

  // Delete single chapter
  assert.equal(await demoAdapter.deleteChapter('ajax-late'), true);
  assert.deepEqual(
    (await demoAdapter.listChapters('Ajax')).map((c) => c.id),
    ['ajax-early'],
  );

  // Scoped clear removes only Ajax while preserving PSV
  assert.equal(await demoAdapter.clearChapters('Ajax'), true);
  assert.deepEqual(await demoAdapter.listChapters('Ajax'), []);
  assert.deepEqual(
    (await demoAdapter.listChapters('PSV')).map((c) => c.id),
    ['psv-1'],
  );

  // Unscoped clear removes all remaining chapters
  assert.equal(await demoAdapter.clearChapters(), true);
  assert.deepEqual(await demoAdapter.listAllChapters(), []);
});
