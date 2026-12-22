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
import { AlertTriangle, GitCompare, Search, X } from 'lucide-react';
import { VList, type CustomItemComponentProps, type VListHandle } from 'virtua';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import {
  isGoalkeeperPosition,
  rankSimilarReplacements,
  type RankedReplacementCandidate,
} from '../../utils/playerSimilarityEngine';
import { useCurrency } from '../../context/CurrencyContext';
import { MISSING_VALUE, formatWeeklyWage } from '../../utils/formatting';
import { formatAge } from '../../utils/squadViewHelpers';
import { useModalDialog } from '../../hooks/useModalDialog';
import { trapTabKey } from '../../utils/focusTrap';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { IconButton } from '../IconButton';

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

const FILTER_OPTIONS: ReadonlyArray<{ id: SimilarReplacementFilter; label: string }> = [
  { id: 'all', label: 'All Candidates' },
  { id: 'budget_ready', label: 'Budget-Ready' },
  { id: 'u26', label: 'U26 Succession' },
];

function getMatchTone(similarityPct: number): 'positive' | 'warning' | 'neutral' {
  if (similarityPct >= 80) return 'positive';
  if (similarityPct >= 65) return 'warning';
  return 'neutral';
}

const VirtualCandidateItem = React.forwardRef<HTMLDivElement, CustomItemComponentProps>(
  ({ style, children }, ref) => (
    <div
      ref={ref}
      style={style.visibility === 'hidden' ? { ...style, visibility: undefined } : style}
    >
      {children}
    </div>
  ),
);
VirtualCandidateItem.displayName = 'VirtualCandidateItem';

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
  const rootRef = useRef<HTMLDivElement | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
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

  useModalDialog({
    isOpen: isOpen && Boolean(departingPlayer),
    onClose,
    surfaceRef: drawerRef,
    rootRef,
  });

  const rankedCandidates = useMemo<RankedReplacementCandidate[]>(() => {
    if (!isOpen || !departingPlayer || candidates.length === 0) return [];
    return rankSimilarReplacements({
      departingPlayer,
      candidates,
      shortlistAdviceByUid,
    });
  }, [isOpen, departingPlayer, candidates, shortlistAdviceByUid]);

  const filteredCandidates = useMemo(() => {
    if (activeFilter === 'budget_ready') {
      return rankedCandidates.filter((item) => item.passesBudgetGate === true);
    }
    if (activeFilter === 'u26') {
      return rankedCandidates.filter(
        (item) =>
          typeof item.target.age === 'number' && item.target.age > 0 && item.target.age <= 26,
      );
    }
    return rankedCandidates;
  }, [rankedCandidates, activeFilter]);

  if (!isOpen || !departingPlayer) return null;

  const isGk = isGoalkeeperPosition(departingPlayer.position);
  const attrPoolLabel = isGk ? '35 Goalkeeper Attributes' : '36 Outfield Attributes';

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[60] flex justify-end bg-slate-950/75 backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(event) => trapTabKey(event, drawerRef.current, document.activeElement)}
        className="relative flex h-full max-h-full short-viewport:max-h-full w-full max-w-[440px] flex-col overflow-y-auto overscroll-contain border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl outline-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        data-testid="find-similar-drawer"
      >
        {/* Pinned Compact Header: Title & Close Button Only */}
        <div
          data-testid="find-similar-header"
          className="shrink-0 sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/95 px-4 py-3 short-viewport:py-2"
        >
          <SectionHeading
            level={2}
            scale="section"
            id={titleId}
            className="min-w-0 flex-1 text-slate-900 dark:text-white truncate"
          >
            Similar to {departingPlayer.name}
          </SectionHeading>
          <IconButton
            aria-label="Close similar replacements drawer"
            onClick={onClose}
            className="shrink-0 min-h-11 min-w-11 desktop-shell:min-h-8 desktop-shell:min-w-8 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </div>

        {/* Scrollable Subtitle & Filter Chips Strip */}
        <div className="shrink-0 border-b border-slate-200 dark:border-slate-800 px-4 py-2 space-y-2">
          <p className="type-meta font-mono text-slate-600 dark:text-slate-400">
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
                  onClick={() => setActiveFilter(option.id)}
                  className={`min-h-11 desktop-shell:min-h-8 inline-flex items-center justify-center rounded-lg border px-3 py-1 type-meta font-semibold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800'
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
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-4 text-center space-y-2">
              <Search aria-hidden="true" className="mx-auto h-5 w-5 text-slate-400" />
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                No compatible {isGk ? 'goalkeeper' : 'outfield'} candidates in your shortlist pool
              </p>
              <p className="type-meta text-slate-600 dark:text-slate-400">
                Import a Football Manager save with shortlisted players or scouting views to rank
                like-for-like replacements here.
              </p>
            </div>
          </div>
        ) : filteredCandidates.length === 0 ? (
          <div className="flex-1 min-h-[11rem] desktop-shell:min-h-0 short-viewport:min-h-[11rem] overflow-y-auto overscroll-contain p-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-4 text-center space-y-3">
              <p className="text-xs font-semibold text-slate-900 dark:text-white">
                No candidates match this filter
              </p>
              <p className="type-meta text-slate-600 dark:text-slate-400">
                {rankedCandidates.length} compatible candidate
                {rankedCandidates.length === 1 ? '' : 's'} available under All Candidates.
              </p>
              <button
                type="button"
                onClick={() => setActiveFilter('all')}
                className="min-h-11 desktop-shell:min-h-8 inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/70 px-3 py-1 type-meta font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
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
                  target.currentClub?.trim() || (target.isFreeAgent ? 'Free Agent' : MISSING_VALUE);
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

                return (
                  <div
                    key={target.uid}
                    className={index < filteredCandidates.length - 1 ? 'pb-3' : undefined}
                  >
                    <article
                      className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-4 space-y-3"
                      data-testid={`similar-candidate-${target.uid}`}
                    >
                      {/* Candidate Header Row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              {target.name}
                            </span>
                            <span className="rounded-md bg-slate-200 dark:bg-slate-800 px-2 py-0.5 type-meta font-mono font-semibold text-slate-700 dark:text-slate-200">
                              {target.primaryPosition}
                            </span>
                          </div>
                          <div className="mt-1 type-meta text-slate-600 dark:text-slate-400 tabular-nums">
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        {passesBudgetGate === true && (
                          <StatusBadge tone="positive">Budget-Ready</StatusBadge>
                        )}
                        {passesBudgetGate === false && (
                          <StatusBadge tone="warning">Budget Blocked</StatusBadge>
                        )}
                        {similarity.isLowConfidence && (
                          <StatusBadge tone="warning">
                            <AlertTriangle aria-hidden="true" className="mr-1 inline h-3 w-3" />
                            {similarity.confidenceLabel}
                          </StatusBadge>
                        )}
                        {item.ageDelta !== null && item.ageDelta < 0 && (
                          <StatusBadge tone="info">{Math.abs(item.ageDelta)}y younger</StatusBadge>
                        )}
                      </div>

                      {/* Top Matching Visible Attributes + Key Gaps */}
                      {(similarity.topMatchingAttributes.length > 0 ||
                        similarity.keyGaps.length > 0) && (
                        <div className="flex flex-wrap gap-1.5">
                          {similarity.topMatchingAttributes.map((attr) => (
                            <span
                              key={attr.key}
                              className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 type-meta font-mono text-emerald-700 dark:text-emerald-300 tabular-nums"
                            >
                              {attr.label} {attr.candidateValue}/20
                            </span>
                          ))}
                          {similarity.keyGaps.slice(0, 1).map((gap) => (
                            <span
                              key={gap.key}
                              className="rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 px-2 py-0.5 type-meta font-mono text-slate-700 dark:text-slate-300 tabular-nums"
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
                          onClick={() => onOpenShortlistTarget(target)}
                          className="flex-1"
                        >
                          Open Profile
                        </PrimaryButton>
                        {onCompareCandidate && (
                          <button
                            type="button"
                            onClick={() => onCompareCandidate(target, departingPlayer)}
                            className="min-h-11 desktop-shell:min-h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 px-3 py-1 type-meta font-semibold text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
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
      </div>
    </div>
  );
};
