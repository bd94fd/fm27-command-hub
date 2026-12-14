import React, { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Info, Wallet } from 'lucide-react';
import type { ClubFinancesPanelData } from '../../utils/clubFinances';
import type { PlayerRecord } from '../../types/fm27';
import { buildProjectedWageRoomSummary } from '../../utils/projectedWageRoom';
import { FinanceScenarioPanel } from '../FinanceScenarioPanel';
import { TransferPlanSandbox } from '../TransferPlanSandbox';
import { MetricInfoPopover } from '../MetricInfoPopover';
import { ScrollableTableRegion } from '../ScrollableTableRegion';

const FinancesStat: React.FC<{
  label: string;
  value: string;
  hint?: string;
  valueClassName?: string;
}> = ({ label, value, hint, valueClassName }) => (
  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-2.5 min-w-0">
    <div className="text-micro font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 leading-tight">
      {label}
    </div>
    <div
      className={`mt-0.5 font-mono text-sm font-bold break-words tabular-nums ${
        valueClassName || 'text-slate-900 dark:text-white'
      }`}
    >
      {value}
    </div>
    {hint && (
      <div className="text-xs text-slate-500 dark:text-slate-400 break-words">
        {hint}
      </div>
    )}
  </div>
);

export interface HubFinancesPanelProps {
  data: ClubFinancesPanelData;
  players: PlayerRecord[];
  saveDate?: string | null;
}

/** Cash, payroll, 12-month cashflow ledger, and sponsorship decoded from the save. */
export const HubFinancesPanel: React.FC<HubFinancesPanelProps> = ({
  data: financesPanel,
  players,
  saveDate,
}) => {
  const [showFullLedger, setShowFullLedger] = useState(false);
  const ledger = financesPanel.cashflowLedger;
  const latest = ledger.latest;
  const projectedWageRoom = useMemo(
    () =>
      buildProjectedWageRoomSummary({
        players,
        saveDate,
        wagePayrollWeekly: financesPanel.payroll.wagePayrollWeekly,
        wageBudgetWeekly: financesPanel.payroll.wageBudgetWeekly,
        balance: financesPanel.cash.balanceAmount,
        monthlyNet: financesPanel.cash.monthlyNetAmount,
        monthlyBurnRate: financesPanel.cash.monthlyBurnRate,
        currencySymbol: financesPanel.currencySymbol,
      }),
    [players, saveDate, financesPanel]
  );

  return (
    <section
      aria-labelledby="hub-finances-heading"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3
            id="hub-finances-heading"
            className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2"
          >
            <Wallet className="h-4 w-4 text-amber-500 dark:text-amber-400 shrink-0" />
            Club Finances
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Cash, payroll &amp; sponsorship decoded from the save — the same
            selectors the Analyst uses.
          </p>
        </div>
        <span
          className={`rounded-md border px-2 py-0.5 font-mono text-micro font-semibold tabular-nums ${
            financesPanel.payroll.wageSeverity === 'over'
              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40'
              : financesPanel.payroll.wageSeverity === 'minor_over'
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                : financesPanel.payroll.wageSeverity === 'under'
                  ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
          }`}
        >
          {financesPanel.payroll.wageComplianceLabel}
        </span>
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <h4 className="text-micro font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Cash &amp; Runway
          </h4>
          <MetricInfoPopover metricId="cash_runway" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <FinancesStat
            label="Bank Balance"
            value={financesPanel.cash.balanceLabel}
            valueClassName={
              financesPanel.cash.isInDebt
                ? 'text-rose-600 dark:text-rose-300'
                : 'text-emerald-600 dark:text-emerald-300'
            }
          />
          <FinancesStat
            label="Latest Monthly Net"
            value={financesPanel.cash.monthlyNetLabel}
            hint={latest ? latest.monthLabel : undefined}
            valueClassName={
              financesPanel.cash.monthlyNetAmount !== null &&
              financesPanel.cash.monthlyNetAmount < 0
                ? 'text-rose-600 dark:text-rose-300'
                : 'text-emerald-600 dark:text-emerald-300'
            }
          />
          {ledger.monthCount > 1 && (
            <FinancesStat
              label={`${ledger.monthCount}-Mo Avg Net`}
              value={financesPanel.cash.averageMonthlyNetLabel}
              hint={
                ledger.lumpSumMonths.length > 0
                  ? 'Includes lump-sum months'
                  : `Across ${ledger.monthCount} months`
              }
              valueClassName={
                financesPanel.cash.averageMonthlyNetAmount !== null &&
                financesPanel.cash.averageMonthlyNetAmount < 0
                  ? 'text-amber-600 dark:text-amber-300'
                  : 'text-emerald-600 dark:text-emerald-300'
              }
            />
          )}
          <FinancesStat
            label="Financial Runway"
            value={financesPanel.cash.runwayLabel}
            valueClassName={
              financesPanel.cash.runwayStatus === 'Critical'
                ? 'text-rose-600 dark:text-rose-300'
                : financesPanel.cash.runwayStatus === 'Warning'
                  ? 'text-amber-600 dark:text-amber-300'
                  : 'text-emerald-600 dark:text-emerald-300'
            }
          />
          {financesPanel.cash.scoutingBudgetLabel &&
            financesPanel.cash.scoutingBudgetLabel !== '--' && (
              <FinancesStat
                label="Scouting Budget"
                value={financesPanel.cash.scoutingBudgetLabel}
              />
            )}
        </div>
        {financesPanel.cash.runwayWarning && (
          <p
            role="status"
            aria-live="polite"
            className="flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-micro text-amber-700 dark:text-amber-200"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>{financesPanel.cash.runwayWarning}</span>
          </p>
        )}
      </div>

      {ledger.monthCount > 0 && (
        <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-micro font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Money In vs Money Out{latest ? ` · ${latest.monthLabel}` : ''}
            </h4>
            {ledger.months.length > 1 && (
              <button
                type="button"
                onClick={() => setShowFullLedger((open) => !open)}
                aria-expanded={showFullLedger}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 min-h-11 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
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
              </button>
            )}
          </div>

          {ledger.hasDetailedBreakdown && latest ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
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
                <p className="flex items-start gap-1.5 rounded-lg border border-sky-500/30 bg-sky-50 dark:bg-sky-950/30 px-2.5 py-1.5 text-xs text-sky-800 dark:text-sky-200">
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
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Re-sync your .fm save to unlock the full Money In vs Money Out monthly breakdown.
            </p>
          )}

          {showFullLedger && (
            <ScrollableTableRegion
              label="Monthly cashflow ledger"
              className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800"
            >
              <table className="w-full text-left font-mono text-xs tabular-nums">
                <thead className="bg-slate-100 dark:bg-slate-900 text-micro uppercase text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-2.5 py-2">Month</th>
                    {ledger.hasDetailedBreakdown && (
                      <>
                        <th className="px-2 py-2 text-right">In</th>
                        <th className="px-2 py-2 text-right">Out</th>
                        <th className="px-2 py-2 text-right">Wages</th>
                      </>
                    )}
                    <th className="px-2 py-2 text-right">Net</th>
                    <th className="px-2.5 py-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {[...ledger.months].reverse().map((row) => (
                    <tr
                      key={row.month}
                      className={
                        row.isLumpSumMonth
                          ? 'bg-emerald-500/5 dark:bg-emerald-500/10'
                          : undefined
                      }
                    >
                      <td className="px-2.5 py-1.5 font-sans font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {row.monthLabel}
                        {row.isLumpSumMonth && (
                          <span className="ml-1.5 rounded-md bg-emerald-500/20 px-1 py-0.5 text-micro font-bold uppercase text-emerald-700 dark:text-emerald-300">
                            Lump sum
                          </span>
                        )}
                      </td>
                      {ledger.hasDetailedBreakdown && (
                        <>
                          <td className="px-2 py-1.5 text-right text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                            {row.totalIncomeLabel}
                          </td>
                          <td className="px-2 py-1.5 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {row.totalExpenditureLabel}
                          </td>
                          <td className="px-2 py-1.5 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {row.monthlyWageBillLabel}
                          </td>
                        </>
                      )}
                      <td
                        className={`px-2 py-1.5 text-right font-semibold whitespace-nowrap ${
                          row.netCashflow < 0
                            ? 'text-rose-600 dark:text-rose-300'
                            : 'text-emerald-600 dark:text-emerald-300'
                        }`}
                      >
                        {row.netLabel}
                      </td>
                      <td
                        className={`px-2.5 py-1.5 text-right whitespace-nowrap ${
                          row.balance < 0
                            ? 'text-rose-600 dark:text-rose-300'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {row.balanceLabel}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollableTableRegion>
          )}
        </div>
      )}

      <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
        <FinanceScenarioPanel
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
      </div>

      <div className="space-y-2">
        <div className="space-y-0.5">
          <h4 className="text-micro font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Weekly Payroll Breakdown
          </h4>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            In FM27, your Wage Budget only caps players. Backroom staff wages are paid
            separately from club cash.
          </p>
        </div>
        {financesPanel.payroll.combinedKnownWeeklyPayroll !== null && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span className="text-micro font-semibold text-slate-700 dark:text-slate-300">
              Combined Weekly Wages (Players + Known Staff)
            </span>
            <span className="font-mono text-sm font-bold text-slate-950 dark:text-white tabular-nums">
              ~{financesPanel.payroll.combinedKnownWeeklyPayrollLabel}
            </span>
            <span className="w-full text-micro text-slate-500 dark:text-slate-400">
              Player Wage Bill ({financesPanel.payroll.clubPayrollLabel}) + known backroom staff
              {financesPanel.payroll.staffMissingWageCount > 0
                ? ` (${financesPanel.payroll.staffMissingWageCount} staff without a listed wage excluded)`
                : ''}
            </span>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <FinancesStat
            label="Player Wage Bill"
            value={financesPanel.payroll.clubPayrollLabel}
            hint="Official player spend counted against your FM27 wage budget — staff wages are separate and not included"
          />
          <FinancesStat
            label="Player Wage Budget"
            value={financesPanel.payroll.wageBudgetLabel}
            hint={financesPanel.payroll.wageHeadroomLabel}
          />
          <FinancesStat
            label="Weekly Staff Payroll"
            value={financesPanel.payroll.staffPayrollLabel}
            hint="Paid on top of player wages — separate from the player wage bill; board/executives without contracts excluded"
          />
          <FinancesStat
            label="Squad Wage Subtotal"
            value={financesPanel.payroll.squadWageSubtotalLabel}
            hint="Included inside the Player Wage Bill above (not extra). Sum of individual player contracts — a subset of the player wage bill, lower because youth, loan, and bonus commitments are separate"
          />
        </div>
        {projectedWageRoom.available && projectedWageRoom.expiringCount > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-micro font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Projected Wage Room After ≤{projectedWageRoom.maxMonths}m Leavers
              </div>
              <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {projectedWageRoom.expiringReliefLabel} unbanked relief ({projectedWageRoom.expiringCount} expiring)
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="min-w-0">
                <div className="text-2xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Current Wage Room
                </div>
                <div className="font-mono text-xs sm:text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                  {projectedWageRoom.currentWageRoomLabel}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-2xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  After ≤{projectedWageRoom.maxMonths}m Expiring Contracts
                </div>
                <div className="font-mono text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                  {projectedWageRoom.projectedWageRoomLabel}
                </div>
              </div>
            </div>
            {projectedWageRoom.topExpiringEarners.length > 0 && (
              <div className="text-micro text-slate-600 dark:text-slate-400">
                Largest expiring deals:{' '}
                {projectedWageRoom.topExpiringEarners
                  .map((e) => `${e.name} (${e.wageLabel})`)
                  .join(' · ')}
                {projectedWageRoom.expiringMissingWageCount > 0
                  ? ` · ${projectedWageRoom.expiringMissingWageCount} without listed wage excluded`
                  : ''}
              </div>
            )}
            <p className="text-2xs text-slate-500 dark:text-slate-400">
              {projectedWageRoom.unbankedNote}
            </p>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h4 className="text-micro font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Sponsorship Deals
        </h4>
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
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-2.5 py-1.5 text-xs"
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
                      <span
                        title="fmsave reversed the stored dates of this ended contract — start and end are swapped"
                        className="inline-flex items-center gap-0.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-micro font-semibold text-amber-700 dark:text-amber-300"
                      >
                        <AlertTriangle className="h-2.5 w-2.5" />
                        Dates reordered
                      </span>
                    )}
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-300 tabular-nums">
                      {deal.annualValueLabel === '--'
                        ? '--'
                        : `${deal.annualValueLabel}/yr`}
                    </span>
                  </div>
                </li>
                );
              })}
            </ul>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Annual deals normally pay as a lump sum around their start/renewal date and
              are already included in your bank balance.
            </p>
          </>
        )}
      </div>
    </section>
  );
};
