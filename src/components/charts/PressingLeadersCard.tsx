/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import type { PlayerRecord } from '../../types/fm27';
import { buildSquadPressingLeaderboard } from '../../utils/pressingAndPositionInsights';
import { MetricInfoPopover } from '../MetricInfoPopover';
import { MISSING_VALUE } from '../../utils/formatting';
import type { ImportCoverage } from '../../utils/sectionLabels';

export interface PressingLeadersCardProps {
  players: PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
  isFastSync?: boolean;
  importCoverage?: ImportCoverage;
}

export const PressingLeadersCard: React.FC<PressingLeadersCardProps> = React.memo(
  ({ players, onSelectPlayer, isFastSync = false, importCoverage }) => {
    const isSquadView = importCoverage === 'squad_view';
    const leaderboard = useMemo(() => buildSquadPressingLeaderboard(players, 10), [players]);
    const playerById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
    const maxPer90 = leaderboard.rows[0]?.pressuresPer90 ?? 1;

    return (
      <section
        aria-label="Squad pressing leaders"
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1">
              <SectionHeading level={2} scale="section" className="text-white">
                Pressing Leaders (Per 90)
              </SectionHeading>
              <MetricInfoPopover metricId="xg_xa_pressures" />
            </div>
            <p className="type-body text-slate-400">
              {leaderboard.rows.length === 0 && isSquadView
                ? 'Squad View exports omit season match stats. Import a full .fm save to populate pressing intensity and win rates.'
                : isFastSync && leaderboard.rows.length === 0
                  ? 'Fast Sync skipped season match stats. Run Full Sync to populate pressing intensity and win rates.'
                  : leaderboard.headline}
            </p>
          </div>
          {leaderboard.teamAvgPressuresPer90 !== null && (
            <div className="flex items-center gap-1.5 shrink-0">
              <StatusBadge tone="neutral" size="sm" className="font-mono tabular-nums">
                Avg {leaderboard.teamAvgPressuresPer90.toFixed(1)}/90
              </StatusBadge>
              {leaderboard.teamAvgSuccessPct !== null && (
                <StatusBadge tone="info" size="sm" className="font-mono tabular-nums">
                  {leaderboard.teamAvgSuccessPct}% won
                </StatusBadge>
              )}
            </div>
          )}
        </div>

        {leaderboard.rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 surface-recessed p-4 text-xs text-slate-400">
            {isSquadView
              ? 'Squad View exports omit match pressing stats. Import a full .fm save in the Hub tab to rank outfielders by per-90 pressures and win percentage.'
              : isFastSync
                ? 'Pressing stats were skipped during Fast Sync to keep decoding fast. Run Full Sync to rank outfielders by per-90 pressures and win percentage.'
                : 'No competitive pressing stats decoded yet. Once outfielders log pressures in your FM27 save, their per-90 rate and win percentage will rank here.'}
          </div>
        ) : (
          <div className="space-y-1.5">
            {leaderboard.rows.map((row, idx) => {
              const widthPct = Math.max(
                8,
                Math.min(100, Math.round((row.pressuresPer90 / maxPer90) * 100)),
              );
              const fullPlayer = playerById.get(row.playerId);
              const pctBadge =
                row.pressureSuccessPct !== null ? `${row.pressureSuccessPct}% won` : MISSING_VALUE;
              const barTone =
                row.pressureSuccessPct !== null && row.pressureSuccessPct >= 40
                  ? 'bg-emerald-500'
                  : row.pressureSuccessPct !== null && row.pressureSuccessPct >= 25
                    ? 'bg-sky-500'
                    : 'bg-amber-500';

              const content = (
                <div className="w-full space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono type-meta text-slate-400 w-4 shrink-0 tabular-nums">
                        {idx + 1}.
                      </span>
                      <span className="font-semibold text-slate-100 truncate">{row.name}</span>
                      <span className="rounded-md bg-slate-800 px-1.5 py-0.25 type-meta font-mono text-slate-300 shrink-0">
                        {row.position}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 font-mono type-meta tabular-nums">
                      <span className="font-bold text-white">
                        {row.pressuresPer90.toFixed(1)}/90
                      </span>
                      <span className="type-meta text-slate-400">{pctBadge}</span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${barTone}`}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );

              if (fullPlayer && onSelectPlayer) {
                return (
                  <button
                    key={row.playerId}
                    type="button"
                    onClick={() => onSelectPlayer(fullPlayer)}
                    className="w-full min-h-[44px] rounded-lg border surface-recessed hover:border-emerald-500/40 px-3 py-2 text-left transition cursor-pointer flex items-center"
                  >
                    {content}
                  </button>
                );
              }
              return (
                <div
                  key={row.playerId}
                  className="w-full min-h-[44px] rounded-lg border surface-recessed px-3 py-2 flex items-center"
                >
                  {content}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  },
);
PressingLeadersCard.displayName = 'PressingLeadersCard';
