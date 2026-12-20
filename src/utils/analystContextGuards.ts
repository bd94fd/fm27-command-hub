/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, zero-storage context-grounding guards shared across live Tactical Analyst,
 * offline briefing, shortlist context, and hydrated save context builders (R607).
 */

import { DEFAULT_CURRENCY_SYMBOL, type CurrencySymbol } from './formatting';
import { isActiveClubPlayer, type LoanSemanticsPlayer } from './loanSemantics';

export const POSITIVE_CASHFLOW_RUNWAY_SENTINEL = 999;

/**
 * Selects the Best XI solver pool by excluding trialists (`isActiveClubPlayer`)
 * BEFORE checking the 11-player first-team threshold, so trialists never block
 * eligible U21/U18 cover when active first-team count falls below 11.
 */
export function selectActiveFirstTeamSolverPool<
  T extends LoanSemanticsPlayer & { teamSlot?: number },
>(players: readonly T[], minFirstTeamCount = 11): T[] {
  const activePlayers = players.filter((p) => isActiveClubPlayer(p));
  const activeFirstTeam = activePlayers.filter((p) => p.teamSlot === undefined || p.teamSlot === 0);
  return activeFirstTeam.length >= minFirstTeamCount ? activeFirstTeam : activePlayers;
}

/**
 * Formats an optional shortlist weekly wage with a strict `> 0` guard so missing
 * or zero wages never render fabricated `£0/wk`, `€0/wk`, or `$0/wk` figures.
 */
export function formatOptionalShortlistWage(
  wagePw: number | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
  options?: { locale?: boolean; prefix?: string; fallback?: string },
): string {
  if (typeof wagePw === 'number' && Number.isFinite(wagePw) && wagePw > 0) {
    const formattedAmount = options?.locale ? wagePw.toLocaleString() : String(wagePw);
    return `${options?.prefix ?? ''}${currencySymbol}${formattedAmount}/wk`;
  }
  return options?.fallback ?? 'Wage:?';
}

/**
 * Formats financial runway months while guarding the `999` positive-cashflow
 * sentinel emitted by `hydrateFinances.ts`.
 */
export function formatFinancialRunwayMonthsLabel(
  runwayMonths: number,
  style: 'long' | 'short' = 'long',
): string {
  if (!Number.isFinite(runwayMonths) || runwayMonths >= POSITIVE_CASHFLOW_RUNWAY_SENTINEL) {
    return style === 'short' ? 'Pos' : 'Cashflow Positive';
  }
  return style === 'short' ? `${runwayMonths}m` : `${runwayMonths} months remaining`;
}
