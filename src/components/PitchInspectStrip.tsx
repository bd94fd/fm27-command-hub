/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useId, useState } from 'react';
import {
  SlidersHorizontal,
  Shield,
  AlertTriangle,
  ArrowLeftRight,
  UserRound,
  Users,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { computeDurabilityProfile, type SolvedSlot } from '../utils/bestXiSolver';
import {
  getRestDefenseRoleExplanation,
  type RestDefenseSlotNode,
} from '../utils/restDefenseEngine';
import { StatusBadge } from './ui/StatusBadge';

interface PitchInspectStripProps {
  slot: SolvedSlot | undefined;
  restNode: RestDefenseSlotNode | undefined;
  coverCount?: number;
  transitionShiftLabel?: string;
  opposingLaneLabel?: string;
  hasCustomRoleWeights?: boolean;
  onViewCard?: () => void;
  onOpenCover?: () => void;
  onJumpToEditor?: () => void;
  onOpenRoleWeights?: () => void;
}

/**
 * Docked Tap-to-Inspect IP/OOP strip positioned immediately below the pitch.
 * Renders a compact collapsible summary bar on mobile (< lg) so the Matchday
 * Bench rail stays immediately reachable below the pitch, while expanding full
 * durability, IP/OOP role cards, Rest Defence explanation, warnings, View Card,
 * and Cover actions on tap (and staying expanded by default on lg+ desktop).
 */
export const PitchInspectStrip: React.NamedExoticComponent<PitchInspectStripProps> = React.memo(
  function PitchInspectStrip({
    slot,
    restNode,
    coverCount = 0,
    transitionShiftLabel,
    opposingLaneLabel,
    hasCustomRoleWeights = false,
    onViewCard,
    onOpenCover,
    onJumpToEditor,
    onOpenRoleWeights,
  }) {
    const [isMobileExpanded, setIsMobileExpanded] = useState(false);
    const detailsId = useId();

    if (!slot) return null;

    const player = slot.player;
    const dur = player ? computeDurabilityProfile(player) : null;
    const hasWarning = slot.warnings.length > 0 || !slot.isNaturalPosition;

    const fitToneClass =
      slot.combinedFitPct >= 80
        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
        : slot.combinedFitPct >= 65
          ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
          : 'bg-amber-500/15 border-amber-500/40 text-amber-300';

    const restToneClass =
      restNode?.category === 'BASE_ANCHOR'
        ? 'border-emerald-500/35 bg-emerald-950/35 text-emerald-200'
        : restNode?.category === 'TRANSITION_SHUTTLE'
          ? 'border-sky-500/35 bg-sky-950/35 text-sky-200'
          : restNode?.category === 'ATTACKING_OUTLET'
            ? 'border-amber-500/35 bg-amber-950/35 text-amber-200'
            : 'border-slate-700 bg-slate-900/70 text-slate-300';

    const durToneClass =
      dur?.label === 'Ironman'
        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
        : dur?.label === 'Durable'
          ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
          : dur?.label === 'Manage Load' || dur?.label === 'Low Sharpness'
            ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
            : dur?.label === 'Unrated'
              ? 'bg-slate-800 border-slate-700 text-slate-300'
              : 'bg-rose-500/15 border-rose-500/35 text-rose-300';

    return (
      <div
        data-testid="pitch-inspect-strip"
        className={`lg:hidden rounded-xl border border-emerald-500/35 bg-slate-950/85 p-2.5 ${
          isMobileExpanded ? 'space-y-2.5' : 'space-y-0'
        }`}
      >
        {/* Compact Mobile Summary Bar (< lg) */}
        <div className="flex lg:hidden flex-col gap-1.5">
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 type-meta font-mono font-bold text-emerald-300 shrink-0 whitespace-nowrap">
                {slot.label}
              </span>
              <span
                title={player ? player.name : 'Unassigned Slot'}
                className="text-xs font-bold text-white truncate"
              >
                {player ? player.name : 'Unassigned Slot'}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {hasCustomRoleWeights && <StatusBadge tone="warning">Custom</StatusBadge>}
              {player && (
                <span
                  className={`rounded-md px-1.5 py-0.5 font-mono type-meta font-bold tabular-nums border shrink-0 whitespace-nowrap ${fitToneClass}`}
                >
                  {slot.combinedFitPct}% Fit
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 min-w-0">
            <p
              title={`IP: ${slot.ipRole} · OOP: ${slot.oopRole}`}
              className="text-xs text-slate-400 truncate min-w-0 flex-1"
            >
              IP: {slot.ipRole} · OOP: {slot.oopRole}
            </p>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsMobileExpanded((prev) => !prev)}
                aria-expanded={isMobileExpanded}
                aria-controls={detailsId}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 min-h-[44px] text-xs font-semibold text-slate-200 transition cursor-pointer whitespace-nowrap"
              >
                <span>{isMobileExpanded ? 'Hide' : 'Details'}</span>
                {isMobileExpanded ? (
                  <ChevronUp aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
              {onJumpToEditor && (
                <button
                  type="button"
                  onClick={onJumpToEditor}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-950/60 hover:bg-emerald-900/60 px-2.5 min-h-[44px] text-xs font-semibold text-emerald-300 transition cursor-pointer whitespace-nowrap"
                >
                  <SlidersHorizontal
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                  />
                  <span>Edit Role</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Desktop Top Identity Row (lg+) */}
        <div className="hidden lg:flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 type-meta font-mono font-bold text-emerald-300 whitespace-nowrap">
                {slot.label}
              </span>
              <span
                title={player ? player.name : 'Unassigned Slot'}
                className="text-sm font-bold text-white truncate"
              >
                {player ? player.name : 'Unassigned Slot'}
              </span>
              {player && (
                <span className="font-mono type-meta font-bold text-amber-400 tabular-nums shrink-0 whitespace-nowrap">
                  {(player.ability || 0).toFixed(1)}★
                  <span className="text-slate-500 font-normal">
                    /{(player.potential || 0).toFixed(1)}★
                  </span>
                </span>
              )}
            </div>

            {player && dur && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 type-meta">
                <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono type-meta text-slate-300 whitespace-nowrap">
                  {player.position}
                </span>
                <span
                  className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold whitespace-nowrap ${durToneClass}`}
                >
                  {dur.label} · Sta {dur.stamina ?? '--'} / NF {dur.naturalFitness ?? '--'}
                </span>
                {dur.sharpness !== null && (
                  <span className="font-mono type-meta text-slate-400 whitespace-nowrap">
                    Sharp {dur.sharpness}%
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            {player && (
              <span
                className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold tabular-nums border ${fitToneClass}`}
              >
                {slot.combinedFitPct}% Fit
              </span>
            )}
          </div>
        </div>

        {/* Collapsible Detail Body (collapsed on < lg by default, always expanded on lg+) */}
        <div
          id={detailsId}
          className={`${isMobileExpanded ? 'block' : 'hidden lg:block'} space-y-2.5`}
        >
          {/* Mobile Expanded Durability & Star Rating Tags */}
          {player && dur && (
            <div className="lg:hidden flex flex-wrap items-center gap-1.5 type-meta pt-1 border-t border-slate-800/80">
              <span className="font-mono type-meta font-bold text-amber-400 tabular-nums shrink-0 whitespace-nowrap">
                {(player.ability || 0).toFixed(1)}★
                <span className="text-slate-500 font-normal">
                  /{(player.potential || 0).toFixed(1)}★
                </span>
              </span>
              <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono type-meta text-slate-300 whitespace-nowrap">
                {player.position}
              </span>
              <span
                className={`rounded-md border px-1.5 py-0.5 type-meta font-semibold whitespace-nowrap ${durToneClass}`}
              >
                {dur.label} · Sta {dur.stamina ?? '--'} / NF {dur.naturalFitness ?? '--'}
              </span>
              {dur.sharpness !== null && (
                <span className="font-mono type-meta text-slate-400 whitespace-nowrap">
                  Sharp {dur.sharpness}%
                </span>
              )}
            </div>
          )}

          {/* Dual-Phase IP & OOP Role Grid */}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-2.5 py-1.5 min-w-0">
              <div className="flex items-center justify-between gap-1 type-label font-mono text-emerald-400">
                <span>In Possession</span>
                {player && <span className="font-bold tabular-nums">{slot.ipFitPct}%</span>}
              </div>
              <div className="mt-0.5 text-xs font-semibold text-white leading-snug break-words">
                {slot.ipRole}
              </div>
            </div>

            <div className="rounded-lg border border-sky-500/30 bg-sky-950/20 px-2.5 py-1.5 min-w-0">
              <div className="flex items-center justify-between gap-1 type-label font-mono text-sky-400">
                <span>Out of Poss.</span>
                {player && <span className="font-bold tabular-nums">{slot.oopFitPct}%</span>}
              </div>
              <div className="mt-0.5 text-xs font-semibold text-white leading-snug break-words">
                {slot.oopRole}
              </div>
            </div>
          </div>

          {/* Transition & Matchup Summary */}
          {(transitionShiftLabel || opposingLaneLabel) && (
            <div className="rounded-lg border border-sky-500/35 bg-slate-900 px-3 py-2 space-y-1 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-sky-300">
                <ArrowLeftRight aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>Transition &amp; Matchup</span>
              </div>
              {transitionShiftLabel && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Shift</span>
                  <span className="font-mono font-semibold text-slate-100">
                    {transitionShiftLabel}
                  </span>
                </div>
              )}
              {opposingLaneLabel && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">Opposing Lane</span>
                  <span className="font-mono font-semibold text-rose-300 text-right">
                    {opposingLaneLabel}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Plain-English Rest Defence Job */}
          {restNode && (
            <div
              className={`rounded-lg border px-2.5 py-1.5 type-meta leading-snug ${restToneClass}`}
            >
              <div className="flex items-center gap-1.5 font-bold">
                <Shield className="w-3 h-3 shrink-0" />
                <span>{restNode.categoryLabel.replace('Rest-Defense', 'Rest Defence')}</span>
              </div>
              <p className="mt-0.5 opacity-90">
                {getRestDefenseRoleExplanation(restNode.categoryLabel, restNode.category)}
              </p>
            </div>
          )}

          {/* Natural Position / Warning Callout */}
          {hasWarning && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 type-meta text-amber-200 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>
                {slot.warnings.length > 0
                  ? slot.warnings.join(' · ')
                  : 'Out-of-position assignment — tap a natural sub from the bench rail below to strengthen this slot.'}
              </span>
            </div>
          )}

          {/* 1-Tap Drill-Down Actions (View Card, Position Cover, & Role Weights) */}
          {(onViewCard || onOpenCover || onOpenRoleWeights) && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              {player && onViewCard && (
                <button
                  type="button"
                  onClick={onViewCard}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 text-xs font-semibold text-slate-100 transition cursor-pointer"
                >
                  <UserRound aria-hidden="true" className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>View Card</span>
                </button>
              )}
              {onOpenCover && (
                <button
                  type="button"
                  onClick={onOpenCover}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 text-xs font-semibold text-sky-200 transition cursor-pointer ${
                    !player || !onViewCard ? 'col-span-2' : ''
                  }`}
                >
                  <Users aria-hidden="true" className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span>Cover ({coverCount})</span>
                </button>
              )}
              {onOpenRoleWeights && (
                <button
                  type="button"
                  onClick={onOpenRoleWeights}
                  className="col-span-2 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 px-3 text-xs font-semibold text-amber-200 transition cursor-pointer"
                >
                  <SlidersHorizontal
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-amber-300 shrink-0"
                  />
                  <span>{hasCustomRoleWeights ? 'Edit Custom Role Weights' : 'Role Weights'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  },
);
