/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dedicated League Report Hub sub-tab showing full domestic standings and
 * position-group squad comparisons against division benchmarks.
 * Strictly read-only with zero raw CA/PA values.
 */

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import { LazyBoundary, OverlayBoundary } from './LazyBoundary';
import { ArrowDown, ArrowUp, BarChart3, FileSignature, Globe, Search, Trophy } from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import { EmptyStateActionButtons } from './ui/EmptyStateActionButtons';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
import { PrimaryButton } from './ui/PrimaryButton';
import type {
  AgreedIncomingDeal,
  CompetitionRegistrationRules,
  CrossLeagueValueEntry,
  CrossLeagueValueIndex,
  DivisionBenchmarks,
  LeagueTableRow,
  RecruitmentTarget,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { normalizeClubUid } from '../utils/clubKey';
import { isValidPlayedFixture } from '../utils/playedFixtureGuard';
import { captureEvent, type LeagueMatchEvidenceClubRoleValue } from '../utils/telemetry';
import {
  buildDivisionComparison,
  buildLeagueReportAnalystPrompt,
  buildRivalClubAnalystPrompt,
  findDivisionClubSummary,
  normalizeStandingRows,
  type LeagueComparisonScope,
  type NormalizedStandingRow,
  type StandingsZone,
} from '../utils/divisionComparison';
import {
  formatClubMoney,
  formatSignedWeeklyWageDelta,
  formatWeeklyWage,
  MISSING_VALUE,
} from '../utils/formatting';
import { buildProjectedWageRoomSummary } from '../utils/projectedWageRoom';
import {
  buildLeagueEloSeries,
  buildSeasonTrajectory,
  buildStandingsRaceFrames,
  getCachedLeagueProjections,
  simulateLeagueProjections,
  simulateLeagueProjectionsAsync,
  type LeagueProjectionResult,
  type ProjectedClubRow,
} from '../utils/leagueProjections';
import { useCurrency } from '../context/CurrencyContext';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { prefersReducedMotion } from '../utils/viewportBreakpoints';
import { MOBILE_LIST_PAGE_SIZE, nextWindowLimit, takeLeadingWindow } from '../utils/listWindow';
import { DataTable, type DataTableColumn } from './DataTable';
import { LeagueTrajectoryChart, type TrajectoryChartMode } from './LeagueTrajectoryChart';
import {
  normalizePlayerLeaderboardRows,
  PLAYER_LEADERBOARD_POSITION_OPTIONS,
  rankPlayerLeaderboardRows,
  type PlayerLeaderboardMetric,
  type PlayerLeaderboardResult,
  type PlayerLeaderboardScope,
} from '../utils/playerLeaderboard';
import type { PositionGroupFilter } from '../utils/positionGroup';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import {
  getSignedWageRoomTone,
  getStatusBadgeClass,
  getStatusTextClass,
} from '../design/statusTokens';
import type { MatchEvidenceFilter, MatchEvidenceStatFilter } from '../utils/leagueMatchEvidence';

const RivalSquadDrawer = createRetryableLazy(
  () => import('./RivalSquadDrawer').then((m) => ({ default: m.RivalSquadDrawer })),
  'RivalSquadDrawer',
);

const LeaguePlayerLeadersView = createRetryableLazy(
  () => import('./LeaguePlayerLeadersView').then((m) => ({ default: m.LeaguePlayerLeadersView })),
  'LeagueReportPanel:LeaguePlayerLeadersView',
);

const PlayerLeadersSummaryCard = createRetryableLazy(
  () => import('./LeaguePlayerLeadersView').then((m) => ({ default: m.PlayerLeadersSummaryCard })),
  'LeagueReportPanel:PlayerLeadersSummaryCard',
);

const BARGAIN_MARKETS_DESKTOP_PAGE_SIZE = 25;
const EMPTY_STANDING_ROWS: readonly LeagueTableRow[] = [];

const LeagueMatchEvidenceTray = createRetryableLazy(
  () => import('./LeagueMatchEvidenceTray').then((m) => ({ default: m.LeagueMatchEvidenceTray })),
  'LeagueReportPanel:LeagueMatchEvidenceTray',
);

const StandingsRaceReplay = createRetryableLazy(
  () => import('./StandingsRaceReplay').then((m) => ({ default: m.StandingsRaceReplay })),
  'LeagueReportPanel:StandingsRaceReplay',
);

interface MatchEvidenceSelection {
  readonly clubUid: number;
  readonly clubName: string;
  readonly filter: MatchEvidenceFilter;
  readonly triggerStat: MatchEvidenceStatFilter;
  readonly clubRole: LeagueMatchEvidenceClubRoleValue;
}

function resolveMatchEvidenceClubRole(
  row: NormalizedStandingRow,
): LeagueMatchEvidenceClubRoleValue {
  if (row.isManagedClub) return 'managed';
  if (row.isNextOpponent) return 'next_opponent';
  return 'other';
}

export interface LeagueReportPanelProps {
  clubName: string;
  clubUid?: number | null;
  players: readonly PlayerRecord[];
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  divisionBenchmarks: DivisionBenchmarks | null | undefined;
  crossLeagueValueIndex?: CrossLeagueValueIndex | null;
  upcomingFixtures?: DecodedFmSavePayload['upcomingFixtures'] | null;
  competitionRules?: CompetitionRegistrationRules | null;
  startingXiIds?: ReadonlySet<string> | readonly string[] | null;
  agreedDeals?: readonly AgreedIncomingDeal[] | null;
  wagePayrollWeekly?: number | null;
  wageBudgetWeekly?: number | null;
  saveDate?: string | null;
  onAskAnalyst?: (prompt: string) => void;
  onOpenRelegatedRaids?: () => void;
  relegatedClubsCount?: number;
  onRequestImport?: () => void;
  isFastSync?: boolean;
  onRequestFullSync?: () => void;
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  trackedTargets?: readonly RecruitmentTarget[];
  shortlistOverlayTargets?: readonly RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onSelectPlayer?: (player: PlayerRecord) => void;
}

type StandingsViewMode =
  | 'standings'
  | 'finances'
  | 'all'
  | 'projections'
  | 'charts'
  | 'bargain_markets'
  | 'player_leaders';

const STANDINGS_VIEW_MODES: ReadonlyArray<{
  readonly id: StandingsViewMode;
  readonly label: string;
}> = [
  { id: 'standings', label: 'Standings' },
  { id: 'finances', label: 'Finances' },
  { id: 'all', label: 'All' },
  { id: 'projections', label: 'Projections' },
  { id: 'charts', label: 'Season Charts' },
  { id: 'bargain_markets', label: 'Bargain Markets' },
  { id: 'player_leaders', label: 'Player Leaders' },
];

type BargainPositionFilter = 'ALL' | 'GK' | 'DEF' | 'MID' | 'FWD';
type BargainSortKey =
  | 'medianValueRatio'
  | 'medianTransferValue'
  | 'medianWeeklyWage'
  | 'pricedPlayers'
  | 'competitionName';

interface BargainMarketRow {
  readonly entry: CrossLeagueValueEntry;
  readonly pricedPlayers: number;
  readonly medianValueRatio: number;
  readonly medianTransferValue: number;
  readonly medianWeeklyWage: number;
  readonly vsManagedRatioPct: number | null;
}

const BARGAIN_POSITION_OPTIONS: ReadonlyArray<{
  readonly id: BargainPositionFilter;
  readonly label: string;
}> = PLAYER_LEADERBOARD_POSITION_OPTIONS;

function computePctDiff(value: number, baseline: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(baseline) || baseline <= 0) return null;
  return Math.round(((value - baseline) / baseline) * 100);
}

function formatSignedPct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return MISSING_VALUE;
  if (pct === 0) return '0%';
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

type ProjectionSortKey =
  | 'currentPosition'
  | 'clubName'
  | 'played'
  | 'currentPoints'
  | 'projectedPoints'
  | 'p10Position'
  | 'titlePct'
  | 'topZonePct'
  | 'playoffPct'
  | 'relegationPct';

const STANDINGS_MODE_COLUMN_IDS = new Set([
  'position',
  'clubName',
  'played',
  'won',
  'drawn',
  'lost',
  'goalsFor',
  'goalsAgainst',
  'goalDifference',
  'points',
  'ppg',
  'form',
]);

const FINANCES_MODE_COLUMN_IDS = new Set([
  'position',
  'clubName',
  'points',
  'reputation',
  'squadValue',
  'weeklyWageBill',
  'avgAge',
  'form',
]);

type SortKey =
  | 'position'
  | 'clubName'
  | 'played'
  | 'won'
  | 'drawn'
  | 'lost'
  | 'goalsFor'
  | 'goalsAgainst'
  | 'goalDifference'
  | 'points'
  | 'ppg'
  | 'reputation'
  | 'squadValue'
  | 'weeklyWageBill'
  | 'avgAge';

function getZoneBorderClass(zone: StandingsZone): string {
  if (zone === 'promotion') return 'border-l-2 border-l-emerald-500';
  if (zone === 'playoff') return 'border-l-2 border-l-amber-500';
  if (zone === 'relegation') return 'border-l-2 border-l-rose-500';
  return 'border-l-2 border-l-transparent';
}

interface ZoneBadgeMeta {
  readonly code: 'P' | 'PO' | 'R';
  readonly label: 'Promotion' | 'Playoffs' | 'Relegation';
  readonly className: string;
}

function getZoneBadge(zone: StandingsZone): ZoneBadgeMeta | null {
  if (zone === 'promotion') {
    return {
      code: 'P',
      label: 'Promotion',
      className: `border ${getStatusBadgeClass('positive')}`,
    };
  }
  if (zone === 'playoff') {
    return {
      code: 'PO',
      label: 'Playoffs',
      className: `border ${getStatusBadgeClass('warning')}`,
    };
  }
  if (zone === 'relegation') {
    return {
      code: 'R',
      label: 'Relegation',
      className: `border ${getStatusBadgeClass('critical')}`,
    };
  }
  return null;
}

function getFormBadgeClass(result: string): string {
  const upper = result.trim().toUpperCase();
  if (upper === 'W') {
    return `border ${getStatusBadgeClass('positive')}`;
  }
  if (upper === 'D') {
    return `border ${getStatusBadgeClass('warning')}`;
  }
  return `border ${getStatusBadgeClass('critical')}`;
}

function formatNullableInt(value: number | null): string {
  return value === null || !Number.isFinite(value) ? MISSING_VALUE : String(value);
}

function formatGoalDiff(gd: number): string {
  if (!Number.isFinite(gd)) return MISSING_VALUE;
  return gd > 0 ? `+${gd}` : String(gd);
}

function formatSignedDelta(delta: number | null): string {
  if (delta === null || !Number.isFinite(delta)) return MISSING_VALUE;
  return delta >= 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1);
}

export const LeagueReportPanel: React.FC<LeagueReportPanelProps> = React.memo(
  ({
    clubName,
    clubUid = null,
    players,
    leagueStanding,
    divisionBenchmarks,
    crossLeagueValueIndex = null,
    upcomingFixtures,
    competitionRules = null,
    startingXiIds = null,
    agreedDeals = null,
    wagePayrollWeekly = null,
    wageBudgetWeekly = null,
    saveDate = null,
    onAskAnalyst,
    onOpenRelegatedRaids,
    relegatedClubsCount = 0,
    onRequestImport,
    isFastSync = false,
    onRequestFullSync,
    onTrySampleClub,
    isLoadingSampleClub = false,
    trackedTargets,
    shortlistOverlayTargets,
    onToggleTrackTarget,
    onOpenShortlistTarget,
    onSelectPlayer,
  }) => {
    const { currencySymbol } = useCurrency();
    const [scope, setScope] = useState<LeagueComparisonScope>('firstTeam');
    const [viewMode, setViewMode] = useState<StandingsViewMode>('standings');
    const [leadersScope, setLeadersScope] = useState<PlayerLeaderboardScope>('everyone');
    const [leadersPosGroup, setLeadersPosGroup] = useState<PositionGroupFilter>('ALL');
    const [leadersMinMinutes, setLeadersMinMinutes] = useState<number>(450);
    const [leadersMetric, setLeadersMetric] = useState<PlayerLeaderboardMetric>('finishing_vs_xg');
    const [sortKey, setSortKey] = useState<SortKey>('position');
    const [sortAsc, setSortAsc] = useState<boolean>(true);
    const [projSortKey, setProjSortKey] = useState<ProjectionSortKey>('projectedPoints');
    const [projSortAsc, setProjSortAsc] = useState<boolean>(false);
    const [selectedRivalKey, setSelectedRivalKey] = useState<string | null>(null);
    const [matchEvidence, setMatchEvidence] = useState<MatchEvidenceSelection | null>(null);
    const [matchEvidenceScrollTrigger, setMatchEvidenceScrollTrigger] = useState(0);
    const [isMatchEvidenceTrayMounted, setIsMatchEvidenceTrayMounted] = useState(false);
    const lastScrolledTriggerRef = useRef(0);
    const matchEvidenceContainerRef = useRef<HTMLDivElement | null>(null);
    const [bargainPosFilter, setBargainPosFilter] = useState<BargainPositionFilter>('ALL');
    const [bargainQuery, setBargainQuery] = useState<string>('');
    const [bargainSortKey, setBargainSortKey] = useState<BargainSortKey>('medianValueRatio');
    const [bargainSortAsc, setBargainSortAsc] = useState<boolean>(true);
    const [selectedBargainCompId, setSelectedBargainCompId] = useState<number | null>(null);
    const focusHandoff = useInlineFocusHandoff();

    const clubsWithPlayedFixtures = useMemo(() => {
      const uids = new Set<number>();
      const fixtures = leagueStanding?.fixtures;
      if (!fixtures || fixtures.length === 0) return uids;
      for (let i = 0; i < fixtures.length; i += 1) {
        const fx = fixtures[i];
        if (isValidPlayedFixture(fx)) {
          uids.add(fx.homeClubUid);
          uids.add(fx.awayClubUid);
        }
      }
      return uids;
    }, [leagueStanding]);

    const handleToggleMatchEvidence = useCallback(
      (
        targetClubUid: number,
        targetClubName: string,
        stat: MatchEvidenceStatFilter,
        clubRole: LeagueMatchEvidenceClubRoleValue,
      ) => {
        if (
          matchEvidence &&
          matchEvidence.clubUid === targetClubUid &&
          matchEvidence.filter === stat
        ) {
          captureEvent('league_match_evidence_interacted', {
            action: 'closed',
            filter: stat,
            club_role: matchEvidence.clubRole,
            source: 'stat_cell',
          });
          setMatchEvidence(null);
        } else {
          captureEvent('league_match_evidence_interacted', {
            action: matchEvidence === null ? 'opened' : 'switched',
            filter: stat,
            club_role: clubRole,
            source: 'stat_cell',
          });
          setMatchEvidence({
            clubUid: targetClubUid,
            clubName: targetClubName,
            filter: stat,
            triggerStat: stat,
            clubRole,
          });
          setMatchEvidenceScrollTrigger((prev) => prev + 1);
        }
      },
      [matchEvidence],
    );

    const handleMatchEvidenceFilterChange = useCallback(
      (nextFilter: MatchEvidenceFilter) => {
        if (!matchEvidence || matchEvidence.filter === nextFilter) return;
        captureEvent('league_match_evidence_interacted', {
          action: 'filtered',
          filter: nextFilter,
          club_role: matchEvidence.clubRole,
          source: 'tray_pill',
        });
        setMatchEvidence({ ...matchEvidence, filter: nextFilter });
      },
      [matchEvidence],
    );

    useEffect(() => {
      if (
        !matchEvidence ||
        !isMatchEvidenceTrayMounted ||
        matchEvidenceScrollTrigger === 0 ||
        lastScrolledTriggerRef.current === matchEvidenceScrollTrigger
      ) {
        return;
      }
      const el = matchEvidenceContainerRef.current;
      if (!el || typeof el.scrollIntoView !== 'function') return;
      lastScrolledTriggerRef.current = matchEvidenceScrollTrigger;
      el.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
    }, [matchEvidence, isMatchEvidenceTrayMounted, matchEvidenceScrollTrigger]);

    const handleCloseMatchEvidence = useCallback(() => {
      if (matchEvidence) {
        captureEvent('league_match_evidence_interacted', {
          action: 'closed',
          filter: matchEvidence.filter,
          club_role: matchEvidence.clubRole,
          source: 'close_button',
        });
        focusHandoff.requestFocus(`stat-${matchEvidence.clubUid}-${matchEvidence.triggerStat}`);
      }
      setMatchEvidence(null);
    }, [matchEvidence, focusHandoff]);

    useEffect(() => {
      if (matchEvidence && !clubsWithPlayedFixtures.has(matchEvidence.clubUid)) {
        setMatchEvidence(null);
      }
    }, [matchEvidence, clubsWithPlayedFixtures]);

    useEffect(() => {
      if (!matchEvidence || selectedRivalKey) return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          captureEvent('league_match_evidence_interacted', {
            action: 'closed',
            filter: matchEvidence.filter,
            club_role: matchEvidence.clubRole,
            source: 'escape_key',
          });
          focusHandoff.requestFocus(`stat-${matchEvidence.clubUid}-${matchEvidence.triggerStat}`);
          setMatchEvidence(null);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    }, [matchEvidence, selectedRivalKey, focusHandoff]);

    const nextOpponentName =
      upcomingFixtures?.[0]?.opponent ?? leagueStanding?.nextOpponentStanding?.clubName ?? null;

    const normalizedStandings = useMemo(
      () =>
        normalizeStandingRows({
          leagueStanding,
          divisionBenchmarks,
          managedClubName: clubName,
          managedClubUid: clubUid,
          nextOpponentName,
          competitionRules,
        }),
      [leagueStanding, divisionBenchmarks, clubName, clubUid, nextOpponentName, competitionRules],
    );

    const resolvedAgreedDeals = useMemo(
      () => (Array.isArray(agreedDeals) ? agreedDeals : []),
      [agreedDeals],
    );

    const projectedWageRoom = useMemo(
      () =>
        buildProjectedWageRoomSummary({
          players,
          agreedDeals: resolvedAgreedDeals,
          saveDate,
          wagePayrollWeekly,
          wageBudgetWeekly,
          currencySymbol,
        }),
      [players, resolvedAgreedDeals, saveDate, wagePayrollWeekly, wageBudgetWeekly, currencySymbol],
    );

    const selectedRival = useMemo(() => {
      if (!selectedRivalKey) return null;
      const standing = normalizedStandings.rows.find(
        (r) => `${normalizeClubUid(r.clubUid) ?? r.clubName}` === selectedRivalKey,
      );
      if (!standing) return null;
      const summary = findDivisionClubSummary(standing, divisionBenchmarks);
      if (!summary) return null;
      return { standing, summary };
    }, [selectedRivalKey, normalizedStandings.rows, divisionBenchmarks]);

    const emptyStateActions = (
      <EmptyStateActionButtons
        onRequestImport={onRequestImport}
        onTrySampleClub={onTrySampleClub}
        isLoadingSampleClub={isLoadingSampleClub}
        importVariant="upload"
        importTone="secondary"
        className="justify-center pt-2"
      />
    );

    const sortedRows = useMemo(() => {
      const copy = [...normalizedStandings.rows];
      copy.sort((a, b) => {
        if (sortKey === 'clubName') {
          const cmp = a.clubName.localeCompare(b.clubName);
          return sortAsc ? cmp : -cmp;
        }
        const valA = a[sortKey];
        const valB = b[sortKey];
        const numA = typeof valA === 'number' && Number.isFinite(valA) ? valA : -Infinity;
        const numB = typeof valB === 'number' && Number.isFinite(valB) ? valB : -Infinity;
        if (numA !== numB) {
          return sortAsc ? numA - numB : numB - numA;
        }
        return a.position - b.position;
      });
      return copy;
    }, [normalizedStandings.rows, sortKey, sortAsc]);

    const comparison = useMemo(
      () =>
        buildDivisionComparison(players, divisionBenchmarks, scope, {
          startingXiIds,
        }),
      [players, divisionBenchmarks, scope, startingXiIds],
    );

    // Defer 4,000-run Monte Carlo projections and season trajectory until Projections or Charts open.
    // Small remaining schedules (<= 60 unplayed fixtures) finish in <12ms synchronously with zero
    // preview flicker; larger cold leagues run chunked async simulation without blocking paint.
    const LEAGUE_PROJECTION_SYNC_FIXTURE_THRESHOLD = 60;
    const needsProjection = viewMode === 'projections' || viewMode === 'charts';
    const needsTrajectory = viewMode === 'charts';

    const unplayedLeagueFixtureCount = useMemo(() => {
      if (!needsProjection) return 0;
      const fixtures = leagueStanding?.fixtures;
      if (!fixtures || fixtures.length === 0) return 0;
      let count = 0;
      for (let i = 0; i < fixtures.length; i += 1) {
        if (!fixtures[i].played) count += 1;
      }
      return count;
    }, [needsProjection, leagueStanding]);

    const projectionInput = useMemo(
      () => ({ leagueStanding, competitionRules, clubName, clubUid, nextOpponentName, saveDate }),
      [leagueStanding, competitionRules, clubName, clubUid, nextOpponentName, saveDate],
    );

    const cachedProjection = useMemo(() => {
      if (!needsProjection) return null;
      const hit = getCachedLeagueProjections(projectionInput);
      if (hit !== null) return hit;
      return unplayedLeagueFixtureCount <= LEAGUE_PROJECTION_SYNC_FIXTURE_THRESHOLD
        ? simulateLeagueProjections(projectionInput)
        : null;
    }, [needsProjection, projectionInput, unplayedLeagueFixtureCount]);

    const [asyncProjectionState, setAsyncProjectionState] = useState<{
      result: LeagueProjectionResult | null;
      isRefining: boolean;
    }>({ result: null, isRefining: false });

    useEffect(() => {
      if (
        !needsProjection ||
        cachedProjection !== null ||
        unplayedLeagueFixtureCount <= LEAGUE_PROJECTION_SYNC_FIXTURE_THRESHOLD
      ) {
        return;
      }

      const controller = new AbortController();
      void simulateLeagueProjectionsAsync({
        ...projectionInput,
        signal: controller.signal,
        onProgress: (preview) => {
          if (!controller.signal.aborted) {
            setAsyncProjectionState({ result: preview, isRefining: true });
          }
        },
      }).then((finalResult) => {
        if (!controller.signal.aborted && finalResult) {
          setAsyncProjectionState({ result: finalResult, isRefining: false });
        }
      });

      return () => {
        controller.abort();
      };
    }, [needsProjection, cachedProjection, unplayedLeagueFixtureCount, projectionInput]);

    const projection = needsProjection ? (cachedProjection ?? asyncProjectionState.result) : null;
    const isComputingProjection =
      needsProjection &&
      cachedProjection === null &&
      projection === null &&
      unplayedLeagueFixtureCount > LEAGUE_PROJECTION_SYNC_FIXTURE_THRESHOLD &&
      Boolean(leagueStanding && (leagueStanding.rows?.length ?? 0) >= 2);
    const isRefiningProjection =
      needsProjection && cachedProjection === null && asyncProjectionState.isRefining;

    const [seasonChartMode, setSeasonChartMode] = useState<TrajectoryChartMode | 'standings'>(
      'points',
    );

    const trajectory = useMemo(
      () =>
        needsTrajectory
          ? buildSeasonTrajectory({
              leagueStanding,
              competitionRules,
              clubName,
              clubUid,
              nextOpponentName,
              projection,
            })
          : null,
      [
        needsTrajectory,
        leagueStanding,
        competitionRules,
        clubName,
        clubUid,
        nextOpponentName,
        projection,
      ],
    );

    const eloSeries = useMemo(
      () =>
        needsTrajectory
          ? buildLeagueEloSeries({
              leagueStanding,
              competitionRules,
              clubName,
              clubUid,
              nextOpponentName,
            })
          : null,
      [needsTrajectory, leagueStanding, competitionRules, clubName, clubUid, nextOpponentName],
    );

    const standingsRace = useMemo(
      () =>
        needsTrajectory && seasonChartMode === 'standings'
          ? buildStandingsRaceFrames({
              leagueStanding,
              competitionRules,
              clubName,
              clubUid,
              nextOpponentName,
            })
          : null,
      [
        needsTrajectory,
        seasonChartMode,
        leagueStanding,
        competitionRules,
        clubName,
        clubUid,
        nextOpponentName,
      ],
    );

    const sortedProjectedRows = useMemo(() => {
      if (viewMode !== 'projections' || !projection) return [];
      const copy = [...projection.rows];
      copy.sort((a, b) => {
        if (projSortKey === 'clubName') {
          const cmp = a.clubName.localeCompare(b.clubName);
          return projSortAsc ? cmp : -cmp;
        }
        const valA = a[projSortKey];
        const valB = b[projSortKey];
        if (valA !== valB) {
          return projSortAsc ? valA - valB : valB - valA;
        }
        if (b.projectedPoints !== a.projectedPoints) {
          return b.projectedPoints - a.projectedPoints;
        }
        return a.currentPosition - b.currentPosition;
      });
      return copy;
    }, [viewMode, projection, projSortKey, projSortAsc]);

    const getClubRowKey = (row: { clubUid?: number | null; clubName: string }) =>
      `${normalizeClubUid(row.clubUid) ?? row.clubName}`;

    const renderSortButton = (
      label: string,
      isActive: boolean,
      asc: boolean,
      onClick: () => void,
      alignRight = false,
      accentArrow = true,
    ) => (
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex items-center gap-1 min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px] px-1 py-0.5 cursor-pointer hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md ${
          alignRight ? 'justify-end ml-auto' : ''
        }`}
      >
        <span>{label}</span>
        {isActive &&
          (asc ? (
            <ArrowUp
              aria-hidden="true"
              className={`w-3 h-3 shrink-0${accentArrow ? ' text-emerald-400' : ''}`}
            />
          ) : (
            <ArrowDown
              aria-hidden="true"
              className={`w-3 h-3 shrink-0${accentArrow ? ' text-emerald-400' : ''}`}
            />
          ))}
      </button>
    );

    const handleProjectionSort = (key: ProjectionSortKey) => {
      const nextAsc =
        projSortKey === key
          ? !projSortAsc
          : key === 'currentPosition' || key === 'clubName' || key === 'p10Position';
      setProjSortKey(key);
      setProjSortAsc(nextAsc);
    };

    const renderProjSortHeader = (key: ProjectionSortKey, label: string, alignRight = false) =>
      renderSortButton(
        label,
        projSortKey === key,
        projSortAsc,
        () => handleProjectionSort(key),
        alignRight,
      );

    const handleSort = useCallback(
      (key: SortKey) => {
        const nextAsc = sortKey === key ? !sortAsc : key === 'position' || key === 'clubName';
        setSortKey(key);
        setSortAsc(nextAsc);
        captureEvent('league_report_table_sorted', {
          sort_key: key,
          direction: nextAsc ? 'asc' : 'desc',
        });
      },
      [sortKey, sortAsc],
    );

    const compactNumHeaderCls = '!px-1 !py-1';
    const compactNumCls = '!px-1.5';

    const isAllView = viewMode === 'all';
    const isStandingsView = viewMode === 'standings';
    const isClubSticky = isAllView || isStandingsView;

    const allColumns: ReadonlyArray<DataTableColumn<NormalizedStandingRow>> = useMemo(() => {
      const renderSortHeader = (key: SortKey, label: string, alignRight = false) =>
        renderSortButton(label, sortKey === key, sortAsc, () => handleSort(key), alignRight);

      const numCol = (
        id: SortKey,
        label: string,
        render: (row: NormalizedStandingRow) => React.ReactNode,
        cellClassName = compactNumCls,
        headerClassName = compactNumHeaderCls,
      ): DataTableColumn<NormalizedStandingRow> => ({
        id,
        header: renderSortHeader(id, label, true),
        align: 'right',
        headerClassName,
        cellClassName,
        ariaSort: sortKey === id ? (sortAsc ? 'ascending' : 'descending') : 'none',
        render,
      });

      const getStickyCellBg = (row: NormalizedStandingRow): string => {
        if (row.isManagedClub) return 'bg-slate-900';
        if (row.isNextOpponent) return 'bg-slate-900';
        return 'bg-slate-900';
      };

      const renderStatCell = (
        row: NormalizedStandingRow,
        stat: MatchEvidenceStatFilter,
        statLabel: string,
        value: number | null,
      ): React.ReactNode => {
        const uid = normalizeClubUid(row.clubUid);
        const formatted = formatNullableInt(value);
        if (
          uid === null ||
          value === null ||
          !Number.isFinite(value) ||
          value <= 0 ||
          !clubsWithPlayedFixtures.has(uid)
        ) {
          return formatted;
        }
        const isActive =
          matchEvidence !== null && matchEvidence.clubUid === uid && matchEvidence.filter === stat;
        return (
          <button
            type="button"
            ref={focusHandoff.registerTarget(`stat-${uid}-${stat}`)}
            aria-pressed={isActive}
            aria-label={`${formatted} ${statLabel} for ${row.clubName}`}
            onClick={() =>
              handleToggleMatchEvidence(uid, row.clubName, stat, resolveMatchEvidenceClubRole(row))
            }
            className={`inline-flex items-center justify-end min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px] font-mono tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              isActive
                ? 'px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 font-semibold'
                : 'px-1 rounded-md underline decoration-slate-600 underline-offset-2 hover:text-emerald-300 hover:decoration-emerald-400/60'
            }`}
          >
            {formatted}
          </button>
        );
      };

      return [
        {
          id: 'position',
          header: renderSortHeader('position', 'Pos'),
          numeric: true,
          stickyLeft: isAllView,
          stickyLeftBreakpoint: 'sm',
          stickyLeftClassName: 'sm:left-0',
          headerClassName: isAllView
            ? 'hidden sm:table-cell !pl-2 !pr-1 !py-1 sm:w-16 sm:min-w-16 sm:max-w-16'
            : '!pl-2 !pr-1 !py-1',
          cellClassName: isAllView
            ? (row) =>
                `hidden sm:table-cell !pl-2 !pr-1 sm:w-16 sm:min-w-16 sm:max-w-16 ${getStickyCellBg(row)}`
            : '!pl-2 !pr-1',
          ariaSort: sortKey === 'position' ? (sortAsc ? 'ascending' : 'descending') : 'none',
          render: (row) => {
            const zoneBadge = getZoneBadge(row.zone);
            return (
              <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-300">
                <span>{row.position}</span>
                {zoneBadge && (
                  <>
                    <span
                      aria-hidden="true"
                      className={`inline-flex items-center justify-center px-1 py-0.5 rounded-md text-xs font-mono font-semibold leading-none whitespace-nowrap ${zoneBadge.className}`}
                    >
                      {zoneBadge.code}
                    </span>
                    <span className="sr-only">{zoneBadge.label}</span>
                  </>
                )}
              </span>
            );
          },
        },
        {
          id: 'clubName',
          header: renderSortHeader('clubName', 'Club'),
          rowHeader: true,
          stickyLeft: isClubSticky,
          stickyLeftClassName: isAllView ? 'left-0 sm:left-16' : 'left-0',
          headerClassName: isAllView
            ? '!px-1.5 !py-1 w-[min(10rem,48vw)] min-w-[min(8.25rem,46vw)] max-w-[48vw] sm:w-auto sm:min-w-0 sm:max-w-[190px] md:max-w-none overflow-hidden border-r border-slate-800'
            : isStandingsView
              ? '!px-1.5 !py-1 w-[min(10rem,48vw)] min-w-[min(8.25rem,46vw)] max-w-[48vw] sm:w-auto sm:min-w-0 sm:max-w-none overflow-hidden border-r border-slate-800 sm:border-r-0'
              : '!px-1.5 !py-1',
          ariaSort: sortKey === 'clubName' ? (sortAsc ? 'ascending' : 'descending') : 'none',
          cellClassName: isAllView
            ? (row) =>
                `sm:whitespace-nowrap !px-2 w-[min(10rem,48vw)] min-w-[min(8.25rem,46vw)] max-w-[48vw] sm:w-auto sm:min-w-0 sm:max-w-[190px] md:max-w-none overflow-hidden border-r border-slate-800 ${getStickyCellBg(row)}`
            : isStandingsView
              ? (row) =>
                  `sm:whitespace-nowrap !px-2 w-[min(10rem,48vw)] min-w-[min(8.25rem,46vw)] max-w-[48vw] sm:w-auto sm:min-w-0 sm:max-w-none overflow-hidden border-r border-slate-800 sm:border-r-0 ${getStickyCellBg(row)}`
              : 'whitespace-nowrap !px-2',
          render: (row) => {
            const rowKey = getClubRowKey(row);
            const isSelected = selectedRivalKey === rowKey;
            const nameCls = row.isManagedClub
              ? 'font-semibold text-emerald-300'
              : 'font-medium text-slate-100';
            return (
              <div
                className={`flex flex-wrap sm:flex-nowrap items-center gap-x-1.5 gap-y-0.5 min-w-0 ${
                  isAllView
                    ? 'w-full max-w-full sm:max-w-[174px] md:max-w-none'
                    : isStandingsView
                      ? 'w-full max-w-full sm:max-w-none'
                      : ''
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-[4.5rem] flex-1">
                  {isAllView && (
                    <span
                      aria-hidden="true"
                      className={`sm:hidden w-4 shrink-0 text-right font-mono tabular-nums text-xs ${
                        row.isManagedClub ? 'font-semibold text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {row.position}
                    </span>
                  )}
                  {row.hasRivalDrilldown ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedRivalKey === rowKey) {
                          setSelectedRivalKey(null);
                        } else {
                          setSelectedRivalKey(rowKey);
                          captureEvent('league_rival_drawer_opened', {
                            is_next_opponent: Boolean(row.isNextOpponent),
                          });
                        }
                      }}
                      aria-pressed={isSelected}
                      aria-label={`Inspect ${row.clubName} rival squad`}
                      title={row.clubName}
                      className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] flex-1 inline-flex items-center text-left hover:underline cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${nameCls}`}
                    >
                      <span className="truncate">{row.clubName}</span>
                    </button>
                  ) : (
                    <span
                      className={`truncate min-w-0 flex-1 ${nameCls}`}
                      title={
                        row.isManagedClub
                          ? row.clubName
                          : `${row.clubName} — Re-sync with division scope to inspect this club's visible roster`
                      }
                    >
                      {row.clubName}
                    </span>
                  )}
                </div>
                {row.isManagedClub && (
                  <StatusBadge
                    tone="positive"
                    title={isStandingsView ? 'Your Club' : undefined}
                    className="shrink-0 font-medium"
                  >
                    <span
                      className={
                        isStandingsView
                          ? 'sr-only 2xl:not-sr-only'
                          : isAllView
                            ? 'hidden sm:inline'
                            : ''
                      }
                    >
                      Your Club
                    </span>
                    {(isStandingsView || isAllView) && (
                      <span
                        className={isStandingsView ? '2xl:hidden' : 'sm:hidden'}
                        aria-hidden="true"
                      >
                        You
                      </span>
                    )}
                  </StatusBadge>
                )}
                {row.isNextOpponent && (
                  <StatusBadge
                    tone="warning"
                    title={isStandingsView ? 'Next Opponent' : undefined}
                    className="shrink-0 font-medium"
                  >
                    <span
                      className={
                        isStandingsView
                          ? 'sr-only 2xl:not-sr-only'
                          : isAllView
                            ? 'hidden sm:inline'
                            : ''
                      }
                    >
                      Next Opponent
                    </span>
                    {(isStandingsView || isAllView) && (
                      <span
                        className={isStandingsView ? '2xl:hidden' : 'sm:hidden'}
                        aria-hidden="true"
                      >
                        Next
                      </span>
                    )}
                  </StatusBadge>
                )}
              </div>
            );
          },
        },
        numCol('played', 'GP', (row) => row.played),
        numCol('won', 'W', (row) => renderStatCell(row, 'won', 'wins', row.won)),
        numCol('drawn', 'D', (row) => renderStatCell(row, 'drawn', 'draws', row.drawn)),
        numCol('lost', 'L', (row) => renderStatCell(row, 'lost', 'losses', row.lost)),
        numCol('goalsFor', 'GF', (row) =>
          renderStatCell(row, 'goalsFor', 'goals for', row.goalsFor),
        ),
        numCol('goalsAgainst', 'GA', (row) =>
          renderStatCell(row, 'goalsAgainst', 'goals against', row.goalsAgainst),
        ),
        numCol('goalDifference', 'GD', (row) => (
          <span
            className={
              row.goalDifference > 0
                ? 'text-emerald-400 font-medium'
                : row.goalDifference < 0
                  ? 'text-rose-400 font-medium'
                  : 'text-slate-400'
            }
          >
            {formatGoalDiff(row.goalDifference)}
          </span>
        )),
        numCol(
          'points',
          'Pts',
          (row) => <span className="font-semibold text-white">{row.points}</span>,
          '!px-2',
          '!px-1.5 !py-1',
        ),
        numCol('ppg', 'PPG', (row) => (row.played > 0 ? row.ppg.toFixed(2) : MISSING_VALUE)),
        numCol('reputation', 'Rep', (row) =>
          row.reputation !== null ? row.reputation.toLocaleString() : MISSING_VALUE,
        ),
        numCol(
          'squadValue',
          'Value',
          (row) =>
            row.squadValue !== null && row.squadValue > 0
              ? formatClubMoney(row.squadValue, currencySymbol)
              : MISSING_VALUE,
          `${compactNumCls} whitespace-nowrap`,
        ),
        numCol(
          'weeklyWageBill',
          'Wages',
          (row) =>
            row.weeklyWageBill !== null && row.weeklyWageBill > 0
              ? formatWeeklyWage(row.weeklyWageBill, currencySymbol)
              : MISSING_VALUE,
          `${compactNumCls} whitespace-nowrap`,
        ),
        numCol('avgAge', 'Avg Age', (row) =>
          row.avgAge !== null ? row.avgAge.toFixed(1) : MISSING_VALUE,
        ),
        {
          id: 'form',
          header: 'Form',
          align: 'right',
          numeric: false,
          headerClassName: '!pl-1.5 !pr-3 !py-1',
          cellClassName: 'whitespace-nowrap !pl-1.5 !pr-3',
          render: (row) =>
            row.form.length > 0 ? (
              <div className="inline-flex items-center justify-end gap-0.5">
                {row.form.map((res, idx) => (
                  <span
                    key={`${row.clubName}-form-${idx}`}
                    className={`inline-flex items-center justify-center w-5 h-5 rounded-md text-xs font-mono font-semibold ${getFormBadgeClass(res)}`}
                  >
                    {res.trim().toUpperCase()}
                  </span>
                ))}
              </div>
            ) : (
              <span className="font-mono text-xs text-slate-400">{MISSING_VALUE}</span>
            ),
        },
      ];
    }, [
      isAllView,
      isStandingsView,
      isClubSticky,
      sortKey,
      sortAsc,
      handleSort,
      selectedRivalKey,
      currencySymbol,
      clubsWithPlayedFixtures,
      matchEvidence,
      handleToggleMatchEvidence,
      focusHandoff,
    ]);

    const columns = useMemo(
      () =>
        viewMode === 'standings'
          ? allColumns.filter((col) => STANDINGS_MODE_COLUMN_IDS.has(col.id))
          : viewMode === 'finances'
            ? allColumns.filter((col) => FINANCES_MODE_COLUMN_IDS.has(col.id))
            : allColumns,
      [viewMode, allColumns],
    );

    const projectionZoneConfig = projection?.zoneConfig ?? null;

    const projectionColumns: ReadonlyArray<DataTableColumn<ProjectedClubRow>> = useMemo(() => {
      if (!projectionZoneConfig) return [];
      const projNumCol = (
        id: string,
        sortBy: ProjectionSortKey,
        label: string,
        render: (row: ProjectedClubRow) => React.ReactNode,
        cellClassName = compactNumCls,
        headerClassName = compactNumHeaderCls,
      ): DataTableColumn<ProjectedClubRow> => ({
        id,
        header: renderProjSortHeader(sortBy, label, true),
        align: 'right',
        headerClassName,
        cellClassName,
        ariaSort: projSortKey === sortBy ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render,
      });
      const cols: DataTableColumn<ProjectedClubRow>[] = [
        {
          id: 'currentPosition',
          header: renderProjSortHeader('currentPosition', 'Pos'),
          numeric: true,
          headerClassName: '!pl-2 !pr-1 !py-1',
          cellClassName: '!pl-2 !pr-1',
          ariaSort:
            projSortKey === 'currentPosition' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
          render: (row) => (
            <span className="font-mono tabular-nums text-slate-300">{row.currentPosition}</span>
          ),
        },
        {
          id: 'clubName',
          header: renderProjSortHeader('clubName', 'Club'),
          rowHeader: true,
          headerClassName: '!px-2 !py-1',
          cellClassName: 'whitespace-nowrap !px-2',
          ariaSort:
            projSortKey === 'clubName' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
          render: (row) => (
            <span
              className={
                row.isManagedClub
                  ? 'font-semibold text-emerald-300'
                  : row.isNextOpponent
                    ? 'font-semibold text-amber-300'
                    : 'font-medium text-slate-100'
              }
            >
              {row.clubName}
            </span>
          ),
        },
        projNumCol('played', 'played', 'GP', (row) => row.played),
        projNumCol('currentPoints', 'currentPoints', 'Pts', (row) => (
          <span className="font-semibold text-white">{row.currentPoints}</span>
        )),
        projNumCol('projectedPoints', 'projectedPoints', 'Proj Pts', (row) => (
          <span className="font-semibold text-emerald-400">{row.projectedPoints.toFixed(1)}</span>
        )),
        projNumCol(
          'finishRange',
          'p10Position',
          '10th–90th',
          (row) => <span className="text-slate-300">{row.finishRangeLabel}</span>,
          `${compactNumCls} whitespace-nowrap`,
        ),
        projNumCol('titlePct', 'titlePct', '1st %', (row) => (
          <span className={row.titlePct > 0 ? 'font-semibold text-white' : 'text-slate-400'}>
            {row.titlePct}%
          </span>
        )),
        projNumCol('topZonePct', 'topZonePct', projectionZoneConfig.topZoneLabel, (row) => (
          <span
            className={row.topZonePct >= 50 ? 'font-semibold text-emerald-400' : 'text-slate-300'}
          >
            {row.topZonePct}%
          </span>
        )),
      ];

      if (projectionZoneConfig.hasPlayoffs) {
        cols.push(
          projNumCol('playoffPct', 'playoffPct', 'PO %', (row) => (
            <span
              className={row.playoffPct >= 25 ? 'font-semibold text-amber-400' : 'text-slate-300'}
            >
              {row.playoffPct}%
            </span>
          )),
        );
      }

      cols.push(
        projNumCol(
          'relegationPct',
          'relegationPct',
          'Rel %',
          (row) => (
            <span
              className={row.relegationPct >= 50 ? 'font-semibold text-rose-400' : 'text-slate-300'}
            >
              {row.relegationPct}%
            </span>
          ),
          '!pl-1 !pr-2',
          '!pl-1 !pr-2 !py-1',
        ),
      );

      return cols;
    }, [projectionZoneConfig, projSortKey, projSortAsc]);

    const competitionName =
      leagueStanding?.competitionName ||
      divisionBenchmarks?.competitionName ||
      competitionRules?.competitionName ||
      'Domestic League';

    const isPlayerLeadersView = viewMode === 'player_leaders';

    const normalizedLeaderboardRows = useMemo(
      () =>
        isPlayerLeadersView
          ? normalizePlayerLeaderboardRows({
              players,
              externalTargets: shortlistOverlayTargets,
              clubName,
              competitionName,
            })
          : null,
      [isPlayerLeadersView, players, shortlistOverlayTargets, clubName, competitionName],
    );

    const playerLeaderboardResult = useMemo<PlayerLeaderboardResult | null>(
      () =>
        normalizedLeaderboardRows
          ? rankPlayerLeaderboardRows(normalizedLeaderboardRows, {
              scope: leadersScope,
              positionGroup: leadersPosGroup,
              minMinutes: leadersMinMinutes,
              metric: leadersMetric,
            })
          : null,
      [normalizedLeaderboardRows, leadersScope, leadersPosGroup, leadersMinMinutes, leadersMetric],
    );

    const hasQualifyingBargainMarkets =
      Boolean(crossLeagueValueIndex) && (crossLeagueValueIndex?.leagues?.length ?? 0) >= 2;

    const managedBargainBaseline = useMemo(() => {
      if (!crossLeagueValueIndex?.leagues?.length) return null;
      const managedEntry =
        crossLeagueValueIndex.leagues.find(
          (entry) =>
            entry.isManagedLeague ||
            (crossLeagueValueIndex.managedCompetitionId != null &&
              entry.competitionId === crossLeagueValueIndex.managedCompetitionId),
        ) ?? null;
      if (!managedEntry) return null;
      if (bargainPosFilter !== 'ALL') {
        const slice = managedEntry.byPositionGroup?.[bargainPosFilter];
        if (slice && slice.pricedPlayers > 0) {
          return {
            entry: managedEntry,
            pricedPlayers: slice.pricedPlayers,
            medianValueRatio: slice.medianValueRatio,
            medianTransferValue: slice.medianTransferValue,
            medianWeeklyWage: slice.medianWeeklyWage,
          };
        }
      }
      return {
        entry: managedEntry,
        pricedPlayers: managedEntry.pricedPlayers,
        medianValueRatio: managedEntry.medianValueRatio,
        medianTransferValue: managedEntry.medianTransferValue,
        medianWeeklyWage: managedEntry.medianWeeklyWage,
      };
    }, [crossLeagueValueIndex, bargainPosFilter]);

    const deferredBargainQuery = useDeferredValue(bargainQuery);
    const isMobileViewport = useIsMobileViewport('compact');
    const bargainPageSize = isMobileViewport
      ? MOBILE_LIST_PAGE_SIZE
      : BARGAIN_MARKETS_DESKTOP_PAGE_SIZE;
    const [bargainVisibleLimit, setBargainVisibleLimit] = useState<number>(bargainPageSize);

    useEffect(() => {
      setBargainVisibleLimit(bargainPageSize);
    }, [deferredBargainQuery, bargainPosFilter, bargainPageSize]);

    const bargainRows = useMemo<BargainMarketRow[]>(() => {
      if (!crossLeagueValueIndex?.leagues?.length) return [];
      const query = deferredBargainQuery.trim().toLowerCase();
      const mapped: BargainMarketRow[] = [];
      for (const entry of crossLeagueValueIndex.leagues) {
        if (query) {
          const hay = `${entry.competitionName} ${entry.nationName}`.toLowerCase();
          if (!hay.includes(query)) continue;
        }
        if (bargainPosFilter === 'ALL') {
          mapped.push({
            entry,
            pricedPlayers: entry.pricedPlayers,
            medianValueRatio: entry.medianValueRatio,
            medianTransferValue: entry.medianTransferValue,
            medianWeeklyWage: entry.medianWeeklyWage,
            vsManagedRatioPct: managedBargainBaseline
              ? computePctDiff(entry.medianValueRatio, managedBargainBaseline.medianValueRatio)
              : null,
          });
        } else {
          const slice = entry.byPositionGroup?.[bargainPosFilter];
          if (!slice || slice.pricedPlayers <= 0) continue;
          mapped.push({
            entry,
            pricedPlayers: slice.pricedPlayers,
            medianValueRatio: slice.medianValueRatio,
            medianTransferValue: slice.medianTransferValue,
            medianWeeklyWage: slice.medianWeeklyWage,
            vsManagedRatioPct: managedBargainBaseline
              ? computePctDiff(slice.medianValueRatio, managedBargainBaseline.medianValueRatio)
              : null,
          });
        }
      }
      const dir = bargainSortAsc ? 1 : -1;
      mapped.sort((a, b) => {
        if (bargainSortKey === 'competitionName') {
          return a.entry.competitionName.localeCompare(b.entry.competitionName) * dir;
        }
        const delta = (a[bargainSortKey] - b[bargainSortKey]) * dir;
        if (delta !== 0) return delta;
        return a.entry.competitionName.localeCompare(b.entry.competitionName);
      });
      return mapped;
    }, [
      crossLeagueValueIndex,
      bargainPosFilter,
      deferredBargainQuery,
      bargainSortKey,
      bargainSortAsc,
      managedBargainBaseline,
    ]);

    const visibleBargainRows = useMemo(
      () => takeLeadingWindow(bargainRows, bargainVisibleLimit),
      [bargainRows, bargainVisibleLimit],
    );

    const bargainFilterStatusMessage =
      bargainRows.length === 0
        ? 'No qualifying leagues match the current filters.'
        : `${bargainRows.length} qualifying ${
            bargainRows.length === 1 ? 'league' : 'leagues'
          } shown.`;

    const bargainFilterStatusKey = `${bargainRows.length}|${bargainPosFilter}|${deferredBargainQuery.trim()}`;

    const selectedBargainRow = useMemo(() => {
      if (bargainRows.length === 0) return null;
      if (selectedBargainCompId !== null) {
        const exact = bargainRows.find((r) => r.entry.competitionId === selectedBargainCompId);
        if (exact) return exact;
      }
      return bargainRows.find((r) => !r.entry.isManagedLeague) ?? bargainRows[0] ?? null;
    }, [bargainRows, selectedBargainCompId]);

    const handleBargainSort = useCallback(
      (key: BargainSortKey) => {
        if (bargainSortKey === key) {
          setBargainSortAsc((prev) => !prev);
        } else {
          setBargainSortKey(key);
          setBargainSortAsc(key === 'medianValueRatio' || key === 'competitionName');
        }
      },
      [bargainSortKey],
    );

    const bargainColumns = useMemo<readonly DataTableColumn<BargainMarketRow>[]>(() => {
      const renderBargainSortHeader = (
        key: BargainSortKey,
        label: string,
        alignRight = false,
      ): React.ReactNode =>
        renderSortButton(
          label,
          bargainSortKey === key,
          bargainSortAsc,
          () => handleBargainSort(key),
          alignRight,
          false,
        );

      return [
        {
          id: 'rank',
          header: '#',
          align: 'right',
          headerClassName: '!pl-2 !pr-2 !py-2 w-8',
          cellClassName: '!pl-2 !pr-2 font-mono tabular-nums text-slate-400',
          render: (_row, index) => index + 1,
        },
        {
          id: 'competitionName',
          header: renderBargainSortHeader('competitionName', 'League'),
          rowHeader: true,
          ariaSort:
            bargainSortKey === 'competitionName'
              ? bargainSortAsc
                ? 'ascending'
                : 'descending'
              : 'none',
          render: (row) => {
            const isSelected = selectedBargainRow?.entry.competitionId === row.entry.competitionId;
            return (
              <button
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedBargainCompId(row.entry.competitionId)}
                className="w-full min-h-[44px] desktop-shell:min-h-[36px] flex flex-col justify-center text-left py-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`font-semibold ${isSelected ? 'text-emerald-300' : 'text-white'}`}
                  >
                    {row.entry.competitionName}
                  </span>
                  {row.entry.isManagedLeague && (
                    <StatusBadge tone="positive">Your League</StatusBadge>
                  )}
                </div>
                <div className="text-xs text-slate-400">{row.entry.nationName}</div>
              </button>
            );
          },
        },
        {
          id: 'medianValueRatio',
          header: renderBargainSortHeader('medianValueRatio', 'Value Index', true),
          align: 'right',
          cellClassName: 'font-mono tabular-nums',
          ariaSort:
            bargainSortKey === 'medianValueRatio'
              ? bargainSortAsc
                ? 'ascending'
                : 'descending'
              : 'none',
          render: (row) => (
            <div className="inline-flex flex-col items-end">
              <span className="font-semibold text-white">
                {formatClubMoney(Math.round(row.medianValueRatio), currencySymbol)}/pt
              </span>
              {!row.entry.isManagedLeague && row.vsManagedRatioPct !== null && (
                <span
                  className={`text-xs font-semibold ${
                    row.vsManagedRatioPct < 0
                      ? 'text-emerald-400'
                      : row.vsManagedRatioPct > 0
                        ? 'text-amber-400'
                        : 'text-slate-400'
                  }`}
                >
                  {formatSignedPct(row.vsManagedRatioPct)} vs yours
                </span>
              )}
            </div>
          ),
        },
        {
          id: 'medianTransferValue',
          header: renderBargainSortHeader('medianTransferValue', 'Med Fee', true),
          align: 'right',
          cellClassName: 'font-mono tabular-nums text-slate-200',
          ariaSort:
            bargainSortKey === 'medianTransferValue'
              ? bargainSortAsc
                ? 'ascending'
                : 'descending'
              : 'none',
          render: (row) => formatClubMoney(Math.round(row.medianTransferValue), currencySymbol),
        },
        {
          id: 'medianWeeklyWage',
          header: renderBargainSortHeader('medianWeeklyWage', 'Med Wage', true),
          align: 'right',
          cellClassName: 'font-mono tabular-nums text-slate-200',
          ariaSort:
            bargainSortKey === 'medianWeeklyWage'
              ? bargainSortAsc
                ? 'ascending'
                : 'descending'
              : 'none',
          render: (row) => formatWeeklyWage(Math.round(row.medianWeeklyWage), currencySymbol),
        },
        {
          id: 'pricedPlayers',
          header: renderBargainSortHeader('pricedPlayers', 'Sample', true),
          align: 'right',
          cellClassName: 'font-mono tabular-nums text-slate-400',
          ariaSort:
            bargainSortKey === 'pricedPlayers'
              ? bargainSortAsc
                ? 'ascending'
                : 'descending'
              : 'none',
          render: (row) => row.pricedPlayers,
        },
      ];
    }, [bargainSortKey, bargainSortAsc, currencySymbol, selectedBargainRow, handleBargainSort]);

    const handleAskAnalystBargainMarket = () => {
      if (!onAskAnalyst || !selectedBargainRow) return;
      captureEvent('league_report_analyst_handoff', { kind: 'bargain_market' });
      const posScopeLabel =
        bargainPosFilter === 'ALL' ? 'all positions' : `${bargainPosFilter} position group`;
      const feeStr = formatClubMoney(
        Math.round(selectedBargainRow.medianTransferValue),
        currencySymbol,
      );
      const wageStr = formatWeeklyWage(
        Math.round(selectedBargainRow.medianWeeklyWage),
        currencySymbol,
      );
      const ratioStr = formatClubMoney(
        Math.round(selectedBargainRow.medianValueRatio),
        currencySymbol,
      );
      const vsLine =
        managedBargainBaseline && !selectedBargainRow.entry.isManagedLeague
          ? ` Compared to ${managedBargainBaseline.entry.competitionName} (${formatClubMoney(Math.round(managedBargainBaseline.medianValueRatio), currencySymbol)}/pt, median fee ${formatClubMoney(Math.round(managedBargainBaseline.medianTransferValue), currencySymbol)}, median wage ${formatWeeklyWage(Math.round(managedBargainBaseline.medianWeeklyWage), currencySymbol)}), this market is ${formatSignedPct(selectedBargainRow.vsManagedRatioPct)} on value index.`
          : '';
      const prompt = `Scout ${selectedBargainRow.entry.competitionName} (${selectedBargainRow.entry.nationName}) as a bargain recruitment market for ${clubName} across ${posScopeLabel}. Using only visible FM27 attributes, transfer fees, and wages (${selectedBargainRow.pricedPlayers} priced first-team players; value index ${ratioStr}/pt, median fee ${feeStr}, median wage ${wageStr}),${vsLine} Which squad gaps at ${clubName} are best targeted in ${selectedBargainRow.entry.competitionName}, and what recruitment assignment criteria (age, visible attributes, contract length, and wage cap) should I set?`;
      onAskAnalyst(prompt);
    };

    const promoPlaces =
      typeof competitionRules?.promotionPlaces === 'number' && competitionRules.promotionPlaces > 0
        ? competitionRules.promotionPlaces
        : 0;
    const playoffPlaces =
      typeof competitionRules?.playoffPlaces === 'number' && competitionRules.playoffPlaces > 0
        ? competitionRules.playoffPlaces
        : 0;
    const relegPlaces =
      typeof competitionRules?.relegationPlaces === 'number' &&
      competitionRules.relegationPlaces > 0
        ? competitionRules.relegationPlaces
        : 0;
    const hasZoneLegend =
      normalizedStandings.totalTeams > 0 &&
      (promoPlaces > 0 || playoffPlaces > 0 || relegPlaces > 0);

    const hasAnalystContext = Boolean(comparison);
    const isTableView = viewMode === 'standings' || viewMode === 'finances' || viewMode === 'all';
    const hasWageRoomAlert =
      projectedWageRoom.available &&
      projectedWageRoom.projectedWageRoomWeekly !== null &&
      projectedWageRoom.projectedWageRoomWeekly < 0;
    const showAgreedDealsBar =
      isTableView && sortedRows.length > 0 && (resolvedAgreedDeals.length > 0 || hasWageRoomAlert);

    const handleAskAnalyst = () => {
      if (!onAskAnalyst || !hasAnalystContext) return;
      captureEvent('league_report_analyst_handoff', { kind: 'benchmark' });
      const prompt = buildLeagueReportAnalystPrompt({
        clubName,
        report: comparison,
        leagueStanding,
        currencySymbol,
      });
      onAskAnalyst(prompt);
    };

    const sectionHeadingText =
      viewMode === 'projections'
        ? 'Projections'
        : viewMode === 'charts'
          ? 'Season Trajectory'
          : viewMode === 'bargain_markets'
            ? 'Bargain Markets'
            : viewMode === 'player_leaders'
              ? 'Player Leaders'
              : competitionName;

    const handleResetLeadersFilters = useCallback(() => {
      setLeadersScope('everyone');
      setLeadersPosGroup('ALL');
      setLeadersMinMinutes(0);
    }, []);

    const playerLeadersSubtitle = `${competitionName} · Own squad & external targets`;

    const leadersSharedProps = {
      players,
      externalTargets: shortlistOverlayTargets,
      clubName,
      competitionName,
      scope: leadersScope,
      positionGroup: leadersPosGroup,
      minMinutes: leadersMinMinutes,
      metric: leadersMetric,
      result: playerLeaderboardResult,
      isFastSync,
      onSelectPlayer,
      onRequestFullSync,
    };

    const projectionsSubtitle = `${competitionName}${
      projection?.hasFullSchedule
        ? ` · ${projection.iterations.toLocaleString()} Monte Carlo runs · ${projection.remainingFixturesCount} remaining fixtures`
        : normalizedStandings.totalTeams > 0
          ? ` · ${normalizedStandings.totalTeams} Teams`
          : ''
    }`;

    const bargainMarketsSubtitle =
      hasQualifyingBargainMarkets && crossLeagueValueIndex
        ? `${crossLeagueValueIndex.totalQualifyingLeagues} qualifying leagues · ${crossLeagueValueIndex.totalPricedPlayers.toLocaleString()} priced players`
        : 'Cross-league fee & wage efficiency index';

    const showMarketComparisonSplit =
      viewMode === 'bargain_markets' && hasQualifyingBargainMarkets && Boolean(selectedBargainRow);
    const isFullWidthView = !showMarketComparisonSplit;
    const hasSplitSummary =
      isTableView && Boolean(leagueStanding?.homeSplit || leagueStanding?.awaySplit);
    const showMergedSummaryStrip = hasSplitSummary || showAgreedDealsBar;

    return (
      <>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Column: Full Domestic Standings */}
          <section
            aria-label="League standings"
            data-surface="recessed"
            className={`${isFullWidthView ? 'lg:col-span-12' : 'lg:col-span-8'} surface-recessed border rounded-xl p-4 space-y-3`}
          >
            <div className="space-y-2">
              <div className="min-w-0">
                <SectionHeading
                  level={2}
                  scale="section"
                  title={sectionHeadingText}
                  className="text-white truncate"
                >
                  {sectionHeadingText}
                </SectionHeading>
                {viewMode === 'projections' ? (
                  <p
                    title={projectionsSubtitle}
                    className="type-meta font-mono tabular-nums text-slate-400 mt-0.5 truncate"
                  >
                    {projectionsSubtitle}
                  </p>
                ) : viewMode === 'charts' ? (
                  <p title={competitionName} className="type-meta text-slate-400 mt-0.5 truncate">
                    {competitionName}
                  </p>
                ) : viewMode === 'bargain_markets' ? (
                  <p
                    title={bargainMarketsSubtitle}
                    className="type-meta font-mono tabular-nums text-slate-400 mt-0.5"
                  >
                    {bargainMarketsSubtitle}
                  </p>
                ) : viewMode === 'player_leaders' ? (
                  <p
                    title={playerLeadersSubtitle}
                    className="type-meta font-mono tabular-nums text-slate-400 mt-0.5"
                  >
                    {playerLeadersSubtitle}
                  </p>
                ) : normalizedStandings.totalTeams > 0 ? (
                  <p className="type-meta font-mono tabular-nums text-slate-400 mt-0.5">
                    {normalizedStandings.totalTeams} Teams
                  </p>
                ) : null}
              </div>

              <div
                role="group"
                aria-label="Standings table view mode"
                className="inline-flex flex-wrap max-w-full rounded-lg border border-slate-700 bg-slate-900/70 p-0.5"
              >
                {STANDINGS_VIEW_MODES.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={viewMode === mode.id}
                    onClick={() => {
                      if (mode.id !== viewMode) {
                        setViewMode(mode.id);
                        if (mode.id !== 'standings' && mode.id !== 'all') {
                          setMatchEvidence(null);
                        }
                        captureEvent('league_report_view_changed', { view_mode: mode.id });
                      }
                    }}
                    className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 px-3 py-1 rounded-md text-xs font-medium transition-colors desktop-shell:whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                      viewMode === mode.id
                        ? 'bg-slate-800/70 text-white shadow-xs font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {isTableView && hasZoneLegend && (
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 tabular-nums">
                {promoPlaces > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={`inline-flex items-center justify-center px-1 py-0.5 rounded-md text-xs font-mono font-semibold leading-none whitespace-nowrap ${getZoneBadge('promotion')?.className ?? ''}`}
                    >
                      P
                    </span>
                    <span>Promotion (1{promoPlaces > 1 ? `–${promoPlaces}` : ''})</span>
                  </span>
                )}
                {playoffPlaces > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={`inline-flex items-center justify-center px-1 py-0.5 rounded-md text-xs font-mono font-semibold leading-none whitespace-nowrap ${getZoneBadge('playoff')?.className ?? ''}`}
                    >
                      PO
                    </span>
                    <span>
                      Playoffs ({promoPlaces + 1}–{promoPlaces + playoffPlaces})
                    </span>
                  </span>
                )}
                {relegPlaces > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={`inline-flex items-center justify-center px-1 py-0.5 rounded-md text-xs font-mono font-semibold leading-none whitespace-nowrap ${getZoneBadge('relegation')?.className ?? ''}`}
                    >
                      R
                    </span>
                    <span>
                      Relegation ({Math.max(1, normalizedStandings.totalTeams - relegPlaces + 1)}–
                      {normalizedStandings.totalTeams})
                    </span>
                  </span>
                )}
              </div>
            )}

            {/* Compact Horizontal Summary Strip: Home/Away Splits + Future Incoming Contracts */}
            {showMergedSummaryStrip && (
              <div
                data-surface="elevated"
                data-testid="league-report-summary-strip"
                className="surface-elevated border rounded-xl px-4 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-300"
              >
                {hasSplitSummary && leagueStanding && (
                  <div
                    role="region"
                    aria-label="Home and away split summary"
                    className="flex flex-wrap items-center gap-x-4 gap-y-1"
                  >
                    {leagueStanding.homeSplit && (
                      <div className="inline-flex flex-wrap items-baseline gap-2">
                        <span className="type-label text-slate-400">Home Split</span>
                        <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-400">
                          {leagueStanding.homeSplit.points} pts
                        </span>
                        <span className="type-meta font-mono tabular-nums text-slate-400">
                          {leagueStanding.homeSplit.played}GP {leagueStanding.homeSplit.won}W-
                          {leagueStanding.homeSplit.drawn}D-{leagueStanding.homeSplit.lost}L
                        </span>
                      </div>
                    )}
                    {leagueStanding.homeSplit && leagueStanding.awaySplit && (
                      <span
                        aria-hidden="true"
                        className="hidden sm:inline-block h-4 w-px bg-slate-700"
                      />
                    )}
                    {leagueStanding.awaySplit && (
                      <div className="inline-flex flex-wrap items-baseline gap-2">
                        <span className="type-label text-slate-400">Away Split</span>
                        <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-amber-400">
                          {leagueStanding.awaySplit.points} pts
                        </span>
                        <span className="type-meta font-mono tabular-nums text-slate-400">
                          {leagueStanding.awaySplit.played}GP {leagueStanding.awaySplit.won}W-
                          {leagueStanding.awaySplit.drawn}D-{leagueStanding.awaySplit.lost}L
                        </span>
                      </div>
                    )}
                  </div>
                )}
                {hasSplitSummary && showAgreedDealsBar && (
                  <span
                    aria-hidden="true"
                    className="hidden lg:inline-block h-4 w-px bg-slate-700"
                  />
                )}
                {showAgreedDealsBar && (
                  <div className="flex flex-wrap items-center justify-between gap-2 flex-1 min-w-0">
                    <div className="inline-flex flex-wrap items-center gap-1">
                      <FileSignature
                        aria-hidden="true"
                        className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                      />
                      <span title="Decoded from FM27 save contract chains; future contract entries can include unaccepted offers and do not guarantee a confirmed move.">
                        Future Incoming Contracts (unconfirmed):{' '}
                        <strong className="text-white">
                          {resolvedAgreedDeals.length}{' '}
                          {resolvedAgreedDeals.length === 1 ? 'player' : 'players'}
                        </strong>
                        {projectedWageRoom.agreedIncomingWeekly > 0 && (
                          <>
                            {' '}
                            (
                            <span className="font-mono tabular-nums text-amber-300">
                              {formatWeeklyWage(
                                projectedWageRoom.agreedIncomingWeekly,
                                currencySymbol,
                              )}
                            </span>{' '}
                            committed)
                          </>
                        )}
                      </span>
                      {projectedWageRoom.available && (
                        <span>
                          · Projected Wage Room:{' '}
                          <strong
                            className={`font-mono tabular-nums ${getStatusTextClass(
                              getSignedWageRoomTone(projectedWageRoom.projectedWageRoomWeekly),
                            )}`}
                          >
                            {projectedWageRoom.projectedWageRoomLabel}
                          </strong>
                        </span>
                      )}
                    </div>
                    {onOpenRelegatedRaids && relegatedClubsCount > 0 && (
                      <button
                        type="button"
                        onClick={onOpenRelegatedRaids}
                        className="min-h-[44px] desktop-shell:min-h-[36px] text-xs font-medium text-sky-400 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg shrink-0"
                      >
                        Relegated Club Raids ({relegatedClubsCount})
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {normalizedStandings.isFallbackTop5 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                Showing top-5 standings snapshot. Re-sync a full .fm save to load every division
                club, rival squad drilldowns, and recent form badges.
              </div>
            )}

            {viewMode === 'projections' ? (
              projection?.hasFullSchedule && sortedProjectedRows.length > 0 ? (
                <div
                  data-surface="elevated"
                  data-testid="league-projections-table"
                  className="surface-elevated border rounded-xl overflow-hidden"
                >
                  {isRefiningProjection && (
                    <div
                      role="status"
                      aria-live="polite"
                      data-testid="league-projections-refining"
                      className="px-4 py-2 text-xs text-slate-400 border-b border-slate-800"
                    >
                      Refining 4,000-run projections…
                    </div>
                  )}
                  <DataTable
                    label={`${competitionName} projected table`}
                    caption={`${competitionName} Monte Carlo projected final table`}
                    columns={projectionColumns}
                    rows={sortedProjectedRows}
                    dense
                    getRowKey={(row) => `proj-${row.clubUid}-${row.clubName}`}
                    containerClassName="overflow-x-auto"
                    rowClassName={(row) => {
                      const zoneCls = getZoneBorderClass(row.zone);
                      if (row.isManagedClub) {
                        return `${zoneCls} bg-emerald-500/15 transition-colors`;
                      }
                      if (row.isNextOpponent) {
                        return `${zoneCls} bg-amber-500/10 transition-colors`;
                      }
                      return `${zoneCls} hover:bg-slate-800/70 transition-colors`;
                    }}
                  />
                </div>
              ) : isComputingProjection ? (
                <div
                  role="status"
                  aria-live="polite"
                  data-surface="elevated"
                  data-testid="league-projections-computing"
                  className="surface-elevated border rounded-xl p-6 text-sm text-slate-400"
                >
                  Computing 4,000-run Monte Carlo projections…
                </div>
              ) : (
                <PartialSaveNotice
                  variant="card"
                  tone="amber"
                  headingLevel={3}
                  testId="league-projections-fallback"
                  icon={<Trophy aria-hidden="true" className="w-5 h-5" />}
                  title="Full Sync required for Monte Carlo projections"
                  description="This snapshot does not include the full remaining domestic division schedule. Pre-match Poisson odds remain active from table averages, and running a Full Sync unlocks 4,000-run projected tables and finish-zone odds."
                  onAction={onRequestFullSync}
                  telemetryEventName="full_sync_cta_clicked"
                  telemetrySource="league_report"
                />
              )
            ) : viewMode === 'charts' ? (
              trajectory?.hasFullSchedule && trajectory.series.length > 0 ? (
                (() => {
                  const isStandingsRaceActive =
                    seasonChartMode === 'standings' && Boolean(standingsRace?.hasFullSchedule);
                  const activeSeasonChartMode = isStandingsRaceActive
                    ? 'standings'
                    : seasonChartMode === 'standings'
                      ? 'points'
                      : seasonChartMode;
                  return (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <div
                          role="group"
                          aria-label="Season trajectory chart mode"
                          className="inline-flex flex-wrap max-w-full rounded-lg border border-slate-700 bg-slate-900/70 p-0.5"
                        >
                          <button
                            type="button"
                            aria-pressed={activeSeasonChartMode === 'points'}
                            onClick={() => setSeasonChartMode('points')}
                            className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              activeSeasonChartMode === 'points'
                                ? 'bg-slate-800/70 text-white shadow-xs font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Points Race
                          </button>
                          <button
                            type="button"
                            aria-pressed={activeSeasonChartMode === 'position'}
                            onClick={() => setSeasonChartMode('position')}
                            className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              activeSeasonChartMode === 'position'
                                ? 'bg-slate-800/70 text-white shadow-xs font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Matchday Position
                          </button>
                          <button
                            type="button"
                            aria-pressed={activeSeasonChartMode === 'elo'}
                            onClick={() => setSeasonChartMode('elo')}
                            className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              activeSeasonChartMode === 'elo'
                                ? 'bg-slate-800/70 text-white shadow-xs font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Elo Power Rating
                          </button>
                          <button
                            type="button"
                            aria-pressed={activeSeasonChartMode === 'standings'}
                            onClick={() => setSeasonChartMode('standings')}
                            className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                              activeSeasonChartMode === 'standings'
                                ? 'bg-slate-800/70 text-white shadow-xs font-semibold'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            Standings Race
                          </button>
                        </div>
                      </div>
                      {isStandingsRaceActive && standingsRace ? (
                        <LazyBoundary
                          scopeLabel="Standings Race"
                          fallback={
                            <div
                              role="status"
                              aria-live="polite"
                              data-surface="elevated"
                              className="surface-elevated border rounded-xl p-6 text-xs text-slate-400"
                            >
                              Loading Standings Race…
                            </div>
                          }
                        >
                          <StandingsRaceReplay
                            race={standingsRace}
                            competitionName={competitionName}
                          />
                        </LazyBoundary>
                      ) : (
                        <LeagueTrajectoryChart
                          trajectory={trajectory}
                          eloSeries={eloSeries}
                          competitionName={competitionName}
                          mode={
                            activeSeasonChartMode === 'standings' ? 'points' : activeSeasonChartMode
                          }
                          onModeChange={setSeasonChartMode}
                          hideModeSwitcher
                        />
                      )}
                    </div>
                  );
                })()
              ) : isFastSync ? (
                <PartialSaveNotice
                  variant="card"
                  tone="amber"
                  headingLevel={3}
                  testId="league-charts-fallback"
                  icon={<BarChart3 aria-hidden="true" className="w-5 h-5" />}
                  title="Full Sync required for season trajectory charts"
                  description="Points Race, Matchday Position, Elo Power Rating, and Standings Race need match-by-match domestic division results. Run a Full Sync of your .fm save to unlock interactive season charts."
                  onAction={onRequestFullSync}
                  telemetryEventName="full_sync_cta_clicked"
                  telemetrySource="league_report"
                />
              ) : (leagueStanding?.fixtures?.length ?? 0) > 0 ? (
                <PartialSaveNotice
                  variant="card"
                  tone="slate"
                  headingLevel={3}
                  testId="league-charts-fallback"
                  icon={<BarChart3 aria-hidden="true" className="w-5 h-5" />}
                  title="Pre-season schedule loaded (Matchday 0)"
                  description="Your domestic division schedule is loaded, with no competitive league matches played yet. Points Race, Matchday Position, Elo Power Rating, and Standings Race will populate automatically after the first domestic match is played and imported."
                />
              ) : (
                <PartialSaveNotice
                  variant="card"
                  tone="amber"
                  headingLevel={3}
                  testId="league-charts-fallback"
                  icon={<BarChart3 aria-hidden="true" className="w-5 h-5" />}
                  title="Domestic fixture schedule unavailable"
                  description="The domestic fixture schedule is unavailable in this snapshot, so match-by-match Points Race, Matchday Position, Elo Power Rating, and Standings Race charts cannot be plotted yet. Run a Full Sync of your .fm save to populate season charts."
                  onAction={onRequestFullSync}
                  telemetryEventName="full_sync_cta_clicked"
                  telemetrySource="league_report"
                />
              )
            ) : viewMode === 'bargain_markets' ? (
              hasQualifyingBargainMarkets ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div
                      role="group"
                      aria-label="Bargain Markets position filter"
                      className="inline-flex flex-wrap rounded-lg border border-slate-700 bg-slate-900/70 p-0.5"
                    >
                      {BARGAIN_POSITION_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          ref={
                            opt.id === 'ALL'
                              ? focusHandoff.registerTarget('bargain-pos-all')
                              : undefined
                          }
                          type="button"
                          aria-pressed={bargainPosFilter === opt.id}
                          onClick={() => setBargainPosFilter(opt.id)}
                          className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                            bargainPosFilter === opt.id
                              ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <div className="relative flex-1 min-w-[180px] max-w-xs">
                      <Search
                        aria-hidden="true"
                        className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      />
                      <input
                        ref={focusHandoff.registerTarget('bargain-search-input')}
                        type="search"
                        value={bargainQuery}
                        onChange={(e) => setBargainQuery(e.target.value)}
                        placeholder="Filter league or nation…"
                        aria-label="Filter leagues or nations"
                        className="w-full min-h-[44px] desktop-shell:min-h-[36px] pl-8 pr-3 py-2 rounded-lg border border-slate-700 bg-slate-900/70 text-xs text-white placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      />
                    </div>
                  </div>

                  <FilterResultsStatus
                    message={bargainFilterStatusMessage}
                    changeKey={bargainFilterStatusKey}
                    testId="bargain-markets-filter-status"
                  />

                  {bargainRows.length > 0 ? (
                    <div
                      data-surface="elevated"
                      data-testid="bargain-markets-table"
                      className="surface-elevated border rounded-xl overflow-hidden"
                    >
                      <DataTable
                        label="Cross-league bargain markets index"
                        caption="Qualifying leagues ranked by median transfer value per visible attribute tier"
                        columns={bargainColumns}
                        rows={visibleBargainRows}
                        dense
                        getRowKey={(row) => `bargain-${row.entry.competitionId}`}
                        containerClassName="overflow-x-auto"
                        rowClassName={(row) => {
                          if (row.entry.isManagedLeague) {
                            return 'border-l-2 border-l-emerald-500 bg-emerald-500/15 transition-colors';
                          }
                          if (selectedBargainRow?.entry.competitionId === row.entry.competitionId) {
                            return 'border-l-2 border-l-sky-500 bg-sky-500/10 transition-colors';
                          }
                          return 'border-l-2 border-l-transparent hover:bg-slate-800/70 transition-colors';
                        }}
                      />
                      {bargainRows.length > visibleBargainRows.length &&
                        (() => {
                          const remaining = bargainRows.length - visibleBargainRows.length;
                          const nextStep = Math.min(bargainPageSize, remaining);
                          return (
                            <div
                              data-testid="bargain-markets-pagination"
                              className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 surface-recessed"
                            >
                              <span className="type-meta text-slate-400">
                                Showing {visibleBargainRows.length} of {bargainRows.length}{' '}
                                qualifying leagues
                              </span>
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBargainVisibleLimit((prev) =>
                                      nextWindowLimit(prev, bargainPageSize, bargainRows.length),
                                    )
                                  }
                                  className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                                >
                                  Show {nextStep} more
                                </button>
                                {remaining > bargainPageSize && (
                                  <button
                                    type="button"
                                    onClick={() => setBargainVisibleLimit(bargainRows.length)}
                                    className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                                  >
                                    Show all ({bargainRows.length})
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                    </div>
                  ) : (
                    <div
                      data-surface="elevated"
                      data-testid="bargain-markets-empty"
                      className="surface-elevated border rounded-xl p-6 text-center space-y-3"
                    >
                      <p className="text-xs text-slate-400">
                        {bargainQuery.trim()
                          ? `No qualifying leagues match “${bargainQuery.trim()}” for ${bargainPosFilter === 'ALL' ? 'all positions' : bargainPosFilter}.`
                          : `No qualifying leagues match ${bargainPosFilter === 'ALL' ? 'all positions' : bargainPosFilter}.`}
                      </p>
                      <div>
                        <button
                          type="button"
                          onClick={() => {
                            focusHandoff.requestFocus(['bargain-search-input', 'bargain-pos-all']);
                            setBargainQuery('');
                            setBargainPosFilter('ALL');
                          }}
                          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          Clear filters
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <PartialSaveNotice
                  variant="card"
                  tone="amber"
                  headingLevel={3}
                  testId="bargain-markets-fallback"
                  icon={<Globe aria-hidden="true" className="w-5 h-5" />}
                  title="Multi-league database required for Bargain Markets"
                  description="Bargain Markets compares median transfer values and weekly wages per visible attribute tier across loaded divisions with at least 30 priced first-team players. Run a Full Sync on a save with 2 or more loaded leagues to unlock cross-league value rankings."
                  onAction={onRequestFullSync}
                  telemetryEventName="full_sync_cta_clicked"
                  telemetrySource="league_report"
                />
              )
            ) : viewMode === 'player_leaders' ? (
              <LazyBoundary
                scopeLabel="Player Leaders"
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    data-surface="elevated"
                    className="surface-elevated border rounded-xl p-6 text-xs text-slate-400"
                  >
                    Loading Player Leaders…
                  </div>
                }
              >
                <LeaguePlayerLeadersView
                  {...leadersSharedProps}
                  onScopeChange={setLeadersScope}
                  onPositionGroupChange={setLeadersPosGroup}
                  onMinMinutesChange={setLeadersMinMinutes}
                  onMetricChange={setLeadersMetric}
                  onResetFilters={handleResetLeadersFilters}
                  onOpenShortlistTarget={onOpenShortlistTarget}
                  emptyStateActions={emptyStateActions}
                />
              </LazyBoundary>
            ) : sortedRows.length > 0 ? (
              <div className="space-y-3">
                <div
                  data-surface="elevated"
                  className="surface-elevated border rounded-xl overflow-hidden"
                >
                  <DataTable
                    label={`${competitionName} standings table`}
                    caption={`${competitionName} league table`}
                    columns={columns}
                    rows={sortedRows}
                    dense
                    getRowKey={(row) =>
                      `${row.position}-${normalizeClubUid(row.clubUid) ?? row.clubName}`
                    }
                    containerClassName="overflow-x-auto"
                    rowClassName={(row) => {
                      const zoneCls = getZoneBorderClass(row.zone);
                      if (row.isManagedClub) {
                        return `${zoneCls} bg-emerald-500/15 transition-colors`;
                      }
                      if (row.isNextOpponent) {
                        return `${zoneCls} bg-amber-500/10 transition-colors`;
                      }
                      return `${zoneCls} hover:bg-slate-800/70 transition-colors`;
                    }}
                  />
                </div>
                {matchEvidence &&
                  (viewMode === 'standings' || viewMode === 'all') &&
                  leagueStanding?.fixtures && (
                    <div
                      ref={matchEvidenceContainerRef}
                      data-testid="league-match-evidence-container"
                      className="scroll-mt-20"
                    >
                      <LazyBoundary
                        scopeLabel="Match Evidence"
                        fallback={
                          <div
                            role="status"
                            aria-live="polite"
                            data-surface="elevated"
                            className="surface-elevated border rounded-xl p-4 text-xs text-slate-400"
                          >
                            Loading {matchEvidence.clubName} match evidence…
                          </div>
                        }
                      >
                        <LeagueMatchEvidenceTray
                          clubUid={matchEvidence.clubUid}
                          clubName={matchEvidence.clubName}
                          activeFilter={matchEvidence.filter}
                          fixtures={leagueStanding.fixtures}
                          rows={leagueStanding.rows ?? EMPTY_STANDING_ROWS}
                          onFilterChange={handleMatchEvidenceFilterChange}
                          onClose={handleCloseMatchEvidence}
                          onMountChange={setIsMatchEvidenceTrayMounted}
                        />
                      </LazyBoundary>
                    </div>
                  )}
              </div>
            ) : (
              <div
                data-surface="elevated"
                className="surface-elevated border rounded-xl p-6 text-center space-y-2"
              >
                <Trophy aria-hidden="true" className="w-6 h-6 mx-auto text-slate-400" />
                <SectionHeading level={3} scale="card" className="text-white">
                  No domestic standings loaded
                </SectionHeading>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Full division standings and recent form require an imported .fm save with at least
                  one active domestic league table.
                </p>
                {emptyStateActions}
              </div>
            )}
          </section>

          {/* Right Column: Market Comparison (Bargain Markets) or Squad Benchmarks */}
          <div className={`${isFullWidthView ? 'lg:col-span-12' : 'lg:col-span-4'} space-y-4`}>
            {viewMode === 'player_leaders' && playerLeaderboardResult?.hasSeasonStats && (
              <LazyBoundary
                scopeLabel="Player Leaders Summary"
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    data-surface="recessed"
                    className="surface-recessed border rounded-xl p-4 text-xs text-slate-400"
                  >
                    Loading squad summary…
                  </div>
                }
              >
                <PlayerLeadersSummaryCard {...leadersSharedProps} />
              </LazyBoundary>
            )}
            {viewMode === 'bargain_markets' && hasQualifyingBargainMarkets && selectedBargainRow ? (
              <section
                aria-label="Selected market comparison"
                data-surface="recessed"
                data-testid="bargain-market-comparison"
                className="surface-recessed border rounded-xl p-4 space-y-3"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <SectionHeading level={2} scale="section" className="text-white truncate">
                        {selectedBargainRow.entry.competitionName}
                      </SectionHeading>
                      <p className="type-meta text-slate-400 truncate">
                        {selectedBargainRow.entry.nationName} · {selectedBargainRow.pricedPlayers}{' '}
                        priced players ·{' '}
                        {bargainPosFilter === 'ALL' ? 'All Positions' : bargainPosFilter}
                      </p>
                    </div>
                    {onAskAnalyst && (
                      <PrimaryButton
                        variant="info"
                        size="sm"
                        onClick={handleAskAnalystBargainMarket}
                        className="whitespace-nowrap shrink-0"
                      >
                        <BarChart3 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                        <span>Ask Analyst</span>
                      </PrimaryButton>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  {(() => {
                    const feeDiffPct = managedBargainBaseline
                      ? computePctDiff(
                          selectedBargainRow.medianTransferValue,
                          managedBargainBaseline.medianTransferValue,
                        )
                      : null;
                    const wageDiffPct = managedBargainBaseline
                      ? computePctDiff(
                          selectedBargainRow.medianWeeklyWage,
                          managedBargainBaseline.medianWeeklyWage,
                        )
                      : null;
                    const metrics = [
                      {
                        label: 'Value Index (Fee / Attr Tier)',
                        value: `${formatClubMoney(Math.round(selectedBargainRow.medianValueRatio), currencySymbol)}/pt`,
                        baseline: managedBargainBaseline
                          ? `${formatClubMoney(Math.round(managedBargainBaseline.medianValueRatio), currencySymbol)}/pt`
                          : null,
                        diffPct: selectedBargainRow.entry.isManagedLeague
                          ? null
                          : selectedBargainRow.vsManagedRatioPct,
                      },
                      {
                        label: 'Median Transfer Value',
                        value: formatClubMoney(
                          Math.round(selectedBargainRow.medianTransferValue),
                          currencySymbol,
                        ),
                        baseline: managedBargainBaseline
                          ? formatClubMoney(
                              Math.round(managedBargainBaseline.medianTransferValue),
                              currencySymbol,
                            )
                          : null,
                        diffPct: selectedBargainRow.entry.isManagedLeague ? null : feeDiffPct,
                      },
                      {
                        label: 'Median Weekly Wage',
                        value: formatWeeklyWage(
                          Math.round(selectedBargainRow.medianWeeklyWage),
                          currencySymbol,
                        ),
                        baseline: managedBargainBaseline
                          ? formatWeeklyWage(
                              Math.round(managedBargainBaseline.medianWeeklyWage),
                              currencySymbol,
                            )
                          : null,
                        diffPct: selectedBargainRow.entry.isManagedLeague ? null : wageDiffPct,
                      },
                    ];

                    return metrics.map((metric) => (
                      <div
                        key={metric.label}
                        data-surface="elevated"
                        className="surface-elevated border rounded-xl p-3 space-y-1"
                      >
                        <div className="type-label text-slate-400">{metric.label}</div>
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums">
                          <span className="min-w-0 break-words type-kpi-value text-white">
                            {metric.value}
                          </span>
                          {metric.diffPct !== null && (
                            <span
                              className={`min-w-0 break-words type-meta font-semibold ${
                                metric.diffPct < 0
                                  ? 'text-emerald-400'
                                  : metric.diffPct > 0
                                    ? 'text-amber-400'
                                    : 'text-slate-400'
                              }`}
                            >
                              {formatSignedPct(metric.diffPct)} vs your division
                            </span>
                          )}
                        </div>
                        {metric.baseline && !selectedBargainRow.entry.isManagedLeague && (
                          <div className="min-w-0 break-words type-meta font-mono tabular-nums text-slate-400">
                            {managedBargainBaseline?.entry.competitionName}: {metric.baseline}
                          </div>
                        )}
                      </div>
                    ));
                  })()}
                </div>

                <div
                  data-surface="elevated"
                  className="surface-elevated border rounded-xl p-3 space-y-2"
                >
                  <div className="type-label text-slate-400">Position-Group Value Breakdown</div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
                    {(['GK', 'DEF', 'MID', 'FWD'] as const).map((pos) => {
                      const slice = selectedBargainRow.entry.byPositionGroup?.[pos];
                      return (
                        <div
                          key={pos}
                          className="min-w-0 rounded-lg border border-slate-800 px-3 py-2 space-y-0.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-x-2">
                            <span className="type-label font-mono font-semibold text-white">
                              {pos}
                            </span>
                            <span className="type-meta font-mono tabular-nums text-slate-400">
                              {slice ? `${slice.pricedPlayers}p` : MISSING_VALUE}
                            </span>
                          </div>
                          <div className="type-kpi-value text-emerald-400 break-words">
                            {slice
                              ? `${formatClubMoney(Math.round(slice.medianValueRatio), currencySymbol)}/pt`
                              : MISSING_VALUE}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            ) : (
              <section
                aria-label="Squad versus division benchmarks"
                data-surface="recessed"
                className="surface-recessed border rounded-xl p-4 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <SectionHeading level={2} scale="section" className="text-white truncate">
                      Squad Benchmarks
                    </SectionHeading>
                    <p className="type-meta text-slate-400 truncate">{competitionName}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label="Squad comparison scope"
                      className="inline-flex flex-wrap max-w-full rounded-lg border border-slate-700 bg-slate-900/70 p-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={scope === 'firstTeam'}
                        disabled={!comparison}
                        title={
                          !comparison
                            ? 'Import a .fm save with division benchmarks to switch squad scope'
                            : undefined
                        }
                        onClick={() => {
                          if (scope !== 'firstTeam') {
                            setScope('firstTeam');
                            captureEvent('league_report_scope_changed', { scope: 'firstTeam' });
                          }
                        }}
                        className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors desktop-shell:whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed ${
                          !comparison ? 'cursor-not-allowed' : 'cursor-pointer'
                        } ${
                          scope === 'firstTeam'
                            ? 'bg-slate-800/70 text-white shadow-xs font-semibold'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        First Team
                      </button>
                      <button
                        type="button"
                        aria-pressed={scope === 'startingXI'}
                        disabled={!comparison}
                        title={
                          !comparison
                            ? 'Import a .fm save with division benchmarks to switch squad scope'
                            : undefined
                        }
                        onClick={() => {
                          if (scope !== 'startingXI') {
                            setScope('startingXI');
                            captureEvent('league_report_scope_changed', { scope: 'startingXI' });
                          }
                        }}
                        className={`min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1 rounded-md text-xs font-medium transition-colors desktop-shell:whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed ${
                          !comparison ? 'cursor-not-allowed' : 'cursor-pointer'
                        } ${
                          scope === 'startingXI'
                            ? 'bg-slate-800/70 text-white shadow-xs font-semibold'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Starting XI
                      </button>
                    </div>

                    {onAskAnalyst &&
                      (hasAnalystContext ? (
                        <PrimaryButton
                          variant="info"
                          size="sm"
                          onClick={handleAskAnalyst}
                          className="whitespace-nowrap"
                        >
                          <BarChart3 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                          <span>Ask Analyst</span>
                        </PrimaryButton>
                      ) : (
                        <button
                          type="button"
                          disabled
                          title="Import a full .fm save with division benchmarks to ask the Analyst"
                          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-800/70 text-xs font-semibold text-slate-400 whitespace-nowrap opacity-60 cursor-not-allowed"
                        >
                          <BarChart3 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                          <span>Ask Analyst</span>
                        </button>
                      ))}
                  </div>
                </div>

                {comparison ? (
                  <div
                    className={
                      isFullWidthView ? 'grid grid-cols-1 lg:grid-cols-2 gap-3' : 'space-y-3'
                    }
                  >
                    {comparison.groups.map((grp) => {
                      const clubWageStr = formatWeeklyWage(
                        grp.clubMedianWeeklyWage,
                        currencySymbol,
                      );
                      const divWageStr = formatWeeklyWage(
                        grp.divisionMedianWeeklyWage,
                        currencySymbol,
                      );
                      const wageDeltaStr =
                        grp.wageDelta !== null
                          ? formatSignedWeeklyWageDelta(grp.wageDelta, currencySymbol, 'compact')
                          : null;

                      return (
                        <div
                          key={grp.group}
                          data-surface="elevated"
                          className="surface-elevated border rounded-xl p-3 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                              <span className="px-2 py-0.5 rounded-md bg-slate-800/70 text-white font-mono text-xs font-semibold">
                                {grp.group}
                              </span>
                              <span className="text-xs font-medium text-slate-300">
                                {grp.title}
                              </span>
                              <span className="text-xs font-mono tabular-nums text-slate-400">
                                ({grp.clubSampleSize} vs {grp.divisionSampleSize} players)
                              </span>
                            </div>

                            <div className="min-w-0 break-words text-xs font-mono tabular-nums text-slate-400">
                              Wage:{' '}
                              <strong className="text-white font-semibold">{clubWageStr}</strong> vs{' '}
                              {divWageStr}
                              {wageDeltaStr && (
                                <span
                                  className={`ml-1.5 ${
                                    (grp.wageDelta ?? 0) <= 0
                                      ? 'text-emerald-400'
                                      : 'text-amber-400'
                                  }`}
                                >
                                  ({wageDeltaStr})
                                </span>
                              )}
                            </div>
                          </div>

                          {grp.attributes.length > 0 ? (
                            <div className="space-y-3">
                              {grp.attributes.map((attr) => {
                                const isPositive = (attr.delta ?? 0) >= 0;
                                const barWidthPct =
                                  attr.clubAvg !== null
                                    ? Math.min(100, Math.max(0, (attr.clubAvg / 20) * 100))
                                    : 0;
                                return (
                                  <div key={attr.key} className="space-y-1">
                                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs min-w-0">
                                      <span className="min-w-0 break-words text-slate-200">
                                        {attr.label}
                                      </span>
                                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums min-w-0">
                                        <span className="font-semibold text-white">
                                          {attr.clubAvg !== null
                                            ? attr.clubAvg.toFixed(1)
                                            : MISSING_VALUE}
                                        </span>
                                        <span className="text-slate-400">
                                          vs {attr.divisionMedian.toFixed(1)}
                                        </span>
                                        <span
                                          className={`min-w-[2.75rem] text-right font-semibold ${
                                            attr.delta === null
                                              ? 'text-slate-400'
                                              : isPositive
                                                ? 'text-emerald-400'
                                                : 'text-amber-400'
                                          }`}
                                        >
                                          {formatSignedDelta(attr.delta)}
                                        </span>
                                      </div>
                                    </div>
                                    <div className="w-full h-1.5 rounded-full bg-slate-800/70 overflow-hidden">
                                      <div
                                        className={`h-full rounded-full ${
                                          attr.delta === null
                                            ? 'bg-slate-600'
                                            : isPositive
                                              ? 'bg-emerald-500'
                                              : 'bg-amber-500'
                                        }`}
                                        style={{ width: `${barWidthPct}%` }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400">
                              No visible attribute benchmarks available for this position group.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    data-surface="elevated"
                    className="surface-elevated border rounded-xl p-6 text-center space-y-2"
                  >
                    <BarChart3 aria-hidden="true" className="w-6 h-6 mx-auto text-slate-400" />
                    <SectionHeading level={3} scale="card" className="text-white">
                      Division benchmarks unavailable
                    </SectionHeading>
                    <p className="text-xs text-slate-400 max-w-md mx-auto">
                      Import a full .fm save to compare your First Team and Starting XI visible
                      attributes and weekly wages against division medians across GK, DEF, MID, and
                      FWD.
                    </p>
                    {emptyStateActions}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>

        {selectedRival && (
          <OverlayBoundary
            scopeLabel="Rival Squad"
            size="drawer"
            zIndexClass="z-[60]"
            onClose={() => setSelectedRivalKey(null)}
            fallback={
              <div
                role="status"
                aria-live="polite"
                className="fixed inset-0 z-[60] flex justify-end pointer-events-none"
              >
                <div className="h-full w-full sm:w-[760px] lg:w-[820px] max-w-[92vw] bg-slate-900 border-l border-slate-800 p-5 text-xs text-slate-400 shadow-2xl">
                  Loading {selectedRival.summary.clubName} rival squad…
                </div>
              </div>
            }
          >
            <RivalSquadDrawer
              rival={selectedRival.summary}
              standing={selectedRival.standing}
              agreedDeals={resolvedAgreedDeals}
              currencySymbol={currencySymbol}
              saveDate={saveDate}
              onClose={() => setSelectedRivalKey(null)}
              onAskAnalyst={
                onAskAnalyst
                  ? () => {
                      captureEvent('league_report_analyst_handoff', { kind: 'rival' });
                      onAskAnalyst(
                        buildRivalClubAnalystPrompt({
                          managedClubName: clubName,
                          rival: selectedRival.summary,
                          standing: selectedRival.standing,
                          currencySymbol,
                        }),
                      );
                    }
                  : undefined
              }
              onOpenRelegatedRaids={
                onOpenRelegatedRaids
                  ? () => {
                      setSelectedRivalKey(null);
                      onOpenRelegatedRaids();
                    }
                  : undefined
              }
              relegatedClubsCount={relegatedClubsCount}
              trackedTargets={trackedTargets}
              shortlistOverlayTargets={shortlistOverlayTargets}
              onToggleTrackTarget={onToggleTrackTarget}
              onOpenShortlistTarget={onOpenShortlistTarget}
            />
          </OverlayBoundary>
        )}
      </>
    );
  },
);
LeagueReportPanel.displayName = 'LeagueReportPanel';
