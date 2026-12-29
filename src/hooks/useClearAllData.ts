/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useRef, useState } from 'react';
import {
  clearCoreLocalStorageFallback,
  clearPersistedFmStateFromIndexedDb,
} from '../services/fmStorage';
import { isDemoSessionStorageActive } from '../utils/browserStorage';
import { useInlineConfirm } from './useInlineConfirm';
import type {
  ClearAllDataDeps,
  ClearAllDataOptions,
  ClearBrowserStorageDeps,
} from './clearAllDataRuntime';

export type { ClearAllDataDeps, ClearAllDataOptions, ClearBrowserStorageDeps };

/**
 * The two-press "clear everything" action: first press arms confirmation until
 * the user confirms, clicks Cancel, presses Escape, or closes the menu/sheet;
 * second press dynamically loads the teardown runtime and wipes stored state,
 * save caches, and chat history.
 */
export function useClearAllData({
  isDemoMode = false,
  pauseAutosave,
  cancelPendingRestore,
  resumeAutosave,
  onCleared,
  onResetNonce,
  showToast,
  loadClearRuntime,
}: ClearAllDataOptions) {
  const inlineConfirm = useInlineConfirm({
    armedMessage:
      'Confirm clearing all saved data. Review what will be wiped, export a backup first, or cancel.',
    cancelledMessage: 'Clear saved data cancelled.',
    confirmedMessage: 'All saved data cleared.',
    focusConfirmOnArm: false,
    restoreFocusOnCancel: false,
    escapeEnabled: false,
  });
  const [isClearing, setIsClearing] = useState(false);
  const clearingRef = useRef(false);

  const executeClear = async () => {
    if (clearingRef.current) return;
    if (isDemoMode || isDemoSessionStorageActive()) {
      if (inlineConfirm.armed) {
        inlineConfirm.cancel({ restoreFocus: false, silent: true });
      }
      return;
    }

    clearingRef.current = true;
    setIsClearing(true);
    try {
      const { runClearAllData } = await (loadClearRuntime
        ? loadClearRuntime()
        : import('./clearAllDataRuntime'));
      const ok = await runClearAllData({
        isDemoMode,
        pauseAutosave,
        cancelPendingRestore,
        resumeAutosave,
        onCleared,
        onResetNonce,
        showToast,
      });
      inlineConfirm.complete(
        ok ? 'All saved data cleared.' : 'Could not clear saved data. Please try again.',
      );
    } catch {
      if (isDemoMode || isDemoSessionStorageActive()) {
        return;
      }
      pauseAutosave();
      cancelPendingRestore();
      const localCleared = clearCoreLocalStorageFallback({ isDemoMode: false });
      let idbCleared = false;
      try {
        idbCleared = await clearPersistedFmStateFromIndexedDb();
      } catch {
        idbCleared = false;
      }
      if (localCleared && idbCleared) {
        onCleared();
        onResetNonce();
      }
      globalThis.setTimeout(resumeAutosave, 0);
      showToast('Could not clear saved data. Please try again.', 'error');
      inlineConfirm.complete('Could not clear saved data. Please try again.');
    } finally {
      clearingRef.current = false;
      setIsClearing(false);
    }
  };

  const requestClear = async () => {
    if (clearingRef.current) return;
    if (isDemoMode || isDemoSessionStorageActive()) {
      if (inlineConfirm.armed) {
        inlineConfirm.cancel({ restoreFocus: false, silent: true });
      }
      return;
    }

    if (!inlineConfirm.armed) {
      inlineConfirm.arm();
      return;
    }

    await executeClear();
  };

  return {
    confirmResetPending: inlineConfirm.armed,
    isClearing,
    requestClear,
    confirmClear: executeClear,
    cancelClear: inlineConfirm.cancel,
    resetStatusMessage: inlineConfirm.statusMessage,
  };
}
