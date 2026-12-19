/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Interactive vertical Pitch Zone Strength Heatmap (R86, R134).
 * Colour-codes all 14 FM27 tactical zones by real squad depth & relative star rating,
 * with 1-tap drill-down into the exact players covering each zone.
 */

import React, { useMemo, useState } from 'react';
import { SectionHeading } from '../ui/SectionHeading';
import type { PlayerRecord } from '../../types/fm27';
import {
  buildPitchZoneHeatmap,
  type PitchZoneCode,
  type PitchZoneHealth,
  type PitchZoneSummary,
} from '../../utils/mobileAnalyticsSelectors';
import { formatAge, formatWeeklyWage } from '../../utils/squadViewHelpers';
import { useCurrency } from '../../context/CurrencyContext';

interface PitchZoneHeatmapProps {
  players: readonly PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

const HEALTH_STYLE: Record<PitchZoneHealth, { card: string; badge: string; label: string }> = {
  strong: {
    card: 'bg-emerald-500/20 border-emerald-500/50 text-emerald-100',
    badge: 'bg-emerald-500/25 text-emerald-300 border-emerald-500/40',
    label: 'Strong',
  },
  adequate: {
    card: 'bg-sky-500/15 border-sky-500/40 text-sky-100',
    badge: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    label: 'Covered',
  },
  thin: {
    card: 'bg-amber-500/20 border-amber-500/50 text-amber-100',
    badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    label: 'Thin',
  },
  gap: {
    card: 'bg-rose-500/20 border-rose-500/50 text-rose-100',
    badge: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    label: 'Gap',
  },
};

export const PitchZoneHeatmap: React.FC<PitchZoneHeatmapProps> = ({ players, onSelectPlayer }) => {
  const { currencySymbol } = useCurrency();
  const zones = useMemo(() => buildPitchZoneHeatmap(players), [players]);
  const zoneByCode = useMemo(() => {
    const map = new Map<PitchZoneCode, PitchZoneSummary>();
    for (const z of zones) map.set(z.code, z);
    return map;
  }, [zones]);

  const [selectedCode, setSelectedCode] = useState<PitchZoneCode>('ST');
  const activeZone = zoneByCode.get(selectedCode) ?? zones[0];

  const renderZoneButton = (code: PitchZoneCode) => {
    const zone = zoneByCode.get(code);
    if (!zone) return null;
    const style = HEALTH_STYLE[zone.health];
    const isSelected = selectedCode === code;
    return (
      <button
        key={code}
        type="button"
        onClick={() => setSelectedCode(code)}
        aria-pressed={isSelected}
        className={`min-h-[56px] rounded-xl border px-2 py-1.5 flex flex-col items-center justify-center transition cursor-pointer ${style.card} ${
          isSelected ? 'ring-2 ring-white/80' : 'opacity-90 hover:opacity-100'
        }`}
      >
        <span className="text-xs font-bold tracking-wide">{zone.code}</span>
        <span className="type-meta font-mono tabular-nums">
          {zone.topStars !== null ? `${zone.topStars.toFixed(1)}★` : '--'} · {zone.count}
        </span>
      </button>
    );
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <SectionHeading level={2} scale="section" className="text-slate-900 dark:text-white">
            Pitch Zone Strength Heatmap
          </SectionHeading>
          <p className="type-body text-slate-500 dark:text-slate-400">
            Select any zone to inspect real squad cover &amp; top star rating
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 type-meta font-semibold">
          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300">
            Strong
          </span>
          <span className="rounded-md border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-sky-300">
            Covered
          </span>
          <span className="rounded-md border border-amber-500/40 bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
            Thin
          </span>
          <span className="rounded-md border border-rose-500/40 bg-rose-500/20 px-1.5 py-0.5 text-rose-300">
            Gap
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Vertical Football Pitch Heatmap (All 14 FM27 Tactical Zones) */}
        <div className="rounded-2xl border border-emerald-500/30 bg-slate-950 p-3 space-y-2">
          <div className="grid grid-cols-3 gap-2">
            <div />
            {renderZoneButton('ST')}
            <div />
          </div>
          <div className="grid grid-cols-3 gap-2">
            {renderZoneButton('LW')}
            {renderZoneButton('AM')}
            {renderZoneButton('RW')}
          </div>
          <div className="border-t border-dashed border-emerald-500/25 pt-2 grid grid-cols-3 gap-2">
            {renderZoneButton('LM')}
            {renderZoneButton('CM')}
            {renderZoneButton('RM')}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {renderZoneButton('LWB')}
            {renderZoneButton('DM')}
            {renderZoneButton('RWB')}
          </div>
          <div className="grid grid-cols-3 gap-2">
            {renderZoneButton('LB')}
            {renderZoneButton('CB')}
            {renderZoneButton('RB')}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div />
            {renderZoneButton('GK')}
            <div />
          </div>
        </div>

        {/* Selected Zone Drill-Down */}
        {activeZone && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {activeZone.label} ({activeZone.code})
                </div>
                <div className="type-meta font-mono text-slate-500 dark:text-slate-400">
                  {activeZone.count} player{activeZone.count === 1 ? '' : 's'}
                  {activeZone.avgStars !== null ? ` · Avg ${activeZone.avgStars.toFixed(1)}★` : ''}
                </div>
              </div>
              <span
                className={`rounded-md border px-2 py-0.5 type-meta font-semibold ${HEALTH_STYLE[activeZone.health].badge}`}
              >
                {HEALTH_STYLE[activeZone.health].label}
              </span>
            </div>

            {activeZone.players.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No squad players currently cover {activeZone.label} in this save.
              </p>
            ) : (
              <div className="space-y-1.5">
                {activeZone.players.slice(0, 6).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectPlayer?.(p)}
                    className="w-full min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-500/40 px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer transition"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {p.name}
                      </div>
                      <div className="type-meta font-mono text-slate-500 dark:text-slate-400 truncate">
                        {p.position} · {formatAge(p.age)}y ·{' '}
                        {formatWeeklyWage(p.wagePw, currencySymbol)}
                      </div>
                    </div>
                    <span className="font-mono text-xs font-bold text-amber-500 shrink-0 tabular-nums">
                      {(p.ability || 0).toFixed(1)}★/{(p.potential || 0).toFixed(1)}★
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
