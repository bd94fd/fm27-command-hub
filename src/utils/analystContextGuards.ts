/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, zero-storage context-grounding guards shared across live Tactical Analyst,
 * offline briefing, shortlist context, and hydrated save context builders (R607).
 */

import { DEFAULT_CURRENCY_SYMBOL, formatExactWeeklyWage, type CurrencySymbol } from './formatting';
import {
  isActiveClubPlayer,
  isIncomingLoanPlayer,
  isLoanedOutSquadPlayer,
  type LoanedOutPlayerLike,
  type LoanSemanticsPlayer,
} from './loanSemantics';

export const POSITIVE_CASHFLOW_RUNWAY_SENTINEL = 999;

export const SHORTLIST_FAST_PATH_TARGET_LIMIT = 40;

export const SHORTLIST_INTENT_PATTERN =
  /\b(shortlist(?:ed|s)?|transfer\s*targets?|recruitment|scouted|free\s*agents?|loan\s*(?:targets?|realism|strategy|options?)|realistic\s*loans?|window\s*(?:transfer\s*)?plan|transfer\s*plan|bid\s*realism|opening\s*bid|walk-?away(?:\s*cap)?|signing\s*willingness|willingness|signings?|who\s+(?:should|can|could)\s+(?:i|we)\s+(?:sign|loan)|bring\s+in|targets?\s+(?:on|in|for))\b/i;

export type AnalystEligibilityPlayer = LoanSemanticsPlayer & LoanedOutPlayerLike;

export interface AnalystSquadPartition<T> {
  activeSquad: T[];
  loanedOut: T[];
  trialists: T[];
}

/**
 * True when a squad entry is eligible to represent the managed club on matchday
 * (neither a trialist nor a club-owned player loaned out away from the club).
 */
export function isMatchdayEligibleSquadPlayer(player: AnalystEligibilityPlayer): boolean {
  return isActiveClubPlayer(player) && !isLoanedOutSquadPlayer(player);
}

/**
 * True when a squad entry is a verified incoming loan (borrowed to play for the
 * managed club, excluding trialists and explicit/inferred loaned-out players).
 */
export function isVerifiedIncomingLoanPlayer(player: AnalystEligibilityPlayer): boolean {
  return isIncomingLoanPlayer(player) && !isLoanedOutSquadPlayer(player);
}

/**
 * Partitions a squad array in a single pass into matchday-eligible `activeSquad`,
 * `loanedOut`, and `trialists` using canonical `isActiveClubPlayer` and
 * `isLoanedOutSquadPlayer` rules.
 */
export function partitionAnalystSquad<T extends AnalystEligibilityPlayer>(
  players: readonly T[],
): AnalystSquadPartition<T> {
  const activeSquad: T[] = [];
  const loanedOut: T[] = [];
  const trialists: T[] = [];
  for (const player of players) {
    (!isActiveClubPlayer(player)
      ? trialists
      : isLoanedOutSquadPlayer(player)
        ? loanedOut
        : activeSquad
    ).push(player);
  }
  return { activeSquad, loanedOut, trialists };
}

/**
 * Selects the Best XI solver pool by excluding trialists and loaned-out players
 * (`isMatchdayEligibleSquadPlayer`) BEFORE checking the 11-player first-team
 * threshold, so ineligible players never block eligible U21/U18 cover when
 * active first-team count falls below 11.
 */
export function selectActiveFirstTeamSolverPool<
  T extends AnalystEligibilityPlayer & { teamSlot?: number },
>(players: readonly T[], minFirstTeamCount = 11): T[] {
  const activePlayers = players.filter(isMatchdayEligibleSquadPlayer);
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
    const formatted = formatExactWeeklyWage(wagePw, currencySymbol);
    const body = options?.locale ? formatted : formatted.replace(/,/g, '');
    return `${options?.prefix ?? ''}${body}`;
  }
  return options?.fallback ?? 'Wage:?';
}

/**
 * Formats an explicit `[LOANED OUT]` marker for loaned-out squad players
 * (empty string for all other squad entries).
 */
export function formatLoanedOutStatusTag(player: LoanedOutPlayerLike): string {
  return isLoanedOutSquadPlayer(player) ? ' [LOANED OUT]' : '';
}

/**
 * Returns `'LOANED OUT'` standing label when a squad entry is away on loan,
 * or `null` otherwise.
 */
export function resolveLoanedOutStandingLabel(player: LoanedOutPlayerLike): 'LOANED OUT' | null {
  return isLoanedOutSquadPlayer(player) ? 'LOANED OUT' : null;
}

/**
 * Resolves outgoing loans with canonical fallback order: hydrated save first,
 * then decoded payload, then `null`.
 */
export function resolveAnalystLoansOut<T>(
  hydratedFmSave?: { loansOut?: T[] | null } | null,
  decoded?: { loansOut?: T[] | null } | null,
): T[] | null {
  return hydratedFmSave?.loansOut ?? decoded?.loansOut ?? null;
}

/**
 * Resolves in-game shortlist targets with canonical fallback order: decoded
 * payload first, then hydrated save, then an empty array.
 */
export function resolveAnalystInGameShortlist<T>(
  decoded?: { recruitmentTargets?: T[] | null } | null,
  hydratedFmSave?: { recruitmentTargets?: T[] | null } | null,
): T[] {
  return decoded?.recruitmentTargets ?? hydratedFmSave?.recruitmentTargets ?? [];
}

/**
 * Normalizes 1–100 percentage metrics (condition, sharpness), treating `0`
 * sentinels and non-finite / out-of-range values as missing (`null`).
 * Mirrors `normalizeFitnessPercent` in `squadMedicalFitness.ts` without
 * statically pulling lazy medical modules into analyst startup chunks.
 */
export function normalizeAnalystFitnessPercent(raw?: number | null): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const rounded = Math.round(raw);
  return rounded > 0 && rounded <= 100 ? rounded : null;
}

/**
 * Formats a compact `C<num>%` or `C?%` prompt token using
 * `normalizeAnalystFitnessPercent` so undecoded `0` sentinels never render `C0%`.
 */
export function formatAnalystConditionToken(raw?: number | null): string {
  const pct = normalizeAnalystFitnessPercent(raw);
  return `C${pct ?? '?'}%`;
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
