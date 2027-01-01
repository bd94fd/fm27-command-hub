/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R397: Canonical, zero-dependency loan semantics helper shared across
 * Transfer Audit, Projected Wage Room, Contract Expiry Centre, Loan Watch,
 * Tactical Depth, Pressing Insights, Recruitment Workspace, and Mobile Club Home.
 *
 * Data-model contract (preserved for snapshot compatibility):
 * - Active `players[]` with `onLoan === true` (and `onTrial !== true`) are
 *   BORROWED INCOMING players currently playing for the managed club.
 * - Club-owned players sent OUT on loan live separately in `HydratedSaveState.loansOut`.
 */

import type { PlayerRecord } from '../types/fm27';

export type LoanSemanticsPlayer = Partial<
  Pick<PlayerRecord, 'onLoan' | 'onTrial' | 'wagePw' | 'loanDetails' | 'teamType' | 'ownerTeamType'>
> & {
  isLoanedOut?: boolean;
};

export interface LoanedOutPlayerLike {
  onLoan?: boolean;
  isLoanedOut?: boolean;
  teamType?: number | null;
  ownerTeamType?: number | null;
  loanDetails?: { parentClub?: string | null; parentClubUid?: number | null } | null;
}

/**
 * True when a squad entry represents a club-owned player sent OUT on loan
 * (explicit `isLoanedOut === true`, or `onLoan === true` without incoming
 * `parentClub` metadata and with `ownerTeamType !== teamType`).
 */
export function isLoanedOutSquadPlayer(player: LoanedOutPlayerLike): boolean {
  if (player.isLoanedOut === true) return true;
  if (player.onLoan !== true) return false;
  // Loaned-in players carry a parentClub / parentClubUid in loanDetails.
  if (player.loanDetails?.parentClub || player.loanDetails?.parentClubUid != null) {
    return false;
  }
  return (
    typeof player.ownerTeamType === 'number' &&
    typeof player.teamType === 'number' &&
    player.ownerTeamType !== player.teamType
  );
}

/**
 * True when an active `players[]` entry is an incoming borrowed player
 * (playing for this club on loan from a parent club).
 */
export function isIncomingLoanPlayer(player: LoanSemanticsPlayer): boolean {
  return player.onLoan === true && player.onTrial !== true && !isLoanedOutSquadPlayer(player);
}

/**
 * True when an active `players[]` entry is available to play for the managed club
 * this season (permanent squad members AND incoming loans; excludes trialists).
 */
export function isActiveClubPlayer(player: LoanSemanticsPlayer): boolean {
  return player.onTrial !== true;
}

/**
 * True when the managed club owns the player's contract and can offer a permanent
 * contract renewal (excludes both trialists and borrowed incoming loans).
 */
export function canRenewPlayerContract(player: LoanSemanticsPlayer): boolean {
  return player.onTrial !== true && !isIncomingLoanPlayer(player);
}

/**
 * Resolves the weekly wage actually paid by the managed club for this player.
 *
 * - For loaned-out players (`isLoanedOutSquadPlayer(player) === true`): returns the managed club's
 *   retained weekly wage share (`Math.max(0, wagePw - borrowerWagePw)` when
 *   finite `borrowerWagePw >= 0` is present, or `wagePw` when absent).
 * - For incoming loans: uses decoded finite `loanDetails.borrowerWagePw` when
 *   present (including `0` for zero-cost loans), falling back to finite positive
 *   `wagePw` only when `borrowerWagePw` is absent.
 * - For permanent players: uses finite positive `wagePw`, or `null` when unknown.
 * - For trialists: returns `null` (not on club payroll).
 */
export function resolveClubWeeklyWageShare(player: LoanSemanticsPlayer): number | null {
  if (player.onTrial === true) return null;

  if (isLoanedOutSquadPlayer(player)) {
    const fullWage =
      typeof player.wagePw === 'number' && Number.isFinite(player.wagePw) && player.wagePw > 0
        ? player.wagePw
        : null;
    if (fullWage === null) return null;
    const borrowerWage = player.loanDetails?.borrowerWagePw;
    if (typeof borrowerWage === 'number' && Number.isFinite(borrowerWage) && borrowerWage >= 0) {
      return Math.max(0, fullWage - borrowerWage);
    }
    return fullWage;
  }

  if (isIncomingLoanPlayer(player)) {
    const borrowerWage = player.loanDetails?.borrowerWagePw;
    if (typeof borrowerWage === 'number' && Number.isFinite(borrowerWage) && borrowerWage >= 0) {
      return borrowerWage;
    }
  }

  return typeof player.wagePw === 'number' && Number.isFinite(player.wagePw) && player.wagePw > 0
    ? player.wagePw
    : null;
}

/**
 * Resolves the remaining loan duration in months from decoded `loanDetails.loanMonthsLeft`
 * for an incoming loan, or `null` when absent or not an incoming loan.
 */
export function resolveIncomingLoanMonthsLeft(player: LoanSemanticsPlayer): number | null {
  if (!isIncomingLoanPlayer(player)) return null;
  const loanMonthsLeft = player.loanDetails?.loanMonthsLeft;
  if (typeof loanMonthsLeft === 'number' && Number.isFinite(loanMonthsLeft)) {
    return Math.round(loanMonthsLeft);
  }
  return null;
}

/**
 * R817: Shared lightweight loan-contract expiry risk predicate used by both
 * Manager Action Radar and Loan Watch.
 *
 * Requires a strictly positive finite parent contract length (`> 0`) and a
 * non-negative finite remaining loan length (`>= 0`) so undecoded `0`-month
 * or negative sentinels never raise false contract-expiry alerts.
 */
export function hasLoanContractExpiryRisk(
  parentContractMonthsLeft: number | null | undefined,
  loanMonthsLeft: number | null | undefined,
): boolean {
  return (
    typeof parentContractMonthsLeft === 'number' &&
    Number.isFinite(parentContractMonthsLeft) &&
    parentContractMonthsLeft > 0 &&
    typeof loanMonthsLeft === 'number' &&
    Number.isFinite(loanMonthsLeft) &&
    loanMonthsLeft >= 0 &&
    parentContractMonthsLeft <= loanMonthsLeft + 1
  );
}
