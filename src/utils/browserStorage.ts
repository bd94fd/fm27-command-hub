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

export interface TabStorageLike extends StorageLike {
  readonly length?: number;
  key?(index: number): string | null;
}

export interface StorageWriteResult {
  ok: boolean;
  quotaExceeded: boolean;
  unavailable: boolean;
}

export interface DemoStorageSession {
  isDemoMode: boolean;
  storage: StorageLike | null;
  sessionResetNonce?: number;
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
  const { name, code, message } = err as { name?: string; code?: number; message?: string };
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014 ||
    (typeof message === 'string' && message.toLowerCase().includes('quota'))
  );
}

interface DemoSessionStorageEntry {
  token: symbol;
  storage: StorageLike | null;
}

const activeDemoSessionStack: DemoSessionStorageEntry[] = [];

/**
 * Registers or updates an active Demo Mode storage scope for `token`.
 * While any Demo Mode scope is active, `resolveBrowserStorage()` returns the
 * top-most scope's ephemeral storage adapter instead of real `localStorage`.
 */
export function activateDemoSessionStorage(token: symbol, storage: StorageLike | null): void {
  const existingIndex = activeDemoSessionStack.findIndex((entry) => entry.token === token);
  if (existingIndex >= 0) {
    activeDemoSessionStack[existingIndex] = { token, storage };
    return;
  }
  activeDemoSessionStack.push({ token, storage });
}

/**
 * Removes the Demo Mode storage scope registered under `token`.
 */
export function deactivateDemoSessionStorage(token: symbol): void {
  const existingIndex = activeDemoSessionStack.findIndex((entry) => entry.token === token);
  if (existingIndex >= 0) {
    activeDemoSessionStack.splice(existingIndex, 1);
  }
}

/**
 * Returns `true` while an active Demo Mode storage scope is registered.
 */
export function isDemoSessionStorageActive(): boolean {
  return activeDemoSessionStack.length > 0;
}

function resolveBrowserGlobal<T>(key: 'localStorage' | 'indexedDB' | 'sessionStorage'): T | null {
  try {
    return ((typeof window !== 'undefined' && window[key]) ||
      (typeof globalThis !== 'undefined' && globalThis[key]) ||
      null) as unknown as T | null;
  } catch {
    // Private browsing, blocked storage, or SecurityError from a storage getter.
    return null;
  }
}

/**
 * Resolves real persistent browser `localStorage` inside a single `try/catch` guard,
 * bypassing any active Demo Mode storage scope.
 * Reserve this helper for explicit real-campaign lifecycle transitions (such as
 * restoring real state on Demo Mode exit) and real persistence/backup services.
 */
export function resolvePersistentBrowserStorage(): StorageLike | null {
  return resolveBrowserGlobal<StorageLike>('localStorage');
}

/**
 * Resolves persistent browser `localStorage` for device-wide global preferences
 * (`fm27_usage_signals_v1`, `fm27_return_signals_v1`, `fm27_hub_access_token_v1`,
 * `fm27_developer_diagnostics_v1`, `fm27_pwa_install_dismissed_v1`) so they bypass
 * Demo Mode's ephemeral storage shadow while preserving the single `try/catch`
 * guard against `SecurityError` or blocked storage.
 */
export function resolveDevicePreferenceStorage(): StorageLike | null {
  return resolvePersistentBrowserStorage();
}

/**
 * Resolves tab-scoped browser `sessionStorage` inside a single `try/catch` guard,
 * returning `null` when unavailable or blocked by a throwing `SecurityError` getter.
 */
export function resolveTabSessionStorage(): TabStorageLike | null {
  return resolveBrowserGlobal<TabStorageLike>('sessionStorage');
}

/**
 * Safely removes all keys matching any prefix in `prefixes` from a Web Storage
 * instance without throwing when storage is unavailable or blocked.
 */
export function removeStorageKeysByPrefix(
  storage: TabStorageLike | null,
  prefixes: readonly string[],
): void {
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    return;
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Blocked or throwing storage must never interrupt privacy cleanup.
  }
}

/**
 * Resolves the browser `indexedDB` factory inside a single `try/catch` guard,
 * returning `null` when unavailable or blocked by a throwing `SecurityError` getter.
 */
export function resolveIndexedDbFactory(): IDBFactory | null {
  return resolveBrowserGlobal<IDBFactory>('indexedDB');
}

/**
 * Resolves the active browser Web Storage adapter.
 * When Demo Mode is active, returns the active ephemeral memory adapter so callers
 * never read or mutate real `window.localStorage`. Otherwise resolves persistent
 * browser `localStorage` inside a single `try/catch` guard.
 */
export function resolveBrowserStorage(): StorageLike | null {
  if (activeDemoSessionStack.length > 0) {
    return activeDemoSessionStack[activeDemoSessionStack.length - 1].storage;
  }
  return resolvePersistentBrowserStorage();
}

const writeResult = (
  ok: boolean,
  quotaExceeded = false,
  unavailable = false,
): StorageWriteResult => ({ ok, quotaExceeded, unavailable });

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
  if (!storage) return writeResult(false, false, true);
  try {
    storage.setItem(key, value);
    return writeResult(true);
  } catch (err) {
    return writeResult(false, isQuotaExceededError(err));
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
  if (!storage) return writeResult(false, false, true);
  try {
    return writeStringStorage(key, JSON.stringify(value), storage);
  } catch (err) {
    return writeResult(false, isQuotaExceededError(err));
  }
}

/**
 * Resolves an ephemeral storage adapter for Demo Mode sessions, falling back to
 * a fresh in-memory adapter when `storage` is `null` or points at the active
 * browser storage so Demo Mode never mutates `window.localStorage`.
 */
export function resolveEphemeralDemoStorage(storage: StorageLike | null): StorageLike {
  if (storage && isMemoryStorage(storage)) {
    return storage;
  }
  const browserStorage = resolveBrowserStorage();
  if (storage && storage !== browserStorage) {
    return storage;
  }
  return createMemoryStorage();
}

/**
 * Builds a nonce-scoped Demo Mode storage key so session resets cleanly
 * isolate subsequent writes without touching prior session entries.
 */
export function buildDemoStorageKey(baseKey: string, sessionResetNonce?: number): string {
  return sessionResetNonce === undefined ? baseKey : `${baseKey}::${sessionResetNonce}`;
}

/**
 * Synchronously reads and parses a JSON array from Web Storage, filtering items
 * through `isItem`. Returns `[]` when storage is unavailable, `getItem` throws,
 * or the stored payload is missing, malformed, or not an array.
 */
export function readJsonArrayStorage<T>(
  storage: ReadonlyStorage | null,
  key: string,
  isItem: (item: unknown) => item is T,
): T[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isItem);
  } catch {
    return [];
  }
}
