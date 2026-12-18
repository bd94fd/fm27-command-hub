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
  if (storage && isMemoryStorage(storage)) {
    return storage;
  }
  const browserStorage = resolveBrowserStorage();
  if (storage && storage !== browserStorage) {
    return storage;
  }
  return createMemoryStorage();
}

function demoStorageKey(sessionResetNonce: number | undefined): string {
  return sessionResetNonce === undefined
    ? DEMO_SNAPSHOT_HISTORY_STORAGE_KEY
    : `${DEMO_SNAPSHOT_HISTORY_STORAGE_KEY}::${sessionResetNonce}`;
}

function readDemoSnapshots(storage: StorageLike, storageKey: string): SaveHistoryPoint[] {
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return sortNewestFirst(
      parsed.filter(
        (item): item is SaveHistoryPoint =>
          Boolean(item) &&
          typeof item === 'object' &&
          !Array.isArray(item) &&
          typeof (item as Partial<SaveHistoryPoint>).cacheKey === 'string' &&
          Array.isArray((item as Partial<SaveHistoryPoint>).players),
      ),
    );
  } catch {
    return [];
  }
}

function writeDemoSnapshots(
  storage: StorageLike,
  storageKey: string,
  points: ReadonlyArray<SaveHistoryPoint>,
): boolean {
  try {
    const pruned = sortNewestFirst(points).slice(0, MAX_SNAPSHOT_POINTS);
    storage.setItem(storageKey, JSON.stringify(pruned));
    return true;
  } catch {
    return false;
  }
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
  const storageKey = demoStorageKey(session.sessionResetNonce);

  return {
    listSaveHistoryPoints: async (): Promise<SaveHistoryPoint[]> =>
      readDemoSnapshots(demoStorage, storageKey),

    putSaveHistoryPoint: async (point: SaveHistoryPoint): Promise<boolean> => {
      const existing = readDemoSnapshots(demoStorage, storageKey);
      const next = existing.some((row) => row.cacheKey === point.cacheKey)
        ? existing.map((row) => (row.cacheKey === point.cacheKey ? point : row))
        : [point, ...existing];
      return writeDemoSnapshots(demoStorage, storageKey, next);
    },

    deleteSaveHistoryPoint: async (cacheKey: string): Promise<boolean> => {
      const existing = readDemoSnapshots(demoStorage, storageKey);
      const next = existing.filter((row) => row.cacheKey !== cacheKey);
      return writeDemoSnapshots(demoStorage, storageKey, next);
    },

    clearSaveHistoryPoints: async (): Promise<boolean> =>
      writeDemoSnapshots(demoStorage, storageKey, []),
  };
}
