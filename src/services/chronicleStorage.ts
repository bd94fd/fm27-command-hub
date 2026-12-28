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
  buildDemoStorageKey,
  readJsonArrayStorage,
  resolveEphemeralDemoStorage,
  writeJsonStorage,
  type DemoStorageSession,
} from '../utils/browserStorage';
import { normalizeChronicleClubScope } from '../utils/chronicleScope';
import type { ChronicleChapter, SaveHistoryPoint } from './saveCache';

const loadSaveCache = () => import('./saveCache');

export const DEMO_CHRONICLE_STORAGE_KEY = 'fm27_demo_chronicle_chapters_v1';

export type ChronicleStorageSession = DemoStorageSession;

export interface ChronicleStorageAdapter {
  listChapters: (clubName: string) => Promise<ChronicleChapter[]>;
  listAllChapters: () => Promise<ChronicleChapter[]>;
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

function sortAllChapters(chapters: ChronicleChapter[]): ChronicleChapter[] {
  return [...chapters].sort(
    (a, b) =>
      a.clubScope.localeCompare(b.clubScope) ||
      a.sortOrder - b.sortOrder ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

function isChronicleChapter(item: unknown): item is ChronicleChapter {
  return (
    Boolean(item) &&
    typeof item === 'object' &&
    !Array.isArray(item) &&
    typeof (item as Partial<ChronicleChapter>).id === 'string' &&
    ((item as Partial<ChronicleChapter>).id?.trim().length ?? 0) > 0
  );
}

export function createChronicleStorageAdapter(
  session: ChronicleStorageSession,
): ChronicleStorageAdapter {
  if (!session.isDemoMode) {
    return {
      listChapters: async (clubName) => (await loadSaveCache()).listChronicleChapters(clubName),
      listAllChapters: async () => (await loadSaveCache()).listAllChronicleChapters(),
      putChapter: async (chapter) => (await loadSaveCache()).putChronicleChapter(chapter),
      deleteChapter: async (id) => (await loadSaveCache()).deleteChronicleChapter(id),
      saveChaptersOrder: async (clubName, orderedIds) =>
        (await loadSaveCache()).saveChronicleChaptersOrder(clubName, orderedIds),
      clearChapters: async (clubName) => (await loadSaveCache()).clearChronicleChapters(clubName),
      listHistoryPoints: async () => (await loadSaveCache()).listSaveHistoryPoints(),
    };
  }

  const demoStorage = resolveEphemeralDemoStorage(session.storage);
  const storageKey = buildDemoStorageKey(DEMO_CHRONICLE_STORAGE_KEY, session.sessionResetNonce);

  return {
    listChapters: async (clubName: string): Promise<ChronicleChapter[]> => {
      const scope = normalizeChronicleClubScope(clubName);
      const all = readJsonArrayStorage(demoStorage, storageKey, isChronicleChapter);
      return sortChapters(all.filter((row) => row.clubScope === scope));
    },

    listAllChapters: async (): Promise<ChronicleChapter[]> => {
      const all = readJsonArrayStorage(demoStorage, storageKey, isChronicleChapter);
      return sortAllChapters(all);
    },

    putChapter: async (chapter: ChronicleChapter): Promise<boolean> => {
      const normalized: ChronicleChapter = {
        ...chapter,
        clubScope: normalizeChronicleClubScope(chapter.clubScope),
        updatedAt: chapter.updatedAt || new Date().toISOString(),
      };
      const all = readJsonArrayStorage(demoStorage, storageKey, isChronicleChapter);
      const next = all.some((row) => row.id === normalized.id)
        ? all.map((row) => (row.id === normalized.id ? normalized : row))
        : [...all, normalized];
      return writeJsonStorage(storageKey, next, demoStorage).ok;
    },

    deleteChapter: async (id: string): Promise<boolean> => {
      const all = readJsonArrayStorage(demoStorage, storageKey, isChronicleChapter);
      const next = all.filter((row) => row.id !== id);
      return writeJsonStorage(storageKey, next, demoStorage).ok;
    },

    saveChaptersOrder: async (
      clubName: string,
      orderedIds: ReadonlyArray<string>,
    ): Promise<boolean> => {
      const scope = normalizeChronicleClubScope(clubName);
      const all = readJsonArrayStorage(demoStorage, storageKey, isChronicleChapter);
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
      return writeJsonStorage(storageKey, next, demoStorage).ok;
    },

    clearChapters: async (clubName?: string): Promise<boolean> => {
      if (!clubName) {
        return writeJsonStorage(storageKey, [], demoStorage).ok;
      }
      const scope = normalizeChronicleClubScope(clubName);
      const all = readJsonArrayStorage(demoStorage, storageKey, isChronicleChapter);
      const next = all.filter((row) => row.clubScope !== scope);
      return writeJsonStorage(storageKey, next, demoStorage).ok;
    },

    listHistoryPoints: async (): Promise<SaveHistoryPoint[]> => [],
  };
}
