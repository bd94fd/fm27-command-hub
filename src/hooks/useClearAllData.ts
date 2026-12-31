/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useRef, useState } from 'react';
import {
  clearCoreLocalStorageFallback,
  clearOfflineSaveCacheAndBroadcastFallback,
  clearPersistedFmStateFromIndexedDb,
} from '../services/fmStorage';
import { isDemoSessionStorageActive } from '../utils/browserStorage';
import type { InlineConfirmCancelOptions } from './useInlineConfirm';
import type {
  ClearAllDataDeps,
  ClearAllDataOptions,
  ClearBrowserStorageDeps,
} from './clearAllDataRuntime';

export type { ClearAllDataDeps, ClearAllDataOptions, ClearBrowserStorageDeps };

const CLEAR_ARMED_MESSAGE =
  'Confirm clearing all saved data. Review what will be wiped, export a backup first, or cancel.';
const CLEAR_CANCELLED_MESSAGE = 'Clear saved data cancelled.';
const CLEAR_CONFIRMED_MESSAGE = 'All saved data cleared.';
const CLEAR_FAILED_MESSAGE = 'Could not clear saved data. Please try again.';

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
  const [confirmResetPending, setConfirmResetPending] = useState(false);
  const [resetStatusMessage, setResetStatusMessage] = useState('');
  const [isClearing, setIsClearing] = useState(false);
  const armedRef = useRef(false);
  const clearingRef = useRef(false);
  armedRef.current = confirmResetPending;

  const cancelClear = useCallback((options?: InlineConfirmCancelOptions) => {
    if (!armedRef.current) return;
    armedRef.current = false;
    setConfirmResetPending(false);
    if (!options?.silent) {
      setResetStatusMessage(CLEAR_CANCELLED_MESSAGE);
    }
  }, []);

  const completeClear = (message: string) => {
    armedRef.current = false;
    setConfirmResetPending(false);
    setResetStatusMessage(message);
  };

  const executeClear = async () => {
    if (clearingRef.current) return;
    if (isDemoMode || isDemoSessionStorageActive()) {
      if (armedRef.current) {
        cancelClear({ restoreFocus: false, silent: true });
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
      completeClear(ok ? CLEAR_CONFIRMED_MESSAGE : CLEAR_FAILED_MESSAGE);
    } catch {
      if (isDemoMode || isDemoSessionStorageActive()) {
        return;
      }
      pauseAutosave();
      cancelPendingRestore();
      const localCleared = clearCoreLocalStorageFallback({ isDemoMode: false });
      const idbCleared = await clearPersistedFmStateFromIndexedDb().catch(() => false);
      const saveCacheCleared = await clearOfflineSaveCacheAndBroadcastFallback({
        isDemoMode: false,
      });
      if (localCleared && idbCleared && saveCacheCleared) {
        onCleared();
        onResetNonce();
      }
      globalThis.setTimeout(resumeAutosave, 0);
      showToast(CLEAR_FAILED_MESSAGE, 'error');
      completeClear(CLEAR_FAILED_MESSAGE);
    } finally {
      clearingRef.current = false;
      setIsClearing(false);
    }
  };

  const requestClear = async () => {
    if (clearingRef.current) return;
    if (isDemoMode || isDemoSessionStorageActive()) {
      if (armedRef.current) {
        cancelClear({ restoreFocus: false, silent: true });
      }
      return;
    }

    if (!armedRef.current) {
      armedRef.current = true;
      setConfirmResetPending(true);
      setResetStatusMessage(CLEAR_ARMED_MESSAGE);
      return;
    }

    await executeClear();
  };

  return {
    confirmResetPending,
    isClearing,
    requestClear,
    confirmClear: executeClear,
    cancelClear,
    resetStatusMessage,
  };
}
