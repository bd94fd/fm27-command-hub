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
import { hasPersistedContent, isIndexedDbSnapshotNewer } from '../utils/persistedStateRecency';
import { captureException, reportWorkflowFailure } from '../utils/telemetry';
import type { DeepJourneyReport, SaveHistoryPoint } from '../services/saveCache';
import type { CrossTabSyncMessage } from '../services/crossTabSync';

export type PersistableSnapshot = Omit<FmHubPersistedState, 'version' | 'lastSyncedAt'>;
export type CrossTabConflict = SaveRevisionConflict;

export interface ExternalSyncInfo {
  revision: number;
  syncedAt: string;
}

/** A snapshot is worth writing only when it carries something the user would miss. */
export function hasPersistableContent(snapshot: PersistableSnapshot): boolean {
  return (
    snapshot.players.length > 0 ||
    snapshot.matches.length > 0 ||
    (snapshot.staff?.length ?? 0) > 0 ||
    (snapshot.recruitmentCases?.length ?? 0) > 0 ||
    (snapshot.shortlists?.length ?? 0) > 0
  );
}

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
    failureNotifiedRef,
    isCancelled = () => false,
    saveFn = savePersistedFmState,
    reportException = captureException,
  }: PersistOutcomeHandlers,
): Promise<boolean> {
  let detectedConflict: CrossTabConflict | null = null;
  let committedRevision: number | undefined = undefined;
  const recordCommitted = (revision: number) => {
    if (Number.isInteger(revision) && revision > 0) {
      committedRevision =
        committedRevision === undefined ? revision : Math.max(committedRevision, revision);
    }
  };
  const saveOptions: SavePersistedFmStateOptions | undefined =
    expectedRevision !== undefined ||
    force ||
    onConflict ||
    onLocalRevisionCommitted ||
    onRevisionCommitted
      ? {
          expectedRevision,
          force,
          onConflict: (conflict) => {
            detectedConflict = conflict;
          },
          onLocalRevisionCommitted: (revision) => {
            recordCommitted(revision);
            onLocalRevisionCommitted?.(revision);
          },
          onRevisionCommitted: (revision) => {
            recordCommitted(revision);
          },
        }
      : undefined;

  try {
    const didSave = saveOptions ? await saveFn(snapshot, saveOptions) : await saveFn(snapshot);
    if (didSave && !detectedConflict) {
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
    if (!failureNotifiedRef.current) {
      failureNotifiedRef.current = true;
      reportException(new Error('Auto-save failed to persist FM27 state'), {
        scope: 'save_persistence.autosave',
        stage: 'write_false',
      });
      onPersistFailed?.(DEFAULT_PERSIST_FAILED_REASON);
    }
    return false;
  } catch (err) {
    console.warn('Failed to auto-save FM27 state:', err);
    if (!isCancelled() && !failureNotifiedRef.current) {
      failureNotifiedRef.current = true;
      reportException(err, {
        scope: 'save_persistence.autosave',
        stage: 'write_throw',
      });
      onPersistFailed?.(DEFAULT_PERSIST_FAILED_REASON);
    }
    return false;
  }
}

export interface ColdStartJourneyLoadDeps {
  loadModules?: () => Promise<{
    listSaveHistoryPoints: () => Promise<SaveHistoryPoint[]>;
    buildDeepJourneyReport: typeof import('../services/saveCache').buildDeepJourneyReport;
    selectJourneyPair: typeof import('../utils/saveJourneyTimeline').selectJourneyPair;
  }>;
  isCancelled: () => boolean;
  matches: PersistableSnapshot['matches'];
  onJourneyReport: (report: DeepJourneyReport) => void;
  reportException?: typeof captureException;
}

export function loadColdStartJourneyReport({
  loadModules = () =>
    Promise.all([import('../services/saveCache'), import('../utils/saveJourneyTimeline')]).then(
      ([{ listSaveHistoryPoints, buildDeepJourneyReport }, { selectJourneyPair }]) => ({
        listSaveHistoryPoints,
        buildDeepJourneyReport,
        selectJourneyPair,
      }),
    ),
  isCancelled,
  matches,
  onJourneyReport,
  reportException = captureException,
}: ColdStartJourneyLoadDeps): Promise<void> {
  return Promise.resolve()
    .then(() => loadModules())
    .then(({ listSaveHistoryPoints, buildDeepJourneyReport, selectJourneyPair }) =>
      listSaveHistoryPoints().then((items: SaveHistoryPoint[]) => {
        if (isCancelled()) return;
        const pair = selectJourneyPair(items);
        if (!pair) return;
        const report = buildDeepJourneyReport(pair.previous, pair.latest, pair.sameClub, matches);
        if (report) onJourneyReport(report);
      }),
    )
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
  onRestore: (saved: FmHubPersistedState) => void;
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
  resumeAutosave: () => void;
  /** Conflict recovery or Demo Mode exit: load the latest saved revision from storage. */
  loadLatestFromStorage: (options?: LoadLatestFromStorageOptions) => Promise<boolean>;
  /** Conflict recovery: overwrite storage with local edits under a new monotonic revision. */
  forceKeepLocal: () => Promise<boolean>;
  /** Synchronizes this tab's tracked revision after an explicit backup restore or clear. */
  syncKnownRevision: (revision?: number) => void;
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
export function useSavePersistence({
  snapshot,
  isDemoMode = false,
  onRestore,
  onJourneyReport,
  onPersisted,
  onPersistFailed,
  onConflict,
  onExternalSync,
  onExternalClear,
  onColdStartSettled,
}: SavePersistenceOptions): SavePersistence {
  const [isColdStartHydrated, setIsColdStartHydrated] = useState(false);
  const restoreCancelledRef = useRef(false);
  const restoreRequestIdRef = useRef(0);
  const coldStartSettledRef = useRef(false);
  const coldStartHadSavedRef = useRef(false);
  const isMountedRef = useRef(true);
  const autosavePausedRef = useRef(false);
  const isDemoModeRef = useRef(isDemoMode);
  isDemoModeRef.current = isDemoMode;
  // Closed until the IndexedDB recency check settles, so an older localStorage
  // restore can never be written back over a newer IndexedDB snapshot.
  const autosaveGateRef = useRef(true);
  // Set before calling onRestore(...) so the restored commit is skipped
  // once React applies the snapshot instead of scheduling a redundant writeback.
  const pendingRestoreSkipRef = useRef(false);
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

  const callbacks = {
    onRestore,
    onJourneyReport,
    onPersisted,
    onPersistFailed,
    onConflict,
    onExternalSync,
    onExternalClear,
    onColdStartSettled,
  };
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const clearPendingTimer = useCallback(() => {
    if (pendingTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  }, []);

  const settleColdStart = useCallback((hasExistingSave: boolean) => {
    if (coldStartSettledRef.current) return;
    coldStartSettledRef.current = true;
    if (isMountedRef.current) {
      setIsColdStartHydrated(true);
    }
    callbacksRef.current.onColdStartSettled?.(hasExistingSave);
  }, []);

  const cancelPendingRestore = useCallback(() => {
    restoreCancelledRef.current = true;
    restoreRequestIdRef.current += 1;
    settleColdStart(coldStartHadSavedRef.current);
  }, [settleColdStart]);
  const pauseAutosave = useCallback(() => {
    autosavePausedRef.current = true;
    clearPendingTimer();
  }, [clearPendingTimer]);
  const resumeAutosave = useCallback(() => {
    autosavePausedRef.current = false;
  }, []);
  const syncKnownRevision = useCallback((revision?: number) => {
    campaignMessageRequestIdRef.current += 1;
    knownRevisionRef.current =
      typeof revision === 'number' && Number.isInteger(revision) && revision >= 0
        ? revision
        : readStoredCampaignRevision().revision;
    hasUnsavedEditsRef.current = false;
    clearedExternallyRef.current = false;
    callbacksRef.current.onConflict?.(null);
  }, []);

  const applyExternalClear = useCallback(
    (forceNotify = false) => {
      campaignMessageRequestIdRef.current += 1;
      const hadLocalState =
        knownRevisionRef.current > 0 || hasPersistableContent(latestSnapshotRef.current);
      const shouldNotify = forceNotify || (!clearedExternallyRef.current && hadLocalState);
      clearPendingTimer();
      knownRevisionRef.current = 0;
      hasUnsavedEditsRef.current = false;
      autosavePausedRef.current = false;
      clearedExternallyRef.current = true;
      callbacksRef.current.onConflict?.(null);
      if (shouldNotify) {
        callbacksRef.current.onExternalClear?.();
      }
    },
    [clearPendingTimer],
  );

  const loadLatestFromStorage = useCallback(
    async (options?: LoadLatestFromStorageOptions): Promise<boolean> => {
      campaignMessageRequestIdRef.current += 1;
      clearPendingTimer();
      restoreCancelledRef.current = false;
      if (options?.fromDemoExit) {
        isDemoModeRef.current = false;
      }
      const requestId = ++restoreRequestIdRef.current;
      const latest = await readLatestPersistedCampaign();
      if (
        restoreCancelledRef.current ||
        isDemoModeRef.current ||
        restoreRequestIdRef.current !== requestId
      ) {
        return false;
      }
      if (!latest) {
        if (options?.fromDemoExit) {
          knownRevisionRef.current = 0;
          hasUnsavedEditsRef.current = false;
          autosavePausedRef.current = false;
          clearedExternallyRef.current = false;
          callbacksRef.current.onConflict?.(null);
        } else {
          applyExternalClear(true);
        }
        return false;
      }
      knownRevisionRef.current = Math.max(
        readSyncRevision(latest),
        readStoredCampaignRevision().revision,
      );
      hasUnsavedEditsRef.current = false;
      autosavePausedRef.current = false;
      clearedExternallyRef.current = false;
      pendingRestoreSkipRef.current = true;
      callbacksRef.current.onConflict?.(null);
      callbacksRef.current.onRestore(latest);
      return true;
    },
    [applyExternalClear, clearPendingTimer],
  );

  const recordPersisted = useCallback((committedRevision?: number) => {
    const nextKnown =
      typeof committedRevision === 'number' &&
      Number.isInteger(committedRevision) &&
      committedRevision > 0
        ? committedRevision
        : readStoredCampaignRevision().revision;
    knownRevisionRef.current = Math.max(knownRevisionRef.current, nextKnown);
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

  const forceKeepLocal = useCallback(async (): Promise<boolean> => {
    campaignMessageRequestIdRef.current += 1;
    clearPendingTimer();
    if (isDemoModeRef.current) return false;
    autosavePausedRef.current = false;
    clearedExternallyRef.current = false;
    callbacksRef.current.onConflict?.(null);
    const syncForcedRevision = (committedRevision?: number) => {
      if (isDemoModeRef.current || clearedExternallyRef.current) return;
      const nextKnown =
        typeof committedRevision === 'number' &&
        Number.isInteger(committedRevision) &&
        committedRevision > 0
          ? committedRevision
          : readStoredCampaignRevision().revision;
      knownRevisionRef.current = Math.max(knownRevisionRef.current, nextKnown);
    };
    return persistSnapshotWithFeedback(latestSnapshotRef.current, {
      expectedRevision: knownRevisionRef.current,
      force: true,
      onLocalRevisionCommitted: syncForcedRevision,
      onRevisionCommitted: syncForcedRevision,
      onPersisted: recordPersisted,
      onPersistFailed: (reason) => callbacksRef.current.onPersistFailed?.(reason),
      failureNotifiedRef: persistFailureNotifiedRef,
    });
  }, [clearPendingTimer, recordPersisted]);

  useEffect(() => {
    isMountedRef.current = true;
    let effectActive = true;
    restoreCancelledRef.current = false;
    const mountRequestId = ++restoreRequestIdRef.current;
    const saved = loadPersistedFmState();
    const hasLocalSaved = hasPersistedContent(saved);
    coldStartHadSavedRef.current = hasLocalSaved;
    if (saved && hasLocalSaved) {
      knownRevisionRef.current = readSyncRevision(saved);
      callbacksRef.current.onRestore(saved);
    }

    void loadPersistedFmStateFromIndexedDb()
      .then((idbSaved) => {
        if (restoreCancelledRef.current || restoreRequestIdRef.current !== mountRequestId) {
          return saved;
        }
        if (!hasPersistedContent(idbSaved)) return saved;
        if (!isIndexedDbSnapshotNewer(idbSaved, saved)) return saved;
        knownRevisionRef.current = Math.max(knownRevisionRef.current, readSyncRevision(idbSaved));
        pendingRestoreSkipRef.current = true;
        callbacksRef.current.onRestore(idbSaved);
        return idbSaved;
      })
      .then((activeSnapshot) => {
        autosaveGateRef.current = false;
        if (!effectActive) return;
        const pendingMessage = pendingCrossTabMessageRef.current;
        pendingCrossTabMessageRef.current = null;
        if (pendingMessage) {
          settleColdStart(hasPersistedContent(activeSnapshot));
          handleCampaignCrossTabMessageRef.current?.(pendingMessage);
          if (pendingMessage.action === 'clear') return;
        } else if (
          !restoreCancelledRef.current &&
          restoreRequestIdRef.current === mountRequestId &&
          !isDemoModeRef.current &&
          !hasUnsavedEditsRef.current &&
          !clearedExternallyRef.current &&
          hasLocalSaved &&
          !hasPersistedContent(loadPersistedFmState())
        ) {
          settleColdStart(false);
          void readLatestPersistedCampaign().then((latest) => {
            if (!effectActive || isDemoModeRef.current || hasUnsavedEditsRef.current) return;
            if (!latest) {
              applyExternalClear();
            }
          });
          return;
        } else {
          settleColdStart(hasPersistedContent(activeSnapshot));
        }
        if (restoreCancelledRef.current || restoreRequestIdRef.current !== mountRequestId) return;
        void loadColdStartJourneyReport({
          isCancelled: () =>
            restoreCancelledRef.current || restoreRequestIdRef.current !== mountRequestId,
          matches: activeSnapshot?.matches ?? [],
          onJourneyReport: (report) => callbacksRef.current.onJourneyReport(report),
        });
      })
      .catch((err) => {
        captureException(err, {
          scope: 'save_persistence.idb_restore',
          stage: 'cold_start',
        });
        autosaveGateRef.current = false;
        if (!effectActive) return;
        const pendingMessage = pendingCrossTabMessageRef.current;
        pendingCrossTabMessageRef.current = null;
        settleColdStart(hasLocalSaved);
        if (pendingMessage) {
          handleCampaignCrossTabMessageRef.current?.(pendingMessage);
        }
      });

    return () => {
      effectActive = false;
      isMountedRef.current = false;
      restoreCancelledRef.current = true;
      restoreRequestIdRef.current += 1;
    };
  }, [applyExternalClear, settleColdStart]);

  // Cross-tab invalidation listener: rehydrate clean idle tabs without echo
  // writebacks, or pause autosave + raise a conflict banner on dirty tabs.
  useEffect(() => {
    let active = true;
    let journeyRefreshRequestId = 0;
    let unsubscribeCampaign: (() => void) | null = null;
    let unsubscribeSnapshotHistory: (() => void) | null = null;
    void import('../services/crossTabSync').then(({ subscribeCrossTabStore }) => {
      if (!active) return;
      const handleCampaignMessage = (message: CrossTabSyncMessage) => {
        if (!active || isDemoModeRef.current) return;
        if (autosaveGateRef.current) {
          pendingCrossTabMessageRef.current = message;
          return;
        }
        const requestId = ++campaignMessageRequestIdRef.current;
        const localStored = readStoredCampaignRevision();
        const isExplicitClear = message.action === 'clear';
        const isRollback = message.action === 'rollback';

        // Protect dirty tabs synchronously so pending debounce timers cannot
        // fire while IndexedDB revision verification is in flight.
        if (hasUnsavedEditsRef.current) {
          if (
            isExplicitClear ||
            (!isRollback && message.revision === 0 && localStored.revision === 0)
          ) {
            if (localStored.revision === 0) {
              pauseForConflict(0, null, 'storage_cleared');
            }
          } else if (isRollback) {
            pauseForConflict(
              Math.max(localStored.revision, message.revision),
              localStored.syncedAt ?? message.syncedAt,
              'newer_revision',
            );
            return;
          } else {
            const syncIncoming = Math.max(message.revision, localStored.revision);
            if (syncIncoming > knownRevisionRef.current) {
              pauseForConflict(
                syncIncoming,
                localStored.syncedAt ?? message.syncedAt,
                'newer_revision',
              );
              return;
            }
          }
        }

        void readLatestStoredCampaignRevision().then((storedMeta) => {
          if (
            !active ||
            isDemoModeRef.current ||
            requestId !== campaignMessageRequestIdRef.current
          ) {
            return;
          }
          const isCleared =
            isExplicitClear || (!isRollback && message.revision === 0 && storedMeta.revision === 0);

          const rehydrateFromStorage = (minRevision = 0, allowRollback = false) => {
            void readLatestPersistedCampaign().then((latest) => {
              if (!active || isDemoModeRef.current) return;
              if (!latest) {
                if (hasUnsavedEditsRef.current) {
                  pauseForConflict(0, null, 'storage_cleared');
                  return;
                }
                applyExternalClear();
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
              if (!allowRollback && effectiveRev > 0 && effectiveRev <= knownRevisionRef.current) {
                return;
              }
              if (hasUnsavedEditsRef.current) {
                pauseForConflict(effectiveRev, latest.lastSyncedAt, 'newer_revision');
                return;
              }
              knownRevisionRef.current = allowRollback
                ? persistedRev
                : Math.max(knownRevisionRef.current, effectiveRev);
              clearedExternallyRef.current = false;
              pendingRestoreSkipRef.current = true;
              callbacksRef.current.onRestore(latest);
              callbacksRef.current.onExternalSync?.({
                revision: knownRevisionRef.current,
                syncedAt: latest.lastSyncedAt,
              });
            });
          };

          if (isCleared) {
            if (storedMeta.revision === 0) {
              if (hasUnsavedEditsRef.current) {
                pauseForConflict(0, null, 'storage_cleared');
                return;
              }
              if (isExplicitClear) {
                applyExternalClear();
                return;
              }
            } else if (hasUnsavedEditsRef.current) {
              // IndexedDB still has a committed campaign record, so storage was
              // not cleared across both stores.
              if (storedMeta.revision > knownRevisionRef.current) {
                pauseForConflict(
                  storedMeta.revision,
                  storedMeta.syncedAt ?? message.syncedAt,
                  'newer_revision',
                );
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

          if (isRollback) {
            if (hasUnsavedEditsRef.current) {
              pauseForConflict(
                Math.max(storedMeta.revision, message.revision),
                storedMeta.syncedAt ?? message.syncedAt,
                'newer_revision',
              );
              return;
            }
            clearPendingTimer();
            rehydrateFromStorage(0, true);
            return;
          }

          const incomingRevision = Math.max(message.revision, storedMeta.revision);
          if (incomingRevision > 0 && incomingRevision <= knownRevisionRef.current) {
            return;
          }

          if (hasUnsavedEditsRef.current) {
            pauseForConflict(
              incomingRevision,
              storedMeta.syncedAt ?? message.syncedAt,
              'newer_revision',
            );
            return;
          }

          rehydrateFromStorage(message.revision);
        });
      };
      handleCampaignCrossTabMessageRef.current = handleCampaignMessage;
      unsubscribeCampaign = subscribeCrossTabStore('campaign', handleCampaignMessage);

      // Reconcile if another tab cleared storage after cold start restored from
      // localStorage but before this lazy crossTabSync listener attached.
      if (
        !autosaveGateRef.current &&
        !isDemoModeRef.current &&
        !hasUnsavedEditsRef.current &&
        !clearedExternallyRef.current &&
        (coldStartHadSavedRef.current || knownRevisionRef.current > 0) &&
        hasPersistableContent(latestSnapshotRef.current) &&
        !hasPersistedContent(loadPersistedFmState())
      ) {
        void readLatestPersistedCampaign().then((latest) => {
          if (!active || isDemoModeRef.current || hasUnsavedEditsRef.current) return;
          if (!latest) {
            applyExternalClear();
          }
        });
      }

      unsubscribeSnapshotHistory = subscribeCrossTabStore('snapshotHistory', () => {
        if (!active || isDemoModeRef.current) return;
        const requestId = ++journeyRefreshRequestId;
        void Promise.all([import('../services/saveCache'), import('../utils/saveJourneyTimeline')])
          .then(([{ listSaveHistoryPoints, buildDeepJourneyReport }, { selectJourneyPair }]) =>
            listSaveHistoryPoints().then((items: SaveHistoryPoint[]) => {
              if (!active || isDemoModeRef.current || requestId !== journeyRefreshRequestId) {
                return;
              }
              const pair = selectJourneyPair(items);
              if (!pair) {
                callbacksRef.current.onJourneyReport(null);
                return;
              }
              const report = buildDeepJourneyReport(
                pair.previous,
                pair.latest,
                pair.sameClub,
                latestSnapshotRef.current.matches ?? [],
              );
              callbacksRef.current.onJourneyReport(report ?? null);
            }),
          )
          .catch(() => {
            // Best-effort journey report refresh
          });
      });
    });
    return () => {
      active = false;
      handleCampaignCrossTabMessageRef.current = null;
      unsubscribeCampaign?.();
      unsubscribeSnapshotHistory?.();
    };
  }, [applyExternalClear, clearPendingTimer, pauseForConflict]);

  // Debounced so a burst of edits does not stringify the whole save on every
  // keystroke; flushed immediately when the tab is hidden or unloaded.
  useEffect(() => {
    if (pendingRestoreSkipRef.current) {
      pendingRestoreSkipRef.current = false;
      hasUnsavedEditsRef.current = false;
      return;
    }
    if (isDemoMode) {
      clearPendingTimer();
      hasUnsavedEditsRef.current = false;
      return;
    }
    if (autosaveGateRef.current || autosavePausedRef.current) return;
    if (!hasPersistableContent(snapshot)) return;

    clearedExternallyRef.current = false;
    hasUnsavedEditsRef.current = true;

    let cancelled = false;
    let flushed = false;
    const flushSave = () => {
      if (cancelled || flushed || autosavePausedRef.current || isDemoModeRef.current) return;
      flushed = true;
      pendingTimerRef.current = null;
      const flushExpectedRevision = knownRevisionRef.current;
      const syncCommittedRevision = (committedRevision?: number) => {
        if (isDemoModeRef.current || clearedExternallyRef.current) return;
        const targetRevision =
          typeof committedRevision === 'number' &&
          Number.isInteger(committedRevision) &&
          committedRevision > 0
            ? committedRevision
            : readStoredCampaignRevision().revision;
        knownRevisionRef.current = Math.max(
          knownRevisionRef.current,
          Math.min(targetRevision, flushExpectedRevision + 1),
        );
      };
      void persistSnapshotWithFeedback(snapshot, {
        expectedRevision: flushExpectedRevision,
        onLocalRevisionCommitted: syncCommittedRevision,
        onRevisionCommitted: syncCommittedRevision,
        onPersisted: recordPersisted,
        onPersistFailed: (reason) => callbacksRef.current.onPersistFailed?.(reason),
        onConflict: (conflict) => {
          autosavePausedRef.current = true;
          hasUnsavedEditsRef.current = true;
          callbacksRef.current.onConflict?.(conflict);
        },
        failureNotifiedRef: persistFailureNotifiedRef,
        isCancelled: () => cancelled,
      });
    };

    const timer = window.setTimeout(flushSave, 180);
    pendingTimerRef.current = timer;
    const handleVisibilityFlush = () => {
      if (document.visibilityState === 'hidden') {
        clearPendingTimer();
        flushSave();
      }
    };
    const handlePageHide = () => {
      clearPendingTimer();
      flushSave();
    };

    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityFlush);

    return () => {
      cancelled = true;
      clearPendingTimer();
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityFlush);
    };
  }, [snapshot, isDemoMode, clearPendingTimer, recordPersisted]);

  return {
    isColdStartHydrated,
    cancelPendingRestore,
    pauseAutosave,
    resumeAutosave,
    loadLatestFromStorage,
    forceKeepLocal,
    syncKnownRevision,
  };
}
