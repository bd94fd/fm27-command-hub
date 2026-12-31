/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Sign a Mentor — Marginal-Gain External Mentor Market Finder Panel (R605).
 * Ranks up to 10 affordable external signings by marginal mentoring plan gain,
 * flags the Best Value pick, and supports Track Target & Ask Analyst actions.
 * Strictly visible FM27 fields only — zero raw CA/PA or hidden attributes.
 */

import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { BookmarkCheck, BookmarkPlus, MessageSquare, RotateCcw, Search } from 'lucide-react';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ClubFinancialInput } from '../utils/transferAudit';
import type { DecodedMentoringGroup } from '../utils/mentoringOptimizer';
import {
  countUncachedMentorMarketCandidates,
  DEFAULT_MENTOR_MARKET_MAX_AGE,
  MENTOR_MARKET_ASYNC_SLICE_BUDGET_MS,
  MENTOR_MARKET_SYNC_SIMULATION_THRESHOLD,
  prepareMentorMarketIndex,
  queryMentorMarketIndex,
  queryMentorMarketIndexAsync,
  type MentorMarketSearchResult,
  type MentorMarketSigningCandidate,
} from '../utils/mentoringMapAndMarket';
import { useCurrency } from '../context/CurrencyContext';
import { formatCompactCurrency, formatCompactWeeklyWage, MISSING_VALUE } from '../utils/formatting';
import { isScoutTargetTracked } from '../services/fmStorage';
import { captureEvent } from '../utils/telemetry';
import { DisclosureButton } from './DisclosureButton';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { SectionHeading } from './ui/SectionHeading';
import { StatusBadge } from './ui/StatusBadge';

export interface MentoringMarketFinderProps {
  players: readonly PlayerRecord[];
  recruitmentTargets: readonly RecruitmentTarget[];
  existingGroups: readonly DecodedMentoringGroup[];
  finances?: ClubFinancialInput | null;
  saveDate?: string;
  trackedTargets?: RecruitmentTarget[];
  onToggleTrackTarget?: (target: RecruitmentTarget) => void;
  onAskAnalyst?: (prompt: string) => void;
}

const EMPTY_TRACKED_TARGETS: RecruitmentTarget[] = [];
const FILTER_DEBOUNCE_MS = 160;
const DEFAULT_VISIBLE_CANDIDATES = 3;

interface DebouncedMarketFilters {
  maxFee: number | null;
  maxWageWeekly: number | null;
  maxAge: number;
}

function parseOptionalPositiveNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

function deriveInitialMaxFeeInput(finances?: ClubFinancialInput | null): string {
  const budget = finances?.transferBudgetRemaining;
  if (typeof budget === 'number' && Number.isFinite(budget) && budget >= 0) {
    return String(Math.round(budget));
  }
  return '';
}

function deriveInitialMaxWageInput(finances?: ClubFinancialInput | null): string {
  const budget = finances?.wageBudgetWeekly;
  const payroll = finances?.wagePayrollWeekly;
  if (typeof budget === 'number' && Number.isFinite(budget) && budget > 0) {
    const headroom =
      typeof payroll === 'number' && Number.isFinite(payroll) && payroll >= 0
        ? Math.max(0, budget - payroll)
        : Math.round(budget * 0.15);
    if (headroom > 0) {
      return String(Math.round(headroom));
    }
  }
  return '';
}

export const MentoringMarketFinder: React.FC<MentoringMarketFinderProps> = ({
  players,
  recruitmentTargets,
  existingGroups,
  finances = null,
  saveDate,
  trackedTargets = EMPTY_TRACKED_TARGETS,
  onToggleTrackTarget,
  onAskAnalyst,
}) => {
  const { currencySymbol } = useCurrency();
  const candidateListId = useId();
  const [maxFeeInput, setMaxFeeInput] = useState<string>(() => deriveInitialMaxFeeInput(finances));
  const [maxWageInput, setMaxWageInput] = useState<string>(() =>
    deriveInitialMaxWageInput(finances),
  );
  const [maxAgeInput, setMaxAgeInput] = useState<string>(String(DEFAULT_MENTOR_MARKET_MAX_AGE));
  const [showAllCandidates, setShowAllCandidates] = useState<boolean>(false);

  const parsedMaxFee = useMemo(() => parseOptionalPositiveNumber(maxFeeInput), [maxFeeInput]);
  const parsedMaxWage = useMemo(() => parseOptionalPositiveNumber(maxWageInput), [maxWageInput]);
  const parsedMaxAge = useMemo(() => {
    const parsed = parseOptionalPositiveNumber(maxAgeInput);
    return parsed !== null && parsed >= 22 ? Math.round(parsed) : DEFAULT_MENTOR_MARKET_MAX_AGE;
  }, [maxAgeInput]);

  const [debouncedFilters, setDebouncedFilters] = useState<DebouncedMarketFilters>(() => ({
    maxFee: parseOptionalPositiveNumber(deriveInitialMaxFeeInput(finances)),
    maxWageWeekly: parseOptionalPositiveNumber(deriveInitialMaxWageInput(finances)),
    maxAge: DEFAULT_MENTOR_MARKET_MAX_AGE,
  }));
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (
      debouncedFilters.maxFee === parsedMaxFee &&
      debouncedFilters.maxWageWeekly === parsedMaxWage &&
      debouncedFilters.maxAge === parsedMaxAge
    ) {
      return;
    }
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      setDebouncedFilters({
        maxFee: parsedMaxFee,
        maxWageWeekly: parsedMaxWage,
        maxAge: parsedMaxAge,
      });
    }, FILTER_DEBOUNCE_MS);
    return () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [parsedMaxFee, parsedMaxWage, parsedMaxAge, debouncedFilters]);

  const flushFilterDebounce = () => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setDebouncedFilters((prev) =>
      prev.maxFee === parsedMaxFee &&
      prev.maxWageWeekly === parsedMaxWage &&
      prev.maxAge === parsedMaxAge
        ? prev
        : {
            maxFee: parsedMaxFee,
            maxWageWeekly: parsedMaxWage,
            maxAge: parsedMaxAge,
          },
    );
  };

  const deferredFilters = useDeferredValue(debouncedFilters);

  const marketIndex = useMemo(
    () => prepareMentorMarketIndex(players, recruitmentTargets, existingGroups, saveDate),
    [players, recruitmentTargets, existingGroups, saveDate],
  );

  const filterQueryOptions = useMemo(
    () => ({
      maxFee: deferredFilters.maxFee,
      maxWageWeekly: deferredFilters.maxWageWeekly,
      maxAge: deferredFilters.maxAge,
    }),
    [deferredFilters.maxFee, deferredFilters.maxWageWeekly, deferredFilters.maxAge],
  );

  const syncSearchResult = useMemo<MentorMarketSearchResult | null>(() => {
    if (
      typeof window === 'undefined' ||
      countUncachedMentorMarketCandidates(marketIndex, filterQueryOptions) <=
        MENTOR_MARKET_SYNC_SIMULATION_THRESHOLD
    ) {
      return queryMentorMarketIndex(marketIndex, filterQueryOptions);
    }
    return null;
  }, [marketIndex, filterQueryOptions]);

  const [asyncSearchState, setAsyncSearchState] = useState<{
    index: typeof marketIndex;
    options: typeof filterQueryOptions;
    result: MentorMarketSearchResult;
  } | null>(null);

  useEffect(() => {
    if (syncSearchResult !== null) return;
    const controller = new AbortController();
    void (async () => {
      const nextResult = await queryMentorMarketIndexAsync(marketIndex, filterQueryOptions, {
        signal: controller.signal,
        sliceBudgetMs: MENTOR_MARKET_ASYNC_SLICE_BUDGET_MS,
      });
      if (!controller.signal.aborted && nextResult) {
        setAsyncSearchState({
          index: marketIndex,
          options: filterQueryOptions,
          result: nextResult,
        });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [syncSearchResult, marketIndex, filterQueryOptions]);

  const isCurrentAsyncResult =
    asyncSearchState !== null &&
    asyncSearchState.index === marketIndex &&
    asyncSearchState.options === filterQueryOptions;
  const searchResult: MentorMarketSearchResult | null =
    syncSearchResult ?? (isCurrentAsyncResult ? asyncSearchState.result : null);
  const isSearching = searchResult === null;

  const hasCustomFilter =
    maxFeeInput.trim() !== '' ||
    maxWageInput.trim() !== '' ||
    maxAgeInput.trim() !== String(DEFAULT_MENTOR_MARKET_MAX_AGE);

  const handleResetFilters = () => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setMaxFeeInput('');
    setMaxWageInput('');
    setMaxAgeInput(String(DEFAULT_MENTOR_MARKET_MAX_AGE));
    setDebouncedFilters({
      maxFee: null,
      maxWageWeekly: null,
      maxAge: DEFAULT_MENTOR_MARKET_MAX_AGE,
    });
  };

  const filterStatusMessage =
    recruitmentTargets.length === 0
      ? '0 external targets loaded.'
      : isSearching
        ? 'Ranking external mentors…'
        : searchResult.candidates.length === 0
          ? searchResult.missingAttributeCount === searchResult.totalTargetsCount
            ? 'Imported targets are missing visible personality and Determination.'
            : '0 external mentors match the current filters.'
          : `${searchResult.candidates.length} external ${
              searchResult.candidates.length === 1 ? 'mentor' : 'mentors'
            } match the current filters.`;

  const filterStatusKey = isSearching
    ? 'searching'
    : `${recruitmentTargets.length}|${searchResult.candidates.length}|${searchResult.missingAttributeCount}|${deferredFilters.maxFee ?? 'any'}|${deferredFilters.maxWageWeekly ?? 'any'}|${deferredFilters.maxAge}`;

  const formatCostSummary = (candidate: MentorMarketSigningCandidate): string => {
    const feePart = candidate.isFreeAgent
      ? 'Free Agent'
      : candidate.effectiveFee === null
        ? 'Fee Unknown'
        : formatCompactCurrency(candidate.effectiveFee, currencySymbol);
    const wagePart =
      candidate.effectiveWageWeekly !== null && candidate.effectiveWageWeekly > 0
        ? formatCompactWeeklyWage(candidate.effectiveWageWeekly, currencySymbol)
        : 'Wage TBD';
    return `${feePart} · ${wagePart}`;
  };

  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <SectionHeading level={3} scale="card" className="text-slate-100">
            Sign a Mentor
          </SectionHeading>
          <p className="type-meta text-slate-400">Sorted by marginal plan gain</p>
        </div>
        {hasCustomFilter && (
          <button
            type="button"
            onClick={handleResetFilters}
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1 type-meta font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Clear filters</span>
          </button>
        )}
      </div>

      {/* Compact Budget, Wage, and Max Age Filter Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 items-start gap-2 rounded-lg border border-slate-800 surface-recessed p-3">
        <label className="flex flex-col gap-1 min-w-0">
          <span className="type-label uppercase tracking-wider text-slate-400 whitespace-nowrap">
            Max Fee
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={100000}
            value={maxFeeInput}
            onChange={(e) => setMaxFeeInput(e.target.value)}
            onBlur={flushFilterDebounce}
            placeholder="Any fee"
            className="min-h-[44px] desktop-shell:min-h-[36px] w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium tabular-nums text-slate-100 placeholder:text-slate-400"
          />
          {parsedMaxFee !== null && (
            <span
              title={formatCompactCurrency(parsedMaxFee, currencySymbol)}
              className="type-meta font-mono tabular-nums text-slate-400 truncate"
            >
              {formatCompactCurrency(parsedMaxFee, currencySymbol)}
            </span>
          )}
        </label>

        <label className="flex flex-col gap-1 min-w-0">
          <span className="type-label uppercase tracking-wider text-slate-400 whitespace-nowrap">
            Max Wage
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={1000}
            value={maxWageInput}
            onChange={(e) => setMaxWageInput(e.target.value)}
            onBlur={flushFilterDebounce}
            placeholder="Any wage"
            className="min-h-[44px] desktop-shell:min-h-[36px] w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium tabular-nums text-slate-100 placeholder:text-slate-400"
          />
          {parsedMaxWage !== null && (
            <span
              title={formatCompactWeeklyWage(parsedMaxWage, currencySymbol)}
              className="type-meta font-mono tabular-nums text-slate-400 truncate"
            >
              {formatCompactWeeklyWage(parsedMaxWage, currencySymbol)}
            </span>
          )}
        </label>

        <label className="flex flex-col gap-1 min-w-0">
          <span className="type-label uppercase tracking-wider text-slate-400 whitespace-nowrap">
            Max Age
          </span>
          <input
            type="number"
            inputMode="numeric"
            min={22}
            max={45}
            step={1}
            value={maxAgeInput}
            onChange={(e) => setMaxAgeInput(e.target.value)}
            onBlur={flushFilterDebounce}
            className="min-h-[44px] desktop-shell:min-h-[36px] w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-medium tabular-nums text-slate-100"
          />
        </label>
      </div>

      {/* Persistent polite live region for settled deferred filter updates */}
      <FilterResultsStatus
        message={filterStatusMessage}
        changeKey={filterStatusKey}
        testId="mentor-market-filter-status"
      />

      {/* Results or Empty States */}
      {recruitmentTargets.length === 0 ? (
        <div className="rounded-lg border border-slate-800 surface-recessed p-4 text-xs space-y-1.5 text-slate-300">
          <div className="flex items-center gap-1.5 font-semibold text-slate-100">
            <Search className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
            <span>No external targets loaded</span>
          </div>
          <p className="type-body">
            Import a full FM27 save or scouting shortlist to rank affordable senior mentors by
            marginal mentoring plan gain.
          </p>
        </div>
      ) : isSearching ? (
        <div
          aria-busy="true"
          data-testid="mentor-market-loading"
          className="rounded-lg border border-slate-800 surface-recessed p-4 text-xs text-slate-300"
        >
          <p className="type-body">Ranking external mentors…</p>
        </div>
      ) : searchResult.candidates.length === 0 ? (
        <div className="rounded-lg border border-slate-800 surface-recessed p-4 text-xs space-y-2 text-slate-300">
          <div className="font-semibold text-slate-100">
            {searchResult.missingAttributeCount === searchResult.totalTargetsCount
              ? 'Imported targets lack visible personality & Determination'
              : 'No external mentors improve the current plan within these filters'}
          </div>
          <p className="type-body">
            {searchResult.missingAttributeCount === searchResult.totalTargetsCount
              ? 'Include visible Personality or Determination columns in your scouting view export to rank mentor signings.'
              : 'Try widening the Max Fee, Max Wage, or Max Age filters, or ensure your squad has unassigned U21 prospects ready for mentoring.'}
          </p>
          {hasCustomFilter && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reset filters</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div id={candidateListId} className="space-y-2">
            {(showAllCandidates
              ? searchResult.candidates
              : searchResult.candidates.slice(0, DEFAULT_VISIBLE_CANDIDATES)
            ).map((candidate) => {
              const isTracked = isScoutTargetTracked(trackedTargets, candidate.target);
              return (
                <article
                  key={candidate.candidateId}
                  data-testid="mentor-market-card"
                  className="rounded-lg border border-slate-800 surface-recessed p-3 space-y-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-slate-100">{candidate.name}</span>
                      <span className="type-meta tabular-nums text-slate-400">
                        ({candidate.position}, {candidate.age}y · {formatCostSummary(candidate)})
                      </span>
                      {candidate.isBestValue && (
                        <StatusBadge tone="info" size="xs">
                          Best Value
                        </StatusBadge>
                      )}
                    </div>
                    <StatusBadge tone="positive" size="xs" className="shrink-0 tabular-nums">
                      +{candidate.marginalGain.toFixed(1)} pts
                    </StatusBadge>
                  </div>

                  <p className="type-meta tabular-nums text-slate-300">
                    {candidate.personality} · Det {candidate.determination ?? MISSING_VALUE} · Ldr{' '}
                    {candidate.leadership ?? MISSING_VALUE} · {candidate.groupImpactLabel}
                  </p>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                    {onAskAnalyst && (
                      <button
                        type="button"
                        onClick={() => {
                          captureEvent('mentoring_market_action', { action: 'analyst_handoff' });
                          onAskAnalyst(
                            `Evaluate signing ${candidate.name} (${candidate.position}, ${candidate.age}y, ${candidate.personality}, Det ${candidate.determination ?? MISSING_VALUE}, Ldr ${candidate.leadership ?? MISSING_VALUE}) as a mentoring upgrade (+${candidate.marginalGain.toFixed(1)} pts, ${candidate.groupImpactLabel}).`,
                          );
                        }}
                        className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/20 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Ask Analyst</span>
                      </button>
                    )}
                    {onToggleTrackTarget && (
                      <button
                        type="button"
                        aria-pressed={isTracked}
                        onClick={() => {
                          captureEvent('mentoring_market_action', {
                            action: 'track_toggled',
                            tracked: !isTracked,
                          });
                          onToggleTrackTarget(candidate.target);
                        }}
                        className={`min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                          isTracked
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                            : 'border-slate-700 bg-slate-900/70 text-slate-200 hover:border-sky-500/50 hover:text-sky-300'
                        }`}
                      >
                        {isTracked ? (
                          <>
                            <BookmarkCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Tracking</span>
                          </>
                        ) : (
                          <>
                            <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Track Target</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {searchResult.candidates.length > DEFAULT_VISIBLE_CANDIDATES && (
            <DisclosureButton
              expanded={showAllCandidates}
              controlsId={candidateListId}
              alwaysMounted={true}
              onClick={() => setShowAllCandidates((prev) => !prev)}
              className="w-full min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              {showAllCandidates ? 'Show fewer' : `Show all (${searchResult.candidates.length})`}
            </DisclosureButton>
          )}
        </div>
      )}
    </div>
  );
};
