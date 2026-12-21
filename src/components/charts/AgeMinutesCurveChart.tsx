/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile-first Age-Curve & Minutes Peak-Window Strip (R88).
 * Groups the real squad into four football age bands with tappable player pills
 * weighted by season minutes played and a plain-English balance verdict.
 */

import React, { useMemo } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import type { PlayerRecord } from '../../types/fm27';
import { buildAgeMinutesProfile, type AgeBandId } from '../../utils/mobileAnalyticsSelectors';
import { formatAge } from '../../utils/squadViewHelpers';

interface AgeMinutesCurveChartProps {
  players: readonly PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

const BAND_ACCENT: Record<AgeBandId, { bar: string; badge: string; heavyPill: string }> = {
  developing: {
    bar: 'bg-sky-500',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
    heavyPill: 'border-sky-500/50 bg-sky-500/15 text-sky-900 dark:text-sky-200',
  },
  rising: {
    bar: 'bg-sky-500',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/35',
    heavyPill: 'border-sky-500/50 bg-sky-500/15 text-sky-900 dark:text-sky-200',
  },
  peak: {
    bar: 'bg-emerald-500',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
    heavyPill: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-900 dark:text-emerald-200',
  },
  veteran: {
    bar: 'bg-amber-500',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35',
    heavyPill: 'border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-200',
  },
};

function shortSurname(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length <= 1) return fullName;
  return `${parts[0][0]}. ${parts.slice(1).join(' ')}`;
}

export const AgeMinutesCurveChart: React.FC<AgeMinutesCurveChartProps> = ({
  players,
  onSelectPlayer,
}) => {
  const profile = useMemo(() => buildAgeMinutesProfile(players), [players]);
  const hasMinutes = profile.totalMinutes > 0;
  const maxPlayerMinutes = useMemo(() => {
    let maxVal = 0;
    for (const p of players) {
      if (typeof p.minutes === 'number' && Number.isFinite(p.minutes)) {
        maxVal = Math.max(maxVal, p.minutes);
      }
    }
    return maxVal;
  }, [players]);

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <SectionHeading level={2} scale="section" className="text-slate-900 dark:text-white">
            Age-Curve &amp; Peak-Window Strip
          </SectionHeading>
          <p className="type-body text-slate-500 dark:text-slate-400">
            {hasMinutes
              ? 'Share of real season minutes across football age bands — select any player'
              : 'Squad age distribution — minutes share updates once matches are played'}
          </p>
        </div>
        {profile.averageAge !== null && (
          <span className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 px-2.5 py-1 text-xs font-mono font-bold text-slate-800 dark:text-slate-200 tabular-nums">
            Avg {profile.averageAge.toFixed(1)}y
          </span>
        )}
      </div>

      {/* Plain-English Squad Balance Verdict */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-700 dark:text-slate-200">
        {profile.verdict}
      </div>

      {/* Four Football Age Bands */}
      <div className="space-y-3">
        {profile.bands.map((band) => {
          const accent = BAND_ACCENT[band.id];
          const sharePct = hasMinutes ? band.minutesSharePct : band.squadSharePct;
          return (
            <div
              key={band.id}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`rounded-md border px-2 py-0.5 type-meta font-bold shrink-0 ${accent.badge}`}
                  >
                    {band.rangeLabel}
                  </span>
                  <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    {band.label}
                  </span>
                </div>
                <div className="type-meta font-mono text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                  {band.count} player{band.count === 1 ? '' : 's'} · {sharePct}%{' '}
                  {hasMinutes ? 'mins' : 'squad'}
                </div>
              </div>

              <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${accent.bar}`}
                  style={{ width: `${Math.min(100, Math.max(0, sharePct))}%` }}
                />
              </div>

              {band.players.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {band.players.slice(0, 8).map((p) => {
                    const mins =
                      typeof p.minutes === 'number' && Number.isFinite(p.minutes)
                        ? Math.max(0, Math.round(p.minutes))
                        : 0;
                    const isHeavyRegular =
                      hasMinutes && maxPlayerMinutes > 0 && mins >= maxPlayerMinutes * 0.5;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelectPlayer?.(p)}
                        className={`min-h-[44px] desktop-shell:min-h-[38px] px-2.5 py-1 rounded-lg border type-meta font-semibold transition cursor-pointer flex items-center gap-1.5 ${
                          isHeavyRegular
                            ? accent.heavyPill
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-emerald-500/40'
                        }`}
                      >
                        <span className="truncate max-w-[130px]">{shortSurname(p.name)}</span>
                        <span className="font-mono type-meta tabular-nums">
                          {formatAge(p.age)}y{hasMinutes ? ` · ${mins}'` : ''}
                        </span>
                      </button>
                    );
                  })}
                  {band.players.length > 8 && (
                    <span className="min-h-[44px] desktop-shell:min-h-[38px] px-2 flex items-center type-meta font-mono text-slate-500 dark:text-slate-400">
                      +{band.players.length - 8} more
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
