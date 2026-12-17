/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { DeepJourneyReport } from '../services/saveCache';
import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import { selectHydratedHeaderLabels } from '../utils/hydratedLabels';
import { buildSaveHistoryPointDraft } from '../utils/saveHistoryPoint';
import { finishSaveLoadBenchmark, markSaveLoadStage } from '../utils/saveLoadBenchmark';
import { emitFeedback, emitStorageQuotaWarning } from '../utils/feedbackBus';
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
  setPlayers: Dispatch<SetStateAction<PlayerRecord[]>>;
  setStaff: Dispatch<SetStateAction<StaffRecord[]>>;
  setMatches: Dispatch<SetStateAction<MatchLogEntry[]>>;
  setSaveDate: Dispatch<SetStateAction<string>>;
  setNextFixture: Dispatch<SetStateAction<string>>;
  setLeagueStandingSub: Dispatch<SetStateAction<string>>;
  setWageSpend: Dispatch<SetStateAction<string>>;
  setBalance: Dispatch<SetStateAction<string>>;
  setHydratedFmSave: Dispatch<SetStateAction<HydratedSaveState | null>>;
  setSnapshotResetNonce: Dispatch<SetStateAction<number>>;
  setLatestJourneyReport: (report: DeepJourneyReport | null) => void;
  setBackgroundSyncStatus: (status: BackgroundSyncStatus | null) => void;
  showGlobalToast: (message: string) => void;
  pauseAutosave?: () => void;
  resumeAutosave?: () => void;
  /**
   * Supplied by the shell when another hook also needs to wait for the pending
   * Journey report; otherwise the hook owns the ref itself.
   */
  journeyPromiseRef?: MutableRefObject<Promise<DeepJourneyReport | null> | null>;
}

export type InterimRollbackReason = 'cancel' | 'error';

export interface FmSaveImport {
  applyDecodedSave: (
    decoded: DecodedFmSavePayload,
    options?: { isInterimCheckpoint?: boolean; benchmarkId?: string },
  ) => Promise<HydratedSaveState>;
  /** Restores the pre-sync baseline if an interim checkpoint was applied, then resumes autosave. */
  rollbackInterimSave: (reason?: InterimRollbackReason) => boolean;
  /** The save that was on screen when a background sync started, kept until it finishes. */
  preSyncBaselineRef: MutableRefObject<PreSyncBaseline | null>;
  /** The Journey report write for the last import, so a request can wait for it. */
  latestJourneyPromiseRef: MutableRefObject<Promise<DeepJourneyReport | null> | null>;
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
  >;
  requestAnimationFrame?: (cb: FrameRequestCallback) => number;
  captureProgressionSnapshot?: typeof import('../utils/progressionDiff').captureProgressionSnapshot;
}

/**
 * Pure controller factory behind `useFmSaveImport`, exported so unit tests can
 * exercise interim checkpoint capture, autosave pause/resume, and transactional
 * rollback without mounting the full shell.
 */
export function createFmSaveImportController(
  depsRef: MutableRefObject<FmSaveImportDeps>,
  preSyncBaselineRef: MutableRefObject<PreSyncBaseline | null>,
  latestJourneyPromiseRef: MutableRefObject<Promise<DeepJourneyReport | null> | null>,
  importEpochRef: MutableRefObject<number>,
  overrides: FmSaveImportControllerOverrides = {},
): FmSaveImport {
  const rollbackInterimSave = (reason: InterimRollbackReason = 'cancel'): boolean => {
    importEpochRef.current += 1;
    const baseline = preSyncBaselineRef.current;
    if (!baseline) {
      return false;
    }
    preSyncBaselineRef.current = null;
    const d = depsRef.current;
    d.setHydratedFmSave(baseline.hydratedFmSave);
    d.setPlayers(baseline.players);
    d.setStaff(baseline.staff);
    d.setMatches(baseline.matches);
    d.setSaveDate(baseline.saveDate);
    d.setNextFixture(baseline.nextFixture);
    d.setLeagueStandingSub(baseline.leagueStandingSub);
    d.setWageSpend(baseline.wageSpend);
    d.setBalance(baseline.balance);
    d.setBackgroundSyncStatus(null);
    d.resumeAutosave?.();

    const hadPreviousClub = baseline.players.length > 0 || baseline.hydratedFmSave !== null;
    if (reason === 'error') {
      d.showGlobalToast(
        hadPreviousClub
          ? `Import failed — ${baseline.clubName} restored to its previous state.`
          : 'Import failed — partial save data cleared.',
      );
    } else {
      d.showGlobalToast(
        hadPreviousClub
          ? `Import cancelled — ${baseline.clubName} restored intact.`
          : 'Import cancelled — partial save data cleared.',
      );
    }
    return true;
  };

  const applyDecodedSave = async (
    decoded: DecodedFmSavePayload,
    options?: { isInterimCheckpoint?: boolean; benchmarkId?: string },
  ): Promise<HydratedSaveState> => {
    const d = depsRef.current;
    const isInterim = Boolean(options?.isInterimCheckpoint);
    const callEpoch = importEpochRef.current;

    if (isInterim) {
      if (!preSyncBaselineRef.current) {
        preSyncBaselineRef.current = capturePreSyncBaseline(d);
      }
      d.pauseAutosave?.();
    }

    const baseline = preSyncBaselineRef.current ?? capturePreSyncBaseline(d);
    const isReplacingDemo = Boolean(d.isDemoMode);

    const [{ hydrateAppFromDecodedFmSave }, progressionMod, saveCacheMod] = await Promise.all([
      import('../utils/fmSaveHydrator'),
      import('../utils/progressionDiff'),
      isInterim
        ? Promise.resolve(null)
        : overrides.saveCache
          ? Promise.resolve(overrides.saveCache)
          : import('../services/saveCache'),
    ]);
    const captureProgression =
      overrides.captureProgressionSnapshot ?? progressionMod.captureProgressionSnapshot;
    const { FM27_PROGRESSION_ARCHIVE_KEY } = progressionMod;

    const hydrated = hydrateAppFromDecodedFmSave(
      decoded,
      isReplacingDemo ? [] : baseline.players,
      isReplacingDemo ? [] : baseline.matches,
    );

    // If a rollback or final hydration superseded this in-flight interim checkpoint,
    // abort before mutating state so stale partial data cannot overwrite the baseline.
    if (isInterim && importEpochRef.current !== callEpoch) {
      return hydrated;
    }

    if (!isInterim) {
      importEpochRef.current += 1;
      preSyncBaselineRef.current = null;
      if (
        !isReplacingDemo &&
        baseline.players.length > 0 &&
        baseline.saveDate &&
        baseline.saveDate !== '--'
      ) {
        const baselineResult = captureProgression(
          baseline.saveDate,
          baseline.clubName,
          baseline.players,
        );
        if (baselineResult.writeAttempted && !baselineResult.saved) {
          emitStorageQuotaWarning({
            storeKey: FM27_PROGRESSION_ARCHIVE_KEY,
            featureLabel: 'Progression archive',
            quotaExceeded: baselineResult.quotaExceeded,
          });
        }
      }
    }

    if (options?.benchmarkId && !isInterim) {
      markSaveLoadStage(options.benchmarkId, 'hydrate_complete');
    }

    if (!isInterim && saveCacheMod) {
      const {
        createSaveHistoryPoint,
        putSaveHistoryPoint,
        listSaveHistoryPoints,
        buildDeepJourneyReport,
      } = saveCacheMod;
      const hydratedResult = captureProgression(
        hydrated.saveDateLabel,
        decoded.meta.clubName || 'Managed Club',
        hydrated.updatedSquad,
      );
      if (hydratedResult.writeAttempted && !hydratedResult.saved) {
        emitStorageQuotaWarning({
          storeKey: FM27_PROGRESSION_ARCHIVE_KEY,
          featureLabel: 'Progression archive',
          quotaExceeded: hydratedResult.quotaExceeded,
        });
      }
      const snapshotPoint = createSaveHistoryPoint(buildSaveHistoryPointDraft(hydrated, decoded));
      latestJourneyPromiseRef.current = putSaveHistoryPoint(snapshotPoint)
        .then(async () => {
          const [items, { selectJourneyPair }] = await Promise.all([
            listSaveHistoryPoints(),
            import('../utils/saveJourneyTimeline'),
          ]);
          d.setSnapshotResetNonce((n) => n + 1);
          const pair = selectJourneyPair(items, snapshotPoint.clubName);
          if (pair) {
            const report = buildDeepJourneyReport(
              pair.previous,
              pair.latest,
              pair.sameClub,
              hydrated.updatedMatches,
            );
            d.setLatestJourneyReport(report);
            return report;
          }
          d.setLatestJourneyReport(null);
          return null;
        })
        .catch((err) => {
          console.warn('Failed to persist FM27 save history point:', err);
          emitFeedback({
            text: 'Save history could not be stored on this device (storage may be full) — live analytics are unaffected',
            tone: 'error',
          });
          return null;
        });
    }

    if (!isInterim && isReplacingDemo) {
      d.onExitDemoForRealImport?.();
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
    if (labels.leagueStanding !== undefined) d.setLeagueStandingSub(labels.leagueStanding);
    if (labels.wageSpend !== undefined) d.setWageSpend(labels.wageSpend);
    if (labels.balance !== undefined) d.setBalance(labels.balance);

    if (!isInterim) {
      d.resumeAutosave?.();
    }

    if (options?.benchmarkId) {
      const benchmarkId = options.benchmarkId;
      const scheduleFrame =
        overrides.requestAnimationFrame ??
        (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
          ? (cb: FrameRequestCallback) => window.requestAnimationFrame(cb)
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

    if (isInterim) {
      d.showGlobalToast(
        `${decoded.meta.clubName || 'Club'} squad, staff & tactics ready — finishing fixtures & stats in background…`,
      );
    } else {
      d.setBackgroundSyncStatus(null);
      d.showGlobalToast(
        `Synced ${decoded.meta.clubName || 'Club'} (${hydrated.updatedSquad.length} players · ${hydrated.saveDateLabel})`,
      );
    }
    return hydrated;
  };

  return { applyDecodedSave, rollbackInterimSave, preSyncBaselineRef, latestJourneyPromiseRef };
}

/**
 * Turns a decoded .fm payload into app state.
 *
 * A large save arrives twice: an interim checkpoint with squad, staff and
 * tactics, then a final pass with fixtures and stats. The interim pass keeps the
 * pre-sync baseline and pauses autosave so the final pass can diff against what
 * the user was looking at—or roll back cleanly on cancel/error without writing
 * partial state to browser storage.
 */
export function useFmSaveImport(deps: FmSaveImportDeps): FmSaveImport {
  // Snapshot at call time, so an import that awaits keeps the state it started with.
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const preSyncBaselineRef = useRef<PreSyncBaseline | null>(null);
  const ownJourneyPromiseRef = useRef<Promise<DeepJourneyReport | null> | null>(null);
  const latestJourneyPromiseRef = deps.journeyPromiseRef ?? ownJourneyPromiseRef;
  const importEpochRef = useRef(0);

  return createFmSaveImportController(
    depsRef,
    preSyncBaselineRef,
    latestJourneyPromiseRef,
    importEpochRef,
  );
}
