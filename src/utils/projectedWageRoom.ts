/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R146: Pure Projected Wage Room After End-of-Season Leavers selector.
 * Reuses `resolvePlayerContractMonthsLeft` (contractExpiryHelper.ts),
 * `projectFinanceScenario` (financeScenarios.ts), and `formatWeeklyAmount`
 * (clubFinances.ts) so Finances, Transfers, and the live AI Analyst quote
 * identical numbers.
 *
 * Strictly decoded save facts only (never merges user-intent plans or
 * guesses future incoming deals), zero raw CA/PA, and explicitly marks
 * expiring wage relief as unbanked until departures occur.
 */

import type { PlayerRecord } from '../types/fm27';
import { formatWeeklyAmount } from './clubFinances';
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

export interface ProjectedWageRoomInput {
  players: ReadonlyArray<
    Pick<
      PlayerRecord,
      | 'id'
      | 'name'
      | 'wagePw'
      | 'expires'
      | 'contractExpiryMonths'
      | 'onTrial'
      | 'onLoan'
      | 'loanDetails'
    >
  >;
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
  projectedWageRoomWeekly: number | null;
  projectedWageRoomLabel: string;
  projectedMonthlyNetAfterLabel: string | null;
  topExpiringEarners: ExpiringLeaverWageItem[];
  unbankedNote: string;
}

function formatHeadroomRoomLabel(roomWeekly: number | null, currencySymbol: string): string {
  if (roomWeekly === null || !Number.isFinite(roomWeekly)) return '--';
  const rounded = Math.round(roomWeekly);
  if (rounded === 0) return `On cap (${currencySymbol}0/wk)`;
  if (rounded > 0) {
    return `+${formatWeeklyAmount(rounded, currencySymbol)} under cap`;
  }
  return `-${formatWeeklyAmount(Math.abs(rounded), currencySymbol)} over cap`;
}

export function buildProjectedWageRoomSummary(
  input: ProjectedWageRoomInput,
): ProjectedWageRoomSummary {
  const currencySymbol = input.currencySymbol || '£';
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
          wageLabel: formatWeeklyAmount(wage, currencySymbol),
          monthsLeft,
        });
      }
    } else {
      expiringMissingWageCount += 1;
    }
  }

  earners.sort((a, b) => b.wagePw - a.wagePw || a.monthsLeft - b.monthsLeft);

  const hasBudgetAndPayroll =
    typeof input.wageBudgetWeekly === 'number' &&
    Number.isFinite(input.wageBudgetWeekly) &&
    input.wageBudgetWeekly > 0 &&
    typeof input.wagePayrollWeekly === 'number' &&
    Number.isFinite(input.wagePayrollWeekly) &&
    input.wagePayrollWeekly >= 0;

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
      wageDeltaWeekly: -expiringReliefWeekly,
      transferFeeOut: 0,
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
        ? Math.round(currentWageRoomWeekly + expiringReliefWeekly)
        : null;

  const expiringReliefLabel =
    expiringReliefWeekly > 0
      ? `+${formatWeeklyAmount(expiringReliefWeekly, currencySymbol)}`
      : formatWeeklyAmount(0, currencySymbol);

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
    projectedWageRoomWeekly,
    projectedWageRoomLabel: formatHeadroomRoomLabel(projectedWageRoomWeekly, currencySymbol),
    projectedMonthlyNetAfterLabel:
      scenario.available && expiringReliefWeekly > 0 ? scenario.monthlyNetAfterLabel : null,
    topExpiringEarners: earners.slice(0, 3),
    unbankedNote:
      'Unbanked until contracts expire or players leave — FM27 saves do not decode agreed future incoming deals, so do not spend projected relief early.',
  };
}

export function formatProjectedWageRoomForAnalyst(
  summary: ProjectedWageRoomSummary,
): string | null {
  if (!summary.available || summary.expiringCount === 0) return null;
  const missingNote =
    summary.expiringMissingWageCount > 0
      ? `, ${summary.expiringMissingWageCount} without listed wage excluded`
      : '';
  const topNames =
    summary.topExpiringEarners.length > 0
      ? ` (top: ${summary.topExpiringEarners.map((e) => `${e.name} ${e.wageLabel}`).join(', ')})`
      : '';
  return `Wage Room Outlook (≤${summary.maxMonths}m Expiring): Current ${summary.currentWageRoomLabel} | Projected after ${summary.expiringCount} expiring contracts (${summary.expiringReliefLabel} unbanked relief${missingNote}): ${summary.projectedWageRoomLabel}${topNames}. Do not spend unbanked wage relief; future incoming deals are not decoded in FM27 saves.`;
}
