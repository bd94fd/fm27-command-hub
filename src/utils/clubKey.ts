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

  if (typeof clubUid === 'number' && Number.isFinite(clubUid) && clubUid > 0) {
    return `club-uid:${Math.trunc(clubUid)}`;
  }

  return 'general';
}
