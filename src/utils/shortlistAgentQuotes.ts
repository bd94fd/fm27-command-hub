/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * User-intent Shortlist Agent Quote & Scout Check store (R142).
 * Stored separately from decoded save state (`fm27_shortlist_agent_quotes_v1`)
 * so real FM27 Agent quotes (interest, deal type, quoted wage/fee) survive
 * save re-syncs, recalculate Shortlist budget gates live, and feed directly
 * into the AI Analyst prompt context. Zero raw CA/PA.
 */

import type { RecruitmentTarget } from '../types/fmSave';
import { DEFAULT_CURRENCY_SYMBOL, formatClubMoney, type CurrencySymbol } from './formatting';
import { normalizeRecruitmentTargetName } from './recruitmentTargetMerge';
import {
  AGENT_QUOTE_DISMISS_REASON_LABELS,
  formatAgentQuoteBadge,
  SHORTLIST_AGENT_QUOTES_KEY,
  type AgentQuoteDealType,
  type AgentQuoteDismissReason,
  type AgentQuoteInterest,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from './shortlistAgentQuotesSchema';

export {
  AGENT_QUOTE_DISMISS_REASON_LABELS,
  SHORTLIST_AGENT_QUOTES_KEY,
  type AgentQuoteDealType,
  type AgentQuoteDismissReason,
  type AgentQuoteInterest,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
};

export interface AgentQuoteMoneyParseResult {
  ok: boolean;
  value: number | null;
  error: string | null;
  wasRounded: boolean;
}

export interface AgentQuoteDraftInput {
  dealType: AgentQuoteDealType;
  wageInput: string;
  feeInput: string;
}

export interface AgentQuoteDraftValidation {
  isValid: boolean;
  quotedWagePw: number | null;
  quotedFee: number | null;
  wageError: string | null;
  feeError: string | null;
  wageWasRounded: boolean;
  feeWasRounded: boolean;
}

const VALID_MONEY_TOKEN_RX = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;

/**
 * Pure parser for FM27 Agent quote currency inputs.
 * Accepts optional leading `£`/`€`/`$`, thousands commas, decimal values, and
 * `k`/`m` shorthand (e.g. `£1,250`, `50k` -> `50000`, `1.5m` -> `1500000`).
 * Explicitly rounds valid decimal amounts instead of concatenating digits,
 * and rejects negative or malformed text with a clear field-level message.
 */
export function parseAgentQuoteMoneyInput(raw: string): AgentQuoteMoneyParseResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, value: null, error: null, wasRounded: false };
  }

  // Detect negative values before or after a currency symbol (e.g. `-200`, `-£50`, `£-200`)
  if (/^-\s*[£€$]/.test(trimmed) || /^[£€$]\s*-/.test(trimmed) || trimmed.startsWith('-')) {
    return {
      ok: false,
      value: null,
      error: 'Amount cannot be negative.',
      wasRounded: false,
    };
  }

  // Strip a single optional leading currency symbol and surrounding spaces
  const withoutSymbol = trimmed.replace(/^[£€$]\s*/, '');
  if (!withoutSymbol) {
    return {
      ok: false,
      value: null,
      error: 'Enter a whole number or shorthand like 1.2k.',
      wasRounded: false,
    };
  }

  // Optional trailing shorthand multiplier (`k` / `m`, case-insensitive)
  const suffixMatch = withoutSymbol.match(/^(.*?)\s*([km])$/i);
  const numberPart = suffixMatch ? suffixMatch[1].trim() : withoutSymbol;
  const suffix = suffixMatch ? suffixMatch[2].toLowerCase() : null;

  if (!numberPart || !VALID_MONEY_TOKEN_RX.test(numberPart)) {
    return {
      ok: false,
      value: null,
      error: 'Enter a whole number or shorthand like 1.2k.',
      wasRounded: false,
    };
  }

  const baseNumber = Number(numberPart.replace(/,/g, ''));
  const multiplier = suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1;
  const scaled = baseNumber * multiplier;

  if (!Number.isFinite(scaled) || scaled < 0) {
    return {
      ok: false,
      value: null,
      error: 'Enter a valid non-negative amount.',
      wasRounded: false,
    };
  }

  const rounded = Math.round(scaled);
  if (!Number.isSafeInteger(rounded)) {
    return {
      ok: false,
      value: null,
      error: 'Amount is too large.',
      wasRounded: false,
    };
  }

  const wasRounded = Math.abs(scaled - rounded) > 1e-9;
  return {
    ok: true,
    value: rounded,
    error: null,
    wasRounded,
  };
}

/**
 * Validates the wage and fee draft fields for `AgentQuoteEditorModal`.
 * For `free` deals, `quotedFee` is locked to `0` regardless of hidden fee input.
 */
export function validateAgentQuoteDraft(draft: AgentQuoteDraftInput): AgentQuoteDraftValidation {
  const wage = parseAgentQuoteMoneyInput(draft.wageInput);
  const fee: AgentQuoteMoneyParseResult =
    draft.dealType === 'free'
      ? { ok: true, value: 0, error: null, wasRounded: false }
      : parseAgentQuoteMoneyInput(draft.feeInput);

  return {
    isValid: wage.ok && fee.ok,
    quotedWagePw: wage.value,
    quotedFee: fee.value,
    wageError: wage.error,
    feeError: fee.error,
    wageWasRounded: wage.wasRounded,
    feeWasRounded: fee.wasRounded,
  };
}

export {
  readShortlistAgentQuotes,
  removeShortlistAgentQuote,
  upsertShortlistAgentQuote,
  writeShortlistAgentQuotes,
} from './shortlistAgentQuotesSchema';

export function getAgentQuoteForTarget(
  quotes: ShortlistAgentQuoteMap,
  targetUid: number,
): ShortlistAgentQuote | null {
  return quotes[String(targetUid)] ?? null;
}

export type ShortlistUnavailableReason = 'not_for_sale' | 'not_interested' | 'dismissed';

/**
 * Classifies whether a shortlist target should be excluded from active scouting views
 * by default: capped/not-for-sale valuation, `not_interested` agent quote, or explicit
 * dismissal reason.
 */
export function getShortlistUnavailableReason(
  target: Pick<RecruitmentTarget, 'transferValueState'>,
  quote?: ShortlistAgentQuote | null,
): ShortlistUnavailableReason | null {
  if (quote?.dismissReason) return 'dismissed';
  if (quote?.interest === 'not_interested') return 'not_interested';
  if (target.transferValueState === 'capped') return 'not_for_sale';
  return null;
}

export function isShortlistTargetUnavailableOrDismissed(
  target: Pick<RecruitmentTarget, 'transferValueState'>,
  quote?: ShortlistAgentQuote | null,
): boolean {
  return getShortlistUnavailableReason(target, quote) !== null;
}

function buildQuoteByNormalizedName(
  quotes: ShortlistAgentQuoteMap,
  targets: readonly RecruitmentTarget[],
  aliasTargets?: readonly RecruitmentTarget[],
): Map<string, ShortlistAgentQuote> {
  const byName = new Map<string, ShortlistAgentQuote>();
  const register = (list: readonly RecruitmentTarget[] | undefined) => {
    if (!list || list.length === 0) return;
    for (const target of list) {
      if (!target) continue;
      const quote = quotes[String(target.uid)];
      if (!quote) continue;
      const normalized = normalizeRecruitmentTargetName(target.name);
      if (normalized && !byName.has(normalized)) {
        byName.set(normalized, quote);
      }
    }
  };
  register(targets);
  register(aliasTargets);
  return byName;
}

/**
 * Resolves a quote map keyed by each canonical target's UID, falling back to
 * quotes logged under an alternate UID for the same normalized player name
 * (e.g. a pinned target later matched to a fresh in-game save UID).
 */
export function buildResolvedAgentQuoteMap(
  targets: readonly RecruitmentTarget[],
  quotes: ShortlistAgentQuoteMap,
  aliasTargets?: readonly RecruitmentTarget[],
): ShortlistAgentQuoteMap {
  if (Object.keys(quotes).length === 0 || targets.length === 0) return quotes;
  const quoteByName = buildQuoteByNormalizedName(quotes, targets, aliasTargets);
  if (quoteByName.size === 0) return quotes;

  let resolved: ShortlistAgentQuoteMap | null = null;
  for (const target of targets) {
    const uidKey = String(target.uid);
    if (quotes[uidKey]) continue;
    const normalized = normalizeRecruitmentTargetName(target.name);
    if (!normalized) continue;
    const fallbackQuote = quoteByName.get(normalized);
    if (!fallbackQuote) continue;
    if (!resolved) {
      resolved = { ...quotes };
    }
    resolved[uidKey] = fallbackQuote;
  }
  return resolved ?? quotes;
}

/**
 * Overlay user-logged FM27 Agent quotes onto a copy of shortlisted targets for
 * live budget evaluation without mutating decoded save state. Resolves quotes
 * by direct UID first, then falls back to matching normalized player names
 * across `targets` and optional `aliasTargets`.
 */
export function applyAgentQuotesToTargets(
  targets: readonly RecruitmentTarget[],
  quotes: ShortlistAgentQuoteMap,
  aliasTargets?: readonly RecruitmentTarget[],
): RecruitmentTarget[] {
  if (Object.keys(quotes).length === 0) return [...targets];
  const resolvedQuotes = buildResolvedAgentQuoteMap(targets, quotes, aliasTargets);
  return targets.map((target) => {
    const quote = resolvedQuotes[String(target.uid)];
    if (!quote) return target;

    const nextDemandedWageEur =
      quote.quotedWagePw !== null && quote.quotedWagePw > 0
        ? quote.quotedWagePw
        : target.demandedWageEur;
    let nextIsFreeAgent = target.isFreeAgent;
    let nextTransferValue = target.transferValue;
    let nextTransferValueState = target.transferValueState;
    let nextIsLoanCandidate = target.isLoanCandidate;

    if (quote.dealType === 'free') {
      nextIsFreeAgent = true;
      nextTransferValue = 0;
      nextTransferValueState = 'zero';
    } else if (quote.dealType === 'loan_1yr') {
      nextIsLoanCandidate = true;
    } else if (quote.dealType === 'permanent' && quote.quotedFee !== null) {
      nextTransferValue = quote.quotedFee;
      nextTransferValueState = quote.quotedFee === 0 ? 'zero' : 'ok';
      nextIsLoanCandidate = false;
    }

    if (
      nextDemandedWageEur === target.demandedWageEur &&
      nextIsFreeAgent === target.isFreeAgent &&
      nextTransferValue === target.transferValue &&
      nextTransferValueState === target.transferValueState &&
      nextIsLoanCandidate === target.isLoanCandidate
    ) {
      return target;
    }

    return {
      ...target,
      demandedWageEur: nextDemandedWageEur,
      isFreeAgent: nextIsFreeAgent,
      transferValue: nextTransferValue,
      transferValueState: nextTransferValueState,
      isLoanCandidate: nextIsLoanCandidate,
    };
  });
}

export { formatAgentQuoteBadge } from './shortlistAgentQuotesSchema';

export interface AdaptiveWageCeilingHint {
  suggestedMaxWagePw: number;
  refusalCount: number;
  lowestRefusedWagePw: number;
  highestRefusedWagePw: number;
}

/**
 * Computes an adaptive weekly wage ceiling hint once the manager has logged at least
 * two "Too Expensive" dismissals with positive quoted weekly wages.
 * Tightens below the lowest refused demand and respects club weekly wage budget when provided.
 */
export function computeAdaptiveWageCeiling(
  quotes: ShortlistAgentQuoteMap,
  currentWageBudgetWeekly?: number | null,
): AdaptiveWageCeilingHint | null {
  const refusedWages: number[] = [];
  for (const quote of Object.values(quotes)) {
    if (
      quote.dismissReason === 'too_expensive' &&
      typeof quote.quotedWagePw === 'number' &&
      Number.isFinite(quote.quotedWagePw) &&
      quote.quotedWagePw > 0
    ) {
      refusedWages.push(Math.round(quote.quotedWagePw));
    }
  }
  if (refusedWages.length < 2) return null;

  const lowestRefusedWagePw = Math.min(...refusedWages);
  const highestRefusedWagePw = Math.max(...refusedWages);
  const rawTightened = lowestRefusedWagePw * 0.9;
  const step = rawTightened >= 1000 ? 50 : 10;
  let suggestedMaxWagePw = Math.max(step, Math.round(rawTightened / step) * step);

  if (
    typeof currentWageBudgetWeekly === 'number' &&
    Number.isFinite(currentWageBudgetWeekly) &&
    currentWageBudgetWeekly > 0
  ) {
    const budgetShareCap = Math.max(
      step,
      Math.round((currentWageBudgetWeekly * 0.15) / step) * step,
    );
    suggestedMaxWagePw = Math.min(suggestedMaxWagePw, budgetShareCap);
  }

  return {
    suggestedMaxWagePw,
    refusalCount: refusedWages.length,
    lowestRefusedWagePw,
    highestRefusedWagePw,
  };
}

export interface SignedDismissedTargetMatch {
  uid: number;
  name: string;
  quote: ShortlistAgentQuote;
}

/**
 * Finds dismissed or unwilling targets whose UID now appears in the user's non-trial squad.
 */
export function findDismissedTargetsInSquad(
  quotes: ShortlistAgentQuoteMap,
  squadPlayers: readonly { uid?: number | null; name: string; onTrial?: boolean }[],
): SignedDismissedTargetMatch[] {
  const matches: SignedDismissedTargetMatch[] = [];
  const seen = new Set<number>();
  for (const player of squadPlayers) {
    if (player.onTrial) continue;
    if (typeof player.uid !== 'number' || !Number.isFinite(player.uid) || player.uid <= 0) {
      continue;
    }
    const cleanUid = Math.round(player.uid);
    if (seen.has(cleanUid)) continue;
    const quote = quotes[String(cleanUid)];
    if (!quote) continue;
    if (!quote.dismissReason && quote.interest !== 'not_interested') continue;
    seen.add(cleanUid);
    matches.push({ uid: cleanUid, name: player.name, quote });
  }
  return matches;
}

/**
 * Returns a copy of `quotes` with stale dismissed target entries removed for any player
 * who has joined the user's squad.
 */
export function clearDismissedTargetsInSquad(
  quotes: ShortlistAgentQuoteMap,
  squadPlayers: readonly { uid?: number | null; name: string; onTrial?: boolean }[],
): {
  nextQuotes: ShortlistAgentQuoteMap;
  cleared: Array<{ uid: number; name: string }>;
} {
  const matches = findDismissedTargetsInSquad(quotes, squadPlayers);
  if (matches.length === 0) {
    return { nextQuotes: quotes, cleared: [] };
  }
  const nextQuotes: ShortlistAgentQuoteMap = { ...quotes };
  const cleared: Array<{ uid: number; name: string }> = [];
  for (const match of matches) {
    delete nextQuotes[String(match.uid)];
    cleared.push({ uid: match.uid, name: match.name });
  }
  return { nextQuotes, cleared };
}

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

/**
 * Shared formatter injecting user-verified FM27 Agent quotes into the live AI
 * Analyst prompt context. Returns null when no quotes are logged (0 chars cost).
 * Resolves quotes by direct UID first, then falls back to normalized player
 * name across `aliasTargets` so quotes logged under a different UID still surface.
 */
export function formatAgentQuotesForAnalyst(
  targets: readonly RecruitmentTarget[],
  quotes: ShortlistAgentQuoteMap,
  maxChars = 650,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
  aliasTargets?: readonly RecruitmentTarget[],
): string | null {
  const resolvedQuotes = buildResolvedAgentQuoteMap(targets, quotes, aliasTargets);
  const entries: string[] = [];
  const seenUids = new Set<string>();
  const seenNames = new Set<string>();

  for (const target of targets) {
    const uidKey = String(target.uid);
    const quote = resolvedQuotes[uidKey];
    if (!quote) continue;
    const normalized = normalizeRecruitmentTargetName(target.name);
    if (seenUids.has(uidKey) || (normalized && seenNames.has(normalized))) continue;
    seenUids.add(uidKey);
    if (normalized) seenNames.add(normalized);
    const badge = formatAgentQuoteBadge(quote, currencySymbol);
    const feeBit =
      quote.dealType === 'loan_1yr' && quote.quotedFee !== null && quote.quotedFee > 0
        ? ` (loan fee ${formatClubMoney(quote.quotedFee, currencySymbol)})`
        : '';
    const noteBit = quote.notes ? ` — "${quote.notes}"` : '';
    entries.push(`- ${target.name} (${target.primaryPosition}): ${badge.label}${feeBit}${noteBit}`);
  }

  if (entries.length === 0) return null;
  const full = `[VERIFIED FM27 AGENT QUOTES LOGGED BY MANAGER]\n${entries.join('\n')}`;
  if (full.length <= maxChars) return full;
  return `${full.slice(0, Math.max(120, maxChars - 1)).trimEnd()}…`;
}
