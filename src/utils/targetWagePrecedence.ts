/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R781: Canonical weekly wage precedence for recruitment targets.
 * Prefers a finite positive demanded wage (decoded wage demand or logged agent
 * quote) over the player's current club weekly wage across shortlist gating,
 * shortlist filtering, window transfer planning, and post-deal budget ledgers.
 */

export interface TargetWageFields {
  demandedWageEur?: number | null;
  currentWagePw?: number | null;
}

/**
 * Resolves the expected weekly wage for a recruitment target, preferring
 * finite positive `demandedWageEur` over finite positive `currentWagePw`.
 * Returns `null` when neither is available.
 */
export function resolveTargetExpectedWagePw(
  target: TargetWageFields | null | undefined,
): number | null {
  if (!target) return null;
  if (
    typeof target.demandedWageEur === 'number' &&
    Number.isFinite(target.demandedWageEur) &&
    target.demandedWageEur > 0
  ) {
    return Math.round(target.demandedWageEur);
  }
  if (
    typeof target.currentWagePw === 'number' &&
    Number.isFinite(target.currentWagePw) &&
    target.currentWagePw > 0
  ) {
    return Math.round(target.currentWagePw);
  }
  return null;
}
