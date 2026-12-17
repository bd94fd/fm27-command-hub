/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared deterministic fake-timer and fault-injecting IndexedDB helpers for
 * client recovery unit tests (R411). Lives under `src/testUtils/` so
 * `scripts/lib/coverage-gate.mjs` excludes it from production coverage.
 */

export interface ScheduledFakeTimer {
  id: number;
  delayMs: number;
  callback: () => void;
  cleared: boolean;
  fired: boolean;
}

export interface FakeTimerController {
  readonly timers: ScheduledFakeTimer[];
  activeCount: () => number;
  fireAll: () => number;
  fireByDelay: (delayMs: number) => number;
  restore: () => void;
}

/**
 * Replaces `globalThis.setTimeout` and `globalThis.clearTimeout` with a
 * synchronous registry so tests can assert exact delays and fire callbacks
 * deterministically without real-time waits. Always call `restore()` inside a
 * `try/finally` block.
 */
export function installFakeTimers(): FakeTimerController {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers: ScheduledFakeTimer[] = [];
  let nextId = 1;

  globalThis.setTimeout = ((
    callback: (...args: unknown[]) => void,
    delay?: number,
    ...args: unknown[]
  ) => {
    const entry: ScheduledFakeTimer = {
      id: nextId++,
      delayMs: typeof delay === 'number' ? delay : 0,
      callback: () => callback(...args),
      cleared: false,
      fired: false,
    };
    timers.push(entry);
    return entry.id as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  globalThis.clearTimeout = ((timerId?: ReturnType<typeof setTimeout> | number) => {
    const numericId = Number(timerId);
    const match = timers.find((entry) => entry.id === numericId);
    if (match) {
      match.cleared = true;
    }
  }) as typeof clearTimeout;

  const fireMatching = (predicate: (entry: ScheduledFakeTimer) => boolean): number => {
    let fired = 0;
    for (const entry of [...timers]) {
      if (!entry.cleared && !entry.fired && predicate(entry)) {
        entry.fired = true;
        fired += 1;
        entry.callback();
      }
    }
    return fired;
  };

  return {
    timers,
    activeCount: () => timers.filter((entry) => !entry.cleared && !entry.fired).length,
    fireAll: () => fireMatching(() => true),
    fireByDelay: (delayMs: number) => fireMatching((entry) => entry.delayMs === delayMs),
    restore: () => {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    },
  };
}

export type HistoryTxFaultMode =
  | 'ok'
  | 'onerror_generic'
  | 'onerror_quota'
  | 'onabort_generic'
  | 'onabort_quota'
  | 'throw_sync'
  | 'throw_quota_sync';

export interface FaultyHistoryIndexedDbOptions {
  /** Whether `snapshot_history` exposes the `by_captured_at` index. Defaults to true. */
  hasTimestampIndex?: boolean;
  /** Whether `snapshot_history` exposes `openCursor()`. Defaults to true. */
  hasOpenCursor?: boolean;
  /** Ordered fault sequence applied to `snapshot_history` write transactions. */
  historyWriteFaults?: HistoryTxFaultMode[];
  /** Seed records for `parsed_saves` (e.g. for QuotaExceededError eviction). */
  initialSavedSaves?: Array<[string, Record<string, unknown>]>;
  /** Seed records for `snapshot_history`. */
  initialHistory?: Array<[string, Record<string, unknown>]>;
}

export interface FaultyHistoryIndexedDbHandle {
  stores: Map<string, Map<string, Record<string, unknown>>>;
  getStats: () => {
    historyWriteAttempts: number;
    keyCursorOpens: number;
    openCursorCalls: number;
    getAllCalls: number;
    dbCloseCalls: number;
  };
  restore: () => void;
}

function makeQuotaDomError(): Error {
  const err = new Error('The quota has been exceeded.');
  err.name = 'QuotaExceededError';
  return err;
}

/**
 * Installs a lightweight, fault-injecting `globalThis.indexedDB` mock tailored
 * for `writeSaveHistoryPointsOnce` / `putSaveHistoryPointsBatch` recovery tests.
 * Always call `restore()` inside a `try/finally` block.
 */
export function installFaultyHistoryIndexedDb(
  options: FaultyHistoryIndexedDbOptions = {},
): FaultyHistoryIndexedDbHandle {
  const hasTimestampIndex = options.hasTimestampIndex ?? true;
  const hasOpenCursor = options.hasOpenCursor ?? true;
  const faultQueue: HistoryTxFaultMode[] = [...(options.historyWriteFaults ?? [])];

  const stores = new Map<string, Map<string, Record<string, unknown>>>([
    ['parsed_saves', new Map(options.initialSavedSaves ?? [])],
    ['snapshot_history', new Map(options.initialHistory ?? [])],
    ['chronicle_chapters', new Map()],
  ]);

  let historyWriteAttempts = 0;
  let keyCursorOpens = 0;
  let openCursorCalls = 0;
  let getAllCalls = 0;
  let dbCloseCalls = 0;

  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

  const makeStore = (
    storeName: string,
    txHooks: {
      scheduleComplete: () => void;
      incPending: () => void;
      decPending: () => void;
      isSettled: () => boolean;
      faultMode: HistoryTxFaultMode;
    },
  ) => {
    const map = stores.get(storeName) ?? new Map<string, Record<string, unknown>>();
    stores.set(storeName, map);

    const api: Record<string, unknown> = {
      indexNames: {
        contains: (indexName: string) => {
          if (storeName === 'snapshot_history' && indexName === 'by_captured_at') {
            return hasTimestampIndex;
          }
          if (storeName === 'parsed_saves' && indexName === 'by_cached_at') {
            return true;
          }
          return false;
        },
      },
      createIndex: () => {},
      index: (indexName: string) => ({
        openKeyCursor: () => {
          keyCursorOpens += 1;
          txHooks.incPending();
          const req: Record<string, unknown> = {
            result: null,
            onsuccess: null as (() => void) | null,
            onerror: null as (() => void) | null,
          };
          const keyField = indexName === 'by_cached_at' ? 'cachedAt' : 'capturedAt';
          const rows = Array.from(map.entries())
            .map(([primaryKey, record]) => {
              const rawKey = record[keyField];
              return typeof rawKey === 'string' ? { key: rawKey, primaryKey } : null;
            })
            .filter((row): row is { key: string; primaryKey: string } => row !== null)
            .sort((a, b) => a.key.localeCompare(b.key) || a.primaryKey.localeCompare(b.primaryKey));

          let idx = 0;
          const step = () => {
            if (txHooks.isSettled()) {
              txHooks.decPending();
              return;
            }
            if (idx < rows.length) {
              const row = rows[idx++];
              req.result = {
                key: row.key,
                primaryKey: row.primaryKey,
                continue: () => queueMicrotask(step),
              };
              (req.onsuccess as (() => void) | null)?.();
            } else {
              req.result = null;
              (req.onsuccess as (() => void) | null)?.();
              txHooks.decPending();
              txHooks.scheduleComplete();
            }
          };
          queueMicrotask(step);
          return req;
        },
      }),
      put: (val: Record<string, unknown>, key: string) => {
        if (txHooks.faultMode === 'ok') {
          map.set(key, val);
        }
        txHooks.scheduleComplete();
      },
      delete: (key: string) => {
        map.delete(key);
        txHooks.scheduleComplete();
      },
      getAll: () => {
        getAllCalls += 1;
        txHooks.incPending();
        const req: Record<string, unknown> = {
          result: Array.from(map.values()),
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => {
          if (!txHooks.isSettled()) {
            (req.onsuccess as (() => void) | null)?.();
          }
          txHooks.decPending();
          txHooks.scheduleComplete();
        });
        return req;
      },
    };

    if (storeName !== 'snapshot_history' || hasOpenCursor) {
      api.openCursor = () => {
        openCursorCalls += 1;
        txHooks.incPending();
        const req: Record<string, unknown> = {
          result: null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        const entries = Array.from(map.entries());
        let idx = 0;
        const step = () => {
          if (txHooks.isSettled()) {
            txHooks.decPending();
            return;
          }
          if (idx < entries.length) {
            const [k, v] = entries[idx++];
            req.result = {
              key: k,
              value: v,
              continue: () => queueMicrotask(step),
            };
            (req.onsuccess as (() => void) | null)?.();
          } else {
            req.result = null;
            (req.onsuccess as (() => void) | null)?.();
            txHooks.decPending();
            txHooks.scheduleComplete();
          }
        };
        queueMicrotask(step);
        return req;
      };
    }

    return api;
  };

  const dbObj = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string) => {
      if (!stores.has(name)) {
        stores.set(name, new Map());
      }
      return makeStore(name, {
        scheduleComplete: () => {},
        incPending: () => {},
        decPending: () => {},
        isSettled: () => false,
        faultMode: 'ok',
      });
    },
    close: () => {
      dbCloseCalls += 1;
    },
    transaction: (storeNames: string | string[]) => {
      const isHistoryOnlyTx = storeNames === 'snapshot_history';
      let faultMode: HistoryTxFaultMode = 'ok';
      if (isHistoryOnlyTx) {
        historyWriteAttempts += 1;
        faultMode = faultQueue.shift() ?? 'ok';
      }

      if (faultMode === 'throw_sync') {
        throw new Error('Synthetic transaction failure');
      }
      if (faultMode === 'throw_quota_sync') {
        throw makeQuotaDomError();
      }

      let pendingOps = 0;
      let completeScheduled = false;
      let settled = false;

      const tx: Record<string, unknown> = {
        error: null as Error | null,
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        objectStore: (name: string) =>
          makeStore(name, {
            scheduleComplete,
            incPending: () => {
              pendingOps += 1;
            },
            decPending: () => {
              pendingOps -= 1;
            },
            isSettled: () => settled,
            faultMode,
          }),
      };

      const scheduleComplete = () => {
        if (completeScheduled || settled) return;
        completeScheduled = true;
        queueMicrotask(() => {
          completeScheduled = false;
          if (settled) return;
          if (faultMode === 'onerror_generic') {
            settled = true;
            tx.error = new Error('Disk I/O error');
            (tx.onerror as (() => void) | null)?.();
            return;
          }
          if (faultMode === 'onerror_quota') {
            settled = true;
            tx.error = makeQuotaDomError();
            (tx.onerror as (() => void) | null)?.();
            return;
          }
          if (faultMode === 'onabort_generic') {
            settled = true;
            tx.error = new Error('Transaction aborted');
            (tx.onabort as (() => void) | null)?.();
            return;
          }
          if (faultMode === 'onabort_quota') {
            settled = true;
            tx.error = makeQuotaDomError();
            (tx.onabort as (() => void) | null)?.();
            return;
          }
          if (pendingOps === 0) {
            settled = true;
            (tx.oncomplete as (() => void) | null)?.();
          }
        });
      };

      return tx;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    writable: true,
    value: {
      open: () => {
        const req: Record<string, unknown> = {
          result: dbObj,
          transaction: null,
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onblocked: null as (() => void) | null,
        };
        queueMicrotask(() => {
          (req.onsuccess as (() => void) | null)?.();
        });
        return req;
      },
    },
  });

  return {
    stores,
    getStats: () => ({
      historyWriteAttempts,
      keyCursorOpens,
      openCursorCalls,
      getAllCalls,
      dbCloseCalls,
    }),
    restore: () => {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'indexedDB', originalDescriptor);
      } else {
        delete (globalThis as { indexedDB?: unknown }).indexedDB;
      }
    },
  };
}
