/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reusable inline Visual Head-to-Head comparison deck (R117, R133, R137).
 * Shared by Squad → Compare, QuickCompareSheet, and desktop Compare Tray.
 */

import React, { useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { DisclosureButton } from './DisclosureButton';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';
import {
  buildHeadToHeadAnalystPrompt,
  type HeadToHeadComparisonModel,
  type HeadToHeadMetricRow,
} from '../utils/headToHeadComparison';
import { buildCompactEdgeChips } from '../utils/headToHeadViewHelpers';
import {
  captureEvent,
  type AnalystPromptSourceValue,
  type CompareAnalystHandoffSurfaceValue,
} from '../utils/telemetry';

export interface HeadToHeadPanelProps {
  model: HeadToHeadComparisonModel;
  /** Suppress the 2-player snapshot cards when the parent renders a sticky VS header (R137). */
  hideSnapshotCards?: boolean;
  /** Semantic heading level for section titles (2 in top-level views, 3 inside dialogs/sheets). */
  headingLevel?: 2 | 3;
  /** Optional inline Ask Analyst CTA (omit when parent renders Ask Analyst in a sheet footer). */
  onAskAnalyst?: (prompt: string, source?: AnalystPromptSourceValue) => void;
  /** Optional attribution source forwarded to onAskAnalyst (defaults to 'squad_compare'). */
  analystSource?: AnalystPromptSourceValue;
  /** Optional compared player count for compare_analyst_handoff telemetry (defaults to 2). */
  handoffPlayerCount?: number;
  /** Compact desktop density for modal comparison sheets so core bars & output fit above the fold (R952). */
  compactDesktop?: boolean;
}

const MetricBarRow: React.FC<{ row: HeadToHeadMetricRow; compactDesktop?: boolean }> = ({
  row,
  compactDesktop = false,
}) => {
  return (
    <div className={compactDesktop ? 'space-y-1.5 lg:space-y-1' : 'space-y-1.5'}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span
          className={`font-mono tabular-nums font-semibold ${
            row.edge === 'left' ? 'text-emerald-300' : 'text-slate-300'
          }`}
        >
          {row.leftFormatted}
        </span>
        <span className="text-slate-300 font-medium text-center truncate">{row.label}</span>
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
  hideSnapshotCards = false,
  headingLevel = 3,
  onAskAnalyst,
  analystSource = 'squad_compare',
  handoffPlayerCount = 2,
  compactDesktop = false,
}) => {
  const [showEdgeDetails, setShowEdgeDetails] = useState(false);
  const edgeDetailsPanelId = useId();
  const edgeChips = useMemo(() => buildCompactEdgeChips(model.edges), [model.edges]);
  const headingProps =
    headingLevel === 2
      ? ({ level: 2, scale: 'section' } as const)
      : ({ level: 3, scale: 'card' } as const);

  return (
    <div className={compactDesktop ? 'space-y-3 lg:space-y-2' : 'space-y-3'}>
      {/* Optional 2-Player Snapshot Cards (omitted when parent renders sticky VS header) */}
      {!hideSnapshotCards && (
        <div className="grid grid-cols-2 gap-2 sm:gap-3">
          <div
            className={`rounded-xl border border-emerald-500/35 surface-recessed p-3 space-y-1 min-w-0 ${
              compactDesktop ? 'lg:px-3 lg:py-2' : ''
            }`}
          >
            <div
              className={
                compactDesktop
                  ? 'space-y-1 lg:space-y-0 lg:flex lg:flex-wrap lg:items-baseline lg:justify-between lg:gap-2'
                  : 'space-y-1'
              }
            >
              <div className="heading-card text-emerald-300 truncate">{model.left.name}</div>
              <div
                className={
                  compactDesktop
                    ? 'space-y-1 lg:space-y-0 lg:flex lg:flex-wrap lg:items-baseline lg:gap-2'
                    : 'space-y-1'
                }
              >
                <div className="type-meta text-slate-300 font-mono tabular-nums leading-snug">
                  {model.left.position} · {model.left.age ?? '--'}y · {model.left.starsLabel}
                </div>
                <div className="type-meta text-slate-200 font-mono tabular-nums break-words">
                  {model.left.wageLabel}
                </div>
              </div>
            </div>
            <div
              className={
                compactDesktop
                  ? 'space-y-1 lg:space-y-0 lg:flex lg:flex-wrap lg:items-center lg:gap-3'
                  : 'space-y-1'
              }
            >
              <div className="type-meta text-slate-400 truncate">
                IP: {model.left.bestIpRole || '--'} ({model.left.bestIpFit ?? '--'}%)
              </div>
              <div className="type-meta text-slate-400 truncate">
                OOP: {model.left.bestOopRole || '--'} ({model.left.bestOopFit ?? '--'}%)
              </div>
            </div>
          </div>

          <div
            className={`rounded-xl border border-sky-500/35 surface-recessed p-3 space-y-1 min-w-0 ${
              compactDesktop ? 'lg:px-3 lg:py-2' : ''
            }`}
          >
            <div
              className={
                compactDesktop
                  ? 'space-y-1 lg:space-y-0 lg:flex lg:flex-wrap lg:items-baseline lg:justify-between lg:gap-2'
                  : 'space-y-1'
              }
            >
              <div className="heading-card text-sky-300 truncate">{model.right.name}</div>
              <div
                className={
                  compactDesktop
                    ? 'space-y-1 lg:space-y-0 lg:flex lg:flex-wrap lg:items-baseline lg:gap-2'
                    : 'space-y-1'
                }
              >
                <div className="type-meta text-slate-300 font-mono tabular-nums leading-snug">
                  {model.right.position} · {model.right.age ?? '--'}y · {model.right.starsLabel}
                </div>
                <div className="type-meta text-slate-200 font-mono tabular-nums break-words">
                  {model.right.wageLabel}
                </div>
              </div>
            </div>
            <div
              className={
                compactDesktop
                  ? 'space-y-1 lg:space-y-0 lg:flex lg:flex-wrap lg:items-center lg:gap-3'
                  : 'space-y-1'
              }
            >
              <div className="type-meta text-slate-400 truncate">
                IP: {model.right.bestIpRole || '--'} ({model.right.bestIpFit ?? '--'}%)
              </div>
              <div className="type-meta text-slate-400 truncate">
                OOP: {model.right.bestOopRole || '--'} ({model.right.bestOopFit ?? '--'}%)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Scannable Verdict & Compact Edge Chips */}
      <div
        className={`rounded-xl border border-slate-800 bg-slate-900 p-3 space-y-3 ${
          compactDesktop ? 'lg:px-3 lg:py-2 lg:space-y-2' : ''
        }`}
      >
        <div
          className={
            compactDesktop
              ? 'flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2'
              : 'space-y-3'
          }
        >
          <div className="flex items-start justify-between gap-2 min-w-0 flex-1">
            <div className="min-w-0 space-y-0.5">
              <SectionHeading {...headingProps} className="text-amber-300">
                Who Has the Edge
              </SectionHeading>
              <p className="text-xs font-medium text-slate-100 leading-snug">{model.verdict}</p>
            </div>
            {!compactDesktop && edgeChips.length > 0 && (
              <DisclosureButton
                onClick={() => setShowEdgeDetails((prev) => !prev)}
                expanded={showEdgeDetails}
                controlsId={edgeDetailsPanelId}
                className="min-h-[44px] desktop-shell:min-h-[36px] shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 type-meta font-semibold text-slate-300 hover:text-white cursor-pointer"
              >
                Why
                {showEdgeDetails ? (
                  <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
                )}
              </DisclosureButton>
            )}
          </div>

          {edgeChips.length > 0 && (
            <div
              className={
                compactDesktop
                  ? 'flex flex-wrap items-center justify-between lg:justify-end gap-1.5 shrink-0'
                  : 'flex flex-wrap gap-1.5'
              }
            >
              <div className="flex flex-wrap gap-1.5">
                {edgeChips.map((chip) => (
                  <StatusBadge
                    key={chip.key}
                    title={chip.detail}
                    size="sm"
                    tone={
                      chip.winner === 'left'
                        ? 'positive'
                        : chip.winner === 'right'
                          ? 'info'
                          : 'neutral'
                    }
                    icon={
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          chip.winner === 'left'
                            ? 'bg-emerald-400'
                            : chip.winner === 'right'
                              ? 'bg-sky-400'
                              : 'bg-slate-400'
                        }`}
                      />
                    }
                  >
                    {chip.shortLabel}
                  </StatusBadge>
                ))}
              </div>
              {compactDesktop && (
                <DisclosureButton
                  onClick={() => setShowEdgeDetails((prev) => !prev)}
                  expanded={showEdgeDetails}
                  controlsId={edgeDetailsPanelId}
                  className="min-h-[44px] desktop-shell:min-h-[36px] shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 type-meta font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  Why
                  {showEdgeDetails ? (
                    <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                </DisclosureButton>
              )}
            </div>
          )}
        </div>

        {showEdgeDetails && model.edges.length > 0 && (
          <ul id={edgeDetailsPanelId} className="space-y-1.5 pt-2 border-t border-slate-800">
            {model.edges.map((edge) => (
              <li
                key={`detail-${edge.category}`}
                className="flex items-start gap-2 text-xs text-slate-300 leading-snug"
              >
                <span
                  aria-hidden="true"
                  className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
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
      <div
        className={`rounded-xl border border-slate-800 surface-recessed p-3 space-y-3 ${
          compactDesktop ? 'lg:px-3 lg:py-2 lg:space-y-2' : ''
        }`}
      >
        <SectionHeading {...headingProps} className="text-slate-300">
          Visible Role Profile &amp; Contract
        </SectionHeading>
        <div className={compactDesktop ? 'space-y-3 lg:space-y-2' : 'space-y-3'}>
          {model.profileRows.map((row) => (
            <MetricBarRow key={row.key} row={row} compactDesktop={compactDesktop} />
          ))}
        </div>
      </div>

      {/* Real Per-90 Output Bars */}
      <div
        className={`rounded-xl border border-slate-800 surface-recessed p-3 space-y-3 ${
          compactDesktop ? 'lg:px-3 lg:py-2 lg:space-y-2' : ''
        }`}
      >
        <SectionHeading {...headingProps} className="text-slate-300">
          {model.isGoalkeeperMatchup
            ? 'Real Season Goalkeeping Output'
            : 'Real Season Per-90 Output'}
        </SectionHeading>
        {model.outputRows.length > 0 ? (
          <div className={compactDesktop ? 'space-y-3 lg:space-y-2' : 'space-y-3'}>
            {model.outputRows.map((row) => (
              <MetricBarRow key={row.key} row={row} compactDesktop={compactDesktop} />
            ))}
          </div>
        ) : (
          <div className="text-xs text-slate-400">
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
            onClick={() => {
              const surface: CompareAnalystHandoffSurfaceValue =
                analystSource === 'compare_tray'
                  ? 'compare_tray'
                  : analystSource === 'quick_compare'
                    ? 'quick_compare_squad'
                    : 'squad_compare';
              captureEvent('compare_analyst_handoff', {
                surface,
                player_count: handoffPlayerCount,
              });
              onAskAnalyst(buildHeadToHeadAnalystPrompt(model), analystSource);
            }}
            className="min-h-[44px] desktop-shell:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 px-4 text-xs font-semibold text-sky-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            Ask Analyst Who Should Start
          </button>
        </div>
      )}
    </div>
  );
};
