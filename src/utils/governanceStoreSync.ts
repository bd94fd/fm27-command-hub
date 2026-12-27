/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight storage-scoped same-tab notification bus for governance/tactic
 * companion stores (`tacticRoleOverrides` and `binaryDictionary`).
 * Keyed by `StorageLike` object identity via `WeakMap` so Demo Mode memory
 * storage never leaks events to or from persistent browser storage.
 */

import { publishCrossTabUpdate, subscribeCrossTabStore } from '../services/crossTabSync';
import { isMemoryStorage, resolveBrowserStorage, type ReadonlyStorage } from './browserStorage';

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

const resolveSyncStorage = (storage?: SyncStorageIdentity | null): SyncStorageIdentity | null =>
  storage === undefined ? resolveBrowserStorage() : storage;

export function notifyGovernanceStoreUpdated(
  storeId: GovernanceSyncStoreId,
  storage?: SyncStorageIdentity | null,
): void {
  const resolved = resolveSyncStorage(storage);
  const listeners = resolved ? sameTabListenersByStorage.get(resolved)?.get(storeId) : undefined;
  if (listeners) for (const listener of [...listeners]) listener();
}

export function notifyAndPublishStoreUpdated(
  storeId: GovernanceSyncStoreId,
  storage?: SyncStorageIdentity | null,
): void {
  notifyGovernanceStoreUpdated(storeId, storage);
  if (!isMemoryStorage(storage)) publishCrossTabUpdate(storeId);
}

export function subscribeGovernanceStoreUpdates(
  storeIds: readonly GovernanceSyncStoreId[],
  listener: () => void,
  storage?: SyncStorageIdentity | null,
): () => void {
  const resolved = resolveSyncStorage(storage);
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

export function subscribeStoreUpdates(
  storeIds: readonly GovernanceSyncStoreId[],
  listener: () => void,
  storage?: SyncStorageIdentity | null,
  deferCrossTab?: boolean,
): () => void {
  const resolved = resolveSyncStorage(storage);
  const unsubs: Array<() => void> = [subscribeGovernanceStoreUpdates(storeIds, listener, resolved)];
  let cancelled = false;
  if (resolved && !isMemoryStorage(resolved)) {
    const attach = () => {
      if (!cancelled) {
        for (const id of storeIds) unsubs.push(subscribeCrossTabStore(id, listener));
      }
    };
    if (deferCrossTab) void Promise.resolve().then(attach);
    else attach();
  }
  return () => {
    cancelled = true;
    for (const unsub of unsubs) unsub();
  };
}
