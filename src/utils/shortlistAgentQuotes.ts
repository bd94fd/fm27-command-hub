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
import { formatClubMoney } from './clubFinances';
import { formatWeeklyWage } from './squadViewHelpers';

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

const VALID_INTEREST = new Set<AgentQuoteInterest>([
  'interested',
  'unsure',
  'not_interested',
]);
const VALID_DEAL_TYPE = new Set<AgentQuoteDealType>([
  'free',
  'loan_1yr',
  'permanent',
]);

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
  if (
    typeof interest !== 'string' ||
    !VALID_INTEREST.has(interest as AgentQuoteInterest)
  ) {
    return null;
  }

  const dealType = raw.dealType;
  if (
    typeof dealType !== 'string' ||
    !VALID_DEAL_TYPE.has(dealType as AgentQuoteDealType)
  ) {
    return null;
  }

  const notes =
    typeof raw.notes === 'string' && raw.notes.trim()
      ? raw.notes.trim().slice(0, 180)
      : undefined;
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

function resolveBrowserStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readShortlistAgentQuotes(
  storage: Pick<Storage, 'getItem'> | null = resolveBrowserStorage()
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
  storage: Pick<Storage, 'setItem'> | null = resolveBrowserStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(SHORTLIST_AGENT_QUOTES_KEY, JSON.stringify(quotes));
  } catch {
    // Ignore storage quota or private-mode errors cleanly
  }
}

export function upsertShortlistAgentQuote(
  quotes: ShortlistAgentQuoteMap,
  quote: ShortlistAgentQuote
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
  targetUid: number
): ShortlistAgentQuoteMap {
  const next = { ...quotes };
  delete next[String(targetUid)];
  return next;
}

export function getAgentQuoteForTarget(
  quotes: ShortlistAgentQuoteMap,
  targetUid: number
): ShortlistAgentQuote | null {
  return quotes[String(targetUid)] ?? null;
}

/**
 * Overlay user-logged FM27 Agent quotes onto a copy of shortlisted targets for
 * live budget evaluation without mutating decoded save state.
 */
export function applyAgentQuotesToTargets(
  targets: readonly RecruitmentTarget[],
  quotes: ShortlistAgentQuoteMap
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

export function formatAgentQuoteBadge(quote: ShortlistAgentQuote): {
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
          ? formatClubMoney(quote.quotedFee)
          : 'Perm';
  const wageText =
    quote.quotedWagePw !== null && quote.quotedWagePw > 0
      ? ` · ${formatWeeklyWage(quote.quotedWagePw)}`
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
  maxChars = 650
): string | null {
  const entries: string[] = [];
  const targetByUid = new Map(targets.map((t) => [String(t.uid), t]));

  for (const [uidStr, quote] of Object.entries(quotes)) {
    const target = targetByUid.get(uidStr);
    if (!target) continue;
    const badge = formatAgentQuoteBadge(quote);
    const feeBit =
      quote.dealType === 'loan_1yr' && quote.quotedFee !== null && quote.quotedFee > 0
        ? ` (loan fee ${formatClubMoney(quote.quotedFee)})`
        : '';
    const noteBit = quote.notes ? ` — "${quote.notes}"` : '';
    entries.push(`- ${target.name} (${target.primaryPosition}): ${badge.label}${feeBit}${noteBit}`);
  }

  if (entries.length === 0) return null;
  const full = `[VERIFIED FM27 AGENT QUOTES LOGGED BY MANAGER]\n${entries.join('\n')}`;
  if (full.length <= maxChars) return full;
  return `${full.slice(0, Math.max(120, maxChars - 1)).trimEnd()}…`;
}
