/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared guarded browser Web Storage resolver and minimal storage interfaces.
 * Each caller keeps its own storage key, JSON schema, and isolation from save state.
 */

export interface ReadonlyStorage {
  getItem(key: string): string | null;
}

export interface WritableStorage extends ReadonlyStorage {
  setItem(key: string, value: string): void;
}

export interface StorageLike extends WritableStorage {
  removeItem(key: string): void;
}

export interface StorageWriteResult {
  ok: boolean;
  quotaExceeded: boolean;
  unavailable: boolean;
}

const memoryStorageInstances = new WeakSet<object>();

/**
 * Creates an ephemeral in-memory `StorageLike` backed by a `Map`.
 * Tagged internally so companion store writers can skip cross-tab broadcasts
 * during Demo Mode without altering the `StorageLike` interface.
 */
export function createMemoryStorage(initial?: Record<string, string>): StorageLike {
  const entries = new Map<string, string>(initial ? Object.entries(initial) : undefined);
  const adapter: StorageLike = {
    getItem(key: string): string | null {
      return entries.has(key) ? (entries.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      entries.set(key, String(value));
    },
    removeItem(key: string): void {
      entries.delete(key);
    },
  };
  memoryStorageInstances.add(adapter);
  return adapter;
}

/**
 * Returns `true` when `storage` was created by `createMemoryStorage()` (e.g.
 * the Demo Mode ephemeral session adapter).
 */
export function isMemoryStorage(storage: unknown): boolean {
  return (
    Boolean(storage) && typeof storage === 'object' && memoryStorageInstances.has(storage as object)
  );
}

/**
 * Detects browser Web Storage quota exhaustion errors across Chromium, Firefox,
 * WebKit, and test harnesses.
 */
export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true;
  }
  if (e.code === 22 || e.code === 1014) {
    return true;
  }
  if (typeof e.message === 'string' && e.message.toLowerCase().includes('quota')) {
    return true;
  }
  return false;
}

/**
 * Resolves browser `localStorage` inside a single `try/catch` guard.
 * Checks `window.localStorage` first and falls back to `globalThis.localStorage`
 * so both browser contexts and Node test harnesses work cleanly.
 * Returns `null` when storage is unavailable or blocked (e.g. `SecurityError`).
 */
export function resolveBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    // Private browsing, blocked storage, or SecurityError from a storage getter.
  }
  return null;
}

/**
 * Synchronously writes a pre-serialized string value to Web Storage.
 * Never throws; returns a typed status distinguishing unavailable storage,
 * quota exhaustion, and other write failures.
 */
export function writeStringStorage(
  key: string,
  value: string,
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): StorageWriteResult {
  if (!storage) {
    return { ok: false, quotaExceeded: false, unavailable: true };
  }
  try {
    storage.setItem(key, value);
    return { ok: true, quotaExceeded: false, unavailable: false };
  } catch (err) {
    return {
      ok: false,
      quotaExceeded: isQuotaExceededError(err),
      unavailable: false,
    };
  }
}

/**
 * Synchronously serializes `value` as JSON and writes it to Web Storage.
 * Never throws; returns a typed status distinguishing unavailable storage,
 * quota exhaustion, and other write failures.
 */
export function writeJsonStorage(
  key: string,
  value: unknown,
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): StorageWriteResult {
  if (!storage) {
    return { ok: false, quotaExceeded: false, unavailable: true };
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch (err) {
    return {
      ok: false,
      quotaExceeded: isQuotaExceededError(err),
      unavailable: false,
    };
  }
  return writeStringStorage(key, serialized, storage);
}
