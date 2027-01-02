/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R989: Lazy cross-tab invalidation runtime for `useSavePersistence`. Loaded
 * asynchronously in `useEffect` alongside `crossTabSync` so `CommandHubApp`'s
 * cold-start boot chunk does not pay for multi-tab conflict reconciliation.
 */

import { subscribeCrossTabStore, type CrossTabSyncMessage } from '../services/crossTabSync';
import {
  readLatestStoredCampaignRevision,
  readStoredCampaignRevision,
  readSyncRevision,
  type FmHubPersistedState,
  type SaveRevisionConflictReason,
} from '../services/fmStorage';
import { hasPersistableContent } from '../utils/persistedStateRecency';
import type { DeepJourneyReport } from '../services/saveCache';
import type { RestorePersistedCampaignOptions } from '../utils/campaignState';
import type {
  ExternalSyncInfo,
  PersistableSnapshot,
  SavePersistenceOptions,
} from './useSavePersistence';

export interface SavePersistenceCrossTabContext {
  isActive: () => boolean;
  isDemoModeRef: { current: boolean };
  coldStartPhaseRef: { current: 'hydrating' | 'ready' | 'superseded' };
  coldStartHadSavedRef: { current: boolean };
  knownRevisionRef: { current: number };
  autosavePausedRef: { current: boolean };
  clearedExternallyRef: { current: boolean };
  persistFailureNotifiedRef: { current: boolean };
  pendingRestoreSkipRef: { current: boolean };
  pendingRestoreSeenSnapshotRef: { current: PersistableSnapshot | null };
  pendingCrossTabMessageRef: { current: CrossTabSyncMessage | null };
  campaignMessageRequestIdRef: { current: number };
  handleCampaignCrossTabMessageRef: { current: ((message: CrossTabSyncMessage) => void) | null };
  latestSnapshotRef: { current: PersistableSnapshot };
  callbacksRef: {
    current: Pick<
      SavePersistenceOptions,
      'onRestore' | 'onJourneyReport' | 'onConflict' | 'onExternalSync'
    >;
  };
  replaceNullableOptions: RestorePersistedCampaignOptions;
  hasPendingUnsavedEdits: () => boolean;
  isIdleWithEmptyLocalStorage: () => boolean;
  clearPendingTimer: () => void;
  pauseForConflict: (
    latestRevision: number,
    latestSyncedAt: string | null,
    reason?: SaveRevisionConflictReason,
  ) => void;
  applyExternalClear: () => void;
  reconcileExternalClear: (isStillActive: () => boolean) => void;
  readLatestPersistedCampaign: () => Promise<FmHubPersistedState | null>;
  refreshJourneyReport: (
    isCancelled: () => boolean,
    matches: PersistableSnapshot['matches'],
    clubName?: string | null,
  ) => Promise<DeepJourneyReport | null | undefined>;
}

export function attachSavePersistenceCrossTabSync(ctx: SavePersistenceCrossTabContext): () => void {
  let journeyRefreshRequestId = 0;
  const isStale = () => !ctx.isActive() || ctx.isDemoModeRef.current;

  const handleCampaignMessage = (message: CrossTabSyncMessage) => {
    if (isStale()) return;
    if (ctx.coldStartPhaseRef.current === 'hydrating') {
      ctx.pendingCrossTabMessageRef.current = message;
      return;
    }
    const localStored = readStoredCampaignRevision();
    const isExplicitClear = message.action === 'clear';
    const isRollback = message.action === 'rollback';
    if (
      !isExplicitClear &&
      !isRollback &&
      message.revision > 0 &&
      message.revision <= ctx.knownRevisionRef.current &&
      localStored.revision <= ctx.knownRevisionRef.current
    ) {
      return;
    }
    const requestId = ++ctx.campaignMessageRequestIdRef.current;
    const isRequestStale = () => isStale() || requestId !== ctx.campaignMessageRequestIdRef.current;
    const isClearedRev = (rev: number) =>
      isExplicitClear || (!isRollback && message.revision === 0 && rev === 0);
    const pauseNewer = (rev: number, syncedAt: string | null) =>
      ctx.pauseForConflict(rev, syncedAt ?? message.syncedAt, 'newer_revision');
    const pauseCleared = () => ctx.pauseForConflict(0, null, 'storage_cleared');

    // Protect dirty tabs synchronously so pending debounce timers cannot
    // fire while IndexedDB revision verification is in flight.
    if (ctx.hasPendingUnsavedEdits()) {
      if (isClearedRev(localStored.revision)) {
        if (localStored.revision === 0) pauseCleared();
      } else {
        const syncIncoming = Math.max(message.revision, localStored.revision);
        if (isRollback || syncIncoming > ctx.knownRevisionRef.current) {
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
        void ctx.readLatestPersistedCampaign().then((latest) => {
          if (isRequestStale()) return;
          if (!latest) {
            if (ctx.hasPendingUnsavedEdits()) pauseCleared();
            else ctx.applyExternalClear();
            return;
          }
          const persistedRev = Math.max(
            readSyncRevision(latest),
            storedMeta.revision,
            readStoredCampaignRevision().revision,
          );
          const effectiveRev = allowRollback ? persistedRev : Math.max(persistedRev, minRevision);
          if (!allowRollback && effectiveRev > 0 && effectiveRev <= ctx.knownRevisionRef.current) {
            return;
          }
          if (ctx.hasPendingUnsavedEdits()) {
            ctx.pauseForConflict(effectiveRev, latest.lastSyncedAt, 'newer_revision');
            return;
          }
          ctx.knownRevisionRef.current = allowRollback
            ? persistedRev
            : Math.max(ctx.knownRevisionRef.current, effectiveRev);
          ctx.autosavePausedRef.current = false;
          ctx.clearedExternallyRef.current = false;
          ctx.persistFailureNotifiedRef.current = false;
          ctx.pendingRestoreSkipRef.current = true;
          ctx.pendingRestoreSeenSnapshotRef.current = null;
          ctx.callbacksRef.current.onConflict?.(null);
          ctx.callbacksRef.current.onRestore(latest, ctx.replaceNullableOptions);
          const syncInfo: ExternalSyncInfo = {
            revision: ctx.knownRevisionRef.current,
            syncedAt: latest.lastSyncedAt,
          };
          ctx.callbacksRef.current.onExternalSync?.(syncInfo);
        });
      };

      if (isClearedRev(storedMeta.revision)) {
        if (storedMeta.revision === 0) {
          if (ctx.hasPendingUnsavedEdits()) {
            pauseCleared();
            return;
          }
          if (isExplicitClear) {
            ctx.applyExternalClear();
            return;
          }
        } else if (ctx.hasPendingUnsavedEdits()) {
          // IndexedDB still has a committed campaign record, so storage was
          // not cleared across both stores.
          if (storedMeta.revision > ctx.knownRevisionRef.current) {
            pauseNewer(storedMeta.revision, storedMeta.syncedAt);
          } else {
            ctx.autosavePausedRef.current = false;
            ctx.callbacksRef.current.onConflict?.(null);
          }
          return;
        }
        ctx.clearPendingTimer();
        rehydrateFromStorage();
        return;
      }

      const incomingRevision = Math.max(message.revision, storedMeta.revision);
      if (!isRollback && incomingRevision > 0 && incomingRevision <= ctx.knownRevisionRef.current) {
        return;
      }
      if (ctx.hasPendingUnsavedEdits()) {
        pauseNewer(incomingRevision, storedMeta.syncedAt);
        return;
      }
      if (isRollback) ctx.clearPendingTimer();
      rehydrateFromStorage(isRollback ? 0 : message.revision, isRollback);
    });
  };

  ctx.handleCampaignCrossTabMessageRef.current = handleCampaignMessage;
  const unsubscribeCampaign = subscribeCrossTabStore('campaign', handleCampaignMessage);

  // Reconcile if another tab cleared storage after cold start restored from
  // localStorage but before this lazy crossTabSync listener attached.
  if (
    ctx.coldStartPhaseRef.current !== 'hydrating' &&
    (ctx.coldStartHadSavedRef.current || ctx.knownRevisionRef.current > 0) &&
    hasPersistableContent(ctx.latestSnapshotRef.current) &&
    ctx.isIdleWithEmptyLocalStorage()
  ) {
    ctx.reconcileExternalClear(ctx.isActive);
  }

  const unsubscribeSnapshotHistory = subscribeCrossTabStore('snapshotHistory', () => {
    if (isStale()) return;
    const requestId = ++journeyRefreshRequestId;
    void ctx
      .refreshJourneyReport(
        () => isStale() || requestId !== journeyRefreshRequestId,
        ctx.latestSnapshotRef.current.matches ?? [],
        ctx.latestSnapshotRef.current.clubName,
      )
      .then((report) => {
        if (report !== undefined) ctx.callbacksRef.current.onJourneyReport(report);
      })
      .catch(() => {
        // Best-effort journey report refresh
      });
  });

  return () => {
    ctx.handleCampaignCrossTabMessageRef.current = null;
    unsubscribeCampaign();
    unsubscribeSnapshotHistory();
  };
}
