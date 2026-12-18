/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Session-scoped Save Chronicle storage adapter (Roadmap: R424).
 * Real sessions read and write `chronicle_chapters` in IndexedDB via
 * `saveCache.ts`; Demo Mode sessions store chapters in the ephemeral in-memory
 * `StorageLike` provided by `WorkspaceSessionContext` so Demo Mode edits never
 * touch IndexedDB or `window.localStorage`, stay shared between
 * `SaveChroniclePanel` and `ShareReportModal`, and clear cleanly when
 * `sessionResetNonce` changes.
 */

import {
  createMemoryStorage,
  isMemoryStorage,
  resolveBrowserStorage,
  type StorageLike,
} from '../utils/browserStorage';
import {
  clearChronicleChapters,
  deleteChronicleChapter,
  listChronicleChapters,
  listSaveHistoryPoints,
  normalizeChronicleClubScope,
  putChronicleChapter,
  saveChronicleChaptersOrder,
  type ChronicleChapter,
  type SaveHistoryPoint,
} from './saveCache';

export const DEMO_CHRONICLE_STORAGE_KEY = 'fm27_demo_chronicle_chapters_v1';

export interface ChronicleStorageSession {
  isDemoMode: boolean;
  storage: StorageLike | null;
  sessionResetNonce?: number;
}

export interface ChronicleStorageAdapter {
  listChapters: (clubName: string) => Promise<ChronicleChapter[]>;
  putChapter: (chapter: ChronicleChapter) => Promise<boolean>;
  deleteChapter: (id: string) => Promise<boolean>;
  saveChaptersOrder: (clubName: string, orderedIds: ReadonlyArray<string>) => Promise<boolean>;
  clearChapters: (clubName?: string) => Promise<boolean>;
  listHistoryPoints: () => Promise<SaveHistoryPoint[]>;
}

function sortChapters(chapters: ChronicleChapter[]): ChronicleChapter[] {
  return [...chapters].sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.createdAt.localeCompare(b.createdAt);
  });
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
    ? DEMO_CHRONICLE_STORAGE_KEY
    : `${DEMO_CHRONICLE_STORAGE_KEY}::${sessionResetNonce}`;
}

function readDemoChapters(storage: StorageLike, storageKey: string): ChronicleChapter[] {
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ChronicleChapter =>
        Boolean(item) &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        typeof (item as Partial<ChronicleChapter>).id === 'string' &&
        ((item as Partial<ChronicleChapter>).id?.trim().length ?? 0) > 0,
    );
  } catch {
    return [];
  }
}

function writeDemoChapters(
  storage: StorageLike,
  storageKey: string,
  chapters: ReadonlyArray<ChronicleChapter>,
): boolean {
  try {
    storage.setItem(storageKey, JSON.stringify(chapters));
    return true;
  } catch {
    return false;
  }
}

export function createChronicleStorageAdapter(
  session: ChronicleStorageSession,
): ChronicleStorageAdapter {
  if (!session.isDemoMode) {
    return {
      listChapters: listChronicleChapters,
      putChapter: putChronicleChapter,
      deleteChapter: deleteChronicleChapter,
      saveChaptersOrder: saveChronicleChaptersOrder,
      clearChapters: clearChronicleChapters,
      listHistoryPoints: listSaveHistoryPoints,
    };
  }

  const demoStorage = resolveEphemeralDemoStorage(session.storage);
  const storageKey = demoStorageKey(session.sessionResetNonce);

  return {
    listChapters: async (clubName: string): Promise<ChronicleChapter[]> => {
      const scope = normalizeChronicleClubScope(clubName);
      const all = readDemoChapters(demoStorage, storageKey);
      return sortChapters(all.filter((row) => row.clubScope === scope));
    },

    putChapter: async (chapter: ChronicleChapter): Promise<boolean> => {
      const normalized: ChronicleChapter = {
        ...chapter,
        clubScope: normalizeChronicleClubScope(chapter.clubScope),
        updatedAt: chapter.updatedAt || new Date().toISOString(),
      };
      const all = readDemoChapters(demoStorage, storageKey);
      const next = all.some((row) => row.id === normalized.id)
        ? all.map((row) => (row.id === normalized.id ? normalized : row))
        : [...all, normalized];
      return writeDemoChapters(demoStorage, storageKey, next);
    },

    deleteChapter: async (id: string): Promise<boolean> => {
      const all = readDemoChapters(demoStorage, storageKey);
      const next = all.filter((row) => row.id !== id);
      return writeDemoChapters(demoStorage, storageKey, next);
    },

    saveChaptersOrder: async (
      clubName: string,
      orderedIds: ReadonlyArray<string>,
    ): Promise<boolean> => {
      const scope = normalizeChronicleClubScope(clubName);
      const all = readDemoChapters(demoStorage, storageKey);
      const clubChapters = sortChapters(all.filter((row) => row.clubScope === scope));
      if (clubChapters.length === 0) return true;
      const orderMap = new Map<string, number>();
      orderedIds.forEach((id, index) => orderMap.set(id, index));
      const nowIso = new Date().toISOString();
      const updatedById = new Map<string, ChronicleChapter>();
      clubChapters.forEach((chapter, index) => {
        updatedById.set(chapter.id, {
          ...chapter,
          sortOrder: orderMap.has(chapter.id)
            ? (orderMap.get(chapter.id) as number)
            : clubChapters.length + index,
          updatedAt: nowIso,
        });
      });
      const next = all.map((row) => updatedById.get(row.id) ?? row);
      return writeDemoChapters(demoStorage, storageKey, next);
    },

    clearChapters: async (clubName?: string): Promise<boolean> => {
      if (!clubName) {
        return writeDemoChapters(demoStorage, storageKey, []);
      }
      const scope = normalizeChronicleClubScope(clubName);
      const all = readDemoChapters(demoStorage, storageKey);
      const next = all.filter((row) => row.clubScope !== scope);
      return writeDemoChapters(demoStorage, storageKey, next);
    },

    listHistoryPoints: async (): Promise<SaveHistoryPoint[]> => [],
  };
}
