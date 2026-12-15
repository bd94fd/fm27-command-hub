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
