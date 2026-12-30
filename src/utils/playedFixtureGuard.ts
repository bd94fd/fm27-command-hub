/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Canonical pure type guard for played domestic division fixtures.
 * Rejects unplayed entries, non-finite or negative goal sentinels (e.g. `-1`),
 * invalid club UIDs, and self-matches while preserving `0-0` and shutout
 * scorelines.
 */

import type { DivisionFixture } from '../types/fmSave';
import { normalizeClubUid } from './clubKey';

export type ValidPlayedFixture = DivisionFixture & {
  readonly played: true;
  readonly homeGoals: number;
  readonly awayGoals: number;
};

/**
 * Returns true when `fx` is a played division fixture with finite non-negative
 * home and away goal counts between two distinct valid club UIDs.
 */
export function isValidPlayedFixture(fx: DivisionFixture): fx is ValidPlayedFixture {
  if (fx.played !== true) return false;
  if (typeof fx.homeGoals !== 'number' || !Number.isFinite(fx.homeGoals) || fx.homeGoals < 0) {
    return false;
  }
  if (typeof fx.awayGoals !== 'number' || !Number.isFinite(fx.awayGoals) || fx.awayGoals < 0) {
    return false;
  }
  const homeUid = normalizeClubUid(fx.homeClubUid);
  const awayUid = normalizeClubUid(fx.awayClubUid);
  return homeUid !== null && awayUid !== null && homeUid !== awayUid;
}
