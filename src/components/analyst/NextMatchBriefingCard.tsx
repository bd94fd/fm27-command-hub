import React, { useMemo } from 'react';
import { Calendar, Sparkles } from 'lucide-react';
import type { DecodedFmSavePayload } from '../../utils/fmSaveHydrator';
import { buildNextMatchBriefing, type NextMatchBriefing } from '../../utils/nextMatchBriefing';

interface NextMatchBriefingCardProps {
  briefing?: NextMatchBriefing | null;
  decodedPayload?: Pick<DecodedFmSavePayload, 'upcomingFixtures' | 'leagueStanding'> | null;
  onAskAnalyst: (prompt: string) => void;
}

export const NextMatchBriefingCard: React.FC<NextMatchBriefingCardProps> = ({
  briefing: briefingProp,
  decodedPayload,
  onAskAnalyst,
}) => {
  const briefing = useMemo(
    () => briefingProp ?? buildNextMatchBriefing(decodedPayload),
    [briefingProp, decodedPayload],
  );
  if (!briefing) return null;
  return (
    <section
      aria-label="Next match opponent briefing"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3 sm:p-4 shadow-sm"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <Calendar className="h-3.5 w-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
            <span>Next Match</span>
            <span className="text-slate-400 dark:text-slate-400">·</span>
            <span className="truncate">{briefing.competition}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
              {briefing.venueLabel === 'Home' ? 'vs' : '@'} {briefing.opponentName}
            </h3>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {briefing.venueLabel} · {briefing.dateLabel}
            </span>
          </div>
          {briefing.opponentStandingLabel && (
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              Opponent standing:{' '}
              <span className="font-mono font-semibold">{briefing.opponentStandingLabel}</span>
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => onAskAnalyst(briefing.suggestedPrompt)}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 text-xs font-semibold px-3 py-2.5 min-h-[44px] desktop-shell:min-h-[38px] shrink-0 transition-colors cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Build Match Plan
        </button>
      </div>
    </section>
  );
};
