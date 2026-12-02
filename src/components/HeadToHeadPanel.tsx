/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reusable inline Visual Head-to-Head comparison deck (R117, R133).
 * Shared by Squad → Compare, Compare Tray (SelectionCompareDock), and HeadToHeadCompareModal.
 */

import React from 'react';
import { Sparkles } from 'lucide-react';
import {
  buildHeadToHeadAnalystPrompt,
  type HeadToHeadComparisonModel,
  type HeadToHeadMetricRow,
} from '../utils/headToHeadComparison';

export interface HeadToHeadPanelProps {
  model: HeadToHeadComparisonModel;
  /** Optional inline Ask Analyst CTA (omit when parent renders Ask Analyst in a sheet footer). */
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

export const HeadToHeadPanel: React.FC<HeadToHeadPanelProps> = ({
  model,
  onAskAnalyst,
}) => {
  return (
    <div className="space-y-3.5">
      {/* 2-Player Snapshot Cards */}
      <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
        <div className="rounded-xl border border-emerald-500/35 bg-slate-950/60 p-2.5 sm:p-3 space-y-1 min-w-0">
          <div className="text-xs font-bold text-emerald-300 truncate">
            {model.left.name}
          </div>
          <div className="text-2xs text-slate-300 font-mono leading-snug">
            {model.left.position} · {model.left.age ?? '--'}y · {model.left.starsLabel}
          </div>
          <div className="text-2xs text-slate-200 font-mono tabular-nums break-words">
            {model.left.wageLabel}
          </div>
          <div className="text-3xs text-slate-400 truncate">
            IP: {model.left.bestIpRole || '--'} ({model.left.bestIpFit ?? '--'}%)
          </div>
          <div className="text-3xs text-slate-500 truncate">
            OOP: {model.left.bestOopRole || '--'} ({model.left.bestOopFit ?? '--'}%)
          </div>
        </div>

        <div className="rounded-xl border border-sky-500/35 bg-slate-950/60 p-2.5 sm:p-3 space-y-1 min-w-0">
          <div className="text-xs font-bold text-sky-300 truncate">
            {model.right.name}
          </div>
          <div className="text-2xs text-slate-300 font-mono leading-snug">
            {model.right.position} · {model.right.age ?? '--'}y · {model.right.starsLabel}
          </div>
          <div className="text-2xs text-slate-200 font-mono tabular-nums break-words">
            {model.right.wageLabel}
          </div>
          <div className="text-3xs text-slate-400 truncate">
            IP: {model.right.bestIpRole || '--'} ({model.right.bestIpFit ?? '--'}%)
          </div>
          <div className="text-3xs text-slate-500 truncate">
            OOP: {model.right.bestOopRole || '--'} ({model.right.bestOopFit ?? '--'}%)
          </div>
        </div>
      </div>

      {/* Automatic "Who Has the Edge" Callouts */}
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
          {model.isGoalkeeperMatchup
            ? 'Real Season Goalkeeping Output'
            : 'Real Season Per-90 Output'}
        </div>
        {model.outputRows.length > 0 ? (
          <div className="space-y-2.5">
            {model.outputRows.map((row) => (
              <MetricBarRow key={row.key} row={row} />
            ))}
          </div>
        ) : (
          <div className="text-2xs text-slate-400">
            {model.mode !== 'squad_vs_squad'
              ? 'Scouted shortlist targets do not include club per-90 match stats — comparison uses visible FM27 role profiles and contract data.'
              : 'Both players need at least 90 decoded minutes to compare per-90 match output.'}
          </div>
        )}
      </div>

      {onAskAnalyst && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => onAskAnalyst(buildHeadToHeadAnalystPrompt(model))}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 px-4 text-xs font-semibold text-emerald-200 transition cursor-pointer"
          >
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            Ask Analyst Who Should Start
          </button>
        </div>
      )}
    </div>
  );
};
