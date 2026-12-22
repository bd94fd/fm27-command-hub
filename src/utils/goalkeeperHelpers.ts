/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';

/**
 * Returns true when a position string contains GK as a standalone word
 * (case-insensitive, trimmed), e.g. "GK", "GK / SW", "DC, GK".
 */
export function isGoalkeeperPosition(position: string | null | undefined): boolean {
  return /\bGK\b/i.test((position || '').trim());
}

/**
 * Canonical rule for populated FM27 `positionRatings` maps:
 * returns true only when at least one finite numeric rating exceeds `1`.
 * Partially decoded saves emit all-`1` maps which must be treated as unpopulated
 * so tactical engines fall back to `player.position` and `player.secondaryPositions`.
 */
export function hasPopulatedPositionRatings(
  ratings: Record<string, number> | null | undefined,
): boolean {
  if (!ratings) return false;
  for (const key in ratings) {
    if (!Object.prototype.hasOwnProperty.call(ratings, key)) continue;
    const value = ratings[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 1) {
      return true;
    }
  }
  return false;
}

/**
 * Canonical player-level goalkeeper predicate.
 * Checks populated `positionRatings` first (any finite rating > 1; case-insensitive
 * `gk` key >= 15) and falls back to `isGoalkeeperPosition(player.position)` when
 * ratings are missing, empty, or all <= 1.
 */
export function isGoalkeeperPlayer(
  player: Pick<PlayerRecord, 'position' | 'positionRatings'>,
): boolean {
  const ratings = player.positionRatings;
  if (hasPopulatedPositionRatings(ratings) && ratings) {
    let gkRating: number | null = null;
    for (const key in ratings) {
      if (!Object.prototype.hasOwnProperty.call(ratings, key)) continue;
      const value = ratings[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      if (key.trim().toLowerCase() === 'gk') {
        gkRating = gkRating === null ? value : Math.max(gkRating, value);
      }
    }
    return gkRating !== null && gkRating >= 15;
  }
  return isGoalkeeperPosition(player.position);
}
