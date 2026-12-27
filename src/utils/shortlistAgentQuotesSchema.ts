/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, and pure normalizers
 * for the Shortlist Agent Quotes store (`fm27_shortlist_agent_quotes_v1`).
 * Shared between runtime storage (`shortlistAgentQuotes.ts`) and v3 campaign
 * backups (`companionStores.ts`) without pulling analysis engines into backup chunks.
 */

import { publishCrossTabUpdate } from '../services/crossTabSync';
import {
  isMemoryStorage,
  resolveBrowserStorage,
  writeJsonStorage,
  type ReadonlyStorage,
  type StorageWriteResult,
} from './browserStorage';
import {
  notifyGovernanceStoreUpdated,
  subscribeGovernanceStoreUpdates,
  type SyncStorageIdentity,
} from './governanceStoreSync';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import { isRecord, readCleanString } from './storeSchemaGuards';

export const SHORTLIST_AGENT_QUOTES_KEY = 'fm27_shortlist_agent_quotes_v1';
export const MAX_AGENT_QUOTE_NOTES_LENGTH = 180;
export const MAX_AGENT_QUOTE_UPDATED_AT_LENGTH = 24;
export const MAX_AGENT_QUOTE_CLUB_NAME_LENGTH = 80;

export type AgentQuoteInterest = 'interested' | 'unsure' | 'not_interested';
export type AgentQuoteDealType = 'free' | 'loan_1yr' | 'permanent';
export type AgentQuoteDismissReason =
  'unwilling' | 'too_expensive' | 'wrong_profile' | 'signed_elsewhere' | 'other';

export const AGENT_QUOTE_DISMISS_REASON_LABELS: Record<AgentQuoteDismissReason, string> = {
  unwilling: 'Unwilling',
  too_expensive: 'Too Expensive',
  wrong_profile: 'Wrong Profile',
  signed_elsewhere: 'Signed Elsewhere',
  other: 'Other',
};

export interface ShortlistAgentQuote {
  targetUid: number;
  interest: AgentQuoteInterest;
  dealType: AgentQuoteDealType;
  quotedWagePw: number | null;
  quotedFee: number | null;
  notes?: string;
  updatedAt: string;
  dismissReason?: AgentQuoteDismissReason;
  dismissedAt?: string;
  /** In-game save date when the target was dismissed (or re-acknowledged). */
  dismissedSaveDate?: string;
  /** Managed club name when the target was dismissed. */
  dismissedClubName?: string;
  /** Managed club weekly wage budget when the target was dismissed (visible field, zero CA/PA). */
  dismissedWageBudgetWeekly?: number | null;
}

export type ShortlistAgentQuoteMap = Record<string, ShortlistAgentQuote>;

const VALID_INTEREST = new Set<AgentQuoteInterest>(['interested', 'unsure', 'not_interested']);
const VALID_DEAL_TYPE = new Set<AgentQuoteDealType>(['free', 'loan_1yr', 'permanent']);

export function parseOptionalNonNegInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value);
}

export function normalizeDismissReason(value: unknown): AgentQuoteDismissReason | undefined {
  return typeof value === 'string' && Object.hasOwn(AGENT_QUOTE_DISMISS_REASON_LABELS, value)
    ? (value as AgentQuoteDismissReason)
    : undefined;
}

export function normalizeSingleAgentQuote(raw: unknown): ShortlistAgentQuote | null {
  if (!isRecord(raw)) return null;
  const uid = raw.targetUid;
  if (typeof uid !== 'number' || !Number.isFinite(uid) || uid <= 0) return null;

  const interest = raw.interest;
  if (typeof interest !== 'string' || !VALID_INTEREST.has(interest as AgentQuoteInterest)) {
    return null;
  }

  const dealType = raw.dealType;
  if (typeof dealType !== 'string' || !VALID_DEAL_TYPE.has(dealType as AgentQuoteDealType)) {
    return null;
  }

  const notes = readCleanString(raw.notes, '', MAX_AGENT_QUOTE_NOTES_LENGTH) || undefined;
  const updatedAt =
    readCleanString(raw.updatedAt, '', MAX_AGENT_QUOTE_UPDATED_AT_LENGTH) ||
    new Date().toISOString().slice(0, 10);
  const dismissReason = normalizeDismissReason(raw.dismissReason);
  const readDismissed = (v: unknown, max = MAX_AGENT_QUOTE_UPDATED_AT_LENGTH) =>
    dismissReason ? readCleanString(v, '', max) || undefined : undefined;
  const dismissedAt = readDismissed(raw.dismissedAt);
  const dismissedSaveDate = readDismissed(raw.dismissedSaveDate);
  const dismissedClubName = readDismissed(raw.dismissedClubName, MAX_AGENT_QUOTE_CLUB_NAME_LENGTH);
  const dismissedWageBudgetWeekly = dismissReason
    ? parseOptionalNonNegInt(raw.dismissedWageBudgetWeekly)
    : null;

  return {
    targetUid: Math.round(uid),
    interest: interest as AgentQuoteInterest,
    dealType: dealType as AgentQuoteDealType,
    quotedWagePw: parseOptionalNonNegInt(raw.quotedWagePw),
    quotedFee: parseOptionalNonNegInt(raw.quotedFee),
    notes,
    updatedAt,
    ...(dismissReason ? { dismissReason } : {}),
    ...(dismissedAt ? { dismissedAt } : {}),
    ...(dismissedSaveDate ? { dismissedSaveDate } : {}),
    ...(dismissedClubName ? { dismissedClubName } : {}),
    ...(dismissedWageBudgetWeekly !== null ? { dismissedWageBudgetWeekly } : {}),
  };
}

export function normalizeShortlistAgentQuotes(raw: unknown): ShortlistAgentQuoteMap {
  if (!isRecord(raw)) return {};
  const result: ShortlistAgentQuoteMap = {};
  for (const value of Object.values(raw)) {
    const clean = normalizeSingleAgentQuote(value);
    if (clean) {
      result[String(clean.targetUid)] = clean;
    }
  }
  return result;
}

export function readShortlistAgentQuotes(
  storage: Pick<Storage, 'getItem'> | null = resolveBrowserStorage(),
): ShortlistAgentQuoteMap {
  try {
    const raw = storage?.getItem(SHORTLIST_AGENT_QUOTES_KEY);
    return raw ? normalizeShortlistAgentQuotes(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

export function notifyShortlistAgentQuotesUpdated(storage?: SyncStorageIdentity | null): void {
  notifyGovernanceStoreUpdated('shortlistAgentQuotes', storage);
}

export function subscribeShortlistAgentQuotesUpdates(
  listener: () => void,
  storage?: ReadonlyStorage | null,
): () => void {
  return subscribeGovernanceStoreUpdates(['shortlistAgentQuotes'], listener, storage);
}

export function writeShortlistAgentQuotes(
  quotes: ShortlistAgentQuoteMap,
  storage: Pick<Storage, 'setItem'> | null = resolveBrowserStorage(),
): StorageWriteResult {
  const result = writeJsonStorage(SHORTLIST_AGENT_QUOTES_KEY, quotes, storage);
  if (result.ok) {
    notifyShortlistAgentQuotesUpdated(storage);
    if (!isMemoryStorage(storage)) {
      publishCrossTabUpdate('shortlistAgentQuotes');
    }
  }
  return result;
}

export function upsertShortlistAgentQuote(
  quotes: ShortlistAgentQuoteMap,
  quote: ShortlistAgentQuote,
): ShortlistAgentQuoteMap {
  const dismissReason = normalizeDismissReason(quote.dismissReason);
  const cleanQuote = normalizeSingleAgentQuote({
    ...quote,
    dismissedAt:
      dismissReason && !readCleanString(quote.dismissedAt)
        ? new Date().toISOString().slice(0, 10)
        : quote.dismissedAt,
  });
  if (!cleanQuote) return quotes;
  return { ...quotes, [String(cleanQuote.targetUid)]: cleanQuote };
}

export function removeShortlistAgentQuote(
  quotes: ShortlistAgentQuoteMap,
  targetUid: number,
): ShortlistAgentQuoteMap {
  const next = { ...quotes };
  delete next[String(targetUid)];
  return next;
}

export function formatAgentQuoteBadge(
  quote: ShortlistAgentQuote,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose';
} {
  const dismissLabel = quote.dismissReason
    ? AGENT_QUOTE_DISMISS_REASON_LABELS[quote.dismissReason]
    : null;
  if (quote.interest === 'not_interested' || dismissLabel) {
    return {
      label:
        quote.interest === 'not_interested'
          ? `Agent: Not Interested${dismissLabel ? ` · ${dismissLabel}` : ''}`
          : `Dismissed · ${dismissLabel}`,
      tone: 'rose',
    };
  }
  const interestText = quote.interest === 'interested' ? 'Interested' : 'Unsure';
  const dealText =
    quote.dealType === 'free'
      ? 'Free'
      : quote.dealType === 'loan_1yr'
        ? '1-Yr Loan'
        : quote.quotedFee !== null && quote.quotedFee > 0
          ? formatClubMoney(quote.quotedFee, currencySymbol)
          : 'Perm';
  const wageText =
    quote.quotedWagePw !== null && quote.quotedWagePw > 0
      ? ` · ${formatWeeklyWage(quote.quotedWagePw, currencySymbol)}`
      : '';
  return {
    label: `Agent: ${interestText} · ${dealText}${wageText}`,
    tone: quote.interest === 'interested' ? 'emerald' : 'amber',
  };
}
