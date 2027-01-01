/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Action-First Transfers "Decisions" View (R139).
 * Replaces 4 separate hunting tabs (Expiring, Loans, Needs, Move-On Advice)
 * with 4 clean collapsible Action Queues showing live counts upfront, with
 * the first non-empty urgent queue expanded by default.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { DisclosureButton } from '../DisclosureButton';
import {
  ArrowRight,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Layers,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ContractCentreSummary, ContractDecision } from '../../utils/contractExpiryCentre';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import type { SellHighCandidate, SellHighTimingReport } from '../../utils/sellHighTiming';
import type {
  ContractHorizonSummary,
  ContractHorizonTier,
  PositionalNeed,
  SquadAudit,
} from './recruitmentTypes';
import type {
  DecisionQueueId,
  TransferDecisionsSummary,
} from '../../utils/transferDecisionsQueues';
import type { LoanWatchSummary } from '../../utils/loanWatch';
import type { PostDealBudgetLedger } from '../../utils/postDealBudgetLedger';
import { formatAge } from '../../utils/displayValue';
import { formatCompactCurrency, formatStarRating, formatWeeklyWage } from '../../utils/formatting';
import { MobilePlayerCard } from '../mobile/MobilePlayerCard';
import { WindowTransferPlannerPanel } from './WindowTransferPlannerPanel';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import type { SemanticTone } from '../../design/statusTokens';
import { useCurrency } from '../../context/CurrencyContext';
import { InlineLazyFallback, LazyBoundary } from '../LazyBoundary';
import { createRetryableLazy } from '../../utils/lazyModuleCache';
import type { DecisionsFocusSection, SectionFocusRequest } from '../../utils/managerActionRadar';
import { captureEvent } from '../../utils/telemetry';
import { prefersReducedMotion } from '../../utils/viewportBreakpoints';

const ContractExpiryCentre = createRetryableLazy(
  () => import('./ContractExpiryCentre').then((m) => ({ default: m.ContractExpiryCentre })),
  'TransferDecisionsView:ContractExpiryCentre',
);
const ContractHorizonView = createRetryableLazy(
  () => import('./ContractHorizonView').then((m) => ({ default: m.ContractHorizonView })),
  'TransferDecisionsView:ContractHorizonView',
);
const LoanStrategyView = createRetryableLazy(
  () => import('./LoanStrategyView').then((m) => ({ default: m.LoanStrategyView })),
  'TransferDecisionsView:LoanStrategyView',
);
const PositionalDepthView = createRetryableLazy(
  () => import('./PositionalDepthView').then((m) => ({ default: m.PositionalDepthView })),
  'TransferDecisionsView:PositionalDepthView',
);

export interface TransferDecisionsViewProps {
  decisions: TransferDecisionsSummary;
  audit: SquadAudit;
  contractCentre: ContractCentreSummary;
  contractHorizonSummary: ContractHorizonSummary;
  contractHorizonTier: ContractHorizonTier;
  setContractHorizonTier: React.Dispatch<React.SetStateAction<ContractHorizonTier>>;
  thinPositions: PositionalNeed[];
  promoteInternalPositions: PositionalNeed[];
  successionGapPositions: PositionalNeed[];
  overstockedPositions: PositionalNeed[];
  shortlistByBucketCode: Record<string, ShortlistTargetAdvice[]>;
  scoutedTargets: RecruitmentTarget[];
  realisticLoanCount?: number | null;
  onSetContractDecision: (key: string, decision: ContractDecision | null) => void;
  onClearContractPlan: () => void;
  onSelectPlayerById: (id: string) => void;
  onSelectPlayer: (player: PlayerRecord) => void;
  onFindSimilar?: (player: PlayerRecord) => void;
  onFindSimilarById?: (id: string) => void;
  onOpenShortlistTarget: (target: RecruitmentTarget) => void;
  onJumpToLoanTargets: (bucketCode?: string) => void;
  onAskAnalyst?: (prompt: string) => void;
  onRequestFullSync?: () => void;
  loanWatch?: LoanWatchSummary | null;
  sellHighReport?: SellHighTimingReport | null;
  onViewSaveDiff?: () => void;
  onOpenFinances?: () => void;
  fastSync?: boolean;
  gapsQueueOpen?: boolean;
  onGapsQueueOpenChange?: (isOpen: boolean) => void;
  loansQueueOpen?: boolean;
  onLoansQueueOpenChange?: (isOpen: boolean) => void;
  windowPlannerOpen?: boolean;
  onWindowPlannerOpenChange?: (isOpen: boolean) => void;
  shortlistAuditReady?: boolean;
  postDealBudgetLedger?: PostDealBudgetLedger | null;
  focusRequest?: SectionFocusRequest<DecisionsFocusSection> | null;
  onConsumeFocusRequest?: (requestId: number) => void;
}

const TransferDecisionsViewInner: React.FC<TransferDecisionsViewProps> = ({
  decisions,
  audit,
  contractCentre,
  contractHorizonSummary,
  contractHorizonTier,
  setContractHorizonTier,
  thinPositions,
  promoteInternalPositions,
  successionGapPositions,
  overstockedPositions,
  shortlistByBucketCode,
  scoutedTargets,
  realisticLoanCount = null,
  onSetContractDecision,
  onClearContractPlan,
  onSelectPlayerById,
  onSelectPlayer,
  onFindSimilar,
  onFindSimilarById,
  onOpenShortlistTarget,
  onJumpToLoanTargets,
  onAskAnalyst,
  onRequestFullSync,
  loanWatch = null,
  sellHighReport = null,
  onViewSaveDiff,
  onOpenFinances,
  fastSync = false,
  gapsQueueOpen,
  onGapsQueueOpenChange,
  loansQueueOpen,
  onLoansQueueOpenChange,
  windowPlannerOpen,
  onWindowPlannerOpenChange,
  shortlistAuditReady = true,
  postDealBudgetLedger = null,
  focusRequest = null,
  onConsumeFocusRequest,
}) => {
  const { currencySymbol } = useCurrency();
  const [sellHighFilter, setSellHighFilter] = useState<'all' | 'multi'>('all');
  const queueHeaderRefs = useRef<Partial<Record<DecisionQueueId, HTMLElement | null>>>({});
  const lastHandledFocusIdRef = useRef<number | null>(null);
  const buildDefaultQueues = (defaultQueue: DecisionQueueId): Record<DecisionQueueId, boolean> => ({
    expiring: defaultQueue === 'expiring',
    sell_high: defaultQueue === 'sell_high',
    move_on: defaultQueue === 'move_on',
    loans: defaultQueue === 'loans',
    gaps: defaultQueue === 'gaps',
  });
  const queuePanelIdPrefix = useId();
  const [openQueues, setOpenQueues] = useState<Record<DecisionQueueId, boolean>>(() =>
    buildDefaultQueues(decisions.defaultOpenQueue),
  );

  useEffect(() => {
    setOpenQueues(buildDefaultQueues(decisions.defaultOpenQueue));
  }, [decisions.defaultOpenQueue]);

  useEffect(() => {
    if (!focusRequest || focusRequest.requestId <= 0) return;
    if (lastHandledFocusIdRef.current === focusRequest.requestId) return;
    lastHandledFocusIdRef.current = focusRequest.requestId;

    const targetQueue: DecisionQueueId =
      focusRequest.section === 'decisions_loans' ? 'loans' : 'expiring';
    setOpenQueues((prev) => ({ ...prev, [targetQueue]: true }));
    if (targetQueue === 'loans') {
      onLoansQueueOpenChange?.(true);
    }
    const headerEl = queueHeaderRefs.current[targetQueue];
    if (headerEl && typeof headerEl.scrollIntoView === 'function') {
      headerEl.scrollIntoView({
        behavior: prefersReducedMotion() ? 'instant' : 'smooth',
        block: 'start',
      });
    }
    onConsumeFocusRequest?.(focusRequest.requestId);
  }, [focusRequest, onLoansQueueOpenChange, onConsumeFocusRequest]);

  const sellHighAllCandidates = sellHighReport?.candidates ?? [];
  const sellHighMultiCandidates = sellHighReport?.multiSaveCandidates ?? [];
  const sellHighVisibleCandidates: SellHighCandidate[] =
    sellHighFilter === 'multi' ? sellHighMultiCandidates : sellHighAllCandidates;
  const sellHighTotalSignals = sellHighReport?.totalSignalsEvaluated ?? 4;
  const hasMultiSaveHistory = Boolean(sellHighReport?.hasMultiSaveHistory);

  const getQueueItemCount = (id: DecisionQueueId): number => {
    switch (id) {
      case 'expiring':
        return decisions.expiringCount;
      case 'sell_high':
        return sellHighAllCandidates.length;
      case 'move_on':
        return decisions.moveOnItems.length;
      case 'loans':
        return decisions.loansCount;
      case 'gaps':
        return decisions.gapsCount;
    }
  };

  const toggleQueue = (id: DecisionQueueId) => {
    const controlled = id === 'gaps' ? gapsQueueOpen : id === 'loans' ? loansQueueOpen : undefined;
    const notify =
      id === 'gaps' ? onGapsQueueOpenChange : id === 'loans' ? onLoansQueueOpenChange : undefined;
    const currentlyOpen = controlled !== undefined ? controlled : openQueues[id];
    const nextOpen = !currentlyOpen;
    captureEvent('transfer_decision_queue_toggled', {
      queue: id,
      expanded: nextOpen,
      item_count: getQueueItemCount(id),
    });
    setOpenQueues((prev) => ({ ...prev, [id]: nextOpen }));
    notify?.(nextOpen);
  };

  const handleSellHighFilterChange = (nextFilter: 'all' | 'multi') => {
    if (sellHighFilter === nextFilter) return;
    setSellHighFilter(nextFilter);
    captureEvent('transfer_decision_action_clicked', {
      queue: 'sell_high',
      action: nextFilter === 'multi' ? 'filter_multi' : 'filter_all',
      has_multi_save_history: hasMultiSaveHistory,
      visible_count:
        nextFilter === 'multi' ? sellHighMultiCandidates.length : sellHighAllCandidates.length,
    });
  };

  const queues: readonly {
    id: DecisionQueueId;
    title: string;
    subtitle: string;
    count: number;
    tone: SemanticTone;
    icon: React.ReactNode;
    renderBody: () => React.ReactNode;
  }[] = [
    {
      id: 'expiring',
      title: 'Contracts Expiring (≤12m)',
      subtitle:
        decisions.expiringCount > 0
          ? `${contractCentre.playerCount} players${contractCentre.staffCount > 0 ? ` · ${contractCentre.staffCount} staff` : ''} due within 12 months`
          : 'No contracts expiring within 12 months',
      count: decisions.expiringCount,
      tone: decisions.expiringCount > 0 ? 'critical' : 'neutral',
      icon: <CalendarClock aria-hidden="true" className="h-4 w-4 text-rose-400 shrink-0" />,
      renderBody: () => (
        <div className="space-y-3">
          <LazyBoundary
            scopeLabel="Contract Expiry Centre"
            mode="inline"
            fallback={<InlineLazyFallback label="Contract Expiry Centre" />}
          >
            <ContractExpiryCentre
              summary={contractCentre}
              onSetDecision={onSetContractDecision}
              onSelectPlayer={onSelectPlayerById}
              onFindSimilar={
                onFindSimilarById ??
                (onFindSimilar
                  ? (playerId: string) => {
                      const match = audit.playerAdvice.find(
                        (entry) => entry.player.id === playerId,
                      );
                      if (match) onFindSimilar(match.player);
                    }
                  : undefined)
              }
              onClearAll={onClearContractPlan}
              embedded
            />
          </LazyBoundary>
          <LazyBoundary
            scopeLabel="Contract Horizon"
            mode="inline"
            fallback={<InlineLazyFallback label="Contract Horizon" />}
          >
            <ContractHorizonView
              contractHorizonSummary={contractHorizonSummary}
              contractHorizonTier={contractHorizonTier}
              setContractHorizonTier={setContractHorizonTier}
              onSelectPlayer={onSelectPlayer}
              fastSync={fastSync}
            />
          </LazyBoundary>
        </div>
      ),
    },
    {
      id: 'sell_high',
      title: 'Sell-High Timing',
      subtitle:
        sellHighAllCandidates.length > 0
          ? `${sellHighAllCandidates.length} peaking ${sellHighAllCandidates.length === 1 ? 'player' : 'players'} flagged across ${sellHighTotalSignals} ${sellHighReport?.hasMultiSaveHistory ? 'single-save and multi-save' : 'single-save'} signals`
          : 'No peak-value sell-high timing signals right now',
      count: sellHighAllCandidates.length,
      tone: sellHighAllCandidates.length > 0 ? 'warning' : 'neutral',
      icon: <TrendingUp aria-hidden="true" className="h-4 w-4 text-amber-400 shrink-0" />,
      renderBody: () => (
        <div className="space-y-3" data-testid="sell-high-timing-queue">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Sell-high signal filter"
              className="inline-flex flex-wrap max-w-full items-center rounded-lg border border-slate-700/80 surface-recessed p-1"
            >
              <button
                type="button"
                aria-pressed={sellHighFilter === 'all'}
                onClick={() => handleSellHighFilterChange('all')}
                className={`min-h-[44px] desktop-shell:min-h-[36px] rounded-md px-3 text-xs font-medium transition cursor-pointer ${
                  sellHighFilter === 'all'
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                All {sellHighTotalSignals} Signals
              </button>
              <button
                type="button"
                aria-pressed={sellHighFilter === 'multi'}
                onClick={() => handleSellHighFilterChange('multi')}
                className={`min-h-[44px] desktop-shell:min-h-[36px] rounded-md px-3 text-xs font-medium transition cursor-pointer ${
                  sellHighFilter === 'multi'
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Multi-Save Only
              </button>
            </div>

            {onViewSaveDiff && (
              <button
                type="button"
                onClick={() => {
                  captureEvent('transfer_decision_action_clicked', {
                    queue: 'sell_high',
                    action: 'view_save_diff',
                    has_multi_save_history: hasMultiSaveHistory,
                    visible_count: sellHighVisibleCandidates.length,
                  });
                  onViewSaveDiff();
                }}
                className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1 rounded-lg px-3 text-xs font-medium text-sky-300 hover:bg-sky-500/10 transition cursor-pointer"
              >
                <span>View in Save Diff</span>
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
          </div>

          {sellHighVisibleCandidates.length === 0 ? (
            <div className="rounded-xl surface-recessed p-4 text-center text-xs text-slate-400">
              {sellHighFilter === 'multi'
                ? sellHighReport?.hasMultiSaveHistory
                  ? 'No owned players currently have a cross-snapshot value drawdown or stalled-growth spike.'
                  : 'Import at least two saves with owned-player values to unlock multi-save drawdown and stalled-growth signals.'
                : 'No permanent owned players currently trigger sell-high timing signals.'}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 divide-y divide-slate-800/80 overflow-hidden">
              {sellHighVisibleCandidates.map((candidate, idx) => {
                const rankLabel = String(idx + 1).padStart(2, '0');
                const visibleSignals = candidate.signals.slice(0, 3);
                const extraSignalCount = Math.max(
                  0,
                  candidate.signals.length - visibleSignals.length,
                );
                return (
                  <div
                    key={candidate.player.id}
                    className="px-4 py-3 grid grid-cols-1 lg:grid-cols-12 items-center gap-3 hover:bg-slate-800 transition"
                  >
                    <div className="lg:col-span-4 flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs text-slate-400 w-5 shrink-0 tabular-nums">
                        {rankLabel}
                      </span>
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            captureEvent('transfer_decision_action_clicked', {
                              queue: 'sell_high',
                              action: 'inspect_player',
                              has_multi_save_history: hasMultiSaveHistory,
                              visible_count: sellHighVisibleCandidates.length,
                            });
                            onSelectPlayer(candidate.player);
                          }}
                          className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center text-left text-sm font-semibold text-white hover:text-sky-300 truncate max-w-full cursor-pointer"
                        >
                          {candidate.player.name}
                        </button>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-slate-400 tabular-nums">
                          <span>{candidate.player.position}</span>
                          <span aria-hidden="true" className="text-slate-400">
                            |
                          </span>
                          <span>Age {formatAge(candidate.player.age)}</span>
                          <span aria-hidden="true" className="text-slate-400">
                            |
                          </span>
                          <span className="text-amber-300">
                            {formatStarRating(candidate.player.ability)}/
                            {formatStarRating(candidate.player.potential)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="lg:col-span-2 lg:text-right font-mono text-xs tabular-nums">
                      <div className="font-semibold text-white">
                        {formatCompactCurrency(candidate.currentValue, currencySymbol)}
                      </div>
                      {candidate.drawdownPct !== null && candidate.peakValue !== null ? (
                        <div className="text-rose-400 mt-0.5">
                          Peak {formatCompactCurrency(candidate.peakValue, currencySymbol)} (-
                          {candidate.drawdownPct}%)
                        </div>
                      ) : candidate.stalledDays !== null &&
                        candidate.stalledValueRisePct !== null ? (
                        <div className="text-amber-300 mt-0.5">
                          +{candidate.stalledValueRisePct}% · Stalled {candidate.stalledDays}d
                        </div>
                      ) : candidate.contractMonthsLeft !== null &&
                        candidate.contractMonthsLeft <= 12 ? (
                        <div className="text-slate-400 mt-0.5">
                          Exp {candidate.contractMonthsLeft}m ·{' '}
                          {formatWeeklyWage(candidate.player.wagePw, currencySymbol)}
                        </div>
                      ) : (
                        <div className="text-slate-400 mt-0.5">
                          {formatWeeklyWage(candidate.player.wagePw, currencySymbol)}
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-4 flex flex-wrap items-center gap-1.5 min-w-0">
                      {visibleSignals.map((sig) => (
                        <StatusBadge key={sig.id} tone={sig.tone} size="sm" wrap>
                          {sig.label}
                        </StatusBadge>
                      ))}
                      {extraSignalCount > 0 && (
                        <StatusBadge tone="neutral" size="sm" wrap>
                          +{extraSignalCount}
                        </StatusBadge>
                      )}
                    </div>

                    <div className="lg:col-span-2 flex flex-wrap items-center justify-between lg:justify-end gap-2">
                      <span
                        className="font-mono text-xs font-semibold text-white tabular-nums px-2 py-1 rounded-lg bg-slate-800 border border-slate-700"
                        title={`${candidate.signalCount} of ${sellHighTotalSignals} sell-high timing signals triggered`}
                      >
                        {candidate.signalCount}/{sellHighTotalSignals}
                      </span>
                      {onFindSimilar && (
                        <button
                          type="button"
                          onClick={() => {
                            captureEvent('transfer_decision_action_clicked', {
                              queue: 'sell_high',
                              action: 'find_similar',
                              has_multi_save_history: hasMultiSaveHistory,
                              visible_count: sellHighVisibleCandidates.length,
                            });
                            onFindSimilar(candidate.player);
                          }}
                          className="min-h-[44px] desktop-shell:min-h-[36px] px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 transition whitespace-normal text-center cursor-pointer"
                        >
                          Find Similar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'move_on',
      title: 'Move On & Wage Relief',
      subtitle:
        decisions.moveOnItems.length > 0
          ? `Projected relief: ${formatWeeklyWage(decisions.moveOnWeeklySavings, currencySymbol)}`
          : 'No surplus or move-on recommendations right now',
      count: decisions.moveOnItems.length,
      tone: decisions.moveOnItems.length > 0 ? 'warning' : 'neutral',
      icon: <TrendingDown aria-hidden="true" className="h-4 w-4 text-amber-400 shrink-0" />,
      renderBody: () =>
        decisions.moveOnItems.length === 0 ? (
          <div className="rounded-xl surface-recessed p-4 text-center text-xs text-slate-400">
            No players are currently flagged to sell, replace, or let expire.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {decisions.moveOnItems.map((item) => (
              <MobilePlayerCard
                key={item.player.id}
                player={item.player}
                verdictLabel={item.verdict}
                verdictTone={
                  item.verdict === 'Sell / Transfer List'
                    ? 'rose'
                    : item.verdict === 'Replace Before Selling'
                      ? 'amber'
                      : 'slate'
                }
                monthsLeft={item.monthsLeft}
                onSelect={(player) => {
                  captureEvent('transfer_decision_action_clicked', {
                    queue: 'move_on',
                    action: 'inspect_player',
                    visible_count: decisions.moveOnItems.length,
                  });
                  onSelectPlayer(player);
                }}
                onFindSimilar={
                  onFindSimilar
                    ? (player) => {
                        captureEvent('transfer_decision_action_clicked', {
                          queue: 'move_on',
                          action: 'find_similar',
                          visible_count: decisions.moveOnItems.length,
                        });
                        onFindSimilar(player);
                      }
                    : undefined
                }
              />
            ))}
          </div>
        ),
    },
    {
      id: 'loans',
      title: 'Loan Decisions',
      subtitle:
        decisions.loansCount > 0
          ? `${audit.loanAdvice.incomingLoanPriorities.length} in · ${audit.loanAdvice.developmentLoansOut.length} out · ${loanWatch ? loanWatch.totalActive : audit.loanAdvice.activeLoansMonitor.length} active`
          : 'No active loan recommendations',
      count: decisions.loansCount,
      tone: decisions.loansCount > 0 ? 'info' : 'neutral',
      icon: <Layers aria-hidden="true" className="h-4 w-4 text-sky-400 shrink-0" />,
      renderBody: () => (
        <LazyBoundary
          scopeLabel="Loan Decisions"
          mode="inline"
          fallback={<InlineLazyFallback label="Loan Decisions" />}
        >
          <LoanStrategyView
            audit={audit}
            scoutedTargets={scoutedTargets}
            realisticLoanCount={realisticLoanCount}
            onSelectPlayer={onSelectPlayer}
            onAskAnalyst={onAskAnalyst}
            onRequestFullSync={onRequestFullSync}
            onJumpToLoanTargets={onJumpToLoanTargets}
            loanWatch={loanWatch}
            onSelectPlayerById={onSelectPlayerById}
          />
        </LazyBoundary>
      ),
    },
    {
      id: 'gaps',
      title: 'Position Gaps & Succession',
      subtitle:
        decisions.gapsCount > 0
          ? `${thinPositions.length} thin · ${successionGapPositions.length} U23 succession`
          : 'Squad depth is balanced across positions',
      count: decisions.gapsCount,
      tone: decisions.gapsCount > 0 ? 'positive' : 'neutral',
      icon: <Target aria-hidden="true" className="h-4 w-4 text-emerald-400 shrink-0" />,
      renderBody: () => (
        <LazyBoundary
          scopeLabel="Position Gaps & Succession"
          mode="inline"
          fallback={<InlineLazyFallback label="Position Gaps & Succession" />}
        >
          <PositionalDepthView
            audit={audit}
            thinPositions={thinPositions}
            promoteInternalPositions={promoteInternalPositions}
            successionGapPositions={successionGapPositions}
            overstockedPositions={overstockedPositions}
            shortlistByBucketCode={shortlistByBucketCode}
            onSelectPlayer={onSelectPlayer}
            onOpenShortlistTarget={onOpenShortlistTarget}
          />
        </LazyBoundary>
      ),
    },
  ];

  return (
    <div className="divide-y divide-slate-800/80" data-testid="transfer-decisions-view">
      <WindowTransferPlannerPanel
        audit={audit}
        shortlistByBucketCode={shortlistByBucketCode}
        moveOnItems={decisions.moveOnItems}
        postDealBudgetLedger={postDealBudgetLedger}
        isExpanded={windowPlannerOpen}
        onExpandedChange={onWindowPlannerOpenChange}
        shortlistAuditReady={shortlistAuditReady}
        onOpenShortlistTarget={onOpenShortlistTarget}
        onSelectPlayer={onSelectPlayer}
        onOpenFinances={onOpenFinances}
      />
      {queues.map((queue) => {
        const isOpen =
          queue.id === 'gaps' && gapsQueueOpen !== undefined
            ? gapsQueueOpen
            : queue.id === 'loans' && loansQueueOpen !== undefined
              ? loansQueueOpen
              : openQueues[queue.id];
        return (
          <section
            key={queue.id}
            ref={(el) => {
              queueHeaderRefs.current[queue.id] = el;
            }}
            className="overflow-hidden"
          >
            <SectionHeading level={2} scale="section" className="m-0">
              <DisclosureButton
                onClick={() => toggleQueue(queue.id)}
                expanded={isOpen}
                controlsId={`${queuePanelIdPrefix}-${queue.id}`}
                className="w-full min-h-[48px] surface-strip px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-800/70 transition cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {queue.icon}
                  <div className="min-w-0">
                    <div className="text-white break-words">{queue.title}</div>
                    <div className="type-meta font-sans font-normal tracking-normal text-slate-400 break-words">
                      {queue.subtitle}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <StatusBadge
                    tone={queue.tone}
                    size="sm"
                    className="font-mono font-bold tabular-nums tracking-normal"
                  >
                    {queue.count}
                  </StatusBadge>
                  {isOpen ? (
                    <ChevronUp aria-hidden="true" className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown aria-hidden="true" className="h-4 w-4 text-slate-400" />
                  )}
                </div>
              </DisclosureButton>
            </SectionHeading>

            {isOpen && (
              <div id={`${queuePanelIdPrefix}-${queue.id}`} className="px-4 py-3">
                {queue.renderBody()}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
};

export const TransferDecisionsView = React.memo(TransferDecisionsViewInner);
