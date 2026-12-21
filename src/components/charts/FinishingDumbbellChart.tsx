/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile-first horizontal two-dot dumbbell chart comparing expected vs actual
 * attacking output (Goals vs xG, Assists vs xA) (R87).
 * Zero fake data, zero raw CA/PA — real decoded season stats only.
 */

import React, { useMemo, useState } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import type { PlayerRecord } from '../../types/fm27';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import {
  buildFinishingDumbbellRows,
  type FinishingDumbbellMode,
  type FinishingDumbbellTrend,
} from '../../utils/mobileAnalyticsSelectors';
import { MetricInfoPopover } from '../MetricInfoPopover';

interface FinishingDumbbellChartProps {
  players: readonly PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

const TREND_BADGE: Record<FinishingDumbbellTrend, string> = {
  hot: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
  cold: 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/40',
  par: 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700',
};

const TREND_BAR: Record<FinishingDumbbellTrend, string> = {
  hot: 'bg-emerald-500',
  cold: 'bg-rose-500',
  par: 'bg-sky-500',
};

const TREND_DOT: Record<FinishingDumbbellTrend, string> = {
  hot: 'bg-emerald-400 border-emerald-200',
  cold: 'bg-rose-400 border-rose-200',
  par: 'bg-sky-400 border-sky-200',
};

export const FinishingDumbbellChart: React.FC<FinishingDumbbellChartProps> = ({
  players,
  onSelectPlayer,
}) => {
  const [mode, setMode] = useState<FinishingDumbbellMode>('goals');
  const dumbbellTablist = useRovingTablist<FinishingDumbbellMode>({
    items: ['goals', 'assists'],
    activeId: mode,
    onChange: setMode,
    ariaLabel: 'Dumbbell metric mode',
  });
  const rows = useMemo(() => buildFinishingDumbbellRows(players, mode, 10), [players, mode]);

  const scaleMax = useMemo(() => {
    let maxVal = 0;
    for (const r of rows) {
      maxVal = Math.max(maxVal, r.actual, r.expected);
    }
    return Math.max(1, Math.ceil(maxVal * 1.1));
  }, [rows]);

  const actualLabel = mode === 'goals' ? 'G' : 'A';
  const expectedLabel = mode === 'goals' ? 'xG' : 'xA';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1">
            <SectionHeading level={2} scale="section" className="text-slate-900 dark:text-white">
              Finishing &amp; Creativity Dumbbells
            </SectionHeading>
            <MetricInfoPopover metricId="xg_xa_pressures" />
          </div>
          <p className="type-body text-slate-500 dark:text-slate-400">
            Hollow dot = Expected ({expectedLabel}) · Solid dot = Actual ({actualLabel})
          </p>
        </div>

        <div
          {...dumbbellTablist.getTablistProps()}
          className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-1 gap-1"
        >
          <button
            {...dumbbellTablist.getTabProps('goals', 0)}
            className={`min-h-[44px] desktop-shell:min-h-[38px] px-3 rounded-lg text-xs font-semibold transition cursor-pointer ${
              mode === 'goals'
                ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40'
                : 'text-slate-600 dark:text-slate-400 border border-transparent'
            }`}
          >
            Goals vs xG
          </button>
          <button
            {...dumbbellTablist.getTabProps('assists', 1)}
            className={`min-h-[44px] desktop-shell:min-h-[38px] px-3 rounded-lg text-xs font-semibold transition cursor-pointer ${
              mode === 'assists'
                ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40'
                : 'text-slate-600 dark:text-slate-400 border border-transparent'
            }`}
          >
            Assists vs xA
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div
          {...dumbbellTablist.getPanelProps(mode)}
          className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-6 text-center space-y-1"
        >
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            No {mode === 'goals' ? 'Goals or xG' : 'Assists or xA'} recorded yet
          </p>
          <p className="type-body text-slate-500 dark:text-slate-400">
            Once competitive matches are played in your save, clinical overperformers and cold
            streaks appear here automatically.
          </p>
        </div>
      ) : (
        <div {...dumbbellTablist.getPanelProps(mode)} className="space-y-2">
          {rows.map((row) => {
            const expectedPct = Math.min(100, Math.max(0, (row.expected / scaleMax) * 100));
            const actualPct = Math.min(100, Math.max(0, (row.actual / scaleMax) * 100));
            const barLeft = Math.min(expectedPct, actualPct);
            const barWidth = Math.max(1.5, Math.abs(actualPct - expectedPct));
            const signedDelta = row.delta > 0 ? `+${row.delta.toFixed(1)}` : row.delta.toFixed(1);

            return (
              <button
                key={row.player.id}
                type="button"
                onClick={() => onSelectPlayer?.(row.player)}
                className="w-full min-h-[56px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:border-emerald-500/40 px-3 py-2.5 text-left space-y-2 transition cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {row.player.name}
                    </span>
                    <span className="type-meta font-mono text-slate-500 dark:text-slate-400 shrink-0">
                      {row.player.position}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                    <span className="type-meta text-slate-600 dark:text-slate-300">
                      {row.actual} {actualLabel} / {row.expected.toFixed(1)} {expectedLabel}
                    </span>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 type-meta font-bold ${TREND_BADGE[row.trend]}`}
                    >
                      {signedDelta}
                    </span>
                  </div>
                </div>

                {/* Horizontal two-dot dumbbell track */}
                <div className="relative h-4 flex items-center">
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800" />
                  <div
                    className={`absolute h-1.5 rounded-full ${TREND_BAR[row.trend]}`}
                    style={{ left: `${barLeft}%`, width: `${barWidth}%` }}
                  />
                  {/* Expected hollow dot */}
                  <span
                    aria-hidden="true"
                    className="absolute w-3 h-3 -ml-1.5 rounded-full border-2 border-slate-500 dark:border-slate-300 bg-white dark:bg-slate-950"
                    style={{ left: `${expectedPct}%` }}
                  />
                  {/* Actual solid dot */}
                  <span
                    aria-hidden="true"
                    className={`absolute w-3.5 h-3.5 -ml-1.5 rounded-full border-2 ${TREND_DOT[row.trend]}`}
                    style={{ left: `${actualPct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
