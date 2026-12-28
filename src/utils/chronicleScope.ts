/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-IndexedDB leaf helper for Save Chronicle club-scope normalization.
 * Mirrors `normalizeChronicleClubScope` in `src/services/saveCache.ts` so UI
 * components and pure selectors never pull IndexedDB save-cache chunks.
 */

export function normalizeChronicleClubScope(clubName: string): string {
  const cleaned = clubName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'default_club';
}
