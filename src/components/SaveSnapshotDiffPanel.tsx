import { feedback } from '../utils/feedbackBus';
import { hubAuthFetch } from '../utils/hubAuth';
import {
  ApiResponseError,
  formatAiErrorMessage,
  isDeviceOffline,
  parseJsonApiResponse,
} from '../utils/apiResponse';
import { captureEvent, classifyAiFailure, reportWorkflowFailure } from '../utils/telemetry';
import { InlineAiErrorBanner } from './InlineAiErrorBanner';
import { SectionHeading } from './ui/SectionHeading';
import { EmptyStateActionButtons } from './ui/EmptyStateActionButtons';
import { PrimaryButton } from './ui/PrimaryButton';
import { ToggleButton } from './ToggleButton';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Database,
  FileSignature,
  History,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  UserMinus,
} from 'lucide-react';
import type { MatchLogEntry } from '../types/fm27';
import { JourneyPanelSkeleton } from './WorkspaceSkeletons';
import {
  AiJourneyBriefingResult,
  buildDeepJourneyReport,
  DeepJourneyReport,
  getCachedJourneyBriefing,
  putCachedJourneyBriefing,
  SaveHistoryPoint,
} from '../services/saveCache';
import { createSnapshotHistoryStorageAdapter } from '../services/snapshotHistoryStorage';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { formatAge } from '../utils/displayValue';
import { formatDisplayDate } from '../utils/dateFormat';
import {
  MISSING_VALUE,
  formatClubMoney,
  formatCompactWeeklyWage,
  formatExactMoney,
  formatExactWeeklyWage,
  formatSignedClubMoney,
  formatSignedWeeklyWageDelta,
  formatStarRating,
  formatWeeklyWage,
} from '../utils/formatting';
import {
  evaluateDismissedTargetRecheck,
  loadProgressionArchive,
  type DismissedTargetRecheckItem,
  type DismissedTargetRecheckReport,
  type ProgressionSnapshot,
} from '../utils/progressionDiff';
import {
  AGENT_QUOTE_DISMISS_REASON_LABELS,
  readShortlistAgentQuotes,
  writeShortlistAgentQuotes,
} from '../utils/shortlistAgentQuotesSchema';
import {
  keepDismissedAgentQuoteHidden,
  restoreDismissedAgentQuote,
} from '../utils/shortlistAgentQuotesDismissal';
import { parseFmDate } from '../utils/fmDate';
import { isAbortError, useCancellableAiRequest } from '../hooks/useCancellableAiRequest';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { deriveFootballSeasonLabel } from '../utils/matchScopeHelpers';
import { selectJourneyPair } from '../utils/saveJourneyTimeline';
import { InlineMetricStrip } from './shell/InlineMetricStrip';
import { StatusBadge } from './ui/StatusBadge';
import { mergeAnalystCitations, normalizeAnalystCitations } from '../utils/analystCitations';
import { mergeFm27AccuracyWarnings } from '../utils/fm27AccuracyCheck';
import { AnalystInlineMarkdown } from './analyst/AnalystInlineMarkdown';
import { ResponsiveChartFrame } from './charts/ResponsiveChartFrame';
import { doesDateRangeSpanYears, formatShortChartDate } from './charts/chartScaleHelpers';

interface SaveSnapshotDiffPanelProps {
  /** Bumped whenever a new .fm save sync completes so the panel refreshes automatically */
  refreshToken: string;
  /** Optional live matches from the current save (used to compute League/Cup/Friendly split even for legacy cached snapshots) */
  liveMatches?: MatchLogEntry[];
  /** Optional FM27 save build string (e.g. "27.2.1+2536568") forwarded to AI Journey Briefing */
  activeBuild?: string | null;
  /** Optional callback notifying parent of the active DeepJourneyReport (for Analyst Chat context) */
  onJourneyReportChange?: (report: DeepJourneyReport | null) => void;
  /** Optional callback notifying parent that persisted snapshot history changed (delete, undo restore, clear-all) */
  onSnapshotHistoryMutated?: () => void;
  /** Optional 1-tap handoff to discuss the Save-to-Save Journey directly in Tactical Analyst Chat */
  onAskAnalyst?: (prompt: string) => void;
  /** Optional navigation callback to open the Transfers Shortlist view */
  onOpenShortlist?: () => void;
  /** Optional callback to trigger .fm save import from the zero-snapshot empty state */
  onRequestImport?: () => void;
  /** Optional callback to load the opt-in sample club directly from the empty state */
  onTrySampleClub?: () => void;
  /** Disables the sample club button while loading */
  isLoadingSampleClub?: boolean;
  /** Optional preloaded snapshots used for deterministic SSR/unit rendering */
  initialSnapshots?: SaveHistoryPoint[];
  /** Optional initial active diff tab */
  initialTab?: DiffTab;
}

export type DiffTab =
  'summary' | 'risers' | 'fallers' | 'stats' | 'contracts' | 'arrivals' | 'departed';
type FormerPlayerFilter = 'all' | 'at_new_club' | 'on_loan' | 'free_agent' | 'retired_or_removed';
type TimelineMetric = 'avgAbility' | 'totalWagePw' | 'xgDiff' | 'leaguePosition';

const EMPTY_LIVE_MATCHES: MatchLogEntry[] = [];

export const SaveSnapshotDiffPanel: React.FC<SaveSnapshotDiffPanelProps> = ({
  refreshToken,
  liveMatches = EMPTY_LIVE_MATCHES,
  activeBuild = null,
  onJourneyReportChange,
  onSnapshotHistoryMutated,
  onAskAnalyst,
  onOpenShortlist,
  onRequestImport,
  onTrySampleClub,
  isLoadingSampleClub = false,
  initialSnapshots,
  initialTab = 'summary',
}) => {
  const { isDemoMode, sessionResetNonce, storage: sessionStorage } = useWorkspaceSession();
  const {
    listSaveHistoryPoints,
    putSaveHistoryPoint,
    deleteSaveHistoryPoint,
    clearSaveHistoryPoints,
  } = useMemo(
    () =>
      createSnapshotHistoryStorageAdapter({
        isDemoMode,
        storage: sessionStorage,
        sessionResetNonce,
      }),
    [isDemoMode, sessionStorage, sessionResetNonce],
  );
  const initialPair =
    initialSnapshots && initialSnapshots.length >= 2 ? selectJourneyPair(initialSnapshots) : null;
  const [snapshots, setSnapshots] = useState<SaveHistoryPoint[]>(() => initialSnapshots ?? []);
  const [loading, setLoading] = useState(() => !initialSnapshots);
  const [fromKey, setFromKey] = useState<string>(
    () => initialPair?.previous.cacheKey ?? initialSnapshots?.[0]?.cacheKey ?? '',
  );
  const [toKey, setToKey] = useState<string>(
    () => initialPair?.latest.cacheKey ?? initialSnapshots?.[0]?.cacheKey ?? '',
  );
  const [activeTab, setActiveTab] = useState<DiffTab>(initialTab);
  const [formerFilter, setFormerFilter] = useState<FormerPlayerFilter>('all');
  const [timelineMetric, setTimelineMetric] = useState<TimelineMetric>('avgAbility');

  // AI Journey Briefing state (cached locally + auto-triggered once per uncached save pair)
  const [aiBriefing, setAiBriefing] = useState<AiJourneyBriefingResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const clearAllConfirm = useInlineConfirm({
    armedMessage:
      'Confirm clearing all saved snapshots. Activate Tap Again to Clear All to proceed, or press Escape or Cancel.',
    cancelledMessage: 'Clear snapshots cancelled.',
    confirmedMessage: 'Snapshot history cleared.',
    focusConfirmOnArm: false,
    restoreFocusOnCancel: true,
  });
  const cancelClearAllSnapshots = clearAllConfirm.cancel;
  const autoTriggeredPairsRef = useRef<Set<string>>(new Set());
  const latestSeenTopKeyRef = useRef<string>('');
  const aiBriefingRef = useRef<AiJourneyBriefingResult | null>(null);
  aiBriefingRef.current = aiBriefing;

  const isMountedRef = useRef<boolean>(true);
  const loadRequestIdRef = useRef<number>(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadSnapshots = useCallback(async () => {
    const requestId = ++loadRequestIdRef.current;
    setLoading(true);
    const items = await listSaveHistoryPoints();
    if (!isMountedRef.current || requestId !== loadRequestIdRef.current) return;
    setSnapshots(items);
    const topKey = items[0]?.cacheKey ?? '';
    const hasNewTopSnapshot = Boolean(topKey && topKey !== latestSeenTopKeyRef.current);
    latestSeenTopKeyRef.current = topKey;

    if (items.length >= 2) {
      const bestPair = selectJourneyPair(items);
      if (bestPair) {
        const { previous: older, latest: newer } = bestPair;
        setToKey((prev) =>
          !hasNewTopSnapshot && items.some((i) => i.cacheKey === prev) ? prev : newer.cacheKey,
        );
        setFromKey((prev) =>
          !hasNewTopSnapshot && items.some((i) => i.cacheKey === prev) ? prev : older.cacheKey,
        );
      } else {
        setToKey(items[0].cacheKey);
        setFromKey(items[0].cacheKey);
      }
    } else if (items.length === 1) {
      setToKey(items[0].cacheKey);
      setFromKey(items[0].cacheKey);
    } else {
      setToKey('');
      setFromKey('');
      cancelClearAllSnapshots({ restoreFocus: false, silent: true });
    }
    setLoading(false);
  }, [listSaveHistoryPoints, cancelClearAllSnapshots]);

  useEffect(() => {
    void loadSnapshots();
    return () => {
      loadRequestIdRef.current += 1;
    };
  }, [loadSnapshots, refreshToken]);

  useEffect(() => {
    if (isDemoMode) return;
    let active = true;
    let unsubscribe: (() => void) | null = null;
    void import('../services/crossTabSync')
      .then(({ subscribeCrossTabStore }) => {
        if (!active) return;
        unsubscribe = subscribeCrossTabStore('snapshotHistory', () => {
          if (!active) return;
          void loadSnapshots();
        });
      })
      .catch(() => {
        // Non-fatal if cross-tab coordinator chunk fails to load
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [isDemoMode, loadSnapshots]);

  const fromSnapshot = useMemo(
    () => snapshots.find((s) => s.cacheKey === fromKey) ?? null,
    [snapshots, fromKey],
  );
  const toSnapshot = useMemo(
    () => snapshots.find((s) => s.cacheKey === toKey) ?? null,
    [snapshots, toKey],
  );

  const journey = useMemo<DeepJourneyReport | null>(() => {
    if (!fromSnapshot || !toSnapshot || fromSnapshot.cacheKey === toSnapshot.cacheKey) {
      return null;
    }
    return buildDeepJourneyReport(fromSnapshot, toSnapshot, snapshots, liveMatches);
  }, [fromSnapshot, toSnapshot, snapshots, liveMatches]);

  const briefingContextKey = `${isDemoMode ? 'demo' : 'real'}::${sessionResetNonce}::${fromSnapshot?.cacheKey ?? ''}::${toSnapshot?.cacheKey ?? ''}::${journey?.clubName ?? ''}`;
  const {
    currencySymbol,
    beginRequest: beginBriefingRequest,
    cancel: cancelBriefingRequest,
  } = useCancellableAiRequest({
    contextKey: briefingContextKey,
    onContextReset: () => {
      setAiError(null);
      setAiLoading(false);
    },
  });

  const [reopenedTargetsReport, setReopenedTargetsReport] =
    useState<DismissedTargetRecheckReport | null>(null);
  const [reopenedRefreshNonce, setReopenedRefreshNonce] = useState(0);

  const handleRestoreReopenedTarget = useCallback(
    (item: DismissedTargetRecheckItem) => {
      const currentQuotes = readShortlistAgentQuotes(sessionStorage);
      const { nextQuotes, action } = restoreDismissedAgentQuote(currentQuotes, item.uid);
      if (action === 'noop') return;
      writeShortlistAgentQuotes(nextQuotes, sessionStorage);
      setReopenedTargetsReport((prev) => {
        if (!prev) return null;
        const remaining = prev.items.filter((entry) => entry.uid !== item.uid);
        if (remaining.length === 0 && prev.signedIntoSquad.length === 0) return null;
        return { ...prev, items: remaining };
      });
      setReopenedRefreshNonce((n) => n + 1);
    },
    [sessionStorage],
  );

  const handleKeepReopenedTargetHidden = useCallback(
    (item: DismissedTargetRecheckItem) => {
      const currentQuotes = readShortlistAgentQuotes(sessionStorage);
      const { nextQuotes, updatedQuote } = keepDismissedAgentQuoteHidden(currentQuotes, {
        uid: item.uid,
        dismissReason: item.dismissReason,
        latestSaveDate: item.latestSaveDate || toSnapshot?.inGameDate || null,
        clubName: toSnapshot?.clubName ?? null,
        wageBudgetWeekly: toSnapshot?.wageBudgetWeekly ?? null,
      });
      if (!updatedQuote) return;
      writeShortlistAgentQuotes(nextQuotes, sessionStorage);
      setReopenedTargetsReport((prev) => {
        if (!prev) return null;
        const remaining = prev.items.filter((entry) => entry.uid !== item.uid);
        if (remaining.length === 0 && prev.signedIntoSquad.length === 0) return null;
        return { ...prev, items: remaining };
      });
      setReopenedRefreshNonce((n) => n + 1);
    },
    [sessionStorage, toSnapshot],
  );

  useEffect(() => {
    if (!fromSnapshot || !toSnapshot || fromSnapshot.cacheKey === toSnapshot.cacheKey) {
      setReopenedTargetsReport(null);
      return;
    }
    let cancelled = false;
    const computeReport = () => {
      if (cancelled) return;
      const quotes = readShortlistAgentQuotes(sessionStorage);
      if (Object.keys(quotes).length === 0) {
        setReopenedTargetsReport(null);
        return;
      }
      const archive = loadProgressionArchive(sessionStorage);
      const findMatchingProgressionSnap = (point: SaveHistoryPoint): ProgressionSnapshot | null => {
        const targetMs = parseFmDate(point.inGameDate, { allowBareYear: false })?.getTime() ?? null;
        const pointClub = point.clubName.trim().toLowerCase();
        for (const snap of archive) {
          if (pointClub && snap.clubName.trim().toLowerCase() !== pointClub) continue;
          if (snap.saveDate === point.inGameDate) return snap;
          if (targetMs !== null) {
            const snapMs = parseFmDate(snap.saveDate, { allowBareYear: false })?.getTime() ?? null;
            if (snapMs === targetMs) return snap;
          }
        }
        return null;
      };
      const rawFromProg = findMatchingProgressionSnap(fromSnapshot);
      const rawToProg = findMatchingProgressionSnap(toSnapshot);
      const buildFallbackSnap = (
        point: SaveHistoryPoint,
        matched: ProgressionSnapshot | null,
      ): ProgressionSnapshot => ({
        saveDate: matched?.saveDate ?? point.inGameDate,
        clubName: matched?.clubName ?? point.clubName,
        capturedAt: matched?.capturedAt ?? point.capturedAt,
        players: matched?.players ?? {},
        ...(matched?.shortlistTargets ? { shortlistTargets: matched.shortlistTargets } : {}),
        ...(matched?.mentoringGroups ? { mentoringGroups: matched.mentoringGroups } : {}),
        clubWageBudgetWeekly: matched?.clubWageBudgetWeekly ?? point.wageBudgetWeekly ?? null,
        clubTransferBudget: matched?.clubTransferBudget ?? null,
      });

      const baselineSnap = buildFallbackSnap(fromSnapshot, rawFromProg);
      const latestSnap = buildFallbackSnap(toSnapshot, rawToProg);
      const report = evaluateDismissedTargetRecheck({
        archive,
        agentQuotes: quotes,
        clubName: toSnapshot.clubName,
        currencySymbol,
        currentSquadPlayers: toSnapshot.players,
        currentWageBudgetWeekly: toSnapshot.wageBudgetWeekly ?? null,
        baselineSnapshotOverride: baselineSnap,
        latestSnapshotOverride: latestSnap,
      });
      if (cancelled) return;
      if (report.items.length === 0 && report.signedIntoSquad.length === 0) {
        setReopenedTargetsReport(null);
        return;
      }
      setReopenedTargetsReport(report);
    };

    if (typeof requestAnimationFrame === 'function') {
      const rafId = requestAnimationFrame(computeReport);
      return () => {
        cancelled = true;
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
        }
      };
    }
    queueMicrotask(computeReport);
    return () => {
      cancelled = true;
    };
  }, [
    fromSnapshot,
    toSnapshot,
    sessionStorage,
    sessionResetNonce,
    refreshToken,
    currencySymbol,
    reopenedRefreshNonce,
  ]);

  useEffect(() => {
    onJourneyReportChange?.(journey);
  }, [journey, onJourneyReportChange]);

  const shownReopenedPairsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (loading || snapshots.length < 2 || !journey || !journey.baseDiff) return;
    if (!fromSnapshot || !toSnapshot || !reopenedTargetsReport) return;
    const pairKey = `${fromSnapshot.cacheKey}::${toSnapshot.cacheKey}`;
    if (shownReopenedPairsRef.current.has(pairKey)) return;
    shownReopenedPairsRef.current.add(pairKey);
    captureEvent('journey_reopened_targets_shown', {
      reopened_count: reopenedTargetsReport.items.length,
      signed_count: reopenedTargetsReport.signedIntoSquad.length,
    });
  }, [loading, snapshots.length, journey, fromSnapshot, toSnapshot, reopenedTargetsReport]);

  const handleGenerateAiBriefing = useCallback(
    async (forceRefresh = false, silentOnFailure = false) => {
      if (!journey || !fromSnapshot || !toSnapshot) return;
      if (!forceRefresh && aiBriefingRef.current) return;
      if (isDeviceOffline()) {
        if (!silentOnFailure) {
          const offlineError = new ApiResponseError('Device is offline', {
            status: 0,
            kind: 'network',
            retryable: true,
            reason: 'Device is offline',
          });
          setAiError(formatAiErrorMessage(offlineError, { surface: 'journey' }));
        }
        return;
      }
      const { signal, isCurrent, didTimeout, finish } = beginBriefingRequest();
      const trigger: 'auto' | 'manual' = silentOnFailure ? 'auto' : 'manual';
      setAiLoading(true);
      setAiError(null);
      captureEvent('ai_journey_briefing_requested', {
        trigger,
        force_refresh: Boolean(forceRefresh),
      });
      const normalizedActiveBuild =
        typeof activeBuild === 'string' &&
        activeBuild.trim().length > 0 &&
        !/^unknown$/i.test(activeBuild.trim())
          ? activeBuild.trim()
          : undefined;
      try {
        const res = await hubAuthFetch('/api/fm27/journey-report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            clubName: journey.clubName,
            journeySummary: journey.aiPayload,
            currencySymbol,
            ...(normalizedActiveBuild ? { activeBuild: normalizedActiveBuild } : {}),
          }),
        });
        if (!isCurrent()) return;
        const [{ parseJourneyBriefingResponse }, parsed] = await Promise.all([
          import('../utils/analystResponse'),
          parseJsonApiResponse<Record<string, unknown>>(
            res,
            'Live AI Journey Briefing could not complete this request.',
          ),
        ]);
        const resolved = parseJourneyBriefingResponse(parsed);
        if (!resolved) {
          const serverError =
            typeof parsed?.error === 'string' && parsed.error.trim().length > 0
              ? parsed.error.trim()
              : null;
          throw new Error(serverError || 'No journey briefing returned.');
        }
        const briefingProse = [
          resolved.headline,
          resolved.journeyArc,
          ...resolved.whatImproved,
          ...resolved.whatWorsened,
          ...resolved.thingsToNote,
          resolved.tacticalEvolution,
          resolved.governanceAndPromisesAudit,
          ...resolved.priorityNextActions,
        ]
          .filter(Boolean)
          .join('\n');
        const normalizedCitations = mergeAnalystCitations(resolved.sourceCitations, briefingProse);
        const normalizedAccuracyWarnings = mergeFm27AccuracyWarnings(
          resolved.accuracyWarnings,
          briefingProse,
          { expectedCurrencySymbol: currencySymbol },
        );
        const withTime: AiJourneyBriefingResult = {
          ...resolved,
          ...(normalizedCitations.length > 0 ? { sourceCitations: normalizedCitations } : {}),
          ...(normalizedAccuracyWarnings.length > 0
            ? { accuracyWarnings: normalizedAccuracyWarnings }
            : {}),
          generatedAtIso: new Date().toISOString(),
        };
        if (!isCurrent()) return;
        setAiBriefing(withTime);
        captureEvent('ai_journey_briefing_completed', {
          trigger,
          citation_count: normalizedCitations.length,
          action_count: withTime.priorityNextActions.length,
        });
        if (!isDemoMode) {
          await putCachedJourneyBriefing(fromSnapshot.cacheKey, toSnapshot.cacheKey, withTime);
        }
      } catch (err) {
        if (!isCurrent()) return;
        const timedOut = didTimeout();
        if (!timedOut && (signal.aborted || isAbortError(err))) return;
        const effectiveError = timedOut
          ? new ApiResponseError('The AI request timed out before finishing.', {
              status: 408,
              kind: 'http',
              retryable: true,
              reason: 'Client request timeout',
            })
          : err;
        const classified = classifyAiFailure(effectiveError);
        captureEvent('ai_journey_briefing_failed', {
          trigger,
          reason: classified.reason,
          http_status: classified.httpStatus,
        });
        if (!silentOnFailure) {
          setAiError(formatAiErrorMessage(effectiveError, { surface: 'journey' }));
        }
      } finally {
        finish();
        if (isCurrent()) {
          setAiLoading(false);
        }
      }
    },
    [
      journey,
      fromSnapshot,
      toSnapshot,
      currencySymbol,
      activeBuild,
      isDemoMode,
      beginBriefingRequest,
    ],
  );

  const handleGenerateAiBriefingRef = useRef(handleGenerateAiBriefing);
  handleGenerateAiBriefingRef.current = handleGenerateAiBriefing;

  const fromCacheKey = fromSnapshot?.cacheKey ?? '';
  const toCacheKey = toSnapshot?.cacheKey ?? '';
  const hasJourneyReport = Boolean(journey);

  // Load cached AI briefing when pair changes — and auto-trigger once for newly synced uncached pairs.
  // Keyed on primitive pair identity rather than object references so background refreshToken or
  // liveMatches updates do not abort an in-flight briefing for the same pair or leave aiLoading stuck.
  useEffect(() => {
    let active = true;
    setAiError(null);
    if (!fromCacheKey || !toCacheKey || fromCacheKey === toCacheKey || !hasJourneyReport) {
      setAiBriefing(null);
      return;
    }
    const pairKey = `${fromCacheKey}::${toCacheKey}`;
    const cachedPromise = isDemoMode
      ? Promise.resolve<AiJourneyBriefingResult | null>(null)
      : getCachedJourneyBriefing(fromCacheKey, toCacheKey);
    void cachedPromise
      .then(async (cached) => {
        if (!active) return;
        const validCached = cached
          ? (await import('../utils/analystResponse')).parseJourneyBriefingResponse(cached)
          : null;
        if (!active) return;
        if (validCached) {
          const cachedProse = [
            validCached.headline,
            validCached.journeyArc,
            ...validCached.whatImproved,
            ...validCached.whatWorsened,
            ...validCached.thingsToNote,
            validCached.tacticalEvolution,
            validCached.governanceAndPromisesAudit,
            ...validCached.priorityNextActions,
          ]
            .filter(Boolean)
            .join('\n');
          const normalizedCitations = mergeAnalystCitations(
            validCached.sourceCitations,
            cachedProse,
          );
          const normalizedAccuracyWarnings = mergeFm27AccuracyWarnings(
            validCached.accuracyWarnings,
            cachedProse,
            { expectedCurrencySymbol: currencySymbol },
          );
          setAiBriefing({
            ...validCached,
            ...(normalizedCitations.length > 0 ? { sourceCitations: normalizedCitations } : {}),
            ...(normalizedAccuracyWarnings.length > 0
              ? { accuracyWarnings: normalizedAccuracyWarnings }
              : {}),
          });
          return;
        }
        setAiBriefing(null);
        if (!autoTriggeredPairsRef.current.has(pairKey) && !isDeviceOffline()) {
          autoTriggeredPairsRef.current.add(pairKey);
          void handleGenerateAiBriefingRef.current(true, true);
        }
      })
      .catch(() => {
        if (!active || !isMountedRef.current) return;
        setAiBriefing(null);
        setAiError('Could not load the cached Journey Briefing right now. Try again in a moment.');
      });
    return () => {
      active = false;
      cancelBriefingRequest();
      if (isMountedRef.current) {
        setAiLoading(false);
      }
    };
  }, [
    fromCacheKey,
    toCacheKey,
    hasJourneyReport,
    isDemoMode,
    currencySymbol,
    cancelBriefingRequest,
  ]);

  const reportSnapshotStorageFailure = (stage: string, operation: 'delete' | 'restore' | 'clear') =>
    reportWorkflowFailure({
      scope: 'save_history.storage',
      stage,
      message: `Save history ${stage} failed in browser storage`,
      event: {
        name: 'storage_write_failed',
        properties: { store: 'save_history', operation },
      },
    });

  const handleDeleteSnapshot = async (cacheKey: string) => {
    const removed = snapshots.find((point) => point.cacheKey === cacheKey);
    const ok = await deleteSaveHistoryPoint(cacheKey);
    await loadSnapshots();
    if (!ok) {
      reportSnapshotStorageFailure('delete_snapshot', 'delete');
      feedback.error('Could not delete that snapshot — storage is unavailable.');
      return;
    }
    onSnapshotHistoryMutated?.();
    captureEvent('journey_snapshot_deleted', {
      remaining_count: Math.max(0, snapshots.length - 1),
    });
    if (removed) {
      feedback.undo(`Snapshot from ${formatDisplayDate(removed.capturedAt)} deleted`, async () => {
        const restored = await putSaveHistoryPoint(removed);
        await loadSnapshots();
        if (!restored) {
          reportSnapshotStorageFailure('undo_restore_snapshot', 'restore');
          feedback.error('Could not restore that snapshot.');
          return;
        }
        onSnapshotHistoryMutated?.();
      });
    }
  };

  useEffect(() => {
    if (snapshots.length === 0) {
      cancelClearAllSnapshots({ restoreFocus: false, silent: true });
    }
  }, [snapshots.length, cancelClearAllSnapshots]);

  const handleClearAllSnapshots = async () => {
    if (!clearAllConfirm.armed) {
      clearAllConfirm.arm();
      return;
    }
    const removedCount = snapshots.length;
    const ok = await clearSaveHistoryPoints();
    if (!ok) {
      clearAllConfirm.cancel({ restoreFocus: false, silent: true });
      reportSnapshotStorageFailure('clear_snapshots', 'clear');
      feedback.error('Could not clear snapshot history — storage is unavailable.');
      return;
    }
    const clearedSummary =
      removedCount === 1
        ? 'Snapshot history cleared (1 snapshot)'
        : `Snapshot history cleared (${removedCount} snapshots)`;
    clearAllConfirm.complete(`${clearedSummary}.`);
    captureEvent('journey_snapshots_cleared', { cleared_count: removedCount });
    setAiBriefing(null);
    setAiError(null);
    onJourneyReportChange?.(null);
    onSnapshotHistoryMutated?.();
    await loadSnapshots();
    // Clears only SNAPSHOT_HISTORY_STORE; cached decoded saves and AI briefings in SAVE_CACHE_STORE remain intact.
    feedback.success(clearedSummary);
  };

  const statusLiveRegion = (
    <div {...clearAllConfirm.statusRegionProps} className="sr-only">
      {clearAllConfirm.statusMessage}
    </div>
  );

  if (loading) {
    return <JourneyPanelSkeleton />;
  }

  if (snapshots.length === 0) {
    return (
      <>
        {statusLiveRegion}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
            <History className="h-4 w-4 text-sky-400" />
            Save-to-Save Journey Report &amp; Progression Archive
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Every full <span className="font-mono text-emerald-400">.fm</span> save sync is stored
            locally on this device. Sync two different in-game dates to unlock the instant
            Save-to-Save Journey Report (trajectory chart, what improved/worsened, player stat
            deltas, and an on-demand AI Journey Briefing).
          </p>
          <EmptyStateActionButtons
            onRequestImport={onRequestImport}
            onTrySampleClub={onTrySampleClub}
            isLoadingSampleClub={isLoadingSampleClub}
            importVariant="upload"
            className="pt-1"
          />
        </div>
      </>
    );
  }

  const diff = journey?.baseDiff ?? null;

  // Compute SVG trajectory polyline
  const timelineSvg = (() => {
    const pts = journey?.timeline ?? [];
    if (pts.length < 2) return null;
    const vals = pts.map((p) => {
      if (timelineMetric === 'avgAbility') return p.avgAbility;
      if (timelineMetric === 'totalWagePw') return p.totalWagePw;
      if (timelineMetric === 'xgDiff') return p.xgDiff ?? 0;
      return p.leaguePosition ?? 10;
    });
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(0.1, maxV - minV);
    const includeYear = doesDateRangeSpanYears(pts.map((p) => p.inGameDate));
    const padX = 28;
    const padY = 18;

    const formatVal = (v: number) => {
      if (timelineMetric === 'avgAbility') return formatStarRating(v);
      if (timelineMetric === 'totalWagePw') return formatExactWeeklyWage(v, currencySymbol);
      if (timelineMetric === 'xgDiff') return `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
      return `#${Math.round(v)}`;
    };

    const firstVal = vals[0];
    const lastVal = vals[vals.length - 1];
    const netDelta = lastVal - firstVal;
    const netDeltaLabel = (() => {
      if (timelineMetric === 'avgAbility') {
        return formatStarRating(netDelta, { signed: true });
      }
      if (timelineMetric === 'totalWagePw') {
        return formatSignedWeeklyWageDelta(netDelta, currencySymbol);
      }
      if (timelineMetric === 'xgDiff') {
        return `${netDelta >= 0 ? '+' : ''}${netDelta.toFixed(2)} xGD`;
      }
      const placesClimbed = Math.round(firstVal - lastVal);
      if (placesClimbed === 0) return 'Unchanged';
      return placesClimbed > 0 ? `+${placesClimbed} places` : `${placesClimbed} places`;
    })();
    const netIsGood =
      timelineMetric === 'leaguePosition'
        ? firstVal - lastVal >= 0
        : timelineMetric === 'totalWagePw'
          ? netDelta <= 0
          : netDelta >= 0;

    const metricSubtitle =
      timelineMetric === 'avgAbility'
        ? 'Mean Current Ability (★) across tracked squad'
        : timelineMetric === 'totalWagePw'
          ? `Basic weekly playing-squad contracts (${currencySymbol}/wk — excludes staff & club commitments)`
          : timelineMetric === 'xgDiff'
            ? 'Competitive xG Differential (League + Cup ONLY — excludes friendlies)'
            : 'League table standing (higher line = better table rank)';

    return (
      <div className="surface-recessed rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
          <div className="space-y-0.5">
            <div className="inline-flex flex-wrap items-center gap-1.5 font-semibold text-slate-200">
              <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
              <span>Career Journey Trajectory ({pts.length} saves)</span>
              {journey && (
                <StatusBadge tone="neutral" className="font-mono">
                  {journey.sameSeason
                    ? journey.toSeason
                    : `${journey.fromSeason} → ${journey.toSeason}`}
                </StatusBadge>
              )}
              <StatusBadge
                tone={netIsGood ? 'positive' : 'critical'}
                className="font-mono font-bold"
              >
                {formatVal(firstVal)} → {formatVal(lastVal)} ({netDeltaLabel})
              </StatusBadge>
            </div>
            <div className="type-meta text-slate-400">{metricSubtitle}</div>
          </div>
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 type-meta">
            {(
              [
                { id: 'avgAbility', label: 'Avg Stars ★' },
                { id: 'totalWagePw', label: 'Player Wages' },
                { id: 'xgDiff', label: 'Comp xG' },
                { id: 'leaguePosition', label: 'League Pos' },
              ] as const
            ).map((m) => (
              <ToggleButton
                key={m.id}
                pressed={timelineMetric === m.id}
                onClick={() => {
                  if (timelineMetric !== m.id) {
                    setTimelineMetric(m.id);
                    captureEvent('journey_timeline_metric_changed', { metric: m.id });
                  }
                }}
                className={`min-h-[44px] desktop-shell:min-h-[28px] px-3 sm:px-2 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  timelineMetric === m.id
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {m.label}
              </ToggleButton>
            ))}
          </div>
        </div>
        <ResponsiveChartFrame fallbackWidth={480} minWidth={240} height={110}>
          {({ width, height }) => {
            const plotW = width - padX * 2;
            const plotH = height - padY * 2;
            const coords = pts.map((pt, idx) => {
              const v = vals[idx];
              const norm = (v - minV) / span;
              // Invert Y for leaguePosition (#1 is highest!)
              const yFrac = timelineMetric === 'leaguePosition' ? 1 - norm : norm;
              return {
                x: padX + (idx / Math.max(1, pts.length - 1)) * plotW,
                y: padY + plotH - yFrac * plotH,
                pt,
                v,
              };
            });

            return (
              <svg
                width={width}
                height={height}
                viewBox={`0 0 ${width} ${height}`}
                className="block w-full select-none"
                role="img"
                aria-label="Career journey trajectory chart"
              >
                {[0, 0.5, 1].map((frac) => {
                  const gy = padY + plotH * frac;
                  return (
                    <line
                      key={frac}
                      x1={padX}
                      y1={gy}
                      x2={width - padX}
                      y2={gy}
                      stroke="rgba(51, 65, 85, 0.45)"
                      strokeDasharray="3 3"
                      strokeWidth={0.75}
                    />
                  );
                })}
                <polyline
                  fill="none"
                  stroke="#10b981"
                  strokeWidth={2.4}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')}
                />
                {coords.map((c, idx) => (
                  <g key={`${c.pt.cacheKey}-${idx}`}>
                    <circle
                      cx={c.x}
                      cy={c.y}
                      r={4.5}
                      fill="#10b981"
                      stroke="#0f172a"
                      strokeWidth={1.4}
                    />
                    {(idx === 0 || idx === coords.length - 1 || coords.length <= 5) && (
                      <text
                        x={c.x}
                        y={Math.max(11, c.y - 8)}
                        textAnchor={
                          idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'
                        }
                        className="fill-emerald-300 type-meta font-mono tabular-nums font-semibold"
                      >
                        {formatVal(c.v)}
                      </text>
                    )}
                    <text
                      x={c.x}
                      y={height - 3}
                      textAnchor={
                        idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'
                      }
                      className="fill-slate-400 type-meta font-mono"
                    >
                      {formatShortChartDate(c.pt.inGameDate, includeYear)}
                    </text>
                  </g>
                ))}
              </svg>
            );
          }}
        </ResponsiveChartFrame>
        {pts.length === 2 && (
          <div className="type-meta text-slate-400">
            2 save checkpoints tracked so far — import future dates to build a multi-month trend
            curve.
          </div>
        )}
      </div>
    );
  })();

  return (
    <>
      {statusLiveRegion}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <SectionHeading
              level={2}
              scale="section"
              className="text-white flex items-center gap-2"
            >
              <Database className="h-4 w-4 text-sky-400" />
              Save-to-Save Deep Journey Report
            </SectionHeading>
            <p className="type-body text-slate-400 mt-0.5">
              {snapshots.length} cached save snapshot{snapshots.length === 1 ? '' : 's'} — instant
              trajectory breakdown plus on-demand AI Journey Briefing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full desktop-shell:shrink-0">
            <button
              ref={clearAllConfirm.triggerRef}
              type="button"
              onClick={() => void handleClearAllSnapshots()}
              className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors shrink-0 whitespace-nowrap cursor-pointer ${
                clearAllConfirm.armed
                  ? 'border-rose-500/60 bg-rose-950/80 text-rose-200 hover:bg-rose-900/80'
                  : 'border-slate-700 bg-slate-900/95 text-slate-300 hover:border-rose-500/40 hover:text-rose-300'
              }`}
            >
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
              {clearAllConfirm.armed ? 'Tap Again to Clear All' : 'Clear Snapshots'}
            </button>
            {clearAllConfirm.armed && (
              <button
                type="button"
                onClick={() => clearAllConfirm.cancel({ restoreFocus: true })}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors shrink-0 whitespace-nowrap cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>
        </div>

        {snapshots.length === 1 && (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 surface-recessed rounded-lg px-3 py-3 text-xs">
            <div className="min-w-0">
              <div className="font-mono font-semibold text-sky-300">
                1 snapshot stored: {snapshots[0].inGameDate} · {snapshots[0].clubName}
              </div>
              <div className="type-meta text-slate-400">
                {snapshots[0].players.length} players cached — sync a newer save date to compare, or
                remove this snapshot to start fresh.
              </div>
            </div>
            <button
              type="button"
              title="Delete stored snapshot"
              onClick={() => void handleDeleteSnapshot(snapshots[0].cacheKey)}
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-rose-500/40 hover:text-rose-300 transition shrink-0 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove Snapshot
            </button>
          </div>
        )}

        {snapshots.length >= 2 && (
          <>
            {/* Snapshot selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="type-label text-slate-400">Baseline Save (From)</span>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Baseline snapshot"
                    value={fromKey}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      setFromKey(nextKey);
                      captureEvent('journey_snapshot_pair_changed', {
                        selector: 'from',
                        snapshot_count: snapshots.length,
                      });
                    }}
                    className="w-full min-h-[44px] desktop-shell:min-h-[40px] rounded-lg border border-slate-700 bg-slate-900/95 px-3 py-2 text-base sm:text-xs text-slate-100"
                  >
                    {snapshots.map((s) => {
                      const seasonTag = s.seasonLabel || deriveFootballSeasonLabel(s.inGameDate);
                      return (
                        <option key={s.cacheKey} value={s.cacheKey}>
                          {s.inGameDate} ({seasonTag}) · {s.clubName} ({s.players.length} players)
                        </option>
                      );
                    })}
                  </select>
                  {fromSnapshot && (
                    <button
                      type="button"
                      aria-label="Delete baseline snapshot"
                      title="Delete baseline snapshot"
                      onClick={() => void handleDeleteSnapshot(fromSnapshot.cacheKey)}
                      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[40px] desktop-shell:min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900/95 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 transition shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </label>

              <label className="block space-y-1">
                <span className="type-label text-slate-400">Current Save (To)</span>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Comparison snapshot"
                    value={toKey}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      setToKey(nextKey);
                      captureEvent('journey_snapshot_pair_changed', {
                        selector: 'to',
                        snapshot_count: snapshots.length,
                      });
                    }}
                    className="w-full min-h-[44px] desktop-shell:min-h-[40px] rounded-lg border border-slate-700 bg-slate-900/95 px-3 py-2 text-base sm:text-xs text-slate-100"
                  >
                    {snapshots.map((s) => {
                      const seasonTag = s.seasonLabel || deriveFootballSeasonLabel(s.inGameDate);
                      return (
                        <option key={s.cacheKey} value={s.cacheKey}>
                          {s.inGameDate} ({seasonTag}) · {s.clubName} ({s.players.length} players)
                        </option>
                      );
                    })}
                  </select>
                  {toSnapshot && (
                    <button
                      type="button"
                      aria-label="Delete comparison snapshot"
                      title="Delete comparison snapshot"
                      onClick={() => void handleDeleteSnapshot(toSnapshot.cacheKey)}
                      className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[40px] desktop-shell:min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900/95 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 transition shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </label>
            </div>

            {!journey || !diff ? (
              <div className="surface-strip p-3 text-xs text-slate-400">
                Select two different saves above to generate the full Journey Report.
              </div>
            ) : (
              <div className="space-y-4">
                {/* KPI Deltas Strip (Zero raw CA/PA — Star Rating ★ only) */}
                <div className="surface-recessed rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80 text-xs">
                  <div className="p-3 min-w-0">
                    <div className="type-label text-slate-400">Squad Size</div>
                    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 font-mono tabular-nums">
                      <span className="type-kpi-value text-white truncate">
                        {diff.kpiDeltas.toSquadCount}
                      </span>
                      <span
                        className={
                          diff.kpiDeltas.squadCountDelta > 0
                            ? 'text-emerald-400'
                            : diff.kpiDeltas.squadCountDelta < 0
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }
                      >
                        {diff.kpiDeltas.squadCountDelta >= 0 ? '+' : ''}
                        {diff.kpiDeltas.squadCountDelta}
                      </span>
                    </div>
                  </div>

                  <div className="p-3 min-w-0">
                    <div className="type-label text-slate-400">Avg Squad Rating (★)</div>
                    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 font-mono tabular-nums">
                      <span className="type-kpi-value text-white truncate">
                        {formatStarRating(diff.kpiDeltas.toAvgAbility)}
                      </span>
                      <span
                        className={
                          diff.kpiDeltas.avgAbilityDelta > 0
                            ? 'text-emerald-400'
                            : diff.kpiDeltas.avgAbilityDelta < 0
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }
                      >
                        {formatStarRating(diff.kpiDeltas.avgAbilityDelta, { signed: true })}
                      </span>
                    </div>
                  </div>

                  <div className="p-3 min-w-0">
                    <div className="type-label text-slate-400">Player Wages (Basic)</div>
                    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 font-mono tabular-nums">
                      <span
                        className="type-kpi-value text-white truncate"
                        title={formatExactWeeklyWage(diff.kpiDeltas.toTotalWagePw, currencySymbol)}
                      >
                        {formatExactWeeklyWage(diff.kpiDeltas.toTotalWagePw, currencySymbol)}
                      </span>
                      <span
                        className={
                          diff.kpiDeltas.totalWageDeltaPw <= 0
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }
                      >
                        {formatSignedWeeklyWageDelta(
                          diff.kpiDeltas.totalWageDeltaPw,
                          currencySymbol,
                        )}
                      </span>
                    </div>
                    {typeof diff.kpiDeltas.toClubWagePayrollWeekly === 'number' &&
                      diff.kpiDeltas.toClubWagePayrollWeekly > 0 && (
                        <div
                          className="mt-0.5 type-meta font-mono text-slate-400 tabular-nums truncate"
                          title={`Player Wage Bill: ${formatExactWeeklyWage(diff.kpiDeltas.toClubWagePayrollWeekly, currencySymbol)}${
                            typeof diff.kpiDeltas.toWageBudgetWeekly === 'number' &&
                            diff.kpiDeltas.toWageBudgetWeekly > 0
                              ? ` / ${formatExactWeeklyWage(diff.kpiDeltas.toWageBudgetWeekly, currencySymbol)}`
                              : ''
                          }`}
                        >
                          Player Wage Bill:{' '}
                          {formatCompactWeeklyWage(
                            diff.kpiDeltas.toClubWagePayrollWeekly,
                            currencySymbol,
                          )}
                          {typeof diff.kpiDeltas.toWageBudgetWeekly === 'number' &&
                          diff.kpiDeltas.toWageBudgetWeekly > 0
                            ? ` / ${formatCompactWeeklyWage(diff.kpiDeltas.toWageBudgetWeekly, currencySymbol)}`
                            : ''}
                        </div>
                      )}
                    {typeof diff.kpiDeltas.toWageMissingCount === 'number' &&
                      diff.kpiDeltas.toWageMissingCount > 0 && (
                        <div className="mt-0.5 type-meta font-mono text-slate-400 tabular-nums">
                          Known wages only — {diff.kpiDeltas.toWageMissingCount} of{' '}
                          {diff.kpiDeltas.toSquadCount} players have no decoded weekly wage
                        </div>
                      )}
                  </div>

                  <div className="p-3 min-w-0">
                    <div className="type-label text-slate-400">Balance / Table</div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-2 font-mono tabular-nums">
                      <span
                        className="type-kpi-value text-white truncate"
                        title={diff.kpiDeltas.toBalance || undefined}
                      >
                        {diff.kpiDeltas.toBalance || MISSING_VALUE}
                      </span>
                      {diff.kpiDeltas.toLeaguePosition != null && (
                        <span className="type-kpi-value text-sky-400">
                          #{diff.kpiDeltas.toLeaguePosition}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Season & Competition Scope Split (League vs Cup vs Friendlies — never mixed!) */}
                {journey.competitionComparison.to && (
                  <div className="surface-recessed rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 type-meta">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-100">
                          {journey.toSeason} Competition Breakdown
                        </span>
                        <StatusBadge tone="positive" className="font-mono">
                          Competitive: {journey.competitionComparison.to.competitive.played} GP
                          {journey.competitionComparison.to.competitive.xgDiff !== null
                            ? ` · xGD ${journey.competitionComparison.to.competitive.xgDiff >= 0 ? '+' : ''}${journey.competitionComparison.to.competitive.xgDiff.toFixed(2)}`
                            : ''}
                        </StatusBadge>
                      </div>
                      <span className="font-mono type-meta text-slate-400">
                        {journey.sameSeason
                          ? `Same Season (${journey.toSeason})`
                          : `Cross-Season (${journey.fromSeason} → ${journey.toSeason})`}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      {(
                        [
                          {
                            label: 'League',
                            isLeague: true,
                            rec: journey.competitionComparison.to.league,
                            prev: journey.sameSeason
                              ? (journey.competitionComparison.from?.league ?? null)
                              : null,
                            tone: 'text-emerald-300 border-emerald-500/30 bg-emerald-950/15',
                            subtitle: 'Counts toward table & competitive xG',
                          },
                          {
                            label: 'Cup',
                            isLeague: false,
                            rec: journey.competitionComparison.to.cup,
                            prev: journey.sameSeason
                              ? (journey.competitionComparison.from?.cup ?? null)
                              : null,
                            tone: 'text-sky-300 border-sky-500/30 bg-sky-950/15',
                            subtitle: 'Knockout ties · 0 league pts · in comp xG',
                          },
                          {
                            label: 'Friendlies',
                            isLeague: false,
                            rec: journey.competitionComparison.to.friendly,
                            prev: journey.sameSeason
                              ? (journey.competitionComparison.from?.friendly ?? null)
                              : null,
                            tone: 'text-amber-300 border-amber-500/25 bg-amber-950/10',
                            subtitle: 'Excluded from competitive xG & form',
                          },
                        ] as const
                      ).map((bucket) => {
                        const ppg =
                          bucket.isLeague && bucket.rec.played > 0
                            ? (bucket.rec.points / bucket.rec.played).toFixed(2)
                            : null;
                        const winPct =
                          bucket.rec.played > 0
                            ? Math.round((bucket.rec.won / bucket.rec.played) * 100)
                            : null;
                        const gd = bucket.rec.goalsFor - bucket.rec.goalsAgainst;
                        const gpDelta =
                          bucket.prev != null ? bucket.rec.played - bucket.prev.played : null;
                        return (
                          <div
                            key={bucket.label}
                            className={`rounded-lg border px-3 py-3 space-y-1 ${bucket.tone}`}
                          >
                            <div className="flex items-center justify-between type-label">
                              <span>{bucket.label}</span>
                              <span className="font-mono">
                                {bucket.rec.played} GP
                                {gpDelta != null && gpDelta > 0 ? ` (+${gpDelta})` : ''}
                              </span>
                            </div>
                            {bucket.rec.played === 0 ? (
                              <div className="type-meta text-slate-400 py-0.5">
                                No matches recorded yet
                              </div>
                            ) : (
                              <div className="space-y-1 font-mono tabular-nums type-meta">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="text-white font-bold">
                                    {bucket.rec.won}W-{bucket.rec.drawn}D-{bucket.rec.lost}L
                                  </span>
                                  <span className="type-meta text-slate-300">
                                    {bucket.rec.goalsFor}:{bucket.rec.goalsAgainst} (
                                    {gd >= 0 ? '+' : ''}
                                    {gd})
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-1 type-meta text-slate-300">
                                  <span>
                                    {bucket.isLeague
                                      ? `${bucket.rec.points} Pts · ${ppg} PPG · ${winPct}% Win`
                                      : `${winPct}% Win`}
                                  </span>
                                  <span>
                                    {bucket.rec.xgFor !== null && bucket.rec.xgAgainst !== null
                                      ? `xG ${bucket.rec.xgFor.toFixed(2)}–${bucket.rec.xgAgainst.toFixed(2)} (${
                                          (bucket.rec.xgDiff ?? 0) >= 0 ? '+' : ''
                                        }${(bucket.rec.xgDiff ?? 0).toFixed(2)})`
                                      : 'No xG data'}
                                  </span>
                                </div>
                              </div>
                            )}
                            <div className="type-meta text-slate-400 pt-0.5">{bucket.subtitle}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* At-a-Glance Journey Change Summary Strip */}
                <InlineMetricStrip
                  ariaLabel="Journey change summary"
                  size="summary"
                  items={[
                    {
                      id: 'improved',
                      label: 'Improved',
                      value: `${journey.improved.length} signal${journey.improved.length === 1 ? '' : 's'}`,
                      valueClassName: 'text-emerald-300',
                    },
                    {
                      id: 'worsened',
                      label: 'Worsened',
                      value: `${journey.worsened.length} watchpoint${journey.worsened.length === 1 ? '' : 's'}`,
                      valueClassName: 'text-rose-300',
                    },
                    {
                      id: 'stat-movers',
                      label: 'Stat Movers',
                      value: `${journey.playerStatDeltas.length} player${journey.playerStatDeltas.length === 1 ? '' : 's'}`,
                      valueClassName: 'text-sky-300',
                    },
                    {
                      id: 'roster-turnover',
                      label: 'Roster Turnover',
                      value: `+${diff.newgens.length} in · -${diff.departed.length} out`,
                    },
                  ]}
                />

                {/* Reopened Dismissed Targets Callout (R602) */}
                {reopenedTargetsReport && (
                  <section
                    aria-label="Reopened Targets"
                    className="surface-elevated border-emerald-500/35 rounded-xl p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SectionHeading
                        level={3}
                        scale="card"
                        className="text-white flex items-center gap-2"
                      >
                        <History className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                        <span>Reopened Targets ({reopenedTargetsReport.items.length})</span>
                      </SectionHeading>
                      <span className="type-meta font-mono tabular-nums text-slate-300">
                        {formatDisplayDate(journey.fromDate)} → {formatDisplayDate(journey.toDate)}
                      </span>
                    </div>
                    {reopenedTargetsReport.items.length > 0 && (
                      <div className="divide-y divide-slate-800">
                        {reopenedTargetsReport.items.map((item) => (
                          <div
                            key={item.uid}
                            className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="text-xs font-semibold text-white">
                                {item.name}
                                {item.currentClub ? ` · ${item.currentClub}` : ''}
                              </span>
                              <StatusBadge tone="critical">
                                Dismissed · {AGENT_QUOTE_DISMISS_REASON_LABELS[item.dismissReason]}
                              </StatusBadge>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.triggers.slice(0, 2).map((trigger) => (
                                <StatusBadge
                                  key={trigger.kind}
                                  tone={trigger.tone}
                                  className="tabular-nums"
                                >
                                  {trigger.label}
                                </StatusBadge>
                              ))}
                              <button
                                type="button"
                                aria-label={`Restore ${item.name}`}
                                onClick={() => handleRestoreReopenedTarget(item)}
                                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-emerald-500/45 bg-emerald-500/15 px-2 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                              >
                                Restore
                              </button>
                              <button
                                type="button"
                                aria-label={`Keep ${item.name} hidden`}
                                onClick={() => handleKeepReopenedTargetHidden(item)}
                                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-slate-700 bg-slate-900/70 px-2 py-1 text-xs font-semibold text-slate-200 hover:border-slate-500 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                              >
                                Keep Hidden
                              </button>
                              {onOpenShortlist && (
                                <button
                                  type="button"
                                  onClick={onOpenShortlist}
                                  className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center rounded-lg border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/20 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                                >
                                  Open Shortlist
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {reopenedTargetsReport.signedIntoSquad.length > 0 && (
                      <p className="type-meta text-emerald-300">
                        Signed into squad since baseline:{' '}
                        {reopenedTargetsReport.signedIntoSquad.map((s) => s.name).join(', ')}
                      </p>
                    )}
                  </section>
                )}

                {/* Trajectory Chart */}
                {timelineSvg}

                {/* AI Career Journey Narrative Box */}
                <div className="surface-recessed rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="heading-card text-white flex flex-wrap items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                        AI Career Journey Narrative ({formatDisplayDate(journey.fromDate)} →{' '}
                        {formatDisplayDate(journey.toDate)})
                      </div>
                      <p className="type-body text-slate-400">
                        Deep scouting, tactical &amp; governance review separating League, Cup &amp;
                        Friendlies — cached locally.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <PrimaryButton
                        size="sm"
                        disabled={aiLoading}
                        onClick={() => void handleGenerateAiBriefing(Boolean(aiBriefing), false)}
                        className="desktop-shell:min-h-[38px] whitespace-nowrap"
                      >
                        {aiLoading ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />{' '}
                            Generating...
                          </>
                        ) : aiBriefing ? (
                          <>
                            <RefreshCw className="h-3.5 w-3.5" /> Refresh Briefing
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-3.5 w-3.5" /> Generate AI Briefing
                          </>
                        )}
                      </PrimaryButton>
                      {onAskAnalyst && (
                        <button
                          type="button"
                          onClick={() => {
                            captureEvent('journey_analyst_handoff', { kind: 'journey_summary' });
                            onAskAnalyst(
                              `Review my Save-to-Save Career Journey (${formatDisplayDate(journey.fromDate)} -> ${formatDisplayDate(journey.toDate)}, ${journey.toSeason}). Separate League, Cup, and Friendlies clearly — what improved, what worsened, which players stepped up or dropped off, and what should we adjust next?`,
                            );
                          }}
                          className="min-h-[44px] desktop-shell:min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 text-xs font-semibold text-sky-200 transition-colors whitespace-nowrap"
                        >
                          <MessageSquare className="h-3.5 w-3.5" /> Discuss in Analyst
                        </button>
                      )}
                    </div>
                  </div>

                  {aiError && (
                    <InlineAiErrorBanner
                      message={aiError}
                      onRetry={() => void handleGenerateAiBriefing(true, false)}
                      retryDisabled={aiLoading}
                      onDismiss={() => setAiError(null)}
                    />
                  )}

                  {aiBriefing && (
                    <div className="space-y-3 pt-2 border-t border-slate-800 text-xs">
                      {aiBriefing.accuracyWarnings && aiBriefing.accuracyWarnings.length > 0 && (
                        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 type-meta text-amber-800 dark:text-amber-300 flex items-center gap-2">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 break-words">
                            Notice: {aiBriefing.accuracyWarnings.join(' · ')}
                          </span>
                        </div>
                      )}
                      <div>
                        <div className="text-sm font-bold text-emerald-300">
                          <AnalystInlineMarkdown text={aiBriefing.headline} inheritTone />
                        </div>
                        <p className="mt-1 text-slate-200 leading-relaxed">
                          <AnalystInlineMarkdown text={aiBriefing.journeyArc} inheritTone />
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="surface-strip p-3 space-y-1">
                          <div className="type-label text-emerald-400">What Improved</div>
                          <ul className="space-y-1 text-slate-200 list-disc pl-4">
                            {aiBriefing.whatImproved.map((item, idx) => (
                              <li key={idx}>
                                <AnalystInlineMarkdown text={item} inheritTone />
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="surface-strip p-3 space-y-1">
                          <div className="type-label text-rose-400">What Worsened</div>
                          <ul className="space-y-1 text-slate-200 list-disc pl-4">
                            {aiBriefing.whatWorsened.map((item, idx) => (
                              <li key={idx}>
                                <AnalystInlineMarkdown text={item} inheritTone />
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="surface-strip p-3 space-y-1">
                          <div className="type-label text-amber-300">Things To Note</div>
                          <ul className="space-y-1 text-slate-200 list-disc pl-4">
                            {aiBriefing.thingsToNote.map((item, idx) => (
                              <li key={idx}>
                                <AnalystInlineMarkdown text={item} inheritTone />
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 type-meta">
                        <div className="surface-strip p-3">
                          <div className="type-label text-sky-400 mb-1">Tactical Evolution</div>
                          <p className="text-slate-200 leading-relaxed">
                            <AnalystInlineMarkdown
                              text={aiBriefing.tacticalEvolution}
                              inheritTone
                            />
                          </p>
                        </div>
                        <div className="surface-strip p-3">
                          <div className="type-label text-amber-300 mb-1">
                            Governance &amp; Promises Audit
                          </div>
                          <p className="text-slate-200 leading-relaxed">
                            <AnalystInlineMarkdown
                              text={aiBriefing.governanceAndPromisesAudit}
                              inheritTone
                            />
                          </p>
                        </div>
                      </div>

                      {aiBriefing.priorityNextActions.length > 0 && (
                        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1">
                          <div className="type-label text-emerald-300">Priority Next Actions</div>
                          <ol className="list-decimal pl-4 space-y-1 text-slate-200">
                            {aiBriefing.priorityNextActions.map((act, idx) => (
                              <li key={idx}>
                                <AnalystInlineMarkdown text={act} inheritTone />
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {(() => {
                        const briefingCitations = normalizeAnalystCitations(
                          aiBriefing.sourceCitations,
                        );
                        if (briefingCitations.length === 0) return null;
                        return (
                          <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 type-label text-slate-400">
                              <BookOpen
                                className="h-3.5 w-3.5 shrink-0 text-emerald-400"
                                aria-hidden="true"
                              />
                              Grounded in
                            </span>
                            {briefingCitations.map((citation) => (
                              <span
                                key={citation}
                                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 type-meta text-slate-300"
                              >
                                {citation}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {/* Filterable Journey Category Tabs */}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      {
                        id: 'summary',
                        label: `Improved / Worsened (${journey.improved.length + journey.worsened.length})`,
                        icon: TrendingUp,
                      },
                      {
                        id: 'stats',
                        label: `Match Stat Deltas (${journey.playerStatDeltas.length})`,
                        icon: Sparkles,
                      },
                      {
                        id: 'risers',
                        label: `Star Risers (${diff.risers.length})`,
                        icon: ArrowUpRight,
                      },
                      {
                        id: 'fallers',
                        label: `Star Fallers (${diff.fallers.length})`,
                        icon: ArrowDownRight,
                      },
                      {
                        id: 'contracts',
                        label: `Contracts (${diff.contractChanges.length})`,
                        icon: FileSignature,
                      },
                      {
                        id: 'arrivals',
                        label: `Arrivals (${diff.newgens.length})`,
                        icon: Sparkles,
                      },
                      {
                        id: 'departed',
                        label: `Former Players (${diff.formerPlayers.length})`,
                        icon: UserMinus,
                      },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.id;
                    return (
                      <ToggleButton
                        key={tab.id}
                        pressed={active}
                        onClick={() => {
                          if (activeTab !== tab.id) {
                            setActiveTab(tab.id);
                            captureEvent('journey_diff_tab_changed', { tab: tab.id });
                          }
                        }}
                        className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                            : 'bg-slate-900/70 text-slate-400 border border-slate-800 hover:text-slate-200'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        {tab.label}
                      </ToggleButton>
                    );
                  })}
                </div>

                {/* Active Tab Content */}
                {activeTab === 'summary' ? (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="surface-recessed rounded-xl p-3 space-y-2">
                      <div className="type-label text-emerald-400">
                        Improved ({journey.improved.length})
                      </div>
                      {journey.improved.length === 0 ? (
                        <p className="text-slate-400">
                          No major upward shifts between these two saves.
                        </p>
                      ) : (
                        journey.improved.map((item, idx) => (
                          <div
                            key={idx}
                            className="space-y-0.5 border-t border-slate-800/70 pt-2 first:border-t-0 first:pt-0"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-white">{item.title}</span>
                              {item.deltaLabel && (
                                <span className="font-mono type-meta text-emerald-400 shrink-0">
                                  {item.deltaLabel}
                                </span>
                              )}
                            </div>
                            <p className="type-body text-slate-400">{item.detail}</p>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="surface-recessed rounded-xl p-3 space-y-2">
                      <div className="type-label text-rose-400">
                        Worsened ({journey.worsened.length})
                      </div>
                      {journey.worsened.length === 0 ? (
                        <p className="text-slate-400">No downward regressions detected.</p>
                      ) : (
                        journey.worsened.map((item, idx) => (
                          <div
                            key={idx}
                            className="space-y-0.5 border-t border-slate-800/70 pt-2 first:border-t-0 first:pt-0"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-white">{item.title}</span>
                              {item.deltaLabel && (
                                <span className="font-mono type-meta text-rose-400 shrink-0">
                                  {item.deltaLabel}
                                </span>
                              )}
                            </div>
                            <p className="type-body text-slate-400">{item.detail}</p>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="surface-recessed rounded-xl p-3 space-y-2">
                      <div className="type-label text-amber-300">
                        Things To Note ({journey.thingsToNote.length})
                      </div>
                      {journey.thingsToNote.length === 0 ? (
                        <p className="text-slate-400">No structural or governance alerts.</p>
                      ) : (
                        journey.thingsToNote.map((item, idx) => (
                          <div
                            key={idx}
                            className="space-y-0.5 border-t border-slate-800/70 pt-2 first:border-t-0 first:pt-0"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-white">{item.title}</span>
                              {item.deltaLabel && (
                                <span className="font-mono type-meta text-amber-300 shrink-0">
                                  {item.deltaLabel}
                                </span>
                              )}
                            </div>
                            <p className="type-body text-slate-400">{item.detail}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="surface-recessed rounded-xl divide-y divide-slate-800/70 max-h-64 overflow-y-auto text-xs">
                    {activeTab === 'stats' &&
                      (journey.playerStatDeltas.length === 0 ? (
                        <div className="p-4 text-slate-400">
                          No match-stat changes recorded between {formatDisplayDate(diff.fromDate)}{' '}
                          and {formatDisplayDate(diff.toDate)}.
                        </div>
                      ) : (
                        journey.playerStatDeltas.map((p) => (
                          <div
                            key={p.uid}
                            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-white">{p.name}</span>
                              <span className="ml-2 text-slate-400">{p.position}</span>
                            </div>
                            <div className="flex items-center gap-3 font-mono type-meta tabular-nums">
                              {p.minutesDelta !== 0 && (
                                <span className="text-slate-300">
                                  {p.minutesDelta > 0 ? '+' : ''}
                                  {p.minutesDelta}m
                                </span>
                              )}
                              {p.goalsDelta !== 0 && (
                                <span className="text-emerald-400">
                                  {p.goalsDelta > 0 ? '+' : ''}
                                  {p.goalsDelta}G
                                </span>
                              )}
                              {p.assistsDelta !== 0 && (
                                <span className="text-sky-300">
                                  {p.assistsDelta > 0 ? '+' : ''}
                                  {p.assistsDelta}A
                                </span>
                              )}
                              {p.ratingDelta != null && Math.abs(p.ratingDelta) >= 0.05 && (
                                <span
                                  className={
                                    p.ratingDelta > 0 ? 'text-emerald-300' : 'text-rose-400'
                                  }
                                >
                                  {p.ratingDelta > 0 ? '+' : ''}
                                  {p.ratingDelta.toFixed(2)} rt
                                </span>
                              )}
                            </div>
                          </div>
                        ))
                      ))}

                    {activeTab === 'risers' &&
                      (diff.risers.length === 0 ? (
                        <div className="p-4 text-slate-400">
                          No star-rating risers detected between {formatDisplayDate(diff.fromDate)}{' '}
                          and {formatDisplayDate(diff.toDate)}.
                        </div>
                      ) : (
                        diff.risers.map((p) => (
                          <div
                            key={p.uid}
                            className="flex items-center justify-between gap-2 px-4 py-3"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-white">{p.name}</span>
                              <span className="ml-2 text-slate-400">
                                {p.position} · Age {formatAge(p.age)}
                              </span>
                            </div>
                            <div className="font-mono text-emerald-400 shrink-0 tabular-nums">
                              +{p.abilityDelta.toFixed(1)}★
                              {p.potentialDelta !== 0 && (
                                <span className="ml-2 text-sky-300">
                                  Pot {p.potentialDelta > 0 ? '+' : ''}
                                  {p.potentialDelta.toFixed(1)}★
                                </span>
                              )}
                            </div>
                          </div>
                        ))
                      ))}

                    {activeTab === 'fallers' &&
                      (diff.fallers.length === 0 ? (
                        <div className="p-4 text-slate-400">
                          No star-rating declines detected between{' '}
                          {formatDisplayDate(diff.fromDate)} and {formatDisplayDate(diff.toDate)}.
                        </div>
                      ) : (
                        diff.fallers.map((p) => (
                          <div
                            key={p.uid}
                            className="flex items-center justify-between gap-2 px-4 py-3"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-white">{p.name}</span>
                              <span className="ml-2 text-slate-400">
                                {p.position} · Age {formatAge(p.age)}
                              </span>
                            </div>
                            <div className="font-mono text-rose-400 shrink-0 tabular-nums">
                              {p.abilityDelta.toFixed(1)}★
                            </div>
                          </div>
                        ))
                      ))}

                    {activeTab === 'contracts' &&
                      (diff.contractChanges.length === 0 ? (
                        <div className="p-4 text-slate-400">
                          No contract expiry or wage changes detected.
                        </div>
                      ) : (
                        diff.contractChanges.map((c) => (
                          <div
                            key={c.uid}
                            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-4 py-3"
                          >
                            <div>
                              <span className="font-semibold text-white">{c.name}</span>
                              <span className="ml-2 text-slate-400">{c.position}</span>
                            </div>
                            <div className="font-mono type-meta text-slate-300 tabular-nums">
                              {c.previousExpires !== c.currentExpires && (
                                <span className="mr-3 text-sky-300">
                                  Exp: {c.previousExpires} → {c.currentExpires}
                                </span>
                              )}
                              {c.wageDeltaPw !== 0 && (
                                <span
                                  className={
                                    c.wageDeltaPw > 0 ? 'text-amber-300' : 'text-emerald-400'
                                  }
                                >
                                  {formatExactWeeklyWage(c.previousWagePw, currencySymbol)} →{' '}
                                  {formatExactWeeklyWage(c.currentWagePw, currencySymbol)}
                                </span>
                              )}
                            </div>
                          </div>
                        ))
                      ))}

                    {activeTab === 'arrivals' &&
                      (diff.newgens.length === 0 ? (
                        <div className="p-4 text-slate-400">
                          No new arrivals or youth intake players detected.
                        </div>
                      ) : (
                        diff.newgens.map((p) => (
                          <div
                            key={p.uid}
                            className="flex items-center justify-between gap-2 px-4 py-3"
                          >
                            <div>
                              <span className="font-semibold text-white">{p.name}</span>
                              <span className="ml-2 text-slate-400">
                                {p.position} · Age {formatAge(p.age)}
                              </span>
                            </div>
                            <span className="font-mono type-meta text-emerald-300">
                              New Arrival
                              {p.abilityDelta > 0 ? ` · +${p.abilityDelta.toFixed(1)}★` : ''}
                            </span>
                          </div>
                        ))
                      ))}

                    {activeTab === 'departed' &&
                      (diff.formerPlayers.length === 0 ? (
                        <div className="p-3 sm:p-4 text-slate-400">
                          No squad departures detected.
                        </div>
                      ) : (
                        (() => {
                          const counts = {
                            all: diff.formerPlayers.length,
                            at_new_club: diff.formerPlayers.filter(
                              (p) => p.status === 'at_new_club',
                            ).length,
                            on_loan: diff.formerPlayers.filter((p) => p.status === 'on_loan')
                              .length,
                            free_agent: diff.formerPlayers.filter((p) => p.status === 'free_agent')
                              .length,
                            retired_or_removed: diff.formerPlayers.filter(
                              (p) => p.status === 'retired_or_removed',
                            ).length,
                          };
                          const visibleFormer =
                            formerFilter === 'all'
                              ? diff.formerPlayers
                              : diff.formerPlayers.filter((p) => p.status === formerFilter);

                          return (
                            <div>
                              <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4 border-b border-slate-800/70">
                                {(
                                  [
                                    { id: 'all', label: `All (${counts.all})` },
                                    {
                                      id: 'at_new_club',
                                      label: `At New Club (${counts.at_new_club})`,
                                    },
                                    { id: 'on_loan', label: `On Loan (${counts.on_loan})` },
                                    {
                                      id: 'free_agent',
                                      label: `Free Agent (${counts.free_agent})`,
                                    },
                                    {
                                      id: 'retired_or_removed',
                                      label: `Departed / Retired (${counts.retired_or_removed})`,
                                    },
                                  ] as const
                                ).map((chip) => {
                                  const active = formerFilter === chip.id;
                                  return (
                                    <ToggleButton
                                      key={chip.id}
                                      pressed={active}
                                      onClick={() => setFormerFilter(chip.id)}
                                      className={`min-h-[44px] desktop-shell:min-h-[32px] max-w-full inline-flex items-center rounded-lg px-3 py-2 text-xs font-medium transition cursor-pointer whitespace-normal sm:whitespace-nowrap text-left ${
                                        active
                                          ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                                          : 'bg-slate-900/70 text-slate-400 border border-slate-800 hover:text-slate-200'
                                      }`}
                                    >
                                      {chip.label}
                                    </ToggleButton>
                                  );
                                })}
                              </div>

                              {visibleFormer.length === 0 ? (
                                <div className="p-3 sm:p-4 text-slate-400">
                                  No former players match this status filter.
                                </div>
                              ) : (
                                visibleFormer.map((p) => {
                                  const badgeTone =
                                    p.status === 'at_new_club'
                                      ? 'info'
                                      : p.status === 'on_loan'
                                        ? 'warning'
                                        : p.status === 'free_agent'
                                          ? 'neutral'
                                          : 'critical';
                                  const badgeLabel =
                                    p.status === 'at_new_club'
                                      ? `At ${p.currentClub || 'New Club'}`
                                      : p.status === 'on_loan'
                                        ? `On Loan · ${p.currentClub || 'Loan Club'}${p.parentClub ? ` (${p.parentClub})` : ''}`
                                        : p.status === 'free_agent'
                                          ? 'Free Agent'
                                          : p.hasPostExitRecord
                                            ? 'Retired / Removed'
                                            : 'Departed';
                                  const appsCount = p.seasonStats
                                    ? (p.seasonStats.appearances ??
                                      p.seasonStats.starts + p.seasonStats.subApps)
                                    : null;

                                  return (
                                    <div
                                      key={p.uid}
                                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 py-3 sm:px-4 border-t border-slate-800/70 first:border-t-0"
                                    >
                                      <div className="min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="font-semibold text-white">{p.name}</span>
                                          <span className="text-slate-400">
                                            {p.position} · Age{' '}
                                            {formatAge(p.currentAge ?? p.ageAtExit)}
                                          </span>
                                          <StatusBadge
                                            tone={badgeTone}
                                            size="sm"
                                            wrap
                                            className="max-w-full break-words"
                                          >
                                            {badgeLabel}
                                          </StatusBadge>
                                        </div>
                                        {p.seasonStats && appsCount !== null && appsCount > 0 && (
                                          <div className="flex flex-wrap items-center gap-3 font-mono type-meta text-slate-400 tabular-nums">
                                            <span>{appsCount} apps</span>
                                            <span>{p.seasonStats.goals}G</span>
                                            <span>{p.seasonStats.assists}A</span>
                                            {p.seasonStats.averageRating !== null && (
                                              <span className="text-sky-300">
                                                {p.seasonStats.averageRating.toFixed(2)} avg
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>

                                      <div className="flex flex-wrap items-center gap-3 font-mono type-meta tabular-nums min-w-0 max-w-full desktop-shell:shrink-0">
                                        <span className="text-slate-300">
                                          {p.currentStars !== null ? (
                                            <>
                                              {formatStarRating(p.abilityAtExit)} &rarr;{' '}
                                              {formatStarRating(p.currentStars)}
                                              {p.abilityDelta !== null && p.abilityDelta !== 0 && (
                                                <span
                                                  className={`ml-1 ${
                                                    p.abilityDelta > 0
                                                      ? 'text-emerald-400'
                                                      : 'text-rose-400'
                                                  }`}
                                                >
                                                  ({p.abilityDelta > 0 ? '+' : ''}
                                                  {p.abilityDelta.toFixed(1)}★)
                                                </span>
                                              )}
                                            </>
                                          ) : (
                                            formatStarRating(p.abilityAtExit)
                                          )}
                                        </span>
                                        {p.currentMarketValue !== null ? (
                                          <span className="text-slate-300">
                                            <span
                                              title={formatExactMoney(
                                                p.currentMarketValue,
                                                currencySymbol,
                                              )}
                                            >
                                              {formatClubMoney(
                                                p.currentMarketValue,
                                                currencySymbol,
                                              )}
                                            </span>
                                            {p.marketValueDelta !== null &&
                                              p.marketValueDelta !== 0 && (
                                                <span
                                                  className={`ml-1 ${
                                                    p.marketValueDelta > 0
                                                      ? 'text-emerald-400'
                                                      : 'text-rose-400'
                                                  }`}
                                                >
                                                  (
                                                  {formatSignedClubMoney(
                                                    p.marketValueDelta,
                                                    currencySymbol,
                                                  )}
                                                  )
                                                </span>
                                              )}
                                          </span>
                                        ) : (
                                          <span className="text-slate-400">
                                            {formatWeeklyWage(
                                              p.currentWagePw ?? p.wagePwAtExit,
                                              currencySymbol,
                                            )}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          );
                        })()
                      ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
};
