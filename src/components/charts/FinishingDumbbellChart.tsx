/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile-first horizontal two-dot dumbbell chart comparing expected vs actual
 * attacking output (Goals vs xG, Assists vs xA) (R87).
 * Zero fake data, zero raw CA/PA — real decoded season stats only.
 */

import React, { useMemo, useState } from 'react';
import type { SemanticTone } from '../../design/statusTokens';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import type { PlayerRecord } from '../../types/fm27';
import { useRovingTablist } from '../../hooks/useRovingTablist';
import {
  buildFinishingDumbbellRows,
  type FinishingDumbbellMode,
  type FinishingDumbbellTrend,
} from '../../utils/mobileAnalyticsSelectors';
import { MetricInfoPopover } from '../MetricInfoPopover';
import type { ImportCoverage } from '../../utils/sectionLabels';

interface FinishingDumbbellChartProps {
  players: readonly PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  isFastSync?: boolean;
  importCoverage?: ImportCoverage;
}

const TREND_TONE: Record<FinishingDumbbellTrend, SemanticTone> = {
  hot: 'positive',
  cold: 'critical',
  par: 'neutral',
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

export const FinishingDumbbellChart: React.FC<FinishingDumbbellChartProps> = React.memo(
  ({ players, onSelectPlayer, isFastSync = false, importCoverage }) => {
    const isSquadView = importCoverage === 'squad_view';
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
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1">
              <SectionHeading level={2} scale="section" className="text-white">
                Finishing &amp; Creativity Dumbbells
              </SectionHeading>
              <MetricInfoPopover metricId="xg_xa_pressures" />
            </div>
            <p className="type-body text-slate-400">
              Hollow dot = Expected ({expectedLabel}) · Solid dot = Actual ({actualLabel})
            </p>
          </div>

          <div
            {...dumbbellTablist.getTablistProps()}
            className="inline-flex rounded-xl border surface-recessed p-1 gap-1"
          >
            <button
              {...dumbbellTablist.getTabProps('goals', 0)}
              className={`min-h-[44px] desktop-shell:min-h-[38px] px-3 rounded-lg text-xs font-semibold transition cursor-pointer ${
                mode === 'goals'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-400 border border-transparent'
              }`}
            >
              Goals vs xG
            </button>
            <button
              {...dumbbellTablist.getTabProps('assists', 1)}
              className={`min-h-[44px] desktop-shell:min-h-[38px] px-3 rounded-lg text-xs font-semibold transition cursor-pointer ${
                mode === 'assists'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-400 border border-transparent'
              }`}
            >
              Assists vs xA
            </button>
          </div>
        </div>

        {rows.length === 0 ? (
          <div
            {...dumbbellTablist.getPanelProps(mode)}
            className="rounded-xl border border-dashed border-slate-700 surface-recessed px-4 py-6 text-center space-y-1"
          >
            <p className="heading-card text-slate-300">
              {isSquadView
                ? `${mode === 'goals' ? 'Goals & xG' : 'Assists & xA'} unavailable in Squad View`
                : isFastSync
                  ? `${mode === 'goals' ? 'Goals & xG' : 'Assists & xA'} skipped in Fast Sync`
                  : `No ${mode === 'goals' ? 'Goals or xG' : 'Assists or xA'} recorded yet`}
            </p>
            <p className="type-body text-slate-400">
              {isSquadView
                ? 'Squad View exports omit season match stats. Import a full .fm save in the Hub tab to populate finishing and creativity dumbbells.'
                : isFastSync
                  ? 'Fast Sync skipped season match stats to keep decoding fast. Run Full Sync to populate finishing and creativity dumbbells.'
                  : 'Once competitive matches are played in your save, clinical overperformers and cold streaks appear here automatically.'}
            </p>
          </div>
        ) : (
          <div {...dumbbellTablist.getPanelProps(mode)} className="space-y-2">
            {rows.map((row) => {
              const expectedPct = Math.min(100, Math.max(0, (row.expected / scaleMax) * 100));
              const actualPct = Math.min(100, Math.max(0, (row.actual / scaleMax) * 100));
              const barLeft = Math.min(expectedPct, actualPct);
              const barWidth = Math.max(1.5, Math.abs(actualPct - expectedPct));
              const signedDelta = row.delta > 0 ? `+${row.delta.toFixed(2)}` : row.delta.toFixed(2);

              return (
                <button
                  key={row.player.id}
                  type="button"
                  onClick={() => onSelectPlayer?.(row.player)}
                  className="w-full min-h-[56px] rounded-xl border surface-recessed hover:border-emerald-500/40 px-3 py-2 text-left space-y-2 transition cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="text-xs font-bold text-white truncate">
                        {row.player.name}
                      </span>
                      <span className="type-meta font-mono text-slate-400 shrink-0">
                        {row.player.position}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                      <span className="type-meta text-slate-300">
                        {row.actual} {actualLabel} / {row.expected.toFixed(2)} {expectedLabel}
                      </span>
                      <StatusBadge tone={TREND_TONE[row.trend]} className="font-mono">
                        {signedDelta}
                      </StatusBadge>
                    </div>
                  </div>

                  {/* Horizontal two-dot dumbbell track */}
                  <div className="relative h-4 flex items-center">
                    <div className="w-full h-1.5 rounded-full bg-slate-800" />
                    <div
                      className={`absolute h-1.5 rounded-full ${TREND_BAR[row.trend]}`}
                      style={{ left: `${barLeft}%`, width: `${barWidth}%` }}
                    />
                    {/* Expected hollow dot */}
                    <span
                      aria-hidden="true"
                      className="absolute w-3 h-3 -ml-1.5 rounded-full border-2 border-slate-300 bg-slate-900"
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
  },
);
FinishingDumbbellChart.displayName = 'FinishingDumbbellChart';
