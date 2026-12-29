/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';
import { isAgeAtMost } from './ageValidity';
import { parseFmDate } from './fmDate';
import { isIncomingLoanPlayer, resolveIncomingLoanMonthsLeft } from './loanSemantics';

export const EXPIRING_CONTRACT_WINDOW_MONTHS = 12;
export const DEFAULT_PRE_CONTRACT_WINDOW_MONTHS = 6;
export const ENGLAND_DOMESTIC_PRE_CONTRACT_WINDOW_MONTHS = 1;

export function isEnglandCountry(country?: string | null): boolean {
  if (typeof country !== 'string') return false;
  const norm = country.trim().toLowerCase();
  return norm === 'england' || norm === 'eng';
}

export function isEnglandDomesticTransfer(
  targetClubCountry?: string | null,
  managedClubCountry?: string | null,
): boolean {
  return isEnglandCountry(targetClubCountry) && isEnglandCountry(managedClubCountry);
}

export function getPreContractWindowMonths(
  targetClubCountry?: string | null,
  managedClubCountry?: string | null,
): number {
  return isEnglandDomesticTransfer(targetClubCountry, managedClubCountry)
    ? ENGLAND_DOMESTIC_PRE_CONTRACT_WINDOW_MONTHS
    : DEFAULT_PRE_CONTRACT_WINDOW_MONTHS;
}

export function getMonthsUntilPreContractWindow(
  effectiveExpiryMonths: number,
  targetClubCountry?: string | null,
  managedClubCountry?: string | null,
): number | null {
  const windowMonths = getPreContractWindowMonths(targetClubCountry, managedClubCountry);
  return Number.isFinite(effectiveExpiryMonths) && effectiveExpiryMonths > windowMonths
    ? effectiveExpiryMonths - windowMonths
    : null;
}

/**
 * Parses FM27 contract or save dates (`DD/MM/YYYY`, `DD-MM-YYYY`, `YYYY-MM-DD`,
 * text dates like `15 Feb 2027`, or bare year) in UTC.
 * Returns `null` for missing values (`--`, `N/A`, `Unknown`, empty) so missing
 * contracts are never guessed or defaulted.
 */
export function parseContractDate(raw?: string | null): Date | null {
  return parseFmDate(raw);
}

export function monthsBetweenDates(from: Date, to: Date): number {
  const fromUtc = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const toUtc = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  if (toUtc === fromUtc) return 0;

  let months =
    (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  const dayDiff = to.getUTCDate() - from.getUTCDate();

  if (dayDiff >= 15) {
    months += 1;
  } else if (dayDiff <= -15) {
    months -= 1;
  }

  if (toUtc < fromUtc) {
    return Math.min(-1, months);
  }
  return Math.max(0, months);
}

/**
 * Resolves a recruitment target's decoded contract expiry in months.
 * Returns positive finite `contractExpiryMonths`, returns `1` only when
 * `contractExpiryMonths === 0` and `parseFmDate(expires)` succeeds (imminent
 * decoded expiry), and returns `null` when expiry is undecoded (`0` with
 * `null`/`--` expires, negative, or non-finite).
 */
export function resolveTargetContractExpiryMonths(target: {
  contractExpiryMonths?: number | null;
  expires?: string | null;
}): number | null {
  const months = target.contractExpiryMonths;
  if (typeof months === 'number' && Number.isFinite(months) && months > 0) {
    return months;
  }
  if (months === 0 && parseFmDate(target.expires) !== null) {
    return 1;
  }
  return null;
}

/**
 * Single source of truth for a player's months remaining on contract across
 * Mobile Club Home, Transfer Audit, and the Contract Expiry Centre.
 *
 * - Trialists always return `null` (they are not signed to the club).
 * - Decoded expiry dates (`player.expires`) are always measured against `saveDate`.
 * - Explicit missing markers (`--`, `N/A`) return `null` (never invented).
 * - Falls back to `contractExpiryMonths` only when `expires` was omitted completely.
 */
export function resolvePlayerContractMonthsLeft(
  player: Pick<PlayerRecord, 'expires' | 'contractExpiryMonths' | 'onTrial'> &
    Partial<Pick<PlayerRecord, 'onLoan' | 'loanDetails'>>,
  saveDate?: string | null,
): number | null {
  if (player.onTrial === true) return null;

  if (isIncomingLoanPlayer(player)) {
    const loanMonthsLeft = resolveIncomingLoanMonthsLeft(player);
    if (loanMonthsLeft !== null) return loanMonthsLeft;

    const loanEndDate = parseContractDate(player.loanDetails?.loanEnd);
    if (loanEndDate) {
      const refDate = parseContractDate(saveDate) || new Date(Date.UTC(2027, 8, 15));
      return monthsBetweenDates(refDate, loanEndDate);
    }
  }

  const rawExpires = (player.expires || '').trim();
  if (rawExpires === '--' || rawExpires === 'N/A') {
    return null;
  }

  const expDate = parseContractDate(rawExpires);
  if (expDate) {
    const refDate = parseContractDate(saveDate) || new Date(Date.UTC(2027, 8, 15));
    return monthsBetweenDates(refDate, expDate);
  }

  if (
    !rawExpires &&
    typeof player.contractExpiryMonths === 'number' &&
    Number.isFinite(player.contractExpiryMonths) &&
    player.contractExpiryMonths > 0
  ) {
    return Math.round(player.contractExpiryMonths);
  }

  return null;
}

export interface ExpiringPlayerContractCounts {
  allClubCount: number;
  seniorCount: number;
  youthCount: number;
  onLoanCount: number;
}

/**
 * Counts signed club players expiring within `maxMonths` (default 12m), broken down
 * by the exact same tier rules as `classifySquadTier` in `transferAudit.ts`.
 * Expiring incoming loans (`onLoan === true`) are counted separately in `onLoanCount`
 * rather than permanent club contracts (`allClubCount`).
 * Kept zero-dependency so the initial mobile shell bundle stays within budget.
 */
export function countExpiringPlayerContracts(
  players: ReadonlyArray<
    Pick<
      PlayerRecord,
      | 'expires'
      | 'contractExpiryMonths'
      | 'onTrial'
      | 'onLoan'
      | 'teamSlot'
      | 'status'
      | 'age'
      | 'contractDetails'
    > &
      Partial<Pick<PlayerRecord, 'loanDetails'>>
  >,
  saveDate?: string | null,
  maxMonths = EXPIRING_CONTRACT_WINDOW_MONTHS,
): ExpiringPlayerContractCounts {
  let allClubCount = 0;
  let seniorCount = 0;
  let youthCount = 0;
  let onLoanCount = 0;

  for (const p of players) {
    if (p.onTrial === true) continue;
    const monthsLeft = resolvePlayerContractMonthsLeft(p, saveDate);
    if (monthsLeft === null || monthsLeft > maxMonths) continue;

    if (isIncomingLoanPlayer(p)) {
      onLoanCount += 1;
      continue;
    }

    allClubCount += 1;
    if (
      (typeof p.teamSlot === 'number' && p.teamSlot > 0) ||
      p.status === 'Youth' ||
      (/youth|u21|u19|u18|reserve/i.test(p.contractDetails?.promisedPlayingTime || '') &&
        isAgeAtMost(p.age, 21))
    ) {
      youthCount += 1;
    } else {
      seniorCount += 1;
    }
  }

  return { allClubCount, seniorCount, youthCount, onLoanCount };
}
