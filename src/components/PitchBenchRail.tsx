/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ArrowLeftRight, Users } from 'lucide-react';
import { evaluatePlayerForSlot, type SolvedSlot } from '../utils/bestXiSolver';
import { formatMobileSurname, type BenchRailEntry } from '../utils/mobilePitchLayout';
import type { SemanticTone } from '../design/statusTokens';
import { StatusBadge } from './ui/StatusBadge';

interface PitchBenchRailProps {
  benchEntries: BenchRailEntry[];
  selectedSlot: SolvedSlot | undefined;
  readOnly?: boolean;
  onAssignToSelectedSlot: (playerId: string) => void;
}

/**
 * Swipeable 2-row matchday bench rail below the pitch.
 * Shows live slot fit % for the currently inspected pitch slot and lets Bobby
 * sub any bench player straight into that slot with a single tap.
 */
export const PitchBenchRail: React.NamedExoticComponent<PitchBenchRailProps> = React.memo(
  function PitchBenchRail({
    benchEntries,
    selectedSlot,
    readOnly = false,
    onAssignToSelectedSlot,
  }) {
    if (benchEntries.length === 0) return null;

    return (
      <div
        data-testid="pitch-bench-rail"
        className="rounded-xl border border-slate-800 surface-recessed p-3 space-y-2"
      >
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-1.5 text-micro font-bold text-slate-200 min-w-0">
            <Users className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">Matchday Bench ({benchEntries.length})</span>
            {selectedSlot && !readOnly && (
              <span className="hidden xs:inline text-2xs font-normal text-slate-400 truncate">
                · Select to sub into {selectedSlot.label}
              </span>
            )}
          </div>
          {benchEntries.length > 4 && (
            <span className="text-2xs font-mono text-slate-400 shrink-0 md:hidden">← Swipe →</span>
          )}
        </div>

        {/* 2-row horizontal swipeable bench rail on mobile; compact multi-column grid on desktop */}
        <div className="grid grid-rows-2 grid-flow-col auto-cols-[minmax(min(9.5rem,100%),1fr)] sm:grid-rows-none sm:grid-flow-row sm:grid-cols-3 gap-1.5 overflow-x-auto sm:overflow-visible snap-x snap-mandatory pb-1 sm:pb-0 -mx-0.5 px-0.5">
          {benchEntries.map((entry) => {
            const p = entry.player;
            const fit = selectedSlot
              ? evaluatePlayerForSlot(
                  p,
                  selectedSlot.positionGroup,
                  selectedSlot.ipRole,
                  selectedSlot.oopRole,
                  selectedSlot.flank,
                )
              : null;
            const isNaturalFit = Boolean(fit?.isNaturalPosition);
            const fitPct = fit?.combinedFitPct ?? 0;

            const fitBadgeTone: SemanticTone = isNaturalFit
              ? fitPct >= 75
                ? 'positive'
                : 'info'
              : 'neutral';

            return (
              <button
                key={p.id}
                type="button"
                disabled={readOnly || !selectedSlot}
                onClick={() => onAssignToSelectedSlot(p.id)}
                title={
                  readOnly
                    ? `${p.name} (${p.position}) — Switch to Best XI or Saved Tactic to swap players`
                    : selectedSlot
                      ? `Select to put ${p.name} (${p.position}) into ${selectedSlot.label} (${fitPct}% fit)`
                      : `${p.name} (${p.position})`
                }
                className={`snap-start min-h-[54px] min-w-0 rounded-lg border px-3 py-1.5 text-left transition flex flex-col justify-between gap-1 ${
                  readOnly
                    ? 'border-slate-800 bg-slate-900/70 opacity-75 cursor-default'
                    : isNaturalFit
                      ? 'border-emerald-500/30 bg-slate-900/95 hover:border-emerald-400/70 active:scale-[0.98] cursor-pointer'
                      : 'border-slate-800 bg-slate-900/70 hover:border-slate-600 active:scale-[0.98] cursor-pointer'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <span className="min-w-0 text-xs font-bold text-slate-100 truncate">
                    {formatMobileSurname(p.name)}
                  </span>
                  {selectedSlot && (
                    <StatusBadge
                      tone={fitBadgeTone}
                      wrap={false}
                      icon={
                        !readOnly ? (
                          <ArrowLeftRight className="w-2.5 h-2.5 opacity-80" />
                        ) : undefined
                      }
                      className="shrink-0 font-mono tabular-nums"
                    >
                      {fitPct}%
                    </StatusBadge>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1 text-2xs font-mono min-w-0">
                  <div className="flex flex-wrap items-center gap-1 min-w-0">
                    <span
                      title={p.position}
                      className="rounded-md bg-slate-800 px-1 py-0.5 text-slate-300 truncate max-w-20 sm:max-w-none"
                    >
                      {p.position}
                    </span>
                    <span className="text-amber-400 font-semibold tabular-nums shrink-0 whitespace-nowrap">
                      {(p.ability || 0).toFixed(1)}★
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
                    {entry.cupBanOnly && (
                      <StatusBadge
                        tone="warning"
                        wrap={false}
                        className="type-pitch-chip px-1 py-0"
                      >
                        CUP
                      </StatusBadge>
                    )}
                    <span className="text-slate-400 tabular-nums">Sta {entry.stamina ?? '--'}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  },
);
