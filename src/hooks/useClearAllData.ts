/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useRef, useState } from 'react';
import { clearPersistedFmState } from '../services/fmStorage';
import { feedback, type FeedbackTone } from '../utils/feedbackBus';

export interface ClearAllDataOptions {
  /** Autosave has to be paused while the wipe runs, or it writes the old state back. */
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
  resumeAutosave: () => void;
  onCleared: () => void;
  onResetNonce: () => void;
  showToast: (message: string, tone?: FeedbackTone) => void;
}

export interface ClearAllDataDeps {
  clearPersisted?: () => Promise<void>;
  clearProgression?: () => Promise<void> | void;
  clearSaveCache?: () => Promise<void>;
  clearChatHistory?: () => Promise<void> | void;
  clearCompanionStores?: () => Promise<void> | void | boolean;
  clearTacticOverrides?: () => Promise<void> | void;
  resetBinaryDictionary?: () => Promise<void> | void;
  loadClearModules?: () => Promise<
    [
      { clearProgressionArchive: () => void },
      { clearAllSaveCache: () => Promise<void> },
      { clearAllChatHistory: () => void },
    ]
  >;
  loadCompanionAndOverrideModules?: () => Promise<
    [
      { clearAllCompanionStores: () => boolean },
      { clearTacticRoleOverrides: () => unknown },
      { resetFm27BinaryDictionary: () => unknown },
    ]
  >;
  scheduleResume?: (fn: () => void) => void;
  notifyError?: (text: string) => void;
}

export const CONFIRM_WINDOW_MS = 5000;

export type ClearBrowserStorageDeps = Pick<
  ClearAllDataDeps,
  | 'clearPersisted'
  | 'clearProgression'
  | 'clearSaveCache'
  | 'clearChatHistory'
  | 'clearCompanionStores'
  | 'clearTacticOverrides'
  | 'resetBinaryDictionary'
  | 'loadClearModules'
  | 'loadCompanionAndOverrideModules'
> & {
  pauseAutosave?: () => void;
  cancelPendingRestore?: () => void;
};

/**
 * Shared storage teardown used by both `useClearAllData` and `AppErrorBoundary`.
 * Pauses autosave when callbacks are available, wipes persisted state, progression
 * history, chat history, cached saves, all registered companion stores, tactic
 * role overrides, and resets the binary dictionary, then clears persisted state
 * once more to catch any late IndexedDB write.
 */
export async function clearAllBrowserStorage(deps: ClearBrowserStorageDeps = {}): Promise<void> {
  const {
    pauseAutosave,
    cancelPendingRestore,
    clearPersisted = clearPersistedFmState,
    clearProgression,
    clearSaveCache,
    clearChatHistory,
    clearCompanionStores,
    clearTacticOverrides,
    resetBinaryDictionary,
    loadClearModules = () =>
      Promise.all([
        import('../utils/progressionDiff'),
        import('../services/saveCache'),
        import('../services/chatStorage'),
      ]),
    loadCompanionAndOverrideModules = () =>
      Promise.all([
        import('../services/companionStores'),
        import('../utils/fm27TacticRoleInference'),
        import('../utils/fm27BinaryDictionary'),
      ]),
  } = deps;

  pauseAutosave?.();
  cancelPendingRestore?.();
  await clearPersisted();
  if (clearProgression && clearSaveCache && clearChatHistory) {
    await clearProgression();
    await clearChatHistory();
    await clearSaveCache();
  } else {
    const [{ clearProgressionArchive }, { clearAllSaveCache }, { clearAllChatHistory }] =
      await loadClearModules();
    await (clearProgression ? clearProgression() : clearProgressionArchive());
    await (clearChatHistory ? clearChatHistory() : clearAllChatHistory());
    await (clearSaveCache ? clearSaveCache() : clearAllSaveCache());
  }
  if (clearCompanionStores && clearTacticOverrides && resetBinaryDictionary) {
    await clearCompanionStores();
    await clearTacticOverrides();
    await resetBinaryDictionary();
  } else {
    const [
      { clearAllCompanionStores },
      { clearTacticRoleOverrides },
      { resetFm27BinaryDictionary },
    ] = await loadCompanionAndOverrideModules();
    await (clearCompanionStores ? clearCompanionStores() : clearAllCompanionStores());
    await (clearTacticOverrides ? clearTacticOverrides() : clearTacticRoleOverrides());
    await (resetBinaryDictionary ? resetBinaryDictionary() : resetFm27BinaryDictionary());
  }
  // A late auto-save IndexedDB write may land after the wipe; clear once more.
  await clearPersisted();
}

export async function runClearAllData(
  callbacks: Pick<
    ClearAllDataOptions,
    | 'pauseAutosave'
    | 'cancelPendingRestore'
    | 'resumeAutosave'
    | 'onCleared'
    | 'onResetNonce'
    | 'showToast'
  >,
  deps: ClearAllDataDeps = {},
): Promise<boolean> {
  const {
    pauseAutosave,
    cancelPendingRestore,
    resumeAutosave,
    onCleared,
    onResetNonce,
    showToast,
  } = callbacks;
  const {
    scheduleResume = (fn) => {
      globalThis.setTimeout(fn, 0);
    },
    notifyError = (text) => feedback.error(text),
  } = deps;

  // Block auto-save while the reset is applied, and stop an in-flight IndexedDB
  // restore from writing cleared state back.
  try {
    await clearAllBrowserStorage({
      ...deps,
      pauseAutosave,
      cancelPendingRestore,
    });
    onCleared();
    onResetNonce();
    showToast('All saved data and cached snapshots cleared.');
    return true;
  } catch (err) {
    console.warn('Failed to clear FM27 data:', err);
    notifyError('Could not clear saved data. Please try again.');
    return false;
  } finally {
    scheduleResume(resumeAutosave);
  }
}

/**
 * The two-press "clear everything" action: first press arms it for five
 * seconds, second press wipes the stored state, the save caches and the chat
 * history. Shared state, so the header can show the armed confirmation.
 */
export function useClearAllData({
  pauseAutosave,
  cancelPendingRestore,
  resumeAutosave,
  onCleared,
  onResetNonce,
  showToast,
}: ClearAllDataOptions) {
  const [confirmResetPending, setConfirmResetPending] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const clearingRef = useRef(false);
  const confirmTimeoutRef = useRef<number | null>(null);

  const clearConfirmTimer = () => {
    if (confirmTimeoutRef.current !== null) {
      window.clearTimeout(confirmTimeoutRef.current);
      confirmTimeoutRef.current = null;
    }
  };

  const requestClear = async () => {
    if (clearingRef.current) return;

    if (!confirmResetPending) {
      setConfirmResetPending(true);
      clearConfirmTimer();
      confirmTimeoutRef.current = window.setTimeout(() => {
        confirmTimeoutRef.current = null;
        setConfirmResetPending(false);
      }, CONFIRM_WINDOW_MS);
      return;
    }

    clearingRef.current = true;
    setIsClearing(true);
    setConfirmResetPending(false);
    clearConfirmTimer();
    try {
      await runClearAllData({
        pauseAutosave,
        cancelPendingRestore,
        resumeAutosave,
        onCleared,
        onResetNonce,
        showToast,
      });
    } finally {
      clearingRef.current = false;
      setIsClearing(false);
    }
  };

  return { confirmResetPending, isClearing, requestClear };
}
