/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared calendar date display and compact chart-tick formatters.
 * Kept lightweight (depends only on fmDate) so both startup formatting and
 * lazy chart bundles share one canonical implementation without cycles.
 */

import { parseFmDate } from './fmDate';

const MISSING_DATE_VALUE = '--';
const SHORT_MONTH_STR = 'JanFebMarAprMayJunJulAugSepOctNovDec';

const DATE_PLACEHOLDERS = new Set([
  '',
  '-',
  '--',
  '---',
  '\u2014',
  '\u2013',
  'n/a',
  'na',
  'null',
  'undefined',
  'unknown',
  'fm',
  'none',
  'tbd',
]);

interface ParsedCalendarDate {
  year: number;
  monthIndex: number;
  day: number;
}

function parseCalendarDate(rawDate: string): ParsedCalendarDate | null {
  const parsed = parseFmDate(rawDate, { allowBareYear: false });
  if (!parsed) return null;
  return {
    year: parsed.getUTCFullYear(),
    monthIndex: parsed.getUTCMonth(),
    day: parsed.getUTCDate(),
  };
}

/**
 * Formats calendar dates (`DD/MM/YYYY`, `DD-MM-YYYY`, ISO `YYYY-MM-DD`, ISO
 * timestamps, and text dates like `15 Feb 2027`) into canonical ISO `YYYY-MM-DD`.
 * Returns `'--'` for empty/placeholder tokens, and passes through non-date
 * strings (e.g. `End of season`), bare years (`2026`), and invalid calendar
 * dates (`2026-02-31`) unchanged without rolling dates over.
 */
export function formatDisplayDate(raw?: string | null): string {
  if (raw === null || raw === undefined) return MISSING_DATE_VALUE;
  const trimmed = String(raw).trim();
  if (DATE_PLACEHOLDERS.has(trimmed.toLowerCase())) return MISSING_DATE_VALUE;

  const parsed = parseCalendarDate(trimmed);
  if (!parsed) return trimmed;

  const yyyy = String(parsed.year).padStart(4, '0');
  const mm = String(parsed.monthIndex + 1).padStart(2, '0');
  const dd = String(parsed.day).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Returns true when a sequence of chart dates spans more than one calendar year.
 */
export function doesDateRangeSpanYears(dates: readonly string[]): boolean {
  let firstYear: number | null = null;
  for (const raw of dates) {
    const parsed = parseCalendarDate(raw);
    if (!parsed) continue;
    if (firstYear === null) firstYear = parsed.year;
    else if (parsed.year !== firstYear) return true;
  }
  return false;
}

/**
 * Formats ISO `YYYY-MM-DD` (or `DD/MM/YYYY` / text date) strings into compact
 * `DD MMM` chart ticks such as `19 Oct` or `01 Nov`, appending `'YY`
 * (e.g. `19 Oct '26`) when `includeYear` is true.
 */
export function formatShortChartDate(rawDate: string, includeYear = false): string {
  const trimmed = (rawDate || '').trim();
  const parsed = parseCalendarDate(trimmed);
  if (!parsed) return trimmed;
  const dd = String(parsed.day).padStart(2, '0');
  const mmm = SHORT_MONTH_STR.slice(parsed.monthIndex * 3, parsed.monthIndex * 3 + 3);
  return includeYear ? `${dd} ${mmm} '${String(parsed.year).slice(-2)}` : `${dd} ${mmm}`;
}
