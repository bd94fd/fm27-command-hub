import React, { useEffect, useRef, useState } from 'react';
import { useAutoCenterActiveChip } from '../../hooks/useMobileSwipeNav';
import {
  Bookmark,
  BookOpen,
  Briefcase,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Layers,
  Sparkles,
  TrendingDown,
} from 'lucide-react';
import type { PlayerRecord } from '../../types/fm27';
import { formatTransferWindowCountdown } from '../../utils/transferWindowHelpers';
import { formatActiveTransferOffersSummary } from '../../utils/clubGovernanceAndTactics';
import type {
  ActiveTransferOffer,
  CompetitionRegistrationRules,
  FinancialRunway,
  RecruitmentTarget,
  TransferWindowInfo,
} from '../../types/fmSave';
import type {
  AuditView,
  PlayerAdviceItem,
  PositionalNeed,
  RegistrationCheck,
  SquadAudit,
} from './recruitmentTypes';

interface RecruitmentHeaderProps {
  clubName?: string;
  saveDate: string;
  youthReservesCount: number;
  includeYouthInAudit: boolean;
  setIncludeYouthInAudit: (value: boolean) => void;
  firstTeamPlayers: PlayerRecord[];
  players: PlayerRecord[];
  transferWindows: TransferWindowInfo | null;
  activeTransferOffers?: ActiveTransferOffer[];
  financialRunway: FinancialRunway | null;
  audit: SquadAudit;
  registrationCheck: RegistrationCheck | null;
  competitionRules: CompetitionRegistrationRules | null;
  thinPositions: PositionalNeed[];
  successionGapPositions: PositionalNeed[];
  view: AuditView;
  setView: (view: AuditView) => void;
  scopedPlayerAdvice: PlayerAdviceItem[];
  expiringPlayerCount: number;
  expiringStaffCount: number;
  scoutedTargets: RecruitmentTarget[];
  trackedTargets: RecruitmentTarget[];
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
}

export const RecruitmentHeader: React.FC<RecruitmentHeaderProps> = ({
  clubName,
  saveDate,
  youthReservesCount,
  includeYouthInAudit,
  setIncludeYouthInAudit,
  firstTeamPlayers,
  players,
  transferWindows,
  activeTransferOffers = [],
  financialRunway,
  audit,
  registrationCheck,
  competitionRules,
  thinPositions,
  successionGapPositions,
  view,
  setView,
  scopedPlayerAdvice,
  expiringPlayerCount,
  expiringStaffCount,
  scoutedTargets,
  trackedTargets,
  onOpenKnowledgeBase,
}) => {
  const { clubProfile } = audit;
  const hasPlayers = players.length > 0;
  const activeOffersSummary = formatActiveTransferOffersSummary(activeTransferOffers);
  const [showMobileStrategy, setShowMobileStrategy] = useState(false);
  const subTabNavRef = useRef<HTMLDivElement | null>(null);
  useAutoCenterActiveChip(subTabNavRef, view);
  useEffect(() => {
    setShowMobileStrategy(false);
  }, [view]);

  return (
    <div className="rounded-xl sm:rounded-2xl border border-slate-800 bg-slate-900/70 p-2 sm:p-5 flex flex-col gap-2 sm:gap-4">
      {/* Mobile-only 1-line tap-to-expand summary bar (tucks KPIs, strategy, window & scope on phones) */}
      {hasPlayers && (
        <button
          type="button"
          onClick={() => setShowMobileStrategy((prev) => !prev)}
          aria-expanded={showMobileStrategy}
          className={`md:hidden order-2 w-full min-h-[38px] rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-2 text-left text-xs font-semibold transition cursor-pointer ${
            clubProfile.isInDebt
              ? 'border-rose-500/40 bg-rose-950/25 text-rose-200'
              : clubProfile.isMateriallyOverWageBudget
                ? 'border-amber-500/40 bg-amber-950/20 text-amber-200'
                : 'border-emerald-500/30 bg-emerald-950/20 text-emerald-200'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0 truncate">
            {clubProfile.isInDebt && (
              <TrendingDown className="h-3.5 w-3.5 text-rose-400 shrink-0" />
            )}
            <span className="font-mono tabular-nums shrink-0">{clubProfile.balanceLabel}</span>
            <span className="text-slate-400 shrink-0">·</span>
            <span className="truncate text-slate-200">
              {audit.expiringWithin12mCount} players ≤12m
              {activeTransferOffers.length > 0 ? ` · ${activeTransferOffers.length} bids` : ''}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 text-micro font-mono shrink-0 text-slate-300">
            {showMobileStrategy ? 'Hide' : 'Summary'}
            {showMobileStrategy ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </span>
        </button>
      )}

      {/* Desktop header + Strategy + Registration + 4 KPIs (collapsed inside Summary drawer on mobile) */}
      <div
        className={
          showMobileStrategy
            ? 'order-3 md:order-1 space-y-2.5 sm:space-y-4'
            : 'hidden md:block md:order-1 space-y-2.5 sm:space-y-4'
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
          <div>
            <h2 className="text-sm sm:text-lg font-bold text-white flex items-center gap-1.5 sm:gap-2">
              <Briefcase className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-400 shrink-0" />
              <span className="sm:hidden">Transfers &amp; Audit</span>
              <span className="hidden sm:inline">
                {clubName && clubName !== '--'
                  ? `${clubName} · Transfers, Contracts & Squad Audit`
                  : 'Transfers, Contracts & Squad Audit'}
              </span>
            </h2>
            <p className="hidden sm:block text-xs text-slate-400 mt-0.5">
              Club-aware transfer &amp; contract strategy factoring in finances, financial runway, youth potential, personalities &amp; positional depth ({saveDate})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenKnowledgeBase && (
              <button
                type="button"
                onClick={() => onOpenKnowledgeBase('recruitment SCR contracts')}
                aria-label="FM27 Why — Open FM27 Knowledge Base for Recruitment, SCR & Contracts"
                className="min-h-[38px] sm:min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-950 text-slate-300 hover:text-white hover:border-slate-600 text-xs sm:text-micro font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                <span>FM27 Why</span>
              </button>
            )}
            {youthReservesCount > 0 && (
              <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-950 border border-slate-800">
                <button
                  type="button"
                  onClick={() => setIncludeYouthInAudit(false)}
                  className={`min-h-[38px] sm:min-h-[32px] px-2 py-1 rounded-md text-xs sm:text-micro font-semibold transition cursor-pointer whitespace-nowrap ${
                    !includeYouthInAudit
                      ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  First Team ({firstTeamPlayers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setIncludeYouthInAudit(true)}
                  className={`min-h-[38px] sm:min-h-[32px] px-2 py-1 rounded-md text-xs sm:text-micro font-semibold transition cursor-pointer whitespace-nowrap ${
                    includeYouthInAudit
                      ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All Squad ({players.length})
                </button>
              </div>
            )}
            {transferWindows && typeof transferWindows.isOpen === 'boolean' && (
              <span
                className={`rounded-md border px-2 py-0.5 text-2xs sm:text-micro font-mono font-semibold ${
                  transferWindows.isOpen
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                {formatTransferWindowCountdown(transferWindows)}
              </span>
            )}
            {activeOffersSummary && (
              <span
                title={activeOffersSummary}
                className="rounded-md border px-2 py-0.5 text-2xs sm:text-micro font-mono font-semibold bg-amber-500/15 text-amber-300 border-amber-500/40"
              >
                Active Bids ({activeTransferOffers.length})
              </span>
            )}
            {financialRunway && (
              <span
                className={`hidden sm:inline-flex rounded-md border px-2 py-0.5 text-micro font-mono font-semibold tabular-nums ${
                  financialRunway.status === 'Critical'
                    ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                    : financialRunway.status === 'Warning'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                }`}
              >
                Runway: {financialRunway.status} ({financialRunway.runwayMonths < 999 ? `${financialRunway.runwayMonths}m` : 'Pos'} · Burn £{Math.round(financialRunway.monthlyBurnRate).toLocaleString()}/mo)
              </span>
            )}
          </div>
        </div>

        {/* Club Size & Debt Strategy Banner + Registration Strip */}
        <div className="space-y-3">
          {hasPlayers && (
            <div
              className={`rounded-xl border p-3 space-y-1.5 ${
                clubProfile.isInDebt
                  ? 'border-rose-500/40 bg-rose-950/25'
                  : clubProfile.isMateriallyOverWageBudget
                    ? 'border-amber-500/40 bg-amber-950/20'
                    : 'border-emerald-500/30 bg-emerald-950/20'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                {clubProfile.isInDebt && (
                  <TrendingDown className="h-4 w-4 text-rose-400 shrink-0" />
                )}
                <span
                  className={
                    clubProfile.isInDebt
                      ? 'text-rose-300'
                      : clubProfile.isMateriallyOverWageBudget
                        ? 'text-amber-300'
                        : 'text-emerald-300'
                  }
                >
                  {clubProfile.strategyHeadline}
                </span>
              </div>
              <ul className="space-y-0.5 text-micro text-slate-300">
                {clubProfile.strategyBullets.map((b, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="text-slate-500">•</span>
                    <span>{b}</span>
                  </li>
                ))}
                {audit.tierBenchmarks.divisionDeficits.map((def, idx) => (
                  <li key={`div-${idx}`} className="flex items-start gap-1.5 text-amber-300">
                    <span className="text-amber-400">•</span>
                    <span>Division Benchmark Gap: {def}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Pass 1 Tier-1: Competition Registration Compliance Strip */}
          {competitionRules && registrationCheck && hasPlayers && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                registrationCheck.overLimit
                  ? 'border-rose-500/40 bg-rose-950/25 text-rose-200'
                  : 'border-sky-500/30 bg-sky-950/20 text-sky-200'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 font-semibold">
                <span className="uppercase tracking-wider text-2xs px-1.5 py-0.5 rounded-md bg-slate-900/70 border border-slate-700 text-slate-200">
                  Registration Compliance · {competitionRules.competitionName || 'League'}
                </span>
                {competitionRules.maxSquadSize !== null && (
                  <span className="font-mono">
                    {registrationCheck.countableSenior} / {competitionRules.maxSquadSize} Senior Slots
                    {competitionRules.u21Exempt
                      ? ` (${registrationCheck.u21Count} U21 Exempt)`
                      : ''}
                  </span>
                )}
                {registrationCheck.overLimit && (
                  <span className="text-rose-300 font-bold">
                    OVER LIMIT — trim or loan senior squad before registration lock
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-micro font-mono text-slate-300">
                {competitionRules.minHomegrownClub !== null && (
                  <span>Min HGC: {competitionRules.minHomegrownClub}</span>
                )}
                {competitionRules.minHomegrownNation !== null && (
                  <span>Min HGN: {competitionRules.minHomegrownNation}</span>
                )}
                {competitionRules.maxForeignPlayers !== null && (
                  <span>Max Foreign: {competitionRules.maxForeignPlayers}</span>
                )}
                {competitionRules.matchdaySubsLimit !== null && (
                  <span>Matchday Subs: {competitionRules.matchdaySubsLimit}</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 4 Compact Financial & Action KPIs (2-up on mobile when expanded, 4-up on desktop) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 sm:gap-2.5">
          <div className="rounded-lg sm:rounded-xl border border-slate-800 bg-slate-950/60 p-2 sm:p-3 min-w-0">
            <div className="text-2xs sm:text-micro text-slate-400">Bank Balance &amp; Wage Cap</div>
            <div
              className={`text-xs sm:text-base font-bold font-mono tabular-nums mt-0.5 ${
                clubProfile.isInDebt ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {clubProfile.balanceLabel}
            </div>
            <div className="text-2xs sm:text-micro font-mono tabular-nums text-slate-300 mt-0.5 break-words">
              {clubProfile.wageComplianceLabel}
            </div>
          </div>
          <div className="rounded-lg sm:rounded-xl border border-slate-800 bg-slate-950/60 p-2 sm:p-3 min-w-0">
            <div className="text-2xs sm:text-micro text-slate-400">Renew / Youth Protection</div>
            <div className="text-xs sm:text-base font-bold font-mono tabular-nums text-emerald-400 mt-0.5">
              {hasPlayers
                ? `${audit.countsByVerdict['Renew Now'] + audit.countsByVerdict['Protect Youth Asset']} Players`
                : '--'}
            </div>
            {hasPlayers && (
              <div className="text-2xs sm:text-micro text-slate-400 mt-0.5">
                {audit.countsByVerdict['Protect Youth Asset']} U21 protected ·{' '}
                {audit.expiringWithin12mCount} players &le;12m
              </div>
            )}
          </div>
          <div className="rounded-lg sm:rounded-xl border border-slate-800 bg-slate-950/60 p-2 sm:p-3 min-w-0">
            <div className="text-2xs sm:text-micro text-slate-400">Projected Savings (Unbanked)</div>
            <div className="text-xs sm:text-base font-bold font-mono tabular-nums text-amber-300 mt-0.5">
              {hasPlayers
                ? `£${audit.projectedWeeklySavings.toLocaleString()}/wk`
                : '--'}
            </div>
            {hasPlayers && (
              <div className="text-2xs sm:text-micro text-slate-400 mt-0.5">
                Banked: £{audit.actualBankedWeeklySavings.toLocaleString()}/wk ·{' '}
                {audit.countsByVerdict['Sell / Transfer List'] +
                  audit.countsByVerdict['Replace Before Selling']}{' '}
                sell · {audit.countsByVerdict['Let Expire']} exit
              </div>
            )}
          </div>
          <div className="rounded-lg sm:rounded-xl border border-slate-800 bg-slate-950/60 p-2 sm:p-3 min-w-0">
            <div className="text-2xs sm:text-micro text-slate-400">Senior Depth &amp; Succession</div>
            <div className="text-xs sm:text-base font-bold font-mono text-sky-300 mt-0.5 break-words">
              {hasPlayers
                ? thinPositions.length > 0
                  ? thinPositions.map((b) => b.code).join(', ')
                  : successionGapPositions.length > 0
                    ? `U23: ${successionGapPositions.map((b) => b.code).join(', ')}`
                    : 'Balanced'
                : '--'}
            </div>
            {hasPlayers && (
              <div className="text-2xs sm:text-micro text-slate-400 mt-0.5">
                {audit.squadTierCounts.senior} Senior · {audit.squadTierCounts.youthReserve} U21/Res
                {audit.squadTierCounts.onLoan > 0 ? ` · ${audit.squadTierCounts.onLoan} Loan` : ''}
                {(audit.squadTierCounts.onTrial ?? 0) > 0 ? ` · ${audit.squadTierCounts.onTrial} Trial` : ''}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 5 Focused View Switchers (first on mobile, bottom of header on md+ desktop) */}
      <div
        ref={subTabNavRef}
        className="order-1 md:order-2 flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:grid sm:grid-cols-3 lg:grid-cols-5 gap-1.5 pt-0.5"
      >
        {(
          [
            {
              id: 'advice',
              label: `Squad Advice (${scopedPlayerAdvice.length})`,
              icon: Sparkles,
            },
            {
              id: 'loans',
              label: `Loans (${
                audit.loanAdvice.incomingLoanPriorities.length +
                audit.loanAdvice.developmentLoansOut.length +
                audit.loanAdvice.activeLoansMonitor.length
              })`,
              icon: Layers,
            },
            {
              id: 'contracts',
              label: `Expiring (${expiringPlayerCount}${
                expiringStaffCount > 0 ? ` + ${expiringStaffCount} staff` : ''
              })`,
              icon: CalendarClock,
            },
            {
              id: 'depth',
              label: `Needs (${audit.actionableNeedsCount})`,
              icon: Layers,
            },
            {
              id: 'shortlist',
              label: `Shortlist (${scoutedTargets.length}${trackedTargets.length > 0 ? ` · ${trackedTargets.length} ★` : ''})`,
              icon: Bookmark,
            },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              data-active-chip={view === t.id ? 'true' : undefined}
              onClick={() => setView(t.id)}
              className={`shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg sm:rounded-xl px-2.5 py-1.5 sm:py-2.5 min-h-[38px] sm:min-h-[44px] text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                view === t.id
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-slate-950/60 text-slate-400 border border-slate-800 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">{t.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
