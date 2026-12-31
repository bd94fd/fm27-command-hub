/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unified 1-tap QuickCompareSheet (R137).
 * Backed by MobileSheetFrame + HeadToHeadPanel, supporting both:
 * 1. Squad vs Squad instant comparison (from player cards / pitch drill-down)
 * 2. Shortlist Target vs Current Starter mode (superseding CompareTargetModal)
 *
 * Strictly zero fake data and zero raw CA/PA.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { GitCompare, Sparkles } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { ActiveComparison } from '../recruitment/recruitmentTypes';
import { isScoutTargetTracked } from '../../services/fmStorage';
import { MobileSheetFrame } from '../MobileSheetFrame';
import { HeadToHeadPanel } from '../HeadToHeadPanel';
import { formatAge } from '../../utils/displayValue';
import {
  MISSING_VALUE,
  formatSignedWeeklyWageDelta,
  formatWeeklyWage,
} from '../../utils/formatting';
import { useCurrency } from '../../context/CurrencyContext';
import {
  buildHeadToHeadAnalystPrompt,
  buildHeadToHeadComparison,
} from '../../utils/headToHeadComparison';
import { resolveComparisonWagePw } from '../../utils/comparisonPlayerNormalizer';

import type { TargetVsStarterComparison } from '../../utils/recruitmentHelpers';
import { captureEvent, type AnalystPromptSourceValue } from '../../utils/telemetry';

export interface ShortlistComparisonContextCardProps {
  target: RecruitmentTarget;
  starter: PlayerRecord;
  comparison: TargetVsStarterComparison;
  shortlistAdvice?: ShortlistTargetAdvice | null;
  currencySymbol: ReturnType<typeof useCurrency>['currencySymbol'];
}

export const ShortlistComparisonContextCard: React.FC<ShortlistComparisonContextCardProps> = ({
  target,
  starter,
  comparison,
  shortlistAdvice = null,
  currencySymbol,
}) => {
  const targetWage = resolveComparisonWagePw(target) ?? 0;
  const starterWage = starter.wagePw > 0 ? starter.wagePw : 0;
  const knownBothWages = targetWage > 0 && starterWage > 0;
  const wageDelta = targetWage - starterWage;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2 text-xs">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-2">
        <div className="min-w-0 break-words rounded-lg border border-slate-800 bg-slate-900 p-3">
          <div className="type-meta text-slate-400">Age Comparison</div>
          <div className="font-mono font-bold text-white mt-0.5">
            {formatAge(target.age)} vs {formatAge(starter.age)}
          </div>
          {comparison.ageDelta === null ? (
            <div className="type-meta font-mono font-semibold text-slate-400">Age gap unknown</div>
          ) : (
            <div
              className={`type-meta font-mono font-semibold ${
                comparison.ageDelta <= 0 ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {comparison.ageDelta > 0 ? '+' : ''}
              {comparison.ageDelta} yrs
            </div>
          )}
        </div>

        <div className="min-w-0 break-words rounded-lg border border-slate-800 bg-slate-900 p-3">
          <div className="type-meta text-slate-400">Weekly Wage</div>
          <div className="font-mono font-bold text-white mt-0.5">
            {formatWeeklyWage(targetWage, currencySymbol)} vs{' '}
            {formatWeeklyWage(starterWage, currencySymbol)}
          </div>
          {knownBothWages ? (
            <div
              className={`type-meta font-mono font-semibold ${
                wageDelta <= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {formatSignedWeeklyWageDelta(wageDelta, currencySymbol, 'exact')}
            </div>
          ) : (
            <div className="type-meta font-mono font-semibold text-slate-400">Wage gap unknown</div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 p-3">
        <span className="type-meta text-slate-300">
          Playbook Archetype: <strong className="text-white">{comparison.archetype.name}</strong>
        </span>
        <span className="font-mono text-xs font-bold">
          <span className="text-emerald-300">{comparison.archetype.score}%</span>{' '}
          <span className="text-slate-500">vs</span>{' '}
          <span className="text-sky-300">{comparison.starterArchetype.score}%</span>
        </span>
      </div>

      {shortlistAdvice && (
        <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 type-meta">
            <span className="text-slate-400">Deal / Budget Gate</span>
            <span
              className={`font-mono font-semibold ${
                shortlistAdvice.budget.passesBudgetGate ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {shortlistAdvice.budget.feeLabel}
            </span>
          </div>
          <p className="text-xs text-slate-300 leading-snug">{shortlistAdvice.whyUpgradeOrHold}</p>
        </div>
      )}
    </div>
  );
};

export interface QuickCompareSquadProps {
  mode: 'squad';
  isOpen: boolean;
  onClose: () => void;
  leftPlayer: PlayerRecord | null;
  rightPlayer: PlayerRecord | null;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  zIndexClass?: string;
}

export interface QuickCompareShortlistProps {
  mode: 'shortlist';
  isOpen: boolean;
  onClose: () => void;
  activeComparison: ActiveComparison | null;
  shortlistAdvice?: ShortlistTargetAdvice | null;
  trackedTargets?: RecruitmentTarget[];
  onOpenTargetCard?: (target: RecruitmentTarget) => void;
  onToggleTrack?: (target: RecruitmentTarget) => void;
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  zIndexClass?: string;
  headerSubtitle?: string;
  ariaLabel?: string;
  incumbentLabel?: string;
}

export type QuickCompareSheetProps = QuickCompareSquadProps | QuickCompareShortlistProps;

export const QuickCompareSheet: React.FC<QuickCompareSheetProps> = (props) => {
  const { isOpen, onClose, onAskAnalyst } = props;
  const { currencySymbol } = useCurrency();

  const h2hModel = useMemo(() => {
    if (props.mode === 'squad') {
      if (!props.leftPlayer || !props.rightPlayer) return null;
      return buildHeadToHeadComparison(props.leftPlayer, props.rightPlayer);
    }
    if (!props.activeComparison?.starter) return null;
    // Target on left (emerald) vs Current Starter on right (sky) for consistent visual framing
    return buildHeadToHeadComparison(props.activeComparison.target, props.activeComparison.starter);
  }, [props]);

  const canRenderSheet =
    isOpen &&
    (props.mode === 'squad'
      ? Boolean(props.leftPlayer && props.rightPlayer && h2hModel)
      : Boolean(props.activeComparison));
  const sheetPlayerCount = props.mode === 'squad' ? 2 : props.activeComparison?.starter ? 2 : 1;
  const sheetSurface = props.mode === 'squad' ? 'quick_compare_squad' : 'quick_compare_shortlist';
  const wasSheetOpenRef = useRef(false);

  useEffect(() => {
    if (canRenderSheet && !wasSheetOpenRef.current) {
      captureEvent('compare_sheet_opened', {
        surface: sheetSurface,
        player_count: sheetPlayerCount,
      });
    }
    wasSheetOpenRef.current = canRenderSheet;
  }, [canRenderSheet, sheetSurface, sheetPlayerCount]);

  if (!isOpen) return null;

  if (props.mode === 'squad') {
    if (!props.leftPlayer || !props.rightPlayer || !h2hModel) return null;

    const handleAskAnalyst = () => {
      if (!onAskAnalyst) return;
      const prompt = buildHeadToHeadAnalystPrompt(h2hModel);
      captureEvent('compare_analyst_handoff', {
        surface: 'quick_compare_squad',
        player_count: 2,
      });
      onClose();
      onAskAnalyst(prompt, 'quick_compare');
    };

    return (
      <MobileSheetFrame
        isOpen={isOpen}
        onClose={onClose}
        ariaLabel={`Compare ${props.leftPlayer.name} versus ${props.rightPlayer.name}`}
        closeAriaLabel="Close comparison"
        maxWidthClass="sm:max-w-2xl"
        zIndexClass={props.zIndexClass}
        bodyClassName="p-4 sm:p-5 space-y-4"
        header={
          <div className="min-w-0">
            <div className="type-label text-emerald-400 flex items-center gap-1.5">
              <GitCompare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              Head-to-Head Compare
            </div>
            <h3 className="text-base font-bold text-white mt-0.5 break-words">
              <span className="text-emerald-300">{props.leftPlayer.name}</span>{' '}
              <span className="text-slate-500">vs</span>{' '}
              <span className="text-sky-300">{props.rightPlayer.name}</span>
            </h3>
          </div>
        }
        footer={
          onAskAnalyst ? (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleAskAnalyst}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 px-4 text-xs font-semibold text-emerald-200 transition cursor-pointer"
              >
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                Ask Analyst Who Should Start
              </button>
            </div>
          ) : undefined
        }
      >
        {/* Compact Sticky VS Header */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-2">
          <div className="rounded-xl border border-emerald-500/35 bg-slate-900 p-2.5 min-w-0">
            <div className="text-xs font-bold text-emerald-300 truncate">{h2hModel.left.name}</div>
            <div className="mt-0.5 type-meta font-mono text-slate-300">
              {h2hModel.left.position} · {h2hModel.left.age ?? MISSING_VALUE}y ·{' '}
              {h2hModel.left.starsLabel} · {h2hModel.left.wageLabel}
            </div>
          </div>
          <div className="rounded-xl border border-sky-500/35 bg-slate-900 p-2.5 min-w-0">
            <div className="text-xs font-bold text-sky-300 truncate">{h2hModel.right.name}</div>
            <div className="mt-0.5 type-meta font-mono text-slate-300">
              {h2hModel.right.position} · {h2hModel.right.age ?? MISSING_VALUE}y ·{' '}
              {h2hModel.right.starsLabel} · {h2hModel.right.wageLabel}
            </div>
          </div>
        </div>

        <HeadToHeadPanel model={h2hModel} hideSnapshotCards />
      </MobileSheetFrame>
    );
  }

  // Shortlist Target vs Current Starter mode
  const {
    activeComparison,
    shortlistAdvice = null,
    trackedTargets = [],
    onOpenTargetCard,
    onToggleTrack,
    zIndexClass,
    headerSubtitle = '1-Tap Compare vs Current Senior Starter',
    ariaLabel,
    incumbentLabel = 'Current Starter',
  } = props;

  if (!activeComparison) return null;

  const handleAskAnalyst = () => {
    if (!onAskAnalyst || !h2hModel) return;
    const prompt = buildHeadToHeadAnalystPrompt(h2hModel);
    captureEvent('compare_analyst_handoff', {
      surface: 'quick_compare_shortlist',
      player_count: 2,
    });
    onClose();
    onAskAnalyst(prompt, 'quick_compare');
  };

  const targetWage = resolveComparisonWagePw(activeComparison.target) ?? 0;
  const starterWage =
    activeComparison.starter && activeComparison.starter.wagePw > 0
      ? activeComparison.starter.wagePw
      : 0;

  return (
    <MobileSheetFrame
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel={
        ariaLabel ?? `Compare ${activeComparison.target.name} against current senior starter`
      }
      closeAriaLabel="Close comparison"
      maxWidthClass="sm:max-w-2xl"
      zIndexClass={zIndexClass}
      bodyClassName="p-4 sm:p-5 space-y-4"
      header={
        <div className="min-w-0">
          <div className="type-label text-sky-400 flex items-center gap-1.5">
            <GitCompare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            {headerSubtitle}
          </div>
          <h3 className="text-base font-bold text-white mt-0.5 break-words">
            <span className="text-emerald-300">{activeComparison.target.name}</span>{' '}
            <span className="text-slate-500">vs</span>{' '}
            <span className="text-sky-300">
              {activeComparison.starter ? activeComparison.starter.name : 'No Senior Starter'}
            </span>
          </h3>
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onAskAnalyst && h2hModel && (
            <button
              type="button"
              onClick={handleAskAnalyst}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 px-4 text-xs font-semibold text-sky-200 transition cursor-pointer"
            >
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              Ask Analyst
            </button>
          )}
          {onOpenTargetCard && (
            <button
              type="button"
              onClick={() => {
                const target = activeComparison.target;
                onClose();
                onOpenTargetCard(target);
              }}
              className="min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 text-xs font-semibold text-slate-200 transition cursor-pointer"
            >
              Open Full Card
            </button>
          )}
          {onToggleTrack && (
            <button
              type="button"
              onClick={() => onToggleTrack(activeComparison.target)}
              className="min-h-[44px] rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 px-4 text-xs font-semibold text-emerald-200 transition cursor-pointer"
            >
              {isScoutTargetTracked(trackedTargets, activeComparison.target)
                ? '✓ Tracked'
                : '+ Track'}
            </button>
          )}
        </div>
      }
    >
      {!activeComparison.comparison || !activeComparison.starter || !h2hModel ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
          No senior starter found in the squad for{' '}
          <strong>{activeComparison.target.primaryPosition}</strong> to compare against yet.
        </div>
      ) : (
        <>
          {/* Compact 2-Column VS Summary Header */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-2">
            <div className="rounded-xl border border-emerald-500/35 bg-slate-900 p-2.5 min-w-0">
              <div className="type-label text-emerald-400">Target</div>
              <div className="text-xs font-bold text-emerald-200 truncate">
                {activeComparison.target.name}
              </div>
              <div className="mt-0.5 type-meta font-mono text-slate-300">
                {activeComparison.target.primaryPosition} · {formatAge(activeComparison.target.age)}{' '}
                · {formatWeeklyWage(targetWage, currencySymbol)}
              </div>
            </div>
            <div className="rounded-xl border border-sky-500/35 bg-slate-900 p-2.5 min-w-0">
              <div className="type-label text-sky-400">{incumbentLabel}</div>
              <div className="text-xs font-bold text-sky-200 truncate">
                {activeComparison.starter.name}
              </div>
              <div className="mt-0.5 type-meta font-mono text-slate-300">
                {activeComparison.starter.position} · {formatAge(activeComparison.starter.age)} ·{' '}
                {formatWeeklyWage(starterWage, currencySymbol)}
              </div>
            </div>
          </div>

          {/* Deal, Budget Gate & Contract Delta Strip */}
          <ShortlistComparisonContextCard
            target={activeComparison.target}
            starter={activeComparison.starter}
            comparison={activeComparison.comparison}
            shortlistAdvice={shortlistAdvice}
            currencySymbol={currencySymbol}
          />

          {/* Unified Head-to-Head Verdict, Edge Chips & Role Fit Bars */}
          <HeadToHeadPanel model={h2hModel} hideSnapshotCards />

          {/* 6-Axis Attribute Deltas */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
            {activeComparison.comparison.radarAxes.map((ax) => (
              <div
                key={ax.label}
                className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs font-mono"
              >
                <span className="text-slate-300 font-semibold">{ax.label}</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-emerald-300 font-bold">{ax.targetVal}</span>
                  <span className="text-slate-500">/</span>
                  <span className="text-sky-300">{ax.starterVal}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 type-meta font-bold ${
                      ax.delta > 0
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : ax.delta < 0
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {ax.delta > 0 ? `+${ax.delta}` : ax.delta}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </MobileSheetFrame>
  );
};
