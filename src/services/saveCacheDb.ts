/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The IndexedDB plumbing under the save cache: open the database, write with
 * room for eviction, and read one payload back. The public cache API lives in
 * `saveCache.ts`, which owns the keys, the snapshot history and the stats.
 */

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
  const normalized = key.trim().toLowerCase();
  return normalized.startsWith('journey_brief_v2_') || normalized.startsWith('journey_brief_v2::');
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
  partition.sort((a, b) => {
    const cmp = a.cachedAt.localeCompare(b.cachedAt);
    if (cmp !== 0) return cmp;
    if (a.key === activeKey && b.key !== activeKey) return 1;
    if (b.key === activeKey && a.key !== activeKey) return -1;
    return 0;
  });
  const excess = partition.slice(0, partition.length - limit);
  const storeKeysToDelete = excess.map((old) => old.key);
  const historyKeysToDelete = activeIsBriefing ? [] : storeKeysToDelete;
  return { storeKeysToDelete, historyKeysToDelete };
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
  if (
    store &&
    typeof store.createIndex === 'function' &&
    (!store.indexNames || !store.indexNames.contains(indexName))
  ) {
    store.createIndex(indexName, keyPath, { unique: false });
  }
}

let cachedSaveCacheFactory: IDBFactory | null = null;
let cachedSaveCachePromise: Promise<IDBDatabase | null> | null = null;

function syncSaveCacheFactoryCache(): IDBFactory | null {
  if (typeof indexedDB === 'undefined' || !indexedDB) {
    cachedSaveCacheFactory = null;
    cachedSaveCachePromise = null;
    return null;
  }
  const factory = indexedDB;
  if (cachedSaveCacheFactory !== factory) {
    cachedSaveCacheFactory = factory;
    cachedSaveCachePromise = null;
  }
  return factory;
}

export function evictCachedSaveCacheDb(expectedPromise?: Promise<IDBDatabase | null>): void {
  if (!expectedPromise || cachedSaveCachePromise === expectedPromise) {
    cachedSaveCachePromise = null;
  }
}

export function isInvalidStateError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'InvalidStateError';
}

export async function runWithSaveCacheDb<T>(
  operation: (db: IDBDatabase) => Promise<T>,
  fallback: T,
): Promise<T> {
  const db = await openSaveCacheDb();
  if (!db) return fallback;
  try {
    return await operation(db);
  } catch (err) {
    if (!isInvalidStateError(err)) {
      return fallback;
    }
    evictCachedSaveCacheDb();
    const retryDb = await openSaveCacheDb();
    if (!retryDb) return fallback;
    try {
      return await operation(retryDb);
    } catch {
      return fallback;
    }
  }
}

export function openSaveCacheDb(
  blockedTimeoutMs: number = SAVE_CACHE_BLOCKED_TIMEOUT_MS,
): Promise<IDBDatabase | null> {
  const factory = syncSaveCacheFactoryCache();
  if (!factory) return Promise.resolve(null);
  if (cachedSaveCachePromise) {
    return cachedSaveCachePromise;
  }

  let evicted = false;
  let openPromiseRef: Promise<IDBDatabase | null> | undefined;
  const evictThisOpen = () => {
    evicted = true;
    evictCachedSaveCacheDb(openPromiseRef);
  };

  const openPromise: Promise<IDBDatabase | null> = new Promise((resolve) => {
    let settled = false;
    let blockedTimer: ReturnType<typeof setTimeout> | null = null;
    const clearBlockedTimer = () => {
      if (blockedTimer !== null) {
        clearTimeout(blockedTimer);
        blockedTimer = null;
      }
    };
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      clearBlockedTimer();
      if (!db) {
        evictThisOpen();
      }
      resolve(db);
    };
    try {
      const req = factory.open(SAVE_CACHE_DB_NAME, SAVE_CACHE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const upgradeTx = req.transaction;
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
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          try {
            db?.close();
          } catch {
            // ignore close errors on late opens
          }
          return;
        }
        if (db) {
          db.onversionchange = () => {
            evictThisOpen();
            try {
              db.close();
            } catch {
              // ignore close errors
            }
          };
          db.onclose = () => {
            evictThisOpen();
          };
        }
        finish(db ?? null);
      };
      req.onerror = () => {
        evictThisOpen();
        finish(null);
      };
      req.onblocked = () => {
        if (settled || blockedTimer !== null) return;
        blockedTimer = setTimeout(() => {
          blockedTimer = null;
          evictThisOpen();
          finish(null);
        }, blockedTimeoutMs);
      };
    } catch {
      evictThisOpen();
      finish(null);
    }
  });

  openPromiseRef = openPromise;
  if (!evicted) {
    cachedSaveCachePromise = openPromise;
  }
  return openPromise;
}

export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    /quota/i.test(String(e.message || ''))
  );
}

/**
 * Opens a readwrite transaction over the cached save payloads and, where the
 * database has it, the snapshot history store keyed by the same cache key.
 */
export function openSaveCacheWriteTx(db: IDBDatabase): {
  tx: IDBTransaction;
  store: IDBObjectStore;
  historyStore: IDBObjectStore | null;
} {
  let hasHistoryStore = false;
  try {
    hasHistoryStore = db.objectStoreNames.contains(SNAPSHOT_HISTORY_STORE);
  } catch {
    hasHistoryStore = false;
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
      historyStore = null;
    }
  }
  return { tx, store: tx.objectStore(SAVE_CACHE_STORE), historyStore };
}

export function tryOpenIndexKeyCursor(
  store: IDBObjectStore,
  indexName: string,
): IDBRequest<IDBCursor | null> | null {
  try {
    if (
      !store.indexNames ||
      typeof store.indexNames.contains !== 'function' ||
      !store.indexNames.contains(indexName) ||
      typeof store.index !== 'function'
    ) {
      return null;
    }
    const idx = store.index(indexName);
    if (!idx || typeof idx.openKeyCursor !== 'function') {
      return null;
    }
    return idx.openKeyCursor();
  } catch {
    return null;
  }
}

function collectSaveCacheEntries(
  store: IDBObjectStore,
  onComplete: (entries: Array<{ key: string; cachedAt: string }>) => void,
): void {
  const entries: Array<{ key: string; cachedAt: string }> = [];
  // Prefer key-only index cursor so pruning/eviction never deserializes full save payloads
  const keyCursorReq = tryOpenIndexKeyCursor(store, SAVE_CACHE_CACHED_AT_INDEX);
  if (keyCursorReq) {
    keyCursorReq.onsuccess = () => {
      const cursor = keyCursorReq.result;
      if (cursor) {
        const entryKey = typeof cursor.primaryKey === 'string' ? cursor.primaryKey : '';
        if (entryKey) {
          entries.push({
            key: entryKey,
            cachedAt: typeof cursor.key === 'string' ? cursor.key : '',
          });
        }
        cursor.continue();
      } else {
        onComplete(entries);
      }
    };
    return;
  }

  // Fallback when the v2 index or openKeyCursor() is unavailable
  if (typeof store.openCursor === 'function') {
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        const val = cursor.value as { key?: string; cachedAt?: string } | undefined;
        const entryKey =
          typeof val?.key === 'string' ? val.key : typeof cursor.key === 'string' ? cursor.key : '';
        if (entryKey) {
          entries.push({
            key: entryKey,
            cachedAt: typeof val?.cachedAt === 'string' ? val.cachedAt : '',
          });
        }
        cursor.continue();
      } else {
        onComplete(entries);
      }
    };
    return;
  }

  const allReq = store.getAll();
  allReq.onsuccess = () => {
    const all = (allReq.result as Array<{ key?: string; cachedAt?: string }>) || [];
    for (const item of all) {
      if (item?.key) {
        entries.push({ key: item.key, cachedAt: item.cachedAt || '' });
      }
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
    let settled = false;
    const finish = (evicted: number) => {
      if (settled) return;
      settled = true;
      resolve(evicted);
    };
    try {
      const txScope = preserveHistory
        ? (() => {
            const tx = db.transaction(SAVE_CACHE_STORE, 'readwrite');
            return { tx, store: tx.objectStore(SAVE_CACHE_STORE), historyStore: null };
          })()
        : openSaveCacheWriteTx(db);
      const { tx, store, historyStore } = txScope;
      let evictedCount = 0;

      const deleteOldest = (entries: Array<{ key: string; cachedAt: string }>) => {
        const candidates = entries
          .filter((e) => e.key && e.key !== excludeKey)
          .sort((a, b) => {
            const aBriefing = isBriefingCacheKey(a.key) ? 1 : 0;
            const bBriefing = isBriefingCacheKey(b.key) ? 1 : 0;
            if (aBriefing !== bBriefing) return aBriefing - bBriefing;
            return a.cachedAt.localeCompare(b.cachedAt);
          })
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

      tx.oncomplete = () => finish(evictedCount);
      tx.onerror = () => finish(0);
      tx.onabort = () => finish(0);
    } catch {
      finish(0);
    }
  });
}

export function writeCachedSavePayloadOnce<T>(
  db: IDBDatabase,
  key: string,
  payload: T,
): Promise<{ ok: boolean; quotaExceeded: boolean }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (ok: boolean, quotaExceeded = false) => {
      if (settled) return;
      settled = true;
      resolve({ ok, quotaExceeded });
    };
    try {
      const { tx, store, historyStore } = openSaveCacheWriteTx(db);
      const cachedAt = new Date().toISOString();
      store.put({ key, cachedAt, payload }, key);

      const pruneEntries = (meta: Array<{ key: string; cachedAt: string }>) => {
        const { storeKeysToDelete, historyKeysToDelete } = selectCacheKeysToPrune(meta, key);
        for (const oldKey of storeKeysToDelete) {
          store.delete(oldKey);
        }
        for (const oldHistoryKey of historyKeysToDelete) {
          // Pruned save payloads must not leave their Journey history orphaned.
          historyStore?.delete(oldHistoryKey);
        }
      };

      collectSaveCacheEntries(store, pruneEntries);

      tx.oncomplete = () => finish(true, false);
      tx.onerror = () => finish(false, isQuotaError(tx.error));
      tx.onabort = () => finish(false, isQuotaError(tx.error));
    } catch (err) {
      if (isInvalidStateError(err)) {
        settled = true;
        reject(err);
        return;
      }
      finish(false, isQuotaError(err));
    }
  });
}

export async function putCachedSavePayloadByKey<T>(key: string, payload: T): Promise<boolean> {
  return runWithSaveCacheDb(async (db) => {
    const first = await writeCachedSavePayloadOnce(db, key, payload);
    if (first.ok) return true;
    if (first.quotaExceeded) {
      const evicted = await evictOldestCachedSavesForQuota(db, key, MAX_CACHED_SAVES);
      if (evicted > 0) {
        const retry = await writeCachedSavePayloadOnce(db, key, payload);
        return retry.ok;
      }
    }
    return false;
  }, false);
}

export async function getCachedSavePayloadByKey<T>(key: string): Promise<T | null> {
  return runWithSaveCacheDb(
    (db) =>
      new Promise<T | null>((resolve, reject) => {
        let settled = false;
        const finish = (val: T | null) => {
          if (settled) return;
          settled = true;
          resolve(val);
        };
        try {
          const tx = db.transaction(SAVE_CACHE_STORE, 'readonly');
          const req = tx.objectStore(SAVE_CACHE_STORE).get(key);
          req.onsuccess = () => {
            const record = req.result as { payload?: T } | undefined;
            finish(record?.payload ?? null);
          };
          req.onerror = () => finish(null);
          tx.onabort = () => finish(null);
        } catch (err) {
          if (isInvalidStateError(err)) {
            settled = true;
            reject(err);
            return;
          }
          finish(null);
        }
      }),
    null,
  );
}
