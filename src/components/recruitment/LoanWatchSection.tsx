/**
 * R158 Loan Watch section — "Is each loan working?"
 * Renders the shared `buildLoanWatchSummary` output (props down only).
 */
import React from 'react';
import { ArrowDownLeft, ArrowUpRight, Eye, Sparkles } from 'lucide-react';
import type { SemanticTone } from '../../design/statusTokens';
import type { LoanWatchItem, LoanWatchSummary, LoanWatchTone } from '../../utils/loanWatch';
import { PartialSaveNotice } from '../ui/PartialSaveNotice';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';

interface LoanWatchSectionProps {
  summary: LoanWatchSummary;
  onSelectPlayerById?: (id: string) => void;
  onAskAnalyst?: (prompt: string) => void;
  onRequestFullSync?: () => void;
}

const LOAN_TONE_TO_SEMANTIC: Readonly<Record<LoanWatchTone, SemanticTone>> = {
  emerald: 'positive',
  sky: 'info',
  amber: 'warning',
  rose: 'critical',
  slate: 'neutral',
};

function LoanCard({
  item,
  onSelectPlayerById,
}: {
  item: LoanWatchItem;
  onSelectPlayerById?: (id: string) => void;
}) {
  const clubLabel = item.direction === 'out' ? 'At' : 'From';
  const ends =
    item.loanMonthsLeft !== null
      ? `${item.loanMonthsLeft} mo left`
      : item.loanEnd
        ? `Ends ${item.loanEnd}`
        : 'End date --';
  const nameEl =
    item.playerId && onSelectPlayerById ? (
      <button
        type="button"
        onClick={() => onSelectPlayerById(item.playerId as string)}
        className="min-h-[44px] desktop-shell:min-h-[36px] text-left text-xs font-bold text-slate-900 dark:text-white hover:text-sky-600 dark:hover:text-sky-300 transition cursor-pointer"
      >
        {item.name}{' '}
        <span className="font-mono text-slate-500 dark:text-slate-400">({item.position})</span>
      </button>
    ) : (
      <span className="text-xs font-bold text-slate-900 dark:text-white">
        {item.name}{' '}
        <span className="font-mono text-slate-500 dark:text-slate-400">({item.position})</span>
      </span>
    );
  return (
    <li className="rounded-xl border surface-recessed p-3 space-y-1.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {nameEl}
        <StatusBadge tone={LOAN_TONE_TO_SEMANTIC[item.tone]} size="sm">
          {item.verdict}
        </StatusBadge>
      </div>
      <div className="type-meta text-slate-600 dark:text-slate-300 break-words">
        {clubLabel} {item.otherClub ?? '--'} · {ends} · {item.wageSplitLabel}
      </div>
      {!item.statsPending && (
        <div className="type-meta font-mono text-slate-700 dark:text-slate-200">
          {item.apps} apps · {item.minutes} mins · rating{' '}
          {item.rating !== null ? item.rating.toFixed(2) : '--'} · {item.goals}G {item.assists}A
        </div>
      )}
      {item.contractExpiresWithLoan && (
        <StatusBadge tone="critical" size="sm">
          Contract ends with loan
        </StatusBadge>
      )}
      <p className="type-body text-slate-500 dark:text-slate-400 leading-relaxed">{item.reason}</p>
    </li>
  );
}

export const LoanWatchSection: React.FC<LoanWatchSectionProps> = ({
  summary,
  onSelectPlayerById,
  onAskAnalyst,
  onRequestFullSync,
}) => {
  const hasStatsPending =
    summary.loansOut.some((item) => item.statsPending) ||
    summary.loansIn.some((item) => item.statsPending);

  return (
    <section
      aria-label="Loan Watch"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading
          level={3}
          scale="card"
          className="text-slate-900 dark:text-white flex items-center gap-1.5"
        >
          <Eye aria-hidden="true" className="h-4 w-4 text-sky-500" />
          Loan Watch · {summary.headline}
        </SectionHeading>
        {onAskAnalyst && summary.totalActive > 0 && (
          <button
            type="button"
            onClick={() =>
              onAskAnalyst(
                'Review every active loan in Loan Watch. For each one, should I keep it, recall the player, or cut the loan short — and why?',
              )
            }
            className="min-h-[44px] desktop-shell:min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-200 transition cursor-pointer"
          >
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
            Ask Analyst about Loans
          </button>
        )}
      </div>

      {hasStatsPending && (
        <PartialSaveNotice
          variant="inline"
          tone="amber"
          testId="loan-watch-fast-sync-notice"
          title="Loan season stats pending (Fast Sync)"
          description="Fast Sync skips appearances, minutes, and match ratings. Run a Full Sync to evaluate loan performance."
          onAction={onRequestFullSync}
          telemetryEventName="full_sync_cta_clicked"
          telemetrySource="loan_watch"
        />
      )}

      {summary.totalActive === 0 ? (
        <p className="text-xs text-slate-600 dark:text-slate-400">
          This save has no players out on loan and no borrowed players right now.
        </p>
      ) : (
        <div className="space-y-3">
          {summary.loansOut.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 type-meta font-semibold text-emerald-700 dark:text-emerald-300">
                <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                Loans Out ({summary.loansOut.length})
              </div>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {summary.loansOut.map((i) => (
                  <LoanCard key={i.key} item={i} />
                ))}
              </ul>
            </div>
          )}
          {summary.loansIn.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 type-meta font-semibold text-sky-700 dark:text-sky-300">
                <ArrowDownLeft aria-hidden="true" className="h-3.5 w-3.5" />
                Loans In ({summary.loansIn.length})
              </div>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {summary.loansIn.map((i) => (
                  <LoanCard key={i.key} item={i} onSelectPlayerById={onSelectPlayerById} />
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
