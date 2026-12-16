/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import type {
  FormationSplitRow,
  MatchFormationFilter,
  MatchVenueFilter,
  VenueSplitRow,
} from '../utils/matchScopeHelpers';
import { MISSING_VALUE } from '../utils/formatting';
import { SectionHeading } from './ui/SectionHeading';

export interface MatchSplitsBreakdownProps {
  venueSplits: VenueSplitRow[];
  formationSplits: FormationSplitRow[];
  activeVenueFilter: MatchVenueFilter;
  activeFormationFilter: MatchFormationFilter;
  onToggleVenueFilter: (venue: 'H' | 'A') => void;
  onToggleFormationFilter: (formation: string) => void;
}

function winPctToneClass(winPct: number, played: number): string {
  if (played === 0) return 'text-slate-500 dark:text-slate-400';
  if (winPct >= 60) return 'text-emerald-700 dark:text-emerald-400';
  if (winPct >= 40) return 'text-amber-700 dark:text-amber-400';
  return 'text-rose-700 dark:text-rose-400';
}

function xgDiffToneClass(xgDiff: number | null): string {
  if (xgDiff === null) return 'text-slate-500 dark:text-slate-400';
  if (xgDiff > 0) return 'text-emerald-700 dark:text-emerald-400';
  if (xgDiff < 0) return 'text-rose-700 dark:text-rose-400';
  return 'text-slate-600 dark:text-slate-300';
}

function formatSignedXg(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
}

/**
 * Compact two-column Venue (Home vs Away) and Formation Performance breakdown panel.
 * Clicking any row toggles that slice in the Match Analytics filter bar.
 */
export const MatchSplitsBreakdown: React.FC<MatchSplitsBreakdownProps> = ({
  venueSplits,
  formationSplits,
  activeVenueFilter,
  activeFormationFilter,
  onToggleVenueFilter,
  onToggleFormationFilter,
}) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3" data-purpose="match-splits-breakdown">
      {/* Left Card: Home vs Away Split */}
      <div
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden"
        data-purpose="home-away-split"
      >
        <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
            Home vs Away Split
          </SectionHeading>
          <span className="type-meta text-slate-500 dark:text-slate-400">Click row to filter</span>
        </div>
        <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
          {venueSplits.map((row) => {
            const isActive = activeVenueFilter === row.venue;
            return (
              <button
                key={row.venue}
                type="button"
                aria-pressed={isActive}
                onClick={() => onToggleVenueFilter(row.venue)}
                className={`w-full min-h-[44px] desktop-shell:min-h-[36px] px-3.5 py-2 text-left text-xs transition cursor-pointer flex flex-wrap items-center justify-between gap-x-3 gap-y-1 ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-semibold text-slate-900 dark:text-white w-12 shrink-0">
                    {row.label}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {row.played} GP
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {row.won}W-{row.drawn}D-{row.lost}L
                  </span>
                  <span className="hidden sm:inline font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {row.goalsFor}:{row.goalsAgainst}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
                  <span className={`font-semibold ${winPctToneClass(row.winPct, row.played)}`}>
                    {row.winPct}% Win
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    {row.ppg.toFixed(2)} PPG
                  </span>
                  <span className="hidden sm:inline text-slate-500 dark:text-slate-400">
                    {row.xgForPerMatch !== null && row.xgAgainstPerMatch !== null
                      ? `xG ${row.xgForPerMatch.toFixed(2)} – ${row.xgAgainstPerMatch.toFixed(2)}`
                      : `xG ${MISSING_VALUE}`}
                  </span>
                  <span
                    className={`font-semibold min-w-[3.25rem] text-right ${xgDiffToneClass(row.xgDiffPerMatch)}`}
                  >
                    {row.xgDiffPerMatch !== null
                      ? formatSignedXg(row.xgDiffPerMatch)
                      : MISSING_VALUE}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Card: Formation Performance */}
      <div
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden"
        data-purpose="formation-performance"
      >
        <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
            Formation Performance
          </SectionHeading>
          <span className="type-meta text-slate-500 dark:text-slate-400">Click row to filter</span>
        </div>
        <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
          {formationSplits.map((row) => {
            const isActive = activeFormationFilter === row.formation;
            return (
              <button
                key={row.formation}
                type="button"
                aria-pressed={isActive}
                onClick={() => onToggleFormationFilter(row.formation)}
                className={`w-full min-h-[44px] desktop-shell:min-h-[36px] px-3.5 py-2 text-left text-xs transition cursor-pointer flex flex-wrap items-center justify-between gap-x-3 gap-y-1 ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`font-semibold truncate max-w-[140px] sm:max-w-[160px] ${
                      row.isUntagged
                        ? 'text-slate-500 dark:text-slate-400'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {row.formation}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {row.played} GP
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {row.won}W-{row.drawn}D-{row.lost}L
                  </span>
                </div>
                <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
                  <span className={`font-semibold ${winPctToneClass(row.winPct, row.played)}`}>
                    {row.winPct}% Win
                  </span>
                  <span className="text-slate-600 dark:text-slate-300">
                    {row.ppg.toFixed(2)} PPG
                  </span>
                  <span
                    className={`font-semibold min-w-[4.75rem] text-right ${xgDiffToneClass(row.xgDiffPerMatch)}`}
                  >
                    {row.xgDiffPerMatch !== null
                      ? `xGD ${formatSignedXg(row.xgDiffPerMatch)}`
                      : `xGD ${MISSING_VALUE}`}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
