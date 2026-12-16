/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The share summary is the only thing a read-only link carries, plus its encoder and
 * decoder. It lives apart from the CSV, PNG and print builders so the app can read a
 * shared link without loading them.
 */

import { DEFAULT_CURRENCY_SYMBOL, resolveCurrencySymbol, type CurrencySymbol } from './formatting';

export interface ShareTacticSummary {
  /** Formation shape, e.g. "4-3-3 DM Wide". */
  f: string;
  /** Active preset or tactic name, e.g. "Home". */
  p?: string;
  /** Mentality label, e.g. "Positive". */
  m?: string;
  /** Rest-Defence stability score (0-100). */
  rd: number | null;
}

export interface ShareSummary {
  v: 1;
  club: string;
  saveDate: string;
  squad: number;
  staff: number;
  wageBillPw: number | null;
  wageBudgetPw: number | null;
  balance: number | null;
  runway: string;
  top: Array<{ n: string; p: string; r: string }>;
  /** Validated currency symbol carried by the link; omitted on legacy v1 links. */
  currency?: CurrencySymbol;
  /** Alias kept in sync with currency (defaulting to £ on legacy links) for backward compatibility. */
  currencySymbol?: CurrencySymbol;
  tactic?: ShareTacticSummary;
  created: string;
}

const SHARE_VERSION = 1;
/** Highest rated players, newest save first. Shared by the report card and the link. */
export function topPlayersByRating(
  players: ReadonlyArray<{ name: string; position: string; rating: number | null }>,
  limit = 5,
) {
  return players
    .filter((player) => typeof player.rating === 'number' && Number.isFinite(player.rating))
    .slice()
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
    .slice(0, limit)
    .map((player) => ({
      name: player.name,
      position: player.position,
      rating: (player.rating as number).toFixed(2),
    }));
}

export const SHARE_TOKEN_MAX_LENGTH = 3000;

function safeText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function safeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function safeCurrencySymbol(value: unknown): CurrencySymbol | undefined {
  return value === '£' || value === '€' || value === '$' ? value : undefined;
}

export interface ShareSummaryTacticSource {
  formation: string;
  presetName?: string;
  mentality?: string;
  restDefenseScore?: number | null;
}

export interface ShareSummarySources {
  clubName: string;
  saveDate: string;
  players: ReadonlyArray<{ name: string; position: string; rating: number | null }>;
  staff?: ReadonlyArray<unknown> | null;
  finances?: {
    currencySymbol?: string;
    payroll: { wagePayrollWeekly: number | null; wageBudgetWeekly: number | null };
    cash: { balanceAmount: number | null; runwayLabel: string };
  } | null;
  tactic?: ShareSummaryTacticSource | null;
  currency?: CurrencySymbol;
  currencySymbol?: CurrencySymbol;
  generatedAt?: Date;
}

function normalizeTacticSource(
  source: ShareSummaryTacticSource | null | undefined,
): ShareTacticSummary | undefined {
  if (!source) return undefined;
  const f = safeText(source.formation, 24);
  if (!f) return undefined;
  const p = safeText(source.presetName, 24);
  const m = safeText(source.mentality, 20);
  const rawRd = safeNumber(source.restDefenseScore);
  const rd = rawRd === null ? null : Math.max(0, Math.min(100, Math.round(rawRd)));
  return {
    f,
    ...(p ? { p } : {}),
    ...(m ? { m } : {}),
    rd,
  };
}

export function buildShareSummary(context: ShareSummarySources): ShareSummary {
  const finances = context.finances ?? null;
  const generated = context.generatedAt ?? new Date();
  const tactic = normalizeTacticSource(context.tactic);
  const currency =
    safeCurrencySymbol(context.currency) ??
    safeCurrencySymbol(context.currencySymbol) ??
    (finances?.currencySymbol ? resolveCurrencySymbol(finances.currencySymbol) : undefined) ??
    DEFAULT_CURRENCY_SYMBOL;
  return {
    v: SHARE_VERSION,
    club: safeText(context.clubName, 60) || 'FM27 save',
    saveDate: safeText(context.saveDate, 40),
    squad: context.players.length,
    staff: (context.staff ?? []).length,
    wageBillPw: safeNumber(finances?.payroll.wagePayrollWeekly ?? null),
    wageBudgetPw: safeNumber(finances?.payroll.wageBudgetWeekly ?? null),
    balance: safeNumber(finances?.cash.balanceAmount ?? null),
    runway: safeText(finances?.cash.runwayLabel ?? '', 40),
    top: topPlayersByRating(context.players).map((player) => ({
      n: safeText(player.name, 40),
      p: safeText(player.position, 6),
      r: player.rating,
    })),
    currency,
    currencySymbol: currency,
    ...(tactic ? { tactic } : {}),
    created: generated.toISOString().slice(0, 10),
  };
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(token: string): string | null {
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function encodeShareSummary(summary: ShareSummary): string | null {
  try {
    const token = toBase64Url(JSON.stringify(summary));
    return token.length > SHARE_TOKEN_MAX_LENGTH ? null : token;
  } catch {
    return null;
  }
}

/**
 * Decodes a shared summary and drops anything that does not match the shape.
 * Returns null rather than throwing so a mangled link can never break the app.
 */
export function decodeShareSummary(token: string | null | undefined): ShareSummary | null {
  if (!token || typeof token !== 'string') return null;
  if (token.length > SHARE_TOKEN_MAX_LENGTH) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const json = fromBase64Url(token);
  if (!json) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const raw = parsed as Record<string, unknown>;
  if (raw.v !== SHARE_VERSION) return null;
  const club = safeText(raw.club, 60);
  if (!club) return null;
  const top = Array.isArray(raw.top)
    ? raw.top
        .slice(0, 10)
        .map((entry) => {
          const item = (entry ?? {}) as Record<string, unknown>;
          return {
            n: safeText(item.n, 40),
            p: safeText(item.p, 6),
            r: safeText(item.r, 6),
          };
        })
        .filter((item) => item.n)
    : [];
  let tactic: ShareTacticSummary | undefined;
  if (raw.tactic && typeof raw.tactic === 'object' && !Array.isArray(raw.tactic)) {
    const rawTac = raw.tactic as Record<string, unknown>;
    const f = safeText(rawTac.f, 24);
    if (f) {
      const p = safeText(rawTac.p, 24);
      const m = safeText(rawTac.m, 20);
      const rawRd = safeNumber(rawTac.rd);
      const rd = rawRd === null ? null : Math.max(0, Math.min(100, Math.round(rawRd)));
      tactic = {
        f,
        ...(p ? { p } : {}),
        ...(m ? { m } : {}),
        rd,
      };
    }
  }
  const explicitCurrency =
    safeCurrencySymbol(raw.currency) ?? safeCurrencySymbol(raw.currencySymbol);
  const currencySymbol = explicitCurrency ?? DEFAULT_CURRENCY_SYMBOL;
  return {
    v: SHARE_VERSION,
    club,
    saveDate: safeText(raw.saveDate, 40),
    squad: Math.max(0, Math.min(999, Math.round(safeNumber(raw.squad) ?? 0))),
    staff: Math.max(0, Math.min(999, Math.round(safeNumber(raw.staff) ?? 0))),
    wageBillPw: safeNumber(raw.wageBillPw),
    wageBudgetPw: safeNumber(raw.wageBudgetPw),
    balance: safeNumber(raw.balance),
    runway: safeText(raw.runway, 40),
    top,
    ...(explicitCurrency ? { currency: explicitCurrency } : {}),
    currencySymbol,
    ...(tactic ? { tactic } : {}),
    created: safeText(raw.created, 10),
  };
}

/** Plain-English list of what a shared link reveals, shown before it is copied. */
export function describeShareSummary(summary: ShareSummary): string[] {
  const lines = [
    `Club name and save date (${summary.club}${summary.saveDate ? `, ${summary.saveDate}` : ''})`,
    `Squad and staff counts (${summary.squad} players, ${summary.staff} staff)`,
    'Wage bill, wage budget, balance and runway',
  ];
  if (summary.tactic) {
    const parts = [
      summary.tactic.f,
      summary.tactic.p ? `preset ${summary.tactic.p}` : null,
      summary.tactic.m ? `${summary.tactic.m} mentality` : null,
      summary.tactic.rd !== null ? `Rest-Defence ${summary.tactic.rd}/100` : null,
    ].filter(Boolean);
    lines.push(`Active tactic overview (${parts.join(', ')})`);
  }
  if (summary.top.length > 0) {
    lines.push(`Your ${summary.top.length} highest rated players and their ratings`);
  }
  lines.push('Nothing else: no player list, no wages per player, no contracts, no chat history');
  return lines;
}
