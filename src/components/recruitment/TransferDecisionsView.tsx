/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Action-First Transfers "Decisions" View (R139).
 * Replaces 4 separate hunting tabs (Expiring, Loans, Needs, Move-On Advice)
 * with 4 clean collapsible Action Queues showing live counts upfront, with
 * the first non-empty urgent queue expanded by default.
 */

import React, { useState } from 'react';
import { CalendarClock, ChevronDown, ChevronUp, Layers, Target, TrendingDown } from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ContractCentreSummary, ContractDecision } from '../../utils/contractExpiryCentre';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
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
import { formatWeeklyWage } from '../../utils/squadViewHelpers';
import { MobilePlayerCard } from '../mobile/MobilePlayerCard';
import { ContractExpiryCentre } from './ContractExpiryCentre';
import { ContractHorizonView } from './ContractHorizonView';
import { LoanStrategyView } from './LoanStrategyView';
import { PositionalDepthView } from './PositionalDepthView';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import type { SemanticTone } from '../../design/statusTokens';
import { useCurrency } from '../../context/CurrencyContext';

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
  onSetContractDecision: (key: string, decision: ContractDecision | null) => void;
  onClearContractPlan: () => void;
  onSelectPlayerById: (id: string) => void;
  onSelectPlayer: (player: PlayerRecord) => void;
  onFindSimilar?: (player: PlayerRecord) => void;
  onFindSimilarById?: (id: string) => void;
  onOpenShortlistTarget: (target: RecruitmentTarget) => void;
  onJumpToLoanTargets: (bucketCode?: string) => void;
  onAskAnalyst?: (prompt: string) => void;
  loanWatch?: LoanWatchSummary | null;
}

export const TransferDecisionsView: React.FC<TransferDecisionsViewProps> = ({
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
  onSetContractDecision,
  onClearContractPlan,
  onSelectPlayerById,
  onSelectPlayer,
  onFindSimilar,
  onFindSimilarById,
  onOpenShortlistTarget,
  onJumpToLoanTargets,
  onAskAnalyst,
  loanWatch = null,
}) => {
  const { currencySymbol } = useCurrency();
  const [openQueues, setOpenQueues] = useState<Record<DecisionQueueId, boolean>>(() => ({
    expiring: decisions.defaultOpenQueue === 'expiring',
    move_on: decisions.defaultOpenQueue === 'move_on',
    loans: decisions.defaultOpenQueue === 'loans',
    gaps: decisions.defaultOpenQueue === 'gaps',
  }));

  const toggleQueue = (id: DecisionQueueId) => {
    setOpenQueues((prev) => ({ ...prev, [id]: !prev[id] }));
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
          <ContractExpiryCentre
            summary={contractCentre}
            onSetDecision={onSetContractDecision}
            onSelectPlayer={onSelectPlayerById}
            onFindSimilar={
              onFindSimilarById ??
              (onFindSimilar
                ? (playerId: string) => {
                    const match = audit.playerAdvice.find((entry) => entry.player.id === playerId);
                    if (match) onFindSimilar(match.player);
                  }
                : undefined)
            }
            onClearAll={onClearContractPlan}
            embedded
          />
          <ContractHorizonView
            contractHorizonSummary={contractHorizonSummary}
            contractHorizonTier={contractHorizonTier}
            setContractHorizonTier={setContractHorizonTier}
            onSelectPlayer={onSelectPlayer}
          />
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
                onSelect={onSelectPlayer}
                onFindSimilar={onFindSimilar}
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
        <LoanStrategyView
          audit={audit}
          scoutedTargets={scoutedTargets}
          onSelectPlayer={onSelectPlayer}
          onAskAnalyst={onAskAnalyst}
          onJumpToLoanTargets={onJumpToLoanTargets}
          loanWatch={loanWatch}
          onSelectPlayerById={onSelectPlayerById}
        />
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
      ),
    },
  ];

  return (
    <div
      className="divide-y divide-slate-200/80 dark:divide-slate-800/80"
      data-testid="transfer-decisions-view"
    >
      {queues.map((queue) => {
        const isOpen = openQueues[queue.id];
        return (
          <section key={queue.id} className="overflow-hidden">
            <SectionHeading level={2} scale="section" className="m-0">
              <button
                type="button"
                onClick={() => toggleQueue(queue.id)}
                aria-expanded={isOpen}
                className="w-full min-h-[48px] surface-strip px-4 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/70 transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {queue.icon}
                  <div className="min-w-0">
                    <div className="text-slate-900 dark:text-white truncate">{queue.title}</div>
                    <div className="type-meta font-sans font-normal tracking-normal text-slate-600 dark:text-slate-400 truncate">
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
              </button>
            </SectionHeading>

            {isOpen && <div className="px-4 py-3">{queue.renderBody()}</div>}
          </section>
        );
      })}
    </div>
  );
};
