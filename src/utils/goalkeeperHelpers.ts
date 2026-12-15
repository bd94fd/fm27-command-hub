/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';

/**
 * Returns true when a position string contains GK as a standalone word
 * (case-insensitive, trimmed), e.g. "GK", "GK / SW", "DC, GK".
 */
export function isGoalkeeperPosition(
  position: string | null | undefined
): boolean {
  return /\bGK\b/i.test((position || '').trim());
}

/**
 * Canonical player-level goalkeeper predicate.
 * Checks populated `positionRatings` first (any finite rating > 1; case-insensitive
 * `gk` key >= 15) and falls back to `isGoalkeeperPosition(player.position)` when
 * ratings are missing, empty, or all <= 1.
 */
export function isGoalkeeperPlayer(
  player: Pick<PlayerRecord, 'position' | 'positionRatings'>
): boolean {
  const ratings = player.positionRatings;
  if (ratings) {
    let hasPopulatedRating = false;
    let gkRating: number | null = null;
    for (const [key, value] of Object.entries(ratings)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      if (value > 1) {
        hasPopulatedRating = true;
      }
      if (key.trim().toLowerCase() === 'gk') {
        gkRating = gkRating === null ? value : Math.max(gkRating, value);
      }
    }
    if (hasPopulatedRating) {
      return gkRating !== null && gkRating >= 15;
    }
  }
  return isGoalkeeperPosition(player.position);
}
