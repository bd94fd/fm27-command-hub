/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHRONICLE_CHAPTERS_STORE,
  SAVE_CACHE_DB_VERSION,
  SAVE_CACHE_STORE,
  SAVE_LIBRARY_INDEX_STORE,
  SAVE_LIBRARY_LAST_OPENED_INDEX,
  SNAPSHOT_HISTORY_STORE,
  evictOldestCachedSavesForQuota,
  openSaveCacheDb,
  putCachedSavePayloadByKey,
  selectCacheKeysToPrune,
} from './saveCacheDb';
import {
  buildFingerprintSaveCacheKey,
  clearAllSaveCache,
  deleteSaveLibraryEntry,
  getCachedDecodedSavePayload,
  listSaveLibraryEntries,
  loadCachedSaveByKey,
  putSaveLibraryEntry,
  touchSaveLibraryEntryOpened,
  type SaveLibraryEntry,
} from './saveCache';

interface MockStoreRecord {
  data: Map<string, unknown>;
  indexes: Set<string>;
}

function createMockIndexedDb(initialVersion: number) {
  const stores = new Map<string, MockStoreRecord>();
  const storeReads: string[] = [];

  if (initialVersion >= 1) {
    stores.set(SAVE_CACHE_STORE, {
      data: new Map([
        [
          'existing-v3-save',
          {
            key: 'existing-v3-save',
            payload: { meta: { clubName: 'Existing FC' } },
            savedAt: 1000,
          },
        ],
      ]),
      indexes: new Set(),
    });
  }
  if (initialVersion >= 2) {
    stores.set(SNAPSHOT_HISTORY_STORE, {
      data: new Map([['snap-1', { id: 'snap-1', clubName: 'Existing FC' }]]),
      indexes: new Set(),
    });
  }
  if (initialVersion >= 3) {
    stores.set(CHRONICLE_CHAPTERS_STORE, {
      data: new Map([['chap-1', { id: 'chap-1', title: 'Season 1' }]]),
      indexes: new Set(),
    });
  }
  if (initialVersion >= 4) {
    stores.set(SAVE_LIBRARY_INDEX_STORE, {
      data: new Map(),
      indexes: new Set([SAVE_LIBRARY_LAST_OPENED_INDEX]),
    });
  }

  let currentVersion = initialVersion;
  const prev = (globalThis as Record<string, unknown>).indexedDB;

  function makeRequest<T>(executor: () => T) {
    const req: {
      result?: T;
      error?: Error;
      onsuccess: ((event: Event) => void) | null;
      onerror: ((event: Event) => void) | null;
    } = {
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.onsuccess?.({ target: req } as unknown as Event);
      } catch (err) {
        req.error = err as Error;
        req.onerror?.({ target: req } as unknown as Event);
      }
    });
    return req;
  }

  function makeStoreProxy(name: string) {
    const store = stores.get(name);
    if (!store) throw new Error(`Missing object store ${name}`);
    return {
      createIndex(indexName: string) {
        store.indexes.add(indexName);
        return {};
      },
      get(key: string) {
        storeReads.push(name);
        return makeRequest(() => store.data.get(key));
      },
      getAll() {
        storeReads.push(name);
        return makeRequest(() => Array.from(store.data.values()));
      },
      put(value: Record<string, unknown>) {
        const key = String(value.key ?? value.id ?? '');
        return makeRequest(() => {
          store.data.set(key, value);
          return key;
        });
      },
      delete(key: string) {
        return makeRequest(() => {
          store.data.delete(key);
          return undefined;
        });
      },
      clear() {
        return makeRequest(() => {
          store.data.clear();
          return undefined;
        });
      },
      index(indexName: string) {
        if (!store.indexes.has(indexName)) {
          throw new Error(`Missing index ${indexName} on ${name}`);
        }
        return {
          getAll() {
            storeReads.push(`${name}:${indexName}`);
            return makeRequest(() => Array.from(store.data.values()));
          },
        };
      },
    };
  }

  function makeDb() {
    return {
      objectStoreNames: {
        contains(name: string) {
          return stores.has(name);
        },
      },
      createObjectStore(name: string) {
        const rec: MockStoreRecord = { data: new Map(), indexes: new Set() };
        stores.set(name, rec);
        return makeStoreProxy(name);
      },
      transaction(storeNames: string | string[]) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const tx: {
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
          error: Error | null;
          objectStore: (name: string) => ReturnType<typeof makeStoreProxy>;
        } = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          error: null,
          objectStore(name: string) {
            if (!names.includes(name)) {
              throw new Error(`Store ${name} not in transaction [${names.join(', ')}]`);
            }
            return makeStoreProxy(name);
          },
        };
        setTimeout(() => {
          tx.oncomplete?.();
        }, 0);
        return tx;
      },
      close() {},
    };
  }

  (globalThis as Record<string, unknown>).indexedDB = {
    open(_name: string, version?: number) {
      const req: {
        result?: ReturnType<typeof makeDb>;
        error?: Error;
        onupgradeneeded: ((event: Event) => void) | null;
        onsuccess: ((event: Event) => void) | null;
        onerror: ((event: Event) => void) | null;
      } = {
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        const db = makeDb();
        req.result = db;
        if (typeof version === 'number' && version > currentVersion) {
          currentVersion = version;
          req.onupgradeneeded?.({ target: req } as unknown as Event);
        }
        req.onsuccess?.({ target: req } as unknown as Event);
      });
      return req;
    },
  };

  return {
    stores,
    storeReads,
    restore() {
      if (prev === undefined) delete (globalThis as Record<string, unknown>).indexedDB;
      else (globalThis as Record<string, unknown>).indexedDB = prev;
    },
  };
}

function makeSampleEntry(overrides: Partial<SaveLibraryEntry> = {}): SaveLibraryEntry {
  return {
    id: 'save-arsenal',
    cacheKey: 'save-arsenal',
    clubName: 'Arsenal FC',
    divisionName: 'Premier League',
    inGameDate: '14 Mar 2027',
    saveFileName: 'arsenal_2027.fm',
    fileSizeBytes: 88_400_000,
    syncMode: 'full',
    lastOpenedAt: '2027-03-14T12:00:00.000Z',
    cachedAt: '2027-03-14T11:30:00.000Z',
    ...overrides,
  };
}

test('R604: IndexedDB v3 -> v4 upgrade creates save_library_index and preserves existing stores', async () => {
  assert.equal(SAVE_CACHE_DB_VERSION, 4);
  const mock = createMockIndexedDb(3);
  try {
    const db = await openSaveCacheDb();
    assert.ok(db, 'Expected IndexedDB to open cleanly');
    assert.equal(db.objectStoreNames.contains(SAVE_CACHE_STORE), true);
    assert.equal(db.objectStoreNames.contains(SNAPSHOT_HISTORY_STORE), true);
    assert.equal(db.objectStoreNames.contains(CHRONICLE_CHAPTERS_STORE), true);
    assert.equal(db.objectStoreNames.contains(SAVE_LIBRARY_INDEX_STORE), true);
    assert.equal(
      mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.indexes.has(SAVE_LIBRARY_LAST_OPENED_INDEX),
      true,
    );
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.data.has('existing-v3-save'), true);
    assert.equal(mock.stores.get(SNAPSHOT_HISTORY_STORE)?.data.has('snap-1'), true);
    assert.equal(mock.stores.get(CHRONICLE_CHAPTERS_STORE)?.data.has('chap-1'), true);
    db.close();
  } finally {
    mock.restore();
  }
});

test('R604: listSaveLibraryEntries reads only save_library_index (never parsed_saves) and sorts newest first', async () => {
  const mock = createMockIndexedDb(4);
  try {
    await putSaveLibraryEntry(
      makeSampleEntry({
        id: 'save-wrexham',
        cacheKey: 'save-wrexham',
        clubName: 'Wrexham AFC',
        divisionName: 'Championship',
        inGameDate: '02 Nov 2026',
        lastOpenedAt: '2026-11-02T09:00:00.000Z',
      }),
    );
    await putSaveLibraryEntry(
      makeSampleEntry({
        id: 'save-arsenal',
        cacheKey: 'save-arsenal',
        clubName: 'Arsenal FC',
        divisionName: 'Premier League',
        inGameDate: '14 Mar 2027',
        lastOpenedAt: '2027-03-14T15:00:00.000Z',
      }),
    );

    mock.storeReads.length = 0;
    const entries = await listSaveLibraryEntries();

    assert.equal(entries.length, 2);
    assert.equal(entries[0].clubName, 'Arsenal FC');
    assert.equal(entries[1].clubName, 'Wrexham AFC');
    // Must NEVER touch parsed_saves when listing metadata
    assert.equal(
      mock.storeReads.some((storeName) => storeName.startsWith(SAVE_CACHE_STORE)),
      false,
      'listSaveLibraryEntries must not read parsed_saves',
    );
    // Zero raw CA/PA fields stored in index entries
    const serialized = JSON.stringify(entries);
    assert.equal(/\b(ca|pa|currentAbility|potentialAbility)\b/i.test(serialized), false);
  } finally {
    mock.restore();
  }
});

test('R604: loadCachedSaveByKey returns full payload, updates lastOpenedAt, and rejects partial checkpoints', async () => {
  const mock = createMockIndexedDb(4);
  try {
    const entry = makeSampleEntry({
      id: 'save-como',
      cacheKey: 'save-como',
      clubName: 'Como 1907',
      divisionName: 'Serie A',
      lastOpenedAt: '2026-09-01T10:00:00.000Z',
    });
    await putSaveLibraryEntry(entry);
    await putCachedSavePayloadByKey('save-como', {
      meta: { clubName: 'Como 1907', gameDate: '18 Oct 2026' },
      players: [{ name: 'Nico Paz' }],
    });

    const loaded = await loadCachedSaveByKey<{ meta: { clubName: string } }>('save-como');
    assert.ok(loaded);
    assert.equal(loaded.meta.clubName, 'Como 1907');

    const updated = await listSaveLibraryEntries();
    assert.equal(updated.length, 1);
    assert.notEqual(updated[0].lastOpenedAt, '2026-09-01T10:00:00.000Z');

    // Partial decode checkpoints must never be returned as valid library saves
    await putCachedSavePayloadByKey('save-partial', {
      checkpointStage: 'stage_1_squad',
      meta: { clubName: 'Partial FC' },
      players: [],
    });
    const partialLoaded = await loadCachedSaveByKey('save-partial');
    assert.equal(partialLoaded, null);

    // touchSaveLibraryEntryOpened updates timestamp cleanly
    await touchSaveLibraryEntryOpened('save-como', '2027-04-01T08:00:00.000Z');
    const touched = await listSaveLibraryEntries();
    assert.equal(touched[0].lastOpenedAt, '2027-04-01T08:00:00.000Z');
  } finally {
    mock.restore();
  }
});

test('R604: deleteSaveLibraryEntry removes only the targeted save from both stores without clearing other saves', async () => {
  const mock = createMockIndexedDb(4);
  try {
    await putCachedSavePayloadByKey('save-a', { meta: { clubName: 'Club A' }, players: [] });
    await putSaveLibraryEntry(
      makeSampleEntry({ id: 'save-a', cacheKey: 'save-a', clubName: 'Club A' }),
    );

    await putCachedSavePayloadByKey('save-b', { meta: { clubName: 'Club B' }, players: [] });
    await putSaveLibraryEntry(
      makeSampleEntry({ id: 'save-b', cacheKey: 'save-b', clubName: 'Club B' }),
    );

    const deleted = await deleteSaveLibraryEntry('save-a');
    assert.equal(deleted, true);

    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.data.has('save-a'), false);
    assert.equal(mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.data.has('save-a'), false);
    // Club B must remain intact in both parsed_saves and save_library_index
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.data.has('save-b'), true);
    assert.equal(mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.data.has('save-b'), true);

    const remaining = await listSaveLibraryEntries();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].cacheKey, 'save-b');
  } finally {
    mock.restore();
  }
});

test('R604: selectCacheKeysToPrune, evictOldestCachedSavesForQuota, and clearAllSaveCache stay in sync with save_library_index', async () => {
  // 1. selectCacheKeysToPrune returns libraryKeysToDelete matching evicted parsed_saves
  const prunePlan = selectCacheKeysToPrune(
    [
      { key: 'save-1', cachedAt: '2027-01-01T00:00:00.000Z' },
      { key: 'save-2', cachedAt: '2027-01-02T00:00:00.000Z' },
      { key: 'save-3', cachedAt: '2027-01-03T00:00:00.000Z' },
      { key: 'journey_brief_v2::abc', cachedAt: '2026-12-01T00:00:00.000Z' },
    ],
    'save-3',
    2,
    5,
  );
  assert.deepEqual(prunePlan.storeKeysToDelete, ['save-1']);
  assert.deepEqual(prunePlan.libraryKeysToDelete, ['save-1']);

  // 2. evictOldestCachedSavesForQuota removes evicted non-briefing keys from save_library_index
  const mock = createMockIndexedDb(4);
  try {
    // Clear pre-seeded v3 entry so we have deterministic keys
    mock.stores.get(SAVE_CACHE_STORE)?.data.clear();
    mock.stores.get(SAVE_CACHE_STORE)?.data.set('old-save', {
      key: 'old-save',
      payload: { meta: { clubName: 'Old FC' } },
      cachedAt: '2027-01-01T00:00:00.000Z',
    });
    mock.stores.get(SAVE_CACHE_STORE)?.data.set('new-save', {
      key: 'new-save',
      payload: { meta: { clubName: 'New FC' } },
      cachedAt: '2027-02-01T00:00:00.000Z',
    });
    await putSaveLibraryEntry(
      makeSampleEntry({ id: 'old-save', cacheKey: 'old-save', clubName: 'Old FC' }),
    );
    await putSaveLibraryEntry(
      makeSampleEntry({ id: 'new-save', cacheKey: 'new-save', clubName: 'New FC' }),
    );

    const db = await openSaveCacheDb();
    assert.ok(db);
    const evicted = await evictOldestCachedSavesForQuota(db, 'new-save', 1);
    db.close();
    assert.equal(evicted, 1);
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.data.has('old-save'), false);
    assert.equal(mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.data.has('old-save'), false);
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.data.has('new-save'), true);
    assert.equal(mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.data.has('new-save'), true);

    // 3. clearAllSaveCache clears save_library_index too
    await clearAllSaveCache();
    assert.equal(mock.stores.get(SAVE_CACHE_STORE)?.data.size, 0);
    assert.equal(mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.data.size, 0);
  } finally {
    mock.restore();
  }
});

test('R653: selectCacheKeysToPrune protects activeKey and preserves careers with newer lastOpenedAt', () => {
  const prunePlan = selectCacheKeysToPrune(
    [
      {
        key: 'save-1',
        cachedAt: '2027-01-01T00:00:00.000Z',
        lastOpenedAt: '2027-05-01T00:00:00.000Z',
      },
      {
        key: 'save-2',
        cachedAt: '2027-01-02T00:00:00.000Z',
        lastOpenedAt: '2027-01-02T00:00:00.000Z',
      },
      {
        key: 'save-3',
        cachedAt: '2027-01-03T00:00:00.000Z',
        lastOpenedAt: '2027-01-03T00:00:00.000Z',
      },
    ],
    'save-2',
    2,
    5,
  );
  // save-2 is activeKey (protected), save-1 was recently opened (effective recency 2027-05-01),
  // so save-3 (oldest effective recency among non-active) is evicted.
  assert.deepEqual(prunePlan.storeKeysToDelete, ['save-3']);
  assert.deepEqual(prunePlan.libraryKeysToDelete, ['save-3']);
});

test('R653: putCachedSavePayloadByKey and evictOldestCachedSavesForQuota retain recently opened careers', async () => {
  const mock = createMockIndexedDb(4);
  try {
    const cacheStore = mock.stores.get(SAVE_CACHE_STORE)?.data;
    assert.ok(cacheStore);
    cacheStore.clear();

    // Seed 5 cached saves where save-1 has the oldest cachedAt but newest lastOpenedAt
    for (let i = 1; i <= 5; i += 1) {
      const key = `save-${i}`;
      const cachedAt = `2027-01-0${i}T00:00:00.000Z`;
      const lastOpenedAt = i === 1 ? '2027-06-01T00:00:00.000Z' : cachedAt;
      cacheStore.set(key, {
        key,
        payload: { meta: { clubName: `Club ${i}` } },
        cachedAt,
      });
      await putSaveLibraryEntry(
        makeSampleEntry({
          id: key,
          cacheKey: key,
          clubName: `Club ${i}`,
          cachedAt,
          lastOpenedAt,
        }),
      );
    }

    // Adding save-6 must evict save-2 (LRU), keeping save-1 in both stores
    const saved = await putCachedSavePayloadByKey('save-6', { meta: { clubName: 'Club 6' } });
    assert.equal(saved, true);
    assert.equal(cacheStore.has('save-1'), true);
    assert.equal(mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.data.has('save-1'), true);
    assert.equal(cacheStore.has('save-2'), false);
    assert.equal(mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.data.has('save-2'), false);
    assert.equal(cacheStore.has('save-6'), true);

    // Quota eviction must also skip recently opened save-1 and evict save-3 (next LRU)
    const db = await openSaveCacheDb();
    assert.ok(db);
    const evicted = await evictOldestCachedSavesForQuota(db, 'save-6', 1);
    db.close();
    assert.equal(evicted, 1);
    assert.equal(cacheStore.has('save-1'), true);
    assert.equal(cacheStore.has('save-3'), false);
    assert.equal(mock.stores.get(SAVE_LIBRARY_INDEX_STORE)?.data.has('save-3'), false);
  } finally {
    mock.restore();
  }
});

test('R653: getCachedDecodedSavePayload refreshes lastOpenedAt in save_library_index', async () => {
  const mock = createMockIndexedDb(4);
  try {
    const cacheKey = buildFingerprintSaveCacheKey('fp-r653', 'club_and_division', false);
    mock.stores.get(SAVE_CACHE_STORE)?.data.set(cacheKey, {
      key: cacheKey,
      payload: { meta: { clubName: 'KVV Zelzate' } },
      cachedAt: '2027-01-01T00:00:00.000Z',
    });
    const initialOpened = '2027-01-01T00:00:00.000Z';
    await putSaveLibraryEntry(
      makeSampleEntry({
        id: cacheKey,
        cacheKey,
        clubName: 'KVV Zelzate',
        cachedAt: initialOpened,
        lastOpenedAt: initialOpened,
      }),
    );

    const payload = await getCachedDecodedSavePayload<{ meta: { clubName: string } }>(
      'fp-r653',
      'club_and_division',
      false,
    );
    assert.equal(payload?.meta.clubName, 'KVV Zelzate');

    // Allow the fire-and-forget touchSaveLibraryEntryOpened transaction to settle
    await new Promise((resolve) => setTimeout(resolve, 15));
    const entries = await listSaveLibraryEntries();
    const updated = entries.find((entry) => entry.cacheKey === cacheKey);
    assert.ok(updated);
    assert.notEqual(updated.lastOpenedAt, initialOpened);
  } finally {
    mock.restore();
  }
});

test('R668: deleteSaveLibraryEntry returns false for blank keys or when IndexedDB is unavailable', async () => {
  const prevIndexedDb = (globalThis as Record<string, unknown>).indexedDB;
  try {
    assert.equal(await deleteSaveLibraryEntry('   '), false);
    Reflect.deleteProperty(globalThis, 'indexedDB');
    assert.equal(await deleteSaveLibraryEntry('save-arsenal'), false);
  } finally {
    if (prevIndexedDb !== undefined) {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: prevIndexedDb,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('listSaveLibraryEntries and touchSaveLibraryEntryOpened handle malformed index rows with missing or non-string fields without throwing or hanging', async () => {
  const mock = createMockIndexedDb(4);
  try {
    const libraryStore = mock.stores.get(SAVE_LIBRARY_INDEX_STORE)!.data;
    libraryStore.set('corrupt-non-strings', {
      id: 123,
      cacheKey: 'corrupt-non-strings',
      clubName: 'KVV Zelzate',
      saveFileName: null,
      lastOpenedAt: 999,
      cachedAt: undefined,
    });
    libraryStore.set('invalid-missing-club', {
      cacheKey: 'invalid-missing-club',
      clubName: null,
    });
    libraryStore.set(
      'valid-entry',
      makeSampleEntry({
        id: 'valid-entry',
        cacheKey: 'valid-entry',
        clubName: 'Arsenal FC',
        lastOpenedAt: '2027-06-01T12:00:00.000Z',
        cachedAt: '2027-06-01T12:00:00.000Z',
      }),
    );

    const entries = await listSaveLibraryEntries();
    assert.equal(entries.length, 2);
    const repaired = entries.find((e) => e.cacheKey === 'corrupt-non-strings');
    assert.ok(repaired);
    assert.equal(repaired.id, 'corrupt-non-strings');
    assert.equal(repaired.saveFileName, 'save.fm');
    assert.equal(typeof repaired.lastOpenedAt, 'string');
    assert.equal(typeof repaired.cachedAt, 'string');

    // touchSaveLibraryEntryOpened also normalizes and updates a malformed row cleanly
    const touched = await touchSaveLibraryEntryOpened(
      'corrupt-non-strings',
      '2027-07-01T00:00:00.000Z',
    );
    assert.equal(touched, true);
    const afterTouch = await listSaveLibraryEntries();
    assert.equal(afterTouch[0].cacheKey, 'corrupt-non-strings');
    assert.equal(afterTouch[0].lastOpenedAt, '2027-07-01T00:00:00.000Z');
  } finally {
    mock.restore();
  }
});
