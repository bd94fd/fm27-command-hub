/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, useState } from 'react';
import { clearPersistedFmState } from '../services/fmStorage';
import { feedback, type FeedbackTone } from '../utils/feedbackBus';
import { useInlineConfirm, type InlineConfirmCancelOptions } from './useInlineConfirm';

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
 * The two-press "clear everything" action: first press arms confirmation until
 * the user confirms, clicks Cancel, presses Escape, or closes the menu/sheet;
 * second press wipes stored state, save caches, and chat history.
 */
export function useClearAllData({
  pauseAutosave,
  cancelPendingRestore,
  resumeAutosave,
  onCleared,
  onResetNonce,
  showToast,
}: ClearAllDataOptions) {
  const inlineConfirm = useInlineConfirm({
    armedMessage:
      'Confirm clearing all saved data. Activate again to wipe saved data, or press Escape or Cancel.',
    cancelledMessage: 'Clear saved data cancelled.',
    confirmedMessage: 'All saved data cleared.',
    focusConfirmOnArm: false,
    restoreFocusOnCancel: false,
    escapeEnabled: true,
  });
  const [isClearing, setIsClearing] = useState(false);
  const clearingRef = useRef(false);

  const cancelClear = useCallback(
    (options?: InlineConfirmCancelOptions) => {
      inlineConfirm.cancel(options);
    },
    [inlineConfirm],
  );

  const requestClear = async () => {
    if (clearingRef.current) return;

    if (!inlineConfirm.armed) {
      inlineConfirm.arm();
      return;
    }

    clearingRef.current = true;
    setIsClearing(true);
    inlineConfirm.complete('All saved data cleared.');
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

  return {
    confirmResetPending: inlineConfirm.armed,
    isClearing,
    requestClear,
    cancelClear,
    resetStatusMessage: inlineConfirm.statusMessage,
  };
}
