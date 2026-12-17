import type { PlayerRecord } from '../../types/fm27';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatCompactMoney,
  formatCompactWeeklyWage,
  formatExactWeeklyWage,
  type CurrencySymbol,
} from '../../utils/formatting';

export type ScatterMetricFormatKind =
  'attribute' | 'per90' | 'percent' | 'age' | 'wagePw' | 'marketValue' | 'rating' | 'stars';

export interface ScatterAxisBounds {
  min: number;
  max: number;
  ticks: number[];
}

export interface DynamicScatterScale {
  metric: 'marketValue' | 'wagePw';
  metricLabel: string;
  minY: number;
  maxY: number;
  ticks: number[];
  formatTick: (value: number) => string;
}

export function formatDynamicCurrency(
  value: number,
  metric: 'marketValue' | 'wagePw',
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  const safe = Math.max(0, Math.round(value));
  if (metric === 'wagePw') {
    return safe > 0
      ? formatCompactWeeklyWage(safe, currencySymbol)
      : formatExactWeeklyWage(0, currencySymbol);
  }
  return formatCompactMoney(safe, currencySymbol);
}

export function formatScatterMetricValue(
  formatKind: ScatterMetricFormatKind,
  value: number,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  if (!Number.isFinite(value)) return MISSING_VALUE;
  switch (formatKind) {
    case 'age':
      return value > 0 ? `${Math.round(value)}y` : MISSING_VALUE;
    case 'wagePw':
      return value > 0 ? formatDynamicCurrency(value, 'wagePw', currencySymbol) : MISSING_VALUE;
    case 'marketValue':
      return value > 0
        ? formatDynamicCurrency(value, 'marketValue', currencySymbol)
        : MISSING_VALUE;
    case 'rating':
      return value > 0 ? value.toFixed(2) : MISSING_VALUE;
    case 'stars':
      return `${value.toFixed(1)}★`;
    case 'percent':
      return `${Math.round(value)}%`;
    case 'attribute':
      return `${Math.round(value)}`;
    case 'per90':
      return value.toFixed(2);
  }
}

export function computeScatterAxisBounds(
  formatKind: ScatterMetricFormatKind,
  values: readonly number[],
): ScatterAxisBounds {
  const finiteValues = values.filter((v) => Number.isFinite(v));

  if (formatKind === 'attribute') {
    const rawMin = finiteValues.length > 0 ? Math.min(...finiteValues) : 6;
    const min = Math.max(1, Math.min(6, Math.floor(rawMin / 2) * 2));
    const max = 20;
    return {
      min,
      max,
      ticks: [min, Math.round((min + max) / 2), max],
    };
  }

  if (formatKind === 'age') {
    const min = Math.min(17, ...(finiteValues.length > 0 ? finiteValues : [17]));
    const max = Math.max(35, ...(finiteValues.length > 0 ? finiteValues : [35]));
    return {
      min,
      max,
      ticks: [min, Math.round((min + max) / 2), max],
    };
  }

  if (formatKind === 'rating') {
    const positive = finiteValues.filter((v) => v > 0);
    const min =
      positive.length > 0 ? Math.min(5.8, Math.floor(Math.min(...positive) * 5) / 5) : 5.8;
    const max = positive.length > 0 ? Math.max(8.2, Math.ceil(Math.max(...positive) * 5) / 5) : 8.2;
    return {
      min,
      max,
      ticks: [min, Number(((min + max) / 2).toFixed(2)), max],
    };
  }

  if (formatKind === 'stars') {
    return {
      min: 1,
      max: 5,
      ticks: [1, 3, 5],
    };
  }

  if (formatKind === 'percent') {
    return {
      min: 0,
      max: 100,
      ticks: [0, 50, 100],
    };
  }

  if (formatKind === 'wagePw' || formatKind === 'marketValue') {
    const positive = finiteValues.filter((v) => v > 0);
    const rawMax =
      positive.length > 0 ? Math.max(...positive) : formatKind === 'wagePw' ? 500 : 100_000;
    const maxWithHeadroom = Math.max(10, Math.ceil(rawMax * 1.1));
    const mag = Math.pow(10, Math.max(0, Math.floor(Math.log10(maxWithHeadroom)) - 1));
    const cleanMax = Math.ceil(maxWithHeadroom / mag) * mag;
    return {
      min: 0,
      max: cleanMax,
      ticks: [0, Math.round(cleanMax * 0.5), cleanMax],
    };
  }

  // per90
  const rawMax = finiteValues.length > 0 ? Math.max(0.4, ...finiteValues) : 1;
  const max = Number((rawMax * 1.15).toFixed(2));
  return {
    min: 0,
    max,
    ticks: [0, Number((max / 2).toFixed(2)), max],
  };
}

/**
 * Pure dynamic tier-agnostic Y-axis scale for the Age vs Valuation/Wage scatter plot.
 * Uses marketValue when at least 2 players carry non-zero valuations, otherwise
 * falls back cleanly to weekly wage (wagePw) with 10% headroom above the squad peak.
 * ZERO hardcoded €40M / €100M floors.
 */
export function computeDynamicScatterScale(
  players: PlayerRecord[],
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): DynamicScatterScale {
  const validMarketValues = players
    .map((p) => (typeof p.marketValue === 'number' && p.marketValue > 0 ? p.marketValue : 0))
    .filter((v) => v > 0);

  const metric: 'marketValue' | 'wagePw' = validMarketValues.length >= 2 ? 'marketValue' : 'wagePw';

  const values = players
    .map((p) =>
      metric === 'marketValue'
        ? typeof p.marketValue === 'number' && p.marketValue > 0
          ? p.marketValue
          : 0
        : Math.max(0, Number(p.wagePw) || 0),
    )
    .filter((v) => v > 0);

  const rawMax = values.length > 0 ? Math.max(...values) : metric === 'wagePw' ? 500 : 100_000;
  const maxWithHeadroom = Math.max(10, Math.ceil(rawMax * 1.1));

  // Round ceiling to a clean human step scaled to the magnitude
  const mag = Math.pow(10, Math.max(0, Math.floor(Math.log10(maxWithHeadroom)) - 1));
  const cleanMax = Math.ceil(maxWithHeadroom / mag) * mag;

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(cleanMax * f));

  return {
    metric,
    metricLabel: metric === 'marketValue' ? 'Market Valuation' : 'Weekly Wage',
    minY: 0,
    maxY: cleanMax,
    ticks,
    formatTick: (v: number) => formatDynamicCurrency(v, metric, currencySymbol),
  };
}
