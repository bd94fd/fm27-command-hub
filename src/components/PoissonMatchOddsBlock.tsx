/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pre-Match Poisson Odds display block (R603): horizontal stacked Win/Draw/Loss
 * probability bar, 2-decimal expected goals, and top 3 most likely scorelines.
 * Strictly read-only with zero raw CA/PA values.
 */

import React from 'react';
import type { PoissonMatchOdds } from '../utils/leagueProjections';

export interface PoissonMatchOddsBlockProps {
  odds: PoissonMatchOdds;
  variant?: 'full' | 'compact';
}

export const PoissonMatchOddsBlock: React.FC<PoissonMatchOddsBlockProps> = ({
  odds,
  variant = 'full',
}) => {
  const isCompact = variant === 'compact';

  return (
    <div
      data-testid="poisson-match-odds"
      data-odds-source={odds.source}
      className={
        isCompact
          ? 'mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2'
          : 'p-4 rounded-xl surface-recessed border border-slate-200 dark:border-slate-800 space-y-3'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
          Pre-Match Poisson Odds
        </span>
        <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
          {odds.source === 'fixtures' ? 'Division goal model' : 'Table averages'}
        </span>
      </div>

      {/* Horizontal Stacked Win / Draw / Loss Probability Bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-xs font-mono font-semibold tabular-nums">
          <span className="text-emerald-700 dark:text-emerald-400">Win {odds.winPct}%</span>
          <span className="text-slate-600 dark:text-slate-300">Draw {odds.drawPct}%</span>
          <span className="text-rose-700 dark:text-rose-400">Loss {odds.lossPct}%</span>
        </div>
        <div
          role="img"
          aria-label={`Win ${odds.winPct} percent, Draw ${odds.drawPct} percent, Loss ${odds.lossPct} percent`}
          className="w-full h-3 rounded-md bg-slate-200 dark:bg-slate-800 overflow-hidden flex border border-slate-300 dark:border-slate-700"
        >
          {odds.winPct > 0 && (
            <div
              className="h-full bg-emerald-500"
              style={{ width: `${odds.winPct}%` }}
              title={`${odds.managedClubName} Win: ${odds.winPct}%`}
            />
          )}
          {odds.drawPct > 0 && (
            <div
              className="h-full bg-slate-400 dark:bg-slate-600"
              style={{ width: `${odds.drawPct}%` }}
              title={`Draw: ${odds.drawPct}%`}
            />
          )}
          {odds.lossPct > 0 && (
            <div
              className="h-full bg-rose-500"
              style={{ width: `${odds.lossPct}%` }}
              title={`${odds.opponentName} Win: ${odds.lossPct}%`}
            />
          )}
        </div>
      </div>

      {/* Expected Goals & Top 3 Scorelines */}
      {isCompact ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
          <div className="flex items-center gap-1">
            <span className="text-slate-600 dark:text-slate-400">xG:</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-400">
              {odds.managedXg.toFixed(2)}
            </span>
            <span className="text-slate-500 dark:text-slate-400">–</span>
            <span className="font-bold text-amber-700 dark:text-amber-400">
              {odds.opponentXg.toFixed(2)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-600 dark:text-slate-400">Likely:</span>
            {odds.topScorelines.map((sc, idx) => (
              <span
                key={sc.label}
                className={
                  idx === 0
                    ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-700 dark:text-slate-300'
                }
              >
                {sc.label} ({sc.probabilityPct}%)
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3 rounded-lg surface-elevated border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-1">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Expected Goals
            </span>
            <div className="flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-2xl font-bold text-emerald-700 dark:text-emerald-400">
                {odds.managedXg.toFixed(2)}
              </span>
              <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">–</span>
              <span className="text-2xl font-bold text-amber-700 dark:text-amber-400">
                {odds.opponentXg.toFixed(2)}
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-400">xG</span>
            </div>
            <span className="text-xs text-slate-600 dark:text-slate-400 truncate">
              {odds.managedClubName} vs {odds.opponentName}
            </span>
          </div>

          <div className="p-3 rounded-lg surface-elevated border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-1">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Top Scorelines
            </span>
            <div className="space-y-1 font-mono text-xs tabular-nums">
              {odds.topScorelines.map((sc, idx) => (
                <div key={sc.label} className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {sc.label}
                  </span>
                  <span
                    className={
                      idx === 0
                        ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-600 dark:text-slate-400'
                    }
                  >
                    ({sc.probabilityPct}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
