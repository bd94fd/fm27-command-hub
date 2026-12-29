/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R604: Lightweight Save Library hook shell for CommandHubApp. All runtime
 * IndexedDB, validation, career-switching, and deletion logic lives in
 * `./saveLibraryRuntime` and loads dynamically when the Save Library is used.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { SaveLibraryEntry } from '../services/saveCache';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import type { ApplyDecodedSaveOptions } from './fmSaveImportRuntime';
import type { FeedbackTone } from '../utils/feedbackBus';
import { createLazyModuleLoader, type LazyModuleLoader } from '../utils/lazyModuleCache';
import { reportWorkflowFailure } from '../utils/telemetry';
import type { SaveLibraryRuntimeDeps } from './saveLibraryRuntime';

export type { SaveLibraryRuntimeDeps } from './saveLibraryRuntime';

export type SaveLibraryRuntimeModule = typeof import('./saveLibraryRuntime');

const SAVE_LIBRARY_RUNTIME_LOADER_KEY = 'useSaveLibrary:saveLibraryRuntime';

const defaultSaveLibraryRuntimeLoader = createLazyModuleLoader<SaveLibraryRuntimeModule>(
  () => import('./saveLibraryRuntime'),
  SAVE_LIBRARY_RUNTIME_LOADER_KEY,
);

const defaultCrossTabSyncLoader = createLazyModuleLoader(
  () => import('../services/crossTabSync'),
  'useSaveLibrary:crossTabSync',
);

const SAVE_LIBRARY_RUNTIME_LOAD_ERROR =
  'Could not load your Save Library right now. Check your connection and try again.';

const PLACEHOLDER_SAVE_DATES = new Set(['', '--', '—', 'unknown', 'unknown date', 'n/a']);

function isPlaceholderSaveDate(normalizedDate: string): boolean {
  return PLACEHOLDER_SAVE_DATES.has(normalizedDate);
}

export function matchActiveSaveLibraryKey(
  entries: readonly SaveLibraryEntry[],
  activeSaveKey: string | null,
  clubName: string,
  saveDate: string,
): string | null {
  const normalizedClub = clubName.trim().toLowerCase();
  const normalizedDate = saveDate.trim().toLowerCase();
  if (!normalizedClub || normalizedClub === 'fm27 command hub') return null;

  if (activeSaveKey) {
    const activeEntry = entries.find((entry) => entry.cacheKey === activeSaveKey);
    if (activeEntry) {
      const entryClub = activeEntry.clubName.trim().toLowerCase();
      const entryDate = activeEntry.inGameDate.trim().toLowerCase();
      const datesCompatible =
        isPlaceholderSaveDate(normalizedDate) ||
        isPlaceholderSaveDate(entryDate) ||
        entryDate === normalizedDate;
      if (entryClub === normalizedClub && datesCompatible) {
        return activeEntry.cacheKey;
      }
    }
  }

  const exactMatch = entries.find(
    (entry) =>
      entry.clubName.trim().toLowerCase() === normalizedClub &&
      !isPlaceholderSaveDate(normalizedDate) &&
      entry.inGameDate.trim().toLowerCase() === normalizedDate,
  );
  if (exactMatch) return exactMatch.cacheKey;
  const clubMatch = entries.find(
    (entry) =>
      entry.clubName.trim().toLowerCase() === normalizedClub &&
      (isPlaceholderSaveDate(normalizedDate) ||
        isPlaceholderSaveDate(entry.inGameDate.trim().toLowerCase())),
  );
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
  getImportEpoch?: () => number;
  showGlobalToast: (msg: string, tone?: FeedbackTone) => void;
  loadDeps?: () => Promise<SaveLibraryRuntimeDeps>;
  loadRuntime?: () => Promise<SaveLibraryRuntimeModule>;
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
  const entriesRef = useRef<SaveLibraryEntry[]>(entries);
  entriesRef.current = entries;
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [syncRevision, setSyncRevision] = useState<number>(0);
  const [uncontrolledActiveKey, setUncontrolledActiveKey] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);
  const loadSeqRef = useRef(0);
  const actionSeqRef = useRef(0);
  const customRuntimeFnRef = useRef(options.loadRuntime);
  const customRuntimeLoaderRef = useRef<LazyModuleLoader<SaveLibraryRuntimeModule> | null>(
    options.loadRuntime
      ? createLazyModuleLoader(options.loadRuntime, SAVE_LIBRARY_RUNTIME_LOADER_KEY)
      : null,
  );
  if (customRuntimeFnRef.current !== options.loadRuntime) {
    customRuntimeFnRef.current = options.loadRuntime;
    customRuntimeLoaderRef.current = options.loadRuntime
      ? createLazyModuleLoader(options.loadRuntime, SAVE_LIBRARY_RUNTIME_LOADER_KEY)
      : null;
  }
  const activeKey = controlledActiveKey !== undefined ? controlledActiveKey : uncontrolledActiveKey;
  const setActiveKey = controlledSetActiveKey ?? setUncontrolledActiveKey;

  const effectiveActiveKey = useMemo(
    () => (isDemoMode ? null : matchActiveSaveLibraryKey(entries, activeKey, clubName, saveDate)),
    [activeKey, clubName, entries, isDemoMode, saveDate],
  );

  const loadRuntime = useCallback(
    () => (customRuntimeLoaderRef.current ?? defaultSaveLibraryRuntimeLoader).load(),
    [],
  );

  const resolveDeps = useCallback(async () => {
    if (optsRef.current.loadDeps) return optsRef.current.loadDeps();
    const runtime = await loadRuntime();
    return runtime.loadDefaultSaveLibraryDeps();
  }, [loadRuntime]);

  const loadEntries = useCallback(
    async (emitOpened: boolean) => {
      const loadSeq = (loadSeqRef.current += 1);
      const actionSeq = actionSeqRef.current;
      const isLoadStale = () =>
        loadSeqRef.current !== loadSeq || actionSeqRef.current !== actionSeq;
      setLoading(true);
      setLoadError(null);
      try {
        const runtime = await loadRuntime();
        if (isLoadStale()) return [];
        let runtimeError: string | null = null;
        const next = await runtime.refreshSaveLibraryRuntime({
          loadDeps: resolveDeps,
          showGlobalToast: optsRef.current.showGlobalToast,
          emitOpened,
          isStale: isLoadStale,
          onLoadError: (message) => {
            runtimeError = message;
          },
        });
        if (isLoadStale()) return [];
        if (runtimeError) {
          setLoadError(runtimeError);
          return entriesRef.current;
        }
        hasLoadedRef.current = true;
        setLoadError(null);
        setEntries(next);
        return next;
      } catch (err) {
        if (isLoadStale()) return [];
        reportWorkflowFailure({
          scope: 'save_library.runtime',
          stage: 'load_runtime',
          error: err,
        });
        setLoadError(SAVE_LIBRARY_RUNTIME_LOAD_ERROR);
        optsRef.current.showGlobalToast(SAVE_LIBRARY_RUNTIME_LOAD_ERROR, 'error');
        return entriesRef.current;
      } finally {
        if (loadSeqRef.current === loadSeq) {
          setLoading(false);
        }
      }
    },
    [loadRuntime, resolveDeps],
  );

  const refreshLibrary = useCallback(() => loadEntries(false), [loadEntries]);

  const refreshIfLoaded = useCallback(() => {
    if (hasLoadedRef.current) {
      void refreshLibrary();
    }
  }, [refreshLibrary]);

  const clearEntries = useCallback(() => {
    loadSeqRef.current += 1;
    actionSeqRef.current += 1;
    hasLoadedRef.current = false;
    setLoading(false);
    setLoadError(null);
    setBusyKey(null);
    setEntries([]);
  }, []);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    void defaultCrossTabSyncLoader
      .load()
      .then(({ subscribeCrossTabStore }) => {
        if (cancelled) return;
        unsubscribe = subscribeCrossTabStore('saveLibrary', (message) => {
          if (optsRef.current.isDemoMode) return;
          setSyncRevision((prev) => prev + 1);
          if (message.action === 'clear') {
            clearEntries();
          } else {
            refreshIfLoaded();
          }
        });
      })
      .catch(() => {
        // Non-fatal if cross-tab coordinator chunk fails to load
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [clearEntries, refreshIfLoaded]);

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
      const seq = (actionSeqRef.current += 1);
      const expectedImportEpoch = optsRef.current.getImportEpoch?.();
      const isSeqStale = () => actionSeqRef.current !== seq;
      const isPreApplyStale = () =>
        isSeqStale() ||
        (expectedImportEpoch !== undefined &&
          optsRef.current.getImportEpoch?.() !== expectedImportEpoch);
      setBusyKey(entry.cacheKey);
      try {
        const runtime = await loadRuntime();
        if (isPreApplyStale()) return;
        await runtime.openSaveLibraryEntryRuntime({
          ...optsRef.current,
          entry,
          loadDeps: resolveDeps,
          refreshLibrary,
          expectedImportEpoch,
          isStale: isPreApplyStale,
          isPostApplyStale: isSeqStale,
        });
      } catch (err) {
        if (isSeqStale()) return;
        reportWorkflowFailure({
          scope: 'save_library.switch',
          stage: 'load_runtime',
          error: err,
          event: {
            name: 'save_library_switch_failed',
            properties: { stage: 'load_runtime' },
          },
        });
        optsRef.current.showGlobalToast(
          `Could not open ${entry.clubName} from the Save Library. Please try again.`,
          'error',
        );
      } finally {
        if (actionSeqRef.current === seq) {
          setBusyKey(null);
        }
      }
    },
    [loadRuntime, refreshLibrary, resolveDeps],
  );

  const deleteEntry = useCallback(
    async (entry: SaveLibraryEntry) => {
      if (optsRef.current.isDemoMode) return;
      const seq = (actionSeqRef.current += 1);
      const expectedImportEpoch = optsRef.current.getImportEpoch?.();
      const isSeqStale = () => actionSeqRef.current !== seq;
      const isPreApplyStale = () =>
        isSeqStale() ||
        (expectedImportEpoch !== undefined &&
          optsRef.current.getImportEpoch?.() !== expectedImportEpoch);
      setBusyKey(entry.cacheKey);
      try {
        const runtime = await loadRuntime();
        if (isPreApplyStale()) return;
        await runtime.deleteSaveLibraryEntryRuntime({
          ...optsRef.current,
          entry,
          wasActive: effectiveActiveKey === entry.cacheKey,
          loadDeps: resolveDeps,
          setEntries,
          setActiveKey,
          expectedImportEpoch,
          isStale: isPreApplyStale,
          isPostApplyStale: isSeqStale,
        });
        if (!isSeqStale()) {
          hasLoadedRef.current = true;
        }
      } catch (err) {
        if (isSeqStale()) return;
        reportWorkflowFailure({
          scope: 'save_library.delete',
          stage: 'load_runtime',
          error: err,
        });
        optsRef.current.showGlobalToast(
          `Could not remove ${entry.clubName} from Save Library. Please try again.`,
          'error',
        );
      } finally {
        if (actionSeqRef.current === seq) {
          setBusyKey(null);
        }
      }
    },
    [effectiveActiveKey, loadRuntime, resolveDeps, setActiveKey],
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
    loadError,
    busyKey,
    syncRevision,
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
