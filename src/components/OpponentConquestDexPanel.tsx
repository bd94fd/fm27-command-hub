/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Info,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { assignRef, useInlineFocusHandoff } from '../hooks/useInlineFocusHandoff';
import { formatDisplayDate } from '../utils/formatting';
import {
  filterOpponentConquestRows,
  formatOpponentHomeAwayLabel,
  NEMESIS_MIN_MEETINGS,
  sortOpponentConquestRows,
  type OpponentConquestFilter,
  type OpponentConquestRow,
  type OpponentConquestSortKey,
  type OpponentConquestSummary,
} from '../utils/opponentConquest';
import { captureEvent, type ConquestDexFilterSourceValue } from '../utils/telemetry';
import { DisclosureButton } from './DisclosureButton';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import { ToggleButton } from './ToggleButton';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';

export interface OpponentConquestDexPanelProps {
  summary: OpponentConquestSummary;
  activeOpponentKey: string | null;
  onToggleOpponentFilter: (normalizedKey: string, source?: ConquestDexFilterSourceValue) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
  /** Optional ref attached to the Conquest Dex toggle button for external inline focus handoff (R841). */
  toggleButtonRef?: React.Ref<HTMLButtonElement>;
  /** Optional ref attached to the Conquest Dex section element for scroll-into-view navigation (R901). */
  sectionRef?: React.Ref<HTMLElement>;
}

const DEFAULT_VISIBLE_ROWS = 8;

const SECONDARY_BTN_CLASS =
  'min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition';
const NUM_CELL_CLASS =
  'px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap';

const SORT_COLUMNS: ReadonlyArray<{
  key: OpponentConquestSortKey;
  label: string;
  align: 'left' | 'right';
}> = [
  { key: 'opponent', label: 'Opponent', align: 'left' },
  { key: 'status', label: 'Status', align: 'left' },
  { key: 'homeAway', label: 'Home / Away', align: 'left' },
  { key: 'played', label: 'GP', align: 'right' },
  { key: 'wdl', label: 'W-D-L', align: 'right' },
  { key: 'goalDiff', label: 'GD', align: 'right' },
  { key: 'ppg', label: 'PPG', align: 'right' },
];

function formatSignedGoalDiff(goalDiff: number): string {
  return goalDiff > 0 ? `+${goalDiff}` : String(goalDiff);
}

const EMPTY_CONQUEST_ROWS: OpponentConquestRow[] = [];

const OpponentConquestDexPanelInner: React.FC<OpponentConquestDexPanelProps> = ({
  summary,
  activeOpponentKey,
  onToggleOpponentFilter,
  expanded,
  onToggleExpanded,
  toggleButtonRef,
  sectionRef,
}) => {
  const dexBodyId = useId();
  const tableId = useId();
  const { registerTarget, requestFocus } = useInlineFocusHandoff();
  const [statusFilter, setStatusFilter] = useState<OpponentConquestFilter>('all');
  const [sortBy, setSortBy] = useState<OpponentConquestSortKey>('played');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showAllRows, setShowAllRows] = useState(false);

  const sortedRows = useMemo(
    () =>
      expanded
        ? sortOpponentConquestRows(
            filterOpponentConquestRows(summary.rows, statusFilter),
            sortBy,
            sortDir,
          )
        : EMPTY_CONQUEST_ROWS,
    [expanded, summary.rows, statusFilter, sortBy, sortDir],
  );
  const displayedRows = showAllRows ? sortedRows : sortedRows.slice(0, DEFAULT_VISIBLE_ROWS);

  const emitControlsChanged = (
    props: Parameters<typeof captureEvent<'conquest_dex_controls_changed'>>[1],
  ) => captureEvent('conquest_dex_controls_changed', props);

  const handleSort = (column: OpponentConquestSortKey) => {
    const nextDir: 'asc' | 'desc' =
      sortBy === column
        ? sortDir === 'desc'
          ? 'asc'
          : 'desc'
        : column === 'opponent'
          ? 'asc'
          : 'desc';
    setSortBy(column);
    setSortDir(nextDir);
    emitControlsChanged({
      control: 'sort',
      status_filter: statusFilter,
      sort_key: column,
      direction: nextDir,
      visible_count: sortedRows.length,
    });
  };

  const handleStatusFilterChange = (nextFilter: OpponentConquestFilter) => {
    if (nextFilter === statusFilter) return;
    setStatusFilter(nextFilter);
    setShowAllRows(false);
    emitControlsChanged({
      control: 'status_filter',
      status_filter: nextFilter,
      visible_count: filterOpponentConquestRows(summary.rows, nextFilter).length,
    });
  };

  const handleResetStatusFilter = () => {
    requestFocus(['status-filter:all', 'table-first-sort', 'dex-toggle']);
    setStatusFilter('all');
    setShowAllRows(false);
    emitControlsChanged({
      control: 'filter_reset',
      status_filter: 'all',
      visible_count: summary.rows.length,
    });
  };

  const handleToggleShowAllRows = () => {
    const nextShowAll = !showAllRows;
    setShowAllRows(nextShowAll);
    emitControlsChanged({
      control: 'ledger_expand',
      status_filter: statusFilter,
      expanded: nextShowAll,
      visible_count: nextShowAll
        ? sortedRows.length
        : Math.min(sortedRows.length, DEFAULT_VISIBLE_ROWS),
    });
  };

  const nem = summary.nemesis;
  const isNemesisActive = Boolean(nem && activeOpponentKey === nem.normalizedKey);
  const activeOpponentName = useMemo(
    () =>
      activeOpponentKey
        ? (summary.rows.find((row) => row.normalizedKey === activeOpponentKey)?.opponent ?? null)
        : null,
    [summary.rows, activeOpponentKey],
  );
  const filterChips: ReadonlyArray<{
    id: OpponentConquestFilter;
    label: string;
    count: number;
  }> = [
    { id: 'all', label: 'All', count: summary.totalOpponents },
    { id: 'beaten', label: 'Beaten', count: summary.beatenCount },
    { id: 'unbeaten', label: 'Not Yet Beaten', count: summary.unbeatenCount },
    { id: 'away_conquered', label: 'Away Conquered', count: summary.awayConqueredCount },
  ];

  const activeFilterLabel = filterChips.find((chip) => chip.id === statusFilter)?.label ?? 'All';
  const conquestStatusKey = `${statusFilter}|${sortedRows.length}|${summary.rows.length}|${activeOpponentKey ?? ''}`;
  const conquestStatusMessage = useMemo(() => {
    const baseText =
      summary.rows.length === 0
        ? 'No opponent records in the active competition scope.'
        : sortedRows.length === 0
          ? `No opponents match the ${activeFilterLabel} conquest filter.`
          : `Showing ${sortedRows.length} of ${summary.rows.length} opponents (${activeFilterLabel}).`;
    return activeOpponentName
      ? `${baseText} Match Log filtered to ${activeOpponentName}.`
      : baseText;
  }, [summary.rows.length, sortedRows.length, activeFilterLabel, activeOpponentName]);

  return (
    <section
      ref={sectionRef}
      aria-label="Opponent Conquest Dex and Nemesis"
      data-purpose="opponent-conquest-dex"
      className="surface-elevated border rounded-xl px-3 py-1.5"
    >
      <FilterResultsStatus
        message={conquestStatusMessage}
        changeKey={conquestStatusKey}
        testId="conquest-dex-filter-status"
      />
      {/* Collapsed / Persistent Single-Row Summary Strip */}
      <div
        data-purpose="conquest-dex-summary-strip"
        className="flex flex-wrap desktop-shell:flex-nowrap items-center justify-between gap-2 text-xs"
      >
        <div className="flex flex-wrap desktop-shell:flex-nowrap items-center gap-2 min-w-0">
          <SectionHeading
            level={2}
            scale="section"
            className="text-slate-900 dark:text-white desktop-shell:shrink-0"
          >
            Opponent Conquest Dex
          </SectionHeading>
          <span className="font-mono type-meta text-emerald-700 dark:text-emerald-400 tabular-nums desktop-shell:shrink-0">
            {summary.beatenCount} / {summary.totalOpponents} Clubs Beaten
          </span>
          {nem && (
            <StatusBadge tone="critical" size="sm" className="desktop-shell:shrink-0">
              Nemesis: {nem.opponent} ({nem.wins}W-{nem.draws}D-{nem.losses}L)
            </StatusBadge>
          )}
          <span className="font-mono type-meta tabular-nums text-slate-600 dark:text-slate-400 desktop-shell:shrink-0">
            Unbeaten {summary.longestUnbeatenStreak} · Winless {summary.longestWinlessStreak}
          </span>
        </div>

        <DisclosureButton
          ref={(node) => {
            registerTarget('dex-toggle')(node);
            assignRef(toggleButtonRef, node);
          }}
          expanded={expanded}
          controlsId={dexBodyId}
          onClick={onToggleExpanded}
          className="target-min desktop-shell:min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition cursor-pointer desktop-shell:shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <span>{expanded ? 'Hide Conquest Dex' : 'Expand Conquest Dex'}</span>
          {expanded ? (
            <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          )}
        </DisclosureButton>
      </div>

      {expanded && (
        <div
          id={dexBodyId}
          className="mt-2 pt-3 pb-1.5 border-t border-slate-200 dark:border-slate-800 space-y-3"
        >
          {/* Away Grounds Summary + Filter Chips */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
            <span className="font-mono type-meta text-emerald-700 dark:text-emerald-400 tabular-nums">
              {summary.awayConqueredCount} Away Grounds Conquered
            </span>

            <div
              role="group"
              aria-label="Opponent conquest status filter"
              className="flex flex-wrap items-center gap-2"
            >
              {filterChips.map((chip) => {
                const isActive = statusFilter === chip.id;
                return (
                  <ToggleButton
                    key={chip.id}
                    ref={registerTarget(`status-filter:${chip.id}`)}
                    pressed={isActive}
                    onClick={() => handleStatusFilterChange(chip.id)}
                    className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-full border text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                        : 'surface-recessed text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {chip.label} ({chip.count})
                  </ToggleButton>
                );
              })}
            </div>
          </div>

          {/* Nemesis Spotlight + Streak Chips */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <div className="lg:col-span-7">
              {nem ? (
                <ToggleButton
                  pressed={isNemesisActive}
                  data-purpose="nemesis-spotlight"
                  onClick={() => onToggleOpponentFilter(nem.normalizedKey, 'nemesis_spotlight')}
                  className={`w-full h-full min-h-[44px] desktop-shell:min-h-[32px] text-left rounded-lg border px-3 py-2 flex items-center gap-3 cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    isNemesisActive
                      ? 'border-emerald-500/50 bg-emerald-500/15 ring-1 ring-emerald-500/40'
                      : 'border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/15 hover:border-rose-500/60'
                  }`}
                >
                  <AlertTriangle
                    className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span className="type-label text-rose-700 dark:text-rose-300">
                      Nemesis Spotlight
                    </span>
                    <span className="text-xs text-slate-800 dark:text-slate-100 break-words">
                      <strong className="font-semibold">{nem.opponent}</strong> ·{' '}
                      <span className="font-mono tabular-nums">
                        {nem.wins}W-{nem.draws}D-{nem.losses}L ({formatSignedGoalDiff(nem.goalDiff)}{' '}
                        GD)
                      </span>{' '}
                      · Winless in {nem.played} meetings
                      {nem.lastFacedDate
                        ? ` · Last faced ${formatDisplayDate(nem.lastFacedDate)}`
                        : ''}
                    </span>
                  </div>
                </ToggleButton>
              ) : (
                <div
                  data-purpose="nemesis-neutral-state"
                  className="h-full rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed px-3 py-2 flex items-center gap-3"
                >
                  <ShieldCheck
                    className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span className="type-label text-slate-600 dark:text-slate-300">
                      Nemesis Spotlight
                    </span>
                    <span className="type-meta text-slate-600 dark:text-slate-400">
                      {summary.totalMatches < NEMESIS_MIN_MEETINGS
                        ? 'Play at least 2 matches in this scope to track Nemesis clubs and streaks.'
                        : 'No active Nemesis: no opponent has held you winless across 2+ meetings in this scope.'}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 flex flex-wrap items-center lg:justify-end gap-2">
              <div
                data-purpose="longest-unbeaten-chip"
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold"
              >
                <TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Longest Unbeaten:{' '}
                  <span className="font-mono tabular-nums">
                    {summary.longestUnbeatenStreak}{' '}
                    {summary.longestUnbeatenStreak === 1 ? 'match' : 'matches'}
                  </span>
                </span>
              </div>
              <div
                data-purpose="longest-winless-chip"
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-semibold"
              >
                <TrendingDown className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Longest Winless:{' '}
                  <span className="font-mono tabular-nums">
                    {summary.longestWinlessStreak}{' '}
                    {summary.longestWinlessStreak === 1 ? 'match' : 'matches'}
                  </span>
                </span>
              </div>
            </div>
          </div>

          {/* Sortable 7-Column Opponent Table */}
          {summary.rows.length === 0 ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-4 text-center">
              <p className="type-meta text-slate-600 dark:text-slate-400">
                No opponent records in the active competition scope yet.
              </p>
            </div>
          ) : sortedRows.length === 0 ? (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed p-4 flex flex-wrap items-center justify-between gap-3">
              <p className="type-meta text-slate-600 dark:text-slate-400">
                No opponents match this conquest filter in the current scope.
              </p>
              <button
                type="button"
                onClick={handleResetStatusFilter}
                className={SECONDARY_BTN_CLASS}
              >
                Show all opponents
              </button>
            </div>
          ) : (
            <ScrollableTableRegion
              label="Opponent conquest ledger"
              className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed"
            >
              <table
                id={tableId}
                aria-label="Opponent conquest ledger"
                className="w-full text-left border-collapse"
              >
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/70">
                    {SORT_COLUMNS.map((col, colIdx) => {
                      const isSorted = sortBy === col.key;
                      const ariaSort: 'ascending' | 'descending' | 'none' = isSorted
                        ? sortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none';
                      return (
                        <th
                          key={col.key}
                          scope="col"
                          aria-sort={ariaSort}
                          className={`px-1.5 py-1 desktop-shell:py-2 type-label text-slate-600 dark:text-slate-400 whitespace-nowrap ${
                            col.align === 'right' ? 'text-right' : 'text-left'
                          }`}
                        >
                          <button
                            ref={colIdx === 0 ? registerTarget('table-first-sort') : undefined}
                            type="button"
                            onClick={() => handleSort(col.key)}
                            className={`inline-flex items-center gap-1 min-h-[44px] min-w-[44px] desktop-shell:min-h-[28px] desktop-shell:min-w-0 px-1.5 font-semibold uppercase tracking-wider text-xs transition cursor-pointer hover:text-slate-900 dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md ${
                              col.align === 'right' ? 'justify-end ml-auto' : ''
                            } ${
                              isSorted
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            <span>{col.label}</span>
                            {isSorted ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <ArrowDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              )
                            ) : (
                              <ArrowUpDown
                                className="w-3 h-3 opacity-60 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                  {displayedRows.map((row) => {
                    const isActive = activeOpponentKey === row.normalizedKey;
                    return (
                      <tr
                        key={row.normalizedKey}
                        data-opponent-row={row.normalizedKey}
                        onClick={() => onToggleOpponentFilter(row.normalizedKey, 'table_row')}
                        className={`cursor-pointer transition ${
                          isActive
                            ? 'bg-emerald-500/15 text-emerald-900 dark:text-emerald-100'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <td className="px-3 py-1">
                          <button
                            type="button"
                            aria-pressed={isActive}
                            onClick={(event) => {
                              event.stopPropagation();
                              onToggleOpponentFilter(row.normalizedKey, 'table_row');
                            }}
                            className="w-full min-h-[44px] desktop-shell:min-h-[36px] text-left text-xs sm:text-sm font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                          >
                            {row.opponent}
                          </button>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <StatusBadge
                            tone={
                              row.status === 'beaten'
                                ? 'positive'
                                : (nem && row.normalizedKey === nem.normalizedKey) ||
                                    row.played >= NEMESIS_MIN_MEETINGS
                                  ? 'critical'
                                  : 'warning'
                            }
                            size="sm"
                          >
                            {row.status === 'beaten' ? 'Beaten' : 'Not Yet Beaten'}
                          </StatusBadge>
                        </td>
                        <td className="px-3 py-2 type-meta text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatOpponentHomeAwayLabel(row)}
                        </td>
                        <td className={NUM_CELL_CLASS}>{row.played}</td>
                        <td className={NUM_CELL_CLASS}>
                          {row.wins}-{row.draws}-{row.losses}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                            row.goalDiff > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : row.goalDiff < 0
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {formatSignedGoalDiff(row.goalDiff)}
                        </td>
                        <td className={NUM_CELL_CLASS}>{row.ppg.toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollableTableRegion>
          )}

          {/* Footer Hint + Expand/Collapse */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="type-meta text-slate-600 dark:text-slate-400 flex items-center gap-2">
              <Info className="w-3.5 h-3.5 text-sky-500 shrink-0" aria-hidden="true" />
              <span>Click any opponent row to filter the Match Log below.</span>
            </p>

            {sortedRows.length > DEFAULT_VISIBLE_ROWS && (
              <DisclosureButton
                expanded={showAllRows}
                controlsId={tableId}
                alwaysMounted
                onClick={handleToggleShowAllRows}
                className={SECONDARY_BTN_CLASS}
              >
                {showAllRows ? 'Show fewer opponents' : `Show all ${sortedRows.length} opponents`}
              </DisclosureButton>
            )}
          </div>
        </div>
      )}
    </section>
  );
};

export const OpponentConquestDexPanel = React.memo(OpponentConquestDexPanelInner);
