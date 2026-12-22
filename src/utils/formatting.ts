/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical currency, weekly wage, valuation cap, and missing-value formatting
 * module shared across Hub, Squad, Tactics, Transfers, Staff, and Player Detail.
 * Kept lightweight (depends only on displayValue + moneyFormat) so initial
 * bundle load stays within budget.
 */

import { formatDisplayDate, formatShortChartDate } from './dateFormat';
import { MISSING_VALUE, isPlaceholderValue } from './displayValue';
import { formatClubMoney, formatSignedClubMoney, formatWeeklyAmount } from './moneyFormat';

export {
  MISSING_VALUE,
  isPlaceholderValue,
  formatClubMoney,
  formatSignedClubMoney,
  formatWeeklyAmount,
  formatDisplayDate,
  formatShortChartDate,
};

export type CurrencySymbol = '£' | '€' | '$';

export const DEFAULT_CURRENCY_SYMBOL: CurrencySymbol = '£';
export const CAPPED_MARKET_VALUE_MILLIONS = 300;

/**
 * Resolves one save-scoped currency symbol from hydrated balance/wage labels
 * or explicit currency inputs, defaulting to GBP (£) when none is detected.
 */
export function resolveCurrencySymbol(
  ...candidates: Array<string | null | undefined>
): CurrencySymbol {
  for (const raw of candidates) {
    if (!raw) continue;
    const text = String(raw);
    if (text.includes('€') || /\bEUR\b/i.test(text)) return '€';
    if (text.includes('£') || /\bGBP\b/i.test(text)) return '£';
    if (text.includes('$') || /\bUSD\b/i.test(text)) return '$';
  }
  return DEFAULT_CURRENCY_SYMBOL;
}

/** ISO currency code matching a resolved CurrencySymbol. */
export function getCurrencyCode(
  symbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): 'GBP' | 'EUR' | 'USD' {
  if (symbol === '€') return 'EUR';
  if (symbol === '$') return 'USD';
  return 'GBP';
}

/** Compact currency pill label, e.g. `EUR €`, `GBP £`, `USD $`. */
export function formatCurrencyBadge(symbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL): string {
  return `${getCurrencyCode(symbol)} ${symbol}`;
}

/** Compact currency formatter (`£1.55M`, `-€749K`, `£450`, or `MISSING_VALUE`). */
export const formatCompactMoney = formatClubMoney;

/**
 * Non-negative compact currency formatter for market valuations and fees.
 * Returns `MISSING_VALUE` for negative, null, undefined, or non-finite inputs.
 */
export function formatCompactCurrency(
  value?: number | null,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return MISSING_VALUE;
  }
  return formatClubMoney(value, currencySymbol);
}

/** Exact rounded currency amount (`£12,400`, `€0`, `-£500`, or `MISSING_VALUE`). */
export function formatExactMoney(
  amount: number | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return MISSING_VALUE;
  }
  const abs = Math.round(Math.abs(amount));
  const formatted = `${currencySymbol}${abs.toLocaleString()}`;
  return amount < 0 && abs > 0 ? `-${formatted}` : formatted;
}

/** Exact annual currency amount (`£520,000/yr`, or `MISSING_VALUE`). */
export function formatAnnualMoney(
  amount: number | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return MISSING_VALUE;
  }
  return `${formatExactMoney(amount, currencySymbol)}/yr`;
}

/** Exact monthly currency amount (`£40,000/mo`, `-€12,500/mo`, or `MISSING_VALUE`). */
export function formatMonthlyMoney(
  amount: number | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return MISSING_VALUE;
  }
  return `${formatExactMoney(amount, currencySymbol)}/mo`;
}

/**
 * Compact weekly wage formatter (`£1.36M/wk`, `£10.3K/wk`, `€4.50K/wk`, `£450/wk`).
 * Returns `MISSING_VALUE` when the wage is missing, zero, or invalid.
 */
export function formatCompactWeeklyWage(
  wagePw?: number | null,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  if (typeof wagePw !== 'number' || !Number.isFinite(wagePw) || wagePw <= 0) {
    return MISSING_VALUE;
  }
  if (wagePw >= 1_000_000) {
    return `${currencySymbol}${(wagePw / 1_000_000).toFixed(2)}M/wk`;
  }
  if (wagePw >= 1000) {
    return `${currencySymbol}${(wagePw / 1000).toFixed(wagePw >= 10_000 ? 1 : 2)}K/wk`;
  }
  return `${currencySymbol}${Math.round(wagePw)}/wk`;
}

/** Canonical alias for compact weekly wage formatting. */
export const formatWeeklyWage = formatCompactWeeklyWage;

/**
 * Zero-safe compact weekly wage formatter (`£3.25M/wk`, `£656.0K/wk`, `£0/wk`).
 * Returns `${currencySymbol}0/wk` for explicit zero totals and `MISSING_VALUE` for
 * null, undefined, non-finite, or negative inputs.
 */
export function formatCompactWeeklyWageOrZero(
  wagePw?: number | null,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  if (typeof wagePw !== 'number' || !Number.isFinite(wagePw) || wagePw < 0) {
    return MISSING_VALUE;
  }
  if (wagePw === 0) {
    return `${currencySymbol}0/wk`;
  }
  return formatCompactWeeklyWage(wagePw, currencySymbol);
}

/**
 * Exact weekly wage formatter (`£1,234/wk`, `€0/wk`, or `MISSING_VALUE`).
 * Preserves explicit zero for aggregate savings/totals where `0` is meaningful.
 */
export function formatExactWeeklyWage(
  amount: number | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  return formatWeeklyAmount(amount, currencySymbol);
}

/** Signed compact currency delta (`+£12K`, `-€1.20M`, or `MISSING_VALUE`). */
export function formatSignedMoneyDelta(
  amount: number | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  return formatSignedClubMoney(amount, currencySymbol);
}

/** Signed weekly wage delta (`+£1,200/wk`, `-€450/wk`, `£0/wk`, or `MISSING_VALUE`). */
export function formatSignedWeeklyWageDelta(
  amount: number | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
  mode: 'exact' | 'compact' = 'exact',
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return MISSING_VALUE;
  }
  const rounded = Math.round(amount);
  if (rounded === 0) {
    return `${currencySymbol}0/wk`;
  }
  const sign = rounded > 0 ? '+' : '-';
  const abs = Math.abs(rounded);
  if (mode === 'compact') {
    return `${sign}${formatCompactWeeklyWage(abs, currencySymbol)}`;
  }
  return `${sign}${formatExactWeeklyWage(abs, currencySymbol)}`;
}

/**
 * Canonical FM27 capped market valuation label using uppercase `M` and the active currency symbol.
 */
export function formatCappedMarketValueLabel(
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
  variant: 'full' | 'short' | 'tooltip' = 'full',
): string {
  const cap = `${currencySymbol}${CAPPED_MARKET_VALUE_MILLIONS}M`;
  if (variant === 'short') return `${cap} cap`;
  if (variant === 'tooltip') {
    return `Stored at FM27's ${cap} ceiling (Not for sale / placeholder valuation)`;
  }
  return `Not for sale (${cap} cap)`;
}

/**
 * Unified market valuation formatter matching Squad table precision (2 decimals at >=1M)
 * and canonical capped valuation labels across modals, tables, and contract tabs.
 */
export function formatMarketValue(
  value: number | null | undefined,
  options: {
    capped?: boolean;
    currencySymbol?: CurrencySymbol;
    capVariant?: 'full' | 'short';
  } = {},
): string {
  const currencySymbol = options.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  if (options.capped) {
    return formatCappedMarketValueLabel(currencySymbol, options.capVariant ?? 'full');
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return MISSING_VALUE;
  }
  return formatClubMoney(value, currencySymbol);
}

/**
 * Canonical star rating formatter (`3.5★`, `+0.2★`, `-0.4★`, or `MISSING_VALUE`).
 * Uses one decimal place and never exposes raw 1-200 CA/PA values.
 */
export function formatStarRating(
  value: number | null | undefined,
  options: { signed?: boolean } = {},
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return MISSING_VALUE;
  }
  const rounded = Math.round(value * 10) / 10;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  if (options.signed) {
    if (normalized === 0) return '0.0★';
    const sign = normalized > 0 ? '+' : '-';
    return `${sign}${Math.abs(normalized).toFixed(1)}★`;
  }
  return `${normalized.toFixed(1)}★`;
}

/** Normalizes any string/numeric value or placeholder token to `MISSING_VALUE`. */
export function formatDisplayValue(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return MISSING_VALUE;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? String(raw) : MISSING_VALUE;
  }
  return isPlaceholderValue(raw) ? MISSING_VALUE : raw.trim();
}
