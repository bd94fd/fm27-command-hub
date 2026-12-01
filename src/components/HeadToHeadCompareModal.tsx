/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Mobile-first Head-to-Head 2-Player Visual Comparison overlay (R117).
 * Built on MobileSheetFrame with automatic "Who has the edge" callouts
 * and a 1-tap AI Analyst handoff.
 */

import React, { useMemo } from 'react';
import { GitCompare, Sparkles } from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  buildHeadToHeadAnalystPrompt,
  buildHeadToHeadComparison,
  type HeadToHeadMetricRow,
} from '../utils/headToHeadComparison';
import { MobileSheetFrame } from './MobileSheetFrame';

export interface HeadToHeadCompareModalProps {
  isOpen: boolean;
  leftPlayer: PlayerRecord | null;
  rightPlayer: PlayerRecord | RecruitmentTarget | null;
  onClose: () => void;
  onAskAnalyst?: (prompt: string) => void;
}

const MetricBarRow: React.FC<{ row: HeadToHeadMetricRow }> = ({ row }) => {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-2xs">
        <span
          className={`font-mono tabular-nums font-semibold ${
            row.edge === 'left' ? 'text-emerald-300' : 'text-slate-300'
          }`}
        >
          {row.leftFormatted}
        </span>
        <span className="text-slate-400 text-center truncate">{row.label}</span>
        <span
          className={`font-mono tabular-nums font-semibold ${
            row.edge === 'right' ? 'text-sky-300' : 'text-slate-300'
          }`}
        >
          {row.rightFormatted}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 items-center">
        <div className="h-2 rounded-full bg-slate-800 overflow-hidden flex justify-end">
          <div
            className={`h-full rounded-full ${
              row.edge === 'left' ? 'bg-emerald-400' : 'bg-emerald-500/60'
            }`}
            style={{ width: `${row.leftBarPct}%` }}
          />
        </div>
        <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
          <div
            className={`h-full rounded-full ${
              row.edge === 'right' ? 'bg-sky-400' : 'bg-sky-500/60'
            }`}
            style={{ width: `${row.rightBarPct}%` }}
          />
        </div>
      </div>
    </div>
  );
};

export const HeadToHeadCompareModal: React.FC<HeadToHeadCompareModalProps> = ({
  isOpen,
  leftPlayer,
  rightPlayer,
  onClose,
  onAskAnalyst,
}) => {
  const model = useMemo(() => {
    if (!leftPlayer || !rightPlayer) return null;
    return buildHeadToHeadComparison(leftPlayer, rightPlayer);
  }, [leftPlayer, rightPlayer]);

  if (!isOpen || !model) return null;

  const handleAskAnalyst = () => {
    if (!onAskAnalyst) return;
    const prompt = buildHeadToHeadAnalystPrompt(model);
    onClose();
    onAskAnalyst(prompt);
  };

  return (
    <MobileSheetFrame
      isOpen={isOpen}
      onClose={onClose}
      ariaLabel={`Head-to-head comparison: ${model.left.name} versus ${model.right.name}`}
      closeAriaLabel="Close head-to-head comparison"
      maxWidthClass="sm:max-w-2xl"
      bodyClassName="p-4 sm:p-5 space-y-4"
      header={
        <div className="min-w-0">
          <div className="text-micro font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
            <GitCompare className="h-3.5 w-3.5 shrink-0" />
            Head-to-Head Comparison
          </div>
          <h3 className="text-base font-bold text-white mt-0.5 break-words">
            <span className="text-emerald-300">{model.left.name}</span>{' '}
            <span className="text-slate-500">vs</span>{' '}
            <span className="text-sky-300">{model.right.name}</span>
          </h3>
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onAskAnalyst && (
            <button
              type="button"
              onClick={handleAskAnalyst}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 px-4 text-xs font-semibold text-emerald-200 transition cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              Ask Analyst
            </button>
          )}
        </div>
      }
    >
      {/* 2-Player Snapshot Cards */}
      <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
        <div className="rounded-xl border border-emerald-500/35 bg-slate-950/60 p-2.5 sm:p-3 space-y-1 min-w-0">
          <div className="text-xs font-bold text-emerald-300 truncate">{model.left.name}</div>
          <div className="text-2xs text-slate-300 font-mono leading-snug">
            {model.left.position} · {model.left.age ?? '--'}y · {model.left.starsLabel}
          </div>
          <div className="text-2xs text-slate-200 font-mono tabular-nums break-words">
            {model.left.wageLabel}
          </div>
          <div className="text-3xs text-slate-400 truncate">
            IP: {model.left.bestIpRole || '--'} ({model.left.bestIpFit ?? '--'}%)
          </div>
        </div>

        <div className="rounded-xl border border-sky-500/35 bg-slate-950/60 p-2.5 sm:p-3 space-y-1 min-w-0">
          <div className="text-xs font-bold text-sky-300 truncate">{model.right.name}</div>
          <div className="text-2xs text-slate-300 font-mono leading-snug">
            {model.right.position} · {model.right.age ?? '--'}y · {model.right.starsLabel}
          </div>
          <div className="text-2xs text-slate-200 font-mono tabular-nums break-words">
            {model.right.wageLabel}
          </div>
          <div className="text-3xs text-slate-400 truncate">
            IP: {model.right.bestIpRole || '--'} ({model.right.bestIpFit ?? '--'}%)
          </div>
        </div>
      </div>

      {/* Automatic "Who has the edge" Callouts */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-micro font-bold uppercase tracking-wider text-amber-300">
            Who Has the Edge
          </span>
          <span className="text-2xs text-slate-300">{model.verdict}</span>
        </div>
        {model.edges.length > 0 && (
          <ul className="space-y-1.5">
            {model.edges.map((edge) => (
              <li
                key={edge.category}
                className="flex items-start gap-2 text-2xs text-slate-200 leading-snug"
              >
                <span
                  className={`mt-1 h-2 w-2 rounded-full shrink-0 ${
                    edge.winner === 'left'
                      ? 'bg-emerald-400'
                      : edge.winner === 'right'
                        ? 'bg-sky-400'
                        : 'bg-slate-500'
                  }`}
                />
                <span>
                  <strong className="text-white">{edge.category}:</strong> {edge.detail}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Role & Profile Bars */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
        <div className="text-micro font-bold uppercase tracking-wider text-slate-300">
          Visible Role Profile &amp; Contract
        </div>
        <div className="space-y-2.5">
          {model.profileRows.map((row) => (
            <MetricBarRow key={row.key} row={row} />
          ))}
        </div>
      </div>

      {/* Real Per-90 Output Bars */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
        <div className="text-micro font-bold uppercase tracking-wider text-slate-300">
          Real Season Per-90 Output
        </div>
        {model.outputRows.length > 0 ? (
          <div className="space-y-2.5">
            {model.outputRows.map((row) => (
              <MetricBarRow key={row.key} row={row} />
            ))}
          </div>
        ) : (
          <div className="text-2xs text-slate-400">
            {model.mode === 'squad_vs_shortlist'
              ? 'Scouted shortlist targets do not include club per-90 match stats — comparison uses visible FM27 role profiles and contract data.'
              : 'Both players need at least 90 decoded minutes to compare per-90 match output.'}
          </div>
        )}
      </div>
    </MobileSheetFrame>
  );
};
