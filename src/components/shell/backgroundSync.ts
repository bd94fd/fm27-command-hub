/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useSyncExternalStore } from 'react';

/** Progress of a background .fm sync, shared by the header CTA and the pill. */
export interface BackgroundSyncStatus {
  label: string;
  clubCoreReady: boolean;
  progressPct?: number;
  paused?: boolean;
}

type BackgroundSyncListener = () => void;

let currentStatus: BackgroundSyncStatus | null = null;
const listeners = new Set<BackgroundSyncListener>();

export function getBackgroundSyncStatus(): BackgroundSyncStatus | null {
  return currentStatus;
}

export function setBackgroundSyncStatus(next: BackgroundSyncStatus | null): void {
  if (Object.is(currentStatus, next)) return;
  currentStatus = next;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeBackgroundSync(listener: BackgroundSyncListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useBackgroundSyncStatus(): BackgroundSyncStatus | null {
  return useSyncExternalStore(
    subscribeBackgroundSync,
    getBackgroundSyncStatus,
    getBackgroundSyncStatus,
  );
}

export function __resetBackgroundSyncForTests(): void {
  currentStatus = null;
  listeners.clear();
}
