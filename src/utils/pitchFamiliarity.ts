/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';
import { normalizeCanonicalPositionCode, parseFmPositions } from './fmPositionParser';

export const PITCH_ROWS: Array<Array<{ code: string; label: string }>> = [
  [{ code: 'ST', label: 'ST' }],
  [
    { code: 'AML', label: 'AML' },
    { code: 'AMC', label: 'AMC' },
    { code: 'AMR', label: 'AMR' },
  ],
  [
    { code: 'ML', label: 'ML' },
    { code: 'MC', label: 'MC' },
    { code: 'MR', label: 'MR' },
  ],
  [
    { code: 'WBL', label: 'WBL' },
    { code: 'DM', label: 'DM' },
    { code: 'WBR', label: 'WBR' },
  ],
  [
    { code: 'DL', label: 'DL' },
    { code: 'DC', label: 'DC' },
    { code: 'DR', label: 'DR' },
  ],
  [{ code: 'GK', label: 'GK' }],
];

function isAllOneSentinelMap(ratings: Record<string, number>): boolean {
  let hasFinite = false;
  for (const key in ratings) {
    if (!Object.hasOwn(ratings, key)) continue;
    const value = ratings[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      hasFinite = true;
      if (value !== 1) return false;
    }
  }
  return hasFinite;
}

/**
 * Familiarity for one pitch slot, 1–20. Explicit position ratings win; when the
 * save carries none (or only an unpopulated all-1 sentinel map), the player's
 * listed positions are used as a fallback.
 */
export function getPositionScore(
  player: Pick<PlayerRecord, 'position' | 'positionRatings'>,
  code: string,
): number {
  const ratings = player.positionRatings;
  if (ratings && !isAllOneSentinelMap(ratings)) {
    const direct = ratings[code];
    if (typeof direct === 'number' && Number.isFinite(direct)) {
      return direct;
    }
    const upper = code.toUpperCase();
    if (upper === 'ST' && typeof ratings['STC'] === 'number' && Number.isFinite(ratings['STC'])) {
      return ratings['STC'];
    }
    if (upper === 'STC' && typeof ratings['ST'] === 'number' && Number.isFinite(ratings['ST'])) {
      return ratings['ST'];
    }
    const matchedKey = Object.keys(ratings).find(
      (k) =>
        k.toUpperCase() === upper && typeof ratings[k] === 'number' && Number.isFinite(ratings[k]),
    );
    if (matchedKey) {
      return ratings[matchedKey];
    }
  }
  const targetCode = normalizeCanonicalPositionCode(code);
  if (!targetCode) return 1;
  const parsed = parseFmPositions(player.position);
  if (!parsed.includes(targetCode)) return 1;
  return targetCode === 'GK' || targetCode === 'DC' ? 19 : 18;
}
