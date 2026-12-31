/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Reusable right-hand Find Similar Replacements drawer (R450).
 * Ranks shortlisted and scouted candidates using strictly visible FM27 attributes
 * (36 outfield / 35 goalkeeper, zero raw CA/PA or hidden attributes) alongside
 * position coverage, age delta, and strict club budget gate status.
 */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { GitCompare, Search } from 'lucide-react';
import { VList, type CustomItemComponentProps, type VListHandle } from 'virtua';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import {
  finalizeSimilarReplacementRanking,
  isGoalkeeperPosition,
  prepareSimilarReplacementPool,
  type RankedReplacementCandidate,
} from '../../utils/playerSimilarityEngine';
import { useCurrency } from '../../context/CurrencyContext';
import { MISSING_VALUE, formatWeeklyWage } from '../../utils/formatting';
import { formatAge } from '../../utils/displayValue';
import { captureEvent } from '../../utils/telemetry';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SlideOverDrawerShell } from '../ui/SlideOverDrawerShell';
import { StatusBadge } from '../ui/StatusBadge';
import { StatusPillOverflow } from '../StatusPillOverflow';
import {
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  type PrioritizedStatusPill,
} from '../../design/statusTokens';

export type SimilarReplacementFilter = 'all' | 'budget_ready' | 'u26';

export interface FindSimilarReplacementsDrawerProps {
  isOpen: boolean;
  departingPlayer: PlayerRecord | null;
  candidates: readonly RecruitmentTarget[];
  shortlistAdviceByUid?: ReadonlyMap<number, ShortlistTargetAdvice>;
  onClose: () => void;
  onOpenShortlistTarget: (target: RecruitmentTarget) => void;
  onCompareCandidate?: (target: RecruitmentTarget, departingPlayer: PlayerRecord) => void;
}

const SIMILAR_REPLACEMENTS_LIMIT = 50;

const FILTER_OPTIONS: ReadonlyArray<{ id: SimilarReplacementFilter; label: string }> = [
  { id: 'all', label: 'All Candidates' },
  { id: 'budget_ready', label: 'Budget-Ready' },
  { id: 'u26', label: 'U26 Succession' },
];

function filterRankedCandidates(
  rankedCandidates: RankedReplacementCandidate[],
  filter: SimilarReplacementFilter,
): RankedReplacementCandidate[] {
  if (filter === 'budget_ready') {
    return rankedCandidates.filter((item) => item.passesBudgetGate === true);
  }
  if (filter === 'u26') {
    return rankedCandidates.filter(
      (item) => typeof item.target.age === 'number' && item.target.age > 0 && item.target.age <= 26,
    );
  }
  return rankedCandidates;
}

function getMatchTone(similarityPct: number): 'positive' | 'warning' | 'neutral' {
  if (similarityPct >= 80) return 'positive';
  if (similarityPct >= 65) return 'warning';
  return 'neutral';
}

function VirtualCandidateItem({ style, children, ref }: CustomItemComponentProps) {
  return (
    <div
      ref={ref}
      style={style.visibility === 'hidden' ? { ...style, visibility: undefined } : style}
    >
      {children}
    </div>
  );
}

export const FindSimilarReplacementsDrawer: React.FC<FindSimilarReplacementsDrawerProps> = ({
  isOpen,
  departingPlayer,
  candidates,
  shortlistAdviceByUid,
  onClose,
  onOpenShortlistTarget,
  onCompareCandidate,
}) => {
  const { currencySymbol } = useCurrency();
  const [activeFilter, setActiveFilter] = useState<SimilarReplacementFilter>('all');
  const listWrapperRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<VListHandle | null>(null);
  const titleId = useId();

  useEffect(() => {
    setActiveFilter('all');
  }, [departingPlayer?.id]);

  useEffect(() => {
    if (!isOpen) return;
    listRef.current?.scrollTo(0);
    const scrollEl = listWrapperRef.current?.firstElementChild as HTMLElement | null;
    if (scrollEl && scrollEl.scrollTop !== 0) {
      scrollEl.scrollTop = 0;
    }
  }, [isOpen, departingPlayer?.id, activeFilter]);

  const effectiveOpen = isOpen && Boolean(departingPlayer);

  const preparedPool = useMemo(() => {
    if (!isOpen || !departingPlayer || candidates.length === 0) return null;
    return prepareSimilarReplacementPool({
      departingPlayer,
      candidates,
    });
  }, [isOpen, departingPlayer, candidates]);

  const rankedCandidates = useMemo<RankedReplacementCandidate[]>(() => {
    if (!preparedPool) return [];
    return finalizeSimilarReplacementRanking(preparedPool, {
      shortlistAdviceByUid,
      limit: SIMILAR_REPLACEMENTS_LIMIT,
    });
  }, [preparedPool, shortlistAdviceByUid]);

  const filteredCandidates = useMemo(
    () => filterRankedCandidates(rankedCandidates, activeFilter),
    [rankedCandidates, activeFilter],
  );

  const handleSelectFilter = (nextFilter: SimilarReplacementFilter) => {
    if (nextFilter === activeFilter) return;
    setActiveFilter(nextFilter);
    captureEvent('similar_replacements_filtered', {
      filter: nextFilter,
      result_count: filterRankedCandidates(rankedCandidates, nextFilter).length,
    });
  };

  const isGk = departingPlayer ? isGoalkeeperPosition(departingPlayer.position) : false;
  const attrPoolLabel = isGk ? '35 Goalkeeper Attributes' : '36 Outfield Attributes';

  return (
    <SlideOverDrawerShell
      isOpen={effectiveOpen}
      onClose={onClose}
      titleId={titleId}
      title={departingPlayer ? `Similar to ${departingPlayer.name}` : ''}
      closeButtonAriaLabel="Close similar replacements drawer"
      widthClassName="max-w-[440px]"
      surfaceTestId="find-similar-drawer"
      headerTestId="find-similar-header"
    >
      {departingPlayer && (
        <>
          {/* Scrollable Subtitle & Filter Chips Strip */}
          <div className="shrink-0 border-b border-slate-800 px-4 py-2 space-y-2">
            <p className="type-meta font-mono text-slate-400">
              Visible Attributes Only · {departingPlayer.position} · {attrPoolLabel}
            </p>
            <div
              role="group"
              aria-label="Filter replacement candidates"
              className="flex flex-wrap items-center gap-2"
            >
              {FILTER_OPTIONS.map((option) => {
                const isActive = activeFilter === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleSelectFilter(option.id)}
                    className={`min-h-11 desktop-shell:min-h-8 inline-flex items-center justify-center rounded-lg border px-3 py-1 type-meta font-semibold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Ranked Candidate List */}
          {rankedCandidates.length === 0 ? (
            <div className="flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem] overflow-y-auto overscroll-contain p-4">
              <div className="rounded-xl border border-slate-800 surface-recessed p-4 text-center space-y-2">
                <Search aria-hidden="true" className="mx-auto h-5 w-5 text-slate-400" />
                <p className="text-xs font-semibold text-white">
                  No compatible {isGk ? 'goalkeeper' : 'outfield'} candidates in your shortlist pool
                </p>
                <p className="type-meta text-slate-400">
                  Import a Football Manager save with shortlisted players or scouting views to rank
                  like-for-like replacements here.
                </p>
              </div>
            </div>
          ) : filteredCandidates.length === 0 ? (
            <div className="flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem] overflow-y-auto overscroll-contain p-4">
              <div className="rounded-xl border border-slate-800 surface-recessed p-4 text-center space-y-3">
                <p className="text-xs font-semibold text-white">No candidates match this filter</p>
                <p className="type-meta text-slate-400">
                  {rankedCandidates.length} compatible candidate
                  {rankedCandidates.length === 1 ? '' : 's'} available under All Candidates.
                </p>
                <button
                  type="button"
                  onClick={() => handleSelectFilter('all')}
                  className="min-h-11 desktop-shell:min-h-8 inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1 type-meta font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  Show All Candidates
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={listWrapperRef}
              className="flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem]"
            >
              <VList
                ref={listRef}
                className="h-full overscroll-contain p-4"
                style={{ height: '100%' }}
                itemSize={220}
                ssrCount={8}
                item={VirtualCandidateItem}
                data={filteredCandidates}
                data-testid="find-similar-virtual-list"
              >
                {(item, index) => {
                  const { target, similarity, passesBudgetGate } = item;
                  const clubLabel =
                    target.currentClub?.trim() ||
                    (target.isFreeAgent ? 'Free Agent' : MISSING_VALUE);
                  const ageLabel =
                    typeof target.age === 'number' && target.age > 0
                      ? `Age ${formatAge(target.age)}`
                      : `Age ${MISSING_VALUE}`;
                  const expectedWage =
                    item.budget?.expectedWagePw ??
                    target.demandedWageEur ??
                    target.currentWagePw ??
                    0;
                  const wageLabel = formatWeeklyWage(expectedWage, currencySymbol);
                  const statusPills: PrioritizedStatusPill[] = [];
                  if (passesBudgetGate === false) {
                    statusPills.push({
                      id: 'budget-blocked',
                      label: 'Budget Blocked',
                      ariaLabel: 'Budget Blocked',
                      tone: 'warning',
                      priority: STATUS_PRIORITY.availabilityWarning,
                    });
                  }
                  if (similarity.isLowConfidence) {
                    statusPills.push({
                      id: 'low-confidence',
                      label: similarity.confidenceLabel,
                      ariaLabel: similarity.confidenceLabel,
                      tone: 'warning',
                      priority: STATUS_PRIORITY.contractWarning,
                    });
                  }
                  if (passesBudgetGate === true) {
                    statusPills.push({
                      id: 'budget-ready',
                      label: 'Budget-Ready',
                      ariaLabel: 'Budget-Ready',
                      tone: 'positive',
                      priority: STATUS_PRIORITY.verdictOrFit,
                    });
                  }
                  if (item.ageDelta !== null && item.ageDelta < 0) {
                    const years = Math.abs(item.ageDelta);
                    statusPills.push({
                      id: 'age-delta',
                      label: `${years}y younger`,
                      ariaLabel: `${years} years younger`,
                      tone: 'info',
                      priority: STATUS_PRIORITY.secondaryMeta,
                    });
                  }

                  return (
                    <div
                      key={target.uid}
                      className={index < filteredCandidates.length - 1 ? 'pb-3' : undefined}
                    >
                      <article
                        className="rounded-xl border border-slate-800 surface-recessed p-4 space-y-3"
                        data-testid={`similar-candidate-${target.uid}`}
                      >
                        {/* Candidate Header Row */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-white truncate">
                                {target.name}
                              </span>
                              <span className="rounded-md bg-slate-800 px-2 py-0.5 type-meta font-mono font-semibold text-slate-200">
                                {target.primaryPosition}
                              </span>
                            </div>
                            <div className="mt-1 type-meta text-slate-400 tabular-nums">
                              {clubLabel} · {ageLabel} · {wageLabel}
                            </div>
                          </div>
                          <StatusBadge
                            tone={getMatchTone(similarity.similarityPct)}
                            className="shrink-0 font-mono font-bold tabular-nums"
                          >
                            {similarity.similarityPct}% Match
                          </StatusBadge>
                        </div>

                        {/* Confidence & Budget Status Row */}
                        {statusPills.length > 0 && (
                          <StatusPillOverflow
                            pills={statusPills}
                            maxVisible={STATUS_PILL_CAPS.card}
                            popoverAriaLabel={`${target.name} status tags`}
                            size="xs"
                          />
                        )}

                        {/* Top Matching Visible Attributes + Key Gaps */}
                        {(similarity.topMatchingAttributes.length > 0 ||
                          similarity.keyGaps.length > 0) && (
                          <div className="flex flex-wrap gap-1.5">
                            {similarity.topMatchingAttributes.map((attr) => (
                              <span
                                key={attr.key}
                                className="rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 type-meta font-mono text-slate-300 tabular-nums"
                              >
                                {attr.label} {attr.candidateValue}/20
                              </span>
                            ))}
                            {similarity.keyGaps.slice(0, 1).map((gap) => (
                              <span
                                key={gap.key}
                                className="rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 type-meta font-mono text-slate-300 tabular-nums"
                              >
                                Gap: {gap.label} {gap.candidateValue}/20
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Action Row */}
                        <div className="flex items-center gap-2 pt-1">
                          <PrimaryButton
                            size="sm"
                            onClick={() => {
                              captureEvent('similar_replacement_action', {
                                action: 'open_profile',
                                is_budget_ready: passesBudgetGate === true,
                              });
                              onOpenShortlistTarget(target);
                            }}
                            className="flex-1"
                          >
                            Open Profile
                          </PrimaryButton>
                          {onCompareCandidate && (
                            <button
                              type="button"
                              onClick={() => {
                                captureEvent('similar_replacement_action', {
                                  action: 'compare',
                                  is_budget_ready: passesBudgetGate === true,
                                });
                                onCompareCandidate(target, departingPlayer);
                              }}
                              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-3 py-1 type-meta font-semibold text-slate-200 transition-colors cursor-pointer"
                            >
                              <GitCompare aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                              <span>Compare</span>
                            </button>
                          )}
                        </div>
                      </article>
                    </div>
                  );
                }}
              </VList>
            </div>
          )}
        </>
      )}
    </SlideOverDrawerShell>
  );
};
