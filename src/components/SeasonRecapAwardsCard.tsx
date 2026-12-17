/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Award, Sparkles, Trophy } from 'lucide-react';
import { SectionHeading } from './ui/SectionHeading';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import {
  buildSeasonRecapPrompt,
  buildSeasonRecapReport,
  type SeasonRecapLeagueSnapshot,
} from '../utils/seasonRecapAwards';

export interface SeasonRecapAwardsCardProps {
  clubName: string;
  saveDate: string;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  leagueStanding?: SeasonRecapLeagueSnapshot | null;
  bankBalance?: number | null;
  runwayLabel?: string | null;
  onAskAnalyst?: (prompt: string) => void;
}

export const SeasonRecapAwardsCard: React.FC<SeasonRecapAwardsCardProps> = ({
  clubName,
  saveDate,
  players,
  matches,
  leagueStanding,
  bankBalance,
  runwayLabel,
  onAskAnalyst,
}) => {
  const report = useMemo(
    () =>
      buildSeasonRecapReport({
        clubName,
        saveDate,
        players,
        matches,
        leagueStanding,
        bankBalance,
        runwayLabel,
      }),
    [clubName, saveDate, players, matches, leagueStanding, bankBalance, runwayLabel],
  );

  if (!report.hasData) {
    return null;
  }

  return (
    <section
      aria-label="Season Recap and Awards"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <SectionHeading level={2} scale="card" className="text-slate-900 dark:text-white">
              Season Recap &amp; Awards
            </SectionHeading>
            <span className="rounded-md border border-slate-700 bg-slate-900/70 px-2 py-0.5 font-mono type-meta text-slate-300">
              {report.saveDate}
            </span>
          </div>
          <p className="text-xs text-slate-700 dark:text-slate-200 font-medium">
            {report.headline}
          </p>
          {report.financeLine && (
            <p className="type-body text-slate-500 dark:text-slate-400">{report.financeLine}</p>
          )}
        </div>

        {onAskAnalyst && (
          <button
            type="button"
            onClick={() => onAskAnalyst(buildSeasonRecapPrompt(report))}
            className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>AI Season Story</span>
          </button>
        )}
      </div>

      {/* Compact Competitive Summary Strip (2x2 on mobile so Clean Sheets never truncates) */}
      {report.record.played > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            <div className="type-label uppercase text-slate-400">Record</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-slate-100 tabular-nums">
              {report.record.wins}-{report.record.draws}-{report.record.losses}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            <div className="type-label uppercase text-slate-400">PPG</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-emerald-300 tabular-nums">
              {report.record.ppg !== null ? report.record.ppg.toFixed(2) : '--'}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            <div className="type-label uppercase text-slate-400">Goals</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-slate-100 tabular-nums">
              {report.record.goalsFor}:{report.record.goalsAgainst}
            </div>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            <div className="type-label uppercase text-slate-400">Clean Sheets</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-sky-300 tabular-nums">
              {report.record.cleanSheets}
            </div>
          </div>
        </div>
      )}

      {/* Magazine Awards Grid */}
      {report.awards.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {report.awards.map((award) => (
            <div
              key={award.id}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1"
            >
              <div className="flex items-center gap-1.5 type-label font-bold uppercase tracking-wider text-amber-400">
                <Award className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{award.title}</span>
              </div>
              <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                {award.winnerName}
                {award.position ? (
                  <span className="ml-1 font-mono type-meta font-normal text-slate-400">
                    ({award.position})
                  </span>
                ) : null}
              </div>
              <div className="font-mono type-meta text-emerald-300">{award.statHighlight}</div>
              <p className="type-body text-slate-600 dark:text-slate-400 leading-relaxed">
                {award.rationale}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
