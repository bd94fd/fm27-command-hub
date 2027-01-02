/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure club-key normalization shared across workspace session context,
 * transfer plans, contract plans, and analyst chat history.
 */

const EMPTY_PLACEHOLDER_CLUBS = new Set([
  '',
  '--',
  'awaiting .fm save',
  'no club loaded',
  'unknown club',
  'unknown',
]);

/**
 * Type guard returning true only for valid positive finite integer club UIDs.
 */
export function isValidClubUid(uid: unknown): uid is number {
  return Number.isInteger(uid) && (uid as number) > 0;
}

/**
 * Normalizes a candidate club UID to a positive finite integer, or `null`
 * when missing, zero, negative, fractional, `NaN`, or `Infinity`.
 */
export function normalizeClubUid(uid: unknown): number | null {
  return isValidClubUid(uid) ? uid : null;
}

/**
 * Normalizes a club name to lowercase space-separated alphanumeric tokens for
 * exact club-name matching across benchmarks and standings tables.
 */
export function normalizeClubName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Resolves a stable, normalized club key for per-club persistence.
 * Uses the normalized club name when available so CSV + .fm imports for the
 * same club share one continuous scope, falling back to clubUid or 'general'.
 */
export function resolveClubKey(clubName?: string | null, clubUid?: number | null): string {
  const trimmedName = (clubName ?? '').trim();
  if (trimmedName && !EMPTY_PLACEHOLDER_CLUBS.has(trimmedName.toLowerCase())) {
    const slug = trimmedName
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (slug) {
      return `club:${slug}`;
    }
  }

  const validClubUid = normalizeClubUid(clubUid);
  if (validClubUid !== null) {
    return `club-uid:${validClubUid}`;
  }

  return 'general';
}
