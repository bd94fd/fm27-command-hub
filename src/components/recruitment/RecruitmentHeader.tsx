import React, { useEffect, useState } from 'react';
import { Bookmark, BookOpen, Briefcase, CalendarClock, Sparkles, TrendingDown } from 'lucide-react';
import { MobileSubTabBar } from '../mobile/MobileSubTabBar';
import { MobileSummaryBar } from '../mobile/MobileSummaryBar';
import { InlineMetricStrip, type InlineMetricItem } from '../shell/InlineMetricStrip';
import { WorkspaceHeaderRow } from '../shell/WorkspaceViewShell';
import { SectionHeading } from '../ui/SectionHeading';
import { ToggleButton } from '../ToggleButton';
import { useCurrency } from '../../context/CurrencyContext';
import { useIsMobileViewport } from '../../hooks/useIsMobileViewport';
import {
  MISSING_VALUE,
  formatCompactWeeklyWageOrZero,
  formatSignedWeeklyWageDelta,
  formatWeeklyWage,
} from '../../utils/formatting';
import type { PlayerRecord } from '../../types/fm27';
import { formatTransferWindowCountdown } from '../../utils/transferWindowHelpers';
import { formatActiveTransferOffersSummary } from '../../utils/activeTransferOffersSummary';
import {
  buildPostDealBudgetLedger,
  type PostDealBudgetLedger,
} from '../../utils/postDealBudgetLedger';
import { buildProjectedWageRoomSummary } from '../../utils/projectedWageRoom';
import type {
  ActiveTransferOffer,
  AgreedIncomingDeal,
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
  agreedDeals?: AgreedIncomingDeal[];
  postDealBudgetLedger?: PostDealBudgetLedger | null;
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
  /** R195: authoritative Decisions badge count from buildTransferDecisionsSummary. */
  decisionsCount?: number;
  scoutedTargets: RecruitmentTarget[];
  trackedTargets: RecruitmentTarget[];
  relegatedClubsCount?: number;
  tabIdPrefix?: string;
  showSubTabs?: boolean;
  onOpenKnowledgeBase?: (topicQuery?: string) => void;
  /**
   * 'header' renders the single-row shell header + sub-tabs + mobile summary drawer.
   * 'rail' renders the recessed desktop Club Strategy & Finances rail (zero nested cards).
   * 'full' (default) renders both together for backwards-compatible callers/tests.
   */
  layoutMode?: 'full' | 'header' | 'rail';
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
  agreedDeals = [],
  postDealBudgetLedger: postDealBudgetLedgerProp = null,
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
  decisionsCount,
  scoutedTargets,
  trackedTargets,
  relegatedClubsCount = 0,
  tabIdPrefix = 'transfers-views',
  showSubTabs,
  onOpenKnowledgeBase,
  layoutMode = 'full',
}) => {
  const { currencySymbol } = useCurrency();
  const { clubProfile } = audit;
  const hasPlayers = players.length > 0;
  const shouldShowSubTabs = showSubTabs ?? (hasPlayers || scoutedTargets.length > 0);
  const activeOffersSummary = formatActiveTransferOffersSummary(
    activeTransferOffers,
    currencySymbol,
  );
  const postDealBudgetLedger =
    postDealBudgetLedgerProp ??
    buildPostDealBudgetLedger({
      transferBudgetRemaining: clubProfile.transferBudgetRemaining ?? null,
      wagePayrollWeekly: clubProfile.wagePayrollWeekly,
      wageBudgetWeekly: clubProfile.wageBudgetWeekly,
      players,
      agreedDeals,
      activeTransferOffers,
      shortlistTargets: scoutedTargets,
      clubName,
      saveDate,
      currencySymbol,
    });
  const projectedWageRoom = buildProjectedWageRoomSummary({
    players,
    agreedDeals,
    saveDate,
    wagePayrollWeekly: clubProfile.wagePayrollWeekly,
    wageBudgetWeekly: clubProfile.wageBudgetWeekly,
    monthlyBurnRate: clubProfile.monthlyBurnRate,
    currencySymbol,
  });
  const isMobileMd = useIsMobileViewport('compact');
  const [showMobileStrategy, setShowMobileStrategy] = useState(false);
  useEffect(() => {
    setShowMobileStrategy(false);
  }, [view]);
  const sectionTitle = 'Transfers & Audit';

  const compactWageComplianceLabel = (() => {
    const payroll = clubProfile.wagePayrollWeekly;
    const budget = clubProfile.wageBudgetWeekly;
    if (
      typeof payroll === 'number' &&
      Number.isFinite(payroll) &&
      typeof budget === 'number' &&
      Number.isFinite(budget) &&
      budget > 0
    ) {
      const payrollCompact = formatCompactWeeklyWageOrZero(payroll, currencySymbol).replace(
        /\/wk$/,
        '',
      );
      const budgetCompact = formatCompactWeeklyWageOrZero(budget, currencySymbol);
      const diffCompact = formatSignedWeeklyWageDelta(budget - payroll, currencySymbol, 'compact');
      return `${payrollCompact} / ${budgetCompact} (${diffCompact})`;
    }
    if (typeof payroll === 'number' && Number.isFinite(payroll) && payroll > 0) {
      return formatWeeklyWage(payroll, currencySymbol);
    }
    return clubProfile.wageComplianceLabel;
  })();

  const compactProjectedWageRoomLabel = (() => {
    const headroom = projectedWageRoom.projectedWageRoomWeekly;
    if (headroom === null || !Number.isFinite(headroom)) {
      return projectedWageRoom.projectedWageRoomLabel;
    }
    const headroomRounded = Math.round(headroom);
    if (headroomRounded === 0) return `${currencySymbol}0/wk on cap`;
    const compactDelta = formatSignedWeeklyWageDelta(headroomRounded, currencySymbol, 'compact');
    return headroomRounded > 0 ? `${compactDelta} under cap` : `${compactDelta} over cap`;
  })();

  const transferBudgetSublabel = (() => {
    if (
      !postDealBudgetLedger.available ||
      postDealBudgetLedger.afterSettledAndAgreed.transferBudget === null
    ) {
      return null;
    }
    const committedPart = `Transfer Budget: ${postDealBudgetLedger.afterSettledAndAgreed.transferBudgetLabel}`;
    if (postDealBudgetLedger.pendingIncomingFeesOut > 0) {
      return `${committedPart} (${postDealBudgetLedger.ifPendingBidsComplete.transferBudgetLabel} if open bids complete)`;
    }
    return committedPart;
  })();

  const kpiItems: InlineMetricItem[] = [
    {
      id: 'balance-wage',
      label: 'Bank Balance & Wage Cap',
      value: clubProfile.balanceLabel,
      valueClassName: clubProfile.isInDebt ? 'text-rose-400' : 'text-emerald-400',
      sublabel: [
        projectedWageRoom.available && projectedWageRoom.expiringReliefWeekly > 0
          ? `${compactWageComplianceLabel} · Post-≤${projectedWageRoom.maxMonths}m: ${compactProjectedWageRoomLabel}`
          : compactWageComplianceLabel,
        transferBudgetSublabel,
      ]
        .filter(Boolean)
        .join(' · '),
      sublabelClassName: 'font-mono tabular-nums text-slate-300',
    },
    {
      id: 'renew-youth',
      label: 'Renew / Youth Protection',
      value: hasPlayers
        ? `${audit.countsByVerdict['Renew Now'] + audit.countsByVerdict['Protect Youth Asset']} Players`
        : MISSING_VALUE,
      valueClassName: 'text-emerald-400',
      sublabel: hasPlayers
        ? `${audit.countsByVerdict['Protect Youth Asset']} U21 protected · ${audit.expiringWithin12mCount} players ≤12m`
        : undefined,
    },
    {
      id: 'projected-savings',
      label: 'Projected Savings (Unbanked)',
      value: hasPlayers
        ? formatCompactWeeklyWageOrZero(audit.projectedWeeklySavings, currencySymbol)
        : MISSING_VALUE,
      valueClassName: 'text-amber-300',
      sublabel: hasPlayers
        ? `Banked: ${formatCompactWeeklyWageOrZero(audit.actualBankedWeeklySavings, currencySymbol)} · ${
            audit.countsByVerdict['Sell / Transfer List'] +
            audit.countsByVerdict['Replace Before Selling']
          } sell · ${audit.countsByVerdict['Let Expire']} exit`
        : undefined,
    },
    {
      id: 'depth-succession',
      label: 'Senior Depth & Succession',
      value: hasPlayers
        ? thinPositions.length > 0
          ? thinPositions.map((b) => b.code).join(', ')
          : successionGapPositions.length > 0
            ? `U23: ${successionGapPositions.map((b) => b.code).join(', ')}`
            : 'Balanced'
        : MISSING_VALUE,
      valueClassName: 'text-sky-300',
      sublabel: hasPlayers
        ? `${audit.squadTierCounts.senior} Senior · ${audit.squadTierCounts.youthReserve} U21/Res${
            audit.squadTierCounts.onLoan > 0 ? ` · ${audit.squadTierCounts.onLoan} Loan` : ''
          }${
            (audit.squadTierCounts.onTrial ?? 0) > 0
              ? ` · ${audit.squadTierCounts.onTrial} Trial`
              : ''
          }`
        : undefined,
    },
  ];

  const strategyAndMetricsBlock = (
    <div className="space-y-3">
      {layoutMode === 'rail' && (
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/80 dark:border-slate-800/80">
          <SectionHeading level={2} scale="section" className="text-slate-900 dark:text-white">
            Club Strategy &amp; Finances
          </SectionHeading>
          <span className="type-meta font-mono text-slate-500 dark:text-slate-400">{saveDate}</span>
        </div>
      )}

      {hasPlayers && clubProfile.strategyHeadline && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            {clubProfile.isInDebt && (
              <TrendingDown className="h-3.5 w-3.5 text-rose-400 shrink-0" />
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
          <ul className="space-y-0.5 type-meta text-slate-600 dark:text-slate-300">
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

      {/* Status chips (window, bids, runway) inside rail */}
      {(transferWindows || activeOffersSummary || financialRunway) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {transferWindows && typeof transferWindows.isOpen === 'boolean' && (
            <span
              className={`rounded-md border px-2 py-0.5 type-meta font-mono font-semibold ${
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
              className={`rounded-md border px-2 py-0.5 type-meta font-mono font-semibold tabular-nums ${
                postDealBudgetLedger.pendingBidsExhaustBudget
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              }`}
            >
              Active Bids ({activeTransferOffers.length})
              {postDealBudgetLedger.pendingIncomingFeesOut > 0 &&
              postDealBudgetLedger.ifPendingBidsComplete.transferBudget !== null
                ? ` · ${postDealBudgetLedger.ifPendingBidsComplete.transferBudgetLabel} left`
                : ''}
            </span>
          )}
          {financialRunway && (
            <span
              className={`inline-flex rounded-md border px-2 py-0.5 type-meta font-mono font-semibold tabular-nums ${
                financialRunway.status === 'Critical'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                  : financialRunway.status === 'Warning'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
              }`}
            >
              Runway: {financialRunway.status} (
              {financialRunway.runwayMonths < 999 ? `${financialRunway.runwayMonths}m` : 'Pos'})
            </span>
          )}
        </div>
      )}

      <InlineMetricStrip
        ariaLabel="Club financial and squad depth summary"
        layout={layoutMode === 'rail' ? 'stacked' : 'horizontal'}
        size="summary"
        items={kpiItems}
      />

      {competitionRules && registrationCheck && hasPlayers && (
        <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 space-y-1 text-xs">
          <div className="flex flex-wrap items-center gap-1.5 font-semibold">
            <span className="type-label text-slate-500 dark:text-slate-400">
              Registration · {competitionRules.competitionName || 'League'}
            </span>
            {competitionRules.maxSquadSize !== null && (
              <span className="font-mono text-slate-700 dark:text-slate-200">
                {registrationCheck.countableSenior} / {competitionRules.maxSquadSize} Senior
                {competitionRules.u21Exempt ? ` (${registrationCheck.u21Count} U21)` : ''}
              </span>
            )}
          </div>
          {registrationCheck.overLimit && (
            <p className="text-rose-700 dark:text-rose-300 text-xs font-bold">
              OVER LIMIT — trim or loan senior squad before registration lock
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 type-meta font-mono text-slate-500 dark:text-slate-400">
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
              <span>Subs: {competitionRules.matchdaySubsLimit}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );

  if (layoutMode === 'rail') {
    return strategyAndMetricsBlock;
  }

  const resolvedDecisionsCount =
    decisionsCount ??
    expiringPlayerCount +
      expiringStaffCount +
      audit.countsByVerdict['Sell / Transfer List'] +
      audit.countsByVerdict['Replace Before Selling'] +
      audit.countsByVerdict['Let Expire'] +
      audit.loanAdvice.incomingLoanPriorities.length +
      audit.loanAdvice.developmentLoansOut.length +
      audit.loanAdvice.activeLoansMonitor.length +
      audit.actionableNeedsCount;

  const subTabsBar = (
    <MobileSubTabBar
      idPrefix={tabIdPrefix}
      className="pt-0.5 desktop-shell:pt-0"
      ariaLabel="Transfers views"
      activeId={view}
      onChange={setView}
      items={[
        {
          id: 'decisions',
          label: `Decisions (${resolvedDecisionsCount})`,
          icon: <CalendarClock className="h-3.5 w-3.5" />,
        },
        {
          id: 'shortlist',
          label: `Shortlist (${scoutedTargets.length}${trackedTargets.length > 0 ? ` · ${trackedTargets.length} ★` : ''})`,
          icon: <Bookmark className="h-3.5 w-3.5" />,
        },
        {
          id: 'audit',
          label: `Squad Audit (${scopedPlayerAdvice.length})`,
          icon: <Sparkles className="h-3.5 w-3.5" />,
        },
        {
          id: 'raids',
          label:
            relegatedClubsCount > 0
              ? `Relegated Raids (${relegatedClubsCount})`
              : 'Relegated Raids',
          icon: <TrendingDown className="h-3.5 w-3.5" />,
        },
      ]}
    />
  );

  if (layoutMode === 'header') {
    return (
      <div className="flex flex-col gap-2">
        {isMobileMd && !showMobileStrategy && (
          <SectionHeading level={1} scale="page" className="sr-only desktop-shell:hidden">
            {sectionTitle}
          </SectionHeading>
        )}

        {/* Single-row unified desktop header: Title + Scope + Sub-tabs */}
        <WorkspaceHeaderRow
          leading={
            <>
              <div className="hidden desktop-shell:flex items-center min-w-0">
                <SectionHeading
                  level={isMobileMd && !showMobileStrategy ? 2 : 1}
                  scale="page"
                  className="text-slate-900 dark:text-white flex items-center gap-2 truncate"
                >
                  <Briefcase className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {clubName && clubName !== '--'
                      ? `${clubName} · Transfers`
                      : 'Transfers & Audit'}
                  </span>
                </SectionHeading>
              </div>

              {(youthReservesCount > 0 || onOpenKnowledgeBase) && (
                <div
                  className="flex flex-wrap items-center justify-between lg:justify-start gap-2 w-full lg:w-auto"
                  data-purpose="transfers-scope-controls"
                >
                  {youthReservesCount > 0 && (
                    <div
                      role="group"
                      aria-label="Squad audit scope"
                      className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shrink-0"
                    >
                      <button
                        type="button"
                        aria-pressed={!includeYouthInAudit}
                        onClick={() => setIncludeYouthInAudit(false)}
                        className={`min-h-[44px] desktop-shell:min-h-[32px] px-2 py-1 rounded-md border type-meta font-semibold transition cursor-pointer whitespace-nowrap ${
                          !includeYouthInAudit
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        First Team ({firstTeamPlayers.length})
                      </button>
                      <button
                        type="button"
                        aria-pressed={includeYouthInAudit}
                        onClick={() => setIncludeYouthInAudit(true)}
                        className={`min-h-[44px] desktop-shell:min-h-[32px] px-2 py-1 rounded-md border type-meta font-semibold transition cursor-pointer whitespace-nowrap ${
                          includeYouthInAudit
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        All Squad ({players.length})
                      </button>
                    </div>
                  )}

                  {onOpenKnowledgeBase && (
                    <button
                      type="button"
                      onClick={() => onOpenKnowledgeBase('recruitment SCR contracts')}
                      aria-label="FM27 Why — Open FM27 Knowledge Base for Recruitment, SCR & Contracts"
                      className="min-h-[44px] desktop-shell:min-h-[32px] px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white type-meta font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                      <span>FM27 Why</span>
                    </button>
                  )}
                </div>
              )}
            </>
          }
          trailing={shouldShowSubTabs ? subTabsBar : undefined}
        />

        {/* Compact-shell collapsible 1-line summary bar */}
        {hasPlayers && (
          <div className="desktop-shell:hidden space-y-2">
            <MobileSummaryBar
              hideAt="desktop-shell"
              expanded={showMobileStrategy}
              onToggle={() => setShowMobileStrategy((prev) => !prev)}
              tone={
                clubProfile.isInDebt
                  ? 'rose'
                  : clubProfile.isMateriallyOverWageBudget
                    ? 'amber'
                    : 'emerald'
              }
              summaryContent={
                <>
                  {clubProfile.isInDebt && (
                    <TrendingDown className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
                  )}
                  <span className="font-mono tabular-nums shrink-0">
                    {clubProfile.balanceLabel}
                  </span>
                  <span className="text-slate-400 shrink-0">·</span>
                  <span className="truncate">
                    {audit.expiringWithin12mCount} players ≤12m
                    {activeTransferOffers.length > 0
                      ? ` · ${activeTransferOffers.length} bids`
                      : ''}
                  </span>
                </>
              }
            />
            {showMobileStrategy && (
              <div className="surface-recessed rounded-xl border p-3">
                {strategyAndMetricsBlock}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-2 sm:p-5 flex flex-col gap-2 sm:gap-4">
      {isMobileMd && !showMobileStrategy && (
        <SectionHeading level={1} scale="page" className="sr-only desktop-shell:hidden">
          {sectionTitle}
        </SectionHeading>
      )}
      {hasPlayers && (
        <MobileSummaryBar
          hideAt="desktop-shell"
          className="order-2"
          expanded={showMobileStrategy}
          onToggle={() => setShowMobileStrategy((prev) => !prev)}
          tone={
            clubProfile.isInDebt
              ? 'rose'
              : clubProfile.isMateriallyOverWageBudget
                ? 'amber'
                : 'emerald'
          }
          summaryContent={
            <>
              {clubProfile.isInDebt && (
                <TrendingDown className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400 shrink-0" />
              )}
              <span className="font-mono tabular-nums shrink-0">{clubProfile.balanceLabel}</span>
              <span className="text-slate-400 shrink-0">·</span>
              <span className="truncate">
                {audit.expiringWithin12mCount} players ≤12m
                {activeTransferOffers.length > 0 ? ` · ${activeTransferOffers.length} bids` : ''}
              </span>
            </>
          }
        />
      )}

      <div
        className={
          showMobileStrategy
            ? 'order-3 desktop-shell:order-1 space-y-2.5 sm:space-y-4'
            : 'hidden desktop-shell:block desktop-shell:order-1 space-y-2.5 sm:space-y-4'
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
          <div>
            <SectionHeading
              level={isMobileMd && !showMobileStrategy ? 2 : 1}
              scale="page"
              className="text-white flex items-center gap-1.5 sm:gap-2"
            >
              <Briefcase className="h-4 w-4 sm:h-5 sm:w-5 text-emerald-400 shrink-0" />
              <span className="sm:hidden">{sectionTitle}</span>
              <span className="hidden sm:inline">
                {clubName && clubName !== '--'
                  ? `${clubName} · Transfers, Contracts & Squad Audit`
                  : 'Transfers, Contracts & Squad Audit'}
              </span>
            </SectionHeading>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {onOpenKnowledgeBase && (
              <button
                type="button"
                onClick={() => onOpenKnowledgeBase('recruitment SCR contracts')}
                aria-label="FM27 Why — Open FM27 Knowledge Base for Recruitment, SCR & Contracts"
                className="min-h-[44px] desktop-shell:min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-950 text-slate-300 hover:text-white hover:border-slate-600 type-meta font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                <span>FM27 Why</span>
              </button>
            )}
            {youthReservesCount > 0 && (
              <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-950 border border-slate-800">
                <ToggleButton
                  pressed={!includeYouthInAudit}
                  onClick={() => setIncludeYouthInAudit(false)}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] px-2 py-1 rounded-md type-meta font-semibold transition cursor-pointer whitespace-nowrap ${
                    !includeYouthInAudit
                      ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'border border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  First Team ({firstTeamPlayers.length})
                </ToggleButton>
                <ToggleButton
                  pressed={includeYouthInAudit}
                  onClick={() => setIncludeYouthInAudit(true)}
                  className={`min-h-[44px] desktop-shell:min-h-[36px] px-2 py-1 rounded-md type-meta font-semibold transition cursor-pointer whitespace-nowrap ${
                    includeYouthInAudit
                      ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'border border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All Squad ({players.length})
                </ToggleButton>
              </div>
            )}
          </div>
        </div>
        {strategyAndMetricsBlock}
      </div>

      {shouldShowSubTabs && <div className="order-1 desktop-shell:order-2">{subTabsBar}</div>}
    </div>
  );
};
