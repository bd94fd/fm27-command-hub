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
import {
  filterOpponentConquestRows,
  formatOpponentHomeAwayLabel,
  NEMESIS_MIN_MEETINGS,
  sortOpponentConquestRows,
  type OpponentConquestFilter,
  type OpponentConquestSortKey,
  type OpponentConquestSummary,
} from '../utils/opponentConquest';
import { DisclosureButton } from './DisclosureButton';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import { ToggleButton } from './ToggleButton';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';

export interface OpponentConquestDexPanelProps {
  summary: OpponentConquestSummary;
  activeOpponentKey: string | null;
  onToggleOpponentFilter: (normalizedKey: string) => void;
  expanded: boolean;
  onToggleExpanded: () => void;
}

const DEFAULT_VISIBLE_ROWS = 8;

const SORT_COLUMNS: ReadonlyArray<readonly [OpponentConquestSortKey, string, boolean]> = [
  ['opponent', 'Opponent', false],
  ['status', 'Status', false],
  ['homeAway', 'Home / Away', false],
  ['played', 'GP', true],
  ['wdl', 'W-D-L', true],
  ['goalDiff', 'GD', true],
  ['ppg', 'PPG', true],
];

function formatSignedGoalDiff(goalDiff: number): string {
  return goalDiff > 0 ? `+${goalDiff}` : String(goalDiff);
}

export const OpponentConquestDexPanel: React.FC<OpponentConquestDexPanelProps> = ({
  summary,
  activeOpponentKey,
  onToggleOpponentFilter,
  expanded,
  onToggleExpanded,
}) => {
  const dexBodyId = useId();
  const [statusFilter, setStatusFilter] = useState<OpponentConquestFilter>('all');
  const [sortBy, setSortBy] = useState<OpponentConquestSortKey>('played');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showAllRows, setShowAllRows] = useState(false);

  const sortedRows = useMemo(
    () =>
      sortOpponentConquestRows(
        filterOpponentConquestRows(summary.rows, statusFilter),
        sortBy,
        sortDir,
      ),
    [summary.rows, statusFilter, sortBy, sortDir],
  );
  const displayedRows = showAllRows ? sortedRows : sortedRows.slice(0, DEFAULT_VISIBLE_ROWS);

  const handleSort = (column: OpponentConquestSortKey) => {
    if (sortBy === column) {
      setSortDir((curr) => (curr === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(column);
      setSortDir(column === 'opponent' ? 'asc' : 'desc');
    }
  };

  const nem = summary.nemesis;
  const filterChips: ReadonlyArray<readonly [OpponentConquestFilter, string, number]> = [
    ['all', 'All', summary.totalOpponents],
    ['beaten', 'Beaten', summary.beatenCount],
    ['unbeaten', 'Unbeaten', summary.unbeatenCount],
    ['away_conquered', 'Away Conquered', summary.awayConqueredCount],
  ];
  const ToggleChevron = expanded ? ChevronUp : ChevronDown;
  const NemesisIcon = nem ? AlertTriangle : ShieldCheck;

  return (
    <section
      aria-label="Opponent Conquest Dex and Nemesis"
      data-purpose="opponent-conquest-dex"
      className="surface-elevated border rounded-xl px-3 py-1.5"
    >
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
            <StatusBadge tone="warning" size="sm" className="desktop-shell:shrink-0">
              Nemesis: {nem.opponent} ({nem.wins}W-{nem.draws}D-{nem.losses}L)
            </StatusBadge>
          )}
          <span className="font-mono type-meta tabular-nums text-slate-600 dark:text-slate-400 desktop-shell:shrink-0">
            Unbeaten {summary.longestUnbeatenStreak} · Winless {summary.longestWinlessStreak}
          </span>
        </div>

        <DisclosureButton
          expanded={expanded}
          controlsId={dexBodyId}
          onClick={onToggleExpanded}
          className="target-min desktop-shell:min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition cursor-pointer desktop-shell:shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
        >
          <span>{expanded ? 'Hide Conquest Dex' : 'Expand Conquest Dex'}</span>
          <ToggleChevron aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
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
              {filterChips.map(([chipId, chipLabel, chipCount]) => {
                const isActive = statusFilter === chipId;
                return (
                  <ToggleButton
                    key={chipId}
                    pressed={isActive}
                    onClick={() => {
                      setStatusFilter(chipId);
                      setShowAllRows(false);
                    }}
                    className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-full border text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                        : 'surface-recessed text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {chipLabel} ({chipCount})
                  </ToggleButton>
                );
              })}
            </div>
          </div>

          {/* Nemesis Spotlight + Streak Chips */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <div className="lg:col-span-7">
              <div
                data-purpose={nem ? 'nemesis-spotlight' : 'nemesis-neutral-state'}
                className={`h-full rounded-lg border px-3 py-2 flex items-center gap-3 ${
                  nem
                    ? 'border-amber-500/40 bg-amber-500/10'
                    : 'border-slate-200 dark:border-slate-800 surface-recessed'
                }`}
              >
                <NemesisIcon
                  className={`w-4 h-4 shrink-0 ${
                    nem
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                  <span
                    className={`type-label ${
                      nem
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Nemesis Spotlight
                  </span>
                  {nem ? (
                    <span className="text-xs text-slate-800 dark:text-slate-100 break-words">
                      <strong className="font-semibold">{nem.opponent}</strong> ·{' '}
                      <span className="font-mono tabular-nums">
                        {nem.wins}W-{nem.draws}D-{nem.losses}L ({formatSignedGoalDiff(nem.goalDiff)}{' '}
                        GD)
                      </span>{' '}
                      · Winless in {nem.played} meetings
                      {nem.lastFacedDate ? ` · Last faced ${nem.lastFacedDate}` : ''}
                    </span>
                  ) : (
                    <span className="type-meta text-slate-600 dark:text-slate-400">
                      {summary.totalMatches < NEMESIS_MIN_MEETINGS
                        ? 'Play at least 2 matches in this scope to track Nemesis clubs and streaks.'
                        : 'No active Nemesis: no opponent has held you winless across 2+ meetings in this scope.'}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 flex flex-wrap items-center lg:justify-end gap-2">
              {(
                [
                  [
                    'longest-unbeaten-chip',
                    'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                    TrendingUp,
                    'Longest Unbeaten',
                    summary.longestUnbeatenStreak,
                  ],
                  [
                    'longest-winless-chip',
                    'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
                    TrendingDown,
                    'Longest Winless',
                    summary.longestWinlessStreak,
                  ],
                ] as const
              ).map(([purpose, tone, Icon, label, count]) => (
                <div
                  key={purpose}
                  data-purpose={purpose}
                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold ${tone}`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {label}:{' '}
                    <span className="font-mono tabular-nums">
                      {count} {count === 1 ? 'match' : 'matches'}
                    </span>
                  </span>
                </div>
              ))}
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
                onClick={() => setStatusFilter('all')}
                className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition"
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
                aria-label="Opponent conquest ledger"
                className="w-full text-left border-collapse"
              >
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/70">
                    {SORT_COLUMNS.map(([colKey, colLabel, isRight]) => {
                      const isSorted = sortBy === colKey;
                      const ariaSort: 'ascending' | 'descending' | 'none' = isSorted
                        ? sortDir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none';
                      const SortIcon = isSorted
                        ? sortDir === 'asc'
                          ? ArrowUp
                          : ArrowDown
                        : ArrowUpDown;
                      return (
                        <th
                          key={colKey}
                          scope="col"
                          aria-sort={ariaSort}
                          className={`px-3 py-2 type-label text-slate-600 dark:text-slate-400 whitespace-nowrap ${
                            isRight ? 'text-right' : 'text-left'
                          }`}
                        >
                          <button
                            type="button"
                            aria-pressed={isSorted}
                            onClick={() => handleSort(colKey)}
                            className={`inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[28px] font-semibold uppercase tracking-wider text-xs transition cursor-pointer hover:text-slate-900 dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md ${
                              isRight ? 'justify-end ml-auto' : ''
                            } ${
                              isSorted
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            <span>{colLabel}</span>
                            <SortIcon
                              className={`${isSorted ? 'w-3.5 h-3.5' : 'w-3 h-3 opacity-60'} shrink-0`}
                              aria-hidden="true"
                            />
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
                        onClick={() => onToggleOpponentFilter(row.normalizedKey)}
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
                              onToggleOpponentFilter(row.normalizedKey);
                            }}
                            className="w-full min-h-[44px] desktop-shell:min-h-[36px] text-left text-xs sm:text-sm font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                          >
                            {row.opponent}
                          </button>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <StatusBadge
                            tone={row.status === 'beaten' ? 'positive' : 'critical'}
                            size="sm"
                          >
                            {row.status === 'beaten' ? 'Beaten' : 'Unbeaten'}
                          </StatusBadge>
                        </td>
                        <td className="px-3 py-2 type-meta text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatOpponentHomeAwayLabel(row)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {row.played}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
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
                        <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {row.ppg.toFixed(2)}
                        </td>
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
              <button
                type="button"
                onClick={() => setShowAllRows((prev) => !prev)}
                className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition"
              >
                {showAllRows ? 'Show fewer opponents' : `Show all ${sortedRows.length} opponents`}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
