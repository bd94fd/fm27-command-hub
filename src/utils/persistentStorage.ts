/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type StoragePersistenceStatus = 'persisted' | 'best-effort' | 'unsupported';

let persistRequestedThisSession = false;
let pendingPersistRequest: Promise<StoragePersistenceStatus> | null = null;

/**
 * Resets per-session persistent-storage state. Intended for unit tests only.
 */
export function resetPersistentStorageSessionForTests(): void {
  persistRequestedThisSession = false;
  pendingPersistRequest = null;
}

/**
 * Reads whether browser storage for this origin is currently persisted,
 * best-effort, or unsupported by the browser environment.
 */
export async function getStoragePersistenceStatus(): Promise<StoragePersistenceStatus> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.persisted !== 'function'
    ) {
      return 'unsupported';
    }
    const persisted = await navigator.storage.persisted();
    return persisted ? 'persisted' : 'best-effort';
  } catch {
    return 'unsupported';
  }
}

/**
 * Requests persistent browser storage at most once per session when supported
 * and not already persisted. Never throws or blocks callers.
 */
export async function requestPersistentStorageOnce(): Promise<StoragePersistenceStatus> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persisted !== 'function'
  ) {
    return 'unsupported';
  }

  if (pendingPersistRequest) {
    return pendingPersistRequest;
  }

  if (persistRequestedThisSession) {
    return getStoragePersistenceStatus();
  }

  pendingPersistRequest = (async (): Promise<StoragePersistenceStatus> => {
    try {
      const alreadyPersisted = await navigator.storage.persisted();
      persistRequestedThisSession = true;
      if (alreadyPersisted) {
        return 'persisted';
      }
      if (typeof navigator.storage.persist !== 'function') {
        return 'unsupported';
      }
      const granted = await navigator.storage.persist();
      return granted ? 'persisted' : 'best-effort';
    } catch {
      persistRequestedThisSession = true;
      return 'unsupported';
    } finally {
      pendingPersistRequest = null;
    }
  })();

  return pendingPersistRequest;
}
