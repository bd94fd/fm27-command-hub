/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, useState } from 'react';
import { clearCoreLocalStorageFallback } from '../services/fmStorage';
import { isDemoSessionStorageActive } from '../utils/browserStorage';
import { useInlineConfirm, type InlineConfirmCancelOptions } from './useInlineConfirm';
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

    clearingRef.current = true;
    setIsClearing(true);
    inlineConfirm.complete('All saved data cleared.');
    try {
      const { runClearAllData } = await (loadClearRuntime
        ? loadClearRuntime()
        : import('./clearAllDataRuntime'));
      await runClearAllData({
        isDemoMode,
        pauseAutosave,
        cancelPendingRestore,
        resumeAutosave,
        onCleared,
        onResetNonce,
        showToast,
      });
    } catch {
      pauseAutosave();
      cancelPendingRestore();
      clearCoreLocalStorageFallback();
      resumeAutosave();
      showToast('Could not clear saved data. Please try again.', 'error');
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
