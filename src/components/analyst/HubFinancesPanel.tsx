import React, { useId, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, ChevronDown, ChevronUp, Info, Wallet } from 'lucide-react';
import { buildFinancesPanelFromSave, type ClubFinancesPanelData } from '../../utils/clubFinances';
import { useCurrency } from '../../context/CurrencyContext';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatCompactAnnualMoney,
  formatExactWeeklyWage,
  formatSignedWeeklyWageDelta,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from '../../utils/formatting';
import type { HydratedSaveState } from '../../utils/fmSaveHydrator';
import type { SaveHistoryPoint } from '../../services/saveCache';
import type { PlayerRecord, StaffRecord } from '../../types/fm27';
import { usePriorSnapshots } from '../../hooks/usePriorSnapshots';
import type { BudgetCommitmentStage } from '../../utils/postDealBudgetLedger';
import { buildProjectedWageRoomSummary } from '../../utils/projectedWageRoom';
import { FinanceScenarioPanel } from '../FinanceScenarioPanel';
import { TransferPlanSandbox } from '../TransferPlanSandbox';
import { MetricInfoPopover } from '../MetricInfoPopover';
import { DataTable, type DataTableColumn } from '../DataTable';
import { DisclosureButton } from '../DisclosureButton';
import { ScrollableTableRegion } from '../ScrollableTableRegion';
import { KpiStrip, KpiTile } from '../KpiTile';
import { PrimaryButton } from '../ui/PrimaryButton';
import { PartialSaveNotice } from '../ui/PartialSaveNotice';
import { SectionHeading } from '../ui/SectionHeading';
import { StatusBadge } from '../ui/StatusBadge';
import { captureEvent } from '../../utils/telemetry';

const NEUTRAL_VALUE_CLASS = 'text-slate-500 dark:text-slate-400';

const FinancesStat: React.FC<{
  label: string;
  value: string;
  hint?: string;
  valueTitle?: string;
  valueClassName?: string;
  className?: string;
}> = ({ label, value, hint, valueTitle, valueClassName, className }) => (
  <KpiTile
    size="primary"
    label={label}
    value={value}
    sublabel={hint}
    valueTitle={valueTitle}
    valueClassName={valueClassName || 'text-slate-900 dark:text-white'}
    className={className}
  />
);

export interface HubFinancesPanelProps {
  data?: ClubFinancesPanelData;
  hydratedSave?: HydratedSaveState | null;
  players: PlayerRecord[];
  staff?: StaffRecord[];
  balanceLabel?: string | null;
  wageSpendLabel?: string | null;
  currencySymbol?: CurrencySymbol;
  saveDate?: string | null;
  snapshotResetNonce?: number;
  snapshotHistoryRevision?: number;
  priorSnapshots?: ReadonlyArray<SaveHistoryPoint> | null;
  isFastSync?: boolean;
  onRequestFullSync?: () => void;
}

const COMMITMENT_STAGE_TONE: Record<BudgetCommitmentStage, 'neutral' | 'positive' | 'warning'> = {
  post_cutoff: 'neutral',
  agreed_incoming: 'positive',
  pending_bid: 'warning',
  outgoing_offer: 'positive',
};

/** Cash, payroll, 12-month cashflow ledger, and sponsorship decoded from the save. */
export const HubFinancesPanel: React.FC<HubFinancesPanelProps> = ({
  data,
  hydratedSave,
  players,
  staff,
  balanceLabel,
  wageSpendLabel,
  currencySymbol,
  saveDate,
  snapshotResetNonce = 0,
  snapshotHistoryRevision = 0,
  priorSnapshots: priorSnapshotsProp,
  isFastSync,
  onRequestFullSync,
}) => {
  const { currencySymbol: contextCurrencySymbol } = useCurrency();
  const [showFullLedger, setShowFullLedger] = useState(false);
  const [showCommitments, setShowCommitments] = useState(false);
  const commitmentsPanelId = useId();
  const ledgerPanelId = useId();
  const clubName = hydratedSave?.decodedPayload?.meta?.clubName ?? null;
  const priorSnapshots = usePriorSnapshots({
    clubName,
    enabled: Boolean(!data && hydratedSave),
    snapshotResetNonce,
    snapshotHistoryRevision,
    overrideSnapshots: priorSnapshotsProp,
  });
  const resolvedCurrencySymbol = useMemo(
    () =>
      currencySymbol ??
      (contextCurrencySymbol !== DEFAULT_CURRENCY_SYMBOL
        ? contextCurrencySymbol
        : resolveCurrencySymbol(
            hydratedSave?.balanceLabel,
            balanceLabel,
            hydratedSave?.wageComplianceLabel,
            wageSpendLabel,
            contextCurrencySymbol,
          )),
    [
      currencySymbol,
      contextCurrencySymbol,
      hydratedSave?.balanceLabel,
      balanceLabel,
      hydratedSave?.wageComplianceLabel,
      wageSpendLabel,
    ],
  );
  const financesPanel = useMemo(
    () =>
      data ??
      buildFinancesPanelFromSave({
        hydratedSave,
        players,
        staff,
        balanceLabel,
        wageSpendLabel,
        currencySymbol: resolvedCurrencySymbol,
        priorSnapshots,
        saveDate,
        clubName,
      }),
    [
      data,
      hydratedSave,
      players,
      staff,
      balanceLabel,
      wageSpendLabel,
      resolvedCurrencySymbol,
      priorSnapshots,
      saveDate,
      clubName,
    ],
  );
  const ledger = financesPanel.cashflowLedger;
  const latest = ledger.latest;
  const postDealLedger = financesPanel.postDealBudgetLedger ?? null;
  const projectedWageRoom = useMemo(
    () =>
      buildProjectedWageRoomSummary({
        players,
        agreedDeals: hydratedSave?.agreedDeals ?? hydratedSave?.decodedPayload?.agreedDeals ?? null,
        saveDate,
        wagePayrollWeekly: financesPanel.payroll.wagePayrollWeekly,
        wageBudgetWeekly: financesPanel.payroll.wageBudgetWeekly,
        balance: financesPanel.cash.balanceAmount,
        monthlyNet: financesPanel.cash.monthlyNetAmount,
        monthlyBurnRate: financesPanel.cash.monthlyBurnRate,
        currencySymbol: financesPanel.currencySymbol,
      }),
    [players, saveDate, financesPanel, hydratedSave],
  );

  const hasDecodedFinances = Boolean(
    data ||
    financesPanel.cash.balanceAmount !== null ||
    financesPanel.cash.monthlyNetAmount !== null ||
    financesPanel.payroll.wagePayrollWeekly !== null ||
    financesPanel.payroll.wageBudgetWeekly !== null ||
    financesPanel.payroll.staffPayrollWeekly !== null ||
    financesPanel.cashflowLedger.monthCount > 0 ||
    financesPanel.sponsorships.length > 0,
  );
  const hasScenarioBaselines = Boolean(
    financesPanel.cash.balanceAmount !== null ||
    financesPanel.cash.monthlyNetAmount !== null ||
    financesPanel.payroll.wagePayrollWeekly !== null ||
    financesPanel.payroll.wageBudgetWeekly !== null,
  );

  const resolvedIsFastSync = isFastSync ?? Boolean(hydratedSave?.fastSync);

  if (!hasDecodedFinances) {
    return (
      <section
        aria-label="Club Finances"
        className="rounded-2xl border border-slate-200 dark:border-slate-800 surface-elevated p-4 sm:p-5 space-y-2"
      >
        <SectionHeading
          level={2}
          scale="section"
          id="hub-finances-heading"
          className="text-slate-900 dark:text-white flex items-center gap-2"
        >
          <Wallet
            aria-hidden="true"
            className="h-4 w-4 text-amber-500 dark:text-amber-400 shrink-0"
          />
          Club Finances
        </SectionHeading>
        <p className="type-body text-slate-600 dark:text-slate-400">
          {resolvedIsFastSync
            ? 'No decoded club finances yet — Fast Sync skipped bank balance, cash runway, weekly payroll, and sponsorship deals. Run Full Sync to load full club finances.'
            : 'No decoded club finances yet. Import a full .fm save to inspect bank balance, cash runway, weekly payroll, and sponsorship deals.'}
        </p>
        {onRequestFullSync && (
          <div className="pt-1.5">
            <PrimaryButton
              size="sm"
              onClick={() => {
                captureEvent('full_sync_cta_clicked', { source: 'finances_panel' });
                onRequestFullSync();
              }}
            >
              {resolvedIsFastSync ? 'Run Full Sync' : 'Import .fm Save'}
            </PrimaryButton>
          </div>
        )}
      </section>
    );
  }

  const hasAvgNetTile = ledger.monthCount > 1;
  const hasScoutingBudgetTile = Boolean(
    financesPanel.cash.scoutingBudgetLabel && financesPanel.cash.scoutingBudgetLabel !== '--',
  );
  const runwaySpansMobileRow = !hasAvgNetTile && !hasScoutingBudgetTile;
  const scoutingSpansMobileRow = hasAvgNetTile && hasScoutingBudgetTile;

  const payrollCurrency = (financesPanel.currencySymbol ||
    DEFAULT_CURRENCY_SYMBOL) as CurrencySymbol;
  const exactComplianceTitle = (() => {
    const payroll = financesPanel.payroll.wagePayrollWeekly;
    const budget = financesPanel.payroll.wageBudgetWeekly;
    if (payroll !== null && budget !== null) {
      const deltaExact = formatSignedWeeklyWageDelta(
        Math.round(budget - payroll),
        payrollCurrency,
        'exact',
      );
      return `Exact: ${formatExactWeeklyWage(payroll, payrollCurrency).replace(/\/wk$/, '')} / ${formatExactWeeklyWage(budget, payrollCurrency)} (${deltaExact})`;
    }
    if (payroll !== null) {
      return `Exact: ${formatExactWeeklyWage(payroll, payrollCurrency)}`;
    }
    return undefined;
  })();

  return (
    <section
      aria-label="Club Finances"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 surface-elevated p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <SectionHeading
            level={2}
            scale="section"
            id="hub-finances-heading"
            className="hidden md:flex text-slate-900 dark:text-white items-center gap-2"
          >
            <Wallet className="h-4 w-4 text-amber-500 dark:text-amber-400 shrink-0" />
            Club Finances
          </SectionHeading>
          <SectionHeading level={2} scale="section" className="sr-only md:hidden">
            Finances Overview
          </SectionHeading>
          <p className="type-body text-slate-500 dark:text-slate-400 md:mt-0.5">
            Cash, payroll &amp; sponsorship from your save — the same figures the Analyst uses.
          </p>
        </div>
        <StatusBadge
          title={exactComplianceTitle}
          tone={
            financesPanel.payroll.wageSeverity === 'over'
              ? 'critical'
              : financesPanel.payroll.wageSeverity === 'minor_over'
                ? 'warning'
                : financesPanel.payroll.wageSeverity === 'under'
                  ? 'positive'
                  : 'neutral'
          }
          size="sm"
          wrap
          className="font-mono tabular-nums max-w-full"
        >
          {financesPanel.payroll.wageComplianceLabel}
        </StatusBadge>
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
            Cash &amp; Runway
          </SectionHeading>
          <MetricInfoPopover metricId="cash_runway" />
        </div>
        <KpiStrip columns={3}>
          <FinancesStat
            label="Bank Balance"
            value={financesPanel.cash.balanceLabel}
            valueClassName={
              financesPanel.cash.balanceAmount === null || financesPanel.cash.balanceLabel === '--'
                ? NEUTRAL_VALUE_CLASS
                : financesPanel.cash.isInDebt
                  ? 'text-rose-600 dark:text-rose-300'
                  : 'text-emerald-600 dark:text-emerald-300'
            }
          />
          <FinancesStat
            label="Latest Monthly Net"
            value={financesPanel.cash.monthlyNetLabel}
            hint={latest ? latest.monthLabel : undefined}
            valueClassName={
              financesPanel.cash.monthlyNetAmount === null ||
              financesPanel.cash.monthlyNetLabel === '--'
                ? NEUTRAL_VALUE_CLASS
                : financesPanel.cash.monthlyNetAmount < 0
                  ? 'text-rose-600 dark:text-rose-300'
                  : 'text-emerald-600 dark:text-emerald-300'
            }
          />
          {hasAvgNetTile && (
            <FinancesStat
              label={`${ledger.monthCount}-Mo Avg Net`}
              value={financesPanel.cash.averageMonthlyNetLabel}
              hint={
                ledger.lumpSumMonths.length > 0
                  ? 'Includes lump-sum months'
                  : `Across ${ledger.monthCount} months`
              }
              valueClassName={
                financesPanel.cash.averageMonthlyNetAmount === null ||
                financesPanel.cash.averageMonthlyNetLabel === '--'
                  ? NEUTRAL_VALUE_CLASS
                  : financesPanel.cash.averageMonthlyNetAmount < 0
                    ? 'text-amber-600 dark:text-amber-300'
                    : 'text-emerald-600 dark:text-emerald-300'
              }
            />
          )}
          <FinancesStat
            label="Financial Runway"
            value={financesPanel.cash.runwayLabel}
            className={runwaySpansMobileRow ? '@[15em]:col-span-2 @[36em]:col-span-1' : undefined}
            valueClassName={
              financesPanel.cash.runwayStatus === null || financesPanel.cash.runwayLabel === '--'
                ? NEUTRAL_VALUE_CLASS
                : financesPanel.cash.runwayStatus === 'Critical'
                  ? 'text-rose-600 dark:text-rose-300'
                  : financesPanel.cash.runwayStatus === 'Warning'
                    ? 'text-amber-600 dark:text-amber-300'
                    : 'text-emerald-600 dark:text-emerald-300'
            }
          />
          {hasScoutingBudgetTile && (
            <FinancesStat
              label="Scouting Budget"
              value={financesPanel.cash.scoutingBudgetLabel!}
              className={
                scoutingSpansMobileRow ? '@[15em]:col-span-2 @[36em]:col-span-1' : undefined
              }
            />
          )}
        </KpiStrip>
        {financesPanel.cash.runwayWarning && (
          <p
            role="status"
            aria-live="polite"
            className="flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 type-body text-amber-700 dark:text-amber-200"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>{financesPanel.cash.runwayWarning}</span>
          </p>
        )}
      </div>

      {postDealLedger && postDealLedger.available && (
        <div
          data-testid="post-deal-budget-ledger"
          className="space-y-4 border-t border-slate-200 dark:border-slate-800 pt-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
            <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
              Post-Deal Transfer &amp; Wage Budget
            </SectionHeading>
            <span className="type-meta text-slate-600 dark:text-slate-400">
              {postDealLedger.reconciliationNote}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-11 gap-3 items-stretch">
            <div className="lg:col-span-3 surface-recessed p-4 flex flex-col justify-between">
              <div className="type-label text-slate-600 dark:text-slate-400">1. Monthly Record</div>
              <div className="mt-3 space-y-2">
                <div>
                  <div className="type-meta text-slate-500 dark:text-slate-400">
                    Transfer Budget
                  </div>
                  <div className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {postDealLedger.monthlyRecord.transferBudgetLabel}
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="type-meta text-slate-500 dark:text-slate-400">Wage Room</span>
                  <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {postDealLedger.monthlyRecord.wageRoomLabel}
                  </span>
                </div>
              </div>
            </div>

            <div className="hidden lg:flex lg:col-span-1 items-center justify-center text-slate-400 dark:text-slate-400">
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </div>

            <div className="lg:col-span-3 rounded-xl border border-emerald-500/40 bg-emerald-50/60 dark:bg-emerald-950/25 p-4 flex flex-col justify-between">
              <div className="type-label font-semibold text-slate-900 dark:text-white">
                2. After Settled &amp; Agreed
              </div>
              <div className="mt-3 space-y-2">
                <div>
                  <div className="type-meta text-slate-500 dark:text-slate-400">
                    Transfer Budget
                  </div>
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="font-mono text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                      {postDealLedger.afterSettledAndAgreed.transferBudgetLabel}
                    </span>
                    {postDealLedger.afterSettledAndAgreed.transferDeltaLabel && (
                      <span className="font-mono text-xs font-semibold text-rose-700 dark:text-rose-300 tabular-nums">
                        {postDealLedger.afterSettledAndAgreed.transferDeltaLabel}
                      </span>
                    )}
                  </div>
                </div>
                <div className="pt-2 border-t border-emerald-500/20 flex flex-wrap items-center justify-between gap-2">
                  <span className="type-meta text-slate-500 dark:text-slate-400">Wage Room</span>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      postDealLedger.afterSettledAndAgreed.wageRoomWeekly !== null &&
                      postDealLedger.afterSettledAndAgreed.wageRoomWeekly < 0
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {postDealLedger.afterSettledAndAgreed.wageRoomLabel}
                  </span>
                </div>
              </div>
            </div>

            <div className="hidden lg:flex lg:col-span-1 items-center justify-center text-slate-400 dark:text-slate-400">
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </div>

            <div className="lg:col-span-3 surface-recessed p-4 flex flex-col justify-between">
              <div className="type-label text-slate-600 dark:text-slate-400">
                3. If Pending Bids Complete
              </div>
              <div className="mt-3 space-y-2">
                <div>
                  <div className="type-meta text-slate-500 dark:text-slate-400">
                    Transfer Budget
                  </div>
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span
                      className={`font-mono text-xl font-bold tabular-nums ${
                        postDealLedger.pendingBidsExhaustBudget
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {postDealLedger.ifPendingBidsComplete.transferBudgetLabel}
                    </span>
                    {postDealLedger.ifPendingBidsComplete.transferDeltaLabel && (
                      <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                        {postDealLedger.ifPendingBidsComplete.transferDeltaLabel}
                      </span>
                    )}
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="type-meta text-slate-500 dark:text-slate-400">Wage Room</span>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      postDealLedger.ifPendingBidsComplete.wageRoomWeekly !== null &&
                      postDealLedger.ifPendingBidsComplete.wageRoomWeekly < 0
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {postDealLedger.ifPendingBidsComplete.wageRoomLabel}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="surface-recessed overflow-hidden">
            <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words text-sm font-semibold text-slate-900 dark:text-white">
                Active &amp; Post-Cutoff Commitments ({postDealLedger.commitments.length})
              </span>
              {postDealLedger.commitments.length > 0 && (
                <DisclosureButton
                  expanded={showCommitments}
                  controlsId={commitmentsPanelId}
                  onClick={() => setShowCommitments((open) => !open)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 min-h-11 desktop-shell:min-h-[36px] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  {showCommitments ? (
                    <>
                      Hide commitments
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </>
                  ) : (
                    <>
                      Show commitments
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </>
                  )}
                </DisclosureButton>
              )}
            </div>

            {postDealLedger.commitments.length === 0 ? (
              <p className="px-4 py-3 type-body text-slate-600 dark:text-slate-400">
                No post-cutoff signings, agreed incoming deals, or active transfer offers detected
                in this save.
              </p>
            ) : showCommitments ? (
              <div id={commitmentsPanelId}>
                <ScrollableTableRegion label="Active and post-cutoff transfer commitments">
                  <table className="w-full text-left border-collapse">
                    <caption className="sr-only">
                      Active and post-cutoff transfer commitments
                    </caption>
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 surface-strip">
                        <th
                          scope="col"
                          className="py-2 px-4 type-label uppercase tracking-wider text-slate-600 dark:text-slate-400"
                        >
                          Player &amp; Club
                        </th>
                        <th
                          scope="col"
                          className="py-2 px-4 type-label uppercase tracking-wider text-slate-600 dark:text-slate-400"
                        >
                          Stage
                        </th>
                        <th
                          scope="col"
                          className="py-2 px-4 type-label uppercase tracking-wider text-slate-600 dark:text-slate-400 text-right"
                        >
                          Transfer Fee
                        </th>
                        <th
                          scope="col"
                          className="py-2 px-4 type-label uppercase tracking-wider text-slate-600 dark:text-slate-400 text-right"
                        >
                          Weekly Wage
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                      {postDealLedger.commitments.map((item) => {
                        const feeToneClass =
                          item.stage === 'outgoing_offer'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : item.stage === 'pending_bid'
                              ? 'text-amber-700 dark:text-amber-300'
                              : item.transferFeeDelta !== null && item.transferFeeDelta < 0
                                ? 'text-rose-700 dark:text-rose-300'
                                : 'text-slate-600 dark:text-slate-300';
                        const wageToneClass =
                          item.stage === 'outgoing_offer' ||
                          (item.weeklyWageDelta !== null && item.weeklyWageDelta < 0)
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : item.stage === 'pending_bid'
                              ? 'text-amber-700 dark:text-amber-300'
                              : item.weeklyWageDelta !== null && item.weeklyWageDelta > 0
                                ? 'text-rose-700 dark:text-rose-300'
                                : 'text-slate-600 dark:text-slate-300';
                        return (
                          <tr
                            key={item.id}
                            className="hover:bg-slate-100/60 dark:hover:bg-slate-900/50 transition-colors"
                          >
                            <td className="py-2 px-4 text-sm font-medium text-slate-900 dark:text-white">
                              <span>{item.playerName}</span>
                              {item.otherClubName ? (
                                <span className="text-slate-500 dark:text-slate-400">
                                  {' '}
                                  · {item.otherClubName}
                                </span>
                              ) : null}
                            </td>
                            <td className="py-2 px-4">
                              <StatusBadge tone={COMMITMENT_STAGE_TONE[item.stage]} size="xs" wrap>
                                {item.stageLabel}
                              </StatusBadge>
                            </td>
                            <td
                              className={`py-2 px-4 font-mono text-xs sm:text-sm font-semibold tabular-nums text-right ${feeToneClass}`}
                            >
                              {item.transferFeeLabel}
                            </td>
                            <td
                              className={`py-2 px-4 font-mono text-xs sm:text-sm font-semibold tabular-nums text-right ${wageToneClass}`}
                            >
                              {item.weeklyWageLabel}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </ScrollableTableRegion>
              </div>
            ) : null}
          </div>

          <p className="flex items-start gap-2 type-body text-slate-600 dark:text-slate-400">
            <Info
              className="h-4 w-4 shrink-0 mt-0.5 text-slate-500 dark:text-slate-400"
              aria-hidden="true"
            />
            <span>
              Shortlist budget gates and the AI Analyst use the{' '}
              <span className="font-semibold text-slate-900 dark:text-white">
                &ldquo;After Settled &amp; Agreed&rdquo;
              </span>{' '}
              figure (
              <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                {postDealLedger.afterSettledAndAgreed.transferBudgetLabel}
              </span>
              ) and warn if pending bids exhaust remaining cash.
            </span>
          </p>
        </div>
      )}

      {ledger.monthCount > 0 && (
        <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
              Money In vs Money Out{latest ? ` · ${latest.monthLabel}` : ''}
            </SectionHeading>
            {ledger.months.length > 1 && (
              <DisclosureButton
                expanded={showFullLedger}
                controlsId={ledgerPanelId}
                onClick={() => setShowFullLedger((open) => !open)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 min-h-11 desktop-shell:min-h-[36px] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                {showFullLedger ? (
                  <>
                    Hide {ledger.monthCount}-month ledger
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Show {ledger.monthCount}-month ledger
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </>
                )}
              </DisclosureButton>
            )}
          </div>

          {ledger.hasDetailedBreakdown && latest ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <FinancesStat
                  label="Money In"
                  value={latest.totalIncomeLabel}
                  hint={
                    latest.netTransfers !== null && latest.netTransfers < 0
                      ? `${latest.incomeExTransfersLabel} club + ${latest.netTransfersLabel.replace(' in', '')} transfers`
                      : 'All club income'
                  }
                  valueClassName="text-emerald-600 dark:text-emerald-300"
                />
                <FinancesStat
                  label="Money Out"
                  value={latest.totalExpenditureLabel}
                  hint={
                    latest.netTransfers !== null && latest.netTransfers > 0
                      ? `Includes ${latest.netTransfersLabel}`
                      : 'All monthly outgoings'
                  }
                  valueClassName="text-rose-600 dark:text-rose-300"
                />
                <FinancesStat
                  label="Total Wages Paid"
                  value={latest.monthlyWageBillLabel}
                  hint="Players, staff & bonuses combined"
                />
                <FinancesStat
                  label="Other Running Costs"
                  value={latest.nonWageCostsLabel}
                  hint="Stadium, youth, tax & upkeep"
                />
              </div>

              {ledger.lumpSumMonths.length > 0 && (
                <p className="flex items-start gap-1.5 rounded-lg border border-sky-500/30 bg-sky-50 dark:bg-sky-950/30 px-3 py-2 text-xs text-sky-800 dark:text-sky-200">
                  <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Big income months (already in your balance):{' '}
                    {ledger.lumpSumMonths
                      .map((m) => `${m.monthLabel} (${m.totalIncomeLabel})`)
                      .join(', ')}
                    . Ordinary months average {ledger.ordinaryMonthsAvgNetLabel}; the full{' '}
                    {ledger.monthCount}-month average is {ledger.averageMonthlyNetLabel}.
                  </span>
                </p>
              )}
            </>
          ) : (
            <PartialSaveNotice
              description="Re-sync your .fm save to unlock the full Money In vs Money Out monthly breakdown."
              actionLabel={resolvedIsFastSync ? 'Run Full Sync' : 'Import .fm Save'}
              onAction={onRequestFullSync}
              telemetryEventName="full_sync_cta_clicked"
              telemetrySource="finances_panel"
              tone="slate"
              testId="finances-cashflow-partial-notice"
            />
          )}

          {showFullLedger &&
            (() => {
              const ledgerRows = [...ledger.months].reverse();
              const ledgerColumns: DataTableColumn<(typeof ledgerRows)[number]>[] = [
                {
                  id: 'month',
                  header: 'Month',
                  align: 'left',
                  cellClassName:
                    'font-sans font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap',
                  render: (row) => (
                    <>
                      {row.monthLabel}
                      {row.isLumpSumMonth && (
                        <span className="ml-1.5 rounded-md bg-emerald-500/20 px-1 py-0.5 type-label font-bold uppercase text-emerald-700 dark:text-emerald-300">
                          Lump sum
                        </span>
                      )}
                    </>
                  ),
                },
                ...(ledger.hasDetailedBreakdown
                  ? ([
                      {
                        id: 'in',
                        header: 'In',
                        align: 'right',
                        numeric: true,
                        cellClassName: 'text-emerald-700 dark:text-emerald-300 whitespace-nowrap',
                        render: (row) => row.totalIncomeLabel,
                      },
                      {
                        id: 'out',
                        header: 'Out',
                        align: 'right',
                        numeric: true,
                        cellClassName: 'text-slate-700 dark:text-slate-300 whitespace-nowrap',
                        render: (row) => row.totalExpenditureLabel,
                      },
                      {
                        id: 'wages',
                        header: 'Wages',
                        align: 'right',
                        numeric: true,
                        cellClassName: 'text-slate-600 dark:text-slate-400 whitespace-nowrap',
                        render: (row) => row.monthlyWageBillLabel,
                      },
                    ] as DataTableColumn<(typeof ledgerRows)[number]>[])
                  : []),
                {
                  id: 'net',
                  header: 'Net',
                  align: 'right',
                  numeric: true,
                  cellClassName: (row) =>
                    `font-semibold whitespace-nowrap ${
                      row.netCashflow < 0
                        ? 'text-rose-600 dark:text-rose-300'
                        : 'text-emerald-600 dark:text-emerald-300'
                    }`,
                  render: (row) => row.netLabel,
                },
                {
                  id: 'balance',
                  header: 'Balance',
                  align: 'right',
                  numeric: true,
                  cellClassName: (row) =>
                    `whitespace-nowrap ${
                      row.balance < 0
                        ? 'text-rose-600 dark:text-rose-300'
                        : 'text-slate-900 dark:text-white'
                    }`,
                  render: (row) => row.balanceLabel,
                },
              ];
              return (
                <div id={ledgerPanelId}>
                  <DataTable
                    label="Monthly cashflow ledger"
                    dense
                    containerClassName="overflow-x-auto overflow-y-auto max-h-72 rounded-xl border border-slate-200 dark:border-slate-800"
                    rows={ledgerRows}
                    getRowKey={(row) => row.month}
                    rowClassName={(row) =>
                      row.isLumpSumMonth ? 'bg-emerald-500/5 dark:bg-emerald-500/10' : ''
                    }
                    columns={ledgerColumns}
                  />
                </div>
              );
            })()}
        </div>
      )}

      <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
        {hasScenarioBaselines ? (
          <>
            <FinanceScenarioPanel
              key={snapshotResetNonce}
              balance={financesPanel.cash.balanceAmount}
              monthlyNet={financesPanel.cash.monthlyNetAmount}
              monthlyBurnRate={financesPanel.cash.monthlyBurnRate}
              wagePayrollWeekly={financesPanel.payroll.wagePayrollWeekly}
              wageBudgetWeekly={financesPanel.payroll.wageBudgetWeekly}
              currencySymbol={financesPanel.currencySymbol}
              baselineRunwayMonths={financesPanel.cash.runwayMonths}
              baselineRunwayLabel={financesPanel.cash.runwayLabel}
            />
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3">
              <TransferPlanSandbox
                key={snapshotResetNonce}
                squad={players}
                finance={{
                  balance: financesPanel.cash.balanceAmount,
                  monthlyNet: financesPanel.cash.monthlyNetAmount,
                  monthlyBurnRate: financesPanel.cash.monthlyBurnRate,
                  wagePayrollWeekly: financesPanel.payroll.wagePayrollWeekly,
                  wageBudgetWeekly: financesPanel.payroll.wageBudgetWeekly,
                  currencySymbol: financesPanel.currencySymbol,
                  baselineRunwayMonths: financesPanel.cash.runwayMonths,
                  baselineRunwayLabel: financesPanel.cash.runwayLabel,
                }}
              />
            </div>
          </>
        ) : (
          <PartialSaveNotice
            description="Import a full .fm save with decoded cash or payroll baselines to unlock financial modeling and transfer planning."
            actionLabel={resolvedIsFastSync ? 'Run Full Sync' : 'Import .fm Save'}
            onAction={onRequestFullSync}
            telemetryEventName="full_sync_cta_clicked"
            telemetrySource="finances_panel"
            tone="slate"
            testId="finances-baselines-partial-notice"
          />
        )}
      </div>

      <div className="space-y-2">
        <div className="space-y-0.5">
          <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
            Weekly Payroll Breakdown
          </SectionHeading>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            In FM27, your Wage Budget only caps players. Backroom staff wages are paid separately
            from club cash.
          </p>
        </div>
        {financesPanel.payroll.combinedKnownWeeklyPayroll !== null && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed px-3 py-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span className="type-meta font-semibold text-slate-700 dark:text-slate-300">
              Combined Weekly Wages (Players + Known Staff)
            </span>
            <span
              title={`Exact: ${formatExactWeeklyWage(financesPanel.payroll.combinedKnownWeeklyPayroll, payrollCurrency)}`}
              className="font-mono text-sm font-bold text-slate-950 dark:text-white tabular-nums"
            >
              ~{financesPanel.payroll.combinedKnownWeeklyPayrollLabel}
            </span>
            <span className="w-full type-meta text-slate-500 dark:text-slate-400">
              Player Wage Bill ({financesPanel.payroll.clubPayrollLabel}) + known backroom staff
              {financesPanel.payroll.staffMissingWageCount > 0
                ? ` (${financesPanel.payroll.staffMissingWageCount} staff without a listed wage excluded)`
                : ''}
            </span>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FinancesStat
            label="Player Wage Bill"
            value={financesPanel.payroll.clubPayrollLabel}
            valueTitle={
              financesPanel.payroll.wagePayrollWeekly !== null
                ? `Exact: ${formatExactWeeklyWage(financesPanel.payroll.wagePayrollWeekly, payrollCurrency)}`
                : undefined
            }
            hint="Official player spend counted against your FM27 wage budget — staff wages are separate and not included"
          />
          <FinancesStat
            label="Player Wage Budget"
            value={financesPanel.payroll.wageBudgetLabel}
            valueTitle={
              financesPanel.payroll.wageBudgetWeekly !== null
                ? `Exact: ${formatExactWeeklyWage(financesPanel.payroll.wageBudgetWeekly, payrollCurrency)}`
                : undefined
            }
            hint={financesPanel.payroll.wageHeadroomLabel}
          />
          <FinancesStat
            label="Weekly Staff Payroll"
            value={financesPanel.payroll.staffPayrollLabel}
            valueTitle={
              financesPanel.payroll.staffPayrollWeekly !== null
                ? `Exact: ${formatExactWeeklyWage(financesPanel.payroll.staffPayrollWeekly, payrollCurrency)}`
                : undefined
            }
            hint="Paid on top of player wages — separate from the player wage bill; board/executives without contracts excluded"
          />
          <FinancesStat
            label="Squad Wage Subtotal"
            value={financesPanel.payroll.squadWageSubtotalLabel}
            valueTitle={
              typeof financesPanel.payroll.squadWageSubtotalWeekly === 'number'
                ? `Exact: ${formatExactWeeklyWage(financesPanel.payroll.squadWageSubtotalWeekly, payrollCurrency)}`
                : undefined
            }
            hint="Included inside the Player Wage Bill above (not extra). Sum of individual player contracts — a subset of the player wage bill, lower because youth, loan, and bonus commitments are separate"
          />
        </div>
        {projectedWageRoom.available && projectedWageRoom.expiringCount > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 surface-recessed p-3 space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="type-label font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Projected Wage Room After ≤{projectedWageRoom.maxMonths}m Leavers
              </div>
              <span
                title={`Exact: ${projectedWageRoom.expiringReliefWeekly > 0 ? '+' : ''}${formatExactWeeklyWage(projectedWageRoom.expiringReliefWeekly, payrollCurrency)}`}
                className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums"
              >
                {projectedWageRoom.expiringReliefLabel} unbanked relief (
                {projectedWageRoom.expiringCount} expiring)
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="min-w-0">
                <div className="type-label uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Current Wage Room
                </div>
                <div
                  title={
                    projectedWageRoom.currentWageRoomWeekly !== null
                      ? `Exact: ${formatSignedWeeklyWageDelta(projectedWageRoom.currentWageRoomWeekly, payrollCurrency)}`
                      : undefined
                  }
                  className="font-mono text-xs sm:text-sm font-bold text-slate-900 dark:text-white tabular-nums"
                >
                  {projectedWageRoom.currentWageRoomLabel}
                </div>
              </div>
              <div className="min-w-0">
                <div className="type-label uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  After ≤{projectedWageRoom.maxMonths}m Expiring Contracts
                </div>
                <div
                  title={
                    projectedWageRoom.projectedWageRoomWeekly !== null
                      ? `Exact: ${formatSignedWeeklyWageDelta(projectedWageRoom.projectedWageRoomWeekly, payrollCurrency)}`
                      : undefined
                  }
                  className="font-mono text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums"
                >
                  {projectedWageRoom.projectedWageRoomLabel}
                </div>
              </div>
            </div>
            {projectedWageRoom.topExpiringEarners.length > 0 && (
              <div className="type-meta text-slate-600 dark:text-slate-400">
                Largest expiring deals:{' '}
                {projectedWageRoom.topExpiringEarners.map((e, idx) => (
                  <React.Fragment key={e.id}>
                    {idx > 0 ? ' · ' : ''}
                    <span title={`Exact: ${formatExactWeeklyWage(e.wagePw, payrollCurrency)}`}>
                      {e.name} ({e.wageLabel})
                    </span>
                  </React.Fragment>
                ))}
                {projectedWageRoom.expiringMissingWageCount > 0
                  ? ` · ${projectedWageRoom.expiringMissingWageCount} without listed wage excluded`
                  : ''}
              </div>
            )}
            <p className="type-body text-slate-500 dark:text-slate-400">
              {projectedWageRoom.unbankedNote}
            </p>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <SectionHeading level={3} scale="card" className="text-slate-900 dark:text-white">
          Sponsorship Deals
        </SectionHeading>
        {financesPanel.sponsorships.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No decoded sponsorship amounts in this save.
          </p>
        ) : (
          <>
            <ul className="space-y-1.5">
              {financesPanel.sponsorships.map((deal, idx) => {
                const showDealType =
                  deal.type.trim().toLowerCase() !== deal.name.trim().toLowerCase();
                const dateRange =
                  deal.start && deal.start !== '--'
                    ? `${deal.start}${deal.expires && deal.expires !== '--' ? ` to ${deal.expires}` : ''}`
                    : deal.expires && deal.expires !== '--'
                      ? `Ends ${deal.expires}`
                      : '';
                const subtitle = [showDealType ? deal.type : '', dateRange]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <li
                    key={`${deal.name}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 surface-recessed px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate">
                        {deal.name}
                      </div>
                      {subtitle && (
                        <div className="text-slate-500 dark:text-slate-400 truncate">
                          {subtitle}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {deal.datesReordered && (
                        <MetricInfoPopover
                          title="Dates reordered"
                          description="The save file stored this ended contract's start and end dates in reverse order."
                          ariaLabel={`Explain dates reordered for ${deal.name}`}
                          triggerTone="warning"
                          triggerClassName="px-1.5 type-meta gap-0.5"
                          triggerContent={
                            <>
                              <AlertTriangle aria-hidden="true" className="h-2.5 w-2.5 shrink-0" />
                              <span>Dates reordered</span>
                            </>
                          }
                        />
                      )}
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          deal.annualValueLabel === MISSING_VALUE && deal.annualValue == null
                            ? NEUTRAL_VALUE_CLASS
                            : 'text-emerald-600 dark:text-emerald-300'
                        }`}
                      >
                        {typeof deal.annualValue === 'number'
                          ? formatCompactAnnualMoney(deal.annualValue, currencySymbol)
                          : deal.annualValueLabel === MISSING_VALUE
                            ? MISSING_VALUE
                            : deal.annualValueLabel}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Annual deals normally pay as a lump sum around their start/renewal date and are
              already included in your bank balance.
            </p>
          </>
        )}
      </div>
    </section>
  );
};
