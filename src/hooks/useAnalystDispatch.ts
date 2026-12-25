/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * One analyst turn: take the prompt the user just wrote, add the app context,
 * call the tactical analyst, retry or fall back when the gateway misbehaves,
 * parse the answer and write both turns back to the club's chat history.
 *
 * The body is lifted from `AutoSyncWorkspace.tsx` unchanged. The workspace still
 * owns the state it reads and writes and passes it in, so nothing about the
 * request changes.
 */

import React from 'react';
import type { ChatTurnPayload } from '../services/chatStorage';
import { loadClubChatHistory, resolveChatClubKey } from '../services/chatStorage';
import type { DeepJourneyReport, SaveHistoryPoint } from '../services/saveCache';
import type { MatchLogEntry, PlayerRecord, RecruitmentCase, StaffRecord } from '../types/fm27';
import type {
  ClubGovernanceState,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import type { HydratedSaveState } from '../utils/fmSaveHydrator';
import type { StorageLike } from '../utils/browserStorage';
import { isDeveloperDiagnosticsEnabled } from '../utils/developerDiagnostics';
import { mergeAnalystCitations } from '../utils/analystCitations';
import { buildPreFlightFailureSignature } from '../utils/analystFeedHelpers';
import type { PreFlightPayloadValidationResult } from '../utils/analystPayload';
import type { AnalystChatResponse } from '../utils/analystResponse';
import {
  ApiResponseError,
  formatAiErrorMessage,
  formatAnalystFallbackNotice,
  formatOfflineFallbackReason,
  isDeviceOffline,
  isMissingAiKeyError,
  isRecoverableAnalystFailure,
  parseJsonApiResponse,
  toApiResponseError,
} from '../utils/apiResponse';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import { MISSING_VALUE } from '../utils/displayValue';
import { parseFmDate } from '../utils/fmDate';
import { resolveCurrencySymbol } from '../utils/formatting';
import {
  getActivePlaybookMeta as getActivePlaybook,
  readPersonalPlaybookStore,
} from '../utils/personalPlaybookMeta';
import type { CustomTacticPreset, PersistedCustomSlot } from '../services/fmStorage';
import { scrubRawCaPaTokens } from '../utils/caPaPrivacy';
import {
  buildCompactFmImportDeltaContext,
  formatAnalystModeLabel,
  resolveChatTurnReasoningMode,
} from '../utils/fmSaveUiHelpers';
import type {
  ParsedFmExportResult,
  ParsedPlayerDelta,
  SquadMergeResult,
} from '../utils/fmFileImporter';
import { hubAuthFetch } from '../utils/hubAuth';
import { captureEvent, classifyAiFailure, type AnalystPromptSourceValue } from '../utils/telemetry';
import type {
  AnalystReasoningMode,
  ExtendedPlayerAutoUpdate,
} from '../utils/tacticalAnalystContext';
import type { WorkspaceAlert } from '../utils/workspaceAlerts';

export interface AttachedFmFile {
  id: string;
  name: string;
  kind: 'FM_SAVE_DECODED' | 'FM_EXPORT';
  badgeLabel: string;
  promptContext: string;
  parsedExport?: ParsedFmExportResult;
  initialMergeResult?: SquadMergeResult;
  hydratedSave?: HydratedSaveState;
  isWarning?: boolean;
}

export interface AnalystDispatchParams {
  promptText: string;
  imagesToSend: Array<{ base64: string; mimeType: string; name: string }>;
  fmFilesToSend: AttachedFmFile[];
  journeyReportOverride?: DeepJourneyReport | null;
  isJourneyComparison?: boolean;
  reasoningModeOverride?: AnalystReasoningMode;
  isRetry?: boolean;
  promptSource?: AnalystPromptSourceValue;
  replaceTurnIds?: {
    userTurnId: string;
    offlineTurnId: string;
  };
}

export interface AnalystTurnStorageSnapshot {
  readonly targetClubKey: string;
  readonly storage: StorageLike | null | undefined;
  readonly isDemoMode: boolean;
}

export interface AnalystDispatchOptions {
  activeDispatchClubKeyRef?: React.RefObject<string | null>;
  activeShape?: FormationPresetKey;
  activeTacticPresetId?: string;
  analystAbortRef: React.RefObject<AbortController | null>;
  applyToAnalystOnly?: boolean;
  balance?: string;
  chatClubKeyRef: React.RefObject<string>;
  clubName?: string;
  currentSaveDate: string;
  customSlots?: PersistedCustomSlot[];
  customTacticPresets?: CustomTacticPreset[];
  hydratedFmSave?: HydratedSaveState | null;
  isDemoMode?: boolean;
  isDemoModeRef?: React.RefObject<boolean>;
  latestJourneyReport?: DeepJourneyReport | null;
  leagueStandingSub?: string;
  liveGovernance?: ClubGovernanceState | null;
  liveLastMatchTactic?: LastMatchTacticBlueprint | null;
  managerName?: string;
  matches: MatchLogEntry[];
  nextEventNum: number;
  nextFixture?: string;
  onAddMatch: (match: MatchLogEntry) => void;
  onApplyPlayerUpdates?: (
    updates: ExtendedPlayerAutoUpdate[],
  ) => Promise<string[]> | string[] | void;
  onBulkMergePlayers?: (
    parsedPlayers: ParsedPlayerDelta[],
  ) => Promise<SquadMergeResult> | SquadMergeResult;
  onUpdateSaveDate?: (date: string) => void;
  players: PlayerRecord[];
  reasoningMode: AnalystReasoningMode;
  recruitmentCases?: RecruitmentCase[];
  selectedSavedTacticIndex?: number;
  sessionStorage?: StorageLike | null;
  sessionStorageRef?: React.RefObject<StorageLike | null | undefined>;
  setChatError?: React.Dispatch<React.SetStateAction<string | null>>;
  onWorkspaceAlert?: (alert: WorkspaceAlert | null) => void;
  setChatFallbackNotice: React.Dispatch<React.SetStateAction<string | null>>;
  setDismissedPreFlightSignature: React.Dispatch<React.SetStateAction<string | null>>;
  setIsSending: React.Dispatch<React.SetStateAction<boolean>>;
  setPreFlightDispatchValidation: React.Dispatch<
    React.SetStateAction<PreFlightPayloadValidationResult | null>
  >;
  staff?: StaffRecord[];
  trackedTargets?: RecruitmentTarget[];
  importedScoutingTargets?: RecruitmentTarget[];
  turns: ChatTurnPayload[];
  updateTurnsForClub: (
    targetClubKey: string,
    action: React.SetStateAction<ChatTurnPayload[]>,
    contextSnapshot?: AnalystTurnStorageSnapshot,
  ) => void;
  wageSpend?: string;
}

export type AnalystDispatchOutcome =
  | { status: 'completed'; targetClubKey?: string }
  | {
      status: 'offline_fallback';
      fmFiles: AttachedFmFile[];
      canRetryLive: boolean;
      userTurnId: string;
      offlineTurnId: string;
      targetClubKey: string;
    }
  | { status: 'aborted'; fmFiles: AttachedFmFile[]; superseded?: boolean; targetClubKey?: string }
  | { status: 'failed'; errorMessage: string; fmFiles: AttachedFmFile[]; targetClubKey?: string };

export type AnalystDispatch = (params: AnalystDispatchParams) => Promise<AnalystDispatchOutcome>;

let lastGeneratedTurnTs = 0;

function nextUniqueTurnTimestamp(): number {
  const now = Date.now();
  lastGeneratedTurnTs = now > lastGeneratedTurnTs ? now : lastGeneratedTurnTs + 1;
  return lastGeneratedTurnTs;
}

export function useAnalystDispatch(options: AnalystDispatchOptions): AnalystDispatch {
  const {
    activeDispatchClubKeyRef,
    activeShape,
    activeTacticPresetId,
    analystAbortRef,
    applyToAnalystOnly,
    balance,
    chatClubKeyRef,
    clubName,
    currentSaveDate,
    customSlots,
    customTacticPresets,
    hydratedFmSave = null,
    isDemoMode = false,
    isDemoModeRef,
    latestJourneyReport,
    leagueStandingSub,
    liveGovernance,
    liveLastMatchTactic,
    managerName,
    matches,
    nextEventNum,
    nextFixture,
    onAddMatch,
    onApplyPlayerUpdates,
    onBulkMergePlayers,
    onUpdateSaveDate,
    players,
    reasoningMode,
    recruitmentCases,
    selectedSavedTacticIndex,
    sessionStorage,
    sessionStorageRef,
    setChatError,
    onWorkspaceAlert,
    setChatFallbackNotice,
    setDismissedPreFlightSignature,
    setIsSending,
    setPreFlightDispatchValidation,
    staff,
    trackedTargets,
    importedScoutingTargets,
    turns,
    updateTurnsForClub,
    wageSpend,
  } = options;

  return async (params: AnalystDispatchParams): Promise<AnalystDispatchOutcome> => {
    const {
      promptText,
      imagesToSend,
      fmFilesToSend,
      journeyReportOverride,
      isJourneyComparison,
      reasoningModeOverride,
      replaceTurnIds,
    } = params;

    const bulkMergedDiffSummaries: string[] = [];
    const bulkUpdatedPlayerNames: string[] = [];
    const resolvedFmFiles: AttachedFmFile[] = [];
    let detectedExportDate: string | null = null;

    for (const fmFile of fmFilesToSend) {
      if (fmFile.kind === 'FM_SAVE_DECODED' && fmFile.hydratedSave) {
        resolvedFmFiles.push(fmFile);
        detectedExportDate = fmFile.hydratedSave.saveDateLabel;
        for (const cp of fmFile.hydratedSave.changedPlayers) {
          if (!bulkUpdatedPlayerNames.includes(cp.name)) {
            bulkUpdatedPlayerNames.push(cp.name);
          }
        }
      } else if (
        fmFile.kind === 'FM_EXPORT' &&
        fmFile.parsedExport &&
        fmFile.parsedExport.parsedPlayers.length > 0 &&
        onBulkMergePlayers
      ) {
        const mergeRes =
          fmFile.initialMergeResult ??
          (await onBulkMergePlayers(fmFile.parsedExport.parsedPlayers));
        resolvedFmFiles.push(
          fmFile.initialMergeResult ? fmFile : { ...fmFile, initialMergeResult: mergeRes },
        );
        if (mergeRes.changedPlayers.length > 0) {
          for (const cp of mergeRes.changedPlayers) {
            bulkUpdatedPlayerNames.push(cp.name);
            bulkMergedDiffSummaries.push(`- ${cp.name}: ${cp.changes.join(', ')}`);
          }
        } else if (mergeRes.matchedCount > 0) {
          bulkMergedDiffSummaries.push(
            `- Matched all ${mergeRes.matchedCount} players from ${fmFile.name} (0 numerical diffs vs current database).`,
          );
        }
        if (
          typeof fmFile.parsedExport.detectedDate === 'string' &&
          fmFile.parsedExport.detectedDate.trim().length > 0
        ) {
          detectedExportDate = fmFile.parsedExport.detectedDate.trim();
        }
      } else {
        resolvedFmFiles.push(fmFile);
      }
    }

    if (
      typeof detectedExportDate === 'string' &&
      detectedExportDate.trim().length > 0 &&
      onUpdateSaveDate
    ) {
      onUpdateSaveDate(detectedExportDate.trim());
    }

    const newlyAttachedHydratedSave =
      fmFilesToSend.find((f) => f.hydratedSave)?.hydratedSave ?? null;
    const latestHydratedSave = newlyAttachedHydratedSave || hydratedFmSave;

    const combinedFileContextParts = fmFilesToSend.map((f) => {
      if (f.kind === 'FM_SAVE_DECODED' && f.hydratedSave) {
        return buildCompactFmImportDeltaContext({
          fileName: f.name,
          clubName:
            f.hydratedSave.decodedPayload?.meta?.clubName ||
            (clubName && clubName !== '--' ? clubName : '--'),
          saveDateLabel: f.hydratedSave.saveDateLabel,
          changedPlayers: f.hydratedSave.changedPlayers,
          removedPlayers: f.hydratedSave.removedPlayers,
          newMatchesCount: f.hydratedSave.newMatchesCount,
          extractionWarnings:
            f.hydratedSave.decodedPayload?.extractionWarnings ?? f.hydratedSave.extractionWarnings,
        });
      }
      return f.promptContext;
    });
    if (bulkMergedDiffSummaries.length > 0) {
      combinedFileContextParts.push(
        `[AUTO-MERGED SQUAD DATABASE DIFFS FROM UPLOADED EXPORT]\n${bulkMergedDiffSummaries.join('\n')}`,
      );
    }
    const rawFileContext = scrubRawCaPaTokens(combinedFileContextParts.join('\n\n---\n\n'));
    const importedFileContext =
      rawFileContext.length > 17500
        ? `${rawFileContext.slice(0, 17500)}\n...[trimmed to server context cap]`
        : rawFileContext;

    const attachedNames = [
      ...fmFilesToSend.map((f) => f.name),
      ...imagesToSend.map((img) => img.name),
    ];

    const liveSessionStorage = sessionStorageRef ? sessionStorageRef.current : sessionStorage;
    const liveIsDemoMode = Boolean(isDemoModeRef ? isDemoModeRef.current : isDemoMode);
    const sessionChangedSinceRender =
      liveSessionStorage !== sessionStorage || liveIsDemoMode !== Boolean(isDemoMode);

    const activePlaybookName = getActivePlaybook(
      readPersonalPlaybookStore(liveSessionStorage),
    ).name;

    const finalPrompt =
      promptText ||
      `Imported ${attachedNames.join(', ')} — analyse my squad, played results, league standing, finances, and injuries against ${activePlaybookName}, and give me a concise tactical & rotation plan from ${detectedExportDate || currentSaveDate} forward.`;

    // Only override live React squad/matches when a brand-new .fm save is attached on THIS turn;
    // on subsequent turns keep live `players`/`matches` so Analyst updates, CSV merges & match logs persist.
    const effectivePlayers =
      newlyAttachedHydratedSave && newlyAttachedHydratedSave.updatedSquad.length > 0
        ? newlyAttachedHydratedSave.updatedSquad
        : players.length > 0
          ? players
          : latestHydratedSave?.updatedSquad || [];

    const effectiveMatches =
      newlyAttachedHydratedSave && newlyAttachedHydratedSave.updatedMatches.length > 0
        ? newlyAttachedHydratedSave.updatedMatches
        : matches.length > 0
          ? matches
          : latestHydratedSave?.updatedMatches || [];

    const effectiveClubName =
      latestHydratedSave?.decodedPayload?.meta?.clubName ||
      (clubName && clubName !== '--' ? clubName : '--');

    const effectiveManagerName =
      latestHydratedSave?.decodedPayload?.meta?.managerName ||
      (managerName && managerName !== '--' ? managerName : '--');

    const effectiveSaveDate =
      detectedExportDate ||
      newlyAttachedHydratedSave?.saveDateLabel ||
      currentSaveDate ||
      latestHydratedSave?.saveDateLabel ||
      '--';

    const effectiveNextFixture =
      newlyAttachedHydratedSave?.nextFixtureLabel ||
      nextFixture ||
      latestHydratedSave?.nextFixtureLabel ||
      '--';

    const effectiveStandingSub =
      newlyAttachedHydratedSave?.leagueStandingLabel ||
      leagueStandingSub ||
      latestHydratedSave?.leagueStandingLabel ||
      '--';

    const effectiveWageSpend =
      newlyAttachedHydratedSave?.wageComplianceLabel ||
      wageSpend ||
      latestHydratedSave?.wageComplianceLabel ||
      '--';

    const effectiveBalance =
      newlyAttachedHydratedSave?.balanceLabel ||
      balance ||
      latestHydratedSave?.balanceLabel ||
      '--';

    // Always write turns under the hydrated club key so fresh .fm save imports
    // never lose their user prompt or Analyst reply when clubName updates mid-flight.
    const targetClubKey = resolveChatClubKey(
      effectiveClubName,
      latestHydratedSave?.decodedPayload?.meta?.clubUid ?? null,
    );
    const rawPriorTurns =
      !sessionChangedSinceRender && targetClubKey === chatClubKeyRef.current
        ? turns
        : loadClubChatHistory(targetClubKey, liveSessionStorage);
    const isReplacingExistingUserTurn = Boolean(
      replaceTurnIds?.userTurnId &&
      rawPriorTurns.some((turn) => turn.id === replaceTurnIds.userTurnId),
    );
    const excludedTurnIds = replaceTurnIds
      ? new Set([replaceTurnIds.userTurnId, replaceTurnIds.offlineTurnId])
      : null;
    const priorTurnsForHistory = excludedTurnIds
      ? rawPriorTurns.filter((turn) => !excludedTurnIds.has(turn.id))
      : rawPriorTurns;

    const userTurn: ChatTurnPayload = {
      id: `user-${nextUniqueTurnTimestamp()}`,
      role: 'user',
      userText: finalPrompt,
      imageNames: attachedNames,
    };
    const activeUserTurnId =
      isReplacingExistingUserTurn && replaceTurnIds ? replaceTurnIds.userTurnId : userTurn.id;

    const requestAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    analystAbortRef.current?.abort();
    analystAbortRef.current = requestAbort;
    if (activeDispatchClubKeyRef) {
      activeDispatchClubKeyRef.current = targetClubKey;
    }

    const dispatchContextSnapshot: AnalystTurnStorageSnapshot = Object.freeze({
      targetClubKey,
      storage: liveSessionStorage,
      isDemoMode: liveIsDemoMode,
    });

    const isCurrentRequest = () => analystAbortRef.current === requestAbort;
    const setActiveChatFallbackNotice = (notice: string | null) => {
      if (isCurrentRequest()) {
        setChatFallbackNotice(notice);
      }
    };
    const setActiveChatError = (error: string | null) => {
      if (isCurrentRequest()) {
        setChatError?.(error);
        onWorkspaceAlert?.(error ? { kind: 'analyst_dispatch', message: error } : null);
      }
    };

    if (!isReplacingExistingUserTurn) {
      updateTurnsForClub(targetClubKey, (prev) => [...prev, userTurn], dispatchContextSnapshot);
    }
    setIsSending(true);
    setChatError?.(null);
    onWorkspaceAlert?.(null);
    setChatFallbackNotice(null);

    const rollbackAppendedUserTurn = () => {
      if (!isReplacingExistingUserTurn) {
        updateTurnsForClub(
          targetClubKey,
          (prev) => prev.filter((t) => t.id !== userTurn.id),
          dispatchContextSnapshot,
        );
      }
    };

    const commitAssistantTurn = (nextTurn: ChatTurnPayload) => {
      updateTurnsForClub(
        targetClubKey,
        (prev) => {
          if (
            replaceTurnIds?.offlineTurnId &&
            prev.some((turn) => turn.id === replaceTurnIds.offlineTurnId)
          ) {
            return prev.map((turn) => (turn.id === replaceTurnIds.offlineTurnId ? nextTurn : turn));
          }
          return [...prev, nextTurn];
        },
        dispatchContextSnapshot,
      );
    };

    let activeReasoningMode: AnalystReasoningMode = reasoningModeOverride ?? reasoningMode;
    const handleAbortedTurn = (stage: 'initial' | 'retry' | 'fast_fallback') => {
      const superseded = !isCurrentRequest();
      captureEvent('analyst_request_aborted', {
        reasoning_mode: activeReasoningMode,
        stage,
      });
      rollbackAppendedUserTurn();
      if (!superseded) {
        setChatFallbackNotice(null);
      }
      return {
        status: 'aborted' as const,
        fmFiles: resolvedFmFiles,
        superseded,
        targetClubKey,
      };
    };

    let loadedPriorSnapshots: SaveHistoryPoint[] | null = null;
    const loadPriorSnapshotsForDispatch = async (): Promise<SaveHistoryPoint[]> =>
      (loadedPriorSnapshots ??= liveIsDemoMode
        ? []
        : await import('../services/snapshotHistoryStorage')
            .then(({ createSnapshotHistoryStorageAdapter }) =>
              createSnapshotHistoryStorageAdapter({
                isDemoMode: false,
                storage: liveSessionStorage ?? null,
              }).listLatestSaveHistoryPoints(
                12,
                effectiveClubName && effectiveClubName !== '--' ? effectiveClubName : undefined,
              ),
            )
            .catch(() => []));

    const appendOfflineBriefing = async (fallbackReason: string): Promise<string | null> => {
      if (requestAbort?.signal.aborted) {
        return null;
      }
      const [{ buildOfflineTacticalBriefing }, priorSnapshots] = await Promise.all([
        import('../utils/offlineBriefingEngine'),
        loadPriorSnapshotsForDispatch(),
      ]);
      if (requestAbort?.signal.aborted) {
        return null;
      }
      const offlineData = buildOfflineTacticalBriefing({
        clubName: effectiveClubName,
        saveDate: effectiveSaveDate,
        nextFixture: effectiveNextFixture,
        leagueStandingSub: effectiveStandingSub,
        wageSpend: effectiveWageSpend,
        balance: effectiveBalance,
        players: effectivePlayers,
        matches: effectiveMatches,
        hydratedFmSave: latestHydratedSave,
        staff,
        recruitmentCases,
        trackedTargets,
        importedScoutingTargets,
        priorSnapshots,
        liveGovernance,
        liveLastMatchTactic,
        userQuery: finalPrompt,
        activeShape,
        customSlots,
        customTacticPresets,
        activeTacticPresetId,
        selectedSavedTacticIndex,
        applyToAnalystOnly,
        fallbackReason,
        attachedImageCount: imagesToSend.length,
        priorTurnsForHistory,
        storage: dispatchContextSnapshot.storage,
        developerDiagnosticsEnabled: isDeveloperDiagnosticsEnabled(),
      });
      if (requestAbort?.signal.aborted) {
        return null;
      }
      const candidateOfflineId = `assistant-offline-${nextUniqueTurnTimestamp()}`;
      const offlineTurnId =
        candidateOfflineId === replaceTurnIds?.offlineTurnId
          ? `${candidateOfflineId}-retry`
          : candidateOfflineId;
      const offlineTurn: ChatTurnPayload = {
        id: offlineTurnId,
        role: 'assistant',
        screenDetected: offlineData.screenDetected,
        inGameDate: offlineData.inGameDate,
        analysisMarkdown: offlineData.analysisMarkdown,
        immediateClicks: offlineData.immediateClicks,
        followUpQuestions: offlineData.followUpQuestions,
        sourceCitations: offlineData.sourceCitations,
        chronicleTitle: offlineData.chronicleTitle,
        chronicleOutcomeMetric: offlineData.chronicleOutcomeMetric,
        eventNumber: nextEventNum,
        playerUpdatesApplied: [],
        ...(offlineData.accuracyWarnings && offlineData.accuracyWarnings.length > 0
          ? { accuracyWarnings: offlineData.accuracyWarnings }
          : {}),
      };
      commitAssistantTurn(offlineTurn);
      return offlineTurn.id;
    };

    try {
      const isFmSaveImportTurn = fmFilesToSend.some((f) => f.kind === 'FM_SAVE_DECODED');
      const effectiveReasoningMode = resolveChatTurnReasoningMode(reasoningMode, {
        isFmSaveImport: isFmSaveImportTurn,
        isJourneyComparison,
        explicitOverride: reasoningModeOverride,
      });
      activeReasoningMode = effectiveReasoningMode;

      const requestStartedAt = Date.now();
      captureEvent('analyst_prompt_submitted', {
        reasoning_mode: effectiveReasoningMode,
        image_count: imagesToSend.length,
        fm_file_count: fmFilesToSend.length,
        is_fm_save_import: isFmSaveImportTurn,
        is_journey_comparison: Boolean(isJourneyComparison),
        is_retry: Boolean(params.isRetry),
        prompt_source: params.promptSource ?? (isJourneyComparison ? 'journey_handoff' : 'manual'),
      });

      const isDeepAnalystMode =
        effectiveReasoningMode === 'deep_high' || effectiveReasoningMode === 'max_xhigh';
      const primaryModeLabel = formatAnalystModeLabel(effectiveReasoningMode);
      const hasLoadedSave = effectivePlayers.length > 0;
      const emitAnalystOutcome = (
        ev: 'analyst_offline_fallback' | 'analyst_request_failed',
        reason: ReturnType<typeof classifyAiFailure>['reason'],
        httpStatus: number,
        afterFastRetry = false,
      ) =>
        captureEvent(ev, {
          reasoning_mode: effectiveReasoningMode,
          reason,
          http_status: httpStatus,
          after_fast_retry: afterFastRetry,
        });

      if (isDeviceOffline()) {
        const offlineError = new ApiResponseError('Device is offline', {
          status: 0,
          kind: 'network',
          retryable: true,
          reason: 'Device is offline',
        });
        emitAnalystOutcome('analyst_offline_fallback', 'network', 0, false);
        setActiveChatFallbackNotice(
          formatAnalystFallbackNotice(offlineError, {
            hasLoadedSave,
            stage: 'offline_fallback',
            primaryModeLabel,
            attachedImageCount: imagesToSend.length,
            isOffline: true,
          }),
        );
        const offlineTurnId = await appendOfflineBriefing(
          formatOfflineFallbackReason(offlineError, { isOffline: true }),
        );
        if (!offlineTurnId || requestAbort?.signal.aborted) {
          return handleAbortedTurn('initial');
        }
        return {
          status: 'offline_fallback',
          fmFiles: resolvedFmFiles,
          canRetryLive: true,
          userTurnId: activeUserTurnId,
          offlineTurnId,
          targetClubKey,
        };
      }

      const [
        { buildLiveTacticalAnalystContext, buildConversationTranscript },
        { runPreFlightAnalystValidation },
        { parseAnalystChatResponse },
        priorSnapshots,
      ] = await Promise.all([
        import('../utils/tacticalAnalystContext'),
        import('../utils/analystPayload'),
        import('../utils/analystResponse'),
        loadPriorSnapshotsForDispatch(),
      ]);
      const historyForApi = buildConversationTranscript(priorTurnsForHistory, 6);

      const contextInput = {
        clubName: effectiveClubName,
        managerName: effectiveManagerName,
        saveDate: effectiveSaveDate,
        nextFixture: effectiveNextFixture,
        leagueStandingSub: effectiveStandingSub,
        wageSpend: effectiveWageSpend,
        balance: effectiveBalance,
        players: effectivePlayers,
        matches: effectiveMatches,
        hydratedFmSave: latestHydratedSave,
        staff,
        recruitmentCases,
        trackedTargets,
        importedScoutingTargets,
        latestJourneyReport:
          journeyReportOverride !== undefined ? journeyReportOverride : latestJourneyReport,
        userQuery: finalPrompt,
        recentHistory: historyForApi,
        activeShape,
        customSlots,
        customTacticPresets,
        activeTacticPresetId,
        selectedSavedTacticIndex,
        applyToAnalystOnly,
        liveGovernance,
        liveLastMatchTactic,
        priorSnapshots,
        storage: liveSessionStorage,
      };
      const liveAppContext = buildLiveTacticalAnalystContext(contextInput);

      const resolvedCurrencySymbol = resolveCurrencySymbol(
        effectiveBalance,
        effectiveWageSpend,
        latestHydratedSave?.balanceLabel,
        latestHydratedSave?.wageComplianceLabel,
      );
      const rawActiveBuild =
        latestHydratedSave?.decodedPayload?.meta?.patchCompatibility?.detectedBuild ??
        latestHydratedSave?.decodedPayload?.meta?.build;
      const resolvedActiveBuild =
        typeof rawActiveBuild === 'string' &&
        rawActiveBuild.trim().length > 0 &&
        !/^unknown$/i.test(rawActiveBuild.trim())
          ? rawActiveBuild.trim()
          : undefined;
      const rawFmsaveVersion = latestHydratedSave?.decodedPayload?.meta?.fmsaveVersion;
      const resolvedFmsaveVersion =
        typeof rawFmsaveVersion === 'string' &&
        rawFmsaveVersion.trim().length > 0 &&
        !/^unknown$/i.test(rawFmsaveVersion.trim())
          ? rawFmsaveVersion.trim()
          : undefined;

      const requestPayload = {
        message: finalPrompt,
        history: historyForApi,
        images: imagesToSend,
        importedFileContext: importedFileContext || undefined,
        liveAppContext,
        reasoningMode: effectiveReasoningMode,
        nextEventNumber: nextEventNum,
        currentSaveDate: effectiveSaveDate,
        clubName: effectiveClubName !== '--' ? effectiveClubName : undefined,
        currencySymbol: resolvedCurrencySymbol,
        ...(isFmSaveImportTurn ? { isFmSaveImport: true } : {}),
        ...(resolvedActiveBuild ? { activeBuild: resolvedActiveBuild } : {}),
        ...(resolvedFmsaveVersion ? { fmsaveVersion: resolvedFmsaveVersion } : {}),
      };

      const { validation: preFlightValidation } = runPreFlightAnalystValidation(
        contextInput,
        {
          ...requestPayload,
          liveAppContextOverride: liveAppContext,
        },
        { logToConsole: true },
      );
      if (effectivePlayers.length > 0 || Boolean(latestHydratedSave)) {
        setPreFlightDispatchValidation(preFlightValidation);
        if (!preFlightValidation.valid) {
          const nextFailureSignature = buildPreFlightFailureSignature(
            preFlightValidation.missingFields,
            effectiveSaveDate,
            effectivePlayers.length,
          );
          setDismissedPreFlightSignature((prev) => (prev === nextFailureSignature ? prev : null));
        }
      }

      const postTacticalChat = async (mode: AnalystReasoningMode) => {
        const timeoutMs = mode === 'deep_high' || mode === 'max_xhigh' ? 70_000 : 55_000;
        const attemptAbort = new AbortController();
        let timedOut = false;
        const onParentAbort = () => {
          if (!attemptAbort.signal.aborted) {
            attemptAbort.abort();
          }
        };
        if (requestAbort?.signal.aborted) {
          attemptAbort.abort();
        } else {
          requestAbort?.signal.addEventListener('abort', onParentAbort, { once: true });
        }
        const timerId = setTimeout(() => {
          if (!requestAbort?.signal.aborted && !attemptAbort.signal.aborted) {
            timedOut = true;
            attemptAbort.abort();
          }
        }, timeoutMs);
        try {
          const response = await hubAuthFetch('/api/fm27/tactical-chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...requestPayload, reasoningMode: mode }),
            signal: attemptAbort.signal,
          });
          return await parseJsonApiResponse<unknown>(
            response,
            'Failed to get Tactical Analyst response',
          );
        } catch (err: unknown) {
          if (requestAbort?.signal.aborted) {
            throw err;
          }
          if (timedOut) {
            throw new ApiResponseError('The AI request timed out before finishing.', {
              status: 408,
              kind: 'http',
              retryable: true,
              reason: 'Client request timeout',
            });
          }
          throw toApiResponseError(err);
        } finally {
          clearTimeout(timerId);
          requestAbort?.signal.removeEventListener('abort', onParentAbort);
        }
      };

      let data: AnalystChatResponse | null = null;
      let failure: ApiResponseError | null = null;
      let currentStage: 'initial' | 'retry' | 'fast_fallback' = 'initial';
      let clientFastFallbackUsed = false;
      try {
        data = parseAnalystChatResponse(await postTacticalChat(effectiveReasoningMode));
      } catch (firstErr) {
        if (requestAbort?.signal.aborted) {
          return handleAbortedTurn('initial');
        }
        failure = toApiResponseError(firstErr);
        // Cheap transient gateway glitches are worth one same-mode retry. Real
        // timeouts (504) and overload (503/429) go straight to the Fast fallback
        // so the user is not left waiting on a second Deep timeout.
        const shouldRetrySameMode =
          !isDeviceOffline() &&
          failure.status !== 404 &&
          (failure.kind === 'network' ||
            failure.kind === 'non-json' ||
            failure.isHtml ||
            failure.status === 502);
        if (shouldRetrySameMode) {
          currentStage = 'retry';
          await new Promise((resolve) => setTimeout(resolve, 900));
          if (requestAbort?.signal.aborted) {
            return handleAbortedTurn('retry');
          }
          try {
            data = parseAnalystChatResponse(await postTacticalChat(effectiveReasoningMode));
            failure = null;
          } catch (retryErr) {
            if (requestAbort?.signal.aborted) {
              return handleAbortedTurn('retry');
            }
            failure = toApiResponseError(retryErr);
          }
        }
      }

      if (failure) {
        const keyMissing = isMissingAiKeyError(failure);

        if (keyMissing || failure.status === 404) {
          const classified = classifyAiFailure(failure);
          emitAnalystOutcome(
            'analyst_offline_fallback',
            keyMissing ? 'missing_api_key' : classified.reason,
            classified.httpStatus,
          );
          setActiveChatFallbackNotice(
            formatAnalystFallbackNotice(failure, {
              hasLoadedSave,
              stage: 'offline_fallback',
              attachedImageCount: imagesToSend.length,
            }),
          );
          const offlineTurnId = await appendOfflineBriefing(formatOfflineFallbackReason(failure));
          if (!offlineTurnId || requestAbort?.signal.aborted) {
            return handleAbortedTurn(currentStage);
          }
          return {
            status: 'offline_fallback',
            fmFiles: resolvedFmFiles,
            canRetryLive: false,
            userTurnId: activeUserTurnId,
            offlineTurnId,
            targetClubKey,
          };
        }

        let fastSucceeded = false;
        let attemptedFastRetry = false;
        // On HTTP 429/503 the server already ran retries and failed over across
        // Deep -> Fast -> Emergency models. Skip a redundant second client HTTP
        // round-trip so the user gets an instant Offline Briefing instead of waiting twice.
        const shouldClientRetryFast =
          !isDeviceOffline() &&
          isDeepAnalystMode &&
          isRecoverableAnalystFailure(failure) &&
          failure.status !== 429 &&
          failure.status !== 503;
        if (shouldClientRetryFast) {
          attemptedFastRetry = true;
          currentStage = 'fast_fallback';
          const triggerFailure = classifyAiFailure(failure);
          const emitDowngrade = (succeeded: boolean) =>
            captureEvent('analyst_mode_downgraded', {
              from_mode: effectiveReasoningMode,
              to_mode: 'fast_lite',
              reason: triggerFailure.reason,
              http_status: triggerFailure.httpStatus,
              succeeded,
            });
          setActiveChatFallbackNotice(
            formatAnalystFallbackNotice(failure, {
              hasLoadedSave,
              stage: 'retrying_fast',
              primaryModeLabel,
            }),
          );
          await new Promise((resolve) => setTimeout(resolve, 600));
          if (requestAbort?.signal.aborted) {
            return handleAbortedTurn('fast_fallback');
          }
          try {
            data = parseAnalystChatResponse(await postTacticalChat('fast_lite'));
            failure = null;
            fastSucceeded = true;
            clientFastFallbackUsed = true;
            emitDowngrade(true);
          } catch (fastErr) {
            if (requestAbort?.signal.aborted) {
              return handleAbortedTurn('fast_fallback');
            }
            emitDowngrade(false);
            failure = toApiResponseError(fastErr);
          }
        }

        if (failure) {
          const classified = classifyAiFailure(failure);
          if (isRecoverableAnalystFailure(failure)) {
            emitAnalystOutcome(
              'analyst_offline_fallback',
              classified.reason,
              classified.httpStatus,
              attemptedFastRetry,
            );
            setActiveChatFallbackNotice(
              formatAnalystFallbackNotice(failure, {
                hasLoadedSave,
                stage: 'offline_fallback',
                primaryModeLabel,
                attachedImageCount: imagesToSend.length,
              }),
            );
            const offlineTurnId = await appendOfflineBriefing(formatOfflineFallbackReason(failure));
            if (!offlineTurnId || requestAbort?.signal.aborted) {
              return handleAbortedTurn(currentStage);
            }
            return {
              status: 'offline_fallback',
              fmFiles: resolvedFmFiles,
              canRetryLive: true,
              userTurnId: activeUserTurnId,
              offlineTurnId,
              targetClubKey,
            };
          }
          emitAnalystOutcome(
            'analyst_request_failed',
            classified.reason,
            classified.httpStatus,
            attemptedFastRetry,
          );
          const errorMessage = formatAiErrorMessage(failure, { surface: 'analyst' });
          rollbackAppendedUserTurn();
          setActiveChatFallbackNotice(null);
          setActiveChatError(errorMessage);
          return { status: 'failed', errorMessage, fmFiles: resolvedFmFiles, targetClubKey };
        }

        if (fastSucceeded) {
          setActiveChatFallbackNotice(
            formatAnalystFallbackNotice(null, {
              hasLoadedSave,
              stage: 'fast_answered',
              primaryModeLabel,
            }),
          );
        }
      }

      const assignedEventNum = nextEventNum;

      if (!data || typeof data.analysisMarkdown !== 'string' || !data.analysisMarkdown.trim()) {
        emitAnalystOutcome(
          'analyst_request_failed',
          'empty_response',
          0,
          currentStage === 'fast_fallback',
        );
        const errorMessage = 'Live AI Analyst returned no usable answer. Try again.';
        rollbackAppendedUserTurn();
        setActiveChatFallbackNotice(null);
        setActiveChatError(errorMessage);
        return { status: 'failed', errorMessage, fmFiles: resolvedFmFiles, targetClubKey };
      }

      if (data.issues.length > 0) {
        console.warn('Analyst response repaired before use:', data.issues.join('; '));
      }

      if (requestAbort?.signal.aborted) {
        return handleAbortedTurn(currentStage);
      }

      const canMutateActiveClub = () =>
        targetClubKey === chatClubKeyRef.current && !requestAbort?.signal.aborted;

      const validatedInGameDate =
        data.inGameDate && parseFmDate(data.inGameDate, { allowBareYear: false }) !== null
          ? data.inGameDate.trim()
          : null;

      if (canMutateActiveClub() && validatedInGameDate && onUpdateSaveDate) {
        onUpdateSaveDate(validatedInGameDate);
      }

      const appliedPlayerNames: string[] = [...bulkUpdatedPlayerNames];
      if (canMutateActiveClub() && data.playerUpdates.length > 0 && onApplyPlayerUpdates) {
        const matchedNames = await onApplyPlayerUpdates(data.playerUpdates);
        if (requestAbort?.signal.aborted) {
          return handleAbortedTurn(currentStage);
        }
        if (Array.isArray(matchedNames)) {
          for (const name of matchedNames) {
            if (name && !appliedPlayerNames.includes(name)) {
              appliedPlayerNames.push(name);
            }
          }
        }
      }

      const alreadyHydratedMatch = fmFilesToSend.some((f) => f.kind === 'FM_SAVE_DECODED');
      if (
        canMutateActiveClub() &&
        !alreadyHydratedMatch &&
        data.isMatchResult &&
        data.matchFields
      ) {
        const mf = data.matchFields;
        const newMatch: MatchLogEntry = {
          id: `chat-match-${nextUniqueTurnTimestamp()}`,
          eventNumber: assignedEventNum,
          date: validatedInGameDate || effectiveSaveDate,
          competition: mf.competition || 'Competitive Match',
          opponent: mf.opponent,
          venue: mf.venue,
          result: mf.result,
          score: mf.score,
          ...(mf.formation ? { formation: mf.formation } : {}),
          xGFor: mf.xGFor,
          xGAgainst: mf.xGAgainst,
          possession: mf.possession,
          passCompletion: mf.passCompletion,
          shotsFor: mf.shotsFor || MISSING_VALUE,
          shotsAgainst: mf.shotsAgainst || MISSING_VALUE,
          cccFor: mf.cccFor,
          cccAgainst: mf.cccAgainst,
          goalTimeline: mf.goalTimeline || 'Logged from screenshot',
          potm: mf.potm || MISSING_VALUE,
          defensiveWatchpoints: mf.defensiveWatchpoints || MISSING_VALUE,
          tacticalAudit:
            mf.tacticalAudit ||
            data.chronicleOutcomeMetric ||
            `Audited against ${activePlaybookName}`,
          source: 'CHAT',
        };
        onAddMatch(newMatch);
      }

      const normalizeRoleWarningPart = (value: string): string =>
        value.trim().replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').toLowerCase();
      const buildRoleWarningKey = (player: string, field: string, role: string): string =>
        `${normalizeRoleWarningPart(player)}|${field.toLowerCase()}|${normalizeRoleWarningPart(role)}`;

      const serverAccuracyWarnings = data.accuracyWarnings ?? [];
      const serverRoleWarningKeys = new Set<string>();
      for (const warning of serverAccuracyWarnings) {
        const retiredMatch = warning.match(
          /^Structured playerUpdates (ipRole|oopRole) for (.+?) used (?:retired FM24 role|legacy FM24 duty syntax) "([^"]+)"/i,
        );
        if (retiredMatch) {
          serverRoleWarningKeys.add(
            buildRoleWarningKey(retiredMatch[2], retiredMatch[1], retiredMatch[3]),
          );
          continue;
        }
        const phaseMatch = warning.match(
          /^Conflated FM27 phase in playerUpdates for (.+?):\s*(ipRole|oopRole)\s+"([^"]+)"/i,
        );
        if (phaseMatch) {
          serverRoleWarningKeys.add(
            buildRoleWarningKey(phaseMatch[1], phaseMatch[2], phaseMatch[3]),
          );
        }
      }

      const roleRepairWarnings = data.issues.filter((issue) => {
        const repairMatch = issue.match(
          /^dropped (?:retired FM24|OOP-only|IP-only|legacy FM24 duty) (ipRole|oopRole) "([^"]+)" for (.+)$/i,
        );
        if (!repairMatch) return false;
        const key = buildRoleWarningKey(repairMatch[3], repairMatch[1], repairMatch[2]);
        return !serverRoleWarningKeys.has(key);
      });
      const mergedAccuracyWarnings = Array.from(
        new Set([...serverAccuracyWarnings, ...roleRepairWarnings]),
      );

      const assistantTurn: ChatTurnPayload = {
        id: `assistant-${nextUniqueTurnTimestamp()}`,
        role: 'assistant',
        screenDetected: data.screenDetected,
        inGameDate: validatedInGameDate || effectiveSaveDate,
        analysisMarkdown: data.analysisMarkdown,
        immediateClicks: data.immediateClicks,
        followUpQuestions: data.followUpQuestions,
        sourceCitations: mergeAnalystCitations(
          data.sourceCitations,
          data.analysisMarkdown,
          data.immediateClicks,
          data.followUpQuestions,
        ),
        chronicleTitle: data.chronicleTitle || data.screenDetected,
        chronicleOutcomeMetric: data.chronicleOutcomeMetric || 'Updated',
        eventNumber: assignedEventNum,
        playerUpdatesApplied: appliedPlayerNames,
        ...(mergedAccuracyWarnings.length > 0 ? { accuracyWarnings: mergedAccuracyWarnings } : {}),
      };

      commitAssistantTurn(assistantTurn);
      captureEvent('analyst_response_received', {
        reasoning_mode: effectiveReasoningMode,
        player_updates_applied: appliedPlayerNames.length,
        is_match_result: Boolean(data.isMatchResult),
        duration_ms: Math.max(0, Math.round(Date.now() - requestStartedAt)),
        fallback_used: Boolean(clientFastFallbackUsed || data.failoverUsed),
      });
      return { status: 'completed', targetClubKey };
    } catch (err: unknown) {
      if (requestAbort?.signal.aborted) {
        return handleAbortedTurn('initial');
      }
      const classified = classifyAiFailure(err);
      const failDispatch = (
        errorLike: unknown,
        reason: typeof classified.reason | 'fallback_error',
      ): AnalystDispatchOutcome => {
        captureEvent('analyst_request_failed', {
          reasoning_mode: activeReasoningMode,
          reason,
          http_status: classified.httpStatus,
          after_fast_retry: false,
        });
        const errorMessage = formatAiErrorMessage(errorLike, { surface: 'analyst' });
        rollbackAppendedUserTurn();
        setActiveChatFallbackNotice(null);
        setActiveChatError(errorMessage);
        return { status: 'failed', errorMessage, fmFiles: resolvedFmFiles, targetClubKey };
      };
      if (err instanceof ApiResponseError && !isRecoverableAnalystFailure(err)) {
        return failDispatch(err, classified.reason);
      }
      try {
        captureEvent('analyst_offline_fallback', {
          reasoning_mode: activeReasoningMode,
          reason: classified.reason,
          http_status: classified.httpStatus,
          after_fast_retry: false,
        });
        setActiveChatFallbackNotice(
          formatAnalystFallbackNotice(err, {
            hasLoadedSave: effectivePlayers.length > 0,
            stage: 'offline_fallback',
            attachedImageCount: imagesToSend.length,
          }),
        );
        const offlineTurnId = await appendOfflineBriefing(formatOfflineFallbackReason(err));
        if (!offlineTurnId || requestAbort?.signal.aborted) {
          return handleAbortedTurn('initial');
        }
        return {
          status: 'offline_fallback',
          fmFiles: resolvedFmFiles,
          canRetryLive: true,
          userTurnId: activeUserTurnId,
          offlineTurnId,
          targetClubKey,
        };
      } catch (fallbackErr: unknown) {
        if (requestAbort?.signal.aborted) {
          return handleAbortedTurn('initial');
        }
        return failDispatch(fallbackErr ?? err, 'fallback_error');
      }
    } finally {
      if (analystAbortRef.current === requestAbort) {
        analystAbortRef.current = null;
        if (activeDispatchClubKeyRef) {
          activeDispatchClubKeyRef.current = null;
        }
        setIsSending(false);
      }
    }
  };
}
