/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Lightweight zero-heavy-dependency schema, constants, and pure normalizers
 * for the Shortlist Agent Quotes store (`fm27_shortlist_agent_quotes_v1`).
 * Shared between runtime storage (`shortlistAgentQuotes.ts`) and v3 campaign
 * backups (`companionStores.ts`) without pulling analysis engines into backup chunks.
 */

export const SHORTLIST_AGENT_QUOTES_KEY = 'fm27_shortlist_agent_quotes_v1';
export const MAX_AGENT_QUOTE_NOTES_LENGTH = 180;
export const MAX_AGENT_QUOTE_UPDATED_AT_LENGTH = 24;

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
}

export type ShortlistAgentQuoteMap = Record<string, ShortlistAgentQuote>;

const VALID_INTEREST = new Set<AgentQuoteInterest>(['interested', 'unsure', 'not_interested']);
const VALID_DEAL_TYPE = new Set<AgentQuoteDealType>(['free', 'loan_1yr', 'permanent']);
const VALID_DISMISS_REASON = new Set<AgentQuoteDismissReason>([
  'unwilling',
  'too_expensive',
  'wrong_profile',
  'signed_elsewhere',
  'other',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseOptionalNonNegInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value);
}

export function normalizeDismissReason(value: unknown): AgentQuoteDismissReason | undefined {
  if (typeof value !== 'string') return undefined;
  return VALID_DISMISS_REASON.has(value as AgentQuoteDismissReason)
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

  const notes =
    typeof raw.notes === 'string' && raw.notes.trim()
      ? raw.notes.trim().slice(0, MAX_AGENT_QUOTE_NOTES_LENGTH)
      : undefined;
  const updatedAt =
    typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
      ? raw.updatedAt.trim().slice(0, MAX_AGENT_QUOTE_UPDATED_AT_LENGTH)
      : new Date().toISOString().slice(0, 10);
  const dismissReason = normalizeDismissReason(raw.dismissReason);
  const dismissedAt =
    dismissReason && typeof raw.dismissedAt === 'string' && raw.dismissedAt.trim()
      ? raw.dismissedAt.trim().slice(0, MAX_AGENT_QUOTE_UPDATED_AT_LENGTH)
      : undefined;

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
