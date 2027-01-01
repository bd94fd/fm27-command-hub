/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId, useState } from 'react';
import { AlertTriangle, Calendar, ChevronDown, ChevronUp } from 'lucide-react';
import { DisclosureButton } from './DisclosureButton';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import type { FixtureDifficultyTier, FixtureRunInSummary } from '../utils/fixtureRunIn';

export interface FixtureRunInStripProps {
  summary: FixtureRunInSummary;
  compact?: boolean;
  collapsible?: boolean;
  headingLevel?: 2 | 3;
  onToggleExpanded?: (expanded: boolean) => void;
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
  collapsible = false,
  headingLevel = 3,
  onToggleExpanded,
}) => {
  const bodyId = useId();
  const [expanded, setExpanded] = useState(false);

  if (summary.items.length === 0) {
    return null;
  }

  const isExpanded = !collapsible || expanded;
  const previewItems = summary.items.slice(0, 3);
  const remainingCount = Math.max(0, summary.items.length - previewItems.length);

  const title = collapsible
    ? `Upcoming Run-In (${summary.items.length})`
    : compact
      ? `Upcoming Run-In (Next ${summary.items.length} ${summary.items.length === 1 ? 'Match' : 'Matches'})`
      : `Fixture Run-In (Next ${summary.items.length} ${summary.items.length === 1 ? 'Match' : 'Matches'})`;

  return (
    <section
      data-testid={compact ? 'match-log-upcoming-run-in' : 'match-prep-fixture-run-in'}
      className={
        collapsible
          ? 'min-w-0 max-w-full overflow-x-clip rounded-xl border border-slate-800 surface-recessed px-3 py-2'
          : compact
            ? 'min-w-0 max-w-full overflow-x-clip rounded-xl border border-slate-800 surface-recessed p-3 space-y-3'
            : 'min-w-0 max-w-full overflow-x-clip rounded-xl border border-slate-800 surface-recessed p-4 space-y-3'
      }
    >
      <div
        className={
          collapsible
            ? 'flex flex-wrap desktop-shell:flex-nowrap items-center justify-between gap-2'
            : 'flex flex-wrap items-center justify-between gap-2'
        }
      >
        <div className="flex flex-wrap desktop-shell:flex-nowrap items-center gap-2 min-w-0 max-w-full">
          <div className="flex items-center gap-2 min-w-0 max-w-full desktop-shell:shrink-0">
            <Calendar className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <SectionHeading level={headingLevel} className="text-slate-100 truncate">
              {title}
            </SectionHeading>
          </div>

          {collapsible && !isExpanded && (
            <>
              <span
                aria-hidden="true"
                className="hidden desktop-shell:inline text-slate-600 shrink-0"
              >
                |
              </span>
              <div
                data-purpose="fixture-run-in-collapsed-summary"
                className="flex flex-wrap desktop-shell:flex-nowrap items-center gap-x-2 gap-y-1 min-w-0 text-xs text-slate-300 desktop-shell:overflow-hidden"
              >
                {previewItems.map((item, idx) => (
                  <React.Fragment
                    key={`${item.dateIso ?? item.dateDmy ?? idx}-${item.opponent}-${idx}`}
                  >
                    {idx > 0 && (
                      <span aria-hidden="true" className="text-slate-600 shrink-0">
                        ·
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 min-w-0 truncate">
                      <span className="font-mono text-slate-400 tabular-nums shrink-0">
                        {item.dateLabel}
                      </span>
                      <span className="font-medium text-slate-100 truncate">{item.opponent}</span>
                      <span
                        className={`font-mono shrink-0 ${
                          item.venue === 'H' ? 'text-emerald-400' : 'text-sky-300'
                        }`}
                      >
                        ({item.venue})
                      </span>
                    </span>
                  </React.Fragment>
                ))}
                {remainingCount > 0 && (
                  <span className="font-mono type-meta text-slate-400 shrink-0">
                    +{remainingCount} more
                  </span>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full desktop-shell:shrink-0">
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
              icon={<AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}
              className="font-mono"
            >
              {summary.congestedCount} Congested{' '}
              {summary.congestedCount === 1 ? 'Turnaround' : 'Turnarounds'}
            </StatusBadge>
          )}
          {collapsible && (
            <DisclosureButton
              expanded={expanded}
              controlsId={bodyId}
              onClick={() => {
                const nextExpanded = !expanded;
                setExpanded(nextExpanded);
                onToggleExpanded?.(nextExpanded);
              }}
              className="min-h-[44px] desktop-shell:min-h-[32px] max-w-full inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-700 bg-slate-900 text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <span>{expanded ? 'Hide Run-In' : 'Expand Run-In'}</span>
              {expanded ? (
                <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              )}
            </DisclosureButton>
          )}
        </div>
      </div>

      {isExpanded && (
        <div
          id={collapsible ? bodyId : undefined}
          role="region"
          aria-label="Upcoming fixtures run-in"
          tabIndex={0}
          data-swipe-ignore="true"
          className={`relative min-w-0 max-w-full overflow-x-auto pb-1.5 focus-visible:outline-offset-[-2px]${collapsible ? ' mt-3' : ''}`}
        >
          <ul className="flex items-stretch gap-1.5 list-none m-0 p-0">
            {summary.items.map((item, idx) => {
              const isNextMatch = idx === 0;
              const cardBorderClass = isNextMatch
                ? 'border-emerald-500/70 bg-slate-900'
                : item.isCongested
                  ? 'border-amber-500/60 bg-amber-950/25'
                  : 'border-slate-800 bg-slate-900';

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
                          item.isCongested ? 'w-7 bg-amber-500' : 'w-5 bg-slate-700'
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
                              className="mt-1 font-mono text-xs tabular-nums whitespace-nowrap text-slate-400"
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
                            ? 'text-emerald-400'
                            : item.isCongested
                              ? 'text-amber-300'
                              : 'text-slate-400'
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
                      className="text-sm font-semibold text-slate-100 truncate"
                      title={item.opponent}
                    >
                      {item.opponent}
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1.5 font-mono text-xs tabular-nums text-slate-400">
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
                              ? 'text-amber-300'
                              : 'text-slate-400'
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
      )}
    </section>
  );
};
