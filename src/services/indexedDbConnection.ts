/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Zero-dependency IndexedDB connection lifecycle manager shared across browser
 * persistence services (`fmStorage.ts`, `saveCacheDb.ts`).
 *
 * Intentionally imports nothing from application storage, save-cache, or UI
 * modules so Rollup emits a tiny standalone shared chunk with zero chunk
 * leakage between `hub-shared-storage` and `shared-lazy-save-utils`.
 */

export interface IndexedDbConnectionManagerOptions {
  dbName: string;
  version: number;
  getFactory: () => IDBFactory | null;
  onUpgradeNeeded: (db: IDBDatabase, transaction: IDBTransaction | null) => void;
  onFactoryReset?: () => void;
  onEvict?: () => void;
  /**
   * Grace timeout (in ms) before settling `null` on `req.onblocked`.
   * When omitted or `<= 0`, `req.onblocked` evicts and settles `null`
   * immediately.
   */
  blockedTimeoutMs?: number;
  /**
   * When `true`, `runWithDb` evicts the cached handle on any caught error
   * (even non-`InvalidStateError`). When `false`, only `InvalidStateError`
   * triggers eviction before the single reopen retry.
   */
  evictOnAnyError?: boolean;
  /**
   * When `true`, `runWithDb` also evicts the cached handle if the reopened
   * retry attempt throws.
   */
  evictOnRetryFailure?: boolean;
}

export interface IndexedDbConnectionManager {
  open: (blockedTimeoutMsOverride?: number) => Promise<IDBDatabase | null>;
  evict: (expectedPromise?: Promise<IDBDatabase | null>) => void;
  getCachedDb: () => IDBDatabase | null;
  runWithDb: <T>(operation: (db: IDBDatabase) => Promise<T>, fallback: T) => Promise<T>;
}

export function isInvalidStateError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'InvalidStateError';
}

export function getIdbTransactionError(tx: IDBTransaction, event?: Event | null): unknown {
  return tx.error ?? (event?.target as { error?: unknown } | null)?.error ?? null;
}

export function createIndexedDbConnectionManager(
  options: IndexedDbConnectionManagerOptions,
): IndexedDbConnectionManager {
  const {
    dbName,
    version,
    getFactory,
    onUpgradeNeeded,
    onFactoryReset,
    onEvict,
    blockedTimeoutMs: defaultBlockedTimeoutMs = 0,
    evictOnAnyError = false,
    evictOnRetryFailure = false,
  } = options;

  let cachedFactory: IDBFactory | null = null;
  let cachedPromise: Promise<IDBDatabase | null> | null = null;
  let cachedDb: IDBDatabase | null = null;

  const syncFactoryCache = (): IDBFactory | null => {
    const factory = getFactory();
    if (!factory || cachedFactory !== factory) {
      cachedFactory = factory;
      cachedPromise = null;
      cachedDb = null;
      onFactoryReset?.();
    }
    return factory;
  };

  const evict = (expectedPromise?: Promise<IDBDatabase | null>): void => {
    if (!expectedPromise || cachedPromise === expectedPromise) {
      cachedPromise = null;
      cachedDb = null;
      onEvict?.();
    }
  };

  const getCachedDb = (): IDBDatabase | null => {
    if (!syncFactoryCache()) return null;
    return cachedDb;
  };

  const open = (blockedTimeoutMsOverride?: number): Promise<IDBDatabase | null> => {
    const factory = syncFactoryCache();
    if (!factory) return Promise.resolve(null);
    if (cachedPromise) return cachedPromise;

    const effectiveBlockedTimeoutMs = blockedTimeoutMsOverride ?? defaultBlockedTimeoutMs;
    let evicted = false;
    let openPromiseRef: Promise<IDBDatabase | null> | undefined;
    const evictThisOpen = () => {
      evicted = true;
      evict(openPromiseRef);
    };
    const safeClose = (db?: IDBDatabase | null) => {
      try {
        db?.close();
      } catch {
        // ignore close errors
      }
    };

    const openPromise: Promise<IDBDatabase | null> = new Promise((resolve) => {
      let settled = false;
      let blockedTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = (db: IDBDatabase | null) => {
        if (settled) return;
        settled = true;
        if (blockedTimer !== null) {
          clearTimeout(blockedTimer);
          blockedTimer = null;
        }
        if (!db) evictThisOpen();
        resolve(db);
      };
      try {
        const req = factory.open(dbName, version);
        req.onupgradeneeded = () => {
          onUpgradeNeeded(req.result, req.transaction ?? null);
        };
        req.onsuccess = () => {
          const db = req.result;
          if (settled) {
            safeClose(db);
            return;
          }
          if (db) {
            if (!evicted && (openPromiseRef === undefined || cachedPromise === openPromiseRef)) {
              cachedDb = db;
            }
            const clearDb = () => {
              if (cachedDb === db) cachedDb = null;
            };
            db.onversionchange = () => {
              clearDb();
              evictThisOpen();
              safeClose(db);
            };
            db.onclose = () => {
              clearDb();
              evictThisOpen();
            };
          }
          finish(db ?? null);
        };
        req.onerror = () => finish(null);
        req.onblocked = () => {
          if (!(effectiveBlockedTimeoutMs > 0)) {
            finish(null);
            return;
          }
          if (settled || blockedTimer !== null) return;
          blockedTimer = setTimeout(() => {
            blockedTimer = null;
            finish(null);
          }, effectiveBlockedTimeoutMs);
        };
      } catch {
        finish(null);
      }
    });

    openPromiseRef = openPromise;
    if (!evicted) cachedPromise = openPromise;
    return openPromise;
  };

  const runWithDb = async <T>(
    operation: (db: IDBDatabase) => Promise<T>,
    fallback: T,
  ): Promise<T> => {
    const db = await open();
    if (!db) return fallback;
    try {
      return await operation(db);
    } catch (err) {
      const invalid = isInvalidStateError(err);
      if (evictOnAnyError || invalid) evict();
      if (!invalid) return fallback;
      const retryDb = await open();
      if (!retryDb) return fallback;
      try {
        return await operation(retryDb);
      } catch {
        if (evictOnRetryFailure) evict();
        return fallback;
      }
    }
  };

  return { open, evict, getCachedDb, runWithDb };
}
