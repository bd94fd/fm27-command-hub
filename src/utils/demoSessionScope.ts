/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Minimal zero-dependency Demo Mode storage scope registry.
 * Kept separate from `browserStorage.ts` so `AppErrorBoundary.tsx` can snapshot
 * `isDemoSessionStorageActive()` in the thin root entry without pulling
 * `browserStorage.ts` out of `hub-shared-core`.
 */

import type { StorageLike } from './browserStorage';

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

/**
 * Returns the active Demo Mode storage adapter when a scope is active, or
 * `undefined` when no Demo Mode scope is registered.
 */
export function getActiveDemoSessionStorage(): StorageLike | null | undefined {
  return activeDemoSessionStack.length > 0
    ? activeDemoSessionStack[activeDemoSessionStack.length - 1].storage
    : undefined;
}
