/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  clearCoreLocalStorageFallback,
  clearPersistedFmState,
  CROSS_TAB_IDB_BEACON_STORAGE_KEYS,
} from '../services/fmStorage';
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
  /** Test seam for overriding dynamic import of clearAllDataRuntime. */
  loadClearRuntime?: () => Promise<{ runClearAllData: typeof runClearAllData }>;
}

export interface ClearAllDataDeps {
  clearPersisted?: () => Promise<unknown>;
  clearProgression?: () => unknown;
  clearSaveCache?: () => Promise<unknown>;
  clearChatHistory?: () => unknown;
  clearCompanionStores?: () => unknown;
  clearTacticOverrides?: () => unknown;
  clearViewPrefs?: () => unknown;
  clearRecentViews?: () => unknown;
  clearBuildMemory?: () => unknown;
  /** Test seam for injecting single-module dynamic import failures without altering Vite static import analysis. */
  loadModule?: <T>(index: number, fallback: () => Promise<T>) => Promise<T>;
  loadClearModules?: () => Promise<
    [
      { clearProgressionArchive: () => unknown },
      { clearAllSaveCache: () => Promise<unknown> },
      { clearAllChatHistory: () => unknown },
    ]
  >;
  loadCompanionAndOverrideModules?: () => Promise<
    [
      { clearAllCompanionStores: () => unknown },
      {
        clearAllTacticRoleOverrides?: () => unknown;
        clearTacticRoleOverrides?: () => unknown;
      },
    ]
  >;
  loadLocalPrefModules?: () => Promise<
    [
      { clearViewPreferences: () => unknown; clearRecentViews: () => unknown },
      { clearFm27BuildMemory: () => unknown },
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
  | 'loadModule'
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
    loadModule,
    loadClearModules,
    loadCompanionAndOverrideModules,
    loadLocalPrefModules,
  } = deps;

  const failures: unknown[] = [];
  const run = async <T>(fn: () => Promise<T> | T): Promise<T | undefined> => {
    try {
      const result = await fn();
      if (result === false) {
        failures.push(new Error('Storage clear returned false'));
      }
      return result;
    } catch (err) {
      failures.push(err);
      return undefined;
    }
  };
  const load = <M>(index: number, imp: () => Promise<M>) =>
    run(() => (loadModule ? loadModule(index, imp) : imp()));
  const step = async <M>(
    override: (() => unknown) | undefined,
    index: number,
    imp: () => Promise<M>,
    fn: (m: M) => unknown,
  ): Promise<void> => {
    if (override) {
      await run(override);
      return;
    }
    const m = await load(index, imp);
    if (m) await run(() => fn(m));
  };

  pauseAutosave?.();
  cancelPendingRestore?.();
  await run(clearPersisted);

  if (loadClearModules && !(clearProgression && clearSaveCache && clearChatHistory)) {
    const m = await run(loadClearModules);
    if (m) {
      await run(clearProgression ?? m[0].clearProgressionArchive);
      await run(clearChatHistory ?? m[2].clearAllChatHistory);
      await run(clearSaveCache ?? m[1].clearAllSaveCache);
    }
  } else {
    await step(
      clearProgression,
      0,
      () => import('../utils/progressionDiff'),
      (m) => m.clearProgressionArchive(),
    );
    await step(
      clearChatHistory,
      1,
      () => import('../services/chatStorage'),
      (m) => m.clearAllChatHistory(),
    );
    await step(
      clearSaveCache,
      2,
      () => import('../services/saveCache'),
      (m) => m.clearAllSaveCache(),
    );
  }
  await run(() => clearCoreLocalStorageFallback(CROSS_TAB_IDB_BEACON_STORAGE_KEYS));

  if (loadCompanionAndOverrideModules && !(clearCompanionStores && clearTacticOverrides)) {
    const m = await run(loadCompanionAndOverrideModules);
    if (m) {
      await run(clearCompanionStores ?? m[0].clearAllCompanionStores);
      const clearOverrides =
        clearTacticOverrides ?? m[1].clearAllTacticRoleOverrides ?? m[1].clearTacticRoleOverrides;
      if (clearOverrides) await run(clearOverrides);
    }
  } else {
    await step(
      clearCompanionStores,
      3,
      () => import('../services/companionStores'),
      (m) => m.clearAllCompanionStores(),
    );
    await step(
      clearTacticOverrides,
      4,
      () => import('../utils/fm27TacticRoleInference'),
      (m) => m.clearAllTacticRoleOverrides(),
    );
  }

  if (loadLocalPrefModules && !(clearViewPrefs && clearRecentViews && clearBuildMemory)) {
    const m = await run(loadLocalPrefModules);
    if (m) {
      await run(clearViewPrefs ?? m[0].clearViewPreferences);
      await run(clearRecentViews ?? m[0].clearRecentViews);
      await run(clearBuildMemory ?? m[1].clearFm27BuildMemory);
    }
  } else {
    const m =
      clearViewPrefs && clearRecentViews
        ? undefined
        : await load(5, () => import('../utils/viewPreferences'));
    if (clearViewPrefs || m) await run(clearViewPrefs ?? m!.clearViewPreferences);
    if (clearRecentViews || m) await run(clearRecentViews ?? m!.clearRecentViews);
    await step(
      clearBuildMemory,
      6,
      () => import('../utils/fm27BuildMemory'),
      (m) => m.clearFm27BuildMemory(),
    );
  }

  // A late auto-save IndexedDB write may land after the wipe; clear once more.
  const trailingSteps: Array<() => unknown> = [
    clearReturnSignals,
    clearFirstTasksDismissed,
    clearDecodeTarget,
    clearPersisted,
  ];
  for (const fn of trailingSteps) {
    await run(fn);
  }

  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    const firstMsg = failures[0] instanceof Error ? failures[0].message : String(failures[0]);
    throw new AggregateError(
      failures,
      `Storage clear failed (${failures.length} errors): ${firstMsg}`,
    );
  }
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
  const { resumeAutosave } = callbacks;
  const {
    scheduleResume = (fn) => globalThis.setTimeout(fn, 0),
    notifyError = (text) => feedback.error(text),
  } = deps;

  // Block auto-save while the reset is applied, and stop an in-flight IndexedDB
  // restore from writing cleared state back.
  try {
    await clearAllBrowserStorage({
      ...deps,
      pauseAutosave: callbacks.pauseAutosave,
      cancelPendingRestore: callbacks.cancelPendingRestore,
    });
    callbacks.onCleared();
    callbacks.onResetNonce();
    callbacks.showToast('All saved data and cached snapshots cleared.');
    return true;
  } catch (err) {
    console.warn('Failed to clear FM27 data:', err);
    notifyError('Could not clear saved data. Please try again.');
    return false;
  } finally {
    scheduleResume(resumeAutosave);
  }
}
