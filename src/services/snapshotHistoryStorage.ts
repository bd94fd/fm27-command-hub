/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Session-scoped Snapshot History storage adapter (Roadmap: R486).
 * Real sessions read and write `snapshot_history` in IndexedDB via
 * `saveCache.ts`; Demo Mode sessions store snapshots in the ephemeral in-memory
 * `StorageLike` provided by `WorkspaceSessionContext` keyed by
 * `sessionResetNonce` so Demo Mode views, deletes, restores, and clears never
 * touch real IndexedDB or `window.localStorage`.
 */

import {
  createMemoryStorage,
  isMemoryStorage,
  resolveBrowserStorage,
  type StorageLike,
} from '../utils/browserStorage';
import {
  MAX_SNAPSHOT_POINTS,
  clearSaveHistoryPoints,
  deleteSaveHistoryPoint,
  listSaveHistoryPoints,
  putSaveHistoryPoint,
  type SaveHistoryPoint,
} from './saveCache';

export const DEMO_SNAPSHOT_HISTORY_STORAGE_KEY = 'fm27_demo_snapshot_history_v1';

export interface SnapshotHistoryStorageSession {
  isDemoMode: boolean;
  storage: StorageLike | null;
  sessionResetNonce?: number;
}

export interface SnapshotHistoryStorageAdapter {
  listSaveHistoryPoints: () => Promise<SaveHistoryPoint[]>;
  putSaveHistoryPoint: (point: SaveHistoryPoint) => Promise<boolean>;
  deleteSaveHistoryPoint: (cacheKey: string) => Promise<boolean>;
  clearSaveHistoryPoints: () => Promise<boolean>;
}

function sortNewestFirst(points: ReadonlyArray<SaveHistoryPoint>): SaveHistoryPoint[] {
  return [...points].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
}

function resolveEphemeralDemoStorage(storage: StorageLike | null): StorageLike {
  if (storage && (isMemoryStorage(storage) || storage !== resolveBrowserStorage())) {
    return storage;
  }
  return createMemoryStorage();
}

export function createSnapshotHistoryStorageAdapter(
  session: SnapshotHistoryStorageSession,
): SnapshotHistoryStorageAdapter {
  if (!session.isDemoMode) {
    return {
      listSaveHistoryPoints,
      putSaveHistoryPoint,
      deleteSaveHistoryPoint,
      clearSaveHistoryPoints,
    };
  }

  const demoStorage = resolveEphemeralDemoStorage(session.storage);
  const storageKey =
    session.sessionResetNonce === undefined
      ? DEMO_SNAPSHOT_HISTORY_STORAGE_KEY
      : `${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::${session.sessionResetNonce}`;

  const read = (): SaveHistoryPoint[] => {
    try {
      const parsed: unknown = JSON.parse(demoStorage.getItem(storageKey) || 'null');
      return Array.isArray(parsed)
        ? sortNewestFirst(
            parsed.filter(
              (item): item is SaveHistoryPoint =>
                Boolean(item) &&
                typeof item === 'object' &&
                !Array.isArray(item) &&
                typeof (item as Partial<SaveHistoryPoint>).cacheKey === 'string' &&
                Array.isArray((item as Partial<SaveHistoryPoint>).players),
            ),
          )
        : [];
    } catch {
      return [];
    }
  };

  const write = (points: ReadonlyArray<SaveHistoryPoint>): boolean => {
    try {
      demoStorage.setItem(
        storageKey,
        JSON.stringify(sortNewestFirst(points).slice(0, MAX_SNAPSHOT_POINTS)),
      );
      return true;
    } catch {
      return false;
    }
  };

  return {
    listSaveHistoryPoints: async () => read(),
    putSaveHistoryPoint: async (point) =>
      write([point, ...read().filter((row) => row.cacheKey !== point.cacheKey)]),
    deleteSaveHistoryPoint: async (cacheKey) =>
      write(read().filter((row) => row.cacheKey !== cacheKey)),
    clearSaveHistoryPoints: async () => write([]),
  };
}
