/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The IndexedDB plumbing under the save cache: open the database, write with
 * room for eviction, and read one payload back. The public cache API lives in
 * `saveCache.ts`, which owns the keys, the snapshot history and the stats.
 */

import { isQuotaExceededError, resolveIndexedDbFactory } from '../utils/browserStorage';
import {
  createIndexedDbConnectionManager,
  getIdbTransactionError,
  isInvalidStateError,
} from './indexedDbConnection';
import { SAVE_CACHE_DB_NAME } from './storageKeyRegistry';

export { isInvalidStateError, isQuotaExceededError as isQuotaError, SAVE_CACHE_DB_NAME };

export const SAVE_CACHE_DB_VERSION = 4;
export const SAVE_CACHE_STORE = 'parsed_saves';
export const SNAPSHOT_HISTORY_STORE = 'snapshot_history';
export const CHRONICLE_CHAPTERS_STORE = 'chronicle_chapters';
export const SAVE_LIBRARY_INDEX_STORE = 'save_library_index';
export const SAVE_CACHE_CACHED_AT_INDEX = 'by_cached_at';
export const SNAPSHOT_HISTORY_CAPTURED_AT_INDEX = 'by_captured_at';
export const CHRONICLE_CHAPTERS_CLUB_INDEX = 'by_club_scope';
export const SAVE_LIBRARY_LAST_OPENED_INDEX = 'by_last_opened_at';
export const MAX_CACHED_SAVES = 5;
export const MAX_CACHED_BRIEFINGS = 20;
export const SAVE_CACHE_BLOCKED_TIMEOUT_MS = 1_500;

export function isBriefingCacheKey(key: string): boolean {
  return /^journey_brief_v2(_|::)/i.test(key.trim());
}

export interface SaveCacheEntryMeta {
  key: string;
  cachedAt: string;
  lastOpenedAt?: string;
}

function resolveEffectiveRecency(entry: { cachedAt: string; lastOpenedAt?: string }): string {
  const lastOpened = typeof entry.lastOpenedAt === 'string' ? entry.lastOpenedAt : '';
  return lastOpened.localeCompare(entry.cachedAt) > 0 ? lastOpened : entry.cachedAt;
}

export function selectCacheKeysToPrune(
  entries: ReadonlyArray<SaveCacheEntryMeta>,
  activeKey: string,
  maxSaves: number = MAX_CACHED_SAVES,
  maxBriefings: number = MAX_CACHED_BRIEFINGS,
): {
  storeKeysToDelete: string[];
  historyKeysToDelete: string[];
  libraryKeysToDelete: string[];
} {
  const activeIsBriefing = isBriefingCacheKey(activeKey);
  const limit = activeIsBriefing ? maxBriefings : maxSaves;
  const partition = entries.filter(
    (entry) => Boolean(entry.key) && isBriefingCacheKey(entry.key) === activeIsBriefing,
  );
  if (partition.length <= limit) {
    return { storeKeysToDelete: [], historyKeysToDelete: [], libraryKeysToDelete: [] };
  }
  partition.sort(
    (a, b) =>
      (a.key === activeKey ? 1 : b.key === activeKey ? -1 : 0) ||
      resolveEffectiveRecency(a).localeCompare(resolveEffectiveRecency(b)) ||
      a.cachedAt.localeCompare(b.cachedAt),
  );
  const storeKeysToDelete = partition.slice(0, partition.length - limit).map((old) => old.key);
  const nonBriefingKeysToDelete = activeIsBriefing ? [] : storeKeysToDelete;
  return {
    storeKeysToDelete,
    historyKeysToDelete: nonBriefingKeysToDelete,
    libraryKeysToDelete: nonBriefingKeysToDelete,
  };
}

function ensureStoreWithTimestampIndex(
  db: IDBDatabase,
  upgradeTx: IDBTransaction | null,
  storeName: string,
  indexName: string,
  keyPath: string,
): void {
  const store = db.objectStoreNames.contains(storeName)
    ? upgradeTx?.objectStore(storeName)
    : db.createObjectStore(storeName);
  if (store && typeof store.createIndex === 'function' && !store.indexNames?.contains(indexName)) {
    store.createIndex(indexName, keyPath, { unique: false });
  }
}

const snapshotHistoryMutationListeners = new Set<() => void>();

export function onSnapshotHistoryStoreMutated(listener: () => void): () => void {
  snapshotHistoryMutationListeners.add(listener);
  return () => {
    snapshotHistoryMutationListeners.delete(listener);
  };
}

function notifySnapshotHistoryStoreMutated(): void {
  for (const listener of snapshotHistoryMutationListeners) {
    listener();
  }
}

const saveLibraryMutationListeners = new Set<() => void>();

export function onSaveLibraryStoreMutated(listener: () => void): () => void {
  saveLibraryMutationListeners.add(listener);
  return () => {
    saveLibraryMutationListeners.delete(listener);
  };
}

function notifySaveLibraryStoreMutated(): void {
  for (const listener of saveLibraryMutationListeners) {
    listener();
  }
}

const saveCacheIdbConnection = createIndexedDbConnectionManager({
  dbName: SAVE_CACHE_DB_NAME,
  version: SAVE_CACHE_DB_VERSION,
  getFactory: resolveIndexedDbFactory,
  onFactoryReset: notifySnapshotHistoryStoreMutated,
  onEvict: notifySnapshotHistoryStoreMutated,
  onUpgradeNeeded: (db, upgradeTx) => {
    for (const [name, idx, key] of [
      [SAVE_CACHE_STORE, SAVE_CACHE_CACHED_AT_INDEX, 'cachedAt'],
      [SNAPSHOT_HISTORY_STORE, SNAPSHOT_HISTORY_CAPTURED_AT_INDEX, 'capturedAt'],
      [CHRONICLE_CHAPTERS_STORE, CHRONICLE_CHAPTERS_CLUB_INDEX, 'clubScope'],
      [SAVE_LIBRARY_INDEX_STORE, SAVE_LIBRARY_LAST_OPENED_INDEX, 'lastOpenedAt'],
    ] as const) {
      ensureStoreWithTimestampIndex(db, upgradeTx, name, idx, key);
    }
  },
  blockedTimeoutMs: SAVE_CACHE_BLOCKED_TIMEOUT_MS,
  evictOnAnyError: false,
  evictOnRetryFailure: false,
});

export function evictCachedSaveCacheDb(expectedPromise?: Promise<IDBDatabase | null>): void {
  saveCacheIdbConnection.evict(expectedPromise);
}

export function runWithSaveCacheDb<T>(
  operation: (db: IDBDatabase) => Promise<T>,
  fallback: T,
): Promise<T> {
  return saveCacheIdbConnection.runWithDb(operation, fallback);
}

export function openSaveCacheDb(
  blockedTimeoutMs: number = SAVE_CACHE_BLOCKED_TIMEOUT_MS,
): Promise<IDBDatabase | null> {
  return saveCacheIdbConnection.open(blockedTimeoutMs);
}

/**
 * Opens a readwrite transaction over the cached save payloads and, where the
 * database has them, the snapshot history and save library index stores keyed
 * by the same cache key.
 */
export function openSaveCacheWriteTx(
  db: IDBDatabase,
  includeHistory = true,
): {
  tx: IDBTransaction;
  store: IDBObjectStore;
  historyStore: IDBObjectStore | null;
  libraryIndexStore: IDBObjectStore | null;
} {
  let hasHistoryStore = false;
  let hasLibraryIndexStore = false;
  try {
    if (includeHistory) {
      hasHistoryStore = db.objectStoreNames.contains(SNAPSHOT_HISTORY_STORE);
    }
    hasLibraryIndexStore = db.objectStoreNames.contains(SAVE_LIBRARY_INDEX_STORE);
  } catch {
    // ignore unavailable store list
  }
  const storeNames: string[] = [SAVE_CACHE_STORE];
  if (hasHistoryStore) storeNames.push(SNAPSHOT_HISTORY_STORE);
  if (hasLibraryIndexStore) storeNames.push(SAVE_LIBRARY_INDEX_STORE);
  const tx = db.transaction(storeNames.length === 1 ? SAVE_CACHE_STORE : storeNames, 'readwrite');
  let historyStore: IDBObjectStore | null = null;
  let libraryIndexStore: IDBObjectStore | null = null;
  if (hasHistoryStore) {
    try {
      historyStore = tx.objectStore(SNAPSHOT_HISTORY_STORE);
    } catch {
      // ignore missing history store
    }
  }
  if (hasLibraryIndexStore) {
    try {
      libraryIndexStore = tx.objectStore(SAVE_LIBRARY_INDEX_STORE);
    } catch {
      // ignore missing library index store
    }
  }
  return { tx, store: tx.objectStore(SAVE_CACHE_STORE), historyStore, libraryIndexStore };
}

export function tryOpenIndexKeyCursor(
  store: IDBObjectStore,
  indexName: string,
): IDBRequest<IDBCursor | null> | null {
  try {
    return store.indexNames?.contains?.(indexName)
      ? (store.index?.(indexName)?.openKeyCursor?.() ?? null)
      : null;
  } catch {
    return null;
  }
}

function collectSaveLibraryLastOpenedMap(
  libraryIndexStore: IDBObjectStore | null,
  onComplete: (lastOpenedByKey: Map<string, string>) => void,
): void {
  const lastOpenedByKey = new Map<string, string>();
  if (!libraryIndexStore) {
    onComplete(lastOpenedByKey);
    return;
  }
  const record = (key: unknown, lastOpenedAt: unknown) => {
    if (typeof key === 'string' && key && typeof lastOpenedAt === 'string' && lastOpenedAt) {
      lastOpenedByKey.set(key, lastOpenedAt);
    }
  };
  const drainCursor = <C extends IDBCursor>(
    req: IDBRequest<C | null>,
    read: (cursor: C) => [unknown, unknown],
  ) => {
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        const [key, lastOpenedAt] = read(cursor);
        record(key, lastOpenedAt);
        cursor.continue();
      } else {
        onComplete(lastOpenedByKey);
      }
    };
    req.onerror = () => onComplete(lastOpenedByKey);
  };
  // Prefer key-only index cursor so recency lookups never deserialize index records
  const keyCursorReq = tryOpenIndexKeyCursor(libraryIndexStore, SAVE_LIBRARY_LAST_OPENED_INDEX);
  if (keyCursorReq) {
    drainCursor(keyCursorReq, (cursor) => [cursor.primaryKey, cursor.key]);
    return;
  }
  if (typeof libraryIndexStore.openCursor === 'function') {
    drainCursor(libraryIndexStore.openCursor(), (cursor) => {
      const val = (cursor as IDBCursorWithValue).value as
        { cacheKey?: string; lastOpenedAt?: string } | undefined;
      return [typeof val?.cacheKey === 'string' ? val.cacheKey : cursor.key, val?.lastOpenedAt];
    });
    return;
  }
  try {
    const allReq = libraryIndexStore.getAll();
    allReq.onsuccess = () => {
      for (const item of (allReq.result as Array<{ cacheKey?: string; lastOpenedAt?: string }>) ||
        []) {
        record(item?.cacheKey, item?.lastOpenedAt);
      }
      onComplete(lastOpenedByKey);
    };
    allReq.onerror = () => onComplete(lastOpenedByKey);
  } catch {
    onComplete(lastOpenedByKey);
  }
}

function collectSaveCacheEntries(
  store: IDBObjectStore,
  onComplete: (entries: SaveCacheEntryMeta[]) => void,
): void {
  const entries: SaveCacheEntryMeta[] = [];
  const push = (key: unknown, cachedAt: unknown) => {
    if (typeof key === 'string' && key) {
      entries.push({ key, cachedAt: typeof cachedAt === 'string' ? cachedAt : '' });
    }
  };
  const drainCursor = <C extends IDBCursor>(
    req: IDBRequest<C | null>,
    read: (cursor: C) => [unknown, unknown],
  ) => {
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        const [key, cachedAt] = read(cursor);
        push(key, cachedAt);
        cursor.continue();
      } else {
        onComplete(entries);
      }
    };
    req.onerror = () => onComplete(entries);
  };
  // Prefer key-only index cursor so pruning/eviction never deserializes full save payloads
  const keyCursorReq = tryOpenIndexKeyCursor(store, SAVE_CACHE_CACHED_AT_INDEX);
  if (keyCursorReq) {
    drainCursor(keyCursorReq, (cursor) => [cursor.primaryKey, cursor.key]);
    return;
  }
  // Fallback when the v2 index or openKeyCursor() is unavailable
  if (typeof store.openCursor === 'function') {
    drainCursor(store.openCursor(), (cursor) => {
      const val = (cursor as IDBCursorWithValue).value as
        { key?: string; cachedAt?: string } | undefined;
      return [typeof val?.key === 'string' ? val.key : cursor.key, val?.cachedAt];
    });
    return;
  }
  const allReq = store.getAll();
  allReq.onsuccess = () => {
    for (const item of (allReq.result as Array<{ key?: string; cachedAt?: string }>) || []) {
      push(item?.key, item?.cachedAt);
    }
    onComplete(entries);
  };
  allReq.onerror = () => onComplete(entries);
}

function collectSaveCacheEntriesWithRecency(
  store: IDBObjectStore,
  libraryIndexStore: IDBObjectStore | null,
  onComplete: (entries: SaveCacheEntryMeta[]) => void,
): void {
  collectSaveCacheEntries(store, (entries) => {
    collectSaveLibraryLastOpenedMap(libraryIndexStore, (lastOpenedByKey) => {
      if (lastOpenedByKey.size === 0) {
        onComplete(entries);
        return;
      }
      onComplete(
        entries.map((entry) => {
          const lastOpenedAt = lastOpenedByKey.get(entry.key);
          return lastOpenedAt ? { ...entry, lastOpenedAt } : entry;
        }),
      );
    });
  });
}

export async function evictOldestCachedSavesForQuota(
  db: IDBDatabase,
  excludeKey?: string,
  maxToEvict = 2,
  options?: { preserveHistory?: boolean },
): Promise<number> {
  const preserveHistory = Boolean(options?.preserveHistory);
  return new Promise((resolve) => {
    try {
      const { tx, store, historyStore, libraryIndexStore } = openSaveCacheWriteTx(
        db,
        !preserveHistory,
      );
      let evictedCount = 0;
      let evictedHistory = false;
      let evictedLibrary = false;

      const deleteOldest = (entries: SaveCacheEntryMeta[]) => {
        const candidates = entries
          .filter((e) => e.key && e.key !== excludeKey)
          .sort(
            (a, b) =>
              Number(isBriefingCacheKey(a.key)) - Number(isBriefingCacheKey(b.key)) ||
              resolveEffectiveRecency(a).localeCompare(resolveEffectiveRecency(b)) ||
              a.cachedAt.localeCompare(b.cachedAt),
          )
          .slice(0, maxToEvict);
        for (const c of candidates) {
          store.delete(c.key);
          // Only full-save cache entries own snapshot history and save library rows;
          // backup restore retries must never evict snapshot_history outside the atomic
          // replacement transaction, but save_library_index must always stay synced with parsed_saves.
          if (!isBriefingCacheKey(c.key)) {
            if (libraryIndexStore) {
              libraryIndexStore.delete(c.key);
              evictedLibrary = true;
            }
            if (!preserveHistory && historyStore) {
              historyStore.delete(c.key);
              evictedHistory = true;
            }
          }
          evictedCount += 1;
        }
      };

      collectSaveCacheEntriesWithRecency(store, libraryIndexStore, deleteOldest);

      tx.oncomplete = () => {
        if (evictedHistory) {
          notifySnapshotHistoryStoreMutated();
        }
        if (evictedLibrary) {
          notifySaveLibraryStoreMutated();
        }
        resolve(evictedCount);
      };
      tx.onerror = tx.onabort = () => resolve(0);
    } catch {
      resolve(0);
    }
  });
}

export interface IndexedDbQuotaRetryOptions {
  /**
   * Optional already-open handle to `fm27_command_hub_save_cache_v1`.
   * When omitted (for example when writing to `fm27_command_hub_idb`),
   * eviction runs through `runWithSaveCacheDb`.
   */
  saveCacheDb?: IDBDatabase;
  excludeKey?: string;
  maxToEvict?: number;
  preserveHistory?: boolean;
  onNonQuotaCatch?: () => void;
}

/**
 * Shared one-shot IndexedDB quota-eviction retry helper.
 * Executes a write transaction, evicts rebuildable `parsed_saves` entries when
 * a quota error is reported (preserving `snapshot_history` by default), and
 * retries the write at most once if at least one entry was evicted.
 */
export async function runIndexedDbWriteWithQuotaRetry(
  runTx: (finish: (ok: boolean, quotaExceeded?: boolean) => void) => IDBTransaction,
  options?: IndexedDbQuotaRetryOptions,
): Promise<boolean> {
  const attempt = () =>
    new Promise<{ ok: boolean; quotaExceeded: boolean }>((resolve, reject) => {
      const finish = (ok: boolean, quotaExceeded = false) => resolve({ ok, quotaExceeded });
      try {
        const tx = runTx(finish);
        tx.oncomplete = () => finish(true, false);
        tx.onerror = tx.onabort = (event) =>
          finish(false, isQuotaExceededError(getIdbTransactionError(tx, event)));
      } catch (err) {
        if (isInvalidStateError(err)) {
          reject(err);
          return;
        }
        const quotaExceeded = isQuotaExceededError(err);
        if (!quotaExceeded) options?.onNonQuotaCatch?.();
        finish(false, quotaExceeded);
      }
    });

  const first = await attempt();
  if (first.ok || !first.quotaExceeded) return first.ok;

  const evict = (cacheDb: IDBDatabase) =>
    evictOldestCachedSavesForQuota(
      cacheDb,
      options?.excludeKey,
      options?.maxToEvict ?? MAX_CACHED_SAVES,
      { preserveHistory: options?.preserveHistory ?? true },
    );
  const evicted = options?.saveCacheDb
    ? await evict(options.saveCacheDb)
    : await runWithSaveCacheDb(evict, 0);

  return evicted > 0 && (await attempt()).ok;
}

export async function putCachedSavePayloadByKey<T>(key: string, payload: T): Promise<boolean> {
  let deletedHistory = false;
  let deletedLibrary = false;
  const ok = await runWithSaveCacheDb(
    (db) =>
      runIndexedDbWriteWithQuotaRetry(
        () => {
          deletedHistory = false;
          deletedLibrary = false;
          const { tx, store, historyStore, libraryIndexStore } = openSaveCacheWriteTx(db);
          store.put({ key, cachedAt: new Date().toISOString(), payload }, key);
          collectSaveCacheEntriesWithRecency(store, libraryIndexStore, (meta) => {
            const { storeKeysToDelete, historyKeysToDelete, libraryKeysToDelete } =
              selectCacheKeysToPrune(meta, key);
            for (const oldKey of storeKeysToDelete) {
              store.delete(oldKey);
            }
            for (const oldHistoryKey of historyKeysToDelete) {
              // Pruned save payloads must not leave their Journey history orphaned.
              if (historyStore) {
                historyStore.delete(oldHistoryKey);
                deletedHistory = true;
              }
            }
            for (const oldLibraryKey of libraryKeysToDelete) {
              // Pruned save payloads must not leave stale Save Library index rows.
              if (libraryIndexStore) {
                libraryIndexStore.delete(oldLibraryKey);
                deletedLibrary = true;
              }
            }
          });
          return tx;
        },
        { saveCacheDb: db, excludeKey: key },
      ),
    false,
  );
  if (ok && deletedHistory) {
    notifySnapshotHistoryStoreMutated();
  }
  if (ok && deletedLibrary) {
    notifySaveLibraryStoreMutated();
  }
  return ok;
}

export async function getCachedSavePayloadByKey<T>(key: string): Promise<T | null> {
  return runWithSaveCacheDb(
    (db) =>
      new Promise<T | null>((resolve, reject) => {
        try {
          const tx = db.transaction(SAVE_CACHE_STORE, 'readonly');
          const req = tx.objectStore(SAVE_CACHE_STORE).get(key);
          req.onsuccess = () =>
            resolve((req.result as { payload?: T } | undefined)?.payload ?? null);
          req.onerror = tx.onabort = () => resolve(null);
        } catch (err) {
          if (isInvalidStateError(err)) {
            reject(err);
            return;
          }
          resolve(null);
        }
      }),
    null,
  );
}
