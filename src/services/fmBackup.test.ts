import assert from 'node:assert/strict';
import test from 'node:test';
import { BACKUP_FORMAT_VERSION, commitFmStateBackup } from './fmBackup';
import { resetCrossTabSyncForTests } from './crossTabSync';
import { CURRENT_SCHEMA_VERSION, FM27_STORAGE_KEY } from './fmStorage';
import {
  CHRONICLE_CHAPTERS_STORE,
  SAVE_CACHE_DB_NAME,
  SNAPSHOT_HISTORY_STORE,
} from './saveCacheDb';

test('R574: commitFmStateBackup broadcasts the committed IndexedDB revision even when localStorage writes fail', async () => {
  const hubStore = new Map<string, unknown>();
  const cacheStores = new Map<string, Map<string, unknown>>([
    [SNAPSHOT_HISTORY_STORE, new Map()],
    [CHRONICLE_CHAPTERS_STORE, new Map()],
  ]);
  const posted: Array<{ storeId?: string; revision?: number; syncedAt?: string }> = [];

  class FakeBroadcastChannel {
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    postMessage(data: { storeId?: string; revision?: number; syncedAt?: string }) {
      posted.push(data);
    }
    close() {}
  }

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const mockIndexedDb = {
    open: (name: string) => {
      const isSaveCache = name === SAVE_CACHE_DB_NAME;
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: {
            contains: (storeName: string) =>
              isSaveCache ? cacheStores.has(storeName) : storeName === 'hub_state',
          },
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {};
            let scheduled = false;
            const scheduleComplete = () => {
              if (scheduled) return;
              scheduled = true;
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
              });
            };
            tx.objectStore = (storeName: string) => {
              const target = isSaveCache
                ? (cacheStores.get(storeName) ?? new Map<string, unknown>())
                : hubStore;
              return {
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = target.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                put: (val: unknown, key: string) => {
                  target.set(key, val);
                  scheduleComplete();
                },
                delete: (key: string) => {
                  target.delete(key);
                  scheduleComplete();
                },
                clear: () => {
                  target.clear();
                  scheduleComplete();
                },
              };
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

  // Seed IndexedDB at revision 4 while localStorage is unavailable (null) so backup commits to IndexedDB only
  hubStore.set(FM27_STORAGE_KEY, {
    version: 1,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    lastSyncedAt: '2027-09-18T09:00:00.000Z',
    syncRevision: 4,
    saveDate: '18/09/2027',
    nextFixture: 'Old Fixture',
    leagueStandingSub: '#5',
    wageSpend: '£9K',
    balance: '£400K',
    players: [],
    matches: [],
    hydratedFmSave: null,
  });

  (globalThis as { indexedDB: unknown }).indexedDB = mockIndexedDb;
  (globalThis as { window: unknown }).window = {
    localStorage: null,
    indexedDB: mockIndexedDb,
    BroadcastChannel: FakeBroadcastChannel,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetCrossTabSyncForTests('tab-fmbackup-r574');

  try {
    const result = await commitFmStateBackup({
      state: {
        version: 1,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        lastSyncedAt: '2027-10-01T00:00:00.000Z',
        saveDate: '01/10/2027',
        nextFixture: 'Restored IDB Only Fixture',
        leagueStandingSub: '#1',
        wageSpend: '£10K',
        balance: '£500K',
        players: [],
        matches: [],
        hydratedFmSave: null,
      },
      trackedScoutTargets: [],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: {},
      backupFormatVersion: BACKUP_FORMAT_VERSION,
    });

    assert.equal(result.ok, true);
    const campaignBroadcast = posted.find((m) => m.storeId === 'campaign');
    assert.ok(campaignBroadcast, 'must publish post-commit campaign cross-tab update');
    assert.equal(
      campaignBroadcast.revision,
      5,
      'must broadcast committed IndexedDB revision 5 even when localStorage is unavailable',
    );
    assert.ok(campaignBroadcast.syncedAt, 'must include committed IndexedDB syncedAt');
  } finally {
    resetCrossTabSyncForTests();
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});
