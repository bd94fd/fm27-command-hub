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
}

export async function openSaveLibraryEntryRuntime({
  entry,
  loadDeps,
  applyDecodedSave,
  setShowSaveLibrary,
  refreshLibrary,
  showGlobalToast,
}: OpenSaveLibraryEntryParams): Promise<void> {
  try {
    const deps = await loadDeps();
    const cachedPayload = await deps.loadCachedSaveByKey(entry.cacheKey);
    if (!cachedPayload) {
      try {
        await deps.deleteSaveLibraryEntry(entry.cacheKey);
      } catch {
        // best-effort orphan cleanup
      }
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
    });
    setShowSaveLibrary(false);
    await refreshLibrary();
  } catch (err) {
    console.warn('Failed to switch cached save:', err);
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
}: DeleteSaveLibraryEntryParams): Promise<void> {
  try {
    const deps = await loadDeps();
    await deps.deleteSaveLibraryEntry(entry.cacheKey);
    const remaining = await deps.listSaveLibraryEntries();
    setEntries(remaining);

    if (!wasActive) {
      showGlobalToast(`Removed ${entry.clubName} from Save Library.`);
      return;
    }

    if (remaining.length > 0) {
      let prunedAny = false;
      for (const nextEntry of remaining) {
        const nextPayload = await deps.loadCachedSaveByKey(nextEntry.cacheKey);
        if (!nextPayload) {
          try {
            await deps.deleteSaveLibraryEntry(nextEntry.cacheKey);
          } catch {
            // best-effort orphan cleanup
          }
          prunedAny = true;
          continue;
        }
        try {
          const validated = deps.assertValidDecodedFmSavePayload(nextPayload);
          await applyDecodedSave(validated, {
            isLibrarySwitch: true,
            saveLibraryKey: nextEntry.cacheKey,
          });
          const updatedList = await deps.listSaveLibraryEntries();
          setEntries(updatedList);
          showGlobalToast(`Removed ${entry.clubName} and switched to ${nextEntry.clubName}.`);
          return;
        } catch (switchErr) {
          console.warn('Failed to switch to next cached save after deletion:', switchErr);
          continue;
        }
      }
      if (prunedAny) {
        setEntries(await deps.listSaveLibraryEntries());
      }
    }

    pauseAutosave();
    cancelPendingRestore();
    try {
      await deps.clearPersistedFmState();
      resetWorkspaceForClear();
      resetTransientWorkspaceState();
      setActiveKey(null);
      syncKnownRevision(0);
    } finally {
      resumeAutosave();
    }
    showGlobalToast(`Removed ${entry.clubName} — workspace ready for a new save.`);
  } catch (err) {
    console.warn('Failed to remove save from library:', err);
    showGlobalToast(`Could not remove ${entry.clubName} from Save Library.`, 'error');
  }
}
