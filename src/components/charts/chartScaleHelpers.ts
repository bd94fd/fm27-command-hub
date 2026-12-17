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

const SHORT_MONTH_STR = 'JanFebMarAprMayJunJulAugSepOctNovDec';

interface ParsedChartCalendarDate {
  year: number;
  monthIndex: number;
  day: number;
}

function parseChartCalendarDate(rawDate: string): ParsedChartCalendarDate | null {
  const trimmed = (rawDate || '').trim();
  if (!trimmed) return null;

  const iso = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/);
  const dmy = iso ? null : trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (!iso && !dmy) return null;

  const year = Number(iso ? iso[1] : dmy![3]);
  const monthIndex = Number(iso ? iso[2] : dmy![2]) - 1;
  const day = Number(iso ? iso[3] : dmy![1]);
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;

  const check = new Date(Date.UTC(year, monthIndex, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== monthIndex ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, monthIndex, day };
}

/**
 * Returns true when a sequence of chart dates spans more than one calendar year.
 */
export function doesDateRangeSpanYears(dates: readonly string[]): boolean {
  let firstYear: number | null = null;
  for (const raw of dates) {
    const parsed = parseChartCalendarDate(raw);
    if (!parsed) continue;
    if (firstYear === null) firstYear = parsed.year;
    else if (parsed.year !== firstYear) return true;
  }
  return false;
}

/**
 * Formats ISO `YYYY-MM-DD` (or `DD/MM/YYYY`) strings into compact `DD MMM` chart ticks
 * such as `19 Oct` or `01 Nov`, appending `'YY` (e.g. `19 Oct '26`) when `includeYear` is true.
 */
export function formatShortChartDate(rawDate: string, includeYear = false): string {
  const trimmed = (rawDate || '').trim();
  const parsed = parseChartCalendarDate(trimmed);
  if (!parsed) return trimmed;
  const dd = String(parsed.day).padStart(2, '0');
  const mmm = SHORT_MONTH_STR.slice(parsed.monthIndex * 3, parsed.monthIndex * 3 + 3);
  return includeYear ? `${dd} ${mmm} '${String(parsed.year).slice(-2)}` : `${dd} ${mmm}`;
}

export interface RadialSpokeLabelOptions {
  cx: number;
  cy: number;
  radius: number;
  angle: number;
  /** Horizontal clearance outside the outer ring (default 14). */
  offsetX?: number;
  /** Vertical clearance outside the outer ring (default 20). */
  offsetY?: number;
  /** Center-to-center vertical distance between stacked label and value rows (default 16, floor 15). */
  lineGap?: number;
  /** Whether a second value row is stacked beneath the spoke label (default true). */
  stacked?: boolean;
}

export interface RadialSpokeLabelLayout {
  x: number;
  y: number;
  labelY: number;
  valueY: number;
  textAnchor: 'start' | 'middle' | 'end';
}

/**
 * Computes non-overlapping spoke label coordinates around a 1:1 radial chart.
 * Enforces at least 15px vertical separation between stacked label and value rows
 * and chooses angle-aware horizontal anchoring (`start`, `middle`, or `end`).
 */
export function computeRadialSpokeLabelLayout({
  cx,
  cy,
  radius,
  angle,
  offsetX = 14,
  offsetY = 20,
  lineGap = 16,
  stacked = true,
}: RadialSpokeLabelOptions): RadialSpokeLabelLayout {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = cx + (radius + offsetX) * cos;
  const y = cy + (radius + offsetY) * sin;
  const textAnchor: 'start' | 'middle' | 'end' =
    cos > 0.2 ? 'start' : cos < -0.2 ? 'end' : 'middle';

  if (!stacked) {
    return { x, y, labelY: y, valueY: y, textAnchor };
  }

  const safeGap = Math.max(15, lineGap);
  const halfGap = safeGap / 2;
  return {
    x,
    y,
    labelY: y - halfGap,
    valueY: y + halfGap,
    textAnchor,
  };
}

export function buildRadialWedgePath(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number,
): string {
  const x1 = cx + r * Math.cos(startAngle);
  const y1 = cy + r * Math.sin(startAngle);
  const x2 = cx + r * Math.cos(endAngle);
  const y2 = cy + r * Math.sin(endAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${cx.toFixed(1)} ${cy.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(1)} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
}
