import React, { useId, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Compass,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { SquadTransferAuditSummary } from '../../utils/transferAudit';
import type { LoanWatchSummary } from '../../utils/loanWatch';
import { isShortlistLoanCandidate } from '../../utils/shortlistBidRealism';
import { useCurrency } from '../../context/CurrencyContext';
import { formatExactMoney, formatWeeklyWage } from '../../utils/formatting';
import { formatAge } from '../../utils/displayValue';
import { DisclosureButton } from '../DisclosureButton';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { InlineMetricStrip } from '../shell/InlineMetricStrip';
import { getLoanContextTone } from '../../design/statusTokens';
import { captureEvent } from '../../utils/telemetry';
import { LoanWatchSection } from './LoanWatchSection';

interface LoanStrategyViewProps {
  audit: SquadTransferAuditSummary;
  scoutedTargets: RecruitmentTarget[];
  realisticLoanCount?: number | null;
  onSelectPlayer: (player: PlayerRecord) => void;
  onJumpToLoanTargets: (bucketCode?: string) => void;
  onAskAnalyst?: (prompt: string) => void;
  onRequestFullSync?: () => void;
  /** R158: shared Loan Watch summary (same object the Analyst reads). */
  loanWatch?: LoanWatchSummary | null;
  onSelectPlayerById?: (id: string) => void;
}

const LOAN_LIST_PREVIEW_LIMIT = 6;

export const LoanStrategyView: React.FC<LoanStrategyViewProps> = ({
  audit,
  scoutedTargets,
  realisticLoanCount = null,
  onSelectPlayer,
  onJumpToLoanTargets,
  onAskAnalyst,
  onRequestFullSync,
  loanWatch,
  onSelectPlayerById,
}) => {
  const { currencySymbol } = useCurrency();
  const { loanAdvice, leagueLevelCalibration, tierBenchmarks } = audit;
  const loanCandidatesCount = scoutedTargets.filter((t) => isShortlistLoanCandidate(t)).length;
  const [showAllWageRelief, setShowAllWageRelief] = useState(false);
  const [showAllGuardrails, setShowAllGuardrails] = useState(false);
  const wageReliefListId = useId();
  const guardrailsListId = useId();
  const visibleWageReliefFallbacks = showAllWageRelief
    ? loanAdvice.wageReliefLoanFallbacks
    : loanAdvice.wageReliefLoanFallbacks.slice(0, LOAN_LIST_PREVIEW_LIMIT);
  const hiddenWageReliefCount = Math.max(
    0,
    loanAdvice.wageReliefLoanFallbacks.length - LOAN_LIST_PREVIEW_LIMIT,
  );
  const visibleGuardrails = showAllGuardrails
    ? loanAdvice.doNotLoanGuardrails
    : loanAdvice.doNotLoanGuardrails.slice(0, LOAN_LIST_PREVIEW_LIMIT);
  const hiddenGuardrailsCount = Math.max(
    0,
    loanAdvice.doNotLoanGuardrails.length - LOAN_LIST_PREVIEW_LIMIT,
  );

  return (
    <div className="space-y-4">
      {/* 1. Team & League Level Loan Calibration Header */}
      <div className="surface-recessed rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-bold text-sky-200 min-w-0">
              <Compass className="h-4 w-4 text-sky-400 shrink-0" />
              <span>{loanAdvice.headline}</span>
              <StatusBadge
                tone={getLoanContextTone('window_context')}
                wrap
                className="font-mono text-left"
              >
                {leagueLevelCalibration.standingContextLabel}
              </StatusBadge>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {leagueLevelCalibration.recruitmentApproachSummary}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {loanCandidatesCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  captureEvent('loan_strategy_drilldown_clicked', {
                    source: 'header_cta',
                    has_position_filter: false,
                  });
                  onJumpToLoanTargets();
                }}
                className="min-h-[44px] desktop-shell:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 text-xs font-semibold text-sky-200 transition cursor-pointer"
              >
                <ArrowDownLeft className="h-3.5 w-3.5" />
                {typeof realisticLoanCount === 'number'
                  ? `Shortlisted Loan Options (${realisticLoanCount} realistic / ${loanCandidatesCount})`
                  : `Shortlisted Loan Options (${loanCandidatesCount})`}
              </button>
            )}
            {onAskAnalyst && (
              <button
                type="button"
                onClick={() => {
                  captureEvent('analyst_handoff_clicked', { surface: 'loan_strategy' });
                  onAskAnalyst(
                    `Build a complete Incoming & Outgoing Loan Plan calibrated specifically for our club level (${leagueLevelCalibration.clubTierLabel}) and league (${leagueLevelCalibration.standingContextLabel}, starter attr baseline >= ${leagueLevelCalibration.starterAttrBaseline}/20). Cover: 1) Which exact positions to loan IN and on what wage share, 2) Which U21 prospects to loan OUT for regular men's minutes (and who NOT to loan out), and 3) Any surplus earners we should offer out on wage-relief loans.`,
                  );
                }}
                className="min-h-[44px] desktop-shell:min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 text-xs font-semibold text-sky-200 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ask Analyst for Loan Plan
              </button>
            )}
          </div>
        </div>

        <InlineMetricStrip
          ariaLabel="Loan strategy calibration summary"
          size="summary"
          items={[
            {
              id: 'starter-floor',
              label: 'League Starter Floor',
              value: `${tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ · Attrs ≥ ${leagueLevelCalibration.starterAttrBaseline}/20`,
            },
            {
              id: 'incoming-needs',
              label: 'Incoming Loan Needs',
              value:
                loanAdvice.incomingLoanPriorities.length > 0
                  ? loanAdvice.incomingLoanPriorities.map((i) => i.bucketCode).join(', ')
                  : 'Opportunistic Only',
              valueClassName: 'text-sky-300',
            },
            {
              id: 'dev-loans-out',
              label: 'Dev Loans Out',
              value: `${loanAdvice.developmentLoansOut.length} Prospect${loanAdvice.developmentLoansOut.length === 1 ? '' : 's'}`,
              valueClassName: 'text-emerald-300',
            },
            {
              id: 'wage-relief',
              label: 'Wage-Relief Options',
              value: `${loanAdvice.wageReliefLoanFallbacks.length} Senior${loanAdvice.wageReliefLoanFallbacks.length === 1 ? '' : 's'}`,
              valueClassName: 'text-amber-300',
            },
          ]}
        />

        <div className="surface-strip px-3 py-2 type-meta text-slate-300">
          <strong className="text-sky-300">Rules &amp; Window Fit:</strong>{' '}
          {loanAdvice.leagueLoanRulesNote}
        </div>
      </div>

      {loanWatch && (
        <LoanWatchSection
          summary={loanWatch}
          onSelectPlayerById={onSelectPlayerById}
          onAskAnalyst={onAskAnalyst}
          onRequestFullSync={onRequestFullSync}
        />
      )}

      {/* 2. Incoming Loan Priorities */}
      <div className="surface-elevated rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeading level={3} scale="card" className="text-white flex items-center gap-1.5">
            <ArrowDownLeft className="h-4 w-4 text-sky-400" />
            Incoming Loan Strategy ({leagueLevelCalibration.competitionName})
          </SectionHeading>
          <span className="type-meta font-mono text-slate-400">
            Target parent clubs 1–2 tiers above {leagueLevelCalibration.competitionName}
          </span>
        </div>

        {loanAdvice.incomingLoanPriorities.length === 0 ? (
          <div className="surface-strip p-3 text-xs text-slate-300">
            Your core 4-3-3 positional depth is already covered internally for{' '}
            <strong>{leagueLevelCalibration.competitionName}</strong>. Only add an incoming loanee
            if a higher-tier U21 becomes available at{' '}
            <strong>{formatExactMoney(0, currencySymbol)} fee / 0% wage share</strong> and clearly
            beats your{' '}
            <strong>{tierBenchmarks.firstTeamStarterFloor.toFixed(1)}★ starter floor</strong> (key
            attributes ≥ {leagueLevelCalibration.standoutAttrBaseline}/20) — never bring in paid
            rotation loanees who block your own U21 pathway.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {loanAdvice.incomingLoanPriorities.map((item) => (
              <div key={item.bucketCode} className="surface-recessed rounded-xl p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="heading-card text-sky-200">
                    {item.bucketCode} · {item.bucketLabel}
                  </span>
                  <StatusBadge tone={getLoanContextTone('incoming')} className="font-mono">
                    {item.reason}
                  </StatusBadge>
                </div>
                <p className="type-body text-slate-300 leading-relaxed">{item.rationale}</p>
                <div className="type-meta font-mono text-emerald-300">
                  Terms: {item.recommendedWageSplitLabel}
                </div>
                <div className="type-meta text-slate-400">Profile: {item.targetRoles}</div>
                {loanCandidatesCount > 0 && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        captureEvent('loan_strategy_drilldown_clicked', {
                          source: 'position_card',
                          has_position_filter: true,
                        });
                        onJumpToLoanTargets(item.bucketCode);
                      }}
                      className="target-min inline-flex items-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-0 type-meta font-semibold text-sky-300 hover:text-sky-200 underline cursor-pointer"
                    >
                      Filter Scouted Loan Candidates for {item.bucketCode} →
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Outgoing Development Loans */}
      <div className="surface-elevated rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionHeading level={3} scale="card" className="text-white flex items-center gap-1.5">
            <ArrowUpRight className="h-4 w-4 text-emerald-400" />
            Outgoing Development Loans (Age 18–23 · Blocked Pathway)
          </SectionHeading>
          <span className="type-meta font-mono text-slate-400">
            Lock &ldquo;Regular Starter&rdquo; + Recall Clause
          </span>
        </div>

        {loanAdvice.developmentLoansOut.length === 0 ? (
          <div className="surface-strip p-3 text-xs text-slate-300">
            No 18–23yo developing prospects need an outgoing loan right now — First-Team Ready U21s
            ({tierBenchmarks.firstTeamRotationFloor.toFixed(1)}★+) are needed in your matchday
            squad, and 15–17yo raw academy players develop best in U18/U21 training with mentoring.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {loanAdvice.developmentLoansOut.map((item) => (
              <div key={item.player.id} className="surface-recessed rounded-xl p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectPlayer(item.player)}
                    className="target-min inline-flex items-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-0 flex-wrap gap-x-1 text-left heading-card text-white hover:text-emerald-300 transition cursor-pointer"
                  >
                    {item.player.name}{' '}
                    <span className="type-meta font-mono font-normal text-slate-400">
                      ({item.player.position}, {formatAge(item.player.age)}y)
                    </span>
                  </button>
                  <span className="font-mono text-xs font-bold text-amber-300">
                    {item.player.ability.toFixed(1)}★/{item.player.potential.toFixed(1)}★
                  </span>
                </div>
                <p className="type-body text-slate-300 leading-relaxed">{item.rationale}</p>
                <div className="type-meta text-emerald-300 font-medium">
                  Action: {item.recommendedMove}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4. Wage-Relief Loan Fallbacks & Active Loans / Do-Not-Loan Guardrails */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="surface-elevated rounded-xl p-4 space-y-3">
          <SectionHeading level={3} scale="card" className="text-amber-300">
            Wage-Relief Loan Fallbacks (If Cash Sales Stall)
          </SectionHeading>
          {loanAdvice.wageReliefLoanFallbacks.length === 0 ? (
            <p className="text-xs text-slate-400">
              No paid surplus seniors flagged for wage-relief loans.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="type-body text-slate-300">
                At <strong>{leagueLevelCalibration.clubTierLabel}</strong> level, rival clubs often
                hesitate to pay cash fees. If permanent bids do not land for these
                transfer-listed/surplus earners, offer via{' '}
                <strong>TransferRoom for Loan (50%–100% wage share)</strong> to cut weekly payroll
                burn immediately:
              </p>
              <div id={wageReliefListId} className="divide-y divide-slate-800/70">
                {visibleWageReliefFallbacks.map((item) => (
                  <div
                    key={item.player.id}
                    className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPlayer(item.player)}
                      className="target-min inline-flex items-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-0 flex-wrap gap-x-1 font-semibold text-white hover:text-amber-300 transition text-left cursor-pointer"
                    >
                      {item.player.name}{' '}
                      <span className="text-slate-400 font-mono">
                        ({item.primaryBucketCode}, {formatAge(item.player.age)}y)
                      </span>
                    </button>
                    <span className="font-mono font-bold text-amber-300 shrink-0">
                      {formatWeeklyWage(item.player.wagePw, currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>
              {hiddenWageReliefCount > 0 && (
                <div className="pt-1 flex justify-start">
                  <DisclosureButton
                    expanded={showAllWageRelief}
                    controlsId={wageReliefListId}
                    alwaysMounted
                    onClick={() => setShowAllWageRelief((prev) => !prev)}
                    className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 text-xs font-semibold text-amber-300 hover:text-amber-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
                  >
                    <span>
                      {showAllWageRelief
                        ? 'Show fewer'
                        : `Show ${hiddenWageReliefCount} more ${hiddenWageReliefCount === 1 ? 'player' : 'players'}`}
                    </span>
                    {showAllWageRelief ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </DisclosureButton>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="surface-elevated rounded-xl p-4 space-y-3">
          <SectionHeading
            level={3}
            scale="card"
            className="text-rose-300 flex items-center gap-1.5"
          >
            <ShieldAlert className="h-4 w-4 text-rose-400" />
            Do NOT Loan Out Guardrails
          </SectionHeading>
          {loanAdvice.doNotLoanGuardrails.length > 0 && (
            <div className="space-y-2">
              <p className="type-body text-slate-300">
                Keep these U21 players in your first-team squad — they already start or cover senior
                departures:
              </p>
              <div id={guardrailsListId} className="divide-y divide-slate-800/70">
                {visibleGuardrails.map((item) => (
                  <div
                    key={item.player.id}
                    className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectPlayer(item.player)}
                      className="target-min inline-flex items-center min-h-[44px] min-w-[44px] desktop-shell:min-h-[24px] desktop-shell:min-w-0 flex-wrap gap-x-1 font-semibold text-white hover:text-emerald-300 transition text-left cursor-pointer"
                    >
                      {item.player.name}{' '}
                      <span className="text-slate-400 font-mono">
                        ({item.player.ability.toFixed(1)}★, {formatAge(item.player.age)}y)
                      </span>
                    </button>
                    <StatusBadge tone="critical" className="font-mono truncate max-w-[180px]">
                      {item.tags.find((t) => t.startsWith('Promote')) || 'Core Starter'}
                    </StatusBadge>
                  </div>
                ))}
              </div>
              {hiddenGuardrailsCount > 0 && (
                <div className="pt-1 flex justify-start">
                  <DisclosureButton
                    expanded={showAllGuardrails}
                    controlsId={guardrailsListId}
                    alwaysMounted
                    onClick={() => setShowAllGuardrails((prev) => !prev)}
                    className="inline-flex items-center gap-1 min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 text-xs font-semibold text-rose-300 hover:text-rose-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
                  >
                    <span>
                      {showAllGuardrails
                        ? 'Show fewer'
                        : `Show ${hiddenGuardrailsCount} more ${hiddenGuardrailsCount === 1 ? 'player' : 'players'}`}
                    </span>
                    {showAllGuardrails ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </DisclosureButton>
                </div>
              )}
            </div>
          )}

          {loanAdvice.doNotLoanGuardrails.length === 0 && (
            <p className="text-xs text-slate-400">
              No U21 starters need protecting from a loan right now. Active loans are tracked in
              Loan Watch above.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
