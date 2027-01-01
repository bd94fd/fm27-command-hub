/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  loadPersistedFmState,
  loadPersistedFmStateFromIndexedDb,
  readLatestStoredCampaignRevision,
  readStoredCampaignRevision,
  readSyncRevision,
  savePersistedFmState,
  type FmHubPersistedState,
  type SavePersistedFmStateOptions,
  type SaveRevisionConflict,
  type SaveRevisionConflictReason,
} from '../services/fmStorage';
import {
  hasPersistableContent,
  hasPersistedContent,
  isIndexedDbSnapshotNewer,
} from '../utils/persistedStateRecency';
import { captureException, reportWorkflowFailure } from '../utils/telemetry';
import { createLazyModuleLoader } from '../utils/lazyModuleCache';
import type { DeepJourneyReport, SaveHistoryPoint } from '../services/saveCache';
import type { CrossTabSyncMessage } from '../services/crossTabSync';
import type { RestorePersistedCampaignOptions } from '../utils/campaignState';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';

export type PersistableSnapshot = Omit<FmHubPersistedState, 'version' | 'lastSyncedAt'>;
export type CrossTabConflict = SaveRevisionConflict;
type ColdStartPhase = 'hydrating' | 'ready' | 'superseded';
const REPLACE_NULLABLE_OPTIONS: RestorePersistedCampaignOptions = { replaceNullableFields: true };
const crossTabSyncLoader = createLazyModuleLoader(
  () => import('../services/crossTabSync'),
  'useSavePersistence:crossTabSync',
);

export interface ExternalSyncInfo {
  revision: number;
  syncedAt: string;
}

export { hasPersistableContent };

export const DEFAULT_PERSIST_FAILED_REASON =
  'Auto-save could not write to browser storage. Export a backup to keep your changes safe.';

export interface PersistOutcomeHandlers {
  onPersisted: (committedRevision?: number) => void;
  onLocalRevisionCommitted?: (revision: number) => void;
  onRevisionCommitted?: (revision?: number) => void;
  onPersistFailed?: (reason: string) => void;
  onConflict?: (conflict: CrossTabConflict) => void;
  expectedRevision?: number;
  force?: boolean;
  flushOnUnload?: boolean;
  preserveExistingHydratedSave?: boolean;
  failureNotifiedRef: { current: boolean };
  isCancelled?: () => boolean;
  saveFn?: (
    snapshot: PersistableSnapshot,
    options?: SavePersistedFmStateOptions,
  ) => Promise<boolean>;
  reportException?: typeof captureException;
}

/**
 * Persists a snapshot and reports failures at most once per consecutive failure
 * streak so users are warned immediately without toast spam.
 * Revision conflicts are routed to `onConflict` without triggering storage-quota warnings.
 */
export async function persistSnapshotWithFeedback(
  snapshot: PersistableSnapshot,
  {
    onPersisted,
    onLocalRevisionCommitted,
    onRevisionCommitted,
    onPersistFailed,
    onConflict,
    expectedRevision,
    force,
    flushOnUnload,
    preserveExistingHydratedSave,
    failureNotifiedRef,
    isCancelled = () => false,
    saveFn = savePersistedFmState,
    reportException = captureException,
  }: PersistOutcomeHandlers,
): Promise<boolean> {
  let detectedConflict: CrossTabConflict | null = null;
  let committedRevision: number | undefined;
  let reportedCommittedRevision = false;
  const recordCommitted = (revision: number) => {
    if (Number.isInteger(revision) && revision > 0) {
      committedRevision = Math.max(committedRevision ?? 0, revision);
    }
  };
  const saveOptions: SavePersistedFmStateOptions | undefined =
    expectedRevision !== undefined ||
    force ||
    flushOnUnload ||
    preserveExistingHydratedSave ||
    onConflict ||
    onLocalRevisionCommitted ||
    onRevisionCommitted
      ? {
          expectedRevision,
          force,
          flushOnUnload,
          preserveExistingHydratedSave,
          onConflict: (conflict) => {
            detectedConflict = conflict;
          },
          onLocalRevisionCommitted: (revision) => {
            recordCommitted(revision);
            onLocalRevisionCommitted?.(revision);
          },
          onRevisionCommitted: (revision) => {
            recordCommitted(revision);
            reportedCommittedRevision = true;
            onRevisionCommitted?.(revision);
          },
        }
      : undefined;

  const notifyFailure = (err: unknown, stage: 'write_false' | 'write_throw') => {
    if (!failureNotifiedRef.current) {
      failureNotifiedRef.current = true;
      reportException(err, { scope: 'save_persistence.autosave', stage });
      onPersistFailed?.(DEFAULT_PERSIST_FAILED_REASON);
    }
  };

  try {
    const didSave = saveOptions ? await saveFn(snapshot, saveOptions) : await saveFn(snapshot);
    if (didSave && !detectedConflict && !reportedCommittedRevision) {
      onRevisionCommitted?.(committedRevision);
    }
    if (isCancelled()) return didSave;
    if (detectedConflict) {
      onConflict?.(detectedConflict);
      return false;
    }
    if (didSave) {
      failureNotifiedRef.current = false;
      onPersisted(committedRevision);
      return true;
    }
    notifyFailure(new Error('Auto-save failed to persist FM27 state'), 'write_false');
    return false;
  } catch (err) {
    console.warn('Failed to auto-save FM27 state:', err);
    if (!isCancelled()) {
      notifyFailure(err, 'write_throw');
    }
    return false;
  }
}

export interface ColdStartJourneyLoadDeps {
  loadModules?: () => Promise<{
    listSaveHistoryPoints: () => Promise<SaveHistoryPoint[]>;
    listLatestSaveHistoryPoints?: (limit: number, clubName?: string) => Promise<SaveHistoryPoint[]>;
    buildDeepJourneyReport: typeof import('../services/saveCache').buildDeepJourneyReport;
    selectJourneyPair: typeof import('../utils/saveJourneyTimeline').selectJourneyPair;
  }>;
  isCancelled: () => boolean;
  matches: PersistableSnapshot['matches'];
  clubName?: string | null;
  onJourneyReport: (report: DeepJourneyReport) => void;
  reportException?: typeof captureException;
}

const loadJourneyModules = () =>
  Promise.all([import('../services/saveCache'), import('../utils/saveJourneyTimeline')]).then(
    ([{ listSaveHistoryPoints, buildDeepJourneyReport }, { selectJourneyPair }]) => ({
      listSaveHistoryPoints,
      buildDeepJourneyReport,
      selectJourneyPair,
    }),
  );

const resolveJourneyReport = (
  loadModules: NonNullable<ColdStartJourneyLoadDeps['loadModules']>,
  isCancelled: () => boolean,
  matches: PersistableSnapshot['matches'],
  clubName?: string | null,
): Promise<DeepJourneyReport | null | undefined> =>
  Promise.resolve()
    .then(() => loadModules())
    .then(({ listSaveHistoryPoints, buildDeepJourneyReport, selectJourneyPair }) =>
      listSaveHistoryPoints().then((items: SaveHistoryPoint[]) => {
        if (isCancelled()) return undefined;
        const trimmedClub =
          typeof clubName === 'string' && clubName.trim() ? clubName.trim() : undefined;
        const pair = selectJourneyPair(items, trimmedClub) ?? selectJourneyPair(items);
        return pair
          ? (buildDeepJourneyReport(pair.previous, pair.latest, pair.sameClub, matches) ?? null)
          : null;
      }),
    );

export function loadColdStartJourneyReport({
  loadModules = loadJourneyModules,
  isCancelled,
  matches,
  clubName,
  onJourneyReport,
  reportException = captureException,
}: ColdStartJourneyLoadDeps): Promise<void> {
  return resolveJourneyReport(loadModules, isCancelled, matches, clubName)
    .then((report) => {
      if (report) onJourneyReport(report);
    })
    .catch((err) => {
      reportWorkflowFailure({
        scope: 'save_persistence.history_load',
        stage: 'cold_start',
        error: err,
        captureExceptionFn: reportException,
      });
    });
}

export interface SavePersistenceOptions {
  snapshot: PersistableSnapshot;
  isDemoMode?: boolean;
  onRestore: (saved: FmHubPersistedState, options?: RestorePersistedCampaignOptions) => void;
  onJourneyReport: (report: DeepJourneyReport | null) => void;
  onPersisted: () => void;
  onPersistFailed?: (reason: string) => void;
  onConflict?: (conflict: CrossTabConflict | null) => void;
  onExternalSync?: (info: ExternalSyncInfo) => void;
  onExternalClear?: () => void;
  onColdStartSettled?: (hasExistingSave: boolean) => void;
}

export interface LoadLatestFromStorageOptions {
  /**
   * Set to true when exiting Demo Mode so empty storage resets revision state
   * and resumes autosave without firing cross-tab `onExternalClear` callbacks.
   */
  fromDemoExit?: boolean;
}

export interface SavePersistence {
  /** True once cold-start storage restore has settled, failed, or been cancelled. */
  isColdStartHydrated: boolean;
  /** Stops an in-flight IndexedDB read from applying over a save the user just cleared. */
  cancelPendingRestore: () => void;
  pauseAutosave: () => void;
  resumeAutosave: (options?: { flush?: boolean }) => void;
  /** Conflict recovery or Demo Mode exit: load the latest saved revision from storage. */
  loadLatestFromStorage: (options?: LoadLatestFromStorageOptions) => Promise<boolean>;
  /** Conflict recovery: overwrite storage with local edits under a new monotonic revision. */
  forceKeepLocal: () => Promise<boolean>;
  /** Synchronizes this tab's tracked revision after an explicit backup restore or clear. */
  syncKnownRevision: (revision?: number) => void;
}

function resolveCommittedRevision(committedRevision?: number): number {
  return typeof committedRevision === 'number' &&
    Number.isInteger(committedRevision) &&
    committedRevision > 0
    ? committedRevision
    : readStoredCampaignRevision().revision;
}

async function readLatestPersistedCampaign(): Promise<FmHubPersistedState | null> {
  const localSaved = loadPersistedFmState();
  let idbSaved: FmHubPersistedState | null = null;
  try {
    idbSaved = await loadPersistedFmStateFromIndexedDb();
  } catch {
    idbSaved = null;
  }
  if (hasPersistedContent(idbSaved) && isIndexedDbSnapshotNewer(idbSaved, localSaved)) {
    return idbSaved;
  }
  return hasPersistedContent(localSaved) ? localSaved : null;
}

/**
 * Restores the previous session on cold start, then keeps it saved while the tab
 * is alive. Guarded by monotonic cross-tab revisions so stale tabs never overwrite
 * newer edits from another tab: clean tabs rehydrate automatically without echo
 * writebacks, while dirty tabs pause autosave and surface a conflict prompt.
 */
export function useSavePersistence(options: SavePersistenceOptions): SavePersistence {
  const { snapshot, isDemoMode = false } = options;
  const [coldStartPhase, setColdStartPhase] = useState<ColdStartPhase>('hydrating');
  const [autosaveFlushNonce, setAutosaveFlushNonce] = useState(0);
  const coldStartPhaseRef = useRef<ColdStartPhase>('hydrating');
  const restoreRequestIdRef = useRef(0);
  const coldStartHadSavedRef = useRef(false);
  const isMountedRef = useRef(true);
  const autosavePausedRef = useRef(false);
  const isDemoModeRef = useRef(isDemoMode);
  isDemoModeRef.current = isDemoMode;
  // Set before calling onRestore(...) so the restored commit is skipped
  // once React applies the snapshot instead of scheduling a redundant writeback.
  const pendingRestoreSkipRef = useRef(false);
  const pendingRestoreSeenSnapshotRef = useRef<PersistableSnapshot | null>(null);
  const pendingHydrationEditRef = useRef(false);
  const fallbackHydratedSaveRef = useRef<HydratedSaveState | null>(null);
  const preserveExistingHydratedSaveRef = useRef(false);
  const prevSnapshotRef = useRef(snapshot);
  const persistFailureNotifiedRef = useRef(false);
  const knownRevisionRef = useRef(0);
  const hasUnsavedEditsRef = useRef(false);
  const clearedExternallyRef = useRef(false);
  const pendingCrossTabMessageRef = useRef<CrossTabSyncMessage | null>(null);
  const campaignMessageRequestIdRef = useRef(0);
  const handleCampaignCrossTabMessageRef = useRef<((message: CrossTabSyncMessage) => void) | null>(
    null,
  );
  const pendingTimerRef = useRef<number | null>(null);
  const latestSnapshotRef = useRef(snapshot);
  latestSnapshotRef.current = snapshot;
  if (pendingRestoreSkipRef.current && snapshot !== prevSnapshotRef.current) {
    if (pendingRestoreSeenSnapshotRef.current === null) {
      pendingRestoreSeenSnapshotRef.current = snapshot;
    } else if (pendingRestoreSeenSnapshotRef.current !== snapshot) {
      // A subsequent local edit rendered before passive effects flushed the
      // restore skip — clear the skip flag so the edit is neither swallowed
      // nor silently overwritten by a competing cross-tab sync event.
      pendingRestoreSkipRef.current = false;
      pendingRestoreSeenSnapshotRef.current = null;
    }
  }

  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const clearPendingTimer = useCallback(() => {
    if (pendingTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  }, []);

  const transitionColdStart = useCallback(
    (nextPhase: Exclude<ColdStartPhase, 'hydrating'>, hasExistingSave: boolean) => {
      if (coldStartPhaseRef.current !== 'hydrating') return;
      coldStartPhaseRef.current = nextPhase;
      if (isMountedRef.current) {
        setColdStartPhase(nextPhase);
      }
      callbacksRef.current.onColdStartSettled?.(hasExistingSave);
    },
    [],
  );

  const cancelPendingRestore = useCallback(() => {
    restoreRequestIdRef.current += 1;
    pendingRestoreSkipRef.current = false;
    pendingRestoreSeenSnapshotRef.current = null;
    fallbackHydratedSaveRef.current = null;
    preserveExistingHydratedSaveRef.current = false;
    pendingCrossTabMessageRef.current = null;
    transitionColdStart('superseded', coldStartHadSavedRef.current);
  }, [transitionColdStart]);
  const pauseAutosave = useCallback(() => {
    autosavePausedRef.current = true;
    clearPendingTimer();
  }, [clearPendingTimer]);
  const resumeAutosave = useCallback((options?: { flush?: boolean }) => {
    autosavePausedRef.current = false;
    if (options?.flush) {
      pendingHydrationEditRef.current = true;
      setAutosaveFlushNonce((n) => n + 1);
    }
  }, []);
  const syncKnownRevision = useCallback((revision?: number) => {
    campaignMessageRequestIdRef.current += 1;
    fallbackHydratedSaveRef.current = null;
    preserveExistingHydratedSaveRef.current = false;
    knownRevisionRef.current =
      typeof revision === 'number' && Number.isInteger(revision) && revision >= 0
        ? revision
        : readStoredCampaignRevision().revision;
    hasUnsavedEditsRef.current = false;
    clearedExternallyRef.current = false;
    persistFailureNotifiedRef.current = false;
    callbacksRef.current.onConflict?.(null);
  }, []);

  const applyExternalClear = useCallback(
    (forceNotify = false) => {
      campaignMessageRequestIdRef.current += 1;
      const hadLocalState =
        knownRevisionRef.current > 0 || hasPersistableContent(latestSnapshotRef.current);
      const shouldNotify = forceNotify || (!clearedExternallyRef.current && hadLocalState);
      clearPendingTimer();
      fallbackHydratedSaveRef.current = null;
      preserveExistingHydratedSaveRef.current = false;
      knownRevisionRef.current = 0;
      hasUnsavedEditsRef.current = false;
      autosavePausedRef.current = false;
      clearedExternallyRef.current = true;
      persistFailureNotifiedRef.current = false;
      callbacksRef.current.onConflict?.(null);
      if (shouldNotify) {
        callbacksRef.current.onExternalClear?.();
      }
    },
    [clearPendingTimer],
  );

  const hasPendingUnsavedEdits = useCallback((): boolean => {
    if (hasUnsavedEditsRef.current) return true;
    return (
      !isDemoModeRef.current &&
      !pendingRestoreSkipRef.current &&
      !autosavePausedRef.current &&
      latestSnapshotRef.current !== prevSnapshotRef.current &&
      hasPersistableContent(latestSnapshotRef.current)
    );
  }, []);

  const isIdleWithEmptyLocalStorage = useCallback(
    () =>
      !isDemoModeRef.current &&
      !hasPendingUnsavedEdits() &&
      !clearedExternallyRef.current &&
      !hasPersistedContent(loadPersistedFmState()),
    [hasPendingUnsavedEdits],
  );

  const reconcileExternalClear = useCallback(
    (isActive: () => boolean) => {
      void readLatestPersistedCampaign().then((latest) => {
        if (!isActive() || isDemoModeRef.current || hasPendingUnsavedEdits()) return;
        if (!latest) applyExternalClear();
      });
    },
    [applyExternalClear, hasPendingUnsavedEdits],
  );

  const loadLatestFromStorage = useCallback(
    async (options?: LoadLatestFromStorageOptions): Promise<boolean> => {
      campaignMessageRequestIdRef.current += 1;
      clearPendingTimer();
      fallbackHydratedSaveRef.current = null;
      preserveExistingHydratedSaveRef.current = false;
      if (options?.fromDemoExit) {
        isDemoModeRef.current = false;
      }
      const requestId = ++restoreRequestIdRef.current;
      const latest = await readLatestPersistedCampaign();
      if (isDemoModeRef.current || restoreRequestIdRef.current !== requestId) {
        return false;
      }
      if (!latest) {
        if (!options?.fromDemoExit) {
          applyExternalClear(true);
          return false;
        }
        knownRevisionRef.current = 0;
      } else {
        knownRevisionRef.current = Math.max(
          readSyncRevision(latest),
          readStoredCampaignRevision().revision,
        );
        pendingRestoreSkipRef.current = true;
        pendingRestoreSeenSnapshotRef.current = null;
      }
      hasUnsavedEditsRef.current = false;
      autosavePausedRef.current = false;
      clearedExternallyRef.current = false;
      persistFailureNotifiedRef.current = false;
      callbacksRef.current.onConflict?.(null);
      if (!latest) return false;
      callbacksRef.current.onRestore(latest, REPLACE_NULLABLE_OPTIONS);
      return true;
    },
    [applyExternalClear, clearPendingTimer],
  );

  const advanceKnownRevision = useCallback((committedRevision?: number, maxRevision?: number) => {
    if (isDemoModeRef.current || clearedExternallyRef.current) return;
    const hasExplicitCommittedRevision =
      typeof committedRevision === 'number' &&
      Number.isInteger(committedRevision) &&
      committedRevision > 0;
    const target = hasExplicitCommittedRevision
      ? committedRevision
      : readStoredCampaignRevision().revision;
    knownRevisionRef.current = Math.max(
      knownRevisionRef.current,
      hasExplicitCommittedRevision || maxRevision === undefined
        ? target
        : Math.min(target, maxRevision),
    );
  }, []);

  const recordPersisted = useCallback((committedRevision?: number) => {
    knownRevisionRef.current = Math.max(
      knownRevisionRef.current,
      resolveCommittedRevision(committedRevision),
    );
    hasUnsavedEditsRef.current = false;
    clearedExternallyRef.current = false;
    callbacksRef.current.onPersisted();
  }, []);

  const pauseForConflict = useCallback(
    (
      storedRevision: number,
      storedSyncedAt: string | null,
      reason: SaveRevisionConflictReason = 'newer_revision',
    ) => {
      autosavePausedRef.current = true;
      hasUnsavedEditsRef.current = true;
      clearPendingTimer();
      callbacksRef.current.onConflict?.({
        expectedRevision: knownRevisionRef.current,
        storedRevision,
        storedSyncedAt,
        reason,
      });
    },
    [clearPendingTimer],
  );

  const persistSnapshot = useCallback(
    (
      target: PersistableSnapshot,
      extra: Omit<PersistOutcomeHandlers, 'onPersisted' | 'onPersistFailed' | 'failureNotifiedRef'>,
    ) =>
      persistSnapshotWithFeedback(target, {
        ...extra,
        onPersisted: recordPersisted,
        onPersistFailed: (reason) => callbacksRef.current.onPersistFailed?.(reason),
        failureNotifiedRef: persistFailureNotifiedRef,
      }),
    [recordPersisted],
  );

  const forceKeepLocal = useCallback(async (): Promise<boolean> => {
    campaignMessageRequestIdRef.current += 1;
    clearPendingTimer();
    if (isDemoModeRef.current) return false;
    autosavePausedRef.current = false;
    clearedExternallyRef.current = false;
    callbacksRef.current.onConflict?.(null);
    return persistSnapshot(latestSnapshotRef.current, {
      expectedRevision: knownRevisionRef.current,
      force: true,
      onLocalRevisionCommitted: advanceKnownRevision,
      onRevisionCommitted: advanceKnownRevision,
    });
  }, [advanceKnownRevision, clearPendingTimer, persistSnapshot]);

  useEffect(() => {
    isMountedRef.current = true;
    let effectActive = true;
    const mountRequestId = ++restoreRequestIdRef.current;
    const isColdStartStale = () =>
      coldStartPhaseRef.current === 'superseded' || restoreRequestIdRef.current !== mountRequestId;
    const settlePending = (hasSave: boolean) => {
      const msg = pendingCrossTabMessageRef.current;
      pendingCrossTabMessageRef.current = null;
      transitionColdStart('ready', hasSave);
      if (msg) handleCampaignCrossTabMessageRef.current?.(msg);
      return msg;
    };
    const saved = loadPersistedFmState();
    const hasLocalSaved = hasPersistedContent(saved);
    const startedFromCompactedShell = Boolean(
      saved && hasLocalSaved && saved.localStorageCompacted && !saved.hydratedFmSave,
    );
    coldStartHadSavedRef.current = hasLocalSaved;
    if (saved && hasLocalSaved) {
      knownRevisionRef.current = readSyncRevision(saved);
      pendingRestoreSkipRef.current = true;
      pendingRestoreSeenSnapshotRef.current = null;
      callbacksRef.current.onRestore(saved);
    }

    void loadPersistedFmStateFromIndexedDb()
      .then((idbSaved) => {
        if (isColdStartStale()) return saved;
        if (!hasPersistedContent(idbSaved) || !isIndexedDbSnapshotNewer(idbSaved, saved)) {
          if (startedFromCompactedShell && !idbSaved?.hydratedFmSave) {
            preserveExistingHydratedSaveRef.current = true;
          }
          return saved;
        }
        if (pendingHydrationEditRef.current) {
          if (
            startedFromCompactedShell &&
            idbSaved.hydratedFmSave &&
            !latestSnapshotRef.current.hydratedFmSave
          ) {
            fallbackHydratedSaveRef.current = idbSaved.hydratedFmSave;
            preserveExistingHydratedSaveRef.current = false;
            knownRevisionRef.current = Math.max(
              knownRevisionRef.current,
              readSyncRevision(idbSaved),
            );
            const mergedWithEarlyEdit: FmHubPersistedState = {
              ...idbSaved,
              ...latestSnapshotRef.current,
              hydratedFmSave: idbSaved.hydratedFmSave,
              localStorageCompacted: false,
            };
            callbacksRef.current.onRestore(mergedWithEarlyEdit);
            return mergedWithEarlyEdit;
          }
          return saved;
        }
        preserveExistingHydratedSaveRef.current = false;
        knownRevisionRef.current = Math.max(knownRevisionRef.current, readSyncRevision(idbSaved));
        pendingRestoreSkipRef.current = true;
        pendingRestoreSeenSnapshotRef.current = null;
        callbacksRef.current.onRestore(idbSaved, REPLACE_NULLABLE_OPTIONS);
        return idbSaved;
      })
      .then((activeSnapshot) => {
        if (!effectActive || isColdStartStale()) return;
        if (!pendingCrossTabMessageRef.current && hasLocalSaved && isIdleWithEmptyLocalStorage()) {
          transitionColdStart('ready', false);
          reconcileExternalClear(() => effectActive);
          return;
        }
        if (settlePending(hasPersistedContent(activeSnapshot))?.action === 'clear') return;
      })
      .catch((err) => {
        if (!effectActive || isColdStartStale()) return;
        if (startedFromCompactedShell) {
          preserveExistingHydratedSaveRef.current = true;
        }
        captureException(err, {
          scope: 'save_persistence.idb_restore',
          stage: 'cold_start',
        });
        settlePending(hasLocalSaved);
      });

    return () => {
      effectActive = false;
      isMountedRef.current = false;
      restoreRequestIdRef.current += 1;
    };
  }, [isIdleWithEmptyLocalStorage, reconcileExternalClear, transitionColdStart]);

  // Cross-tab invalidation listener: rehydrate clean idle tabs without echo
  // writebacks, or pause autosave + raise a conflict banner on dirty tabs.
  useEffect(() => {
    let active = true;
    let journeyRefreshRequestId = 0;
    let unsubscribeCampaign: (() => void) | null = null;
    let unsubscribeSnapshotHistory: (() => void) | null = null;
    void crossTabSyncLoader
      .load()
      .then(({ subscribeCrossTabStore }) => {
        if (!active) return;
        const isStale = () => !active || isDemoModeRef.current;
        const handleCampaignMessage = (message: CrossTabSyncMessage) => {
          if (isStale()) return;
          if (coldStartPhaseRef.current === 'hydrating') {
            pendingCrossTabMessageRef.current = message;
            return;
          }
          const localStored = readStoredCampaignRevision();
          const isExplicitClear = message.action === 'clear';
          const isRollback = message.action === 'rollback';
          if (
            !isExplicitClear &&
            !isRollback &&
            message.revision > 0 &&
            message.revision <= knownRevisionRef.current &&
            localStored.revision <= knownRevisionRef.current
          ) {
            return;
          }
          const requestId = ++campaignMessageRequestIdRef.current;
          const isRequestStale = () =>
            isStale() || requestId !== campaignMessageRequestIdRef.current;
          const isClearedRev = (rev: number) =>
            isExplicitClear || (!isRollback && message.revision === 0 && rev === 0);
          const pauseNewer = (rev: number, syncedAt: string | null) =>
            pauseForConflict(rev, syncedAt ?? message.syncedAt, 'newer_revision');

          const pauseCleared = () => pauseForConflict(0, null, 'storage_cleared');

          // Protect dirty tabs synchronously so pending debounce timers cannot
          // fire while IndexedDB revision verification is in flight.
          if (hasPendingUnsavedEdits()) {
            if (isClearedRev(localStored.revision)) {
              if (localStored.revision === 0) pauseCleared();
            } else {
              const syncIncoming = Math.max(message.revision, localStored.revision);
              if (isRollback || syncIncoming > knownRevisionRef.current) {
                pauseNewer(syncIncoming, localStored.syncedAt);
                return;
              }
            }
          }

          void readLatestStoredCampaignRevision().then((storedMeta) => {
            if (isRequestStale()) {
              return;
            }

            const rehydrateFromStorage = (minRevision = 0, allowRollback = false) => {
              void readLatestPersistedCampaign().then((latest) => {
                if (isRequestStale()) return;
                if (!latest) {
                  if (hasPendingUnsavedEdits()) pauseCleared();
                  else applyExternalClear();
                  return;
                }
                const persistedRev = Math.max(
                  readSyncRevision(latest),
                  storedMeta.revision,
                  readStoredCampaignRevision().revision,
                );
                const effectiveRev = allowRollback
                  ? persistedRev
                  : Math.max(persistedRev, minRevision);
                if (
                  !allowRollback &&
                  effectiveRev > 0 &&
                  effectiveRev <= knownRevisionRef.current
                ) {
                  return;
                }
                if (hasPendingUnsavedEdits()) {
                  pauseForConflict(effectiveRev, latest.lastSyncedAt, 'newer_revision');
                  return;
                }
                knownRevisionRef.current = allowRollback
                  ? persistedRev
                  : Math.max(knownRevisionRef.current, effectiveRev);
                autosavePausedRef.current = false;
                clearedExternallyRef.current = false;
                persistFailureNotifiedRef.current = false;
                pendingRestoreSkipRef.current = true;
                pendingRestoreSeenSnapshotRef.current = null;
                callbacksRef.current.onConflict?.(null);
                callbacksRef.current.onRestore(latest, REPLACE_NULLABLE_OPTIONS);
                callbacksRef.current.onExternalSync?.({
                  revision: knownRevisionRef.current,
                  syncedAt: latest.lastSyncedAt,
                });
              });
            };

            if (isClearedRev(storedMeta.revision)) {
              if (storedMeta.revision === 0) {
                if (hasPendingUnsavedEdits()) {
                  pauseCleared();
                  return;
                }
                if (isExplicitClear) {
                  applyExternalClear();
                  return;
                }
              } else if (hasPendingUnsavedEdits()) {
                // IndexedDB still has a committed campaign record, so storage was
                // not cleared across both stores.
                if (storedMeta.revision > knownRevisionRef.current) {
                  pauseNewer(storedMeta.revision, storedMeta.syncedAt);
                } else {
                  autosavePausedRef.current = false;
                  callbacksRef.current.onConflict?.(null);
                }
                return;
              }
              clearPendingTimer();
              rehydrateFromStorage();
              return;
            }

            const incomingRevision = Math.max(message.revision, storedMeta.revision);
            if (
              !isRollback &&
              incomingRevision > 0 &&
              incomingRevision <= knownRevisionRef.current
            ) {
              return;
            }
            if (hasPendingUnsavedEdits()) {
              pauseNewer(incomingRevision, storedMeta.syncedAt);
              return;
            }
            if (isRollback) clearPendingTimer();
            rehydrateFromStorage(isRollback ? 0 : message.revision, isRollback);
          });
        };
        handleCampaignCrossTabMessageRef.current = handleCampaignMessage;
        unsubscribeCampaign = subscribeCrossTabStore('campaign', handleCampaignMessage);

        // Reconcile if another tab cleared storage after cold start restored from
        // localStorage but before this lazy crossTabSync listener attached.
        if (
          coldStartPhaseRef.current !== 'hydrating' &&
          (coldStartHadSavedRef.current || knownRevisionRef.current > 0) &&
          hasPersistableContent(latestSnapshotRef.current) &&
          isIdleWithEmptyLocalStorage()
        ) {
          reconcileExternalClear(() => active);
        }

        unsubscribeSnapshotHistory = subscribeCrossTabStore('snapshotHistory', () => {
          if (isStale()) return;
          const requestId = ++journeyRefreshRequestId;
          void resolveJourneyReport(
            loadJourneyModules,
            () => isStale() || requestId !== journeyRefreshRequestId,
            latestSnapshotRef.current.matches ?? [],
            latestSnapshotRef.current.clubName,
          )
            .then((report) => {
              if (report !== undefined) callbacksRef.current.onJourneyReport(report);
            })
            .catch(() => {
              // Best-effort journey report refresh
            });
        });
      })
      .catch(() => {
        // Non-fatal if cross-tab coordinator chunk fails to load
      });
    return () => {
      active = false;
      handleCampaignCrossTabMessageRef.current = null;
      unsubscribeCampaign?.();
      unsubscribeSnapshotHistory?.();
    };
  }, [
    applyExternalClear,
    clearPendingTimer,
    hasPendingUnsavedEdits,
    isIdleWithEmptyLocalStorage,
    pauseForConflict,
    reconcileExternalClear,
  ]);

  // Debounced so a burst of edits does not stringify the whole save on every
  // keystroke; flushed immediately when the tab is hidden or unloaded.
  useEffect(() => {
    if (snapshot.hydratedFmSave) {
      fallbackHydratedSaveRef.current = null;
      preserveExistingHydratedSaveRef.current = false;
    }
    const snapshotChanged = snapshot !== prevSnapshotRef.current;
    if (snapshotChanged) {
      prevSnapshotRef.current = snapshot;
      if (pendingRestoreSkipRef.current) {
        pendingRestoreSkipRef.current = false;
        pendingRestoreSeenSnapshotRef.current = null;
        pendingHydrationEditRef.current = false;
        hasUnsavedEditsRef.current = false;
        return;
      }
    }
    if (isDemoMode) {
      clearPendingTimer();
      pendingHydrationEditRef.current = false;
      hasUnsavedEditsRef.current = false;
      return;
    }
    if (coldStartPhaseRef.current === 'hydrating') {
      if (snapshotChanged) {
        const shouldQueue = !autosavePausedRef.current && hasPersistableContent(snapshot);
        pendingHydrationEditRef.current = shouldQueue;
        if (shouldQueue) hasUnsavedEditsRef.current = true;
      }
      return;
    }
    if (autosavePausedRef.current || (!snapshotChanged && !pendingHydrationEditRef.current)) return;
    pendingHydrationEditRef.current = false;
    if (!hasPersistableContent(snapshot)) return;

    clearedExternallyRef.current = false;
    hasUnsavedEditsRef.current = true;

    let cancelled = false;
    let nonUnloadStarted = false;
    let unloadStarted = false;
    let flushSettled = false;
    let activeFlushAttempt = 0;
    const flushSave = (flushOnUnload = false) => {
      if (cancelled || flushSettled || autosavePausedRef.current || isDemoModeRef.current) return;
      if (flushOnUnload) {
        if (unloadStarted) return;
        unloadStarted = true;
      } else {
        if (nonUnloadStarted || unloadStarted) return;
        nonUnloadStarted = true;
      }
      const attemptId = ++activeFlushAttempt;
      pendingTimerRef.current = null;
      const flushExpectedRevision = knownRevisionRef.current;
      const isAttemptCancelled = () => cancelled || activeFlushAttempt !== attemptId;
      const syncCommittedRevision = (committedRevision?: number) =>
        advanceKnownRevision(committedRevision, flushExpectedRevision + 1);
      const snapshotToPersist: PersistableSnapshot =
        !snapshot.hydratedFmSave && fallbackHydratedSaveRef.current
          ? { ...snapshot, hydratedFmSave: fallbackHydratedSaveRef.current }
          : snapshot;
      void persistSnapshot(snapshotToPersist, {
        expectedRevision: flushExpectedRevision,
        ...(flushOnUnload ? { flushOnUnload: true } : {}),
        preserveExistingHydratedSave:
          preserveExistingHydratedSaveRef.current && !snapshotToPersist.hydratedFmSave
            ? true
            : undefined,
        onLocalRevisionCommitted: syncCommittedRevision,
        onRevisionCommitted: syncCommittedRevision,
        onConflict: (conflict) => {
          autosavePausedRef.current = true;
          hasUnsavedEditsRef.current = true;
          callbacksRef.current.onConflict?.(conflict);
        },
        isCancelled: isAttemptCancelled,
      }).finally(() => {
        if (!isAttemptCancelled()) {
          flushSettled = true;
        }
      });
    };

    const timer = window.setTimeout(() => flushSave(), 180);
    pendingTimerRef.current = timer;
    const handlePageHide = () => {
      clearPendingTimer();
      flushSave(true);
    };
    const handleVisibilityFlush = () => {
      if (document.visibilityState === 'hidden') {
        clearPendingTimer();
        flushSave(false);
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityFlush);

    return () => {
      cancelled = true;
      clearPendingTimer();
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityFlush);
    };
  }, [
    snapshot,
    isDemoMode,
    coldStartPhase,
    autosaveFlushNonce,
    advanceKnownRevision,
    clearPendingTimer,
    persistSnapshot,
  ]);

  return {
    isColdStartHydrated: coldStartPhase !== 'hydrating',
    cancelPendingRestore,
    pauseAutosave,
    resumeAutosave,
    loadLatestFromStorage,
    forceKeepLocal,
    syncKnownRevision,
  };
}
