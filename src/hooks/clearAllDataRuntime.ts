/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { clearPersistedFmState } from '../services/fmStorage';
import { isDemoSessionStorageActive } from '../utils/browserStorage';
import { clearDecodeTarget } from '../utils/decodeTarget';
import { feedback, type FeedbackTone } from '../utils/feedbackBus';
import { clearFirstTasksDismissed } from '../utils/onboardingCopy';
import { clearReturnSignals } from '../utils/returnSignals';

export interface ClearAllDataOptions {
  /** When true, destructive clear actions are blocked to protect real saved campaigns. */
  isDemoMode?: boolean;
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
  clearViewPrefs?: () => Promise<void> | void | boolean;
  clearRecentViews?: () => Promise<void> | void | boolean;
  clearBuildMemory?: () => Promise<void> | void | boolean;
  loadClearModules?: () => Promise<
    [
      { clearProgressionArchive: () => void },
      { clearAllSaveCache: () => Promise<void> },
      { clearAllChatHistory: () => void },
    ]
  >;
  loadCompanionAndOverrideModules?: () => Promise<
    [{ clearAllCompanionStores: () => boolean }, { clearTacticRoleOverrides: () => unknown }]
  >;
  loadLocalPrefModules?: () => Promise<
    [
      { clearViewPreferences: () => boolean; clearRecentViews: () => boolean },
      { clearFm27BuildMemory: () => boolean },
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
  | 'clearViewPrefs'
  | 'clearRecentViews'
  | 'clearBuildMemory'
  | 'loadClearModules'
  | 'loadCompanionAndOverrideModules'
  | 'loadLocalPrefModules'
> & {
  isDemoMode?: boolean;
  pauseAutosave?: () => void;
  cancelPendingRestore?: () => void;
};

/**
 * Shared storage teardown used by both `useClearAllData` and `AppErrorBoundaryFallback`.
 * Pauses autosave when callbacks are available, wipes persisted state, progression
 * history, chat history, cached saves, all registered companion stores, tactic
 * role overrides, onboarding dismissal, and decode target preference, then clears
 * persisted state once more to catch any late IndexedDB write.
 */
export async function clearAllBrowserStorage(deps: ClearBrowserStorageDeps = {}): Promise<void> {
  if (deps.isDemoMode || isDemoSessionStorageActive()) {
    return;
  }
  const {
    pauseAutosave,
    cancelPendingRestore,
    clearPersisted = clearPersistedFmState,
    clearProgression,
    clearSaveCache,
    clearChatHistory,
    clearCompanionStores,
    clearTacticOverrides,
    clearViewPrefs,
    clearRecentViews,
    clearBuildMemory,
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
      ]),
    loadLocalPrefModules = () =>
      Promise.all([import('../utils/viewPreferences'), import('../utils/fm27BuildMemory')]),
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
  if (clearCompanionStores && clearTacticOverrides) {
    await clearCompanionStores();
    await clearTacticOverrides();
  } else {
    const [{ clearAllCompanionStores }, { clearTacticRoleOverrides }] =
      await loadCompanionAndOverrideModules();
    await (clearCompanionStores ? clearCompanionStores() : clearAllCompanionStores());
    await (clearTacticOverrides ? clearTacticOverrides() : clearTacticRoleOverrides());
  }
  if (clearViewPrefs && clearRecentViews && clearBuildMemory) {
    await clearViewPrefs();
    await clearRecentViews();
    await clearBuildMemory();
  } else {
    const [
      { clearViewPreferences, clearRecentViews: clearRecentViewsDefault },
      { clearFm27BuildMemory },
    ] = await loadLocalPrefModules();
    await (clearViewPrefs ? clearViewPrefs() : clearViewPreferences());
    await (clearRecentViews ? clearRecentViews() : clearRecentViewsDefault());
    await (clearBuildMemory ? clearBuildMemory() : clearFm27BuildMemory());
  }
  clearReturnSignals();
  clearFirstTasksDismissed();
  clearDecodeTarget();
  // A late auto-save IndexedDB write may land after the wipe; clear once more.
  await clearPersisted();
}

export async function runClearAllData(
  callbacks: Pick<
    ClearAllDataOptions,
    | 'isDemoMode'
    | 'pauseAutosave'
    | 'cancelPendingRestore'
    | 'resumeAutosave'
    | 'onCleared'
    | 'onResetNonce'
    | 'showToast'
  >,
  deps: ClearAllDataDeps & { isDemoMode?: boolean } = {},
): Promise<boolean> {
  if (callbacks.isDemoMode || deps.isDemoMode || isDemoSessionStorageActive()) {
    return false;
  }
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
