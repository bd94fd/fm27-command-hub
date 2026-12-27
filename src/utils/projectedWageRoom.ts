/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R146: Pure Projected Wage Room After End-of-Season Leavers selector.
 * Reuses `resolvePlayerContractMonthsLeft` (contractExpiryHelper.ts),
 * `projectFinanceScenario` (financeScenarios.ts), and canonical compact
 * weekly wage formatters (formatting.ts) so Finances, Transfers, and the
 * live AI Analyst quote identical numbers.
 *
 * Strictly decoded save facts only (never merges user-intent plans or
 * guesses future incoming deals), zero raw CA/PA, and explicitly marks
 * expiring wage relief as unbanked until departures occur.
 */

import type { PlayerRecord } from '../types/fm27';
import type { AgreedIncomingDeal } from '../types/fmSave';
import { filterPendingAgreedIncomingDeals } from './agreedDealsFilter';
import {
  EXPIRING_CONTRACT_WINDOW_MONTHS,
  resolvePlayerContractMonthsLeft,
} from './contractExpiryHelper';
import { projectFinanceScenario } from './financeScenarios';
import {
  isActiveClubPlayer,
  resolveClubWeeklyWageShare,
  resolveIncomingLoanMonthsLeft,
} from './loanSemantics';
import {
  type CurrencySymbol,
  MISSING_VALUE,
  formatCompactWeeklyWage,
  formatCompactWeeklyWageOrZero,
  formatSignedWeeklyWageDelta,
  resolveCurrencySymbol,
} from './formatting';
import { formatClubMoney } from './moneyFormat';

export interface ProjectedWageRoomInput {
  players: ReadonlyArray<
    Pick<
      PlayerRecord,
      | 'id'
      | 'uid'
      | 'name'
      | 'wagePw'
      | 'expires'
      | 'contractExpiryMonths'
      | 'onTrial'
      | 'onLoan'
      | 'loanDetails'
    >
  >;
  agreedDeals?: ReadonlyArray<AgreedIncomingDeal> | null;
  saveDate?: string | null;
  wagePayrollWeekly: number | null;
  wageBudgetWeekly: number | null;
  balance?: number | null;
  monthlyNet?: number | null;
  monthlyBurnRate?: number | null;
  currencySymbol?: string;
  maxMonths?: number;
}

export interface ExpiringLeaverWageItem {
  id: string;
  name: string;
  wagePw: number;
  wageLabel: string;
  monthsLeft: number;
}

export interface ProjectedWageRoomSummary {
  available: boolean;
  currencySymbol: string;
  maxMonths: number;
  currentWageRoomWeekly: number | null;
  currentWageRoomLabel: string;
  expiringCount: number;
  expiringKnownWageCount: number;
  expiringMissingWageCount: number;
  expiringReliefWeekly: number;
  expiringReliefLabel: string;
  agreedIncomingCount: number;
  agreedIncomingWeekly: number;
  agreedIncomingLabel: string;
  agreedIncomingTransferFees: number;
  agreedIncomingTransferFeesLabel: string;
  projectedBalanceAfterAgreedFees: number | null;
  agreedIncomingDeals: AgreedIncomingDeal[];
  projectedWageRoomWeekly: number | null;
  projectedWageRoomLabel: string;
  projectedMonthlyNetAfterLabel: string | null;
  topExpiringEarners: ExpiringLeaverWageItem[];
  unbankedNote: string;
}

function formatHeadroomRoomLabel(
  roomWeekly: number | null,
  currencySymbol: CurrencySymbol,
): string {
  if (roomWeekly === null || !Number.isFinite(roomWeekly)) return MISSING_VALUE;
  const rounded = Math.round(roomWeekly);
  if (rounded === 0) return `On cap (${formatCompactWeeklyWageOrZero(0, currencySymbol)})`;
  if (rounded > 0) {
    return `${formatSignedWeeklyWageDelta(rounded, currencySymbol, 'compact')} under cap`;
  }
  return `${formatSignedWeeklyWageDelta(rounded, currencySymbol, 'compact')} over cap`;
}

export function buildProjectedWageRoomSummary(
  input: ProjectedWageRoomInput,
): ProjectedWageRoomSummary {
  const currencySymbol = resolveCurrencySymbol(input.currencySymbol);
  const maxMonths = input.maxMonths ?? EXPIRING_CONTRACT_WINDOW_MONTHS;

  let expiringCount = 0;
  let expiringKnownWageCount = 0;
  let expiringMissingWageCount = 0;
  let expiringReliefWeekly = 0;
  const earners: ExpiringLeaverWageItem[] = [];

  for (const p of input.players) {
    // Trialists are not on club payroll; active incoming loans expire off payroll when their loan ends.
    if (!isActiveClubPlayer(p)) continue;
    const monthsLeft =
      resolveIncomingLoanMonthsLeft(p) ?? resolvePlayerContractMonthsLeft(p, input.saveDate);
    if (monthsLeft === null || monthsLeft > maxMonths) continue;

    expiringCount += 1;
    const wage = resolveClubWeeklyWageShare(p);
    if (wage !== null) {
      expiringKnownWageCount += 1;
      if (wage > 0) {
        expiringReliefWeekly += wage;
        earners.push({
          id: p.id,
          name: p.name,
          wagePw: wage,
          wageLabel: formatCompactWeeklyWage(wage, currencySymbol),
          monthsLeft,
        });
      }
    } else {
      expiringMissingWageCount += 1;
    }
  }

  earners.sort((a, b) => b.wagePw - a.wagePw || a.monthsLeft - b.monthsLeft);

  const agreedIncomingDeals = filterPendingAgreedIncomingDeals(input.agreedDeals, input.players);
  const agreedIncomingCount = agreedIncomingDeals.length;
  const agreedIncomingWeekly = agreedIncomingDeals.reduce(
    (sum, d) =>
      sum +
      (typeof d.weeklyWage === 'number' && Number.isFinite(d.weeklyWage) && d.weeklyWage > 0
        ? Math.round(d.weeklyWage)
        : 0),
    0,
  );
  const agreedIncomingLabel =
    agreedIncomingWeekly > 0
      ? `-${formatCompactWeeklyWage(agreedIncomingWeekly, currencySymbol)}`
      : formatCompactWeeklyWageOrZero(0, currencySymbol);
  const agreedIncomingTransferFees = agreedIncomingDeals.reduce(
    (sum, d) =>
      sum +
      (typeof d.transferFee === 'number' && Number.isFinite(d.transferFee) && d.transferFee > 0
        ? Math.round(d.transferFee)
        : 0),
    0,
  );
  const agreedIncomingTransferFeesLabel =
    agreedIncomingTransferFees > 0
      ? `-${formatClubMoney(agreedIncomingTransferFees, currencySymbol)}`
      : formatClubMoney(0, currencySymbol);

  const hasBudgetAndPayroll =
    typeof input.wageBudgetWeekly === 'number' &&
    Number.isFinite(input.wageBudgetWeekly) &&
    input.wageBudgetWeekly > 0 &&
    typeof input.wagePayrollWeekly === 'number' &&
    Number.isFinite(input.wagePayrollWeekly) &&
    input.wagePayrollWeekly >= 0;

  // Net weekly wage change: agreed incoming commitments add payroll, expiring leavers relieve payroll.
  const netWageDeltaWeekly = agreedIncomingWeekly - expiringReliefWeekly;

  // Delegate cashflow + wage headroom projection to the single finance scenario engine.
  const scenario = projectFinanceScenario({
    balance: input.balance ?? null,
    monthlyNet: input.monthlyNet ?? null,
    monthlyBurnRate: input.monthlyBurnRate ?? null,
    wagePayrollWeekly: hasBudgetAndPayroll ? input.wagePayrollWeekly : null,
    wageBudgetWeekly: hasBudgetAndPayroll ? input.wageBudgetWeekly : null,
    currencySymbol,
    deltas: {
      // Negative wage delta = wage saving -> moves monthly net UP and headroom UP.
      // Positive wage delta = incoming commitment -> moves monthly net DOWN and headroom DOWN.
      wageDeltaWeekly: netWageDeltaWeekly,
      transferFeeOut: agreedIncomingTransferFees,
      transferFeeIn: 0,
      sponsorshipDeltaAnnual: 0,
    },
  });

  const currentWageRoomWeekly = hasBudgetAndPayroll
    ? Math.round((input.wageBudgetWeekly as number) - (input.wagePayrollWeekly as number))
    : null;

  const projectedWageRoomWeekly =
    scenario.wageHeadroomAfterWeekly !== null
      ? scenario.wageHeadroomAfterWeekly
      : currentWageRoomWeekly !== null
        ? Math.round(currentWageRoomWeekly + expiringReliefWeekly - agreedIncomingWeekly)
        : null;

  const expiringReliefLabel =
    expiringReliefWeekly > 0
      ? `+${formatCompactWeeklyWage(expiringReliefWeekly, currencySymbol)}`
      : formatCompactWeeklyWageOrZero(0, currencySymbol);

  const unbankedNote =
    agreedIncomingCount > 0
      ? `Includes ${agreedIncomingCount} decoded agreed incoming ${agreedIncomingCount === 1 ? 'deal' : 'deals'} (${agreedIncomingLabel} committed). Expiring relief remains unbanked until departures complete.`
      : 'Unbanked until contracts expire or players leave — FM27 saves do not decode agreed future incoming deals, so do not spend projected relief early.';

  return {
    available: hasBudgetAndPayroll,
    currencySymbol,
    maxMonths,
    currentWageRoomWeekly,
    currentWageRoomLabel: formatHeadroomRoomLabel(currentWageRoomWeekly, currencySymbol),
    expiringCount,
    expiringKnownWageCount,
    expiringMissingWageCount,
    expiringReliefWeekly: Math.round(expiringReliefWeekly),
    expiringReliefLabel,
    agreedIncomingCount,
    agreedIncomingWeekly: Math.round(agreedIncomingWeekly),
    agreedIncomingLabel,
    agreedIncomingTransferFees: Math.round(agreedIncomingTransferFees),
    agreedIncomingTransferFeesLabel,
    projectedBalanceAfterAgreedFees: scenario.available ? scenario.balanceAfter : null,
    agreedIncomingDeals,
    projectedWageRoomWeekly,
    projectedWageRoomLabel: formatHeadroomRoomLabel(projectedWageRoomWeekly, currencySymbol),
    projectedMonthlyNetAfterLabel:
      scenario.available && (expiringReliefWeekly > 0 || agreedIncomingWeekly > 0)
        ? scenario.monthlyNetAfterLabel
        : null,
    topExpiringEarners: earners.slice(0, 3),
    unbankedNote,
  };
}

export function formatProjectedWageRoomForAnalyst(
  summary: ProjectedWageRoomSummary,
): string | null {
  if (!summary.available || (summary.expiringCount === 0 && summary.agreedIncomingCount === 0)) {
    return null;
  }
  const missingNote =
    summary.expiringMissingWageCount > 0
      ? `, ${summary.expiringMissingWageCount} without listed wage excluded`
      : '';
  const topNames =
    summary.topExpiringEarners.length > 0
      ? ` (top: ${summary.topExpiringEarners.map((e) => `${e.name} ${e.wageLabel}`).join(', ')})`
      : '';
  if (summary.agreedIncomingCount > 0) {
    const currencySymbol = resolveCurrencySymbol(summary.currencySymbol);
    const dealList = summary.agreedIncomingDeals
      .slice(0, 4)
      .map((d) => {
        const wageTxt =
          typeof d.weeklyWage === 'number' && d.weeklyWage > 0
            ? formatCompactWeeklyWage(d.weeklyWage, currencySymbol)
            : 'wage tbd';
        const dateTxt = d.transferDate ? ` on ${d.transferDate}` : '';
        return `${d.playerName} (${d.dealType}, ${wageTxt}${dateTxt})`;
      })
      .join(', ');
    return `Wage Room Outlook (≤${summary.maxMonths}m Expiring + Agreed Incoming): Current ${summary.currentWageRoomLabel} | Expiring ${summary.expiringCount} (${summary.expiringReliefLabel} unbanked relief${missingNote}) | Agreed Incoming ${summary.agreedIncomingCount} (${summary.agreedIncomingLabel} committed: ${dealList}) | Projected: ${summary.projectedWageRoomLabel}${topNames}. Do not spend unbanked wage relief early.`;
  }
  return `Wage Room Outlook (≤${summary.maxMonths}m Expiring): Current ${summary.currentWageRoomLabel} | Projected after ${summary.expiringCount} expiring contracts (${summary.expiringReliefLabel} unbanked relief${missingNote}): ${summary.projectedWageRoomLabel}${topNames}. Do not spend unbanked wage relief; future incoming deals are not decoded in FM27 saves.`;
}
