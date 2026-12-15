/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useRef, useState } from 'react';
import { clearPersistedFmState } from '../services/fmStorage';
import { feedback } from '../utils/feedbackBus';

export interface ClearAllDataOptions {
  /** Autosave has to be paused while the wipe runs, or it writes the old state back. */
  pauseAutosave: () => void;
  cancelPendingRestore: () => void;
  resumeAutosave: () => void;
  onCleared: () => void;
  onResetNonce: () => void;
  showToast: (message: string) => void;
}

export interface ClearAllDataDeps {
  clearPersisted?: () => Promise<void>;
  loadClearModules?: () => Promise<
    [
      { clearProgressionArchive: () => void },
      { clearAllSaveCache: () => Promise<void> },
      { clearAllChatHistory: () => void },
    ]
  >;
  notifyError?: (message: string) => void;
  scheduleResume?: (resume: () => void) => void;
}

const CONFIRM_WINDOW_MS = 5000;

export async function executeClearAllData(
  options: ClearAllDataOptions,
  deps: ClearAllDataDeps = {}
): Promise<boolean> {
  const {
    pauseAutosave,
    cancelPendingRestore,
    resumeAutosave,
    onCleared,
    onResetNonce,
    showToast,
  } = options;
  const {
    clearPersisted = clearPersistedFmState,
    loadClearModules = () =>
      Promise.all([
        import('../utils/progressionDiff'),
        import('../services/saveCache'),
        import('../services/chatStorage'),
      ]),
    notifyError = feedback.error,
    scheduleResume = (fn) => {
      globalThis.setTimeout(fn, 0);
    },
  } = deps;

  // Block auto-save while the reset is applied, and stop an in-flight IndexedDB
  // restore from writing cleared state back.
  pauseAutosave();
  cancelPendingRestore();
  try {
    await clearPersisted();
    const [{ clearProgressionArchive }, { clearAllSaveCache }, { clearAllChatHistory }] =
      await loadClearModules();
    clearProgressionArchive();
    clearAllChatHistory();
    await clearAllSaveCache();
    // A late auto-save IndexedDB write may land after the wipe; clear once more.
    await clearPersisted();
    onCleared();
    onResetNonce();
    showToast('All saved data and cached snapshots cleared.');
    return true;
  } catch (err) {
    console.warn('Failed to clear FM27 saved data:', err);
    notifyError('Could not clear all saved data. Please try again.');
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
  const confirmTimeoutRef = useRef<number | null>(null);

  const clearConfirmTimer = () => {
    if (confirmTimeoutRef.current !== null) {
      window.clearTimeout(confirmTimeoutRef.current);
      confirmTimeoutRef.current = null;
    }
  };

  const requestClear = async () => {
    if (!confirmResetPending) {
      setConfirmResetPending(true);
      clearConfirmTimer();
      confirmTimeoutRef.current = window.setTimeout(() => {
        confirmTimeoutRef.current = null;
        setConfirmResetPending(false);
      }, CONFIRM_WINDOW_MS);
      return;
    }

    setConfirmResetPending(false);
    clearConfirmTimer();
    await executeClearAllData({
      pauseAutosave,
      cancelPendingRestore,
      resumeAutosave,
      onCleared,
      onResetNonce,
      showToast,
    });
  };

  return { confirmResetPending, requestClear };
}
