/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified Player Leaders table and right-hand Squad vs League Leaders summary
 * card for LeagueReportPanel (R881).
 * Strictly read-only with zero raw CA/PA values.
 */

import React, { useMemo } from 'react';
import { ChevronRight, Trophy } from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { MISSING_VALUE } from '../utils/formatting';
import type { PositionGroupFilter } from '../utils/positionGroup';
import {
  formatPlayerLeaderboardMetricValue,
  getPlayerLeaderboardMetricValue,
  normalizePlayerLeaderboardRows,
  PLAYER_LEADERBOARD_METRICS,
  PLAYER_LEADERBOARD_MIN_MINUTES_OPTIONS,
  PLAYER_LEADERBOARD_POSITION_OPTIONS,
  PLAYER_LEADERBOARD_SCOPES,
  rankPlayerLeaderboardRows,
  type PlayerLeaderboardMetric,
  type PlayerLeaderboardResult,
  type PlayerLeaderboardRow,
  type PlayerLeaderboardScope,
  type RankedPlayerLeaderboardRow,
} from '../utils/playerLeaderboard';
import { DataTable, type DataTableColumn } from './DataTable';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { ListWindowFooter, useListWindow } from './ui/ListWindowFooter';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';

export const PLAYER_LEADERS_PAGE_SIZE = 50;

export interface LeaguePlayerLeadersViewProps {
  readonly players: readonly PlayerRecord[];
  readonly externalTargets?: readonly RecruitmentTarget[];
  readonly clubName: string;
  readonly competitionName: string;
  readonly scope: PlayerLeaderboardScope;
  readonly positionGroup: PositionGroupFilter;
  readonly minMinutes: number;
  readonly metric: PlayerLeaderboardMetric;
  readonly result?: PlayerLeaderboardResult | null;
  readonly onScopeChange: (scope: PlayerLeaderboardScope) => void;
  readonly onPositionGroupChange: (positionGroup: PositionGroupFilter) => void;
  readonly onMinMinutesChange: (minMinutes: number) => void;
  readonly onMetricChange: (metric: PlayerLeaderboardMetric) => void;
  readonly onResetFilters: () => void;
  readonly onSelectPlayer?: (player: PlayerRecord) => void;
  readonly onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  readonly emptyStateActions?: React.ReactNode;
}

const PILL_BASE =
  'min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 px-3 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500';
const PILL_ACTIVE = 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold';

function getSignedDeltaTextClass(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return 'text-slate-400';
  }
  if (value > 0) return 'text-emerald-300 font-semibold';
  if (value < 0) return 'text-rose-400 font-semibold';
  return 'text-slate-400';
}

function memoLast<A extends readonly unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  let prevArgs: A | undefined;
  let prevResult: R;
  return (...args: A) => {
    if (!prevArgs || args.some((a, i) => a !== prevArgs![i])) {
      prevArgs = args;
      prevResult = fn(...args);
    }
    return prevResult;
  };
}

const getCachedNorm = memoLast(
  (
    players: readonly PlayerRecord[],
    externalTargets: readonly RecruitmentTarget[] | undefined,
    clubName: string,
    competitionName: string,
  ): PlayerLeaderboardRow[] =>
    normalizePlayerLeaderboardRows({ players, externalTargets, clubName, competitionName }),
);

const getCachedRank = memoLast(
  (
    rows: readonly PlayerLeaderboardRow[],
    scope: PlayerLeaderboardScope,
    positionGroup: PositionGroupFilter,
    minMinutes: number,
    metric: PlayerLeaderboardMetric,
  ): PlayerLeaderboardResult =>
    rankPlayerLeaderboardRows(rows, { scope, positionGroup, minMinutes, metric }),
);

function useResolvedLeaderboardResult(
  precomputedResult: PlayerLeaderboardResult | null | undefined,
  players: readonly PlayerRecord[],
  externalTargets: readonly RecruitmentTarget[] | undefined,
  clubName: string,
  competitionName: string,
  scope: PlayerLeaderboardScope,
  positionGroup: PositionGroupFilter,
  minMinutes: number,
  metric: PlayerLeaderboardMetric,
): PlayerLeaderboardResult {
  return useMemo(
    () =>
      precomputedResult ??
      getCachedRank(
        getCachedNorm(players, externalTargets, clubName, competitionName),
        scope,
        positionGroup,
        minMinutes,
        metric,
      ),
    [
      precomputedResult,
      players,
      externalTargets,
      clubName,
      competitionName,
      scope,
      positionGroup,
      minMinutes,
      metric,
    ],
  );
}

export const LeaguePlayerLeadersView: React.FC<LeaguePlayerLeadersViewProps> = React.memo(
  ({
    players,
    externalTargets,
    clubName,
    competitionName,
    scope,
    positionGroup,
    minMinutes,
    metric,
    result: precomputedResult,
    onScopeChange,
    onPositionGroupChange,
    onMinMinutesChange,
    onMetricChange,
    onResetFilters,
    onSelectPlayer,
    onOpenShortlistTarget,
    emptyStateActions,
  }) => {
    const result = useResolvedLeaderboardResult(
      precomputedResult,
      players,
      externalTargets,
      clubName,
      competitionName,
      scope,
      positionGroup,
      minMinutes,
      metric,
    );
    const filterKey = `${scope}|${positionGroup}|${minMinutes}|${metric}`;
    const { visibleItems: visibleRows, setLimit: setVisibleLimit } = useListWindow(
      result.rows,
      PLAYER_LEADERS_PAGE_SIZE,
      filterKey,
    );
    const activeMetricMeta =
      PLAYER_LEADERBOARD_METRICS.find((item) => item.id === metric) ??
      PLAYER_LEADERBOARD_METRICS[0];

    const extraColumnMetric: PlayerLeaderboardMetric =
      metric === 'assists_per_90' || metric === 'key_passes_per_90' || metric === 'defensive_output'
        ? metric
        : 'finishing_vs_xg';

    const extraColumnMeta =
      PLAYER_LEADERBOARD_METRICS.find((item) => item.id === extraColumnMetric) ??
      PLAYER_LEADERBOARD_METRICS[0];

    const handleRowActivate = React.useCallback(
      (row: RankedPlayerLeaderboardRow) => {
        if (row.source === 'my_club' && row.playerRecord && onSelectPlayer) {
          onSelectPlayer(row.playerRecord);
          return;
        }
        if (row.source === 'external' && row.recruitmentTarget && onOpenShortlistTarget) {
          onOpenShortlistTarget(row.recruitmentTarget);
        }
      },
      [onSelectPlayer, onOpenShortlistTarget],
    );

    const isRowInteractive = React.useCallback(
      (row: RankedPlayerLeaderboardRow) =>
        (row.source === 'my_club' && Boolean(row.playerRecord && onSelectPlayer)) ||
        (row.source === 'external' && Boolean(row.recruitmentTarget && onOpenShortlistTarget)),
      [onSelectPlayer, onOpenShortlistTarget],
    );

    const columns = useMemo<DataTableColumn<RankedPlayerLeaderboardRow>[]>(() => {
      const activeHeaderCls = 'bg-emerald-500/15 text-emerald-300 border-x border-emerald-500/20';
      const activeCellCls = 'bg-emerald-500/10 border-x border-emerald-500/20 font-semibold';
      const metricCol = (
        id: string,
        header: string,
        m: PlayerLeaderboardMetric,
      ): DataTableColumn<RankedPlayerLeaderboardRow> => ({
        id,
        header,
        align: 'right',
        ariaSort: metric === m ? 'descending' : 'none',
        headerClassName: metric === m ? activeHeaderCls : undefined,
        cellClassName:
          `font-mono tabular-nums text-white ${metric === m ? activeCellCls : ''}`.trim(),
        render: (row) =>
          formatPlayerLeaderboardMetricValue(m, getPlayerLeaderboardMetricValue(row, m)),
      });

      return [
        {
          id: 'rank',
          header: '#',
          align: 'right',
          cellClassName: (row) =>
            `font-mono tabular-nums ${
              row.source === 'my_club' ? 'text-emerald-300 font-semibold' : 'text-slate-400'
            }`,
          render: (row) => row.rank,
        },
        {
          id: 'player',
          header: 'Player',
          align: 'left',
          stickyLeft: true,
          render: (row) => {
            const interactive = isRowInteractive(row);
            const nameContent = (
              <span
                className={
                  row.source === 'my_club' ? 'font-semibold text-white' : 'font-medium text-white'
                }
              >
                {row.name}
              </span>
            );

            return (
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {interactive ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleRowActivate(row);
                    }}
                    className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                  >
                    {nameContent}
                  </button>
                ) : (
                  nameContent
                )}
                <span className="text-xs text-slate-400 truncate max-w-[10rem]">
                  {row.clubName}
                </span>
                {row.source === 'my_club' ? (
                  <StatusBadge tone="positive" size="sm" wrap={false}>
                    My Club
                  </StatusBadge>
                ) : (
                  <StatusBadge tone="neutral" size="sm" wrap={false}>
                    External
                  </StatusBadge>
                )}
                {row.source === 'external' && row.competitionLabel && (
                  <span className="hidden sm:inline text-xs text-slate-400 whitespace-nowrap">
                    {row.competitionLabel}
                  </span>
                )}
              </div>
            );
          },
        },
        {
          id: 'position',
          header: 'Pos',
          align: 'left',
          cellClassName: 'font-mono text-slate-400 whitespace-nowrap',
          render: (row) => row.positionGroup,
        },
        {
          id: 'minutes',
          header: 'Min',
          align: 'right',
          cellClassName: 'font-mono tabular-nums text-slate-400',
          render: (row) => (row.minutes > 0 ? `${row.minutes.toLocaleString()}'` : MISSING_VALUE),
        },
        metricCol('averageRating', 'Rating', 'average_rating'),
        metricCol('goals', 'G', 'top_scorers'),
        metricCol('goalsPer90', 'G/90', 'goals_per_90'),
        {
          id: extraColumnMeta.id,
          header: extraColumnMeta.shortLabel,
          headerTitle: extraColumnMeta.label,
          align: 'right',
          ariaSort: metric === extraColumnMeta.id ? 'descending' : 'none',
          headerClassName: metric === extraColumnMeta.id ? activeHeaderCls : undefined,
          cellClassName: (row) => {
            const rawVal = getPlayerLeaderboardMetricValue(row, extraColumnMetric);
            const toneCls = extraColumnMeta.signed ? getSignedDeltaTextClass(rawVal) : 'text-white';
            return `font-mono tabular-nums ${toneCls} ${
              metric === extraColumnMeta.id ? activeCellCls : ''
            }`.trim();
          },
          render: (row) =>
            formatPlayerLeaderboardMetricValue(
              extraColumnMetric,
              getPlayerLeaderboardMetricValue(row, extraColumnMetric),
            ),
        },
        {
          id: 'ratingVsLeaguePeer',
          header: 'vs Peers',
          headerTitle: 'Peer-Adjusted Rating',
          align: 'right',
          ariaSort: metric === 'peer_adjusted_rating' ? 'descending' : 'none',
          headerClassName: metric === 'peer_adjusted_rating' ? activeHeaderCls : undefined,
          cellClassName: (row) =>
            `font-mono tabular-nums ${getSignedDeltaTextClass(row.ratingVsLeaguePeer)} ${
              metric === 'peer_adjusted_rating' ? activeCellCls : ''
            }`.trim(),
          render: (row) => {
            const formatted = formatPlayerLeaderboardMetricValue(
              'peer_adjusted_rating',
              row.ratingVsLeaguePeer,
            );
            const interactive = isRowInteractive(row);
            return (
              <span className="inline-flex items-center justify-end gap-1">
                <span>{formatted}</span>
                {interactive && (
                  <ChevronRight
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-slate-400 shrink-0"
                  />
                )}
              </span>
            );
          },
        },
      ];
    }, [extraColumnMeta, extraColumnMetric, handleRowActivate, isRowInteractive, metric]);

    const scopeLabel =
      PLAYER_LEADERBOARD_SCOPES.find((item) => item.id === scope)?.label ?? 'Everyone';
    const posLabel = positionGroup === 'ALL' ? 'all positions' : positionGroup;
    const statusPrefix =
      visibleRows.length < result.rows.length
        ? `Showing ${visibleRows.length} of ${result.rows.length} matching players (${result.totalCandidates} total)`
        : `Showing ${result.rows.length} of ${result.totalCandidates} players`;
    const statusMessage = `${statusPrefix} · ${scopeLabel} · ${posLabel} · Min ${minMinutes.toLocaleString()}' · Ranked by ${activeMetricMeta.label}`;
    const statusKey = `${filterKey}|${visibleRows.length}|${result.rows.length}|${result.totalCandidates}`;

    if (result.totalCandidates === 0) {
      return (
        <div
          data-surface="elevated"
          data-testid="player-leaders-no-data"
          className="surface-elevated border rounded-xl p-6 text-center space-y-2"
        >
          <Trophy aria-hidden="true" className="w-6 h-6 mx-auto text-slate-400" />
          <SectionHeading level={3} scale="card" className="text-white">
            No player statistics loaded
          </SectionHeading>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Import a .fm save to rank your squad alongside external league targets across season
            output and peer-adjusted match ratings.
          </p>
          {emptyStateActions}
        </div>
      );
    }

    return (
      <div className="space-y-3" data-testid="player-leaders-panel">
        {/* Compact Filter Toolbar */}
        <div data-surface="elevated" className="surface-elevated border rounded-xl p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* Scope Segmented Toggle */}
            <div
              role="group"
              aria-label="Player leaders scope"
              className="inline-flex flex-wrap max-w-full rounded-lg border border-slate-700 bg-slate-900/70 p-0.5"
            >
              {PLAYER_LEADERBOARD_SCOPES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={scope === item.id}
                  onClick={() => onScopeChange(item.id)}
                  className={`${PILL_BASE} rounded-md desktop-shell:whitespace-nowrap ${
                    scope === item.id ? PILL_ACTIVE : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Position Group Pills */}
            <div
              role="group"
              aria-label="Player leaders position filter"
              className="inline-flex flex-wrap max-w-full items-center gap-1"
            >
              {PLAYER_LEADERBOARD_POSITION_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={positionGroup === opt.id}
                  onClick={() => onPositionGroupChange(opt.id)}
                  className={`${PILL_BASE} rounded-full border ${
                    positionGroup === opt.id
                      ? PILL_ACTIVE
                      : 'bg-slate-900/70 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Minimum Minutes Selector */}
            <div className="inline-flex items-center">
              <select
                aria-label="Minimum minutes"
                value={minMinutes}
                onChange={(event) => onMinMinutesChange(Number(event.target.value))}
                className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1 text-xs font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer"
              >
                {PLAYER_LEADERBOARD_MIN_MINUTES_OPTIONS.map((mins) => (
                  <option key={mins} value={mins}>
                    {`Min ${mins.toLocaleString()}'`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Metric Preset Selector Pills */}
          <div
            role="group"
            aria-label="Player leaders metric preset"
            className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-800"
          >
            {PLAYER_LEADERBOARD_METRICS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                aria-pressed={metric === preset.id}
                onClick={() => onMetricChange(preset.id)}
                className={`${PILL_BASE} rounded-lg border desktop-shell:whitespace-nowrap ${
                  metric === preset.id
                    ? PILL_ACTIVE
                    : 'bg-slate-900/70 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <FilterResultsStatus
          message={statusMessage}
          changeKey={statusKey}
          testId="player-leaders-filter-status"
        />

        {result.rows.length > 0 ? (
          <div
            data-surface="elevated"
            data-testid="player-leaders-table"
            className="surface-elevated border rounded-xl overflow-hidden"
          >
            <DataTable
              label={`${competitionName} player leaders table`}
              caption={`${competitionName} player leaders ranked by ${activeMetricMeta.label}`}
              columns={columns}
              rows={visibleRows}
              dense
              getRowKey={(row) => row.key}
              onRowClick={handleRowActivate}
              containerClassName="overflow-x-auto"
              rowClassName={(row) => {
                const interactiveCls = isRowInteractive(row) ? 'cursor-pointer' : '';
                if (row.source === 'my_club') {
                  return `border-l-2 border-l-emerald-500 bg-emerald-500/15 hover:bg-emerald-500/20 transition-colors ${interactiveCls}`.trim();
                }
                return `border-l-2 border-l-transparent hover:bg-slate-800/70 transition-colors ${interactiveCls}`.trim();
              }}
            />
            <ListWindowFooter
              visibleCount={visibleRows.length}
              totalCount={result.rows.length}
              pageSize={PLAYER_LEADERS_PAGE_SIZE}
              itemLabel="matching players"
              testId="player-leaders-pagination"
              onLimitChange={setVisibleLimit}
            />
          </div>
        ) : (
          <div
            data-surface="elevated"
            data-testid="player-leaders-empty"
            className="surface-elevated border rounded-xl p-6 text-center space-y-3"
          >
            <p className="text-xs text-slate-400">
              No players match {scopeLabel} · {posLabel} with at least {minMinutes.toLocaleString()}
              &apos; played.
            </p>
            <div>
              <button
                type="button"
                onClick={onResetFilters}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1 text-xs font-semibold text-slate-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Reset filters
              </button>
            </div>
          </div>
        )}
      </div>
    );
  },
);
LeaguePlayerLeadersView.displayName = 'LeaguePlayerLeadersView';

export interface PlayerLeadersSummaryCardProps {
  readonly players: readonly PlayerRecord[];
  readonly externalTargets?: readonly RecruitmentTarget[];
  readonly clubName: string;
  readonly competitionName: string;
  readonly scope: PlayerLeaderboardScope;
  readonly positionGroup: PositionGroupFilter;
  readonly minMinutes: number;
  readonly metric: PlayerLeaderboardMetric;
  readonly result?: PlayerLeaderboardResult | null;
  readonly onSelectPlayer?: (player: PlayerRecord) => void;
}

export const PlayerLeadersSummaryCard: React.FC<PlayerLeadersSummaryCardProps> = React.memo(
  ({
    players,
    externalTargets,
    clubName,
    competitionName,
    scope,
    positionGroup,
    minMinutes,
    metric,
    result: precomputedResult,
    onSelectPlayer,
  }) => {
    const result = useResolvedLeaderboardResult(
      precomputedResult,
      players,
      externalTargets,
      clubName,
      competitionName,
      scope,
      positionGroup,
      minMinutes,
      metric,
    );
    if (result.totalCandidates === 0) return null;
    const activeMetricMeta =
      PLAYER_LEADERBOARD_METRICS.find((item) => item.id === metric) ??
      PLAYER_LEADERBOARD_METRICS[0];
    const { summary } = result;

    return (
      <section
        aria-label="Squad versus league leaders"
        data-surface="recessed"
        data-testid="player-leaders-summary-card"
        className="surface-recessed border rounded-xl p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeading level={2} scale="section" className="text-white">
            Squad vs League Leaders
          </SectionHeading>
          <StatusBadge tone="positive" size="sm" wrap={false}>
            {activeMetricMeta.label}
          </StatusBadge>
        </div>

        <div
          data-surface="elevated"
          className="surface-elevated border rounded-lg p-3 flex flex-wrap items-baseline justify-between gap-2"
        >
          <div>
            <div className="font-mono text-lg font-semibold text-emerald-300 tabular-nums">
              {summary.topWindowSize > 0
                ? `${summary.ownClubInTopCount} of ${summary.topWindowSize}`
                : MISSING_VALUE}
            </div>
            <div className="text-xs text-slate-400">
              {summary.topWindowSize > 0
                ? `Own-club players in Top ${summary.topWindowSize}`
                : 'No qualified players in current filter'}
            </div>
          </div>
          {summary.topWindowSize > 0 && (
            <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums">
              {summary.ownClubTopSharePct}% share
            </span>
          )}
        </div>

        {summary.ownClubTopRows.length > 0 ? (
          <div className="divide-y divide-slate-800">
            {summary.ownClubTopRows.map((row) => {
              const formattedVal = formatPlayerLeaderboardMetricValue(metric, row.primaryValue);
              const canOpen = Boolean(row.playerRecord && onSelectPlayer);
              return (
                <div key={row.key} className="py-2 flex items-center justify-between gap-2 text-xs">
                  {canOpen ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (row.playerRecord && onSelectPlayer) {
                          onSelectPlayer(row.playerRecord);
                        }
                      }}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-medium text-white hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md min-w-0 truncate"
                    >
                      <span className="truncate">
                        #{row.rank} {row.name}
                      </span>
                    </button>
                  ) : (
                    <span className="font-medium text-white truncate">
                      #{row.rank} {row.name}
                    </span>
                  )}
                  <span
                    className={`font-mono tabular-nums whitespace-nowrap ${
                      activeMetricMeta.signed
                        ? getSignedDeltaTextClass(row.primaryValue)
                        : 'text-emerald-300 font-semibold'
                    }`}
                  >
                    {formattedVal} {activeMetricMeta.shortLabel}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            No own-club players currently appear in the Top {Math.max(1, summary.topWindowSize)} for{' '}
            {activeMetricMeta.label}.
          </p>
        )}
      </section>
    );
  },
);
PlayerLeadersSummaryCard.displayName = 'PlayerLeadersSummaryCard';
