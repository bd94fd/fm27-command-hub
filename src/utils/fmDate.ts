/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const MONTH_INDEX: Readonly<Record<string, number>> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function makeValidatedUtcDate(year: number, monthIndex: number, day: number): Date | null {
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, monthIndex, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== monthIndex ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export interface ParseFmDateOptions {
  /**
   * When true (default), a bare 4-digit year like `"2028"` resolves to 30 June of that year
   * (UTC), matching FM27 contract expiry conventions. Set to `false` when a full calendar date
   * is required (e.g. `saveDate`).
   */
  allowBareYear?: boolean;
}

/**
 * Zero-dependency UTC parser for FM27 save and contract dates.
 * Supports `DD/MM/YYYY`, `DD-MM-YYYY`, ISO `YYYY-MM-DD`, text dates like `15 Feb 2027`
 * or `Feb 15, 2027`, and (optionally) bare years (`2028` -> `2028-06-30` UTC).
 * Returns `null` for missing markers (`--`, `N/A`, `Unknown`, empty) or invalid dates.
 */
export function parseFmDate(raw?: string | null, options: ParseFmDateOptions = {}): Date | null {
  const s = (raw || '').trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === '--' || lower === 'n/a' || lower === 'unknown') return null;

  // UK / European numeric format: DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return makeValidatedUtcDate(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
  }

  // ISO format: YYYY-MM-DD (optionally followed by time suffix)
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/);
  if (iso) {
    return makeValidatedUtcDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }

  // Text date: "15 Feb 2027", "30 Jun 2027", "15th February 2027"
  const dmyText = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]+),?[\s-]+(\d{4})$/);
  if (dmyText) {
    const monthIndex = MONTH_INDEX[dmyText[2].toLowerCase()];
    if (monthIndex === undefined) return null;
    return makeValidatedUtcDate(Number(dmyText[3]), monthIndex, Number(dmyText[1]));
  }

  // Text date: "Feb 15, 2027", "February 15 2027"
  const mdyText = s.match(/^([A-Za-z]+)[\s-]+(\d{1,2})(?:st|nd|rd|th)?,?[\s-]+(\d{4})$/);
  if (mdyText) {
    const monthIndex = MONTH_INDEX[mdyText[1].toLowerCase()];
    if (monthIndex === undefined) return null;
    return makeValidatedUtcDate(Number(mdyText[3]), monthIndex, Number(mdyText[2]));
  }

  if (options.allowBareYear !== false) {
    const yearOnly = s.match(/\b(20\d{2})\b/);
    if (yearOnly) {
      return makeValidatedUtcDate(Number(yearOnly[1]), 5, 30);
    }
  }

  return null;
}
