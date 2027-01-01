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
import { StatusBadge } from '../ui/StatusBadge';
import type { SemanticTone } from '../../design/statusTokens';
import type { PlayerRecord } from '../../types/fm27';
import {
  buildPitchZoneHeatmap,
  type PitchZoneCode,
  type PitchZoneHealth,
  type PitchZoneSummary,
} from '../../utils/mobileAnalyticsSelectors';
import { formatAge } from '../../utils/displayValue';
import { formatWeeklyWage } from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';

interface PitchZoneHeatmapProps {
  players: readonly PlayerRecord[];
  onSelectPlayer?: (player: PlayerRecord) => void;
}

const HEALTH_STYLE: Record<PitchZoneHealth, { card: string; tone: SemanticTone; label: string }> = {
  strong: {
    card: 'bg-emerald-500/20 border-emerald-500/50 border-solid text-emerald-100',
    tone: 'positive',
    label: 'Strong',
  },
  adequate: {
    card: 'bg-sky-500/15 border-sky-500/40 border-solid text-sky-100',
    tone: 'info',
    label: 'Covered',
  },
  thin: {
    card: 'bg-amber-500/20 border-amber-500/50 border-dashed text-amber-100',
    tone: 'warning',
    label: 'Thin',
  },
  gap: {
    card: 'bg-rose-500/20 border-rose-500/50 border-dotted border-2 text-rose-100',
    tone: 'critical',
    label: 'Gap',
  },
};

export const PitchZoneHeatmap: React.FC<PitchZoneHeatmapProps> = React.memo(
  ({ players, onSelectPlayer }) => {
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
      const ratingBadge = zone.topStars !== null ? `${zone.topStars.toFixed(1)}★` : '--';
      const starsSummary =
        zone.topStars !== null ? `${zone.topStars.toFixed(1)} stars` : 'no rating';
      const playerCountSummary = `${zone.count} ${zone.count === 1 ? 'player' : 'players'}`;
      return (
        <button
          key={code}
          type="button"
          onClick={() => setSelectedCode(code)}
          aria-pressed={isSelected}
          aria-label={`${zone.code} ${style.label} ${ratingBadge} · ${zone.count} (${zone.label}, ${starsSummary}, ${playerCountSummary})`}
          className={`min-h-[56px] rounded-xl border px-2 py-1.5 flex flex-col items-center justify-center transition cursor-pointer ${style.card} ${
            isSelected ? 'ring-2 ring-white/80' : 'opacity-90 hover:opacity-100'
          }`}
        >
          <span className="text-xs font-bold tracking-wide">{zone.code}</span>{' '}
          <span className="type-meta font-semibold leading-tight">{style.label}</span>{' '}
          <span className="type-meta font-mono tabular-nums">
            {ratingBadge} · {zone.count}
          </span>
        </button>
      );
    };

    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <SectionHeading level={2} scale="section" className="text-white">
              Pitch Zone Strength Heatmap
            </SectionHeading>
            <p className="type-body text-slate-400">
              Select any zone to inspect real squad cover &amp; top star rating
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge tone="positive">Strong</StatusBadge>
            <StatusBadge tone="info">Covered</StatusBadge>
            <StatusBadge tone="warning">Thin</StatusBadge>
            <StatusBadge tone="critical">Gap</StatusBadge>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {/* Vertical Football Pitch Heatmap (All 14 FM27 Tactical Zones) */}
          <div className="rounded-2xl border border-emerald-500/30 surface-recessed p-3 space-y-2">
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

          {/* Persistent text-only polite live region for selected zone announcements */}
          <div
            data-testid="pitch-zone-heatmap-status"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="sr-only"
          >
            {activeZone
              ? `${activeZone.label} (${activeZone.code}): ${HEALTH_STYLE[activeZone.health].label}, ${activeZone.count} ${activeZone.count === 1 ? 'player' : 'players'}${activeZone.avgStars !== null ? `, average ${activeZone.avgStars.toFixed(1)} stars` : ''}.`
              : ''}
          </div>

          {/* Selected Zone Drill-Down */}
          {activeZone && (
            <div className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-white">
                    {activeZone.label} ({activeZone.code})
                  </div>
                  <div className="type-meta font-mono text-slate-400">
                    {activeZone.count} player{activeZone.count === 1 ? '' : 's'}
                    {activeZone.avgStars !== null
                      ? ` · Avg ${activeZone.avgStars.toFixed(1)}★`
                      : ''}
                  </div>
                </div>
                <StatusBadge tone={HEALTH_STYLE[activeZone.health].tone} size="sm">
                  {HEALTH_STYLE[activeZone.health].label}
                </StatusBadge>
              </div>

              {activeZone.players.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No squad players currently cover {activeZone.label} in this save.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {activeZone.players.slice(0, 6).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelectPlayer?.(p)}
                      className="w-full min-h-[44px] rounded-lg border border-slate-800 bg-slate-900 hover:border-emerald-500/40 px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer transition"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">{p.name}</div>
                        <div className="type-meta font-mono text-slate-400 truncate">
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
  },
);
PitchZoneHeatmap.displayName = 'PitchZoneHeatmap';
