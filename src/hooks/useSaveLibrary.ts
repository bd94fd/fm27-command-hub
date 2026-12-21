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

const loadSaveLibraryRuntime = () => import('./saveLibraryRuntime');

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

export function useSaveLibrary(options: UseSaveLibraryOptions) {
  const optsRef = useRef(options);
  optsRef.current = options;

  const {
    clubName,
    saveDate,
    isDemoMode,
    setShowSaveLibrary,
    activeKey: controlledActiveKey,
    setActiveKey: controlledSetActiveKey,
  } = options;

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
    if (optsRef.current.loadDeps) return optsRef.current.loadDeps();
    const runtime = await loadSaveLibraryRuntime();
    return runtime.loadDefaultSaveLibraryDeps();
  }, []);

  const loadEntries = useCallback(
    async (emitOpened: boolean) => {
      setLoading(true);
      try {
        const runtime = await loadSaveLibraryRuntime();
        const next = await runtime.refreshSaveLibraryRuntime({
          loadDeps: resolveDeps,
          showGlobalToast: optsRef.current.showGlobalToast,
          emitOpened,
        });
        hasLoadedRef.current = true;
        setEntries(next);
        return next;
      } finally {
        setLoading(false);
      }
    },
    [resolveDeps],
  );

  const refreshLibrary = useCallback(() => loadEntries(false), [loadEntries]);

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
        void loadEntries(!isDemoMode);
      }
    },
    [isDemoMode, loadEntries, setShowSaveLibrary],
  );

  const openDrawer = useCallback(() => setOpen(true), [setOpen]);

  const openEntry = useCallback(
    async (entry: SaveLibraryEntry) => {
      if (optsRef.current.isDemoMode) return;
      setBusyKey(entry.cacheKey);
      try {
        const runtime = await loadSaveLibraryRuntime();
        await runtime.openSaveLibraryEntryRuntime({
          ...optsRef.current,
          entry,
          loadDeps: resolveDeps,
          refreshLibrary,
        });
      } finally {
        setBusyKey(null);
      }
    },
    [refreshLibrary, resolveDeps],
  );

  const deleteEntry = useCallback(
    async (entry: SaveLibraryEntry) => {
      if (optsRef.current.isDemoMode) return;
      setBusyKey(entry.cacheKey);
      try {
        const runtime = await loadSaveLibraryRuntime();
        await runtime.deleteSaveLibraryEntryRuntime({
          ...optsRef.current,
          entry,
          wasActive: effectiveActiveKey === entry.cacheKey || activeKey === entry.cacheKey,
          loadDeps: resolveDeps,
          setEntries,
          setActiveKey,
        });
        hasLoadedRef.current = true;
      } finally {
        setBusyKey(null);
      }
    },
    [activeKey, effectiveActiveKey, resolveDeps, setActiveKey],
  );

  const importNewSave = useCallback(() => {
    setShowSaveLibrary(false);
    const { fileInputRef, onImportNewSaveRequested } = optsRef.current;
    if (fileInputRef) {
      fileInputRef.current?.click();
      return;
    }
    onImportNewSaveRequested?.();
  }, [setShowSaveLibrary]);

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
