/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified Player Leaders table and right-hand Squad vs League Leaders summary
 * card for LeagueReportPanel (R881).
 * Strictly read-only with zero raw CA/PA values.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Trophy } from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { MISSING_VALUE, formatPlayedMinutes } from '../utils/formatting';
import { nextWindowLimit, takeLeadingWindow } from '../utils/listWindow';
import type { PositionGroupFilter } from '../utils/positionGroup';
import {
  buildPlayerLeaderboard,
  formatPlayerLeaderboardMetricValue,
  PLAYER_LEADERBOARD_METRICS,
  PLAYER_LEADERBOARD_MIN_MINUTES_OPTIONS,
  PLAYER_LEADERBOARD_POSITION_OPTIONS,
  PLAYER_LEADERBOARD_SCOPES,
  type PlayerLeaderboardMetric,
  type PlayerLeaderboardResult,
  type PlayerLeaderboardScope,
  type RankedPlayerLeaderboardRow,
} from '../utils/playerLeaderboard';
import { DataTable, type DataTableColumn } from './DataTable';
import { captureEvent } from '../utils/telemetry';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { PartialSaveNotice } from './ui/PartialSaveNotice';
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
  readonly isFastSync?: boolean;
  readonly onRequestFullSync?: () => void;
  readonly emptyStateActions?: React.ReactNode;
}

function getSignedDeltaTextClass(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return 'text-slate-400';
  }
  if (value > 0) return 'text-emerald-300 font-semibold';
  if (value < 0) return 'text-rose-400 font-semibold';
  return 'text-slate-400';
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
    isFastSync = false,
    onRequestFullSync,
    emptyStateActions,
  }) => {
    const result = useMemo(
      () =>
        precomputedResult ??
        buildPlayerLeaderboard({
          players,
          externalTargets,
          clubName,
          competitionName,
          scope,
          positionGroup,
          minMinutes,
          metric,
        }),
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
    const focusHandoff = useInlineFocusHandoff();
    const [visibleLimit, setVisibleLimit] = useState(PLAYER_LEADERS_PAGE_SIZE);

    useEffect(() => {
      setVisibleLimit(PLAYER_LEADERS_PAGE_SIZE);
    }, [scope, positionGroup, minMinutes, metric]);

    const visibleRows = useMemo(
      () => takeLeadingWindow(result.rows, visibleLimit),
      [result.rows, visibleLimit],
    );

    const expandLeadersWindow = (nextLimit: number) => {
      const firstRevealed = result.rows[visibleRows.length];
      focusHandoff.requestFocus(
        firstRevealed
          ? [`row-action:${firstRevealed.key}`, 'scope:everyone', 'min-minutes-select']
          : ['scope:everyone', 'min-minutes-select'],
      );
      setVisibleLimit(nextLimit);
    };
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

    const pendingFilterTelemetryRef = useRef<{
      control: 'scope' | 'position' | 'min_minutes' | 'metric' | 'reset';
      scope: PlayerLeaderboardScope;
      position: PositionGroupFilter;
      minMinutes: number;
      metric: PlayerLeaderboardMetric;
    } | null>(null);

    const emitFilterTelemetry = React.useCallback(
      (
        control: 'scope' | 'position' | 'min_minutes' | 'metric' | 'reset',
        next: {
          scope?: PlayerLeaderboardScope;
          position?: PositionGroupFilter;
          minMinutes?: number;
          metric?: PlayerLeaderboardMetric;
        },
      ) => {
        const nextScope = next.scope ?? scope;
        const nextPos = next.position ?? positionGroup;
        const nextMins = next.minMinutes ?? minMinutes;
        const nextMetric = next.metric ?? metric;
        if (
          nextScope === scope &&
          nextPos === positionGroup &&
          nextMins === minMinutes &&
          nextMetric === metric
        ) {
          pendingFilterTelemetryRef.current = null;
          captureEvent('league_player_leaders_filtered', {
            control,
            scope: nextScope,
            position: nextPos,
            min_minutes: nextMins,
            metric: nextMetric,
            result_count: result.rows.length,
          });
          return;
        }
        pendingFilterTelemetryRef.current = {
          control,
          scope: nextScope,
          position: nextPos,
          minMinutes: nextMins,
          metric: nextMetric,
        };
      },
      [metric, minMinutes, positionGroup, result.rows.length, scope],
    );

    useEffect(() => {
      const pending = pendingFilterTelemetryRef.current;
      if (!pending) return;
      if (
        pending.scope === scope &&
        pending.position === positionGroup &&
        pending.minMinutes === minMinutes &&
        pending.metric === metric
      ) {
        pendingFilterTelemetryRef.current = null;
        captureEvent('league_player_leaders_filtered', {
          control: pending.control,
          scope: pending.scope,
          position: pending.position,
          min_minutes: pending.minMinutes,
          metric: pending.metric,
          result_count: result.rows.length,
        });
      }
    }, [scope, positionGroup, minMinutes, metric, result]);

    const handleRowActivate = React.useCallback(
      (row: RankedPlayerLeaderboardRow) => {
        if (row.source === 'my_club' && row.playerRecord && onSelectPlayer) {
          captureEvent('league_player_leaders_drilldown', {
            surface: 'table_row',
            source: 'my_club',
            metric,
          });
          onSelectPlayer(row.playerRecord);
          return;
        }
        if (row.source === 'external' && row.recruitmentTarget && onOpenShortlistTarget) {
          captureEvent('league_player_leaders_drilldown', {
            surface: 'table_row',
            source: 'external',
            metric,
          });
          onOpenShortlistTarget(row.recruitmentTarget);
        }
      },
      [metric, onSelectPlayer, onOpenShortlistTarget],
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
      const getStickyCellBg = (row: RankedPlayerLeaderboardRow): string =>
        row.source === 'my_club'
          ? 'bg-emerald-950 group-hover:bg-emerald-900'
          : 'bg-slate-900 group-hover:bg-slate-800';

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
          rowHeader: true,
          stickyLeft: true,
          headerClassName:
            'bg-slate-900 border-r border-slate-800 max-w-[168px] sm:max-w-[220px] md:max-w-none',
          cellClassName: (row) =>
            `${getStickyCellBg(row)} border-r border-slate-800 max-w-[168px] sm:max-w-[220px] md:max-w-none`,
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
                    ref={focusHandoff.registerTarget(`row-action:${row.key}`)}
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
                <span
                  title={row.clubName}
                  className="text-xs text-slate-400 truncate max-w-[10rem]"
                >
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
          render: (row) => (row.minutes > 0 ? formatPlayedMinutes(row.minutes) : MISSING_VALUE),
        },
        {
          id: 'averageRating',
          header: 'Rating',
          align: 'right',
          ariaSort: metric === 'average_rating' ? 'descending' : 'none',
          headerClassName: metric === 'average_rating' ? activeHeaderCls : undefined,
          cellClassName: `font-mono tabular-nums text-white ${
            metric === 'average_rating' ? activeCellCls : ''
          }`.trim(),
          render: (row) => formatPlayerLeaderboardMetricValue('average_rating', row.averageRating),
        },
        {
          id: 'goals',
          header: 'G',
          align: 'right',
          ariaSort: metric === 'top_scorers' ? 'descending' : 'none',
          headerClassName: metric === 'top_scorers' ? activeHeaderCls : undefined,
          cellClassName: `font-mono tabular-nums text-white ${
            metric === 'top_scorers' ? activeCellCls : ''
          }`.trim(),
          render: (row) => formatPlayerLeaderboardMetricValue('top_scorers', row.goals),
        },
        {
          id: 'goalsPer90',
          header: 'G/90',
          align: 'right',
          ariaSort: metric === 'goals_per_90' ? 'descending' : 'none',
          headerClassName: metric === 'goals_per_90' ? activeHeaderCls : undefined,
          cellClassName: `font-mono tabular-nums text-white ${
            metric === 'goals_per_90' ? activeCellCls : ''
          }`.trim(),
          render: (row) => formatPlayerLeaderboardMetricValue('goals_per_90', row.goalsPer90),
        },
        {
          id: extraColumnMeta.id,
          header: extraColumnMeta.shortLabel,
          headerTitle: extraColumnMeta.label,
          align: 'right',
          ariaSort: metric === extraColumnMeta.id ? 'descending' : 'none',
          headerClassName: metric === extraColumnMeta.id ? activeHeaderCls : undefined,
          cellClassName: (row) => {
            const rawVal =
              extraColumnMetric === 'finishing_vs_xg'
                ? row.goalsMinusXg
                : extraColumnMetric === 'assists_per_90'
                  ? row.assistsPer90
                  : extraColumnMetric === 'key_passes_per_90'
                    ? row.keyPassesPer90
                    : row.tacklesIntPer90;
            const toneCls = extraColumnMeta.signed ? getSignedDeltaTextClass(rawVal) : 'text-white';
            return `font-mono tabular-nums ${toneCls} ${
              metric === extraColumnMeta.id ? activeCellCls : ''
            }`.trim();
          },
          render: (row) => {
            const rawVal =
              extraColumnMetric === 'finishing_vs_xg'
                ? row.goalsMinusXg
                : extraColumnMetric === 'assists_per_90'
                  ? row.assistsPer90
                  : extraColumnMetric === 'key_passes_per_90'
                    ? row.keyPassesPer90
                    : row.tacklesIntPer90;
            return formatPlayerLeaderboardMetricValue(extraColumnMetric, rawVal);
          },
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
    const statusMessage =
      visibleRows.length < result.rows.length
        ? `Showing ${visibleRows.length} of ${result.rows.length} matching players (${result.totalCandidates} total) · ${scopeLabel} · ${posLabel} · Min ${formatPlayedMinutes(minMinutes)} · Ranked by ${activeMetricMeta.label}`
        : `Showing ${result.rows.length} of ${result.totalCandidates} players · ${scopeLabel} · ${posLabel} · Min ${formatPlayedMinutes(minMinutes)} · Ranked by ${activeMetricMeta.label}`;
    const statusKey = `${scope}|${positionGroup}|${minMinutes}|${metric}|${visibleRows.length}|${result.rows.length}|${result.totalCandidates}`;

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

    if (!result.hasSeasonStats) {
      if (isFastSync) {
        return (
          <PartialSaveNotice
            variant="card"
            tone="amber"
            headingLevel={3}
            testId="player-leaders-fast-sync-notice"
            icon={<Trophy aria-hidden="true" className="w-5 h-5" />}
            title="Full Sync required for Player Leaders"
            description="Fast Sync skips season minutes, goals, and match ratings. Run a Full Sync of your .fm save to rank your squad alongside external league targets."
            onAction={onRequestFullSync}
            telemetryEventName="full_sync_cta_clicked"
            telemetrySource="league_report"
          />
        );
      }
      return (
        <PartialSaveNotice
          variant="card"
          tone="sky"
          headingLevel={3}
          testId="player-leaders-preseason-notice"
          icon={<Trophy aria-hidden="true" className="w-5 h-5" />}
          title="No competitive season minutes yet"
          description="This save was loaded with Full Sync, and no competitive fixtures have logged minutes yet this season. Player Leaders will populate automatically after your first competitive match."
        />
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
                  ref={focusHandoff.registerTarget(`scope:${item.id}`)}
                  type="button"
                  aria-pressed={scope === item.id}
                  onClick={() => {
                    if (item.id === scope) return;
                    onScopeChange(item.id);
                    emitFilterTelemetry('scope', { scope: item.id });
                  }}
                  className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 px-3 py-1 rounded-lg text-xs font-medium transition-colors desktop-shell:whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    scope === item.id
                      ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold'
                      : 'text-slate-400 hover:text-white'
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
                  onClick={() => {
                    if (opt.id === positionGroup) return;
                    onPositionGroupChange(opt.id);
                    emitFilterTelemetry('position', { position: opt.id });
                  }}
                  className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 px-3 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    positionGroup === opt.id
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-semibold'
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
                ref={focusHandoff.registerTarget('min-minutes-select')}
                aria-label="Minimum minutes"
                value={minMinutes}
                onChange={(event) => {
                  const nextMins = Number(event.target.value);
                  if (nextMins === minMinutes) return;
                  onMinMinutesChange(nextMins);
                  emitFilterTelemetry('min_minutes', { minMinutes: nextMins });
                }}
                className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1 text-xs font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 cursor-pointer"
              >
                {PLAYER_LEADERBOARD_MIN_MINUTES_OPTIONS.map((mins) => (
                  <option key={mins} value={mins}>
                    {`Min ${formatPlayedMinutes(mins)}`}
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
                title={preset.label}
                aria-pressed={metric === preset.id}
                onClick={() => {
                  if (preset.id === metric) return;
                  onMetricChange(preset.id);
                  emitFilterTelemetry('metric', { metric: preset.id });
                }}
                className={`min-h-[44px] min-w-[44px] desktop-shell:min-h-[36px] desktop-shell:min-w-0 px-2 py-1 rounded-lg text-xs font-medium border transition-colors desktop-shell:whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  metric === preset.id
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-semibold'
                    : 'bg-slate-900/70 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                {preset.pillLabel}
              </button>
            ))}
          </div>
        </div>

        <FilterResultsStatus
          message={statusMessage}
          changeKey={statusKey}
          testId="player-leaders-filter-status"
        />

        {!result.hasExternalComparison &&
          (isFastSync ? (
            <PartialSaveNotice
              variant="inline"
              tone="amber"
              className="lg:hidden"
              testId="player-leaders-external-sync-notice"
              title="External league peers not loaded"
              description="Showing own-club players only. Run a Full Sync to compare against external league targets."
              onAction={onRequestFullSync}
              telemetryEventName="full_sync_cta_clicked"
              telemetrySource="league_report"
            />
          ) : (
            <PartialSaveNotice
              variant="inline"
              tone="slate"
              className="lg:hidden"
              testId="player-leaders-external-sync-notice"
              title="Showing own-club players only"
              description="External league targets with logged minutes are not loaded in this save or Demo Mode."
            />
          ))}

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
                  return `group border-l-2 border-l-emerald-500 bg-emerald-500/15 hover:bg-emerald-500/20 transition-colors ${interactiveCls}`.trim();
                }
                return `group border-l-2 border-l-transparent hover:bg-slate-800/70 transition-colors ${interactiveCls}`.trim();
              }}
            />
            {result.rows.length > visibleRows.length &&
              (() => {
                const remaining = result.rows.length - visibleRows.length;
                const nextStep = Math.min(PLAYER_LEADERS_PAGE_SIZE, remaining);
                return (
                  <div
                    data-testid="player-leaders-pagination"
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 surface-recessed"
                  >
                    <span className="type-meta text-slate-400">
                      Showing {visibleRows.length} of {result.rows.length} matching players
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          expandLeadersWindow(
                            nextWindowLimit(
                              visibleLimit,
                              PLAYER_LEADERS_PAGE_SIZE,
                              result.rows.length,
                            ),
                          )
                        }
                        className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        Show {nextStep} more
                      </button>
                      {remaining > PLAYER_LEADERS_PAGE_SIZE && (
                        <button
                          type="button"
                          onClick={() => expandLeadersWindow(result.rows.length)}
                          className="min-h-[44px] desktop-shell:min-h-[36px] rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                        >
                          Show all ({result.rows.length})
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
                onClick={() => {
                  focusHandoff.requestFocus(['scope:everyone', 'min-minutes-select']);
                  onResetFilters();
                  emitFilterTelemetry('reset', {
                    scope: 'everyone',
                    position: 'ALL',
                    minMinutes: 0,
                  });
                }}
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
  readonly isFastSync?: boolean;
  readonly onSelectPlayer?: (player: PlayerRecord) => void;
  readonly onRequestFullSync?: () => void;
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
    isFastSync = false,
    onSelectPlayer,
    onRequestFullSync,
  }) => {
    const result = useMemo(
      () =>
        precomputedResult ??
        buildPlayerLeaderboard({
          players,
          externalTargets,
          clubName,
          competitionName,
          scope,
          positionGroup,
          minMinutes,
          metric,
        }),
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
    if (result.totalCandidates === 0 || !result.hasSeasonStats) return null;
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
          <StatusBadge tone="info" size="sm">
            {activeMetricMeta.label}
          </StatusBadge>
        </div>

        {result.hasExternalComparison ? (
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
                  ? `Own-club players in Top ${summary.topWindowSize} (all loaded players)`
                  : 'No qualified players in current filter'}
              </div>
            </div>
            {summary.topWindowSize > 0 && (
              <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                {summary.ownClubTopSharePct}% share
              </span>
            )}
          </div>
        ) : isFastSync ? (
          <PartialSaveNotice
            variant="inline"
            tone="amber"
            testId="player-leaders-summary-external-notice"
            title="External peers needed for Top 10 share"
            description="Run a Full Sync to benchmark your squad against external league leaders."
            onAction={onRequestFullSync}
            telemetryEventName="full_sync_cta_clicked"
            telemetrySource="league_report"
          />
        ) : (
          <PartialSaveNotice
            variant="inline"
            tone="slate"
            testId="player-leaders-summary-external-notice"
            title="Own-club players only"
            description="External league targets with logged minutes are not loaded in this save or Demo Mode."
          />
        )}

        {summary.ownClubTopRows.length > 0 ? (
          <div className="divide-y divide-slate-800">
            {summary.ownClubTopRows.map((row) => {
              const formattedVal = formatPlayerLeaderboardMetricValue(metric, row.primaryValue);
              const canOpen = Boolean(row.playerRecord && onSelectPlayer);
              return (
                <div
                  key={row.key}
                  className="py-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs"
                >
                  {canOpen ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (row.playerRecord && onSelectPlayer) {
                          captureEvent('league_player_leaders_drilldown', {
                            surface: 'summary_card',
                            source: 'my_club',
                            metric,
                          });
                          onSelectPlayer(row.playerRecord);
                        }
                      }}
                      className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left font-medium text-white hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md min-w-0 max-w-full break-words"
                    >
                      <span title={`#${row.rank} ${row.name}`} className="break-words">
                        #{row.rank} {row.name}
                      </span>
                    </button>
                  ) : (
                    <span
                      title={`#${row.rank} ${row.name}`}
                      className="font-medium text-white min-w-0 break-words"
                    >
                      #{row.rank} {row.name}
                    </span>
                  )}
                  <span
                    className={`ml-auto text-right shrink-0 font-mono tabular-nums whitespace-nowrap ${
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
