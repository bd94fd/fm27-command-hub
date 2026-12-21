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
  buildDemoStorageKey,
  readJsonArrayStorage,
  resolveEphemeralDemoStorage,
  writeJsonStorage,
  type DemoStorageSession,
  type StorageLike,
} from '../utils/browserStorage';
import {
  MAX_SNAPSHOT_POINTS,
  clearSaveHistoryPoints,
  deleteSaveHistoryPoint,
  listLatestSaveHistoryPoints,
  listSaveHistoryPoints,
  putSaveHistoryPoint,
  type SaveHistoryPoint,
} from './saveCache';

export const DEMO_SNAPSHOT_HISTORY_STORAGE_KEY = 'fm27_demo_snapshot_history_v1';

export type SnapshotHistoryStorageSession = DemoStorageSession;

export interface SnapshotHistoryStorageAdapter {
  listSaveHistoryPoints: () => Promise<SaveHistoryPoint[]>;
  listLatestSaveHistoryPoints: (limit: number, clubName?: string) => Promise<SaveHistoryPoint[]>;
  putSaveHistoryPoint: (point: SaveHistoryPoint) => Promise<boolean>;
  deleteSaveHistoryPoint: (cacheKey: string) => Promise<boolean>;
  clearSaveHistoryPoints: () => Promise<boolean>;
}

function sortNewestFirst(points: ReadonlyArray<SaveHistoryPoint>): SaveHistoryPoint[] {
  return [...points].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
}

function isSaveHistoryPoint(item: unknown): item is SaveHistoryPoint {
  return (
    Boolean(item) &&
    typeof item === 'object' &&
    !Array.isArray(item) &&
    typeof (item as Partial<SaveHistoryPoint>).cacheKey === 'string' &&
    Array.isArray((item as Partial<SaveHistoryPoint>).players)
  );
}

function readDemoSnapshots(storage: StorageLike, storageKey: string): SaveHistoryPoint[] {
  return sortNewestFirst(readJsonArrayStorage(storage, storageKey, isSaveHistoryPoint));
}

function writeDemoSnapshots(
  storage: StorageLike,
  storageKey: string,
  points: ReadonlyArray<SaveHistoryPoint>,
): boolean {
  const pruned = sortNewestFirst(points).slice(0, MAX_SNAPSHOT_POINTS);
  return writeJsonStorage(storageKey, pruned, storage).ok;
}

export function createSnapshotHistoryStorageAdapter(
  session: SnapshotHistoryStorageSession,
): SnapshotHistoryStorageAdapter {
  if (!session.isDemoMode) {
    return {
      listSaveHistoryPoints,
      listLatestSaveHistoryPoints,
      putSaveHistoryPoint,
      deleteSaveHistoryPoint,
      clearSaveHistoryPoints,
    };
  }

  const demoStorage = resolveEphemeralDemoStorage(session.storage);
  const storageKey = buildDemoStorageKey(
    DEMO_SNAPSHOT_HISTORY_STORAGE_KEY,
    session.sessionResetNonce,
  );

  return {
    listSaveHistoryPoints: async (): Promise<SaveHistoryPoint[]> =>
      readDemoSnapshots(demoStorage, storageKey),

    listLatestSaveHistoryPoints: async (
      limit: number,
      clubName?: string,
    ): Promise<SaveHistoryPoint[]> => {
      const normalizedLimit = Math.max(0, Math.floor(limit));
      if (normalizedLimit === 0) return [];
      const snapshots = readDemoSnapshots(demoStorage, storageKey);
      const clubFilter = typeof clubName === 'string' ? clubName.trim().toLowerCase() : '';
      const matched = clubFilter
        ? snapshots.filter((item) => (item.clubName || '').trim().toLowerCase() === clubFilter)
        : snapshots;
      return matched.slice(0, normalizedLimit);
    },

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
