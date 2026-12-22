/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dedicated League Report Hub sub-tab showing full domestic standings and
 * position-group squad comparisons against division benchmarks.
 * Strictly read-only with zero raw CA/PA values.
 */

import React, { Suspense, useMemo, useState } from 'react';
import { createRetryableLazy } from '../utils/lazyModuleCache';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  FileSignature,
  Sparkles,
  Trophy,
  Upload,
} from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import { PrimaryButton } from './ui/PrimaryButton';
import type {
  AgreedIncomingDeal,
  CompetitionRegistrationRules,
  DivisionBenchmarks,
  RecruitmentTarget,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { captureEvent } from '../utils/telemetry';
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
  buildSeasonTrajectory,
  simulateLeagueProjections,
  type ProjectedClubRow,
} from '../utils/leagueProjections';
import { useCurrency } from '../context/CurrencyContext';
import { DataTable, type DataTableColumn } from './DataTable';
import { LeagueTrajectoryChart } from './LeagueTrajectoryChart';
import { SectionHeading } from './ui/SectionHeading';

const RivalSquadDrawer = createRetryableLazy(() =>
  import('./RivalSquadDrawer').then((m) => ({ default: m.RivalSquadDrawer })),
);

export interface LeagueReportPanelProps {
  clubName: string;
  clubUid?: number | null;
  players: readonly PlayerRecord[];
  leagueStanding: DecodedFmSavePayload['leagueStanding'] | null | undefined;
  divisionBenchmarks: DivisionBenchmarks | null | undefined;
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
  onTrySampleClub?: () => void;
  isLoadingSampleClub?: boolean;
  trackedTargets?: readonly RecruitmentTarget[];
  shortlistOverlayTargets?: readonly RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
}

type StandingsViewMode = 'standings' | 'finances' | 'all' | 'projections' | 'charts';

const STANDINGS_VIEW_MODES: ReadonlyArray<{
  readonly id: StandingsViewMode;
  readonly label: string;
}> = [
  { id: 'standings', label: 'Standings' },
  { id: 'finances', label: 'Finances' },
  { id: 'all', label: 'All' },
  { id: 'projections', label: 'Projections' },
  { id: 'charts', label: 'Season Charts' },
];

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
      className:
        'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30',
    };
  }
  if (zone === 'playoff') {
    return {
      code: 'PO',
      label: 'Playoffs',
      className: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30',
    };
  }
  if (zone === 'relegation') {
    return {
      code: 'R',
      label: 'Relegation',
      className: 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border border-rose-500/30',
    };
  }
  return null;
}

function getFormBadgeClass(result: string): string {
  const upper = result.trim().toUpperCase();
  if (upper === 'W') {
    return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30';
  }
  if (upper === 'D') {
    return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30';
  }
  return 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border border-rose-500/30';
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

export const LeagueReportPanel: React.FC<LeagueReportPanelProps> = ({
  clubName,
  clubUid = null,
  players,
  leagueStanding,
  divisionBenchmarks,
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
  onTrySampleClub,
  isLoadingSampleClub = false,
  trackedTargets,
  shortlistOverlayTargets,
  onToggleTrackTarget,
  onOpenShortlistTarget,
}) => {
  const { currencySymbol } = useCurrency();
  const [scope, setScope] = useState<LeagueComparisonScope>('firstTeam');
  const [viewMode, setViewMode] = useState<StandingsViewMode>('standings');
  const [sortKey, setSortKey] = useState<SortKey>('position');
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [projSortKey, setProjSortKey] = useState<ProjectionSortKey>('projectedPoints');
  const [projSortAsc, setProjSortAsc] = useState<boolean>(false);
  const [selectedRivalKey, setSelectedRivalKey] = useState<string | null>(null);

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
      (r) => `${r.clubUid ?? r.clubName}` === selectedRivalKey,
    );
    if (!standing) return null;
    const summary = findDivisionClubSummary(standing, divisionBenchmarks);
    if (!summary) return null;
    return { standing, summary };
  }, [selectedRivalKey, normalizedStandings.rows, divisionBenchmarks]);

  const emptyStateActions =
    onRequestImport || onTrySampleClub ? (
      <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
        {onRequestImport && (
          <button
            type="button"
            onClick={onRequestImport}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl transition cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Upload aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span>Import .fm Save</span>
          </button>
        )}
        {onTrySampleClub && (
          <button
            type="button"
            onClick={onTrySampleClub}
            disabled={isLoadingSampleClub}
            aria-busy={isLoadingSampleClub || undefined}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl transition cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Sparkles
              aria-hidden="true"
              className="w-3.5 h-3.5 shrink-0 text-emerald-500 dark:text-emerald-400"
            />
            <span>{isLoadingSampleClub ? 'Loading…' : 'Try Sample Club'}</span>
          </button>
        )}
      </div>
    ) : null;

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

  // Defer 4,000-run Monte Carlo projections and season trajectory until Projections or Charts open
  const needsProjection = viewMode === 'projections' || viewMode === 'charts';
  const needsTrajectory = viewMode === 'charts';

  const projection = useMemo(
    () =>
      needsProjection
        ? simulateLeagueProjections({
            leagueStanding,
            competitionRules,
            clubName,
            clubUid,
            nextOpponentName,
            saveDate,
          })
        : null,
    [
      needsProjection,
      leagueStanding,
      competitionRules,
      clubName,
      clubUid,
      nextOpponentName,
      saveDate,
    ],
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

  const handleProjectionSort = (key: ProjectionSortKey) => {
    const nextAsc =
      projSortKey === key
        ? !projSortAsc
        : key === 'currentPosition' || key === 'clubName' || key === 'p10Position';
    setProjSortKey(key);
    setProjSortAsc(nextAsc);
  };

  const renderProjSortHeader = (key: ProjectionSortKey, label: string, alignRight = false) => {
    const isActive = projSortKey === key;
    return (
      <button
        type="button"
        onClick={() => handleProjectionSort(key)}
        className={`inline-flex items-center gap-1 min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px] px-1 py-0.5 cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md ${
          alignRight ? 'justify-end ml-auto' : ''
        }`}
      >
        <span>{label}</span>
        {isActive &&
          (projSortAsc ? (
            <ArrowUp
              aria-hidden="true"
              className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400"
            />
          ) : (
            <ArrowDown
              aria-hidden="true"
              className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400"
            />
          ))}
      </button>
    );
  };

  const handleSort = (key: SortKey) => {
    const nextAsc = sortKey === key ? !sortAsc : key === 'position' || key === 'clubName';
    setSortKey(key);
    setSortAsc(nextAsc);
    captureEvent('league_report_table_sorted', {
      sort_key: key,
      direction: nextAsc ? 'asc' : 'desc',
    });
  };

  const renderSortHeader = (key: SortKey, label: string, alignRight = false) => {
    const isActive = sortKey === key;
    return (
      <button
        type="button"
        onClick={() => handleSort(key)}
        className={`inline-flex items-center gap-1 min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-[24px] px-1 py-0.5 cursor-pointer hover:text-slate-900 dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md ${
          alignRight ? 'justify-end ml-auto' : ''
        }`}
      >
        <span>{label}</span>
        {isActive &&
          (sortAsc ? (
            <ArrowUp
              aria-hidden="true"
              className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400"
            />
          ) : (
            <ArrowDown
              aria-hidden="true"
              className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400"
            />
          ))}
      </button>
    );
  };

  const compactNumHeaderCls = '!px-1 !py-1';
  const compactNumCls = '!px-1.5';

  const isAllView = viewMode === 'all';

  const getStickyCellBg = (row: NormalizedStandingRow): string => {
    if (row.isManagedClub) return 'bg-emerald-50 dark:bg-slate-900';
    if (row.isNextOpponent) return 'bg-amber-50 dark:bg-slate-900';
    return 'bg-white dark:bg-slate-900';
  };

  const allColumns: ReadonlyArray<DataTableColumn<NormalizedStandingRow>> = [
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
          <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-700 dark:text-slate-300">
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
      stickyLeft: isAllView,
      stickyLeftClassName: 'left-0 sm:left-16',
      headerClassName: isAllView
        ? '!px-1.5 !py-1 w-[132px] min-w-[132px] max-w-[132px] sm:w-auto sm:min-w-0 sm:max-w-[190px] md:max-w-none overflow-hidden border-r border-slate-200 dark:border-slate-800'
        : '!px-1.5 !py-1',
      ariaSort: sortKey === 'clubName' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      cellClassName: isAllView
        ? (row) =>
            `whitespace-nowrap !px-2 w-[132px] min-w-[132px] max-w-[132px] sm:w-auto sm:min-w-0 sm:max-w-[190px] md:max-w-none overflow-hidden border-r border-slate-200 dark:border-slate-800 ${getStickyCellBg(row)}`
        : 'whitespace-nowrap !px-2',
      render: (row) => {
        const rowKey = `${row.clubUid ?? row.clubName}`;
        const isSelected = selectedRivalKey === rowKey;
        const nameCls = row.isManagedClub
          ? 'font-semibold text-emerald-800 dark:text-emerald-300'
          : 'font-medium text-slate-900 dark:text-slate-100';
        return (
          <div
            className={`flex items-center gap-1.5 min-w-0 ${
              isAllView ? 'w-full max-w-[116px] sm:max-w-[174px] md:max-w-none' : ''
            }`}
          >
            {isAllView && (
              <span
                aria-hidden="true"
                className={`sm:hidden w-4 shrink-0 text-right font-mono tabular-nums text-xs ${
                  row.isManagedClub
                    ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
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
                className={`min-h-[44px] desktop-shell:min-h-[36px] min-w-0 flex-1 inline-flex items-center text-left hover:underline cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${nameCls}`}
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
            {row.isManagedClub && (
              <span className="shrink-0 px-1.5 py-0.5 rounded-md text-xs font-medium whitespace-nowrap bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">
                <span className={isAllView ? 'hidden sm:inline' : ''}>Your Club</span>
                {isAllView && (
                  <span className="sm:hidden" aria-hidden="true">
                    You
                  </span>
                )}
              </span>
            )}
            {row.isNextOpponent && (
              <span className="shrink-0 px-1.5 py-0.5 rounded-md text-xs font-medium whitespace-nowrap bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                <span className={isAllView ? 'hidden sm:inline' : ''}>Next Opponent</span>
                {isAllView && (
                  <span className="sm:hidden" aria-hidden="true">
                    Next
                  </span>
                )}
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: 'played',
      header: renderSortHeader('played', 'GP', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'played' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => row.played,
    },
    {
      id: 'won',
      header: renderSortHeader('won', 'W', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'won' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => formatNullableInt(row.won),
    },
    {
      id: 'drawn',
      header: renderSortHeader('drawn', 'D', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'drawn' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => formatNullableInt(row.drawn),
    },
    {
      id: 'lost',
      header: renderSortHeader('lost', 'L', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'lost' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => formatNullableInt(row.lost),
    },
    {
      id: 'goalsFor',
      header: renderSortHeader('goalsFor', 'GF', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'goalsFor' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => formatNullableInt(row.goalsFor),
    },
    {
      id: 'goalsAgainst',
      header: renderSortHeader('goalsAgainst', 'GA', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'goalsAgainst' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => formatNullableInt(row.goalsAgainst),
    },
    {
      id: 'goalDifference',
      header: renderSortHeader('goalDifference', 'GD', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'goalDifference' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => (
        <span
          className={
            row.goalDifference > 0
              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
              : row.goalDifference < 0
                ? 'text-rose-700 dark:text-rose-400 font-medium'
                : 'text-slate-600 dark:text-slate-400'
          }
        >
          {formatGoalDiff(row.goalDifference)}
        </span>
      ),
    },
    {
      id: 'points',
      header: renderSortHeader('points', 'Pts', true),
      align: 'right',
      headerClassName: '!px-1.5 !py-1',
      cellClassName: '!px-2',
      ariaSort: sortKey === 'points' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => (
        <span className="font-semibold text-slate-900 dark:text-white">{row.points}</span>
      ),
    },
    {
      id: 'ppg',
      header: renderSortHeader('ppg', 'PPG', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'ppg' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => (row.played > 0 ? row.ppg.toFixed(2) : MISSING_VALUE),
    },
    {
      id: 'reputation',
      header: renderSortHeader('reputation', 'Rep', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'reputation' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => (row.reputation !== null ? row.reputation.toLocaleString() : MISSING_VALUE),
    },
    {
      id: 'squadValue',
      header: renderSortHeader('squadValue', 'Value', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: `${compactNumCls} whitespace-nowrap`,
      ariaSort: sortKey === 'squadValue' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) =>
        row.squadValue !== null && row.squadValue > 0
          ? formatClubMoney(row.squadValue, currencySymbol)
          : MISSING_VALUE,
    },
    {
      id: 'weeklyWageBill',
      header: renderSortHeader('weeklyWageBill', 'Wages', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: `${compactNumCls} whitespace-nowrap`,
      ariaSort: sortKey === 'weeklyWageBill' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) =>
        row.weeklyWageBill !== null && row.weeklyWageBill > 0
          ? formatWeeklyWage(row.weeklyWageBill, currencySymbol)
          : MISSING_VALUE,
    },
    {
      id: 'avgAge',
      header: renderSortHeader('avgAge', 'Avg Age', true),
      align: 'right',
      headerClassName: compactNumHeaderCls,
      cellClassName: compactNumCls,
      ariaSort: sortKey === 'avgAge' ? (sortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => (row.avgAge !== null ? row.avgAge.toFixed(1) : MISSING_VALUE),
    },
    {
      id: 'form',
      header: 'Form',
      align: 'right',
      numeric: false,
      headerClassName: '!pl-1.5 !pr-2.5 !py-1',
      cellClassName: 'whitespace-nowrap !pl-1.5 !pr-2.5',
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
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
            {MISSING_VALUE}
          </span>
        ),
    },
  ];

  const columns =
    viewMode === 'standings'
      ? allColumns.filter((col) => STANDINGS_MODE_COLUMN_IDS.has(col.id))
      : viewMode === 'finances'
        ? allColumns.filter((col) => FINANCES_MODE_COLUMN_IDS.has(col.id))
        : allColumns;

  const projectionZoneConfig = projection?.zoneConfig ?? null;

  const projectionColumns: ReadonlyArray<DataTableColumn<ProjectedClubRow>> = useMemo(() => {
    if (!projectionZoneConfig) return [];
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
          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
            {row.currentPosition}
          </span>
        ),
      },
      {
        id: 'clubName',
        header: renderProjSortHeader('clubName', 'Club'),
        headerClassName: '!px-2 !py-1',
        cellClassName: 'whitespace-nowrap !px-2',
        ariaSort: projSortKey === 'clubName' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render: (row) => (
          <span
            className={
              row.isManagedClub
                ? 'font-semibold text-emerald-800 dark:text-emerald-300'
                : row.isNextOpponent
                  ? 'font-semibold text-amber-800 dark:text-amber-300'
                  : 'font-medium text-slate-900 dark:text-slate-100'
            }
          >
            {row.clubName}
          </span>
        ),
      },
      {
        id: 'played',
        header: renderProjSortHeader('played', 'GP', true),
        align: 'right',
        headerClassName: compactNumHeaderCls,
        cellClassName: compactNumCls,
        ariaSort: projSortKey === 'played' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render: (row) => row.played,
      },
      {
        id: 'currentPoints',
        header: renderProjSortHeader('currentPoints', 'Pts', true),
        align: 'right',
        headerClassName: compactNumHeaderCls,
        cellClassName: compactNumCls,
        ariaSort:
          projSortKey === 'currentPoints' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render: (row) => (
          <span className="font-semibold text-slate-900 dark:text-white">{row.currentPoints}</span>
        ),
      },
      {
        id: 'projectedPoints',
        header: renderProjSortHeader('projectedPoints', 'Proj Pts', true),
        align: 'right',
        headerClassName: compactNumHeaderCls,
        cellClassName: compactNumCls,
        ariaSort:
          projSortKey === 'projectedPoints' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render: (row) => (
          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
            {row.projectedPoints.toFixed(1)}
          </span>
        ),
      },
      {
        id: 'finishRange',
        header: renderProjSortHeader('p10Position', '10th–90th', true),
        align: 'right',
        headerClassName: compactNumHeaderCls,
        cellClassName: `${compactNumCls} whitespace-nowrap`,
        ariaSort:
          projSortKey === 'p10Position' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render: (row) => (
          <span className="text-slate-700 dark:text-slate-300">{row.finishRangeLabel}</span>
        ),
      },
      {
        id: 'titlePct',
        header: renderProjSortHeader('titlePct', '1st %', true),
        align: 'right',
        headerClassName: compactNumHeaderCls,
        cellClassName: compactNumCls,
        ariaSort: projSortKey === 'titlePct' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render: (row) => (
          <span
            className={
              row.titlePct > 0
                ? 'font-semibold text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400'
            }
          >
            {row.titlePct}%
          </span>
        ),
      },
      {
        id: 'topZonePct',
        header: renderProjSortHeader('topZonePct', projectionZoneConfig.topZoneLabel, true),
        align: 'right',
        headerClassName: compactNumHeaderCls,
        cellClassName: compactNumCls,
        ariaSort:
          projSortKey === 'topZonePct' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render: (row) => (
          <span
            className={
              row.topZonePct >= 50
                ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                : 'text-slate-700 dark:text-slate-300'
            }
          >
            {row.topZonePct}%
          </span>
        ),
      },
    ];

    if (projectionZoneConfig.hasPlayoffs) {
      cols.push({
        id: 'playoffPct',
        header: renderProjSortHeader('playoffPct', 'PO %', true),
        align: 'right',
        headerClassName: compactNumHeaderCls,
        cellClassName: compactNumCls,
        ariaSort:
          projSortKey === 'playoffPct' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
        render: (row) => (
          <span
            className={
              row.playoffPct >= 25
                ? 'font-semibold text-amber-700 dark:text-amber-400'
                : 'text-slate-700 dark:text-slate-300'
            }
          >
            {row.playoffPct}%
          </span>
        ),
      });
    }

    cols.push({
      id: 'relegationPct',
      header: renderProjSortHeader('relegationPct', 'Rel %', true),
      align: 'right',
      headerClassName: '!pl-1 !pr-2 !py-1',
      cellClassName: '!pl-1 !pr-2',
      ariaSort:
        projSortKey === 'relegationPct' ? (projSortAsc ? 'ascending' : 'descending') : 'none',
      render: (row) => (
        <span
          className={
            row.relegationPct >= 50
              ? 'font-semibold text-rose-700 dark:text-rose-400'
              : 'text-slate-700 dark:text-slate-300'
          }
        >
          {row.relegationPct}%
        </span>
      ),
    });

    return cols;
  }, [projectionZoneConfig, projSortKey, projSortAsc]);

  const competitionName =
    leagueStanding?.competitionName ||
    divisionBenchmarks?.competitionName ||
    competitionRules?.competitionName ||
    'Domestic League';

  const promoPlaces =
    typeof competitionRules?.promotionPlaces === 'number' && competitionRules.promotionPlaces > 0
      ? competitionRules.promotionPlaces
      : 0;
  const playoffPlaces =
    typeof competitionRules?.playoffPlaces === 'number' && competitionRules.playoffPlaces > 0
      ? competitionRules.playoffPlaces
      : 0;
  const relegPlaces =
    typeof competitionRules?.relegationPlaces === 'number' && competitionRules.relegationPlaces > 0
      ? competitionRules.relegationPlaces
      : 0;
  const hasZoneLegend =
    normalizedStandings.totalTeams > 0 && (promoPlaces > 0 || playoffPlaces > 0 || relegPlaces > 0);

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

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: Full Domestic Standings */}
        <section
          aria-label="League standings"
          data-surface="recessed"
          className="lg:col-span-8 surface-recessed border rounded-xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <SectionHeading
                level={2}
                scale="section"
                className="text-slate-900 dark:text-white truncate"
              >
                {viewMode === 'projections'
                  ? 'Projections'
                  : viewMode === 'charts'
                    ? 'Season Trajectory'
                    : competitionName}
              </SectionHeading>
              {viewMode === 'projections' ? (
                <p className="type-meta font-mono tabular-nums text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                  {competitionName}
                  {projection?.hasFullSchedule
                    ? ` · ${projection.iterations.toLocaleString()} Monte Carlo runs · ${projection.remainingFixturesCount} remaining fixtures`
                    : normalizedStandings.totalTeams > 0
                      ? ` · ${normalizedStandings.totalTeams} Teams`
                      : ''}
                </p>
              ) : viewMode === 'charts' ? (
                <p className="type-meta text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                  {competitionName}
                </p>
              ) : normalizedStandings.totalTeams > 0 ? (
                <p className="type-meta font-mono tabular-nums text-slate-600 dark:text-slate-400 mt-0.5">
                  {normalizedStandings.totalTeams} Teams
                </p>
              ) : null}
            </div>

            <div
              role="group"
              aria-label="Standings table view mode"
              className="inline-flex flex-wrap max-w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 p-0.5"
            >
              {STANDINGS_VIEW_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={viewMode === mode.id}
                  onClick={() => {
                    if (mode.id !== viewMode) {
                      setViewMode(mode.id);
                      captureEvent('league_report_view_changed', { view_mode: mode.id });
                    }
                  }}
                  className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 px-3 py-1 rounded-md text-xs font-medium transition-colors desktop-shell:whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    viewMode === mode.id
                      ? 'bg-white dark:bg-slate-800/70 text-slate-900 dark:text-white shadow-xs font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          {isTableView && hasZoneLegend && (
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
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

          {/* Home & Away Split Summary Pills */}
          {isTableView && (leagueStanding?.homeSplit || leagueStanding?.awaySplit) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {leagueStanding.homeSplit && (
                <div
                  data-surface="elevated"
                  className="surface-elevated border rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="type-label uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Home Split
                  </span>
                  <span className="font-mono text-xs text-slate-800 dark:text-slate-200 tabular-nums">
                    {leagueStanding.homeSplit.played}GP {leagueStanding.homeSplit.won}W-
                    {leagueStanding.homeSplit.drawn}D-{leagueStanding.homeSplit.lost}L ·{' '}
                    <strong className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      {leagueStanding.homeSplit.points} Pts
                    </strong>
                  </span>
                </div>
              )}
              {leagueStanding.awaySplit && (
                <div
                  data-surface="elevated"
                  className="surface-elevated border rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="type-label uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Away Split
                  </span>
                  <span className="font-mono text-xs text-slate-800 dark:text-slate-200 tabular-nums">
                    {leagueStanding.awaySplit.played}GP {leagueStanding.awaySplit.won}W-
                    {leagueStanding.awaySplit.drawn}D-{leagueStanding.awaySplit.lost}L ·{' '}
                    <strong className="text-amber-700 dark:text-amber-400 font-semibold">
                      {leagueStanding.awaySplit.points} Pts
                    </strong>
                  </span>
                </div>
              )}
            </div>
          )}

          {normalizedStandings.isFallbackTop5 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              Showing top-5 standings snapshot. Re-sync a full .fm save to load every division club,
              rival squad drilldowns, and recent form badges.
            </div>
          )}

          {showAgreedDealsBar && (
            <div
              data-surface="elevated"
              className="surface-elevated border rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300"
            >
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <FileSignature
                  aria-hidden="true"
                  className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                />
                <span>
                  Agreed Incoming Deals:{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {resolvedAgreedDeals.length}{' '}
                    {resolvedAgreedDeals.length === 1 ? 'player' : 'players'}
                  </strong>
                  {projectedWageRoom.agreedIncomingWeekly > 0 && (
                    <>
                      {' '}
                      (
                      <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
                        {formatWeeklyWage(projectedWageRoom.agreedIncomingWeekly, currencySymbol)}
                      </span>{' '}
                      committed)
                    </>
                  )}
                </span>
                {projectedWageRoom.available && (
                  <span>
                    · Projected Wage Room:{' '}
                    <strong className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {projectedWageRoom.projectedWageRoomLabel}
                    </strong>
                  </span>
                )}
              </div>
              {onOpenRelegatedRaids && relegatedClubsCount > 0 && (
                <button
                  type="button"
                  onClick={onOpenRelegatedRaids}
                  className="min-h-[44px] desktop-shell:min-h-[36px] text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                >
                  Relegated Club Raids ({relegatedClubsCount})
                </button>
              )}
            </div>
          )}

          {viewMode === 'projections' ? (
            projection?.hasFullSchedule && sortedProjectedRows.length > 0 ? (
              <div
                data-surface="elevated"
                data-testid="league-projections-table"
                className="surface-elevated border rounded-xl overflow-hidden"
              >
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
                      return `${zoneCls} bg-emerald-500/15 dark:bg-emerald-500/15 transition-colors`;
                    }
                    if (row.isNextOpponent) {
                      return `${zoneCls} bg-amber-500/10 dark:bg-amber-500/10 transition-colors`;
                    }
                    return `${zoneCls} hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors`;
                  }}
                />
              </div>
            ) : (
              <div
                data-surface="elevated"
                data-testid="league-projections-fallback"
                className="surface-elevated border rounded-xl p-6 text-center space-y-2"
              >
                <Trophy
                  aria-hidden="true"
                  className="w-6 h-6 mx-auto text-slate-400 dark:text-slate-400"
                />
                <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
                  Full Sync required for Monte Carlo projections
                </SectionHeading>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                  This snapshot does not include the full remaining domestic division schedule.
                  Pre-match Poisson odds remain active from table averages, and running a Full Sync
                  unlocks 4,000-run projected tables and finish-zone odds.
                </p>
                {emptyStateActions}
              </div>
            )
          ) : viewMode === 'charts' ? (
            trajectory?.hasFullSchedule && trajectory.series.length > 0 ? (
              <LeagueTrajectoryChart trajectory={trajectory} competitionName={competitionName} />
            ) : (
              <div
                data-surface="elevated"
                data-testid="league-charts-fallback"
                className="surface-elevated border rounded-xl p-6 text-center space-y-2"
              >
                <BarChart3
                  aria-hidden="true"
                  className="w-6 h-6 mx-auto text-slate-400 dark:text-slate-400"
                />
                <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
                  Full Sync required for season trajectory charts
                </SectionHeading>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                  Points Race and Matchday Position charts need match-by-match domestic division
                  results. Run a Full Sync of your .fm save to unlock interactive season trajectory
                  charts.
                </p>
                {emptyStateActions}
              </div>
            )
          ) : sortedRows.length > 0 ? (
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
                getRowKey={(row) => `${row.position}-${row.clubUid ?? row.clubName}`}
                containerClassName="overflow-x-auto"
                rowClassName={(row) => {
                  const zoneCls = getZoneBorderClass(row.zone);
                  if (row.isManagedClub) {
                    return `${zoneCls} bg-emerald-500/15 dark:bg-emerald-500/15 transition-colors`;
                  }
                  if (row.isNextOpponent) {
                    return `${zoneCls} bg-amber-500/10 dark:bg-amber-500/10 transition-colors`;
                  }
                  return `${zoneCls} hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors`;
                }}
              />
            </div>
          ) : (
            <div
              data-surface="elevated"
              className="surface-elevated border rounded-xl p-6 text-center space-y-2"
            >
              <Trophy
                aria-hidden="true"
                className="w-6 h-6 mx-auto text-slate-400 dark:text-slate-400"
              />
              <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
                No domestic standings loaded
              </SectionHeading>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Full division standings and recent form require an imported .fm save with at least
                one active domestic league table.
              </p>
              {emptyStateActions}
            </div>
          )}
        </section>

        {/* Right Column: Squad vs. Division Benchmarks */}
        <div className="lg:col-span-4 space-y-4">
          <section
            aria-label="Squad versus division benchmarks"
            data-surface="recessed"
            className="surface-recessed border rounded-xl p-4 space-y-3.5"
          >
            <div className="space-y-2">
              <div className="min-w-0">
                <SectionHeading
                  level={2}
                  scale="section"
                  className="text-slate-900 dark:text-white truncate"
                >
                  Squad Benchmarks
                </SectionHeading>
                <p className="type-meta text-slate-600 dark:text-slate-400 truncate">
                  {competitionName}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Squad comparison scope"
                  className="inline-flex flex-wrap max-w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/70 p-0.5"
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
                        ? 'bg-white dark:bg-slate-800/70 text-slate-900 dark:text-white shadow-xs font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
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
                        ? 'bg-white dark:bg-slate-800/70 text-slate-900 dark:text-white shadow-xs font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Starting XI
                  </button>
                </div>

                {onAskAnalyst &&
                  (hasAnalystContext ? (
                    <PrimaryButton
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
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap opacity-60 cursor-not-allowed"
                    >
                      <BarChart3 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                      <span>Ask Analyst</span>
                    </button>
                  ))}
              </div>
            </div>

            {comparison ? (
              <div className="space-y-3">
                {comparison.groups.map((grp) => {
                  const clubWageStr = formatWeeklyWage(grp.clubMedianWeeklyWage, currencySymbol);
                  const divWageStr = formatWeeklyWage(grp.divisionMedianWeeklyWage, currencySymbol);
                  const wageDeltaStr =
                    grp.wageDelta !== null
                      ? formatSignedWeeklyWageDelta(grp.wageDelta, currencySymbol, 'compact')
                      : null;

                  return (
                    <div
                      key={grp.group}
                      data-surface="elevated"
                      className="surface-elevated border rounded-xl p-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800/70 text-slate-900 dark:text-white font-mono text-xs font-semibold">
                            {grp.group}
                          </span>
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                            {grp.title}
                          </span>
                          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            ({grp.clubSampleSize} vs {grp.divisionSampleSize} players)
                          </span>
                        </div>

                        <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          Wage:{' '}
                          <strong className="text-slate-900 dark:text-white font-semibold">
                            {clubWageStr}
                          </strong>{' '}
                          vs {divWageStr}
                          {wageDeltaStr && (
                            <span
                              className={`ml-1.5 ${
                                (grp.wageDelta ?? 0) <= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              ({wageDeltaStr})
                            </span>
                          )}
                        </div>
                      </div>

                      {grp.attributes.length > 0 ? (
                        <div className="space-y-2.5">
                          {grp.attributes.map((attr) => {
                            const isPositive = (attr.delta ?? 0) >= 0;
                            const barWidthPct =
                              attr.clubAvg !== null
                                ? Math.min(100, Math.max(0, (attr.clubAvg / 20) * 100))
                                : 0;
                            return (
                              <div key={attr.key} className="space-y-1">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="text-slate-800 dark:text-slate-200">
                                    {attr.label}
                                  </span>
                                  <div className="flex items-center gap-2 font-mono tabular-nums">
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                      {attr.clubAvg !== null
                                        ? attr.clubAvg.toFixed(1)
                                        : MISSING_VALUE}
                                    </span>
                                    <span className="text-slate-500 dark:text-slate-400">
                                      vs {attr.divisionMedian.toFixed(1)}
                                    </span>
                                    <span
                                      className={`w-11 text-right font-semibold ${
                                        attr.delta === null
                                          ? 'text-slate-500 dark:text-slate-400'
                                          : isPositive
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-amber-700 dark:text-amber-400'
                                      }`}
                                    >
                                      {formatSignedDelta(attr.delta)}
                                    </span>
                                  </div>
                                </div>
                                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800/70 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      attr.delta === null
                                        ? 'bg-slate-400 dark:bg-slate-600'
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
                        <p className="text-xs text-slate-500 dark:text-slate-400">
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
                <BarChart3
                  aria-hidden="true"
                  className="w-6 h-6 mx-auto text-slate-400 dark:text-slate-400"
                />
                <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
                  Division benchmarks unavailable
                </SectionHeading>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                  Import a full .fm save to compare your First Team and Starting XI visible
                  attributes and weekly wages against division medians across GK, DEF, MID, and FWD.
                </p>
                {emptyStateActions}
              </div>
            )}
          </section>
        </div>
      </div>

      {selectedRival && (
        <Suspense
          fallback={
            <div
              role="status"
              aria-live="polite"
              className="fixed inset-0 z-[60] flex justify-end pointer-events-none"
            >
              <div className="h-full w-full sm:w-[760px] lg:w-[820px] max-w-[92vw] bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 p-5 text-xs text-slate-600 dark:text-slate-400 shadow-2xl">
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
        </Suspense>
      )}
    </>
  );
};
