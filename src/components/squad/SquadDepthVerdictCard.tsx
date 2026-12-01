/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import type { PlayerRecord } from '../../types/fm27';
import {
  buildThreeTierSquadDepth,
  type DepthTierSlot,
  type DepthTierVerdict,
} from '../../utils/tacticalPlayAndDepth';
import { MetricInfoPopover } from '../MetricInfoPopover';

export interface SquadDepthVerdictCardProps {
  players: PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

function verdictBadgeClass(verdict: DepthTierVerdict): string {
  if (verdict === 'strong') {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  if (verdict === 'no_youth') {
    return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
  }
  if (verdict === 'thin_backup') {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  }
  return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
}

export const SquadDepthVerdictCard: React.FC<SquadDepthVerdictCardProps> = ({
  players,
  onSelectPlayer,
}) => {
  const depth = useMemo(() => buildThreeTierSquadDepth(players), [players]);
  const playerById = useMemo(
    () => new Map(players.map((p) => [p.id, p])),
    [players],
  );

  const renderSlot = (slot: DepthTierSlot | null, tierLabel: string, fallback: string) => {
    if (!slot) {
      return (
        <div className="rounded-md border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-micro text-slate-400 flex items-center justify-between gap-2 sm:block">
          <div className="text-2xs uppercase text-slate-500 shrink-0">{tierLabel}</div>
          <div className="sm:mt-0.5">{fallback}</div>
        </div>
      );
    }
    const fullPlayer = playerById.get(slot.playerId);
    const stars =
      tierLabel === 'Development'
        ? `${slot.age}y · ${slot.potential.toFixed(1)}★ pot`
        : `${slot.ability.toFixed(1)}★ · ${slot.age}y`;
    return (
      <button
        type="button"
        onClick={() => fullPlayer && onSelectPlayer?.(fullPlayer)}
        className="w-full text-left min-h-[40px] sm:min-h-[44px] rounded-md border border-slate-800 bg-slate-950/60 hover:border-emerald-500/40 px-2.5 py-1.5 transition cursor-pointer flex items-center justify-between gap-2 sm:block"
      >
        <div className="min-w-0 flex items-center gap-2 sm:block">
          <span className="text-2xs uppercase text-slate-400 shrink-0 sm:block">
            {tierLabel}
          </span>
          <span className="sm:mt-0.5 text-xs font-semibold text-slate-100 truncate sm:block">
            {slot.name}
          </span>
        </div>
        <div className="text-2xs font-mono text-emerald-300 whitespace-nowrap shrink-0 tabular-nums">
          {stars}
        </div>
      </button>
    );
  };

  return (
    <section
      aria-label="3-tier squad depth verdicts"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-1">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">
              3-Tier Squad Depth Verdicts
            </h3>
            <MetricInfoPopover metricId="three_tier_depth" />
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            {depth.headline}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-2xs font-semibold">
          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
            {depth.strongCount} Strong
          </span>
          <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-amber-300">
            {depth.thinCount} Thin
          </span>
          <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-rose-300">
            {depth.gapCount} Gaps
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {depth.rows.map((row) => (
          <div
            key={row.code}
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="rounded-md bg-slate-950/60 border border-slate-800 px-1.5 py-0.5 font-mono text-2xs font-bold text-slate-200">
                  {row.code}
                </span>
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {row.label}
                </span>
              </div>
              <span
                className={`rounded-md border px-2 py-0.5 text-2xs font-semibold shrink-0 ${verdictBadgeClass(
                  row.verdict,
                )}`}
              >
                {row.verdictLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {renderSlot(row.firstChoice, '1st Choice', 'Missing')}
              {renderSlot(row.backup, 'Backup', 'None')}
              {renderSlot(row.development, 'Development', 'No U22')}
            </div>

            <p className="text-micro text-slate-600 dark:text-slate-400">
              {row.explanation}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
};
