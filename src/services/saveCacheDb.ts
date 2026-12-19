/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The IndexedDB plumbing under the save cache: open the database, write with
 * room for eviction, and read one payload back. The public cache API lives in
 * `saveCache.ts`, which owns the keys, the snapshot history and the stats.
 */

import { createIndexedDbConnectionManager, isInvalidStateError } from './indexedDbConnection';

export { isInvalidStateError };

export const SAVE_CACHE_DB_NAME = 'fm27_command_hub_save_cache_v1';
export const SAVE_CACHE_DB_VERSION = 3;
export const SAVE_CACHE_STORE = 'parsed_saves';
export const SNAPSHOT_HISTORY_STORE = 'snapshot_history';
export const CHRONICLE_CHAPTERS_STORE = 'chronicle_chapters';
export const SAVE_CACHE_CACHED_AT_INDEX = 'by_cached_at';
export const SNAPSHOT_HISTORY_CAPTURED_AT_INDEX = 'by_captured_at';
export const CHRONICLE_CHAPTERS_CLUB_INDEX = 'by_club_scope';
export const MAX_CACHED_SAVES = 5;
export const MAX_CACHED_BRIEFINGS = 20;
export const SAVE_CACHE_BLOCKED_TIMEOUT_MS = 1_500;

export function isBriefingCacheKey(key: string): boolean {
  return /^journey_brief_v2(_|::)/i.test(key.trim());
}

export function selectCacheKeysToPrune(
  entries: ReadonlyArray<{ key: string; cachedAt: string }>,
  activeKey: string,
  maxSaves: number = MAX_CACHED_SAVES,
  maxBriefings: number = MAX_CACHED_BRIEFINGS,
): { storeKeysToDelete: string[]; historyKeysToDelete: string[] } {
  const activeIsBriefing = isBriefingCacheKey(activeKey);
  const limit = activeIsBriefing ? maxBriefings : maxSaves;
  const partition = entries.filter(
    (entry) => Boolean(entry.key) && isBriefingCacheKey(entry.key) === activeIsBriefing,
  );
  if (partition.length <= limit) {
    return { storeKeysToDelete: [], historyKeysToDelete: [] };
  }
  partition.sort(
    (a, b) =>
      a.cachedAt.localeCompare(b.cachedAt) ||
      (a.key === activeKey ? 1 : b.key === activeKey ? -1 : 0),
  );
  const storeKeysToDelete = partition.slice(0, partition.length - limit).map((old) => old.key);
  return { storeKeysToDelete, historyKeysToDelete: activeIsBriefing ? [] : storeKeysToDelete };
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

const saveCacheIdbConnection = createIndexedDbConnectionManager({
  dbName: SAVE_CACHE_DB_NAME,
  version: SAVE_CACHE_DB_VERSION,
  getFactory: () => (typeof indexedDB !== 'undefined' ? indexedDB : null),
  onUpgradeNeeded: (db, upgradeTx) => {
    ensureStoreWithTimestampIndex(
      db,
      upgradeTx,
      SAVE_CACHE_STORE,
      SAVE_CACHE_CACHED_AT_INDEX,
      'cachedAt',
    );
    ensureStoreWithTimestampIndex(
      db,
      upgradeTx,
      SNAPSHOT_HISTORY_STORE,
      SNAPSHOT_HISTORY_CAPTURED_AT_INDEX,
      'capturedAt',
    );
    ensureStoreWithTimestampIndex(
      db,
      upgradeTx,
      CHRONICLE_CHAPTERS_STORE,
      CHRONICLE_CHAPTERS_CLUB_INDEX,
      'clubScope',
    );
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

export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const { name, message } = err as { name?: string; message?: string };
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    /quota/i.test(String(message || ''))
  );
}

/**
 * Opens a readwrite transaction over the cached save payloads and, where the
 * database has it, the snapshot history store keyed by the same cache key.
 */
export function openSaveCacheWriteTx(
  db: IDBDatabase,
  includeHistory = true,
): {
  tx: IDBTransaction;
  store: IDBObjectStore;
  historyStore: IDBObjectStore | null;
} {
  let hasHistoryStore = false;
  if (includeHistory) {
    try {
      hasHistoryStore = db.objectStoreNames.contains(SNAPSHOT_HISTORY_STORE);
    } catch {
      // ignore unavailable store list
    }
  }
  const tx = db.transaction(
    hasHistoryStore ? [SAVE_CACHE_STORE, SNAPSHOT_HISTORY_STORE] : SAVE_CACHE_STORE,
    'readwrite',
  );
  let historyStore: IDBObjectStore | null = null;
  if (hasHistoryStore) {
    try {
      historyStore = tx.objectStore(SNAPSHOT_HISTORY_STORE);
    } catch {
      // ignore missing history store
    }
  }
  return { tx, store: tx.objectStore(SAVE_CACHE_STORE), historyStore };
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

function collectSaveCacheEntries(
  store: IDBObjectStore,
  onComplete: (entries: Array<{ key: string; cachedAt: string }>) => void,
): void {
  const entries: Array<{ key: string; cachedAt: string }> = [];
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
      const { tx, store, historyStore } = openSaveCacheWriteTx(db, !preserveHistory);
      let evictedCount = 0;

      const deleteOldest = (entries: Array<{ key: string; cachedAt: string }>) => {
        const candidates = entries
          .filter((e) => e.key && e.key !== excludeKey)
          .sort(
            (a, b) =>
              Number(isBriefingCacheKey(a.key)) - Number(isBriefingCacheKey(b.key)) ||
              a.cachedAt.localeCompare(b.cachedAt),
          )
          .slice(0, maxToEvict);
        for (const c of candidates) {
          store.delete(c.key);
          // Only full-save cache entries own snapshot history rows, and backup
          // restore retries must never evict snapshot_history outside the atomic
          // replacement transaction.
          if (!preserveHistory && !isBriefingCacheKey(c.key)) {
            historyStore?.delete(c.key);
          }
          evictedCount += 1;
        }
      };

      collectSaveCacheEntries(store, deleteOldest);

      tx.oncomplete = () => resolve(evictedCount);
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
        tx.onerror = tx.onabort = () => finish(false, isQuotaError(tx.error));
      } catch (err) {
        if (isInvalidStateError(err)) {
          reject(err);
          return;
        }
        const quotaExceeded = isQuotaError(err);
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
  return runWithSaveCacheDb(
    (db) =>
      runIndexedDbWriteWithQuotaRetry(
        () => {
          const { tx, store, historyStore } = openSaveCacheWriteTx(db);
          store.put({ key, cachedAt: new Date().toISOString(), payload }, key);
          collectSaveCacheEntries(store, (meta) => {
            const { storeKeysToDelete, historyKeysToDelete } = selectCacheKeysToPrune(meta, key);
            for (const oldKey of storeKeysToDelete) {
              store.delete(oldKey);
            }
            for (const oldHistoryKey of historyKeysToDelete) {
              // Pruned save payloads must not leave their Journey history orphaned.
              historyStore?.delete(oldHistoryKey);
            }
          });
          return tx;
        },
        {
          saveCacheDb: db,
          excludeKey: key,
          preserveHistory: true,
        },
      ),
    false,
  );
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
