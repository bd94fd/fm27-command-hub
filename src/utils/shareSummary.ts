/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The share summary is the only thing a read-only link carries, plus its encoder and
 * decoder. It lives apart from the CSV, PNG and print builders so the app can read a
 * shared link without loading them.
 */

import { DEFAULT_CURRENCY_SYMBOL, resolveCurrencySymbol, type CurrencySymbol } from './formatting';

export type ShareMode = 'club' | 'tactics' | 'shortlist';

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

export interface ShareV2ClubPayload {
  v: 2;
  mode: 'club';
  club: string;
  saveDate: string;
  squad: number;
  staff: number;
  wageBillPw: number | null;
  wageBudgetPw: number | null;
  balance: number | null;
  runway: string;
  top: Array<{ n: string; p: string; r: string }>;
  currency?: CurrencySymbol;
  currencySymbol?: CurrencySymbol;
  tactic?: ShareTacticSummary;
  demo?: boolean;
  fastSync?: boolean;
  created: string;
}

export interface ShareTacticSlot {
  /** Slot identifier matching FORMATION_PRESETS (e.g. "DCR", "DM", "ST"). */
  id: string;
  /** Short slot label (e.g. "RCB", "DM", "ST"). */
  l: string;
  /** Assigned player name (or "Unassigned"). */
  n: string;
  /** In-Possession role label. */
  ip: string;
  /** Out-of-Possession role label. */
  oop: string;
  /** Combined role fit percentage (0-100). */
  f: number | null;
  /** Optional In-Possession role fit percentage (0-100). */
  if?: number | null;
  /** Optional Out-of-Possession role fit percentage (0-100). */
  of?: number | null;
  /** Relative star rating (1.0-5.0 only — never raw CA/PA). */
  s: number | null;
}

export interface ShareTacticInstructions {
  ip?: string[];
  tr?: string[];
  oop?: string[];
}

export interface ShareV2TacticsPayload {
  v: 2;
  mode: 'tactics';
  club: string;
  saveDate: string;
  created: string;
  /** Formation name (e.g. "4-3-3 DM Wide"). */
  f: string;
  /** Preset name (e.g. "Home"). */
  p?: string;
  /** Mentality label (e.g. "Positive"). */
  m?: string;
  /** Rest-Defence structure label (e.g. "2-3 Rest-Defence"). */
  rds?: string;
  /** Rest-Defence stability score (0-100). */
  rd: number | null;
  /** Average XI fit percentage (0-100). */
  af: number | null;
  /** Grouped team instruction labels. */
  ti?: ShareTacticInstructions;
  /** Starting XI slots (maximum 11). */
  slots: ShareTacticSlot[];
  demo?: boolean;
}

export interface ShareShortlistTarget {
  /** Player name. */
  n: string;
  /** Primary position (e.g. "AMR", "ST"). */
  p: string;
  /** Player age. */
  a: number | null;
  /** Current club or Free Agent. */
  cl: string;
  /** Verdict tier label (e.g. "Priority", "Strong Fit"). */
  t: string;
  /** Best In-Possession role label. */
  r: string;
  /** Role fit percentage (0-100). */
  f: number | null;
  /** Transfer fee / deal label. */
  fe: string;
  /** Contract expiry / status label. */
  co: string;
}

export interface ShareV2ShortlistPayload {
  v: 2;
  mode: 'shortlist';
  club: string;
  saveDate: string;
  created: string;
  /** Shortlist name. */
  name: string;
  /** Optional shortlist description. */
  desc?: string;
  /** Optional original target count when trimmed below total. */
  total?: number;
  /** Validated currency symbol. */
  currency?: CurrencySymbol;
  /** Visible-only recruitment targets (maximum 15). */
  targets: ShareShortlistTarget[];
  demo?: boolean;
}

export type SharePayload =
  ShareSummary | ShareV2ClubPayload | ShareV2TacticsPayload | ShareV2ShortlistPayload;

export interface ShareEncodeResult<T extends SharePayload = SharePayload> {
  token: string | null;
  length: number;
  maxLength: number;
  trimmed: boolean;
  trimReasons: string[];
  payload: T;
}

const SHARE_VERSION = 1;
export const SHARE_VERSION_V2 = 2;
export const SHARE_MAX_TACTIC_SLOTS = 11;
export const SHARE_MAX_SHORTLIST_TARGETS = 15;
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

const SAFE_TEXT_BOUNDARY_RE = /[\s/,;:|·\-–—+]/;
const SAFE_TEXT_TRAILING_SEPARATORS_RE = /[\s/,;:|·\-–—+]+$/;

export function safeText(value: unknown, max: number): string {
  if (typeof value !== 'string' || max <= 0) return '';
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= max) return normalized;

  let candidate = normalized.slice(0, max);

  const openParenIndices: number[] = [];
  for (let i = 0; i < candidate.length; i += 1) {
    const ch = candidate[i];
    if (ch === '(') openParenIndices.push(i);
    else if (ch === ')' && openParenIndices.length > 0) openParenIndices.pop();
  }

  let trimmedAtParen = false;
  if (openParenIndices.length > 0) {
    const beforeParen = candidate.slice(0, openParenIndices[0]);
    if (beforeParen.trim().length > 0) {
      candidate = beforeParen;
      trimmedAtParen = true;
    }
  }

  if (!trimmedAtParen) {
    const nextChar = normalized[max];
    const lastChar = candidate[candidate.length - 1];
    if (
      !SAFE_TEXT_BOUNDARY_RE.test(nextChar ?? '') &&
      !SAFE_TEXT_BOUNDARY_RE.test(lastChar ?? '')
    ) {
      let lastBoundary = -1;
      for (let i = candidate.length - 1; i >= 0; i -= 1) {
        if (SAFE_TEXT_BOUNDARY_RE.test(candidate[i])) {
          lastBoundary = i;
          break;
        }
      }
      if (lastBoundary > 0) {
        candidate = candidate.slice(0, lastBoundary);
      }
    }
  }

  const stripped = candidate.replace(SAFE_TEXT_TRAILING_SEPARATORS_RE, '').trim();
  return stripped || normalized.slice(0, max).trim();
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
  isDemoMode?: boolean;
  isFastSync?: boolean;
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
      p: safeText(player.position, 16),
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
            p: safeText(item.p, 16),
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
export function describeShareSummary(summary: ShareSummary | ShareV2ClubPayload): string[] {
  const lines = [
    `Club name and save date (${summary.club}${summary.saveDate ? `, ${summary.saveDate}` : ''})`,
    `Squad and staff counts (${summary.squad} players, ${summary.staff} staff)`,
  ];
  if ('demo' in summary && summary.demo === true) {
    lines.push('Demo Mode sample club label (bundled sample data, not a personal save)');
  }
  if ('fastSync' in summary && summary.fastSync === true) {
    lines.push(
      'Fast Sync partial-save label (match history and player season stats await a Full Sync)',
    );
  }
  const hasFinancialMetrics =
    summary.wageBillPw !== null ||
    summary.wageBudgetPw !== null ||
    summary.balance !== null ||
    summary.runway.trim().length > 0;
  if (hasFinancialMetrics) {
    lines.push('Wage bill, wage budget, balance and runway');
  }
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

function clampPct(value: unknown): number | null {
  const n = safeNumber(value);
  if (n === null) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function clampStarRating(value: unknown): number | null {
  const n = safeNumber(value);
  if (n === null || n <= 0) return null;
  const clamped = Math.max(1, Math.min(5, n));
  return Math.round(clamped * 10) / 10;
}

function clampAge(value: unknown): number | null {
  const n = safeNumber(value);
  if (n === null) return null;
  const rounded = Math.round(n);
  if (rounded < 14 || rounded > 55) return null;
  return rounded;
}

function sanitizeInstructionList(values: unknown, maxItems = 8, maxLen = 28): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    const text = safeText(item, maxLen);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeShareInstructions(
  raw:
    | {
        inPossession?: unknown;
        inTransition?: unknown;
        outOfPossession?: unknown;
        ip?: unknown;
        tr?: unknown;
        oop?: unknown;
      }
    | null
    | undefined,
  maxPerPhase = 8,
  maxLen = 28,
): ShareTacticInstructions | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const ip = sanitizeInstructionList(raw.ip ?? raw.inPossession, maxPerPhase, maxLen);
  const tr = sanitizeInstructionList(raw.tr ?? raw.inTransition, maxPerPhase, maxLen);
  const oop = sanitizeInstructionList(raw.oop ?? raw.outOfPossession, maxPerPhase, maxLen);
  if (ip.length === 0 && tr.length === 0 && oop.length === 0) return undefined;
  return {
    ...(ip.length > 0 ? { ip } : {}),
    ...(tr.length > 0 ? { tr } : {}),
    ...(oop.length > 0 ? { oop } : {}),
  };
}

export function buildClubSharePayloadV2(context: ShareSummarySources): ShareV2ClubPayload {
  const v1 = buildShareSummary(context);
  return {
    v: SHARE_VERSION_V2,
    mode: 'club',
    club: v1.club,
    saveDate: v1.saveDate,
    squad: v1.squad,
    staff: v1.staff,
    wageBillPw: v1.wageBillPw,
    wageBudgetPw: v1.wageBudgetPw,
    balance: v1.balance,
    runway: v1.runway,
    top: v1.top,
    ...(v1.currency ? { currency: v1.currency } : {}),
    ...(v1.currencySymbol ? { currencySymbol: v1.currencySymbol } : {}),
    ...(v1.tactic ? { tactic: v1.tactic } : {}),
    ...(context.isDemoMode ? { demo: true } : {}),
    ...(context.isFastSync ? { fastSync: true } : {}),
    created: v1.created,
  };
}

export interface TacticsShareSlotInput {
  slotId: string;
  label: string;
  playerName: string;
  ipRole: string;
  oopRole: string;
  ipFitPct?: number | null;
  oopFitPct?: number | null;
  combinedFitPct: number | null;
  abilityStars: number | null;
}

export interface TacticsShareSources {
  clubName: string;
  saveDate: string;
  formation: string;
  presetName?: string;
  mentality?: string;
  restDefenseStructure?: string;
  restDefenseScore?: number | null;
  avgFitPct?: number | null;
  teamInstructions?: {
    inPossession?: readonly string[];
    inTransition?: readonly string[];
    outOfPossession?: readonly string[];
  } | null;
  slots: ReadonlyArray<TacticsShareSlotInput>;
  isDemoMode?: boolean;
  generatedAt?: Date;
}

export function buildTacticsSharePayload(sources: TacticsShareSources): ShareV2TacticsPayload {
  const generated = sources.generatedAt ?? new Date();
  const f = safeText(sources.formation, 28) || '4-3-3 DM Wide';
  const p = safeText(sources.presetName, 24);
  const m = safeText(sources.mentality, 20);
  const rds = safeText(sources.restDefenseStructure, 48);
  const rd = clampPct(sources.restDefenseScore);
  const af = clampPct(sources.avgFitPct);
  const ti = normalizeShareInstructions(sources.teamInstructions);

  const slots: ShareTacticSlot[] = sources.slots
    .slice(0, SHARE_MAX_TACTIC_SLOTS)
    .map((slot, index) => {
      const id = safeText(slot.slotId, 8) || `S${index + 1}`;
      const l = safeText(slot.label, 8) || id;
      const n = safeText(slot.playerName, 28) || 'Unassigned';
      const ip = safeText(slot.ipRole, 32) || 'Role';
      const oop = safeText(slot.oopRole, 32) || ip;
      const fit = clampPct(slot.combinedFitPct);
      const ipFit = clampPct(slot.ipFitPct);
      const oopFit = clampPct(slot.oopFitPct);
      const s = clampStarRating(slot.abilityStars);
      return {
        id,
        l,
        n,
        ip,
        oop,
        f: fit,
        ...(ipFit !== null ? { if: ipFit } : {}),
        ...(oopFit !== null ? { of: oopFit } : {}),
        s,
      };
    });

  return {
    v: SHARE_VERSION_V2,
    mode: 'tactics',
    club: safeText(sources.clubName, 60) || 'FM27 save',
    saveDate: safeText(sources.saveDate, 40),
    created: generated.toISOString().slice(0, 10),
    f,
    ...(p ? { p } : {}),
    ...(m ? { m } : {}),
    ...(rds ? { rds } : {}),
    rd,
    af,
    ...(ti ? { ti } : {}),
    slots,
    ...(sources.isDemoMode ? { demo: true } : {}),
  };
}

export interface ShortlistShareTargetInput {
  name: string;
  position: string;
  age: number | null;
  currentClub: string;
  tierLabel: string;
  bestIpRole: string;
  ipRoleFitPct: number | null;
  feeLabel: string;
  contractLabel: string;
}

export interface ShortlistShareSources {
  clubName: string;
  saveDate: string;
  shortlistName: string;
  description?: string;
  currency?: CurrencySymbol;
  targets: ReadonlyArray<ShortlistShareTargetInput>;
  isDemoMode?: boolean;
  generatedAt?: Date;
}

export function buildShortlistSharePayload(
  sources: ShortlistShareSources,
): ShareV2ShortlistPayload {
  const generated = sources.generatedAt ?? new Date();
  const totalCount = sources.targets.length;
  const desc = safeText(sources.description, 120);
  const currency = safeCurrencySymbol(sources.currency);

  const targets: ShareShortlistTarget[] = sources.targets
    .slice(0, SHARE_MAX_SHORTLIST_TARGETS)
    .map((item) => ({
      n: safeText(item.name, 28) || 'Unknown',
      p: safeText(item.position, 12) || '--',
      a: clampAge(item.age),
      cl: safeText(item.currentClub, 24) || '--',
      t: safeText(item.tierLabel, 20) || 'Watchlist',
      r: safeText(item.bestIpRole, 28) || '--',
      f: clampPct(item.ipRoleFitPct),
      fe: safeText(item.feeLabel, 20) || '--',
      co: safeText(item.contractLabel, 18) || '--',
    }));

  return {
    v: SHARE_VERSION_V2,
    mode: 'shortlist',
    club: safeText(sources.clubName, 60) || 'FM27 save',
    saveDate: safeText(sources.saveDate, 40),
    created: generated.toISOString().slice(0, 10),
    name: safeText(sources.shortlistName, 40) || 'Recruitment Shortlist',
    ...(desc ? { desc } : {}),
    ...(totalCount > SHARE_MAX_SHORTLIST_TARGETS ? { total: totalCount } : {}),
    ...(currency ? { currency } : {}),
    targets,
    ...(sources.isDemoMode ? { demo: true } : {}),
  };
}

function encodeRawToken(payload: SharePayload): string {
  return toBase64Url(JSON.stringify(payload));
}

function trimTacticsPayloadToBudget(initial: ShareV2TacticsPayload): {
  payload: ShareV2TacticsPayload;
  trimReasons: string[];
} {
  let current: ShareV2TacticsPayload = {
    ...initial,
    slots: initial.slots.map((slot) => ({ ...slot })),
    ...(initial.ti
      ? {
          ti: {
            ...(initial.ti.ip ? { ip: [...initial.ti.ip] } : {}),
            ...(initial.ti.tr ? { tr: [...initial.ti.tr] } : {}),
            ...(initial.ti.oop ? { oop: [...initial.ti.oop] } : {}),
          },
        }
      : {}),
  };
  const trimReasons: string[] = [];

  if (encodeRawToken(current).length <= SHARE_TOKEN_MAX_LENGTH) {
    return { payload: current, trimReasons };
  }

  // Step 1: Drop optional per-phase split fit numbers while retaining combined fit.
  if (current.slots.some((slot) => slot.if !== undefined || slot.of !== undefined)) {
    current = {
      ...current,
      slots: current.slots.map(({ if: _if, of: _of, ...rest }) => rest),
    };
    trimReasons.push('Omitted split IP/OOP fit percentages to keep the URL compact.');
    if (encodeRawToken(current).length <= SHARE_TOKEN_MAX_LENGTH) {
      return { payload: current, trimReasons };
    }
  }

  // Step 2: Trim instruction tags progressively (cap to 3 per phase, then 2, then drop).
  if (current.ti) {
    for (const cap of [3, 2, 1, 0]) {
      if (cap === 0) {
        const { ti: _ti, ...withoutTi } = current;
        current = withoutTi;
        trimReasons.push(
          'Omitted team instruction chips to stay within the 3,000-character limit.',
        );
      } else {
        const nextTi = normalizeShareInstructions(current.ti, cap, 22);
        current = nextTi ? { ...current, ti: nextTi } : { ...current, ti: undefined };
        if (!nextTi) delete current.ti;
        if (encodeRawToken(current).length <= SHARE_TOKEN_MAX_LENGTH) {
          trimReasons.push(
            `Trimmed team instruction chips to ${cap} per phase to fit the 3,000-character URL limit.`,
          );
          return { payload: current, trimReasons };
        }
      }
      if (encodeRawToken(current).length <= SHARE_TOKEN_MAX_LENGTH) {
        return { payload: current, trimReasons };
      }
    }
  }

  // Step 3: Shorten player names and role names deterministically.
  current = {
    ...current,
    slots: current.slots.map((slot) => ({
      ...slot,
      n: safeText(slot.n, 18),
      ip: safeText(slot.ip, 22),
      oop: safeText(slot.oop, 22),
    })),
  };
  trimReasons.push('Shortened long player and role labels to fit the 3,000-character URL limit.');
  return { payload: current, trimReasons };
}

function trimShortlistPayloadToBudget(
  initial: ShareV2ShortlistPayload,
  originalTargetCount?: number,
): { payload: ShareV2ShortlistPayload; trimReasons: string[] } {
  let current: ShareV2ShortlistPayload = {
    ...initial,
    targets: initial.targets.map((target) => ({ ...target })),
  };
  const trimReasons: string[] = [];
  const totalCount = Math.max(
    originalTargetCount ?? initial.total ?? initial.targets.length,
    initial.targets.length,
  );

  if (totalCount > SHARE_MAX_SHORTLIST_TARGETS) {
    trimReasons.push(
      `Showing the first ${SHARE_MAX_SHORTLIST_TARGETS} of ${totalCount} targets (link cap: ${SHARE_MAX_SHORTLIST_TARGETS}).`,
    );
  }

  if (encodeRawToken(current).length <= SHARE_TOKEN_MAX_LENGTH) {
    return { payload: current, trimReasons };
  }

  // Step 1: Shorten or omit optional description.
  if (current.desc) {
    const shorter = safeText(current.desc, 50);
    if (shorter.length < current.desc.length) {
      current = { ...current, desc: shorter };
      if (encodeRawToken(current).length <= SHARE_TOKEN_MAX_LENGTH) {
        trimReasons.push('Shortened the shortlist note to fit the 3,000-character URL limit.');
        return { payload: current, trimReasons };
      }
    }
    const { desc: _desc, ...withoutDesc } = current;
    current = withoutDesc;
    trimReasons.push('Omitted the shortlist note to fit the 3,000-character URL limit.');
    if (encodeRawToken(current).length <= SHARE_TOKEN_MAX_LENGTH) {
      return { payload: current, trimReasons };
    }
  }

  // Step 2: Shorten verbose target labels.
  current = {
    ...current,
    targets: current.targets.map((t) => ({
      ...t,
      n: safeText(t.n, 20),
      cl: safeText(t.cl, 16),
      r: safeText(t.r, 20),
      fe: safeText(t.fe, 14),
      co: safeText(t.co, 12),
    })),
  };
  if (encodeRawToken(current).length <= SHARE_TOKEN_MAX_LENGTH) {
    trimReasons.push('Shortened target club and role labels to fit the 3,000-character URL limit.');
    return { payload: current, trimReasons };
  }

  // Step 3: Drop excess shortlist rows from the end until within budget.
  while (current.targets.length > 1 && encodeRawToken(current).length > SHARE_TOKEN_MAX_LENGTH) {
    current = {
      ...current,
      total: totalCount,
      targets: current.targets.slice(0, -1),
    };
  }
  trimReasons.push(
    `Trimmed shortlist to ${current.targets.length} of ${totalCount} targets to fit the 3,000-character URL limit.`,
  );
  return { payload: current, trimReasons };
}

function trimClubPayloadToBudget(initial: ShareSummary | ShareV2ClubPayload): {
  payload: ShareSummary | ShareV2ClubPayload;
  trimReasons: string[];
} {
  let current = { ...initial, top: [...initial.top] };
  const trimReasons: string[] = [];
  while (current.top.length > 0 && encodeRawToken(current).length > SHARE_TOKEN_MAX_LENGTH) {
    current = { ...current, top: current.top.slice(0, -1) };
  }
  if (current.top.length < initial.top.length) {
    trimReasons.push('Trimmed top-rated players list to fit the 3,000-character URL limit.');
  }
  return { payload: current, trimReasons };
}

/**
 * Encodes any v1 or v2 share payload and deterministically trims optional fields
 * or excess rows so the resulting token stays within `SHARE_TOKEN_MAX_LENGTH`.
 */
export function encodeSharePayloadWithBudget<T extends SharePayload>(
  payload: T,
  originalTargetCount?: number,
): ShareEncodeResult<T> {
  try {
    let finalPayload: SharePayload = payload;
    let trimReasons: string[] = [];

    if (payload.v === SHARE_VERSION_V2 && payload.mode === 'tactics') {
      const res = trimTacticsPayloadToBudget(payload);
      finalPayload = res.payload;
      trimReasons = res.trimReasons;
    } else if (payload.v === SHARE_VERSION_V2 && payload.mode === 'shortlist') {
      const res = trimShortlistPayloadToBudget(payload, originalTargetCount);
      finalPayload = res.payload;
      trimReasons = res.trimReasons;
    } else {
      const res = trimClubPayloadToBudget(payload);
      finalPayload = res.payload;
      trimReasons = res.trimReasons;
    }

    const token = encodeRawToken(finalPayload);
    if (token.length > SHARE_TOKEN_MAX_LENGTH) {
      return {
        token: null,
        length: token.length,
        maxLength: SHARE_TOKEN_MAX_LENGTH,
        trimmed: trimReasons.length > 0,
        trimReasons,
        payload: finalPayload as T,
      };
    }

    return {
      token,
      length: token.length,
      maxLength: SHARE_TOKEN_MAX_LENGTH,
      trimmed: trimReasons.length > 0,
      trimReasons,
      payload: finalPayload as T,
    };
  } catch {
    return {
      token: null,
      length: 0,
      maxLength: SHARE_TOKEN_MAX_LENGTH,
      trimmed: false,
      trimReasons: [],
      payload,
    };
  }
}

function decodeClubFields(raw: Record<string, unknown>, club: string) {
  const top = Array.isArray(raw.top)
    ? raw.top
        .slice(0, 10)
        .map((entry) => {
          const item = (entry ?? {}) as Record<string, unknown>;
          return {
            n: safeText(item.n, 40),
            p: safeText(item.p, 16),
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

function decodeV2Tactics(raw: Record<string, unknown>, club: string): ShareV2TacticsPayload | null {
  const f = safeText(raw.f, 28);
  if (!f) return null;
  if (!Array.isArray(raw.slots)) return null;

  const p = safeText(raw.p, 24);
  const m = safeText(raw.m, 20);
  const rds = safeText(raw.rds, 48);
  const rd = clampPct(raw.rd);
  const af = clampPct(raw.af);
  const ti =
    raw.ti && typeof raw.ti === 'object' && !Array.isArray(raw.ti)
      ? normalizeShareInstructions(raw.ti as Record<string, unknown>)
      : undefined;

  const slots: ShareTacticSlot[] = raw.slots
    .slice(0, SHARE_MAX_TACTIC_SLOTS)
    .map((entry, index): ShareTacticSlot | null => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
      const item = entry as Record<string, unknown>;
      const id = safeText(item.id, 8) || `S${index + 1}`;
      const l = safeText(item.l, 8) || id;
      const n = safeText(item.n, 28);
      if (!n) return null;
      const ip = safeText(item.ip, 32) || 'Role';
      const oop = safeText(item.oop, 32) || ip;
      const fit = clampPct(item.f);
      const ipFit = clampPct(item.if);
      const oopFit = clampPct(item.of);
      const s = clampStarRating(item.s);
      return {
        id,
        l,
        n,
        ip,
        oop,
        f: fit,
        ...(ipFit !== null ? { if: ipFit } : {}),
        ...(oopFit !== null ? { of: oopFit } : {}),
        s,
      };
    })
    .filter((slot): slot is ShareTacticSlot => slot !== null);

  return {
    v: SHARE_VERSION_V2,
    mode: 'tactics',
    club,
    saveDate: safeText(raw.saveDate, 40),
    created: safeText(raw.created, 10),
    f,
    ...(p ? { p } : {}),
    ...(m ? { m } : {}),
    ...(rds ? { rds } : {}),
    rd,
    af,
    ...(ti ? { ti } : {}),
    slots,
    ...(raw.demo === true ? { demo: true } : {}),
  };
}

function decodeV2Shortlist(
  raw: Record<string, unknown>,
  club: string,
): ShareV2ShortlistPayload | null {
  const name = safeText(raw.name, 40);
  if (!name) return null;
  if (!Array.isArray(raw.targets)) return null;

  const desc = safeText(raw.desc, 120);
  const rawTotal = safeNumber(raw.total);
  const total =
    rawTotal !== null && rawTotal > 0
      ? Math.max(1, Math.min(999, Math.round(rawTotal)))
      : undefined;
  const currency = safeCurrencySymbol(raw.currency);

  const targets: ShareShortlistTarget[] = raw.targets
    .slice(0, SHARE_MAX_SHORTLIST_TARGETS)
    .map((entry): ShareShortlistTarget | null => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
      const item = entry as Record<string, unknown>;
      const n = safeText(item.n, 28);
      if (!n) return null;
      return {
        n,
        p: safeText(item.p, 12) || '--',
        a: clampAge(item.a),
        cl: safeText(item.cl, 24) || '--',
        t: safeText(item.t, 20) || 'Watchlist',
        r: safeText(item.r, 28) || '--',
        f: clampPct(item.f),
        fe: safeText(item.fe, 20) || '--',
        co: safeText(item.co, 18) || '--',
      };
    })
    .filter((target): target is ShareShortlistTarget => target !== null);

  return {
    v: SHARE_VERSION_V2,
    mode: 'shortlist',
    club,
    saveDate: safeText(raw.saveDate, 40),
    created: safeText(raw.created, 10),
    name,
    ...(desc ? { desc } : {}),
    ...(total !== undefined ? { total } : {}),
    ...(currency ? { currency } : {}),
    targets,
    ...(raw.demo === true ? { demo: true } : {}),
  };
}

/**
 * Decodes both legacy v1 club links and versioned v2 (`club`, `tactics`, `shortlist`) links.
 * Drops unknown keys (including any raw CA/PA fields) and returns null on malformed tokens.
 */
export function decodeSharePayload(token: string | null | undefined): SharePayload | null {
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
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const raw = parsed as Record<string, unknown>;
  const club = safeText(raw.club, 60);
  if (!club) return null;

  if (raw.v === SHARE_VERSION) {
    return {
      v: SHARE_VERSION,
      ...decodeClubFields(raw, club),
    };
  }

  if (raw.v === SHARE_VERSION_V2) {
    if (raw.mode === 'club') {
      return {
        v: SHARE_VERSION_V2,
        mode: 'club',
        ...decodeClubFields(raw, club),
        ...(raw.demo === true ? { demo: true } : {}),
        ...(raw.fastSync === true ? { fastSync: true } : {}),
      };
    }
    if (raw.mode === 'tactics') {
      return decodeV2Tactics(raw, club);
    }
    if (raw.mode === 'shortlist') {
      return decodeV2Shortlist(raw, club);
    }
  }

  return null;
}

/**
 * Plain-English disclosure checklist describing every field carried by any v1 or v2 link.
 */
export function describeSharePayload(payload: SharePayload): string[] {
  if (payload.v === SHARE_VERSION || payload.mode === 'club') {
    return describeShareSummary(payload);
  }

  if (payload.mode === 'tactics') {
    const headerParts = [
      payload.f,
      payload.p ? `preset ${payload.p}` : null,
      payload.m ? `${payload.m} mentality` : null,
    ].filter(Boolean);
    const tiCount =
      (payload.ti?.ip?.length ?? 0) +
      (payload.ti?.tr?.length ?? 0) +
      (payload.ti?.oop?.length ?? 0);
    const lines = [
      `Club name and save date (${payload.club}${payload.saveDate ? `, ${payload.saveDate}` : ''})`,
      `Tactic shape and setup (${headerParts.join(', ')})`,
      payload.rd !== null
        ? `Rest-Defence stability (${payload.rd}/100${payload.rds ? `, ${payload.rds}` : ''})${payload.af !== null ? ` and Avg XI Fit (${payload.af}%)` : ''}`
        : `Average XI Fit (${payload.af !== null ? `${payload.af}%` : 'not set'})`,
      `All ${payload.slots.length} starting slots with player names, In-Possession & Out-of-Possession roles, role fit %, and 1.0–5.0 star ratings`,
    ];
    if (tiCount > 0) {
      lines.push(`${tiCount} team instruction ${tiCount === 1 ? 'label' : 'labels'} across phases`);
    }
    if (payload.demo === true) {
      lines.push('Demo Mode sample club label (bundled sample data, not a personal save)');
    }
    lines.push(
      'Nothing else: no raw CA/PA, no hidden attributes, no wages, no contracts, no full squad list',
    );
    return lines;
  }

  const lines = [
    `Club name and save date (${payload.club}${payload.saveDate ? `, ${payload.saveDate}` : ''})`,
    `Shortlist "${payload.name}"${payload.desc ? ' and its short note' : ''}`,
    `${payload.targets.length} recruitment ${payload.targets.length === 1 ? 'target' : 'targets'} (position, age, club, verdict, best In-Possession role, role fit %, fee label, and contract status)`,
  ];
  if (payload.demo === true) {
    lines.push('Demo Mode sample club label (bundled sample data, not a personal save)');
  }
  lines.push(
    'Nothing else: no raw CA/PA, no hidden attributes, no wages, no private scouting notes',
  );
  return lines;
}
