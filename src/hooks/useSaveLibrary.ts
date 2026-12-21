/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R604: Lightweight Save Library hook shell for CommandHubApp. All runtime
 * IndexedDB, validation, career-switching, and deletion logic lives in
 * `./saveLibraryRuntime` and loads dynamically when the Save Library is used.
 */

import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import type { SaveLibraryEntry } from '../services/saveCache';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import type { ApplyDecodedSaveOptions } from './fmSaveImportRuntime';
import type { FeedbackTone } from '../utils/feedbackBus';
import type { SaveLibraryRuntimeDeps } from './saveLibraryRuntime';

export type { SaveLibraryRuntimeDeps } from './saveLibraryRuntime';

export function matchActiveSaveLibraryKey(
  entries: readonly SaveLibraryEntry[],
  activeSaveKey: string | null,
  clubName: string,
  saveDate: string,
): string | null {
  if (activeSaveKey && entries.some((entry) => entry.cacheKey === activeSaveKey)) {
    return activeSaveKey;
  }
  const normalizedClub = clubName.trim().toLowerCase();
  const normalizedDate = saveDate.trim().toLowerCase();
  if (!normalizedClub || normalizedClub === 'fm27 command hub') return null;
  const exactMatch = entries.find(
    (entry) =>
      entry.clubName.trim().toLowerCase() === normalizedClub &&
      normalizedDate.length > 0 &&
      entry.inGameDate.trim().toLowerCase() === normalizedDate,
  );
  if (exactMatch) return exactMatch.cacheKey;
  const clubMatch = entries.find((entry) => entry.clubName.trim().toLowerCase() === normalizedClub);
  return clubMatch ? clubMatch.cacheKey : null;
}

export interface UseSaveLibraryOptions {
  clubName: string;
  saveDate: string;
  isDemoMode: boolean;
  setShowSaveLibrary: (open: boolean) => void;
  applyDecodedSave: (
    payload: DecodedFmSavePayload,
    options?: ApplyDecodedSaveOptions,
  ) => Promise<unknown>;
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
  resumeAutosave: () => void;
  syncKnownRevision: (revision?: number) => void;
  resetWorkspaceForClear: () => void;
  resetTransientWorkspaceState: () => void;
  onImportNewSaveRequested?: () => void;
  fileInputRef?: RefObject<HTMLInputElement | null>;
  activeKey?: string | null;
  setActiveKey?: (key: string | null) => void;
  showGlobalToast: (msg: string, tone?: FeedbackTone) => void;
  loadDeps?: () => Promise<SaveLibraryRuntimeDeps>;
}

export function useSaveLibrary({
  clubName,
  saveDate,
  isDemoMode,
  setShowSaveLibrary,
  applyDecodedSave,
  pauseAutosave,
  cancelPendingRestore,
  resumeAutosave,
  syncKnownRevision,
  resetWorkspaceForClear,
  resetTransientWorkspaceState,
  onImportNewSaveRequested,
  fileInputRef,
  activeKey: controlledActiveKey,
  setActiveKey: controlledSetActiveKey,
  showGlobalToast,
  loadDeps,
}: UseSaveLibraryOptions) {
  const [entries, setEntries] = useState<SaveLibraryEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [uncontrolledActiveKey, setUncontrolledActiveKey] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);
  const activeKey = controlledActiveKey !== undefined ? controlledActiveKey : uncontrolledActiveKey;
  const setActiveKey = controlledSetActiveKey ?? setUncontrolledActiveKey;

  const effectiveActiveKey = useMemo(
    () => (isDemoMode ? null : matchActiveSaveLibraryKey(entries, activeKey, clubName, saveDate)),
    [activeKey, clubName, entries, isDemoMode, saveDate],
  );

  const resolveDeps = useCallback(async () => {
    if (loadDeps) return loadDeps();
    const runtime = await import('./saveLibraryRuntime');
    return runtime.loadDefaultSaveLibraryDeps();
  }, [loadDeps]);

  const refreshLibrary = useCallback(async () => {
    setLoading(true);
    try {
      const deps = await resolveDeps();
      const next = await deps.listSaveLibraryEntries();
      hasLoadedRef.current = true;
      setEntries(next);
      return next;
    } catch {
      hasLoadedRef.current = true;
      setEntries([]);
      return [] as SaveLibraryEntry[];
    } finally {
      setLoading(false);
    }
  }, [resolveDeps]);

  const refreshIfLoaded = useCallback(() => {
    if (hasLoadedRef.current) {
      void refreshLibrary();
    }
  }, [refreshLibrary]);

  const clearEntries = useCallback(() => {
    hasLoadedRef.current = false;
    setEntries([]);
  }, []);

  const setOpen = useCallback(
    (open: boolean) => {
      setShowSaveLibrary(open);
      if (open) {
        void refreshLibrary();
      }
    },
    [refreshLibrary, setShowSaveLibrary],
  );

  const openDrawer = useCallback(() => setOpen(true), [setOpen]);

  const openEntry = useCallback(
    async (entry: SaveLibraryEntry) => {
      if (isDemoMode) return;
      setBusyKey(entry.cacheKey);
      try {
        const runtime = await import('./saveLibraryRuntime');
        await runtime.openSaveLibraryEntryRuntime({
          entry,
          loadDeps: resolveDeps,
          applyDecodedSave,
          setShowSaveLibrary,
          refreshLibrary,
          showGlobalToast,
        });
      } finally {
        setBusyKey(null);
      }
    },
    [
      applyDecodedSave,
      isDemoMode,
      refreshLibrary,
      resolveDeps,
      setShowSaveLibrary,
      showGlobalToast,
    ],
  );

  const deleteEntry = useCallback(
    async (entry: SaveLibraryEntry) => {
      if (isDemoMode) return;
      setBusyKey(entry.cacheKey);
      try {
        const runtime = await import('./saveLibraryRuntime');
        await runtime.deleteSaveLibraryEntryRuntime({
          entry,
          wasActive: effectiveActiveKey === entry.cacheKey || activeKey === entry.cacheKey,
          loadDeps: resolveDeps,
          setEntries,
          setActiveKey,
          applyDecodedSave,
          pauseAutosave,
          cancelPendingRestore,
          resumeAutosave,
          syncKnownRevision,
          resetWorkspaceForClear,
          resetTransientWorkspaceState,
          showGlobalToast,
        });
        hasLoadedRef.current = true;
      } finally {
        setBusyKey(null);
      }
    },
    [
      activeKey,
      applyDecodedSave,
      cancelPendingRestore,
      effectiveActiveKey,
      isDemoMode,
      pauseAutosave,
      resetTransientWorkspaceState,
      resetWorkspaceForClear,
      resolveDeps,
      resumeAutosave,
      setActiveKey,
      showGlobalToast,
      syncKnownRevision,
    ],
  );

  const importNewSave = useCallback(() => {
    setShowSaveLibrary(false);
    if (fileInputRef) {
      fileInputRef.current?.click();
      return;
    }
    onImportNewSaveRequested?.();
  }, [fileInputRef, onImportNewSaveRequested, setShowSaveLibrary]);

  return {
    entries,
    loading,
    busyKey,
    activeKey: effectiveActiveKey,
    setActiveKey,
    refreshLibrary,
    refreshIfLoaded,
    clearEntries,
    setOpen,
    openDrawer,
    openEntry,
    deleteEntry,
    importNewSave,
  };
}
