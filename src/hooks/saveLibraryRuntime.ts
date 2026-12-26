/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R604: Lazy-loaded Save Library runtime actions. Kept out of the initial
 * CommandHubApp boot chunk so career switching and deletion code only loads
 * when the manager opens the Save Library drawer.
 */

import type { SaveLibraryEntry } from '../services/saveCache';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import type { ApplyDecodedSaveOptions } from './fmSaveImportRuntime';
import type { FeedbackTone } from '../utils/feedbackBus';
import { captureEvent, reportWorkflowFailure } from '../utils/telemetry';

export interface SaveLibraryRuntimeDeps {
  listSaveLibraryEntries: () => Promise<SaveLibraryEntry[]>;
  loadCachedSaveByKey: (cacheKey: string) => Promise<unknown | null>;
  deleteSaveLibraryEntry: (cacheKey: string) => Promise<boolean>;
  assertValidDecodedFmSavePayload: (raw: unknown) => DecodedFmSavePayload;
  clearPersistedFmState: () => Promise<void>;
}

export async function loadDefaultSaveLibraryDeps(): Promise<SaveLibraryRuntimeDeps> {
  const [saveCacheMod, validationMod, storageMod] = await Promise.all([
    import('../services/saveCache'),
    import('../utils/fmSaveValidation'),
    import('../services/fmStorage'),
  ]);
  return {
    listSaveLibraryEntries: saveCacheMod.listSaveLibraryEntries,
    loadCachedSaveByKey: saveCacheMod.loadCachedSaveByKey,
    deleteSaveLibraryEntry: saveCacheMod.deleteSaveLibraryEntry,
    assertValidDecodedFmSavePayload: validationMod.assertValidDecodedFmSavePayload,
    clearPersistedFmState: storageMod.clearPersistedFmState,
  };
}

export interface RefreshSaveLibraryParams {
  loadDeps: () => Promise<SaveLibraryRuntimeDeps>;
  showGlobalToast: (msg: string, tone?: FeedbackTone) => void;
  emitOpened?: boolean;
  isStale?: () => boolean;
  onLoadError?: (message: string) => void;
}

export const SAVE_LIBRARY_STORAGE_LOAD_ERROR =
  'Could not load your Save Library from local browser storage.';

export async function refreshSaveLibraryRuntime({
  loadDeps,
  showGlobalToast,
  emitOpened,
  isStale,
  onLoadError,
}: RefreshSaveLibraryParams): Promise<SaveLibraryEntry[]> {
  try {
    const deps = await loadDeps();
    if (isStale?.()) return [];
    const next = await deps.listSaveLibraryEntries();
    if (isStale?.()) return [];
    if (emitOpened) {
      captureEvent('save_library_opened', { entry_count: next.length });
    }
    return next;
  } catch (err) {
    if (isStale?.()) return [];
    reportWorkflowFailure({
      scope: 'save_library.storage',
      stage: 'list_entries',
      error: err,
      event: {
        name: 'save_library_load_failed',
      },
    });
    onLoadError?.(SAVE_LIBRARY_STORAGE_LOAD_ERROR);
    showGlobalToast(SAVE_LIBRARY_STORAGE_LOAD_ERROR, 'error');
    return [];
  }
}

export interface OpenSaveLibraryEntryParams {
  entry: SaveLibraryEntry;
  loadDeps: () => Promise<SaveLibraryRuntimeDeps>;
  applyDecodedSave: (
    payload: DecodedFmSavePayload,
    options?: ApplyDecodedSaveOptions,
  ) => Promise<unknown>;
  setShowSaveLibrary: (open: boolean) => void;
  refreshLibrary: () => Promise<SaveLibraryEntry[]>;
  showGlobalToast: (msg: string, tone?: FeedbackTone) => void;
  expectedImportEpoch?: number;
  isStale?: () => boolean;
  isPostApplyStale?: () => boolean;
}

export async function openSaveLibraryEntryRuntime({
  entry,
  loadDeps,
  applyDecodedSave,
  setShowSaveLibrary,
  refreshLibrary,
  showGlobalToast,
  expectedImportEpoch,
  isStale,
  isPostApplyStale,
}: OpenSaveLibraryEntryParams): Promise<void> {
  const checkPreApplyStale = () => Boolean(isStale?.());
  const checkPostApplyStale = () => Boolean((isPostApplyStale ?? isStale)?.());
  try {
    const deps = await loadDeps();
    if (checkPreApplyStale()) return;
    const cachedPayload = await deps.loadCachedSaveByKey(entry.cacheKey);
    if (checkPreApplyStale()) return;
    if (!cachedPayload) {
      try {
        await deps.deleteSaveLibraryEntry(entry.cacheKey);
      } catch {
        // best-effort orphan cleanup
      }
      if (checkPreApplyStale()) return;
      reportWorkflowFailure({
        scope: 'save_library.switch',
        stage: 'missing_cached_payload',
        message: 'Cached save payload missing from local browser storage',
        event: {
          name: 'save_library_switch_failed',
          properties: { stage: 'missing_cached_payload' },
        },
      });
      showGlobalToast(
        `${entry.clubName} is no longer in local browser storage. Re-import the .fm save to restore it.`,
        'error',
      );
      await refreshLibrary();
      return;
    }
    const validated = deps.assertValidDecodedFmSavePayload(cachedPayload);
    await applyDecodedSave(validated, {
      isLibrarySwitch: true,
      saveLibraryKey: entry.cacheKey,
      ...(expectedImportEpoch !== undefined ? { expectedImportEpoch } : {}),
    });
    if (checkPostApplyStale()) return;
    setShowSaveLibrary(false);
    await refreshLibrary();
    if (checkPostApplyStale()) return;
    captureEvent('save_library_switched');
  } catch (err) {
    if (checkPostApplyStale()) return;
    console.warn('Failed to switch cached save:', err);
    reportWorkflowFailure({
      scope: 'save_library.switch',
      stage: 'hydrate_cached_save',
      error: err,
      event: {
        name: 'save_library_switch_failed',
        properties: { stage: 'hydrate_cached_save' },
      },
    });
    showGlobalToast(
      `Could not open ${entry.clubName} from the Save Library. Please try re-importing the .fm save.`,
      'error',
    );
  }
}

export interface DeleteSaveLibraryEntryParams {
  entry: SaveLibraryEntry;
  wasActive: boolean;
  loadDeps: () => Promise<SaveLibraryRuntimeDeps>;
  setEntries: (entries: SaveLibraryEntry[]) => void;
  setActiveKey: (key: string | null) => void;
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
  showGlobalToast: (msg: string, tone?: FeedbackTone) => void;
  expectedImportEpoch?: number;
  isStale?: () => boolean;
  isPostApplyStale?: () => boolean;
}

export async function deleteSaveLibraryEntryRuntime({
  entry,
  wasActive,
  loadDeps,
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
  expectedImportEpoch,
  isStale,
  isPostApplyStale,
}: DeleteSaveLibraryEntryParams): Promise<void> {
  const checkPreApplyStale = () => Boolean(isStale?.());
  const checkPostApplyStale = () => Boolean((isPostApplyStale ?? isStale)?.());
  try {
    const deps = await loadDeps();
    if (checkPreApplyStale()) return;
    const deleted = await deps.deleteSaveLibraryEntry(entry.cacheKey);
    if (checkPreApplyStale()) return;
    if (!deleted) {
      reportWorkflowFailure({
        scope: 'save_library.storage',
        stage: 'delete_entry',
        message: 'Failed to delete Save Library entry from local browser storage',
        event: {
          name: 'storage_write_failed',
          properties: {
            store: 'save_library',
            operation: 'delete',
          },
        },
      });
      try {
        const refreshed = await deps.listSaveLibraryEntries();
        if (checkPreApplyStale()) return;
        setEntries(refreshed);
      } catch {
        // best-effort list refresh after delete failure
      }
      if (checkPreApplyStale()) return;
      showGlobalToast(`Could not remove ${entry.clubName} from Save Library.`, 'error');
      return;
    }
    const remaining = await deps.listSaveLibraryEntries();
    if (checkPreApplyStale()) return;
    setEntries(remaining);

    if (!wasActive) {
      captureEvent('save_library_deleted');
      showGlobalToast(`Removed ${entry.clubName} from Save Library.`);
      return;
    }

    if (remaining.length > 0) {
      let prunedAny = false;
      for (const nextEntry of remaining) {
        if (checkPreApplyStale()) return;
        const nextPayload = await deps.loadCachedSaveByKey(nextEntry.cacheKey);
        if (checkPreApplyStale()) return;
        if (!nextPayload) {
          try {
            await deps.deleteSaveLibraryEntry(nextEntry.cacheKey);
          } catch {
            // best-effort orphan cleanup
          }
          if (checkPreApplyStale()) return;
          prunedAny = true;
          continue;
        }
        try {
          const validated = deps.assertValidDecodedFmSavePayload(nextPayload);
          await applyDecodedSave(validated, {
            isLibrarySwitch: true,
            saveLibraryKey: nextEntry.cacheKey,
            ...(expectedImportEpoch !== undefined ? { expectedImportEpoch } : {}),
          });
          if (checkPostApplyStale()) return;
          const updatedList = await deps.listSaveLibraryEntries();
          if (checkPostApplyStale()) return;
          setEntries(updatedList);
          captureEvent('save_library_deleted');
          showGlobalToast(`Removed ${entry.clubName} and switched to ${nextEntry.clubName}.`);
          return;
        } catch (switchErr) {
          if (checkPreApplyStale()) return;
          console.warn('Failed to switch to next cached save after deletion:', switchErr);
          reportWorkflowFailure({
            scope: 'save_library.delete',
            stage: 'fallback_switch',
            error: switchErr,
          });
          continue;
        }
      }
      if (prunedAny) {
        const prunedList = await deps.listSaveLibraryEntries();
        if (checkPreApplyStale()) return;
        setEntries(prunedList);
      }
    }

    if (checkPreApplyStale()) return;
    pauseAutosave();
    cancelPendingRestore();
    try {
      await deps.clearPersistedFmState();
      if (checkPreApplyStale()) return;
      resetWorkspaceForClear();
      resetTransientWorkspaceState();
      setActiveKey(null);
      syncKnownRevision(0);
    } finally {
      resumeAutosave();
    }
    captureEvent('save_library_deleted');
    showGlobalToast(`Removed ${entry.clubName} — workspace ready for a new save.`);
  } catch (err) {
    if (checkPostApplyStale()) return;
    console.warn('Failed to remove save from library:', err);
    reportWorkflowFailure({
      scope: 'save_library.delete',
      stage: 'delete_entry',
      error: err,
    });
    showGlobalToast(`Could not remove ${entry.clubName} from Save Library.`, 'error');
  }
}
