/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency pure leaf helpers for contract expiry decision validation.
 * Grouped into `shared-lazy-palette-helpers` so `lazy-transfer-decision-queues`
 * (`ContractExpiryCentre`) never reverse-imports `RecruitmentWorkspace`.
 */

export type ContractDecision = 'renew' | 'sell' | 'release';

export type ContractDecisionRowKind = 'player' | 'staff';

/** Staff cannot be sold for a transfer fee in Football Manager; only Renew and Release apply. */
export function isContractDecisionAllowed(
  kind: ContractDecisionRowKind,
  decision: ContractDecision,
): boolean {
  return !(kind === 'staff' && decision === 'sell');
}

/** Resolves a stored decision for a row kind, dropping invalid combinations such as staff `sell`. */
export function sanitizeContractDecision(
  kind: ContractDecisionRowKind,
  decision: ContractDecision | null | undefined,
): ContractDecision | null {
  if (!decision) return null;
  return isContractDecisionAllowed(kind, decision) ? decision : null;
}
