/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lazy-loaded inline Match Evidence tray mounted directly below the domestic
 * standings table when a manager clicks a W, D, L, GF, or GA stat cell.
 * Strictly read-only with zero raw CA/PA or hidden attributes.
 */

import React, { useEffect, useMemo } from 'react';
import { X } from 'lucide-react';
import type { DivisionFixture, LeagueTableRow } from '../types/fmSave';
import {
  buildClubMatchEvidence,
  filterClubMatchEvidence,
  type ClubMatchEvidenceSummary,
  type MatchEvidenceFilter,
  type MatchEvidenceResult,
} from '../utils/leagueMatchEvidence';
import { ScrollableTableRegion } from './ScrollableTableRegion';
import { SectionHeading } from './ui/SectionHeading';
import { getStatusBadgeClass } from '../design/statusTokens';

export interface LeagueMatchEvidenceTrayProps {
  readonly clubUid: number;
  readonly clubName: string;
  readonly activeFilter: MatchEvidenceFilter;
  readonly fixtures: readonly DivisionFixture[];
  readonly rows: readonly Pick<LeagueTableRow, 'clubUid' | 'clubName'>[];
  readonly onFilterChange: (filter: MatchEvidenceFilter) => void;
  readonly onClose: () => void;
  readonly onMountChange?: (mounted: boolean) => void;
}

const FILTER_OPTIONS: ReadonlyArray<{
  readonly id: MatchEvidenceFilter;
  readonly shortLabel: string;
  readonly fullLabel: string;
}> = [
  { id: 'all', shortLabel: 'All', fullLabel: 'All Played Matches' },
  { id: 'won', shortLabel: 'W', fullLabel: 'Wins' },
  { id: 'drawn', shortLabel: 'D', fullLabel: 'Draws' },
  { id: 'lost', shortLabel: 'L', fullLabel: 'Losses' },
  { id: 'goalsFor', shortLabel: 'GF', fullLabel: 'Goals For' },
  { id: 'goalsAgainst', shortLabel: 'GA', fullLabel: 'Goals Against' },
];

function getResultBadgeClass(result: MatchEvidenceResult): string {
  if (result === 'W') {
    return `border ${getStatusBadgeClass('positive')}`;
  }
  if (result === 'D') {
    return `border ${getStatusBadgeClass('warning')}`;
  }
  return `border ${getStatusBadgeClass('critical')}`;
}

function getResultAccessibleName(result: MatchEvidenceResult): string {
  if (result === 'W') return 'Win';
  if (result === 'D') return 'Draw';
  return 'Loss';
}

function formatTrayHeadingSummary(
  clubName: string,
  filter: MatchEvidenceFilter,
  summary: ClubMatchEvidenceSummary,
): string {
  if (filter === 'all') {
    const count = summary.matchCounts.all;
    return `${clubName} · All Matches (${count})`;
  }
  if (filter === 'won') {
    return `${clubName} · Wins (${summary.matchCounts.won})`;
  }
  if (filter === 'drawn') {
    return `${clubName} · Draws (${summary.matchCounts.drawn})`;
  }
  if (filter === 'lost') {
    return `${clubName} · Losses (${summary.matchCounts.lost})`;
  }
  if (filter === 'goalsFor') {
    const matchCount = summary.matchCounts.goalsFor;
    const unit = matchCount === 1 ? 'match' : 'matches';
    return `${clubName} · Goals For (${summary.totalGoalsFor} in ${matchCount} ${unit})`;
  }
  const matchCount = summary.matchCounts.goalsAgainst;
  const unit = matchCount === 1 ? 'match' : 'matches';
  return `${clubName} · Goals Against (${summary.totalGoalsAgainst} in ${matchCount} ${unit})`;
}

function getFilterPillCount(
  filter: MatchEvidenceFilter,
  summary: ClubMatchEvidenceSummary,
): number {
  if (filter === 'goalsFor') return summary.totalGoalsFor;
  if (filter === 'goalsAgainst') return summary.totalGoalsAgainst;
  return summary.matchCounts[filter];
}

export const LeagueMatchEvidenceTray: React.FC<LeagueMatchEvidenceTrayProps> = React.memo(
  ({ clubUid, clubName, activeFilter, fixtures, rows, onFilterChange, onClose, onMountChange }) => {
    useEffect(() => {
      onMountChange?.(true);
      return () => {
        onMountChange?.(false);
      };
    }, [onMountChange]);

    const summary = useMemo(
      () => buildClubMatchEvidence({ clubUid, fixtures, rows }),
      [clubUid, fixtures, rows],
    );

    const visibleMatches = useMemo(
      () => filterClubMatchEvidence(summary.allMatches, activeFilter),
      [summary.allMatches, activeFilter],
    );

    const headingText = formatTrayHeadingSummary(clubName, activeFilter, summary);
    const activeFilterMeta =
      FILTER_OPTIONS.find((opt) => opt.id === activeFilter) ?? FILTER_OPTIONS[0];

    return (
      <section
        aria-label={`${clubName} match evidence`}
        data-testid="league-match-evidence-tray"
        data-surface="elevated"
        className="surface-elevated border rounded-xl p-4 space-y-3"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <span
              aria-hidden="true"
              className="w-1 h-4 mt-0.5 rounded-full bg-emerald-400 shrink-0 inline-block"
            />
            <SectionHeading
              level={3}
              scale="card"
              className="text-white whitespace-normal break-words leading-snug sm:truncate"
            >
              {headingText}
            </SectionHeading>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close match evidence"
            data-testid="close-match-evidence-btn"
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[32px] desktop-shell:min-w-[32px] rounded-md text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        <p className="sr-only" role="status" aria-live="polite">
          Showing {visibleMatches.length} {visibleMatches.length === 1 ? 'match' : 'matches'} for{' '}
          {clubName} ({activeFilterMeta.fullLabel}).
        </p>

        <div
          role="group"
          aria-label="Filter match evidence"
          className="flex flex-wrap items-center gap-2"
        >
          {FILTER_OPTIONS.map((opt) => {
            const isActive = activeFilter === opt.id;
            const pillCount = getFilterPillCount(opt.id, summary);
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => onFilterChange(opt.id)}
                className={`min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-full border text-xs font-mono tabular-nums transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  isActive
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 font-semibold'
                    : 'bg-slate-900/70 text-slate-300 border-slate-700 hover:text-white hover:border-slate-600'
                }`}
              >
                {opt.shortLabel} ({pillCount})
              </button>
            );
          })}
        </div>

        {visibleMatches.length > 0 ? (
          <ScrollableTableRegion
            label={`${clubName} evidence matches`}
            className="max-h-[420px] overflow-y-auto overflow-x-auto"
          >
            <table className="w-full text-left border-collapse">
              <caption className="sr-only">{headingText}</caption>
              <thead className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur-xs">
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Date
                  </th>
                  <th scope="col" className="py-2 px-2 font-medium">
                    Venue
                  </th>
                  <th scope="col" className="py-2 px-2 font-medium">
                    Opponent
                  </th>
                  <th scope="col" className="py-2 px-2 text-right font-mono font-medium">
                    Score
                  </th>
                  <th scope="col" className="py-2 pl-2 text-right font-medium">
                    Result
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {visibleMatches.map((match) => (
                  <tr key={match.key} className="hover:bg-slate-800/70 transition-colors">
                    <td className="py-2 pr-3 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {match.dateLabel}
                    </td>
                    <td className="py-2 px-2 whitespace-nowrap">
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 font-mono text-xs font-semibold text-slate-300">
                        <span aria-hidden="true">{match.venue}</span>
                        <span className="sr-only">{match.venue === 'H' ? 'Home' : 'Away'}</span>
                      </span>
                    </td>
                    <th scope="row" className="py-2 px-2 font-normal text-left text-slate-100">
                      <span className="font-medium">{match.opponentName}</span>
                    </th>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-100 whitespace-nowrap">
                      <span>{match.scoreline}</span>
                      {activeFilter === 'goalsFor' && (
                        <span className="ml-2 text-emerald-400">({match.goalsFor} GF)</span>
                      )}
                      {activeFilter === 'goalsAgainst' && (
                        <span className="ml-2 text-rose-400">({match.goalsAgainst} GA)</span>
                      )}
                    </td>
                    <td className="py-2 pl-2 text-right whitespace-nowrap">
                      <span
                        className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-xs font-mono font-semibold ${getResultBadgeClass(match.result)}`}
                      >
                        <span aria-hidden="true">{match.result}</span>
                        <span className="sr-only">{getResultAccessibleName(match.result)}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollableTableRegion>
        ) : (
          <p className="text-xs text-slate-400 py-2">
            No played league matches found for {clubName} under {activeFilterMeta.fullLabel}.
          </p>
        )}
      </section>
    );
  },
);
LeagueMatchEvidenceTray.displayName = 'LeagueMatchEvidenceTray';
