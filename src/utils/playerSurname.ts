/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared player surname extraction utility with the unified 21-particle
 * European/Latin surname prefix set. Kept zero-dependency so it lives in
 * `hub-shared-core` without adding chunk edges.
 */

export const SURNAME_PARTICLES: ReadonlySet<string> = new Set([
  'al',
  'da',
  'das',
  'de',
  'del',
  'della',
  'den',
  'der',
  'di',
  'dos',
  'du',
  'el',
  'la',
  'le',
  'san',
  'st',
  'st.',
  'ten',
  'ter',
  'van',
  'von',
]);

interface FormatPlayerSurnameOptions {
  /** Fallback returned when `fullName` is empty or whitespace-only. Defaults to `''`. */
  emptyFallback?: string;
  /** Optional maximum combined length for `<particle> <surname>` before falling back to `<surname>`. */
  maxCombinedLength?: number;
}

/**
 * Extracts a compact display surname while preserving common nobiliary and
 * compound surname particles (e.g. `Virgil van Dijk` -> `van Dijk`,
 * `Rafael dos Santos` -> `dos Santos`).
 */
export function formatPlayerSurname(
  fullName: string,
  options: FormatPlayerSurnameOptions = {},
): string {
  const cleaned = (fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return options.emptyFallback ?? '';
  const parts = cleaned.split(' ');
  if (parts.length === 1) return parts[0];

  const last = parts[parts.length - 1];
  const prev = parts[parts.length - 2];
  if (prev && SURNAME_PARTICLES.has(prev.toLowerCase())) {
    const combined = `${prev} ${last}`;
    if (options.maxCombinedLength === undefined || combined.length <= options.maxCombinedLength) {
      return combined;
    }
  }
  return last;
}
