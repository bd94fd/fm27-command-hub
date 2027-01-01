/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Award,
  Download,
  FileText,
  Pin,
  PlaneTakeoff,
  ShieldCheck,
  Sparkles,
  Star,
  Trophy,
  UserRound,
  Users,
} from 'lucide-react';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import { getStatusBadgeClass } from '../design/statusTokens';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import { ToggleButton } from './ToggleButton';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type {
  ClubGovernanceState,
  CompetitionRegistrationRules,
  DecodedLoanedOutPlayer,
  DivisionBenchmarks,
} from '../types/fmSave';
import { useCurrency } from '../context/CurrencyContext';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { useRovingTablist } from '../hooks/useRovingTablist';
import { buildSeasonRecapInput, useSeasonRecapReport } from '../hooks/useSeasonRecapReport';
import { feedback } from '../utils/feedbackBus';
import { getBalancedGridLayout } from '../utils/balancedGrid';
import { formatDisplayDate, formatPlayedMinutes } from '../utils/formatting';
import type { ManagerFinancesSnapshot } from '../utils/managerReportCard';
import {
  buildManagerReportCardInput,
  buildSeasonDataGraphicsInput,
  buildSeasonRecapPrompt,
  enrichSeasonRecapForExport,
  type GradedLoanedOutPlayer,
  type GradedSquadPlayer,
  type SeasonGradeLetter,
  type SeasonPositionGroup,
  type SeasonRecapLeagueSnapshot,
} from '../utils/seasonRecapAwards';
import { isActiveClubPlayer } from '../utils/loanSemantics';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import {
  captureEvent,
  reportWorkflowFailure,
  type SeasonRecapTabSourceValue,
} from '../utils/telemetry';
import { InlineLazyFallback, LazyBoundary } from './LazyBoundary';

const ManagerReportCardPanel = createRetryableLazy(
  () => import('./ManagerReportCardPanel').then((m) => ({ default: m.ManagerReportCardPanel })),
  'SeasonRecapAwardsCard:ManagerReportCardPanel',
);
const SeasonDataGraphicsPanel = createRetryableLazy(
  () => import('./SeasonDataGraphicsPanel').then((m) => ({ default: m.SeasonDataGraphicsPanel })),
  'SeasonRecapAwardsCard:SeasonDataGraphicsPanel',
);
const BestXiPitchCard = createRetryableLazy(
  () => import('./BestXiPitchCard').then((m) => ({ default: m.BestXiPitchCard })),
  'SeasonRecapAwardsCard:BestXiPitchCard',
);
const SeasonPlayerSpotlightPanel = createRetryableLazy(
  () =>
    import('./SeasonPlayerSpotlightPanel').then((m) => ({ default: m.SeasonPlayerSpotlightPanel })),
  'SeasonRecapAwardsCard:SeasonPlayerSpotlightPanel',
);
const SeasonTurningPointsPanel = createRetryableLazy(
  () => import('./SeasonTurningPointsPanel').then((m) => ({ default: m.SeasonTurningPointsPanel })),
  'SeasonRecapAwardsCard:SeasonTurningPointsPanel',
);

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface SeasonRecapAwardsCardProps {
  clubName: string;
  saveDate: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  loansOut?: ReadonlyArray<DecodedLoanedOutPlayer> | null;
  leagueStanding?: SeasonRecapLeagueSnapshot | null;
  bankBalance?: number | null;
  finances?: ManagerFinancesSnapshot | null;
  governance?: Partial<ClubGovernanceState> | null;
  divisionBenchmarks?: DivisionBenchmarks | null;
  competitionRules?: CompetitionRegistrationRules | null;
  runwayLabel?: string | null;
  tacticFormation?: string | null;
  isDemoMode?: boolean;
  isFastSync?: boolean;
  onRequestFullSync?: () => void;
  onRequestImport?: () => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
  onAskAnalyst?: (prompt: string) => void;
  onOpenConquestDex?: () => void;
}

type RecapTabId =
  | 'overview'
  | 'manager_card'
  | 'data_graphics'
  | 'turning_points'
  | 'best_xi'
  | 'squad_grades'
  | 'loaned_out'
  | 'player_spotlight';
type SpotlightScope = 'squad' | 'loaned_out';
type GradeFilterValue = 'ALL' | 'S' | 'A' | 'B' | 'C' | 'D-F';
type PositionFilterValue = 'ALL' | SeasonPositionGroup;
type SquadSortKey = 'score' | 'rating' | 'minutes' | 'ga';

const RECAP_TAB_IDS: readonly RecapTabId[] = [
  'overview',
  'manager_card',
  'data_graphics',
  'turning_points',
  'best_xi',
  'squad_grades',
  'loaned_out',
  'player_spotlight',
];
const POSITION_FILTER_OPTIONS: ReadonlyArray<{ id: PositionFilterValue; label: string }> = [
  { id: 'ALL', label: 'All Positions' },
  { id: 'GK', label: 'GK' },
  { id: 'DEF', label: 'DEF' },
  { id: 'MID', label: 'MID' },
  { id: 'FWD', label: 'FWD' },
];
const SQUAD_SORT_COLUMNS: ReadonlyArray<{ key: SquadSortKey; label: string; alignRight: boolean }> =
  [
    { key: 'score', label: 'Score', alignRight: false },
    { key: 'rating', label: 'Avg Rating', alignRight: true },
    { key: 'minutes', label: 'Mins', alignRight: true },
    { key: 'ga', label: 'G / A', alignRight: true },
  ];

function getGradeBadgeClasses(grade: SeasonGradeLetter): string {
  if (grade === 'S' || grade === 'A') {
    return getStatusBadgeClass('positive');
  }
  if (grade === 'B') {
    return getStatusBadgeClass('info');
  }
  if (grade === 'C') {
    return getStatusBadgeClass('warning');
  }
  return getStatusBadgeClass('critical');
}

function getScoreBarColor(grade: SeasonGradeLetter): string {
  if (grade === 'S' || grade === 'A') return 'bg-emerald-400';
  if (grade === 'B') return 'bg-sky-400';
  if (grade === 'C') return 'bg-amber-400';
  return 'bg-rose-400';
}

function getRatingTextClass(rating: number | null): string {
  if (rating === null) return 'text-slate-400';
  if (rating >= 7.15) return 'text-emerald-300';
  if (rating >= 6.85) return 'text-slate-100';
  return 'text-slate-400';
}

function matchesGradeFilter(grade: SeasonGradeLetter, filter: GradeFilterValue): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'D-F') return grade === 'D' || grade === 'F';
  return grade === filter;
}

function sortSquadPlayers(
  rows: ReadonlyArray<GradedSquadPlayer>,
  sortBy: SquadSortKey,
  sortDir: 'desc' | 'asc',
): GradedSquadPlayer[] {
  const dir = sortDir === 'desc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let diff = 0;
    if (sortBy === 'score') {
      diff = b.score - a.score;
    } else if (sortBy === 'rating') {
      diff = (b.rating ?? -1) - (a.rating ?? -1);
    } else if (sortBy === 'minutes') {
      diff = b.minutes - a.minutes;
    } else {
      diff = b.goals + b.assists - (a.goals + a.assists);
    }
    if (diff !== 0) return diff * dir;
    return b.score - a.score || a.name.localeCompare(b.name);
  });
}

const SeasonRecapAwardsCardInner: React.FC<SeasonRecapAwardsCardProps> = ({
  clubName,
  saveDate,
  players,
  matches,
  loansOut,
  leagueStanding,
  bankBalance,
  finances,
  governance,
  divisionBenchmarks,
  competitionRules,
  runwayLabel,
  tacticFormation,
  isDemoMode = false,
  isFastSync = false,
  onRequestFullSync,
  onRequestImport,
  onSelectPlayer,
  onAskAnalyst,
  onOpenConquestDex,
}) => {
  const { currencySymbol } = useCurrency();
  const [activeTab, setActiveTab] = useState<RecapTabId>('overview');
  const [selectedFormation, setSelectedFormation] = useState<string | null>(null);
  const [gradeFilter, setGradeFilter] = useState<GradeFilterValue>('ALL');
  const [positionFilter, setPositionFilter] = useState<PositionFilterValue>('ALL');
  const [sortBy, setSortBy] = useState<SquadSortKey>('score');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [spotlightScope, setSpotlightScope] = useState<SpotlightScope>('squad');
  const [spotlightSquadId, setSpotlightSquadId] = useState<string | null>(null);
  const [spotlightLoaneeUid, setSpotlightLoaneeUid] = useState<number | null>(null);
  const { registerTarget: registerGradeFocusTarget, requestFocus: requestGradeFocus } =
    useInlineFocusHandoff();
  const [exportingFormat, setExportingFormat] = useState<'html' | 'markdown' | null>(null);
  const exportInFlightRef = useRef(false);
  const pendingFocusTabRef = useRef<RecapTabId | null>(null);

  const recapInput = useMemo(
    () =>
      buildSeasonRecapInput(
        {
          clubName,
          saveDate,
          players,
          matches,
          loansOut,
          leagueStanding,
          bankBalance,
          finances,
          governance,
          divisionBenchmarks,
          runwayLabel,
          tacticFormation,
          currencySymbol,
          isFastSync: Boolean(isFastSync),
        },
        currencySymbol,
      ),
    [
      clubName,
      saveDate,
      players,
      matches,
      loansOut,
      leagueStanding,
      bankBalance,
      finances,
      governance,
      divisionBenchmarks,
      runwayLabel,
      tacticFormation,
      currencySymbol,
      isFastSync,
    ],
  );

  const report = useSeasonRecapReport(recapInput);

  const managerReportCardInput = useMemo(
    () => buildManagerReportCardInput(recapInput, report),
    [recapInput, report],
  );
  const dataGraphicsInput = useMemo(
    () => buildSeasonDataGraphicsInput(recapInput, report),
    [recapInput, report],
  );

  const handleTabChange = (nextTab: RecapTabId, source: SeasonRecapTabSourceValue) => {
    if (nextTab === activeTab) return;
    if (source === 'side_card') {
      pendingFocusTabRef.current = nextTab;
    }
    setActiveTab(nextTab);
    captureEvent('season_recap_tab_changed', { tab: nextTab, source });
  };

  const tablist = useRovingTablist<RecapTabId>({
    items: RECAP_TAB_IDS,
    activeId: activeTab,
    onChange: (nextTab) => handleTabChange(nextTab, 'tablist'),
    ariaLabel: 'Season recap sections',
    idPrefix: 'season-recap',
  });

  useIsomorphicLayoutEffect(() => {
    if (pendingFocusTabRef.current !== activeTab) return;
    pendingFocusTabRef.current = null;
    tablist.focusTab(activeTab);
  }, [activeTab, tablist]);

  const squadGrades = report.squadGrades ?? [];
  const loanedOutGrades = report.loanedOutGrades ?? [];
  const formationComparison = report.formationComparison ?? null;
  const formationCount = formationComparison?.rankings.length ?? 0;

  const gradeCounts = useMemo(() => {
    const counts = { S: 0, A: 0, B: 0, C: 0, 'D-F': 0 };
    for (const p of squadGrades) {
      if (p.grade === 'D' || p.grade === 'F') {
        counts['D-F'] += 1;
      } else {
        counts[p.grade] += 1;
      }
    }
    return counts;
  }, [squadGrades]);

  const filteredSquadGrades = useMemo(() => {
    const filtered = squadGrades.filter(
      (p) =>
        matchesGradeFilter(p.grade, gradeFilter) &&
        (positionFilter === 'ALL' || p.positionGroup === positionFilter),
    );
    return sortSquadPlayers(filtered, sortBy, sortDir);
  }, [squadGrades, gradeFilter, positionFilter, sortBy, sortDir]);

  const { playerById, playerByUid, bestXiPlayerByUid, selectableBestXiUids } = useMemo(() => {
    const byId = new Map<string, PlayerRecord>();
    const byUid = new Map<number, PlayerRecord>();
    const bestXiByUid = new Map<number, PlayerRecord>();
    const activePlayers = players.filter((p) => isActiveClubPlayer(p));

    for (const player of players) {
      byId.set(player.id, player);
      if (typeof player.uid === 'number' && Number.isFinite(player.uid) && player.uid > 0) {
        byUid.set(player.uid, player);
      }
    }

    activePlayers.forEach((player, idx) => {
      const slotUid =
        typeof player.uid === 'number' && Number.isFinite(player.uid) && player.uid > 0
          ? player.uid
          : idx + 1;
      bestXiByUid.set(slotUid, player);
    });

    return {
      playerById: byId,
      playerByUid: byUid,
      bestXiPlayerByUid: bestXiByUid,
      selectableBestXiUids: new Set(bestXiByUid.keys()),
    };
  }, [players]);

  const handleSelectBestXiPlayer = useCallback(
    (uid: number) => {
      if (!onSelectPlayer) return;
      const matched = bestXiPlayerByUid.get(uid) ?? playerByUid.get(uid);
      if (matched) {
        onSelectPlayer(matched);
      }
    },
    [bestXiPlayerByUid, onSelectPlayer, playerByUid],
  );

  const conquestSummary = report.conquestSummary ?? null;

  if (!report.hasData) {
    return null;
  }

  const activeFormationKey =
    selectedFormation ?? formationComparison?.optimalFormation ?? report.bestXi?.formation ?? null;
  const activeBestXiLineup =
    (formationComparison && activeFormationKey
      ? formationComparison.rankings.find((r) => r.formation === activeFormationKey)?.lineup
      : null) ??
    formationComparison?.optimalLineup ??
    report.bestXi ??
    null;

  const topFormationRank = formationComparison?.rankings[0] ?? null;
  const topLoanedOutPlayer: GradedLoanedOutPlayer | null = loanedOutGrades[0] ?? null;

  const emitGradesFilter = (
    control: 'grade' | 'position' | 'sort' | 'reset',
    next: {
      grade_filter?: GradeFilterValue;
      position_filter?: PositionFilterValue;
      sort_key?: SquadSortKey;
    } = {},
  ) => {
    captureEvent('season_recap_grades_filtered', {
      control,
      grade_filter: next.grade_filter ?? gradeFilter,
      position_filter: next.position_filter ?? positionFilter,
      sort_key: next.sort_key ?? sortBy,
    });
  };

  const handleGradeFilterChange = (nextGrade: GradeFilterValue) => {
    if (nextGrade === gradeFilter) return;
    setGradeFilter(nextGrade);
    emitGradesFilter('grade', { grade_filter: nextGrade });
  };

  const handlePositionFilterChange = (nextPosition: PositionFilterValue) => {
    if (nextPosition === positionFilter) return;
    setPositionFilter(nextPosition);
    emitGradesFilter('position', { position_filter: nextPosition });
  };

  const handleSortSelectChange = (nextSort: SquadSortKey) => {
    if (nextSort === sortBy) return;
    setSortBy(nextSort);
    setSortDir('desc');
    emitGradesFilter('sort', { sort_key: nextSort });
  };

  const handleResetGradeFilters = () => {
    if (gradeFilter === 'ALL' && positionFilter === 'ALL') return;
    if (activeTab === 'squad_grades') {
      requestGradeFocus(['grade-filter:ALL', 'grade-sort']);
    }
    setGradeFilter('ALL');
    setPositionFilter('ALL');
    emitGradesFilter('reset', { grade_filter: 'ALL', position_filter: 'ALL' });
  };

  const handleColumnSort = (column: SquadSortKey) => {
    if (sortBy === column) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(column);
      setSortDir('desc');
    }
    emitGradesFilter('sort', { sort_key: column });
  };

  const runExport = async (format: 'html' | 'markdown') => {
    if (exportInFlightRef.current) return;
    exportInFlightRef.current = true;
    setExportingFormat(format);
    const isHtml = format === 'html';
    const label = isHtml ? 'HTML' : 'Markdown';
    const reportExportFailure = (stage: 'download' | 'load_export_module', error?: unknown) => {
      reportWorkflowFailure({
        scope: 'season_recap.export',
        stage,
        message: `Season Recap ${format} export failed`,
        error,
        context: { operation: 'season_recap', fileType: format },
        event: {
          name: 'report_export_failed',
          properties: {
            report_kind: 'season_recap',
            format,
            stage: stage === 'load_export_module' ? 'prepare' : 'download',
          },
        },
      });
      feedback.error(`Could not export the Season Recap ${label} in this browser.`);
    };
    try {
      const [
        { buildChronicleExportFilename, buildSeasonRecapHtml, buildSeasonRecapMarkdown },
        { downloadTextFile },
      ] = await Promise.all([
        import('../utils/chronicleExport'),
        import('../utils/reportDelivery'),
      ]);
      const exportReport = await enrichSeasonRecapForExport(report, recapInput);
      const exportOptions = {
        isDemoMode,
        selectedFormation: activeBestXiLineup?.formation ?? selectedFormation,
      };
      const content = isHtml
        ? buildSeasonRecapHtml(exportReport, exportOptions)
        : buildSeasonRecapMarkdown(exportReport, exportOptions);
      const filename = buildChronicleExportFilename(
        report.clubName,
        report.saveDate,
        'season-recap',
        isHtml ? 'html' : 'md',
        isDemoMode,
      );
      if (downloadTextFile(filename, content, isHtml ? 'text/html' : 'text/markdown')) {
        captureEvent('report_exported', { report_kind: 'season_recap', format });
        feedback.success(`Season recap ${label} exported.`);
      } else {
        reportExportFailure('download');
      }
    } catch (error) {
      reportExportFailure('load_export_module', error);
    } finally {
      exportInFlightRef.current = false;
      setExportingFormat(null);
    }
  };

  const handleExportHtml = () => runExport('html');
  const handleExportMarkdown = () => runExport('markdown');

  const openSquadPlayerInSpotlight = (
    playerId: string | null,
    options: { resetFiltersIfHidden?: boolean } = {},
  ) => {
    if (
      options.resetFiltersIfHidden &&
      playerId &&
      !filteredSquadGrades.some((p) => p.id === playerId)
    ) {
      setGradeFilter('ALL');
      setPositionFilter('ALL');
    }
    setSpotlightScope('squad');
    setSpotlightSquadId(playerId ?? filteredSquadGrades[0]?.id ?? squadGrades[0]?.id ?? null);
    handleTabChange('player_spotlight', 'side_card');
  };

  const openLoaneeInSpotlight = (loaneeUid: number | null) => {
    setSpotlightScope('loaned_out');
    setSpotlightLoaneeUid(loaneeUid ?? loanedOutGrades[0]?.uid ?? null);
    handleTabChange('player_spotlight', 'side_card');
  };

  const tabLabels: Record<RecapTabId, string> = {
    overview: 'Overview & Awards',
    manager_card: report.managerReportCard?.overallGrade
      ? `Manager Card (${report.managerReportCard.overallGrade})`
      : 'Manager Card',
    data_graphics: 'Data Graphics',
    turning_points: 'Turning Points',
    best_xi: formationCount > 0 ? `Best XI Lab (${formationCount})` : 'Best XI Lab',
    squad_grades: `Squad Grades (${squadGrades.length})`,
    loaned_out: `Loaned Out (${loanedOutGrades.length})`,
    player_spotlight: 'Player Spotlight',
  };

  const gradeFilterOptions: ReadonlyArray<{ id: GradeFilterValue; label: string }> = [
    { id: 'ALL', label: 'All' },
    { id: 'S', label: `S (${gradeCounts.S})` },
    { id: 'A', label: `A (${gradeCounts.A})` },
    { id: 'B', label: `B (${gradeCounts.B})` },
    { id: 'C', label: `C (${gradeCounts.C})` },
    { id: 'D-F', label: `D-F (${gradeCounts['D-F']})` },
  ];

  const renderSideSummaryCards = () => (
    <aside aria-label="Season recap highlights" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {topFormationRank && formationComparison && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 sm:p-4 flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-2 min-w-0">
            <div className="type-label uppercase text-slate-400">Best XI Formation Leader</div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone="info" size="sm" className="font-mono">
                {topFormationRank.formation}
              </StatusBadge>
              <div className="font-mono text-lg font-bold text-slate-100 tabular-nums">
                {topFormationRank.totalScore} pts
              </div>
            </div>
            <p className="font-mono type-meta text-emerald-300">
              {topFormationRank.isActiveTactic
                ? `Matches active ${formationComparison.activeFormation}`
                : `${topFormationRank.deltaVsActive >= 0 ? '+' : ''}${topFormationRank.deltaVsActive} vs active ${formationComparison.activeFormation}`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleTabChange('best_xi', 'side_card')}
            className="min-h-[44px] desktop-shell:min-h-[32px] max-w-full text-left font-mono type-meta font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
          >
            Compare all {formationCount} formations →
          </button>
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 sm:p-4 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-2">
            <span className="type-label uppercase text-slate-400">Loaned-Out Top Performer</span>
            <PlaneTakeoff className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-hidden="true" />
          </div>
          {topLoanedOutPlayer ? (
            <>
              <div className="text-sm font-semibold text-slate-100">{topLoanedOutPlayer.name}</div>
              <p className="font-mono type-meta text-slate-400 tabular-nums">
                {topLoanedOutPlayer.position} ·{' '}
                {topLoanedOutPlayer.rating !== null
                  ? `${topLoanedOutPlayer.rating.toFixed(2)} Avg Rating`
                  : 'Unrated'}{' '}
                · {topLoanedOutPlayer.score} Score
              </p>
            </>
          ) : (
            <p className="type-body text-slate-400">
              {report.statsPending
                ? 'Loaned-out season stats await a Full Sync.'
                : 'No club-owned players currently away on loan.'}
            </p>
          )}
        </div>
        {topLoanedOutPlayer && (
          <button
            type="button"
            onClick={() => handleTabChange('loaned_out', 'side_card')}
            className="min-h-[44px] desktop-shell:min-h-[32px] max-w-full text-left font-mono type-meta font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
          >
            View in Loaned Out ({loanedOutGrades.length}) →
          </button>
        )}
      </div>
    </aside>
  );

  return (
    <section
      aria-label="Season Recap and Awards"
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <SectionHeading level={2} scale="section" className="text-white">
              Season Recap &amp; Awards
            </SectionHeading>
            <span className="rounded-md border border-slate-700 bg-slate-900/70 px-2 py-0.5 font-mono type-meta text-slate-300">
              {formatDisplayDate(report.saveDate)}
            </span>
            {activeTab !== 'overview' && report.record.played > 0 && (
              <div
                data-testid="season-recap-compact-telemetry"
                className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-slate-800 bg-slate-900/50 px-2 py-0.5 font-mono type-meta tabular-nums text-slate-300"
              >
                <span className="text-slate-100 font-semibold">
                  {report.record.wins}-{report.record.draws}-{report.record.losses}
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="text-emerald-300 font-semibold">
                  {report.record.ppg !== null ? report.record.ppg.toFixed(2) : '--'} PPG
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="text-slate-100">
                  {report.record.goalsFor}:{report.record.goalsAgainst}
                </span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="text-sky-300">{report.record.cleanSheets} CS</span>
              </div>
            )}
          </div>
          {activeTab === 'overview' && (
            <>
              <p className="text-xs text-slate-200 font-medium">{report.headline}</p>
              {report.financeLine && (
                <p className="type-body text-slate-400">{report.financeLine}</p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <button
            type="button"
            onClick={() => void handleExportHtml()}
            disabled={exportingFormat !== null}
            aria-busy={exportingFormat === 'html'}
            className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 text-slate-100 hover:border-sky-500/60 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>Export HTML</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportMarkdown()}
            disabled={exportingFormat !== null}
            aria-busy={exportingFormat === 'markdown'}
            className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 text-slate-100 hover:border-sky-500/60 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-medium inline-flex items-center gap-2 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            <span>Export Markdown</span>
          </button>
          {onAskAnalyst && (
            <button
              type="button"
              onClick={() => {
                captureEvent('analyst_handoff_clicked', { surface: 'season_recap' });
                onAskAnalyst(buildSeasonRecapPrompt(report));
              }}
              className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg border border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 text-xs font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>AI Season Story</span>
            </button>
          )}
        </div>
      </div>

      {/* 8-Tab Horizontal Navigation Bar */}
      <div
        {...tablist.getTablistProps()}
        className="flex items-center gap-2 border-b border-slate-800 overflow-x-auto no-scrollbar"
      >
        {RECAP_TAB_IDS.map((tabId, index) => {
          const isSelected = activeTab === tabId;
          return (
            <button
              key={tabId}
              {...tablist.getTabProps(tabId, index)}
              className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 font-mono text-xs font-semibold whitespace-nowrap border-b-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isSelected
                  ? 'border-sky-500 text-sky-400'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              {tabLabels[tabId]}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Overview & Awards */}
      {activeTab === 'overview' && (
        <div {...tablist.getPanelProps('overview')} className="space-y-3">
          {/* Compact Competitive Summary Strip (fluid auto-fit holds 2x2 on 100% mobile and collapses to 1-col at 200% zoom) */}
          {report.record.played > 0 && (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] sm:grid-cols-4 gap-2 text-center">
              <div className="min-w-0 rounded-lg border border-slate-800 bg-slate-900/50 p-2">
                <div className="type-label uppercase text-slate-400">Record</div>
                <div className="mt-0.5 type-kpi-value text-slate-100 tabular-nums">
                  {report.record.wins}-{report.record.draws}-{report.record.losses}
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-slate-800 bg-slate-900/50 p-2">
                <div className="type-label uppercase text-slate-400">PPG</div>
                <div className="mt-0.5 type-kpi-value text-emerald-300 tabular-nums">
                  {report.record.ppg !== null ? report.record.ppg.toFixed(2) : '--'}
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-slate-800 bg-slate-900/50 p-2">
                <div className="type-label uppercase text-slate-400">Goals</div>
                <div className="mt-0.5 type-kpi-value text-slate-100 tabular-nums">
                  {report.record.goalsFor}:{report.record.goalsAgainst}
                </div>
              </div>
              <div className="min-w-0 rounded-lg border border-slate-800 bg-slate-900/50 p-2">
                <div className="type-label uppercase text-slate-400">Clean Sheets</div>
                <div className="mt-0.5 type-kpi-value text-sky-300 tabular-nums">
                  {report.record.cleanSheets}
                </div>
              </div>
            </div>
          )}
          {report.awards.length > 0 ? (
            (() => {
              const awardsGrid = getBalancedGridLayout(report.awards.length, 'viewport');
              return (
                <div className={awardsGrid.containerClass}>
                  {report.awards.map((award, index) => {
                    const matchedGradedPlayer = award.playerId
                      ? (squadGrades.find((p) => p.id === award.playerId) ?? null)
                      : null;
                    const isInteractive = Boolean(matchedGradedPlayer);
                    const spanClass = awardsGrid.getItemClass(index);
                    const awardBody = (
                      <>
                        <div className="flex items-center gap-2 type-label font-bold uppercase tracking-wider text-amber-400">
                          <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{award.title}</span>
                        </div>
                        <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0 heading-card text-slate-100">
                          <span className="break-words">{award.winnerName}</span>
                          {award.position ? (
                            <span className="font-mono type-meta font-normal text-slate-400 break-words">
                              ({award.position})
                            </span>
                          ) : null}
                        </div>
                        <div className="font-mono type-meta text-emerald-300">
                          {award.statHighlight}
                        </div>
                        <p className="type-body text-slate-400 leading-relaxed">
                          {award.rationale}
                        </p>
                      </>
                    );

                    if (isInteractive && matchedGradedPlayer) {
                      return (
                        <button
                          key={award.id}
                          type="button"
                          onClick={() =>
                            openSquadPlayerInSpotlight(matchedGradedPlayer.id, {
                              resetFiltersIfHidden: true,
                            })
                          }
                          className={`w-full min-w-0 text-left rounded-lg border border-slate-800 bg-slate-900/50 p-3 space-y-1 transition-colors hover:border-sky-500/50 hover:bg-slate-800/70 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${spanClass}`.trim()}
                        >
                          {awardBody}
                        </button>
                      );
                    }

                    return (
                      <div
                        key={award.id}
                        className={`min-w-0 rounded-lg border border-slate-800 bg-slate-900/50 p-3 space-y-1 ${spanClass}`.trim()}
                      >
                        {awardBody}
                      </div>
                    );
                  })}
                </div>
              );
            })()
          ) : report.statsPending ? (
            <PartialSaveNotice
              variant="inline"
              tone="amber"
              testId="season-recap-overview-fast-sync-notice"
              title="Season stats pending (Fast Sync)"
              description="Fast Sync skips match records and player season stats. Run a Full Sync to unlock club awards and competitive records."
              onAction={onRequestFullSync}
              telemetryEventName="full_sync_cta_clicked"
              telemetrySource="season_recap"
            />
          ) : (
            <p className="type-body text-slate-400">
              No season awards recorded yet. Play competitive fixtures to unlock club awards.
            </p>
          )}

          {report.matchOfTheSeason && (
            <section
              aria-label="Match of the Season"
              data-purpose="season-recap-match-of-the-season"
              className="rounded-xl border border-amber-500/35 bg-slate-900/50 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 type-label font-bold uppercase tracking-wider text-amber-400">
                  <Star className="w-4 h-4 fill-current shrink-0" aria-hidden="true" />
                  <span>Match of the Season</span>
                </div>
                <StatusBadge tone="neutral" size="sm" className="inline-flex items-center gap-1">
                  <Pin className="w-3.5 h-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                  <span>Pinned from Match Log</span>
                </StatusBadge>
              </div>
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pt-1">
                <div className="space-y-1 min-w-0">
                  <div className="font-mono text-xl sm:text-2xl font-bold tabular-nums text-slate-100 break-words">
                    {report.matchOfTheSeason.score} vs {report.matchOfTheSeason.opponent} (
                    {report.matchOfTheSeason.venue})
                    {report.matchOfTheSeason.wentToExtraTime ? ' AET' : ''}
                  </div>
                  <p className="font-mono type-meta tabular-nums text-slate-400">
                    {report.matchOfTheSeason.competition} ·{' '}
                    {formatDisplayDate(report.matchOfTheSeason.date)}
                    {report.matchOfTheSeason.xGFor !== null &&
                    report.matchOfTheSeason.xGAgainst !== null
                      ? ` · ${report.matchOfTheSeason.xGFor.toFixed(2)} xG vs ${report.matchOfTheSeason.xGAgainst.toFixed(2)} xGA`
                      : ''}
                  </p>
                </div>
                {report.matchOfTheSeason.managerNote && (
                  <blockquote className="lg:max-w-xl surface-recessed border-l-2 border-amber-500 px-4 py-3 rounded-r-lg">
                    <p className="type-body text-slate-200 italic break-words">
                      &ldquo;{report.matchOfTheSeason.managerNote}&rdquo;
                    </p>
                  </blockquote>
                )}
              </div>
            </section>
          )}

          {conquestSummary && conquestSummary.totalMatches > 0 && (
            <div
              data-purpose="season-recap-conquest-summary"
              className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <SectionHeading level={3} scale="card" className="text-slate-100">
                    Opponent Conquest &amp; Nemesis
                  </SectionHeading>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono type-meta text-slate-400 tabular-nums">
                    {conquestSummary.totalOpponents} clubs faced
                  </span>
                  {onOpenConquestDex && (
                    <button
                      type="button"
                      onClick={onOpenConquestDex}
                      className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 font-mono type-meta font-semibold text-emerald-300 hover:bg-emerald-500/15 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      Open Conquest Dex →
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-800 surface-recessed p-3 sm:p-4 min-w-0 flex flex-col justify-between gap-1.5">
                  <div className="type-label uppercase text-slate-400">Clubs Beaten</div>
                  <div className="type-kpi-value text-emerald-300">
                    {conquestSummary.beatenCount} / {conquestSummary.totalOpponents}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 surface-recessed p-3 sm:p-4 min-w-0 flex flex-col justify-between gap-1.5">
                  <div className="type-label uppercase text-slate-400">Away Conquered</div>
                  <div className="type-kpi-value text-sky-300">
                    {conquestSummary.awayConqueredCount}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 surface-recessed p-3 sm:p-4 min-w-0 flex flex-col justify-between gap-1.5">
                  <div className="type-label uppercase text-slate-400">Current Nemesis</div>
                  {conquestSummary.nemesis ? (
                    (() => {
                      const nemesisText = `${conquestSummary.nemesis.opponent} (${conquestSummary.nemesis.wins}W-${conquestSummary.nemesis.draws}D-${conquestSummary.nemesis.losses}L)`;
                      return (
                        <div className="flex items-center gap-1.5 type-kpi-value text-amber-300 min-w-0">
                          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span className="truncate" title={nemesisText}>
                            {nemesisText}
                          </span>
                        </div>
                      );
                    })()
                  ) : (
                    <div className="type-kpi-value text-slate-400">None</div>
                  )}
                </div>
                <div className="rounded-xl border border-slate-800 surface-recessed p-3 sm:p-4 min-w-0 flex flex-col justify-between gap-1.5">
                  <div className="type-label uppercase text-slate-400">Streaks</div>
                  <div className="type-kpi-value flex flex-wrap items-baseline gap-x-1.5 text-slate-200">
                    <span className="text-emerald-300">
                      {conquestSummary.longestUnbeatenStreak} unbeaten
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-rose-300">
                      {conquestSummary.longestWinlessStreak} winless
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {((topFormationRank && formationComparison) || topLoanedOutPlayer) && (
            <div
              data-testid="season-recap-overview-shortcuts"
              className={`grid grid-cols-1 gap-3 ${
                topFormationRank && formationComparison && topLoanedOutPlayer
                  ? 'sm:grid-cols-2'
                  : ''
              }`.trim()}
            >
              {topFormationRank && formationComparison && (
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="type-label uppercase text-slate-400">Top Best XI Formation</div>
                    <div className="heading-card text-slate-100">
                      {topFormationRank.formation}{' '}
                      <span className="font-mono text-emerald-300 tabular-nums">
                        ({topFormationRank.totalScore} pts)
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleTabChange('best_xi', 'side_card')}
                    className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-sky-500/40 bg-sky-500/10 font-mono type-meta font-semibold text-sky-300 cursor-pointer"
                  >
                    Open Best XI Lab →
                  </button>
                </div>
              )}

              {topLoanedOutPlayer && (
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="type-label uppercase text-slate-400">Loaned-Out Leader</div>
                    <div className="heading-card text-slate-100">
                      {topLoanedOutPlayer.name}{' '}
                      <span className="font-mono text-emerald-300 tabular-nums">
                        ({topLoanedOutPlayer.grade} · {topLoanedOutPlayer.score})
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleTabChange('loaned_out', 'side_card')}
                    className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 font-mono type-meta font-semibold text-amber-300 cursor-pointer"
                  >
                    View Loaned Out ({loanedOutGrades.length}) →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Manager Card & Style Fingerprint */}
      {activeTab === 'manager_card' && (
        <div {...tablist.getPanelProps('manager_card')} className="space-y-3">
          {report.statsPending && (
            <PartialSaveNotice
              variant="inline"
              tone="amber"
              testId="season-recap-manager-card-fast-sync-notice"
              title="Manager grades pending (Fast Sync)"
              description="Fast Sync skips match records and player season stats. Run a Full Sync to unlock your overall manager grade, match-based subjects, and full Style Fingerprint."
              onAction={onRequestFullSync}
              telemetryEventName="full_sync_cta_clicked"
              telemetrySource="season_recap"
            />
          )}
          {report.managerReportCard || managerReportCardInput ? (
            <LazyBoundary
              scopeLabel="Manager Report Card"
              fallback={<InlineLazyFallback label="Manager Report Card" tall />}
            >
              <ManagerReportCardPanel
                reportCard={report.managerReportCard}
                reportCardInput={managerReportCardInput}
                clubName={report.clubName}
              />
            </LazyBoundary>
          ) : null}
        </div>
      )}

      {/* Tab 3: Season Data Graphics */}
      {activeTab === 'data_graphics' && (
        <div {...tablist.getPanelProps('data_graphics')} className="space-y-3">
          {report.statsPending && (
            <PartialSaveNotice
              variant="inline"
              tone="amber"
              testId="season-recap-data-graphics-fast-sync-notice"
              title="Match charts pending (Fast Sync)"
              description="Fast Sync skips match logs. Run a Full Sync to unlock match-by-match goal margins, monthly points, and 6-match rolling PPG."
              onAction={onRequestFullSync}
              telemetryEventName="full_sync_cta_clicked"
              telemetrySource="season_recap"
            />
          )}
          {report.dataGraphics || dataGraphicsInput ? (
            <LazyBoundary
              scopeLabel="Season Data Graphics"
              fallback={<InlineLazyFallback label="Season Data Graphics" tall />}
            >
              <SeasonDataGraphicsPanel
                graphics={report.dataGraphics}
                graphicsInput={dataGraphicsInput}
                statsPending={report.statsPending}
              />
            </LazyBoundary>
          ) : null}
        </div>
      )}

      {/* Tab 4: Turning Points Simulator */}
      {activeTab === 'turning_points' && (
        <div {...tablist.getPanelProps('turning_points')} className="space-y-3">
          <LazyBoundary
            scopeLabel="Turning Points Simulator"
            fallback={<InlineLazyFallback label="Turning Points Simulator" tall />}
          >
            <SeasonTurningPointsPanel
              clubName={report.clubName}
              leagueStanding={leagueStanding}
              competitionRules={competitionRules}
              isDemoMode={Boolean(isDemoMode)}
              isFastSync={Boolean(isFastSync)}
              onRequestFullSync={onRequestFullSync}
              onRequestImport={onRequestImport}
            />
          </LazyBoundary>
        </div>
      )}

      {/* Tab 5: Best XI Lab */}
      {activeTab === 'best_xi' && (
        <div {...tablist.getPanelProps('best_xi')} className="space-y-3">
          {activeBestXiLineup ? (
            <LazyBoundary
              scopeLabel="Season Best XI"
              fallback={<InlineLazyFallback label="Season Best XI pitch" tall />}
            >
              <BestXiPitchCard
                lineup={activeBestXiLineup}
                title="Season Best XI"
                testId="season-recap-best-xi-pitch"
                formationComparison={formationComparison}
                selectedFormation={activeBestXiLineup.formation}
                onSelectFormation={setSelectedFormation}
                onSelectPlayer={onSelectPlayer ? handleSelectBestXiPlayer : undefined}
                selectablePlayerUids={onSelectPlayer ? selectableBestXiUids : undefined}
              />
            </LazyBoundary>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-center space-y-1">
              <Users className="w-5 h-5 mx-auto text-slate-400" aria-hidden="true" />
              <p className="text-xs font-semibold text-slate-200">
                Need at least 11 active squad players to compare Best XI formations.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Squad Grades */}
      {activeTab === 'squad_grades' && (
        <div {...tablist.getPanelProps('squad_grades')} className="space-y-3">
          {/* Unified Toolbar: Grade chips + Position group + Sort + Count + View One by One */}
          <div
            data-testid="season-recap-squad-grades-toolbar"
            className="rounded-xl border border-slate-800 bg-slate-900/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Filter by grade tier" className="flex flex-wrap gap-1">
                {gradeFilterOptions.map((opt) => {
                  const isActive = gradeFilter === opt.id;
                  return (
                    <ToggleButton
                      key={opt.id}
                      ref={registerGradeFocusTarget(`grade-filter:${opt.id}`)}
                      pressed={isActive}
                      onClick={() => handleGradeFilterChange(opt.id)}
                      className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-0 inline-flex items-center justify-center px-2 py-1 rounded-lg border font-mono type-meta transition cursor-pointer ${
                        isActive
                          ? 'bg-sky-500/15 border-sky-500/50 text-sky-300 font-semibold'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </ToggleButton>
                  );
                })}
              </div>

              <div
                role="group"
                aria-label="Filter by position group"
                className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1"
              >
                {POSITION_FILTER_OPTIONS.map((opt) => {
                  const isActive = positionFilter === opt.id;
                  return (
                    <ToggleButton
                      key={opt.id}
                      pressed={isActive}
                      onClick={() => handlePositionFilterChange(opt.id)}
                      className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-0 inline-flex items-center justify-center px-2 py-1 rounded-md font-mono type-meta transition cursor-pointer ${
                        isActive
                          ? 'bg-sky-500/15 text-sky-300 font-semibold'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </ToggleButton>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="season-recap-grade-sort">
                Sort squad grades by
              </label>
              <select
                ref={registerGradeFocusTarget('grade-sort')}
                id="season-recap-grade-sort"
                value={sortBy}
                onChange={(e) => handleSortSelectChange(e.target.value as SquadSortKey)}
                className="min-h-[44px] desktop-shell:min-h-[32px] rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 font-mono type-meta text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <option value="score">Sort: Score</option>
                <option value="rating">Sort: Avg Rating</option>
                <option value="minutes">Sort: Mins</option>
                <option value="ga">Sort: G / A</option>
              </select>

              <span className="type-meta font-mono tabular-nums text-slate-400 whitespace-nowrap">
                {filteredSquadGrades.length}/{squadGrades.length}
              </span>

              {filteredSquadGrades.length > 0 && (
                <button
                  type="button"
                  onClick={() => openSquadPlayerInSpotlight(filteredSquadGrades[0]?.id ?? null)}
                  className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/15 font-mono type-meta font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <UserRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>View One by One</span>
                </button>
              )}
            </div>
          </div>
          <FilterResultsStatus
            message={
              filteredSquadGrades.length === 0
                ? 'No squad players match the selected grade and position filters.'
                : `Showing ${filteredSquadGrades.length} of ${squadGrades.length} active squad players.`
            }
            changeKey={`${gradeFilter}|${positionFilter}|${filteredSquadGrades.length}|${squadGrades.length}`}
            testId="season-recap-squad-filter-status"
          />

          {squadGrades.length === 0 && report.statsPending ? (
            <PartialSaveNotice
              variant="inline"
              tone="amber"
              testId="season-recap-grades-fast-sync-notice"
              title="Squad season grades pending (Fast Sync)"
              description="Fast Sync skips appearances, minutes, and match ratings. Run a Full Sync to grade squad performances."
              onAction={onRequestFullSync}
              telemetryEventName="full_sync_cta_clicked"
              telemetrySource="season_recap"
            />
          ) : filteredSquadGrades.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-center space-y-2">
              <p className="text-xs text-slate-300">
                No squad players match the selected grade and position filters.
              </p>
              <button
                type="button"
                onClick={handleResetGradeFilters}
                className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-700 bg-slate-900 text-xs font-semibold text-slate-100 cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden">
              <ScrollableTableRegion label="Active squad season grades">
                <table className="w-full text-left border-collapse">
                  <caption className="sr-only">
                    Active squad season grades and performance rationale
                  </caption>
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-900/70">
                      <th
                        scope="col"
                        className="sticky left-0 z-20 bg-slate-900 border-r border-slate-800 min-w-[128px] max-w-[144px] sm:min-w-[170px] sm:max-w-[240px] desktop-shell:max-w-none py-1 desktop-shell:py-2 px-3 font-mono type-label uppercase sm:whitespace-nowrap text-slate-400"
                      >
                        Player &amp; Position
                      </th>
                      <th
                        scope="col"
                        className="py-1 desktop-shell:py-2 px-2 font-mono type-label uppercase whitespace-nowrap text-slate-400 text-center"
                      >
                        Grade
                      </th>
                      {SQUAD_SORT_COLUMNS.map((col) => (
                        <th
                          key={col.key}
                          scope="col"
                          aria-sort={
                            sortBy === col.key
                              ? sortDir === 'desc'
                                ? 'descending'
                                : 'ascending'
                              : 'none'
                          }
                          className={`py-1 desktop-shell:py-2 px-2 font-mono type-label uppercase whitespace-nowrap text-slate-400${col.alignRight ? ' text-right' : ''}`}
                        >
                          <button
                            type="button"
                            onClick={() => handleColumnSort(col.key)}
                            className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-0 px-1.5 inline-flex items-center${col.alignRight ? ' justify-end' : ''} gap-1 uppercase whitespace-nowrap hover:text-white cursor-pointer`}
                          >
                            <span>{col.label}</span>
                            <ArrowUpDown className="w-3 h-3 shrink-0" aria-hidden="true" />
                          </button>
                        </th>
                      ))}
                      <th
                        scope="col"
                        className="py-1 desktop-shell:py-2 px-3 font-mono type-label uppercase whitespace-nowrap text-slate-400"
                      >
                        Rationale
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredSquadGrades.map((player) => (
                      <tr
                        key={player.id}
                        onClick={() => openSquadPlayerInSpotlight(player.id)}
                        className="group hover:bg-slate-900/50 transition-colors cursor-pointer"
                      >
                        <th
                          scope="row"
                          className="sticky left-0 z-10 bg-slate-900 group-hover:bg-slate-800 border-r border-slate-800 min-w-[128px] max-w-[144px] sm:min-w-[170px] sm:max-w-[240px] desktop-shell:max-w-none py-2 px-3 font-normal text-left"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <button
                              type="button"
                              title={player.name}
                              onClick={(event) => {
                                event.stopPropagation();
                                openSquadPlayerInSpotlight(player.id);
                              }}
                              className="min-w-0 max-w-full min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center text-left text-xs font-semibold text-slate-100 hover:text-emerald-300 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                            >
                              <span className="truncate">{player.name}</span>
                            </button>
                            <StatusBadge tone="info" size="xs">
                              {player.position}
                            </StatusBadge>
                            {player.onLoan && (
                              <StatusBadge tone="info" size="xs">
                                Loan In
                              </StatusBadge>
                            )}
                          </div>
                        </th>
                        <td className="py-2 px-2 text-center">
                          <span
                            className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border font-mono text-xs font-bold ${getGradeBadgeClasses(player.grade)}`}
                          >
                            {player.grade}
                          </span>
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-100 tabular-nums w-6 text-right">
                              {player.score}
                            </span>
                            <div
                              className="w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden"
                              aria-hidden="true"
                            >
                              <div
                                className={`h-full rounded-full ${getScoreBarColor(player.grade)}`}
                                style={{ width: `${player.score}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-mono text-xs font-semibold tabular-nums ${getRatingTextClass(player.rating)}`}
                        >
                          {player.rating !== null ? player.rating.toFixed(2) : '--'}
                        </td>
                        <td className="py-2 px-2 text-right font-mono text-xs text-slate-400 tabular-nums">
                          {formatPlayedMinutes(player.minutes)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono text-xs text-slate-100 tabular-nums whitespace-nowrap">
                          {player.goals} / {player.assists}
                        </td>
                        <td className="py-2 px-3 type-body text-slate-400">{player.rationale}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollableTableRegion>
            </div>
          )}

          {renderSideSummaryCards()}
        </div>
      )}

      {/* Tab 4: Loaned Out */}
      {activeTab === 'loaned_out' && (
        <div {...tablist.getPanelProps('loaned_out')} className="space-y-3">
          {loanedOutGrades.length === 0 ? (
            report.statsPending ? (
              <PartialSaveNotice
                variant="inline"
                tone="amber"
                testId="season-recap-loans-fast-sync-notice"
                title="Loaned-out season stats pending (Fast Sync)"
                description="Fast Sync skips appearances, minutes, and match ratings. Run a Full Sync to grade loaned-out players."
                onAction={onRequestFullSync}
                telemetryEventName="full_sync_cta_clicked"
                telemetrySource="season_recap"
              />
            ) : (
              <div
                data-testid="season-recap-loans-empty"
                className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-center space-y-1"
              >
                <PlaneTakeoff className="w-5 h-5 mx-auto text-slate-400" aria-hidden="true" />
                <p className="heading-card text-slate-100">
                  No loaned-out players recorded in this save.
                </p>
                <p className="type-body text-slate-400">
                  Club-owned players sent out on loan appear here separately from active squad Best
                  XI and season awards.
                </p>
              </div>
            )
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="type-meta font-mono text-slate-400">
                  Showing {loanedOutGrades.length} loaned-out{' '}
                  {loanedOutGrades.length === 1 ? 'player' : 'players'}
                </div>
                <button
                  type="button"
                  onClick={() => openLoaneeInSpotlight(loanedOutGrades[0]?.uid ?? null)}
                  className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/15 font-mono type-meta font-semibold inline-flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <UserRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>View One by One</span>
                </button>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 overflow-hidden">
                <ScrollableTableRegion label="Loaned-out players season grades">
                  <table className="w-full text-left border-collapse">
                    <caption className="sr-only">
                      Loaned-out players season grades and performance rationale
                    </caption>
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/70">
                        <th
                          scope="col"
                          className="py-3 px-3 font-mono type-label uppercase text-slate-400"
                        >
                          Player &amp; Position
                        </th>
                        <th
                          scope="col"
                          className="py-3 px-3 font-mono type-label uppercase text-slate-400"
                        >
                          Loan Club &amp; End
                        </th>
                        <th
                          scope="col"
                          className="py-3 px-2 font-mono type-label uppercase text-slate-400 text-center"
                        >
                          Grade
                        </th>
                        <th
                          scope="col"
                          className="py-3 px-2 font-mono type-label uppercase text-slate-400"
                        >
                          Score
                        </th>
                        <th
                          scope="col"
                          className="py-3 px-2 font-mono type-label uppercase text-slate-400 text-right"
                        >
                          Avg Rating
                        </th>
                        <th
                          scope="col"
                          className="py-3 px-2 font-mono type-label uppercase text-slate-400 text-right"
                        >
                          Apps / Mins
                        </th>
                        <th
                          scope="col"
                          className="py-3 px-2 font-mono type-label uppercase text-slate-400 text-right"
                        >
                          G / A
                        </th>
                        <th
                          scope="col"
                          className="py-3 px-3 font-mono type-label uppercase text-slate-400"
                        >
                          Rationale
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {loanedOutGrades.map((loanee) => (
                        <tr
                          key={loanee.uid}
                          onClick={() => openLoaneeInSpotlight(loanee.uid)}
                          className="hover:bg-slate-900/50 transition-colors cursor-pointer"
                        >
                          <th
                            scope="row"
                            className="py-3 px-3 font-normal text-left whitespace-nowrap"
                          >
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  openLoaneeInSpotlight(loanee.uid);
                                }}
                                className="min-h-[44px] desktop-shell:min-h-[32px] inline-flex items-center text-left text-xs font-semibold text-slate-100 hover:text-emerald-300 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                              >
                                {loanee.name}
                              </button>
                              <StatusBadge tone="info" size="xs">
                                {loanee.position}
                              </StatusBadge>
                            </div>
                          </th>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="text-xs font-medium text-slate-100">
                              {loanee.loanClub ?? 'Loan Club'}
                            </div>
                            {loanee.loanEnd && (
                              <div className="font-mono type-meta text-slate-400">
                                Ends {formatDisplayDate(loanee.loanEnd)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border font-mono text-xs font-bold ${getGradeBadgeClasses(loanee.grade)}`}
                            >
                              {loanee.grade}
                            </span>
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-slate-100 tabular-nums w-6 text-right">
                                {loanee.score}
                              </span>
                              <div
                                className="w-16 h-1.5 rounded-full bg-slate-800 overflow-hidden"
                                aria-hidden="true"
                              >
                                <div
                                  className={`h-full rounded-full ${getScoreBarColor(loanee.grade)}`}
                                  style={{ width: `${loanee.score}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td
                            className={`py-3 px-2 text-right font-mono text-xs font-semibold tabular-nums ${getRatingTextClass(loanee.rating)}`}
                          >
                            {loanee.rating !== null ? loanee.rating.toFixed(2) : '--'}
                          </td>
                          <td className="py-3 px-2 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                            {loanee.appearances} · {formatPlayedMinutes(loanee.minutes)}
                          </td>
                          <td className="py-3 px-2 text-right font-mono text-xs text-slate-100 tabular-nums whitespace-nowrap">
                            {loanee.goals} / {loanee.assists}
                          </td>
                          <td className="py-3 px-3 type-body text-slate-400 max-w-xs">
                            {loanee.rationale}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollableTableRegion>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 7: Player Spotlight */}
      {activeTab === 'player_spotlight' && (
        <div {...tablist.getPanelProps('player_spotlight')} className="space-y-3">
          <LazyBoundary
            scopeLabel="Player Spotlight"
            fallback={<InlineLazyFallback label="Player Spotlight" tall />}
          >
            <SeasonPlayerSpotlightPanel
              clubName={report.clubName}
              saveDate={report.saveDate}
              scope={spotlightScope}
              onScopeChange={(nextScope) => {
                setSpotlightScope(nextScope);
                if (nextScope === 'squad' && !spotlightSquadId && filteredSquadGrades[0]) {
                  setSpotlightSquadId(filteredSquadGrades[0].id);
                } else if (
                  nextScope === 'loaned_out' &&
                  spotlightLoaneeUid === null &&
                  loanedOutGrades[0]
                ) {
                  setSpotlightLoaneeUid(loanedOutGrades[0].uid);
                }
              }}
              squadPlayers={filteredSquadGrades}
              totalSquadCount={squadGrades.length}
              loanedOutPlayers={loanedOutGrades}
              selectedSquadId={spotlightSquadId}
              selectedLoaneeUid={spotlightLoaneeUid}
              onSelectSquadId={setSpotlightSquadId}
              onSelectLoaneeUid={setSpotlightLoaneeUid}
              awards={report.awards}
              bestXiLineup={activeBestXiLineup}
              hasActiveSquadFilters={gradeFilter !== 'ALL' || positionFilter !== 'ALL'}
              onResetSquadFilters={handleResetGradeFilters}
              statsPending={report.statsPending}
              isDemoMode={isDemoMode}
              onRequestFullSync={onRequestFullSync}
              resolveFullProfile={(gradedPlayer) =>
                playerById.get(gradedPlayer.id) ??
                (typeof gradedPlayer.uid === 'number'
                  ? playerByUid.get(gradedPlayer.uid)
                  : undefined) ??
                null
              }
              onOpenFullProfile={onSelectPlayer}
            />
          </LazyBoundary>
        </div>
      )}
    </section>
  );
};

export const SeasonRecapAwardsCard = React.memo(SeasonRecapAwardsCardInner);
SeasonRecapAwardsCard.displayName = 'SeasonRecapAwardsCard';
