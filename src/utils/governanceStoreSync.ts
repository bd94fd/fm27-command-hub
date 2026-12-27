/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight storage-scoped same-tab notification bus for governance/tactic
 * companion stores (`tacticRoleOverrides` and `binaryDictionary`).
 * Keyed by `StorageLike` object identity via `WeakMap` so Demo Mode memory
 * storage never leaks events to or from persistent browser storage.
 */

import { resolveBrowserStorage, type ReadonlyStorage } from './browserStorage';

export type GovernanceSyncStoreId =
  | 'tacticRoleOverrides'
  | 'binaryDictionary'
  | 'radarDismissals'
  | 'shortlistAgentQuotes'
  | 'mentoringPlan';

export type SyncStorageIdentity = ReadonlyStorage | Pick<Storage, 'setItem'>;

const sameTabListenersByStorage = new WeakMap<
  object,
  Map<GovernanceSyncStoreId, Set<() => void>>
>();

export function notifyGovernanceStoreUpdated(
  storeId: GovernanceSyncStoreId,
  storage?: SyncStorageIdentity | null,
): void {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  const listeners = resolved ? sameTabListenersByStorage.get(resolved)?.get(storeId) : undefined;
  if (listeners) for (const listener of [...listeners]) listener();
}

export function subscribeGovernanceStoreUpdates(
  storeIds: readonly GovernanceSyncStoreId[],
  listener: () => void,
  storage?: SyncStorageIdentity | null,
): () => void {
  const resolved = storage === undefined ? resolveBrowserStorage() : storage;
  if (!resolved || storeIds.length === 0) return () => {};
  const uniqueIds = [...new Set(storeIds)];
  let byStore = sameTabListenersByStorage.get(resolved);
  if (!byStore) sameTabListenersByStorage.set(resolved, (byStore = new Map()));
  for (const storeId of uniqueIds) {
    let listeners = byStore.get(storeId);
    if (!listeners) byStore.set(storeId, (listeners = new Set()));
    listeners.add(listener);
  }
  const targetByStore = byStore;
  return () => {
    for (const storeId of uniqueIds) {
      const listeners = targetByStore.get(storeId);
      if (listeners) {
        listeners.delete(listener);
        if (listeners.size === 0) targetByStore.delete(storeId);
      }
    }
    if (targetByStore.size === 0) sameTabListenersByStorage.delete(resolved);
  };
}
