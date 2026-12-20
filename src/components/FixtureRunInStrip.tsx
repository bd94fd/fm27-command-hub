/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AlertTriangle, Calendar } from 'lucide-react';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import type { FixtureDifficultyTier, FixtureRunInSummary } from '../utils/fixtureRunIn';

export interface FixtureRunInStripProps {
  summary: FixtureRunInSummary;
  compact?: boolean;
  headingLevel?: 2 | 3;
}

function getTierBadgeTone(
  tier: FixtureDifficultyTier,
): 'critical' | 'warning' | 'info' | 'neutral' {
  switch (tier) {
    case 'Top 4':
      return 'critical';
    case 'Cup/Non-League':
      return 'warning';
    case 'Mid-Table':
      return 'info';
    case 'Bottom 4':
    case 'Unranked':
    default:
      return 'neutral';
  }
}

export const FixtureRunInStrip: React.FC<FixtureRunInStripProps> = ({
  summary,
  compact = false,
  headingLevel = 3,
}) => {
  if (summary.items.length === 0) {
    return null;
  }

  const title = compact
    ? `Upcoming Run-In (Next ${summary.items.length} ${summary.items.length === 1 ? 'Match' : 'Matches'})`
    : `Fixture Run-In (Next ${summary.items.length} ${summary.items.length === 1 ? 'Match' : 'Matches'})`;

  return (
    <section
      data-testid={compact ? 'match-log-upcoming-run-in' : 'match-prep-fixture-run-in'}
      className={
        compact
          ? 'min-w-0 max-w-full overflow-x-clip rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3 space-y-2.5'
          : 'min-w-0 max-w-full overflow-x-clip rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-4 space-y-3'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <SectionHeading
            level={headingLevel}
            scale="card"
            className="text-slate-900 dark:text-slate-100 truncate"
          >
            {title}
          </SectionHeading>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {summary.averageOpponentPpg !== null && (
            <StatusBadge tone="neutral" size="sm" className="font-mono tabular-nums">
              Avg {summary.averageOpponentPpg.toFixed(2)} PPG
            </StatusBadge>
          )}
          {summary.congestedCount > 0 && (
            <StatusBadge
              tone="warning"
              size="sm"
              data-testid="fixture-congestion-summary"
              icon={<AlertTriangle className="w-3.5 h-3.5" />}
              className="font-mono"
            >
              {summary.congestedCount} Congested{' '}
              {summary.congestedCount === 1 ? 'Turnaround' : 'Turnarounds'}
            </StatusBadge>
          )}
        </div>
      </div>

      <div
        role="region"
        aria-label="Upcoming fixtures run-in"
        tabIndex={0}
        data-swipe-ignore="true"
        className="relative min-w-0 max-w-full overflow-x-auto pb-1.5 focus-visible:outline-offset-[-2px]"
      >
        <ul className="flex items-stretch gap-1.5 list-none m-0 p-0">
          {summary.items.map((item, idx) => {
            const isNextMatch = idx === 0;
            const cardBorderClass = isNextMatch
              ? 'border-emerald-500/70 bg-white dark:bg-slate-900'
              : item.isCongested
                ? 'border-amber-500/60 bg-amber-50/60 dark:bg-amber-950/25'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900';

            return (
              <li
                key={`${item.dateIso ?? item.dateDmy ?? idx}-${item.opponent}-${idx}`}
                className="relative flex items-stretch gap-1.5 shrink-0"
              >
                {idx > 0 && (
                  <div className="shrink-0 flex flex-col items-center justify-center px-0.5">
                    <div
                      aria-hidden="true"
                      className={`h-px ${
                        item.isCongested ? 'w-7 bg-amber-500' : 'w-5 bg-slate-300 dark:bg-slate-700'
                      }`}
                    />
                    {item.restDaysFromPrev !== null && (
                      <>
                        {item.isCongested ? (
                          <span aria-hidden="true" className="mt-1 inline-flex">
                            <StatusBadge
                              tone="warning"
                              size="xs"
                              className="font-mono tabular-nums"
                            >
                              {item.restDaysFromPrev}d rest
                            </StatusBadge>
                          </span>
                        ) : (
                          <span
                            aria-hidden="true"
                            className="mt-1 font-mono text-xs tabular-nums whitespace-nowrap text-slate-500 dark:text-slate-400"
                          >
                            {item.restDaysFromPrev}d
                          </span>
                        )}
                        <span className="sr-only">
                          {item.restDaysFromPrev} days rest before {item.opponent}
                        </span>
                      </>
                    )}
                  </div>
                )}

                <div
                  data-testid={`fixture-run-in-card-${idx}`}
                  className={`min-w-[162px] max-w-[186px] shrink-0 rounded-xl border p-3 flex flex-col justify-between gap-2 transition-colors ${cardBorderClass}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        isNextMatch
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : item.isCongested
                            ? 'text-amber-800 dark:text-amber-300'
                            : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {item.dateLabel}
                    </span>
                    <StatusBadge
                      tone={item.venue === 'H' ? 'positive' : 'info'}
                      size="xs"
                      className="font-mono"
                    >
                      {item.venue === 'H' ? 'HOME' : 'AWAY'}
                    </StatusBadge>
                  </div>

                  <div
                    className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
                    title={item.opponent}
                  >
                    {item.opponent}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1.5 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                      <span className="truncate">
                        {item.opponentRank !== null
                          ? `#${item.opponentRank}${item.opponentPpg !== null ? ` · ${item.opponentPpg.toFixed(2)} PPG` : ''}`
                          : compact
                            ? item.difficultyTier
                            : 'No table rank'}
                      </span>
                      <span
                        className={`shrink-0 font-semibold ${
                          item.difficultyTier === 'Cup/Non-League'
                            ? 'text-amber-800 dark:text-amber-300'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                        title={item.competition}
                      >
                        {item.competitionShort}
                      </span>
                    </div>
                    {!compact && (
                      <div className="pt-0.5">
                        <StatusBadge tone={getTierBadgeTone(item.difficultyTier)}>
                          {item.difficultyTier}
                        </StatusBadge>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
};
