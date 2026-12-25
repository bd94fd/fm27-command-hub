/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight storage-scoped same-tab notification bus for governance/tactic
 * companion stores (`tacticRoleOverrides` and `binaryDictionary`).
 * Keyed by `StorageLike` object identity via `WeakMap` so Demo Mode memory
 * storage never leaks events to or from persistent browser storage.
 */

import { resolveBrowserStorage, type StorageLike } from './browserStorage';

export type GovernanceSyncStoreId = 'tacticRoleOverrides' | 'binaryDictionary';

const sameTabListenersByStorage = new WeakMap<
  StorageLike,
  Map<GovernanceSyncStoreId, Set<() => void>>
>();

export function notifyGovernanceStoreUpdated(
  storeId: GovernanceSyncStoreId,
  storage?: StorageLike | null,
): void {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (!resolved) return;
  const byStore = sameTabListenersByStorage.get(resolved);
  const listeners = byStore?.get(storeId);
  if (!listeners || listeners.size === 0) return;
  for (const listener of [...listeners]) {
    listener();
  }
}

export function subscribeGovernanceStoreUpdates(
  storeIds: readonly GovernanceSyncStoreId[],
  listener: () => void,
  storage?: StorageLike | null,
): () => void {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (!resolved || storeIds.length === 0) {
    return () => {};
  }
  const uniqueIds = [...new Set(storeIds)];
  let byStore = sameTabListenersByStorage.get(resolved);
  if (!byStore) {
    byStore = new Map();
    sameTabListenersByStorage.set(resolved, byStore);
  }
  for (const storeId of uniqueIds) {
    let listeners = byStore.get(storeId);
    if (!listeners) {
      listeners = new Set();
      byStore.set(storeId, listeners);
    }
    listeners.add(listener);
  }
  const targetByStore = byStore;
  return () => {
    for (const storeId of uniqueIds) {
      const listeners = targetByStore.get(storeId);
      if (!listeners) continue;
      listeners.delete(listener);
      if (listeners.size === 0) {
        targetByStore.delete(storeId);
      }
    }
    if (targetByStore.size === 0) {
      sameTabListenersByStorage.delete(resolved);
    }
  };
}
