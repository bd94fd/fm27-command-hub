/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Sparkles } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { ActiveSuspensionRecord } from '../../types/fmSave';
import type { SolvedSlot } from '../../utils/bestXiSolver';
import type { FormationPresetKey } from '../../utils/formationPresetKeys';
import { auditStartersForRetraining, rankFormationsForSquad } from '../../utils/formationRanker';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { PrimaryButton } from '../ui/PrimaryButton';
import { ScrollableTableRegion } from '../ScrollableTableRegion';
import { captureEvent } from '../../utils/telemetry';

export type FitRetrainingDrawerView = 'ranker' | 'retraining';

export interface FormationFitRetrainingDrawerProps {
  id: string;
  activeShape: FormationPresetKey;
  players: PlayerRecord[];
  activeSlots: readonly SolvedSlot[];
  activeSuspensions?: ActiveSuspensionRecord[];
  nextCompetitionName?: string | null;
  eligiblePlayerCount: number;
  sharpnessFilterActive: boolean;
  onApplyShape: (shape: FormationPresetKey) => void;
}

export const FormationFitRetrainingDrawer: React.FC<FormationFitRetrainingDrawerProps> = ({
  id,
  activeShape,
  players,
  activeSlots,
  activeSuspensions,
  nextCompetitionName,
  eligiblePlayerCount,
  sharpnessFilterActive,
  onApplyShape,
}) => {
  const [activeView, setActiveView] = useState<FitRetrainingDrawerView>('ranker');

  const rankedFormations = useMemo(
    () =>
      rankFormationsForSquad(players, {
        excludeInjured: true,
        excludeSuspended: true,
        activeSuspensions,
        nextCompetitionName,
        minSharpness: sharpnessFilterActive ? 70 : undefined,
      }),
    [players, activeSuspensions, nextCompetitionName, sharpnessFilterActive],
  );

  const retrainingCandidates = useMemo(
    () => auditStartersForRetraining(activeSlots),
    [activeSlots],
  );

  const handleViewChange = (nextView: FitRetrainingDrawerView) => {
    if (nextView === activeView) return;
    setActiveView(nextView);
    captureEvent('tactics_fit_view_changed', {
      view: nextView,
      candidate_count:
        nextView === 'ranker' ? rankedFormations.length : retrainingCandidates.length,
    });
  };

  const handleApplyRankedShape = (entry: (typeof rankedFormations)[number]) => {
    captureEvent('tactics_fit_shape_applied', {
      rank: entry.rank,
      is_top_ranked: entry.rank === 1,
      sharpness_filter_active: sharpnessFilterActive,
    });
    onApplyShape(entry.shape);
  };

  return (
    <section
      id={id}
      aria-label="Formation Fit and Retraining"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 overflow-hidden"
    >
      {/* Drawer Header & View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            <SectionHeading
              level={2}
              scale="section"
              className="text-slate-900 dark:text-slate-100 tracking-tight"
            >
              Formation Fit &amp; Retraining
            </SectionHeading>
          </div>

          <div
            role="group"
            aria-label="Formation Fit and Retraining views"
            className="flex flex-wrap items-center gap-1 w-full max-w-full min-w-0 desktop-shell:inline-flex desktop-shell:w-auto rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 p-1"
          >
            <button
              type="button"
              aria-pressed={activeView === 'ranker'}
              onClick={() => handleViewChange('ranker')}
              className={`min-h-[44px] desktop-shell:min-h-[36px] flex-1 basis-[7rem] sm:flex-initial sm:basis-auto min-w-0 px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer whitespace-normal text-center desktop-shell:whitespace-nowrap border ${
                activeView === 'ranker'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Formation Ranker ({rankedFormations.length})
            </button>
            <button
              type="button"
              aria-pressed={activeView === 'retraining'}
              onClick={() => handleViewChange('retraining')}
              className={`min-h-[44px] desktop-shell:min-h-[36px] flex-1 basis-[7rem] sm:flex-initial sm:basis-auto min-w-0 px-3 py-1.5 rounded-md text-xs font-semibold transition cursor-pointer whitespace-normal text-center desktop-shell:whitespace-nowrap border ${
                activeView === 'retraining'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Retraining Audit ({retrainingCandidates.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono type-meta text-slate-600 dark:text-slate-400">
          <span className="tabular-nums">Squad Pool: {eligiblePlayerCount} Players</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            |
          </span>
          <span>Visible 1–20 Attributes</span>
          {sharpnessFilterActive && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                |
              </span>
              <span className="text-amber-700 dark:text-amber-300 font-semibold">
                Sharpness &ge; 70%
              </span>
            </>
          )}
        </div>
      </div>

      {/* View 1: Formation Ranker (+ compact Retraining Upside preview on xl desktop) */}
      {activeView === 'ranker' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 xl:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="xl:col-span-8 bg-white dark:bg-slate-900">
            <ScrollableTableRegion label="Formation fit ranker">
              <table className="w-full text-left border-collapse">
                <caption className="sr-only">Formation fit ranker</caption>
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 type-meta font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    <th scope="col" className="py-2 px-3 w-14">
                      Rank
                    </th>
                    <th scope="col" className="py-2 px-2">
                      Formation
                    </th>
                    <th scope="col" className="py-2 px-2 text-right">
                      Avg Fit
                    </th>
                    <th scope="col" className="py-2 px-2 text-right">
                      Natural
                    </th>
                    <th scope="col" className="py-2 px-2">
                      Weakest Link
                    </th>
                    <th scope="col" className="py-2 px-3 text-right w-24">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                  {rankedFormations.map((entry) => {
                    const isActive = entry.shape === activeShape;
                    const isTop = entry.rank === 1;
                    const weakestLabel = entry.weakestSlot
                      ? `Weakest: ${entry.weakestSlot.label} ${entry.weakestSlot.fitPct}%`
                      : 'No starters';
                    const isWeakSlotLow =
                      entry.weakestSlot !== null && entry.weakestSlot.fitPct < 72;

                    return (
                      <tr
                        key={entry.shape}
                        className={`transition-colors ${
                          isActive
                            ? 'bg-emerald-500/10'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <td className="py-2 px-3 font-mono font-semibold tabular-nums">
                          <span
                            className={
                              isTop
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : isActive
                                  ? 'text-slate-900 dark:text-slate-100'
                                  : 'text-slate-500 dark:text-slate-400'
                            }
                          >
                            #{entry.rank}
                          </span>
                        </td>
                        <td className="py-2 px-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {entry.shape}
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-mono font-semibold tabular-nums ${
                            isTop || isActive
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {entry.averageFitPct}%
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {entry.naturalStarterCount}/{entry.starterCount || 11}
                        </td>
                        <td
                          className={`py-2 px-2 font-mono type-meta tabular-nums whitespace-nowrap ${
                            isWeakSlotLow
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {weakestLabel}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {isActive ? (
                            <span className="inline-flex items-center justify-center min-h-[26px] px-3 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 type-meta font-semibold">
                              Active
                            </span>
                          ) : isTop ? (
                            <PrimaryButton
                              size="sm"
                              aria-label={`Apply ${entry.shape}`}
                              onClick={() => handleApplyRankedShape(entry)}
                              className="min-w-[44px] desktop-shell:min-w-0"
                            >
                              Apply
                            </PrimaryButton>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Apply ${entry.shape}`}
                              onClick={() => handleApplyRankedShape(entry)}
                              className="min-h-[44px] desktop-shell:min-h-[36px] min-w-[44px] desktop-shell:min-w-0 px-3 rounded-lg type-meta font-semibold transition cursor-pointer bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700"
                            >
                              Apply
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </ScrollableTableRegion>
          </div>

          {/* Right Compact Side Panel: Retraining Upside Preview */}
          <div className="xl:col-span-4 p-3 bg-slate-50 dark:bg-slate-950 flex flex-col gap-2 border-t xl:border-t-0 border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-slate-100">
                Retraining Upside (Visible 1–20)
              </SectionHeading>
              <span className="font-mono type-meta font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {retrainingCandidates.length} Flagged
              </span>
            </div>

            {retrainingCandidates.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-4 px-2 gap-2 text-slate-600 dark:text-slate-400">
                <CheckCircle2
                  aria-hidden="true"
                  className="w-4 h-4 text-emerald-600 dark:text-emerald-400"
                />
                <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  All starters well-aligned
                </p>
                <p className="type-meta">
                  No outfield starter gains +1.0 avg in a non-natural role.
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  {retrainingCandidates.slice(0, 3).map((candidate) => (
                    <div
                      key={`${candidate.playerId}-${candidate.targetRole}`}
                      className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {candidate.playerName}
                        </span>
                        <StatusBadge
                          tone="positive"
                          className="font-mono font-semibold tabular-nums shrink-0"
                        >
                          +{candidate.attributeGainDelta.toFixed(1)} avg
                        </StatusBadge>
                      </div>
                      <div className="type-meta font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1 flex-wrap">
                        <span>{candidate.currentSlotLabel}</span>
                        <ArrowRight aria-hidden="true" className="w-3 h-3 shrink-0" />
                        <span>
                          {candidate.targetRole} ({candidate.targetPositionGroup})
                        </span>
                      </div>
                      <div className="font-mono type-meta text-slate-600 dark:text-slate-400 tabular-nums">
                        {candidate.topSupportingAttributes
                          .map((attr) => `${attr.label} ${attr.value}`)
                          .join(', ')}
                      </div>
                    </div>
                  ))}
                </div>
                {retrainingCandidates.length > 3 && (
                  <button
                    type="button"
                    onClick={() => setActiveView('retraining')}
                    className="min-h-[44px] desktop-shell:min-h-[36px] w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                  >
                    View all {retrainingCandidates.length} retraining candidates
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        /* View 2: Full Retraining Audit Table or Empty State */
        <div className="bg-white dark:bg-slate-900">
          {retrainingCandidates.length === 0 ? (
            <div className="py-8 px-4 text-center space-y-2">
              <Sparkles
                aria-hidden="true"
                className="w-5 h-5 mx-auto text-emerald-600 dark:text-emerald-400"
              />
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                No retraining upside candidates flagged
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                No outfield starter scores at least +1.0 higher on visible 1–20 key attributes in an
                alternate non-natural role than in their current assigned slot role.
              </p>
            </div>
          ) : (
            <ScrollableTableRegion label="Starter retraining upside audit">
              <table className="w-full text-left border-collapse">
                <caption className="sr-only">Starter retraining upside audit</caption>
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 type-meta font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    <th scope="col" className="py-2 px-3">
                      Player
                    </th>
                    <th scope="col" className="py-2 px-2">
                      Current Slot &amp; Fit
                    </th>
                    <th scope="col" className="py-2 px-2">
                      Target Role &amp; Position
                    </th>
                    <th scope="col" className="py-2 px-2 text-right">
                      Attr Gain
                    </th>
                    <th scope="col" className="py-2 px-3">
                      Top 3 Supporting Attributes
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80 text-xs">
                  {retrainingCandidates.map((candidate) => (
                    <tr
                      key={`${candidate.playerId}-${candidate.currentSlotId}-${candidate.targetRole}`}
                      className="hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {candidate.playerName}
                      </td>
                      <td className="py-2 px-2 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {candidate.currentSlotLabel}
                        </span>{' '}
                        · {candidate.currentRole}{' '}
                        <span className="font-mono type-meta text-slate-500 dark:text-slate-400 tabular-nums">
                          ({candidate.currentSlotFitPct}% · {candidate.currentKeyAttrAvg.toFixed(1)}{' '}
                          avg)
                        </span>
                      </td>
                      <td className="py-2 px-2 whitespace-nowrap">
                        <span className="font-semibold text-amber-700 dark:text-amber-300">
                          {candidate.targetRole}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {' '}
                          · {candidate.targetPositionGroup}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right whitespace-nowrap">
                        <StatusBadge
                          tone="positive"
                          className="font-mono font-semibold tabular-nums"
                        >
                          +{candidate.attributeGainDelta.toFixed(1)} avg
                        </StatusBadge>
                      </td>
                      <td className="py-2 px-3 font-mono type-meta text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {candidate.topSupportingAttributes
                          .map((attr) => `${attr.label} ${attr.value}`)
                          .join(', ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollableTableRegion>
          )}
        </div>
      )}
    </section>
  );
};
