/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { DeepJourneyReport } from '../services/saveCache';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import { resolvePersistentBrowserStorage } from '../utils/browserStorage';
import { selectHydratedHeaderLabels } from '../utils/hydratedLabels';
import { isPartialDecodedCheckpoint } from '../utils/saveCachePredicates';
import { buildSaveHistoryPointDraft } from '../utils/saveHistoryPoint';
import { finishSaveLoadBenchmark, markSaveLoadStage } from '../utils/saveLoadBenchmark';
import { emitFeedback, emitStorageQuotaWarning } from '../utils/feedbackBus';
import { recordFm27BuildRun } from '../utils/fm27BuildMemory';
import { trackFmSaveImported } from '../utils/returnSignals';
import { captureEvent, reportWorkflowFailure } from '../utils/telemetry';
import { trackFeatureOpen } from '../utils/usageSignals';
import type { BackgroundSyncStatus } from '../components/shell/backgroundSync';
import type { DecodedFmSavePayload, HydratedSaveState } from '../utils/fmSaveHydrator';

export interface PreSyncBaseline {
  saveDate: string;
  clubName: string;
  players: PlayerRecord[];
  staff: StaffRecord[];
  matches: MatchLogEntry[];
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  hydratedFmSave: HydratedSaveState | null;
}

export interface FmSaveImportDeps {
  players: PlayerRecord[];
  staff: StaffRecord[];
  matches: MatchLogEntry[];
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  hydratedFmSave: HydratedSaveState | null;
  isDemoMode?: boolean;
  onExitDemoForRealImport?: () => void;
  onResetTransientState?: () => void;
  setPlayers: Dispatch<SetStateAction<PlayerRecord[]>>;
  setStaff: Dispatch<SetStateAction<StaffRecord[]>>;
  setMatches: Dispatch<SetStateAction<MatchLogEntry[]>>;
  setSaveDate: Dispatch<SetStateAction<string>>;
  setNextFixture: Dispatch<SetStateAction<string>>;
  setLeagueStandingSub: Dispatch<SetStateAction<string>>;
  setWageSpend: Dispatch<SetStateAction<string>>;
  setBalance: Dispatch<SetStateAction<string>>;
  setHydratedFmSave: Dispatch<SetStateAction<HydratedSaveState | null>>;
  setSnapshotHistoryRevision: Dispatch<SetStateAction<number>>;
  setLatestJourneyReport: (report: DeepJourneyReport | null) => void;
  setHasUnreadJourneyDiff?: (unread: boolean) => void;
  onOpenJourneyDiff?: () => void;
  setBackgroundSyncStatus: (status: BackgroundSyncStatus | null) => void;
  onRecoveryPreviewChange?: (preview: PartialRecoveryPreview | null) => void;
  onActiveSaveLibraryKeyChange?: (cacheKey: string | null) => void;
  showGlobalToast: (message: string) => void;
  pauseAutosave?: () => void;
  resumeAutosave?: (options?: { flush?: boolean }) => void;
  cancelPendingRestore?: () => void;
  /**
   * Supplied by the shell when another hook also needs to wait for the pending
   * Journey report; otherwise the hook owns the ref itself.
   */
  journeyPromiseRef?: RefObject<Promise<DeepJourneyReport | null> | null>;
}

export type InterimRollbackReason = 'cancel' | 'error' | 'restore';

export interface PartialRecoveryPreview {
  checkpointStage: string;
  file: File | null;
  previousClubName: string | null;
}

export interface DeferredFmSaveTelemetry {
  transport: 'phone' | 'server';
  warningCount: number;
  isCacheHit: boolean;
  fromDemo: boolean;
  decoded: DecodedFmSavePayload;
}

export interface ApplyDecodedSaveOptions {
  isInterimCheckpoint?: boolean;
  isPartialRecovery?: boolean;
  isLibrarySwitch?: boolean;
  saveLibraryKey?: string;
  sourceFile?: File;
  benchmarkId?: string;
  deferredTelemetry?: DeferredFmSaveTelemetry;
  expectedImportEpoch?: number;
}

export interface FmSaveImport {
  applyDecodedSave: (
    decoded: DecodedFmSavePayload,
    options?: ApplyDecodedSaveOptions,
  ) => Promise<HydratedSaveState>;
  /** Restores the pre-sync baseline if an interim checkpoint was applied, then resumes autosave. */
  rollbackInterimSave: (reason?: InterimRollbackReason) => boolean;
  /** Accepts a recovered partial checkpoint for live edits without writing history or cache. */
  confirmPartialRecovery: () => boolean;
  /** Clears any pending pre-sync baseline, invalidates in-flight imports, and clears recovery preview. */
  resetImportBaseline: () => void;
  /** Returns the current monotonic import epoch counter. */
  getImportEpoch: () => number;
  /** The save that was on screen when a background sync started, kept until it finishes. */
  preSyncBaselineRef: RefObject<PreSyncBaseline | null>;
  /** The Journey report write for the last import, so a request can wait for it. */
  latestJourneyPromiseRef: RefObject<Promise<DeepJourneyReport | null> | null>;
}

export function capturePreSyncBaseline(deps: FmSaveImportDeps): PreSyncBaseline {
  return {
    saveDate: deps.saveDate,
    clubName: deps.hydratedFmSave?.decodedPayload?.meta?.clubName || 'Managed Club',
    players: deps.players,
    staff: deps.staff,
    matches: deps.matches,
    nextFixture: deps.nextFixture,
    leagueStandingSub: deps.leagueStandingSub,
    wageSpend: deps.wageSpend,
    balance: deps.balance,
    hydratedFmSave: deps.hydratedFmSave,
  };
}

export interface FmSaveImportControllerOverrides {
  saveCache?: Pick<
    typeof import('../services/saveCache'),
    | 'createSaveHistoryPoint'
    | 'putSaveHistoryPoint'
    | 'listSaveHistoryPoints'
    | 'buildDeepJourneyReport'
  > & {
    putSaveHistoryPointAndList?: typeof import('../services/saveCache').putSaveHistoryPointAndList;
  };
  requestAnimationFrame?: (cb: FrameRequestCallback) => number;
  captureProgressionSnapshot?: typeof import('../utils/progressionDiff').captureProgressionSnapshot;
}

/**
 * Pure controller factory behind `useFmSaveImport`, exported so unit tests can
 * exercise interim checkpoint capture, autosave pause/resume, and transactional
 * rollback without mounting the full shell.
 */
export function createFmSaveImportController(
  depsRef: RefObject<FmSaveImportDeps>,
  preSyncBaselineRef: RefObject<PreSyncBaseline | null>,
  latestJourneyPromiseRef: RefObject<Promise<DeepJourneyReport | null> | null>,
  importEpochRef: RefObject<number>,
  overrides: FmSaveImportControllerOverrides = {},
): FmSaveImport {
  const restoreSnapshotFields = (d: FmSaveImportDeps, snap: PreSyncBaseline) => {
    d.setHydratedFmSave(snap.hydratedFmSave);
    d.setPlayers(snap.players);
    d.setStaff(snap.staff);
    d.setMatches(snap.matches);
    d.setSaveDate(snap.saveDate);
    d.setNextFixture(snap.nextFixture);
    d.setLeagueStandingSub(snap.leagueStandingSub);
    d.setWageSpend(snap.wageSpend);
    d.setBalance(snap.balance);
  };

  const clearSyncUi = (d: FmSaveImportDeps) => {
    d.onRecoveryPreviewChange?.(null);
    d.setBackgroundSyncStatus(null);
  };

  let pendingDeferredTelemetry: DeferredFmSaveTelemetry | null = null;

  const resetImportBaseline = () => {
    importEpochRef.current += 1;
    preSyncBaselineRef.current = null;
    pendingDeferredTelemetry = null;
    depsRef.current.onRecoveryPreviewChange?.(null);
  };

  const rollbackInterimSave = (reason: InterimRollbackReason = 'cancel'): boolean => {
    importEpochRef.current += 1;
    const baseline = preSyncBaselineRef.current;
    if (!baseline) {
      pendingDeferredTelemetry = null;
      return false;
    }
    preSyncBaselineRef.current = null;
    pendingDeferredTelemetry = null;
    const d = depsRef.current;
    restoreSnapshotFields(d, baseline);
    clearSyncUi(d);
    d.resumeAutosave?.();
    if (reason === 'restore') {
      captureEvent('partial_recovery_resolved', { outcome: 'restored' });
    }

    const hadPreviousClub = baseline.players.length > 0 || baseline.hydratedFmSave !== null;
    const prefix = reason === 'error' ? 'Import failed' : 'Import cancelled';
    d.showGlobalToast(
      reason === 'restore'
        ? hadPreviousClub
          ? `Restored ${baseline.clubName}.`
          : 'Partial save data cleared.'
        : hadPreviousClub
          ? `${prefix} — ${baseline.clubName} restored${reason === 'error' ? ' to its previous state' : ' intact'}.`
          : `${prefix} — partial save data cleared.`,
    );
    return true;
  };

  const confirmPartialRecovery = (): boolean => {
    importEpochRef.current += 1;
    if (!preSyncBaselineRef.current) {
      pendingDeferredTelemetry = null;
      return false;
    }
    preSyncBaselineRef.current = null;
    const deferred = pendingDeferredTelemetry;
    pendingDeferredTelemetry = null;
    const d = depsRef.current;
    d.cancelPendingRestore?.();
    const kept = d.isDemoMode ? capturePreSyncBaseline(d) : null;
    if (kept) {
      d.onExitDemoForRealImport?.();
      restoreSnapshotFields(d, kept);
    } else {
      d.onResetTransientState?.();
    }
    d.onActiveSaveLibraryKeyChange?.(null);
    clearSyncUi(d);
    d.resumeAutosave?.({ flush: true });
    if (deferred) {
      recordFm27BuildRun(
        deferred.decoded,
        kept || deferred.fromDemo ? resolvePersistentBrowserStorage() : undefined,
      );
      trackFeatureOpen('save_import', {
        transport: deferred.transport,
      });
      trackFmSaveImported({
        transport: deferred.transport,
        warningCount: deferred.warningCount,
        isCacheHit: deferred.isCacheHit,
        fromDemo: deferred.fromDemo,
      });
    }
    captureEvent('partial_recovery_resolved', { outcome: 'confirmed' });
    d.showGlobalToast(
      `Kept ${d.hydratedFmSave?.decodedPayload?.meta?.clubName || 'Club'} — autosave resumed.`,
    );
    return true;
  };

  const applyDecodedSave = async (
    decoded: DecodedFmSavePayload,
    options?: ApplyDecodedSaveOptions,
  ): Promise<HydratedSaveState> => {
    const d = depsRef.current;
    const isPartialRecovery =
      Boolean(options?.isPartialRecovery) ||
      (!options?.isInterimCheckpoint && isPartialDecodedCheckpoint(decoded));
    const isInterim = Boolean(options?.isInterimCheckpoint) || isPartialRecovery;
    const callEpoch = options?.expectedImportEpoch ?? importEpochRef.current;

    if (importEpochRef.current !== callEpoch) {
      const { hydrateAppFromDecodedFmSave } = await import('../utils/fmSaveHydrator');
      const isReplacingDemo = Boolean(d.isDemoMode);
      const isLibrarySwitch = Boolean(options?.isLibrarySwitch);
      const shouldIsolateFromPriorClub = isReplacingDemo || isLibrarySwitch;
      const baseline = preSyncBaselineRef.current ?? capturePreSyncBaseline(d);
      return hydrateAppFromDecodedFmSave(
        decoded,
        shouldIsolateFromPriorClub ? [] : baseline.players,
        shouldIsolateFromPriorClub ? [] : baseline.matches,
      );
    }

    if (isInterim) {
      if (!preSyncBaselineRef.current) {
        preSyncBaselineRef.current = capturePreSyncBaseline(d);
      }
      d.pauseAutosave?.();
    }

    const baseline = preSyncBaselineRef.current ?? capturePreSyncBaseline(d);
    const isReplacingDemo = Boolean(d.isDemoMode);
    const isLibrarySwitch = Boolean(options?.isLibrarySwitch);
    const shouldIsolateFromPriorClub = isReplacingDemo || isLibrarySwitch;

    const [{ hydrateAppFromDecodedFmSave }, progressionMod, saveCacheMod, quotesMod] =
      await Promise.all([
        import('../utils/fmSaveHydrator'),
        import('../utils/progressionDiff'),
        isInterim
          ? Promise.resolve(null)
          : overrides.saveCache
            ? Promise.resolve(overrides.saveCache)
            : import('../services/saveCache'),
        isInterim ? Promise.resolve(null) : import('../utils/shortlistAgentQuotes'),
      ]);
    const captureProgression =
      overrides.captureProgressionSnapshot ?? progressionMod.captureProgressionSnapshot;
    const { FM27_PROGRESSION_ARCHIVE_KEY } = progressionMod;

    const hydrated = hydrateAppFromDecodedFmSave(
      decoded,
      shouldIsolateFromPriorClub ? [] : baseline.players,
      shouldIsolateFromPriorClub ? [] : baseline.matches,
    );

    // If a reset, rollback, or newer import superseded this in-flight hydration,
    // abort before mutating state, writing history, or flushing autosave.
    if (importEpochRef.current !== callEpoch) {
      return hydrated;
    }

    if (isPartialRecovery) {
      importEpochRef.current += 1;
    }

    if (!isInterim) {
      importEpochRef.current += 1;
      preSyncBaselineRef.current = null;
      if (
        !isReplacingDemo &&
        !isLibrarySwitch &&
        baseline.players.length > 0 &&
        baseline.saveDate &&
        baseline.saveDate !== '--'
      ) {
        const preSyncProgression = captureProgression(
          baseline.saveDate,
          baseline.clubName,
          baseline.players,
          undefined,
          undefined,
          baseline.hydratedFmSave?.recruitmentTargets,
          baseline.hydratedFmSave?.decodedPayload?.mentoring,
          {
            wageBudgetWeekly:
              baseline.hydratedFmSave?.decodedPayload?.finances?.wageBudgetWeekly ?? null,
            transferBudget:
              baseline.hydratedFmSave?.decodedPayload?.finances?.transferBudgetRemaining ?? null,
          },
        );
        if (preSyncProgression.writeAttempted && !preSyncProgression.saved) {
          emitStorageQuotaWarning({
            storeKey: FM27_PROGRESSION_ARCHIVE_KEY,
            featureLabel: 'Progression archive',
            quotaExceeded: preSyncProgression.quotaExceeded,
          });
        }
      }
    }

    if (options?.benchmarkId && !isInterim) {
      markSaveLoadStage(options.benchmarkId, 'hydrate_complete');
    }

    if (!isInterim && saveCacheMod && !options?.isLibrarySwitch) {
      const {
        createSaveHistoryPoint,
        putSaveHistoryPoint,
        listSaveHistoryPoints,
        putSaveHistoryPointAndList,
        buildDeepJourneyReport,
      } = saveCacheMod;
      const targetStorage = isReplacingDemo ? resolvePersistentBrowserStorage() : undefined;
      const postSyncProgression = captureProgression(
        hydrated.saveDateLabel,
        decoded.meta.clubName || 'Managed Club',
        hydrated.updatedSquad,
        targetStorage,
        undefined,
        hydrated.recruitmentTargets,
        decoded.mentoring,
        {
          wageBudgetWeekly: decoded.finances?.wageBudgetWeekly ?? null,
          transferBudget: decoded.finances?.transferBudgetRemaining ?? null,
        },
        decoded.formerPlayers,
      );
      if (postSyncProgression.writeAttempted && !postSyncProgression.saved) {
        emitStorageQuotaWarning({
          storeKey: FM27_PROGRESSION_ARCHIVE_KEY,
          featureLabel: 'Progression archive',
          quotaExceeded: postSyncProgression.quotaExceeded,
        });
      }
      if (quotesMod) {
        const existingQuotes = quotesMod.readShortlistAgentQuotes(targetStorage);
        const { nextQuotes, cleared } = quotesMod.clearDismissedTargetsInSquad(
          existingQuotes,
          hydrated.updatedSquad,
        );
        if (cleared.length > 0) {
          quotesMod.writeShortlistAgentQuotes(nextQuotes, targetStorage);
          const names = cleared.map((c) => c.name).join(', ');
          emitFeedback({
            text:
              cleared.length === 1
                ? `Auto-cleared dismissed target ${names} (now in squad).`
                : `Auto-cleared ${cleared.length} dismissed targets now in squad (${names}).`,
            tone: 'info',
          });
        }
      }
      const snapshotPoint = createSaveHistoryPoint(buildSaveHistoryPointDraft(hydrated, decoded));
      const completedEpoch = importEpochRef.current;
      const clubLabel = decoded.meta.clubName || 'Club';
      const syncedPlayerCount = hydrated.updatedSquad.length;
      const syncedDateLabel = hydrated.saveDateLabel;
      const persistAndList = putSaveHistoryPointAndList
        ? () => putSaveHistoryPointAndList(snapshotPoint)
        : () => putSaveHistoryPoint(snapshotPoint).then(() => listSaveHistoryPoints());
      latestJourneyPromiseRef.current = Promise.all([
        persistAndList(),
        import('../utils/saveJourneyTimeline'),
      ])
        .then(([items, { selectJourneyPair }]) => {
          if (importEpochRef.current !== completedEpoch) {
            return null;
          }
          d.setSnapshotHistoryRevision((n) => n + 1);
          const pair = selectJourneyPair(items, snapshotPoint.clubName);
          if (pair) {
            const report = buildDeepJourneyReport(
              pair.previous,
              pair.latest,
              pair.sameClub,
              hydrated.updatedMatches,
            );
            d.setLatestJourneyReport(report);
            d.setHasUnreadJourneyDiff?.(true);
            captureEvent('journey_diff_cta_shown', { source: 'toast' });
            emitFeedback({
              text: `Synced ${clubLabel} (${syncedPlayerCount} players · ${syncedDateLabel}) — Save diff ready (${report.fromDate} → ${report.toDate})`,
              tone: 'success',
              action: {
                label: 'View Save Diff',
                run: () => {
                  captureEvent('journey_diff_cta_clicked', { source: 'toast' });
                  d.onOpenJourneyDiff?.();
                },
              },
            });
            return report;
          }
          d.setLatestJourneyReport(null);
          d.setHasUnreadJourneyDiff?.(false);
          return null;
        })
        .catch((err) => {
          console.warn('Failed to persist FM27 save history point:', err);
          reportWorkflowFailure({
            scope: 'fm_save.history_persist',
            stage: 'put',
            error: err,
            event: {
              name: 'storage_write_failed',
              properties: { store: 'save_history', operation: 'put' },
            },
          });
          emitFeedback({
            text: 'Save history could not be stored on this device (storage may be full) — live analytics are unaffected',
            tone: 'error',
          });
          return null;
        });
    }

    if (!isInterim) {
      d.cancelPendingRestore?.();
      if (isReplacingDemo) {
        d.onExitDemoForRealImport?.();
      } else {
        d.onResetTransientState?.();
      }
      d.onActiveSaveLibraryKeyChange?.(options?.saveLibraryKey ?? null);
    }

    d.setHydratedFmSave(hydrated);
    d.setPlayers(hydrated.updatedSquad);
    d.setStaff(hydrated.updatedStaff || []);
    if (!isInterim || isReplacingDemo || hydrated.updatedMatches.length > 0) {
      d.setMatches(hydrated.updatedMatches);
    }
    const labels = selectHydratedHeaderLabels(hydrated, isInterim);
    d.setSaveDate(labels.saveDate);
    if (labels.nextFixture !== undefined) d.setNextFixture(labels.nextFixture);
    else if (isLibrarySwitch) d.setNextFixture('--');
    if (labels.leagueStanding !== undefined) d.setLeagueStandingSub(labels.leagueStanding);
    else if (isLibrarySwitch) d.setLeagueStandingSub('--');
    if (labels.wageSpend !== undefined) d.setWageSpend(labels.wageSpend);
    else if (isLibrarySwitch) d.setWageSpend('--');
    if (labels.balance !== undefined) d.setBalance(labels.balance);
    else if (isLibrarySwitch) d.setBalance('--');

    if (!isInterim) {
      d.resumeAutosave?.(options?.isLibrarySwitch ? { flush: true } : undefined);
    }

    if (options?.benchmarkId) {
      const benchmarkId = options.benchmarkId;
      const scheduleFrame =
        overrides.requestAnimationFrame ??
        (typeof globalThis.requestAnimationFrame === 'function'
          ? (cb: FrameRequestCallback) => globalThis.requestAnimationFrame(cb)
          : undefined);
      if (scheduleFrame) {
        scheduleFrame(() => {
          if (isInterim) {
            markSaveLoadStage(benchmarkId, 'first_useful_screen');
            return;
          }
          markSaveLoadStage(benchmarkId, 'state_applied');
          scheduleFrame(() => {
            scheduleFrame(() => {
              finishSaveLoadBenchmark(benchmarkId);
            });
          });
        });
      }
    }

    const clubName = decoded.meta.clubName || 'Club';
    if (isPartialRecovery) {
      pendingDeferredTelemetry = options?.deferredTelemetry ?? null;
      d.setBackgroundSyncStatus(null);
      d.onRecoveryPreviewChange?.({
        checkpointStage: decoded.checkpointStage || 'partial',
        file: options?.sourceFile ?? null,
        previousClubName:
          baseline.players.length > 0 || baseline.hydratedFmSave !== null
            ? baseline.clubName
            : null,
      });
      d.showGlobalToast(`Partial ${clubName} preview — autosave paused.`);
    } else if (isInterim) {
      pendingDeferredTelemetry = null;
      d.onRecoveryPreviewChange?.(null);
      d.showGlobalToast(
        `${clubName} squad, staff & tactics ready — finishing fixtures & stats in background…`,
      );
    } else if (options?.isLibrarySwitch) {
      pendingDeferredTelemetry = null;
      clearSyncUi(d);
      d.showGlobalToast(
        `Switched to ${clubName} (${hydrated.updatedSquad.length} players · ${hydrated.saveDateLabel})`,
      );
    } else {
      pendingDeferredTelemetry = null;
      clearSyncUi(d);
      d.showGlobalToast(
        `Synced ${clubName} (${hydrated.updatedSquad.length} players · ${hydrated.saveDateLabel})`,
      );
    }
    return hydrated;
  };

  const getImportEpoch = () => importEpochRef.current;

  return {
    applyDecodedSave,
    rollbackInterimSave,
    confirmPartialRecovery,
    resetImportBaseline,
    getImportEpoch,
    preSyncBaselineRef,
    latestJourneyPromiseRef,
  };
}
