/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { getCountAwareTone, type SemanticTone } from '../../design/statusTokens';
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

function verdictBadgeTone(verdict: DepthTierVerdict): SemanticTone {
  if (verdict === 'strong') return 'positive';
  if (verdict === 'no_youth') return 'info';
  if (verdict === 'thin_backup') return 'warning';
  return 'critical';
}

export const SquadDepthVerdictCard: React.FC<SquadDepthVerdictCardProps> = React.memo(
  ({ players, onSelectPlayer }) => {
    const depth = useMemo(() => buildThreeTierSquadDepth(players), [players]);
    const playerById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

    const renderSlot = (slot: DepthTierSlot | null, tierLabel: string, fallback: string) => {
      if (!slot) {
        return (
          <div className="min-h-[44px] rounded-md border border-slate-800 surface-recessed px-3 py-2 type-meta text-slate-400 flex items-center justify-between gap-2 sm:block">
            <div className="type-label uppercase text-slate-500 shrink-0">{tierLabel}</div>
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
          className="w-full text-left min-h-[44px] rounded-md border border-slate-800 surface-recessed hover:border-emerald-500/40 px-3 py-2 transition cursor-pointer flex items-center justify-between gap-2 sm:block"
        >
          <div className="min-w-0 flex items-center gap-2 sm:block">
            <span className="type-label uppercase text-slate-400 shrink-0 sm:block">
              {tierLabel}
            </span>
            <span className="sm:mt-0.5 text-xs sm:text-sm font-semibold text-slate-100 truncate sm:block">
              {slot.name}
            </span>
          </div>
          <div className="type-meta font-mono text-emerald-300 whitespace-nowrap shrink-0 tabular-nums">
            {stars}
          </div>
        </button>
      );
    };

    return (
      <section
        aria-label="3-tier squad depth verdicts"
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1">
              <SectionHeading level={2} scale="section" className="text-white">
                3-Tier Squad Depth Verdicts
              </SectionHeading>
              <MetricInfoPopover metricId="three_tier_depth" />
            </div>
            <p className="text-xs text-slate-300 mt-0.5">{depth.headline}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge tone={getCountAwareTone(depth.strongCount, 'positive')} size="sm">
              {depth.strongCount} Strong
            </StatusBadge>
            <StatusBadge tone={getCountAwareTone(depth.thinCount, 'warning')} size="sm">
              {depth.thinCount} Thin
            </StatusBadge>
            <StatusBadge tone={getCountAwareTone(depth.gapCount, 'critical')} size="sm">
              {depth.gapCount} Gaps
            </StatusBadge>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {depth.rows.map((row) => (
            <div
              key={row.code}
              className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="rounded-md surface-recessed border border-slate-800 px-1.5 py-0.5 font-mono type-meta font-bold text-slate-200">
                    {row.code}
                  </span>
                  <span className="heading-card text-slate-100 truncate">{row.label}</span>
                </div>
                <StatusBadge
                  tone={verdictBadgeTone(row.verdict)}
                  size="sm"
                  wrap={false}
                  className="shrink-0"
                >
                  {row.verdictLabel}
                </StatusBadge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                {renderSlot(row.firstChoice, '1st Choice', 'Missing')}
                {renderSlot(row.backup, 'Backup', 'None')}
                {renderSlot(row.development, 'Development', 'No U22')}
              </div>

              <p className="type-body text-slate-400">{row.explanation}</p>
            </div>
          ))}
        </div>
      </section>
    );
  },
);
SquadDepthVerdictCard.displayName = 'SquadDepthVerdictCard';
