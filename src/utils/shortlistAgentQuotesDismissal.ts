/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure dismissed-target map transforms for the Shortlist Agent Quotes store.
 * Kept outside `shared-lazy-recruitment-engines` so Journey / Save Diff views
 * can restore or re-acknowledge dismissed targets without pulling recruitment
 * engines or the FM27 knowledge base into their bundle closure.
 */

import type {
  AgentQuoteDismissReason,
  ShortlistAgentQuote,
  ShortlistAgentQuoteMap,
} from './shortlistAgentQuotesSchema';

export interface RestoreDismissedAgentQuoteResult {
  nextQuotes: ShortlistAgentQuoteMap;
  action: 'removed' | 'updated' | 'noop';
  updatedQuote: ShortlistAgentQuote | null;
}

/**
 * Restores a dismissed shortlist target back to the active pool.
 * Removes the quote entry entirely when it contains no wage, fee, or note data;
 * otherwise strips dismissal fields and flips `not_interested` back to `unsure`.
 */
export function restoreDismissedAgentQuote(
  quotes: ShortlistAgentQuoteMap,
  uid: number,
  options?: { today?: string },
): RestoreDismissedAgentQuoteResult {
  const key = String(uid);
  const existing = quotes[key] ?? null;
  if (!existing) {
    return { nextQuotes: quotes, action: 'noop', updatedQuote: null };
  }
  const hasQuoteData =
    (existing.quotedWagePw !== null && existing.quotedWagePw > 0) ||
    (existing.quotedFee !== null && existing.quotedFee > 0) ||
    Boolean(existing.notes);

  if (!hasQuoteData) {
    const nextQuotes: ShortlistAgentQuoteMap = { ...quotes };
    delete nextQuotes[key];
    return { nextQuotes, action: 'removed', updatedQuote: null };
  }

  const today = options?.today ?? new Date().toISOString().slice(0, 10);
  const updatedQuote: ShortlistAgentQuote = {
    targetUid: existing.targetUid,
    interest: existing.interest === 'not_interested' ? 'unsure' : existing.interest,
    dealType: existing.dealType,
    quotedWagePw: existing.quotedWagePw,
    quotedFee: existing.quotedFee,
    notes: existing.notes,
    updatedAt: today,
  };
  return {
    nextQuotes: { ...quotes, [key]: updatedQuote },
    action: 'updated',
    updatedQuote,
  };
}

export interface KeepDismissedAgentQuoteHiddenInput {
  uid: number;
  dismissReason: AgentQuoteDismissReason;
  latestSaveDate?: string | null;
  activeSaveDate?: string | null;
  clubName?: string | null;
  wageBudgetWeekly?: number | null;
  today?: string;
}

export interface KeepDismissedAgentQuoteHiddenResult {
  nextQuotes: ShortlistAgentQuoteMap;
  updatedQuote: ShortlistAgentQuote | null;
}

/**
 * Keeps a reopened dismissed target hidden by advancing `dismissedSaveDate`
 * to the latest snapshot date so it stays suppressed until a newer save changes.
 */
export function keepDismissedAgentQuoteHidden(
  quotes: ShortlistAgentQuoteMap,
  input: KeepDismissedAgentQuoteHiddenInput,
): KeepDismissedAgentQuoteHiddenResult {
  const key = String(input.uid);
  const existing = quotes[key] ?? null;
  if (!existing) {
    return { nextQuotes: quotes, updatedQuote: null };
  }
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const nextBaselineDate =
    input.latestSaveDate || input.activeSaveDate || existing.dismissedSaveDate;
  const updatedQuote: ShortlistAgentQuote = {
    ...existing,
    updatedAt: today,
    dismissReason: existing.dismissReason ?? input.dismissReason,
    dismissedAt: existing.dismissedAt || today,
    dismissedSaveDate: nextBaselineDate,
    dismissedClubName: input.clubName?.trim() || existing.dismissedClubName,
    dismissedWageBudgetWeekly: input.wageBudgetWeekly ?? existing.dismissedWageBudgetWeekly ?? null,
  };
  return {
    nextQuotes: { ...quotes, [key]: updatedQuote },
    updatedQuote,
  };
}
