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
import { publishCrossTabUpdate } from '../services/crossTabSync';
import { resolveBrowserStorage, writeJsonStorage, type StorageWriteResult } from './browserStorage';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';

export const SHORTLIST_AGENT_QUOTES_KEY = 'fm27_shortlist_agent_quotes_v1';

export type AgentQuoteInterest = 'interested' | 'unsure' | 'not_interested';
export type AgentQuoteDealType = 'free' | 'loan_1yr' | 'permanent';

export interface ShortlistAgentQuote {
  targetUid: number;
  interest: AgentQuoteInterest;
  dealType: AgentQuoteDealType;
  quotedWagePw: number | null;
  quotedFee: number | null;
  notes?: string;
  updatedAt: string;
}

export type ShortlistAgentQuoteMap = Record<string, ShortlistAgentQuote>;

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

const VALID_INTEREST = new Set<AgentQuoteInterest>(['interested', 'unsure', 'not_interested']);
const VALID_DEAL_TYPE = new Set<AgentQuoteDealType>(['free', 'loan_1yr', 'permanent']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseOptionalNonNegInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value);
}

function parseSingleQuote(raw: unknown): ShortlistAgentQuote | null {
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
    typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes.trim().slice(0, 180) : undefined;
  const updatedAt =
    typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
      ? raw.updatedAt.trim().slice(0, 24)
      : new Date().toISOString().slice(0, 10);

  return {
    targetUid: Math.round(uid),
    interest: interest as AgentQuoteInterest,
    dealType: dealType as AgentQuoteDealType,
    quotedWagePw: parseOptionalNonNegInt(raw.quotedWagePw),
    quotedFee: parseOptionalNonNegInt(raw.quotedFee),
    notes,
    updatedAt,
  };
}

export function readShortlistAgentQuotes(
  storage: Pick<Storage, 'getItem'> | null = resolveBrowserStorage(),
): ShortlistAgentQuoteMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(SHORTLIST_AGENT_QUOTES_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const result: ShortlistAgentQuoteMap = {};
    for (const value of Object.values(parsed)) {
      const clean = parseSingleQuote(value);
      if (clean) {
        result[String(clean.targetUid)] = clean;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function writeShortlistAgentQuotes(
  quotes: ShortlistAgentQuoteMap,
  storage: Pick<Storage, 'setItem'> | null = resolveBrowserStorage(),
): StorageWriteResult {
  const result = writeJsonStorage(SHORTLIST_AGENT_QUOTES_KEY, quotes, storage);
  if (result.ok) {
    publishCrossTabUpdate('shortlistAgentQuotes');
  }
  return result;
}

export function upsertShortlistAgentQuote(
  quotes: ShortlistAgentQuoteMap,
  quote: ShortlistAgentQuote,
): ShortlistAgentQuoteMap {
  return {
    ...quotes,
    [String(quote.targetUid)]: {
      ...quote,
      quotedWagePw: parseOptionalNonNegInt(quote.quotedWagePw),
      quotedFee: parseOptionalNonNegInt(quote.quotedFee),
      notes: quote.notes?.trim() ? quote.notes.trim().slice(0, 180) : undefined,
      updatedAt: quote.updatedAt || new Date().toISOString().slice(0, 10),
    },
  };
}

export function removeShortlistAgentQuote(
  quotes: ShortlistAgentQuoteMap,
  targetUid: number,
): ShortlistAgentQuoteMap {
  const next = { ...quotes };
  delete next[String(targetUid)];
  return next;
}

export function getAgentQuoteForTarget(
  quotes: ShortlistAgentQuoteMap,
  targetUid: number,
): ShortlistAgentQuote | null {
  return quotes[String(targetUid)] ?? null;
}

/**
 * Overlay user-logged FM27 Agent quotes onto a copy of shortlisted targets for
 * live budget evaluation without mutating decoded save state.
 */
export function applyAgentQuotesToTargets(
  targets: readonly RecruitmentTarget[],
  quotes: ShortlistAgentQuoteMap,
): RecruitmentTarget[] {
  if (Object.keys(quotes).length === 0) return [...targets];
  return targets.map((target) => {
    const quote = quotes[String(target.uid)];
    if (!quote) return target;
    const next: RecruitmentTarget = { ...target };
    if (quote.quotedWagePw !== null && quote.quotedWagePw > 0) {
      next.demandedWageEur = quote.quotedWagePw;
    }
    if (quote.dealType === 'free') {
      next.isFreeAgent = true;
      next.transferValue = 0;
      next.transferValueState = 'zero';
    } else if (quote.dealType === 'loan_1yr') {
      next.isLoanCandidate = true;
    } else if (quote.dealType === 'permanent' && quote.quotedFee !== null) {
      next.transferValue = quote.quotedFee;
      next.transferValueState = quote.quotedFee === 0 ? 'zero' : 'ok';
      next.isLoanCandidate = false;
    }
    return next;
  });
}

export function formatAgentQuoteBadge(
  quote: ShortlistAgentQuote,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose';
} {
  if (quote.interest === 'not_interested') {
    return { label: 'Agent: Not Interested', tone: 'rose' };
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

/**
 * Shared formatter injecting user-verified FM27 Agent quotes into the live AI
 * Analyst prompt context. Returns null when no quotes are logged (0 chars cost).
 */
export function formatAgentQuotesForAnalyst(
  targets: readonly RecruitmentTarget[],
  quotes: ShortlistAgentQuoteMap,
  maxChars = 650,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string | null {
  const entries: string[] = [];
  const targetByUid = new Map(targets.map((t) => [String(t.uid), t]));

  for (const [uidStr, quote] of Object.entries(quotes)) {
    const target = targetByUid.get(uidStr);
    if (!target) continue;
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
