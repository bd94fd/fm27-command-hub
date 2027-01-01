import { feedback } from '../utils/feedbackBus';
import { hubAuthFetch } from '../utils/hubAuth';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import {
  ApiResponseError,
  createAiRequestTimeoutError,
  formatAiErrorMessage,
  isDeviceOffline,
  parseJsonApiResponse,
} from '../utils/apiResponse';
import { captureEvent, reportStorageWriteFailure } from '../utils/telemetry';
import { PRIVACY_COPY } from '../utils/privacyCopy';
import { InlineAiErrorBanner } from './InlineAiErrorBanner';
import { LazyBoundary } from './LazyBoundary';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import { SectionHeading } from './ui/SectionHeading';
import { EmptyStateActionButtons } from './ui/EmptyStateActionButtons';
import { ActionButton } from './ui/PrimaryButton';
import { getSignedMetricTone } from '../design/statusTokens';
import { ToggleButton } from './ToggleButton';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VList, type VListHandle } from 'virtua';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Database,
  FileSignature,
  History,
  Info,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  UserMinus,
  Zap,
} from 'lucide-react';
import type { MatchLogEntry } from '../types/fm27';
import type { BoardObjectiveRecord, LeagueTableRow } from '../types/fmSave';
import {
  buildManualPivotOptions,
  computeDecisionImpact,
  DECISION_WINDOW_SIZES,
  DEFAULT_DECISION_WINDOW_SIZE,
  detectDecisionPivots,
  filterAndSortLeagueMatches,
  formatOverlappingPivotsSummary,
  type DecisionPivot,
  type DecisionWindowSize,
} from '../utils/decisionImpact';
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
import { subscribeCrossTabStore } from '../services/crossTabSync';
import { useWorkspaceSession } from '../context/WorkspaceSessionContext';
import { useWorkspaceRecruitmentDossier } from '../context/RecruitmentDossierContext';
import { formatAge } from '../utils/displayValue';
import {
  doesDateRangeSpanYears,
  formatDisplayDate,
  formatShortChartDate,
} from '../utils/dateFormat';
import {
  MISSING_VALUE,
  formatClubMoney,
  formatCompactWeeklyWage,
  formatCompactWeeklyWageOrZero,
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
} from '../utils/progressionArchiveStore';
import {
  AGENT_QUOTE_DISMISS_REASON_LABELS,
  readShortlistAgentQuotes,
  subscribeShortlistAgentQuotesUpdates,
} from '../utils/shortlistAgentQuotesSchema';
import { parseFmDate } from '../utils/fmDate';
import {
  DEEP_AI_REQUEST_TIMEOUT_MS,
  useCancellableAiRequest,
} from '../hooks/useCancellableAiRequest';
import { useInlineConfirm } from '../hooks/useInlineConfirm';
import { deriveFootballSeasonLabel } from '../utils/matchScopeHelpers';
import { selectJourneyPair } from '../utils/saveJourneyTimeline';
import { InlineMetricStrip } from './shell/InlineMetricStrip';
import { StatusBadge } from './ui/StatusBadge';
import { ResponsiveChartFrame } from './charts/ResponsiveChartFrame';

const SaveSnapshotAiBriefingBody = createRetryableLazy(
  () =>
    import('./SaveSnapshotAiBriefingBody').then((m) => ({
      default: m.SaveSnapshotAiBriefingBody,
    })),
  'SaveSnapshotDiffPanel:SaveSnapshotAiBriefingBody',
);

interface SaveSnapshotDiffPanelProps {
  /** Bumped whenever a new .fm save sync completes so the panel refreshes automatically */
  refreshToken: string;
  /** Optional live matches from the current save (used to compute League/Cup/Friendly split even for legacy cached snapshots) */
  liveMatches?: MatchLogEntry[];
  /** Optional domestic league table rows used to compute opponent rank fairness in Decision Impact */
  leagueStandingRows?: LeagueTableRow[] | null;
  /** Optional Fast Sync flag for partial-data labeling in Decision Impact */
  isFastSync?: boolean;
  /** Optional FM27 save build string (e.g. "27.2.1+2536568") forwarded to AI Journey Briefing */
  activeBuild?: string | null;
  /** Optional live board objectives from the active save's governance state */
  liveBoardObjectives?: BoardObjectiveRecord[];
  /** Optional active club name used to guard liveBoardObjectives against cross-club snapshot comparisons */
  activeClubName?: string | null;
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

function normalizeJourneyBriefing(
  resolved: AiJourneyBriefingResult,
  currencySymbol: string,
  mergeAccuracyWarnings: typeof import('../utils/fm27AccuracyCheck').mergeFm27AccuracyWarnings,
  mergeCitations: typeof import('../utils/analystCitations').mergeAnalystCitations,
): AiJourneyBriefingResult {
  const prose = [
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
  const normalizedCitations = mergeCitations(resolved.sourceCitations, prose);
  const normalizedAccuracyWarnings = mergeAccuracyWarnings(resolved.accuracyWarnings, prose, {
    expectedCurrencySymbol: currencySymbol,
  });
  return {
    ...resolved,
    ...(normalizedCitations.length > 0 ? { sourceCitations: normalizedCitations } : {}),
    ...(normalizedAccuracyWarnings.length > 0
      ? { accuracyWarnings: normalizedAccuracyWarnings }
      : {}),
  };
}

const DETAIL_TAB_VIRTUALIZE_THRESHOLD = 15;
const DETAIL_TAB_VIRTUAL_LIST_HEIGHT = 'min(60dvh, 28rem)';
const DETAIL_TAB_SSR_COUNT = 10;

function formatDecisionSignedNumber(value: number, decimals: number): string {
  const roundedValue = Number(value.toFixed(decimals));
  const absFormatted = Math.abs(roundedValue).toFixed(decimals);
  if (roundedValue > 0) return `+${absFormatted}`;
  if (roundedValue < 0) return `-${absFormatted}`;
  return absFormatted;
}

function formatDecisionSignedInt(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

function decisionDeltaToneClass(value: number | null, invertGood = false): string {
  if (value === null || value === 0) return 'text-slate-400';
  const isGood = invertGood ? value < 0 : value > 0;
  return isGood ? 'text-emerald-400' : 'text-rose-400';
}

function formatDecisionMatchCountLabel(count: number): string {
  return `${count} League Match${count === 1 ? '' : 'es'}`;
}

interface DecisionImpactCardProps {
  snapshots: readonly SaveHistoryPoint[];
  liveMatches: readonly MatchLogEntry[];
  leagueStandingRows?: readonly LeagueTableRow[] | null;
  activeClubName?: string | null;
  isFastSync?: boolean;
  headingLevel?: 2 | 3;
  resetKey?: number;
}

const DecisionImpactCard: React.FC<DecisionImpactCardProps> = React.memo(
  ({
    snapshots,
    liveMatches,
    leagueStandingRows = null,
    activeClubName = null,
    isFastSync = false,
    headingLevel = 3,
    resetKey = 0,
  }) => {
    const leagueMatches = useMemo(() => filterAndSortLeagueMatches(liveMatches), [liveMatches]);

    const autoPivots = useMemo(
      () => detectDecisionPivots(snapshots, leagueMatches, activeClubName),
      [snapshots, leagueMatches, activeClubName],
    );

    const manualOptions = useMemo(() => buildManualPivotOptions(leagueMatches), [leagueMatches]);

    const defaultAutoPivotId = useMemo(() => {
      if (autoPivots.length === 0) return '';
      const withWindow = autoPivots.find((candidate) => {
        const probe = computeDecisionImpact({
          matches: leagueMatches,
          pivot: candidate,
          windowSize: DEFAULT_DECISION_WINDOW_SIZE,
        });
        return probe.effectiveWindow >= 1;
      });
      return withWindow?.id ?? autoPivots[0].id;
    }, [autoPivots, leagueMatches]);

    const defaultManualPivotId = useMemo(() => {
      if (manualOptions.length === 0) return '';
      if (manualOptions.length === 1) return manualOptions[0].id;
      const midIndex = Math.floor(manualOptions.length / 2);
      return manualOptions[midIndex]?.id ?? manualOptions[0].id;
    }, [manualOptions]);

    const [pickerMode, setPickerMode] = useState<'auto' | 'manual'>(() =>
      autoPivots.length > 0 ? 'auto' : 'manual',
    );
    const [selectedAutoId, setSelectedAutoId] = useState<string>(defaultAutoPivotId);
    const [selectedManualId, setSelectedManualId] = useState<string>(defaultManualPivotId);
    const [windowSize, setWindowSize] = useState<DecisionWindowSize>(DEFAULT_DECISION_WINDOW_SIZE);

    useEffect(() => {
      setPickerMode(autoPivots.length > 0 ? 'auto' : 'manual');
      setSelectedAutoId(defaultAutoPivotId);
      setSelectedManualId(defaultManualPivotId);
      setWindowSize(DEFAULT_DECISION_WINDOW_SIZE);
    }, [resetKey, defaultAutoPivotId, defaultManualPivotId, autoPivots.length]);

    const effectiveMode: 'auto' | 'manual' = autoPivots.length === 0 ? 'manual' : pickerMode;

    const resolvedAutoId = useMemo(() => {
      if (autoPivots.some((p) => p.id === selectedAutoId)) return selectedAutoId;
      return defaultAutoPivotId;
    }, [autoPivots, selectedAutoId, defaultAutoPivotId]);

    const resolvedManualId = useMemo(() => {
      if (manualOptions.some((p) => p.id === selectedManualId)) return selectedManualId;
      return defaultManualPivotId;
    }, [manualOptions, selectedManualId, defaultManualPivotId]);

    const activePivot: DecisionPivot | null = useMemo(() => {
      if (effectiveMode === 'auto') {
        return autoPivots.find((p) => p.id === resolvedAutoId) ?? autoPivots[0] ?? null;
      }
      return manualOptions.find((p) => p.id === resolvedManualId) ?? manualOptions[0] ?? null;
    }, [effectiveMode, autoPivots, resolvedAutoId, manualOptions, resolvedManualId]);

    const analysis = useMemo(() => {
      if (!activePivot) return null;
      return computeDecisionImpact({
        matches: leagueMatches,
        pivot: activePivot,
        windowSize,
        leagueStandingRows,
        allPivots: autoPivots,
      });
    }, [activePivot, leagueMatches, windowSize, leagueStandingRows, autoPivots]);

    if (leagueMatches.length === 0) {
      return null;
    }

    const overlapSummary = analysis
      ? formatOverlappingPivotsSummary(analysis.fairness.overlappingPivots)
      : null;

    const beforeXgLabel =
      analysis &&
      analysis.before.xgForPerMatch !== null &&
      analysis.before.xgAgainstPerMatch !== null
        ? `${analysis.before.xgForPerMatch.toFixed(2)} / ${analysis.before.xgAgainstPerMatch.toFixed(2)}`
        : `${MISSING_VALUE} / ${MISSING_VALUE}`;

    const afterXgLabel =
      analysis && analysis.after.xgForPerMatch !== null && analysis.after.xgAgainstPerMatch !== null
        ? `${analysis.after.xgForPerMatch.toFixed(2)} / ${analysis.after.xgAgainstPerMatch.toFixed(2)}`
        : `${MISSING_VALUE} / ${MISSING_VALUE}`;

    const xgDiffDeltaLabel =
      analysis && analysis.deltas.xgDiffPerMatchDelta !== null
        ? `${formatDecisionSignedNumber(analysis.deltas.xgDiffPerMatchDelta, 2)} xGD`
        : MISSING_VALUE;

    return (
      <section
        aria-label="Before and After Decision Impact"
        data-testid="decision-impact-card"
        className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden"
      >
        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-sky-400 shrink-0" />
              <SectionHeading level={headingLevel} className="text-white">
                Before &amp; After Decision Impact
              </SectionHeading>
              {analysis && analysis.sampleWarningLevel === 'small_sample' && (
                <StatusBadge tone="warning" data-testid="decision-impact-small-sample-badge">
                  <AlertTriangle aria-hidden="true" className="h-3 w-3" />
                  Small Sample ({analysis.effectiveWindow} match
                  {analysis.effectiveWindow === 1 ? '' : 'es'})
                </StatusBadge>
              )}
            </div>
            <span className="type-meta font-mono text-slate-400">
              League Matches Only{isFastSync ? ' · Fast Sync' : ''}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 surface-recessed rounded-xl p-3">
            <div className="flex flex-wrap items-center gap-3 min-w-0 w-full sm:w-auto sm:flex-1">
              {effectiveMode === 'auto' && autoPivots.length > 0 ? (
                <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 min-w-0 w-full sm:w-auto sm:max-w-full sm:flex-initial">
                  <Zap aria-hidden="true" className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  <span className="sr-only">Auto-detected decision pivot</span>
                  <select
                    aria-label="Decision pivot"
                    data-testid="decision-impact-pivot-select"
                    value={resolvedAutoId}
                    onChange={(e) => setSelectedAutoId(e.target.value)}
                    className="w-full min-w-0 flex-1 min-h-[36px] desktop-shell:min-h-[28px] bg-transparent border-0 p-0 pr-5 text-base sm:text-xs font-medium text-slate-100 focus:outline-none cursor-pointer"
                  >
                    {autoPivots.map((pivot) => (
                      <option
                        key={pivot.id}
                        value={pivot.id}
                        className="bg-slate-900 text-slate-100"
                      >
                        {formatDisplayDate(pivot.date)} · {pivot.label} (Auto-detected)
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 min-w-0 w-full sm:w-auto sm:max-w-full sm:flex-initial">
                  <Calendar aria-hidden="true" className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  <span className="sr-only">Manual league match pivot date</span>
                  <select
                    aria-label="Manual league match date"
                    data-testid="decision-impact-manual-select"
                    value={resolvedManualId}
                    onChange={(e) => setSelectedManualId(e.target.value)}
                    className="w-full min-w-0 flex-1 min-h-[36px] desktop-shell:min-h-[28px] bg-transparent border-0 p-0 pr-5 text-base sm:text-xs font-medium text-slate-100 focus:outline-none cursor-pointer"
                  >
                    {manualOptions.map((option) => (
                      <option
                        key={option.id}
                        value={option.id}
                        className="bg-slate-900 text-slate-100"
                      >
                        {formatDisplayDate(option.date)} · {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {autoPivots.length > 0 && (
                <div
                  role="group"
                  aria-label="Pivot selection mode"
                  className="inline-flex flex-wrap items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5"
                >
                  <ToggleButton
                    pressed={effectiveMode === 'auto'}
                    data-testid="decision-impact-auto-pivots-btn"
                    onClick={() => setPickerMode('auto')}
                    className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      effectiveMode === 'auto'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-transparent text-slate-300 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    <span>Auto Pivots</span>
                  </ToggleButton>
                  <ToggleButton
                    pressed={effectiveMode === 'manual'}
                    data-testid="decision-impact-pick-date-btn"
                    onClick={() => setPickerMode('manual')}
                    className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      effectiveMode === 'manual'
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-transparent text-slate-300 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    <Calendar aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Pick Match Date</span>
                  </ToggleButton>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="type-meta text-slate-400">Window:</span>
              <div
                role="group"
                aria-label="Comparison window size"
                className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5"
              >
                {DECISION_WINDOW_SIZES.map((size) => (
                  <ToggleButton
                    key={size}
                    pressed={windowSize === size}
                    data-testid={`decision-impact-window-${size}`}
                    onClick={() => setWindowSize(size)}
                    className={`min-h-[44px] min-w-[40px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] px-3 py-1 rounded-md border text-xs font-mono tabular-nums font-semibold transition-colors cursor-pointer ${
                      windowSize === size
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-transparent text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {size}
                  </ToggleButton>
                ))}
              </div>
              <span className="type-meta text-slate-400">matches</span>
            </div>
          </div>

          {!analysis || analysis.effectiveWindow === 0 ? (
            <div
              data-testid="decision-impact-empty-window"
              className="surface-recessed rounded-xl p-4 text-xs text-slate-300 space-y-1.5"
            >
              <div className="font-semibold text-slate-100">
                Not enough league matches on both sides of{' '}
                {analysis ? formatDisplayDate(analysis.pivot.date) : 'this date'}
              </div>
              <p className="text-slate-400 leading-relaxed">
                Found {analysis?.availableBefore ?? 0} league match
                {(analysis?.availableBefore ?? 0) === 1 ? '' : 'es'} before and{' '}
                {analysis?.availableAfter ?? 0} from this date onward. Pick an earlier or later
                league match date with fixtures on both sides to compare matched windows.
              </p>
            </div>
          ) : (
            <ScrollableTableRegion
              label="Before, delta, and after match-window comparison"
              className="surface-recessed rounded-xl border border-slate-800"
            >
              <table
                data-testid="decision-impact-comparison-table"
                className="w-full min-w-[420px] border-collapse text-xs"
              >
                <caption className="sr-only">
                  Before, delta, and after match-window comparison
                </caption>
                <colgroup>
                  <col />
                  <col data-testid="decision-impact-before-col" />
                  <col data-testid="decision-impact-delta-col" />
                  <col data-testid="decision-impact-after-col" />
                </colgroup>
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/70">
                    <th
                      scope="col"
                      className="px-4 py-2 text-left text-xs font-semibold text-slate-400"
                    >
                      Metric
                    </th>
                    <th
                      scope="col"
                      data-testid="decision-impact-before-header"
                      className="px-4 py-2 text-right text-xs font-semibold text-slate-300"
                    >
                      <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
                        <span>
                          Before · {formatDecisionMatchCountLabel(analysis.effectiveWindow)}
                        </span>
                        {analysis.before.dominantFormation && (
                          <span className="type-meta font-mono font-normal text-slate-400">
                            {analysis.before.dominantFormation}
                          </span>
                        )}
                      </span>
                    </th>
                    <th
                      scope="col"
                      data-testid="decision-impact-delta-header"
                      className="px-3 py-2 text-center type-label font-semibold text-slate-400 border-x border-slate-800/80"
                    >
                      DELTA
                    </th>
                    <th
                      scope="col"
                      data-testid="decision-impact-after-header"
                      className="px-4 py-2 text-right text-xs font-semibold text-sky-300 bg-sky-500/10"
                    >
                      <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
                        <span>
                          After · {formatDecisionMatchCountLabel(analysis.effectiveWindow)}
                        </span>
                        {analysis.after.dominantFormation && (
                          <span className="type-meta font-mono font-normal text-sky-300">
                            {analysis.after.dominantFormation}
                          </span>
                        )}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  <tr>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left text-xs font-normal text-slate-400"
                    >
                      PPG
                    </th>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-lg font-semibold text-white">
                      {analysis.before.ppg !== null
                        ? analysis.before.ppg.toFixed(2)
                        : MISSING_VALUE}
                    </td>
                    <td
                      className={`px-3 py-3 text-center font-mono tabular-nums text-sm font-semibold border-x border-slate-800/80 ${decisionDeltaToneClass(analysis.deltas.ppgDelta)}`}
                    >
                      {analysis.deltas.ppgDelta !== null
                        ? formatDecisionSignedNumber(analysis.deltas.ppgDelta, 2)
                        : MISSING_VALUE}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-lg font-semibold text-white bg-sky-500/5">
                      {analysis.after.ppg !== null ? analysis.after.ppg.toFixed(2) : MISSING_VALUE}
                    </td>
                  </tr>
                  <tr>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left text-xs font-normal text-slate-400"
                    >
                      W-D-L
                    </th>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-sm font-semibold text-slate-100">
                      {analysis.before.wins}-{analysis.before.draws}-{analysis.before.losses}
                    </td>
                    <td
                      className={`px-3 py-3 text-center font-mono tabular-nums text-xs font-semibold border-x border-slate-800/80 ${decisionDeltaToneClass(
                        analysis.deltas.winsDelta - analysis.deltas.lossesDelta,
                      )}`}
                    >
                      {formatDecisionSignedInt(analysis.deltas.winsDelta)}W /{' '}
                      {formatDecisionSignedInt(analysis.deltas.lossesDelta)}L
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-sm font-semibold text-slate-100 bg-sky-500/5">
                      {analysis.after.wins}-{analysis.after.draws}-{analysis.after.losses}
                    </td>
                  </tr>
                  <tr>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left text-xs font-normal text-slate-400"
                    >
                      Goals For / Against
                    </th>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-sm font-semibold text-slate-100">
                      {analysis.before.goalsFor}:{analysis.before.goalsAgainst}
                    </td>
                    <td
                      className={`px-3 py-3 text-center font-mono tabular-nums text-xs font-semibold border-x border-slate-800/80 ${decisionDeltaToneClass(
                        analysis.deltas.goalsForDelta - analysis.deltas.goalsAgainstDelta,
                      )}`}
                    >
                      {formatDecisionSignedInt(analysis.deltas.goalsForDelta)} GF /{' '}
                      {formatDecisionSignedInt(analysis.deltas.goalsAgainstDelta)} GA
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-sm font-semibold text-slate-100 bg-sky-500/5">
                      {analysis.after.goalsFor}:{analysis.after.goalsAgainst}
                    </td>
                  </tr>
                  <tr>
                    <th
                      scope="row"
                      className="px-4 py-3 text-left text-xs font-normal text-slate-400"
                    >
                      xG / xGA per match
                    </th>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-sm font-semibold text-slate-100">
                      {beforeXgLabel}
                    </td>
                    <td
                      className={`px-3 py-3 text-center font-mono tabular-nums text-xs font-semibold border-x border-slate-800/80 ${decisionDeltaToneClass(analysis.deltas.xgDiffPerMatchDelta)}`}
                    >
                      {xgDiffDeltaLabel}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-sm font-semibold text-slate-100 bg-sky-500/5">
                      {afterXgLabel}
                    </td>
                  </tr>
                </tbody>
              </table>
            </ScrollableTableRegion>
          )}
        </div>

        {analysis && analysis.effectiveWindow > 0 && (
          <div
            data-testid="decision-impact-fairness-bar"
            className="px-4 sm:px-5 py-3 surface-recessed border-t border-slate-800 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="type-meta font-semibold text-slate-400">Schedule Fairness</span>
                  <span aria-hidden="true" className="text-slate-700">
                    |
                  </span>
                  <span className="text-slate-400">Avg Opponent Rank:</span>
                  <span className="font-mono tabular-nums text-slate-100">
                    {analysis.fairness.avgOpponentRankBefore !== null
                      ? analysis.fairness.avgOpponentRankBefore.toFixed(1)
                      : MISSING_VALUE}
                  </span>
                  <span className="text-slate-400">Before vs</span>
                  <span className="font-mono tabular-nums text-slate-100">
                    {analysis.fairness.avgOpponentRankAfter !== null
                      ? analysis.fairness.avgOpponentRankAfter.toFixed(1)
                      : MISSING_VALUE}
                  </span>
                  <span className="text-slate-400">After</span>
                  <StatusBadge
                    tone={analysis.fairness.scheduleTone}
                    data-testid="decision-impact-schedule-badge"
                  >
                    {analysis.fairness.scheduleLabel}
                  </StatusBadge>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-slate-400">Home / Away Split:</span>
                  <span className="font-mono tabular-nums text-slate-100">
                    {analysis.fairness.beforeHome}H / {analysis.fairness.beforeAway}A
                  </span>
                  <span className="text-slate-400">Before vs</span>
                  <span className="font-mono tabular-nums text-slate-100">
                    {analysis.fairness.afterHome}H / {analysis.fairness.afterAway}A
                  </span>
                  <span className="text-slate-400">After</span>
                  {analysis.fairness.isVenueSkewed && (
                    <StatusBadge tone="warning" data-testid="decision-impact-venue-badge">
                      Venue Skewed
                    </StatusBadge>
                  )}
                </div>
              </div>

              {overlapSummary && (
                <div
                  data-testid="decision-impact-overlap-note"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300"
                >
                  <Info aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                  <span>{overlapSummary}</span>
                </div>
              )}
            </div>

            {analysis.effectiveWindow < 5 && (
              <div
                data-testid="decision-impact-caution-note"
                className="flex items-start gap-2 type-meta text-amber-300"
              >
                <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>
                  Caution: matched sample is {analysis.effectiveWindow} league match
                  {analysis.effectiveWindow === 1 ? '' : 'es'} per side
                  {analysis.isClamped ? ` (clamped from ${analysis.requestedWindow})` : ''}
                  {' — '}under 5 matches, treat deltas as an early signal.
                </span>
              </div>
            )}
          </div>
        )}
      </section>
    );
  },
);
DecisionImpactCard.displayName = 'DecisionImpactCard';

export const SaveSnapshotDiffPanel: React.FC<SaveSnapshotDiffPanelProps> = React.memo(
  ({
    refreshToken,
    liveMatches = EMPTY_LIVE_MATCHES,
    leagueStandingRows = null,
    isFastSync = false,
    activeBuild = null,
    liveBoardObjectives,
    activeClubName,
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
    const { agentQuotes, saveAgentQuote, clearAgentQuote } = useWorkspaceRecruitmentDossier();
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

    // AI Journey Briefing state (cached locally, generated strictly on user click)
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
    const latestSeenTopKeyRef = useRef<string>('');
    const aiBriefingRef = useRef<AiJourneyBriefingResult | null>(null);
    aiBriefingRef.current = aiBriefing;
    const briefingCacheEpochRef = useRef<number>(0);
    const activeBriefingContextKeyRef = useRef<string | null>(null);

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
      return subscribeCrossTabStore('snapshotHistory', () => {
        void loadSnapshots();
      });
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
      const normalizedActiveClub = activeClubName?.trim().toLowerCase() ?? '';
      const normalizedToClub = toSnapshot.clubName?.trim().toLowerCase() ?? '';
      const matchingLiveObjectives =
        liveBoardObjectives &&
        liveBoardObjectives.length > 0 &&
        (!normalizedActiveClub || normalizedToClub === normalizedActiveClub)
          ? liveBoardObjectives
          : undefined;
      return buildDeepJourneyReport(
        fromSnapshot,
        toSnapshot,
        snapshots,
        liveMatches,
        undefined,
        matchingLiveObjectives ? { liveBoardObjectives: matchingLiveObjectives } : undefined,
      );
    }, [fromSnapshot, toSnapshot, snapshots, liveMatches, liveBoardObjectives, activeClubName]);

    const formerPlayers = journey?.baseDiff?.formerPlayers;

    const formerCounts = useMemo(() => {
      const counts = {
        all: 0,
        at_new_club: 0,
        on_loan: 0,
        free_agent: 0,
        retired_or_removed: 0,
      };
      if (!formerPlayers) return counts;
      counts.all = formerPlayers.length;
      for (const p of formerPlayers) {
        if (p.status === 'at_new_club') {
          counts.at_new_club += 1;
        } else if (p.status === 'on_loan') {
          counts.on_loan += 1;
        } else if (p.status === 'free_agent') {
          counts.free_agent += 1;
        } else if (p.status === 'retired_or_removed') {
          counts.retired_or_removed += 1;
        }
      }
      return counts;
    }, [formerPlayers]);

    const visibleFormer = useMemo(() => {
      if (!formerPlayers) return [];
      if (formerFilter === 'all') return formerPlayers;
      return formerPlayers.filter((p) => p.status === formerFilter);
    }, [formerPlayers, formerFilter]);

    const detailListRef = useRef<VListHandle>(null);
    const detailListWrapperRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      detailListRef.current?.scrollToIndex(0);
      const scrollEl = detailListWrapperRef.current?.querySelector<HTMLElement>(
        '[data-testid="snapshot-diff-virtual-list"]',
      );
      if (scrollEl && scrollEl.scrollTop !== 0) {
        scrollEl.scrollTop = 0;
      }
    }, [activeTab, formerFilter, fromKey, toKey]);

    const briefingContextKey = `${isDemoMode ? 'demo' : 'real'}::${sessionResetNonce}::${fromSnapshot?.cacheKey ?? ''}::${toSnapshot?.cacheKey ?? ''}::${journey?.clubName ?? ''}`;
    const { currencySymbol, beginRequest: beginBriefingRequest } = useCancellableAiRequest({
      contextKey: briefingContextKey,
      onContextReset: () => {
        activeBriefingContextKeyRef.current = null;
        setAiError(null);
        setAiLoading(false);
      },
    });

    const [reopenedTargetsReport, setReopenedTargetsReport] =
      useState<DismissedTargetRecheckReport | null>(null);
    const [reopenedRefreshNonce, setReopenedRefreshNonce] = useState(0);

    const dismissReopenedItem = useCallback((uid: number) => {
      setReopenedTargetsReport((prev) => {
        if (!prev) return null;
        const remaining = prev.items.filter((entry) => entry.uid !== uid);
        return remaining.length === 0 && prev.signedIntoSquad.length === 0
          ? null
          : { ...prev, items: remaining };
      });
    }, []);

    const handleRestoreReopenedTarget = useCallback(
      async (item: DismissedTargetRecheckItem) => {
        const { restoreDismissedAgentQuote } =
          await import('../utils/shortlistAgentQuotesDismissal');
        if (!isMountedRef.current) return;
        const { action, updatedQuote } = restoreDismissedAgentQuote(agentQuotes, item.uid);
        if (action === 'noop') return;
        if (action === 'removed') clearAgentQuote(item.uid, item.name);
        else if (updatedQuote) saveAgentQuote(updatedQuote);
        dismissReopenedItem(item.uid);
      },
      [agentQuotes, clearAgentQuote, dismissReopenedItem, saveAgentQuote],
    );

    const handleKeepReopenedTargetHidden = useCallback(
      async (item: DismissedTargetRecheckItem) => {
        const { keepDismissedAgentQuoteHidden } =
          await import('../utils/shortlistAgentQuotesDismissal');
        if (!isMountedRef.current) return;
        const { updatedQuote } = keepDismissedAgentQuoteHidden(agentQuotes, {
          uid: item.uid,
          dismissReason: item.dismissReason,
          latestSaveDate: item.latestSaveDate || toSnapshot?.inGameDate || null,
          clubName: toSnapshot?.clubName ?? null,
          wageBudgetWeekly: toSnapshot?.wageBudgetWeekly ?? null,
        });
        if (!updatedQuote) return;
        saveAgentQuote(updatedQuote);
        dismissReopenedItem(item.uid);
      },
      [agentQuotes, dismissReopenedItem, saveAgentQuote, toSnapshot],
    );

    useEffect(() => {
      return subscribeShortlistAgentQuotesUpdates(() => {
        setReopenedRefreshNonce((n) => n + 1);
      }, sessionStorage);
    }, [sessionStorage]);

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
        const findMatchingProgressionSnap = (
          point: SaveHistoryPoint,
        ): ProgressionSnapshot | null => {
          const targetMs =
            parseFmDate(point.inGameDate, { allowBareYear: false })?.getTime() ?? null;
          const pointClub = point.clubName.trim().toLowerCase();
          for (const snap of archive) {
            if (pointClub && snap.clubName.trim().toLowerCase() !== pointClub) continue;
            if (snap.saveDate === point.inGameDate) return snap;
            if (targetMs !== null) {
              const snapMs =
                parseFmDate(snap.saveDate, { allowBareYear: false })?.getTime() ?? null;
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
      async (forceRefresh = false) => {
        if (!journey || !fromSnapshot || !toSnapshot) return;
        if (!forceRefresh && aiBriefingRef.current) return;
        if (isDeviceOffline()) {
          const offlineError = new ApiResponseError('Device is offline', {
            status: 0,
            kind: 'network',
            retryable: true,
            reason: 'Device is offline',
          });
          setAiError(formatAiErrorMessage(offlineError, { surface: 'journey' }));
          return;
        }
        briefingCacheEpochRef.current += 1;
        activeBriefingContextKeyRef.current = briefingContextKey;
        const { signal, isCurrent, resolveFailure, finish } = beginBriefingRequest(
          DEEP_AI_REQUEST_TIMEOUT_MS,
        );
        const trigger = 'manual' as const;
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
          const [
            { parseJourneyBriefingResponse },
            { mergeFm27AccuracyWarnings },
            mergeAnalystCitations,
            parsed,
          ] = await Promise.all([
            import('../utils/analystResponse'),
            import('../utils/fm27AccuracyCheck'),
            import('../utils/analystCitations').then((m) => m.mergeAnalystCitations),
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
          const normalized = normalizeJourneyBriefing(
            resolved,
            currencySymbol,
            mergeFm27AccuracyWarnings,
            mergeAnalystCitations,
          );
          const withTime: AiJourneyBriefingResult = {
            ...normalized,
            generatedAtIso: new Date().toISOString(),
          };
          if (!isCurrent()) return;
          setAiBriefing(withTime);
          captureEvent('ai_journey_briefing_completed', {
            trigger,
            citation_count: normalized.sourceCitations?.length ?? 0,
            action_count: withTime.priorityNextActions.length,
          });
          if (!isDemoMode) {
            await putCachedJourneyBriefing(fromSnapshot.cacheKey, toSnapshot.cacheKey, withTime);
          }
        } catch (err) {
          const failure = resolveFailure(err, createAiRequestTimeoutError);
          if (!failure) return;
          captureEvent('ai_journey_briefing_failed', {
            trigger,
            reason: failure.classified.reason,
            http_status: failure.classified.httpStatus,
          });
          setAiError(formatAiErrorMessage(failure.error, { surface: 'journey' }));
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
        briefingContextKey,
        beginBriefingRequest,
      ],
    );

    const fromCacheKey = fromSnapshot?.cacheKey ?? '';
    const toCacheKey = toSnapshot?.cacheKey ?? '';
    const hasJourneyReport = Boolean(journey);

    // Load locally cached AI briefing when pair changes (never auto-send to cloud AI).
    // Keyed on primitive pair identity rather than object references so background refreshToken or
    // liveMatches updates do not abort an in-flight briefing for the same pair or leave aiLoading stuck.
    useEffect(() => {
      if (activeBriefingContextKeyRef.current === briefingContextKey) {
        return;
      }
      activeBriefingContextKeyRef.current = null;
      let active = true;
      const cacheLoadEpoch = briefingCacheEpochRef.current;
      setAiError(null);
      if (!fromCacheKey || !toCacheKey || fromCacheKey === toCacheKey || !hasJourneyReport) {
        setAiBriefing(null);
        return;
      }
      const cachedPromise = isDemoMode
        ? Promise.resolve<AiJourneyBriefingResult | null>(null)
        : getCachedJourneyBriefing(fromCacheKey, toCacheKey);
      void cachedPromise
        .then(async (cached) => {
          if (!active || briefingCacheEpochRef.current !== cacheLoadEpoch) return;
          if (cached) {
            const [
              { parseJourneyBriefingResponse },
              { mergeFm27AccuracyWarnings },
              mergeAnalystCitations,
            ] = await Promise.all([
              import('../utils/analystResponse'),
              import('../utils/fm27AccuracyCheck'),
              import('../utils/analystCitations').then((m) => m.mergeAnalystCitations),
            ]);
            const validCached = parseJourneyBriefingResponse(cached);
            if (!active || briefingCacheEpochRef.current !== cacheLoadEpoch) return;
            if (validCached) {
              setAiBriefing(
                normalizeJourneyBriefing(
                  validCached,
                  currencySymbol,
                  mergeFm27AccuracyWarnings,
                  mergeAnalystCitations,
                ),
              );
              return;
            }
          }
          setAiBriefing(null);
        })
        .catch(() => {
          if (
            !active ||
            !isMountedRef.current ||
            briefingCacheEpochRef.current !== cacheLoadEpoch
          ) {
            return;
          }
          setAiBriefing(null);
          setAiError(
            'Could not load the cached Journey Briefing right now. Try again in a moment.',
          );
        });
      return () => {
        active = false;
      };
    }, [
      briefingContextKey,
      fromCacheKey,
      toCacheKey,
      hasJourneyReport,
      isDemoMode,
      currencySymbol,
    ]);

    const reportSnapshotStorageFailure = (
      stage: string,
      operation: 'delete' | 'restore' | 'clear',
    ) => reportStorageWriteFailure('save_history', stage, operation);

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
        feedback.undo(
          `Snapshot from ${formatDisplayDate(removed.capturedAt)} deleted`,
          async () => {
            const restored = await putSaveHistoryPoint(removed);
            await loadSnapshots();
            if (!restored) {
              reportSnapshotStorageFailure('undo_restore_snapshot', 'restore');
              feedback.error('Could not restore that snapshot.');
              return;
            }
            onSnapshotHistoryMutated?.();
          },
        );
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
          <DecisionImpactCard
            snapshots={snapshots}
            liveMatches={liveMatches}
            leagueStandingRows={leagueStandingRows}
            activeClubName={activeClubName}
            isFastSync={isFastSync}
            headingLevel={2}
            resetKey={sessionResetNonce}
          />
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
        if (timelineMetric === 'totalWagePw')
          return formatCompactWeeklyWageOrZero(v, currencySymbol);
        if (timelineMetric === 'xgDiff') return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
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
          return formatSignedWeeklyWageDelta(netDelta, currencySymbol, 'compact');
        }
        if (timelineMetric === 'xgDiff') {
          return `${netDelta > 0 ? '+' : ''}${netDelta.toFixed(2)} xGD`;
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
                  title={
                    timelineMetric === 'totalWagePw'
                      ? `${formatExactWeeklyWage(firstVal, currencySymbol)} → ${formatExactWeeklyWage(lastVal, currencySymbol)} (${formatSignedWeeklyWageDelta(netDelta, currencySymbol, 'exact')})`
                      : undefined
                  }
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
                      {timelineMetric === 'totalWagePw' && (
                        <title>{formatExactWeeklyWage(c.v, currencySymbol)}</title>
                      )}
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
                  1 snapshot stored: {formatDisplayDate(snapshots[0].inGameDate)} ·{' '}
                  {snapshots[0].clubName}
                </div>
                <div className="type-meta text-slate-400">
                  {snapshots[0].players.length} players cached — sync a newer save date to compare,
                  or remove this snapshot to start fresh.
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

          {snapshots.length === 1 && (
            <DecisionImpactCard
              snapshots={snapshots}
              liveMatches={liveMatches}
              leagueStandingRows={leagueStandingRows}
              activeClubName={activeClubName}
              isFastSync={isFastSync}
              headingLevel={3}
              resetKey={sessionResetNonce}
            />
          )}

          {snapshots.length >= 2 && (
            <>
              {/* Snapshot selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    {
                      selector: 'from',
                      label: 'Baseline Save (From)',
                      selectAria: 'Baseline snapshot',
                      deleteAria: 'Delete baseline snapshot',
                      value: fromKey,
                      setValue: setFromKey,
                      snapshot: fromSnapshot,
                    },
                    {
                      selector: 'to',
                      label: 'Current Save (To)',
                      selectAria: 'Comparison snapshot',
                      deleteAria: 'Delete comparison snapshot',
                      value: toKey,
                      setValue: setToKey,
                      snapshot: toSnapshot,
                    },
                  ] as const
                ).map(({ selector, label, selectAria, deleteAria, value, setValue, snapshot }) => (
                  <label key={selector} className="block space-y-1">
                    <span className="type-label text-slate-400">{label}</span>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={selectAria}
                        value={value}
                        onChange={(e) => {
                          setValue(e.target.value);
                          captureEvent('journey_snapshot_pair_changed', {
                            selector,
                            snapshot_count: snapshots.length,
                          });
                        }}
                        className="w-full min-h-[44px] desktop-shell:min-h-[40px] rounded-lg border border-slate-700 bg-slate-900/95 px-3 py-2 text-base sm:text-xs text-slate-100"
                      >
                        {snapshots.map((s) => {
                          const seasonTag =
                            s.seasonLabel || deriveFootballSeasonLabel(s.inGameDate);
                          return (
                            <option key={s.cacheKey} value={s.cacheKey}>
                              {formatDisplayDate(s.inGameDate)} ({seasonTag}) · {s.clubName} (
                              {s.players.length} players)
                            </option>
                          );
                        })}
                      </select>
                      {snapshot && (
                        <button
                          type="button"
                          aria-label={deleteAria}
                          title={deleteAria}
                          onClick={() => void handleDeleteSnapshot(snapshot.cacheKey)}
                          className="min-h-[44px] min-w-[44px] desktop-shell:min-h-[40px] desktop-shell:min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900/95 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 transition shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </label>
                ))}
              </div>

              {!journey || !diff ? (
                <div className="surface-strip p-3 text-xs text-slate-400">
                  Select two different saves above to generate the full Journey Report.
                </div>
              ) : (
                <div className="space-y-4">
                  {/* KPI Deltas Strip (Zero raw CA/PA — Star Rating ★ only) */}
                  <div
                    data-testid="snapshot-diff-kpi-strip"
                    className="surface-recessed rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80 text-xs"
                  >
                    <div className="p-3 min-w-0">
                      <div className="type-label text-slate-400">Squad Size</div>
                      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 font-mono tabular-nums">
                        <span className="type-kpi-value text-white break-words">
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
                          {diff.kpiDeltas.squadCountDelta > 0 ? '+' : ''}
                          {diff.kpiDeltas.squadCountDelta}
                        </span>
                      </div>
                    </div>

                    <div className="p-3 min-w-0">
                      <div className="type-label text-slate-400">Avg Squad Rating (★)</div>
                      <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 font-mono tabular-nums">
                        <span className="type-kpi-value text-white break-words">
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
                          className="type-kpi-value text-white break-words"
                          title={formatExactWeeklyWage(
                            diff.kpiDeltas.toTotalWagePw,
                            currencySymbol,
                          )}
                        >
                          {formatCompactWeeklyWage(diff.kpiDeltas.toTotalWagePw, currencySymbol)}
                        </span>
                        <span
                          className={
                            diff.kpiDeltas.totalWageDeltaPw <= 0
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }
                          title={formatSignedWeeklyWageDelta(
                            diff.kpiDeltas.totalWageDeltaPw,
                            currencySymbol,
                            'exact',
                          )}
                        >
                          {formatSignedWeeklyWageDelta(
                            diff.kpiDeltas.totalWageDeltaPw,
                            currencySymbol,
                            'compact',
                          )}
                        </span>
                      </div>
                      {typeof diff.kpiDeltas.toClubWagePayrollWeekly === 'number' &&
                        diff.kpiDeltas.toClubWagePayrollWeekly > 0 && (
                          <div
                            className="mt-0.5 type-meta font-mono text-slate-400 tabular-nums break-words"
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
                          className="type-kpi-value text-white break-words"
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

                  <DecisionImpactCard
                    snapshots={snapshots}
                    liveMatches={liveMatches}
                    leagueStandingRows={leagueStandingRows}
                    activeClubName={activeClubName}
                    isFastSync={isFastSync}
                    headingLevel={3}
                    resetKey={sessionResetNonce}
                  />

                  {/* Season & Competition Scope Split (League vs Cup vs Friendlies — never mixed!) */}
                  {journey.competitionComparison.to && (
                    <div className="surface-recessed rounded-xl p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 type-meta">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-100">
                            {journey.toSeason} Competition Breakdown
                          </span>
                          <StatusBadge
                            tone={getSignedMetricTone(
                              journey.competitionComparison.to.competitive.xgDiff,
                            )}
                            className="font-mono"
                          >
                            Competitive: {journey.competitionComparison.to.competitive.played} GP
                            {journey.competitionComparison.to.competitive.xgDiff !== null
                              ? ` · xGD ${journey.competitionComparison.to.competitive.xgDiff > 0 ? '+' : ''}${journey.competitionComparison.to.competitive.xgDiff.toFixed(2)}`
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
                                      {gd > 0 ? '+' : ''}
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
                                            (bucket.rec.xgDiff ?? 0) > 0 ? '+' : ''
                                          }${(bucket.rec.xgDiff ?? 0).toFixed(2)})`
                                        : 'No xG data'}
                                    </span>
                                  </div>
                                </div>
                              )}
                              <div className="type-meta text-slate-400 pt-0.5">
                                {bucket.subtitle}
                              </div>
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
                          <History
                            className="h-4 w-4 text-emerald-400 shrink-0"
                            aria-hidden="true"
                          />
                          <span>Reopened Targets ({reopenedTargetsReport.items.length})</span>
                        </SectionHeading>
                        <span className="type-meta font-mono tabular-nums text-slate-300">
                          {formatDisplayDate(journey.fromDate)} →{' '}
                          {formatDisplayDate(journey.toDate)}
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
                                  Dismissed ·{' '}
                                  {AGENT_QUOTE_DISMISS_REASON_LABELS[item.dismissReason]}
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
                                  aria-label={`Keep Hidden for ${item.name}`}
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
                          Deep scouting, tactical &amp; governance review separating League, Cup
                          &amp; Friendlies — cached locally.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <ActionButton
                          variant="info"
                          size="sm"
                          disabled={aiLoading}
                          onClick={() => void handleGenerateAiBriefing(Boolean(aiBriefing))}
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
                        </ActionButton>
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

                    <p className="type-meta text-slate-400 leading-snug">
                      {PRIVACY_COPY.journeyBriefingCloudNotice}
                    </p>

                    {aiError && (
                      <InlineAiErrorBanner
                        message={aiError}
                        onRetry={() => void handleGenerateAiBriefing(true)}
                        retryDisabled={aiLoading}
                        onDismiss={() => setAiError(null)}
                        telemetrySurface="journey_briefing"
                      />
                    )}

                    {aiBriefing && (
                      <div className="space-y-3 pt-2 border-t border-slate-800 text-xs">
                        {aiBriefing.accuracyWarnings && aiBriefing.accuracyWarnings.length > 0 && (
                          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 type-meta text-amber-300 flex items-center gap-2">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 break-words">
                              Notice: {aiBriefing.accuracyWarnings.join(' · ')}
                            </span>
                          </div>
                        )}
                        <LazyBoundary
                          scopeLabel="AI Journey Briefing"
                          fallback={
                            <div
                              className="h-24 rounded-lg surface-recessed animate-pulse"
                              aria-busy="true"
                            />
                          }
                        >
                          <SaveSnapshotAiBriefingBody aiBriefing={aiBriefing} />
                        </LazyBoundary>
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
                      {(
                        [
                          [
                            'Improved',
                            'text-emerald-400',
                            journey.improved,
                            'No major upward shifts between these two saves.',
                          ],
                          [
                            'Worsened',
                            'text-rose-400',
                            journey.worsened,
                            'No downward regressions detected.',
                          ],
                          [
                            'Things To Note',
                            'text-amber-300',
                            journey.thingsToNote,
                            'No structural or governance alerts.',
                          ],
                        ] as const
                      ).map(([heading, toneCls, items, emptyText]) => (
                        <div key={heading} className="surface-recessed rounded-xl p-3 space-y-2">
                          <div className={`heading-card ${toneCls}`}>
                            {heading} ({items.length})
                          </div>
                          {items.length === 0 ? (
                            <p className="text-slate-400">{emptyText}</p>
                          ) : (
                            items.map((item, idx) => (
                              <div
                                key={idx}
                                className="space-y-0.5 border-t border-slate-800/70 pt-2 first:border-t-0 first:pt-0"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="heading-card text-white">{item.title}</span>
                                  {item.deltaLabel && (
                                    <span className={`font-mono type-meta ${toneCls} shrink-0`}>
                                      {item.deltaLabel}
                                    </span>
                                  )}
                                </div>
                                <p className="type-body text-slate-400">{item.detail}</p>
                              </div>
                            ))
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div
                      ref={detailListWrapperRef}
                      className="surface-recessed rounded-xl overflow-hidden text-xs"
                    >
                      {activeTab === 'stats' &&
                        (journey.playerStatDeltas.length === 0 ? (
                          <div className="p-4 text-slate-400">
                            No match-stat changes recorded between{' '}
                            {formatDisplayDate(diff.fromDate)} and {formatDisplayDate(diff.toDate)}.
                          </div>
                        ) : (
                          (() => {
                            const rows = journey.playerStatDeltas.map((p, index) => (
                              <div
                                key={p.uid}
                                className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${index > 0 ? 'border-t border-slate-800/70' : ''}`}
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold text-white">{p.name}</span>
                                  <span className="ml-2 text-slate-400">{p.position}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-3 font-mono type-meta tabular-nums">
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
                            ));
                            return journey.playerStatDeltas.length <=
                              DETAIL_TAB_VIRTUALIZE_THRESHOLD ? (
                              <div
                                role="region"
                                aria-label="Match-stat changes list"
                                data-testid="snapshot-diff-flow-list"
                              >
                                {rows}
                              </div>
                            ) : (
                              <VList
                                ref={detailListRef}
                                tabIndex={0}
                                role="region"
                                aria-label="Match-stat changes list"
                                className="focus-visible:outline-offset-[-2px]"
                                style={{ height: DETAIL_TAB_VIRTUAL_LIST_HEIGHT }}
                                ssrCount={DETAIL_TAB_SSR_COUNT}
                                data-testid="snapshot-diff-virtual-list"
                              >
                                {rows}
                              </VList>
                            );
                          })()
                        ))}

                      {(activeTab === 'risers' || activeTab === 'fallers') &&
                        (() => {
                          const isRisers = activeTab === 'risers';
                          const list = isRisers ? diff.risers : diff.fallers;
                          const regionLabel = isRisers
                            ? 'Star-rating risers list'
                            : 'Star-rating declines list';
                          if (list.length === 0) {
                            return (
                              <div className="p-4 text-slate-400">
                                No star-rating {isRisers ? 'risers' : 'declines'} detected between{' '}
                                {formatDisplayDate(diff.fromDate)} and{' '}
                                {formatDisplayDate(diff.toDate)}.
                              </div>
                            );
                          }
                          const rows = list.map((p, index) => (
                            <div
                              key={p.uid}
                              className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${index > 0 ? 'border-t border-slate-800/70' : ''}`}
                            >
                              <div className="min-w-0">
                                <span className="font-semibold text-white">{p.name}</span>
                                <span className="ml-2 text-slate-400">
                                  {p.position} · Age {formatAge(p.age)}
                                </span>
                              </div>
                              <div
                                className={`min-w-0 font-mono ${isRisers ? 'text-emerald-400' : 'text-rose-400'} tabular-nums`}
                              >
                                {isRisers ? '+' : ''}
                                {p.abilityDelta.toFixed(1)}★
                                {isRisers && p.potentialDelta !== 0 && (
                                  <span className="ml-2 text-sky-300">
                                    Pot {p.potentialDelta > 0 ? '+' : ''}
                                    {p.potentialDelta.toFixed(1)}★
                                  </span>
                                )}
                              </div>
                            </div>
                          ));
                          return list.length <= DETAIL_TAB_VIRTUALIZE_THRESHOLD ? (
                            <div
                              role="region"
                              aria-label={regionLabel}
                              data-testid="snapshot-diff-flow-list"
                            >
                              {rows}
                            </div>
                          ) : (
                            <VList
                              ref={detailListRef}
                              tabIndex={0}
                              role="region"
                              aria-label={regionLabel}
                              className="focus-visible:outline-offset-[-2px]"
                              style={{ height: DETAIL_TAB_VIRTUAL_LIST_HEIGHT }}
                              ssrCount={DETAIL_TAB_SSR_COUNT}
                              data-testid="snapshot-diff-virtual-list"
                            >
                              {rows}
                            </VList>
                          );
                        })()}

                      {activeTab === 'contracts' &&
                        (diff.contractChanges.length === 0 ? (
                          <div className="p-4 text-slate-400">
                            No contract expiry or wage changes detected.
                          </div>
                        ) : (
                          (() => {
                            const rows = diff.contractChanges.map((c, index) => (
                              <div
                                key={c.uid}
                                className={`flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1 px-4 py-3 ${index > 0 ? 'border-t border-slate-800/70' : ''}`}
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold text-white">{c.name}</span>
                                  <span className="ml-2 text-slate-400">{c.position}</span>
                                </div>
                                <div className="min-w-0 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono type-meta text-slate-300 tabular-nums">
                                  {c.previousExpires !== c.currentExpires && (
                                    <span className="text-sky-300">
                                      Exp: {formatDisplayDate(c.previousExpires)} →{' '}
                                      {formatDisplayDate(c.currentExpires)}
                                    </span>
                                  )}
                                  {c.wageDeltaPw !== 0 && (
                                    <span
                                      className={
                                        c.wageDeltaPw > 0 ? 'text-amber-300' : 'text-emerald-400'
                                      }
                                      title={`${formatExactWeeklyWage(c.previousWagePw, currencySymbol)} → ${formatExactWeeklyWage(c.currentWagePw, currencySymbol)}`}
                                    >
                                      {formatCompactWeeklyWageOrZero(
                                        c.previousWagePw,
                                        currencySymbol,
                                      )}{' '}
                                      →{' '}
                                      {formatCompactWeeklyWageOrZero(
                                        c.currentWagePw,
                                        currencySymbol,
                                      )}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ));
                            return diff.contractChanges.length <=
                              DETAIL_TAB_VIRTUALIZE_THRESHOLD ? (
                              <div
                                role="region"
                                aria-label="Contract changes list"
                                data-testid="snapshot-diff-flow-list"
                              >
                                {rows}
                              </div>
                            ) : (
                              <VList
                                ref={detailListRef}
                                tabIndex={0}
                                role="region"
                                aria-label="Contract changes list"
                                className="focus-visible:outline-offset-[-2px]"
                                style={{ height: DETAIL_TAB_VIRTUAL_LIST_HEIGHT }}
                                ssrCount={DETAIL_TAB_SSR_COUNT}
                                data-testid="snapshot-diff-virtual-list"
                              >
                                {rows}
                              </VList>
                            );
                          })()
                        ))}

                      {activeTab === 'arrivals' &&
                        (diff.newgens.length === 0 ? (
                          <div className="p-4 text-slate-400">
                            No new arrivals or youth intake players detected.
                          </div>
                        ) : (
                          (() => {
                            const rows = diff.newgens.map((p, index) => (
                              <div
                                key={p.uid}
                                className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${index > 0 ? 'border-t border-slate-800/70' : ''}`}
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold text-white">{p.name}</span>
                                  <span className="ml-2 text-slate-400">
                                    {p.position} · Age {formatAge(p.age)}
                                  </span>
                                </div>
                                <span className="min-w-0 font-mono type-meta text-emerald-300">
                                  New Arrival
                                  {p.abilityDelta > 0 ? ` · +${p.abilityDelta.toFixed(1)}★` : ''}
                                </span>
                              </div>
                            ));
                            return diff.newgens.length <= DETAIL_TAB_VIRTUALIZE_THRESHOLD ? (
                              <div
                                role="region"
                                aria-label="New arrivals list"
                                data-testid="snapshot-diff-flow-list"
                              >
                                {rows}
                              </div>
                            ) : (
                              <VList
                                ref={detailListRef}
                                tabIndex={0}
                                role="region"
                                aria-label="New arrivals list"
                                className="focus-visible:outline-offset-[-2px]"
                                style={{ height: DETAIL_TAB_VIRTUAL_LIST_HEIGHT }}
                                ssrCount={DETAIL_TAB_SSR_COUNT}
                                data-testid="snapshot-diff-virtual-list"
                              >
                                {rows}
                              </VList>
                            );
                          })()
                        ))}

                      {activeTab === 'departed' &&
                        (diff.formerPlayers.length === 0 ? (
                          <div className="p-3 sm:p-4 text-slate-400">
                            No squad departures detected.
                          </div>
                        ) : (
                          <div>
                            <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4 border-b border-slate-800/70">
                              {(
                                [
                                  { id: 'all', label: `All (${formerCounts.all})` },
                                  {
                                    id: 'at_new_club',
                                    label: `At New Club (${formerCounts.at_new_club})`,
                                  },
                                  { id: 'on_loan', label: `On Loan (${formerCounts.on_loan})` },
                                  {
                                    id: 'free_agent',
                                    label: `Free Agent (${formerCounts.free_agent})`,
                                  },
                                  {
                                    id: 'retired_or_removed',
                                    label: `Departed / Retired (${formerCounts.retired_or_removed})`,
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
                              (() => {
                                const rows = visibleFormer.map((p, index) => {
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
                                      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 py-3 sm:px-4 ${index > 0 ? 'border-t border-slate-800/70' : ''}`}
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
                                });
                                return visibleFormer.length <= DETAIL_TAB_VIRTUALIZE_THRESHOLD ? (
                                  <div
                                    role="region"
                                    aria-label="Former players list"
                                    data-testid="snapshot-diff-flow-list"
                                  >
                                    {rows}
                                  </div>
                                ) : (
                                  <VList
                                    ref={detailListRef}
                                    tabIndex={0}
                                    role="region"
                                    aria-label="Former players list"
                                    className="focus-visible:outline-offset-[-2px]"
                                    style={{ height: DETAIL_TAB_VIRTUAL_LIST_HEIGHT }}
                                    ssrCount={DETAIL_TAB_SSR_COUNT}
                                    data-testid="snapshot-diff-virtual-list"
                                  >
                                    {rows}
                                  </VList>
                                );
                              })()
                            )}
                          </div>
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
  },
);
SaveSnapshotDiffPanel.displayName = 'SaveSnapshotDiffPanel';
