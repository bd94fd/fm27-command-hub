/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared pure tactical position parity layer unifying:
 * 1. Lineup-aware blueprint channel/flank inference (back-3 outer CBs, dual AMs
 *    without wingers, and dual sided strikers) while preserving R482 back-4 rules.
 * 2. Canonical goalkeeper classification via `isGoalkeeperPlayer` with optional
 *    precomputed flags for solver hot loops.
 * 3. Legacy striker (`ST`/`STC`) position-rating fallback when populated
 *    `positionRatings` maps omit striker keys.
 */

import type { PlayerRecord } from '../types/fm27';
import {
  normalizeCanonicalPositionCode,
  normalizePositionRatingsMap,
  parseFmPositions,
  type CanonicalFmPositionCode,
} from './fmPositionParser';
import { isGoalkeeperPlayer, isGoalkeeperPosition } from './goalkeeperHelpers';

export type TacticalFlank = 'L' | 'C' | 'R';

const CANONICAL_CODE_TO_POSITION_GROUP: Readonly<Record<CanonicalFmPositionCode, string>> = {
  GK: 'Goalkeeper',
  DC: 'Centre-Back',
  DL: 'Full-Back / Wing-Back',
  DR: 'Full-Back / Wing-Back',
  WBL: 'Full-Back / Wing-Back',
  WBR: 'Full-Back / Wing-Back',
  DM: 'Defensive Midfielder',
  MC: 'Central Midfielder',
  ML: 'Wide Midfielder / Winger',
  MR: 'Wide Midfielder / Winger',
  AMC: 'Attacking Midfielder',
  AML: 'Wide Midfielder / Winger',
  AMR: 'Wide Midfielder / Winger',
  ST: 'Striker',
};

const CANONICAL_CODE_TO_FLANK: Readonly<Record<CanonicalFmPositionCode, TacticalFlank>> = {
  GK: 'C',
  DC: 'C',
  DL: 'L',
  DR: 'R',
  WBL: 'L',
  WBR: 'R',
  DM: 'C',
  MC: 'C',
  ML: 'L',
  MR: 'R',
  AMC: 'C',
  AML: 'L',
  AMR: 'R',
  ST: 'C',
};

const LEFT_SIDED_CENTRAL_CODES = new Set([
  'DCL',
  'LCB',
  'DC (L)',
  'AMCL',
  'LAM',
  'AMC (L)',
  'STL',
  'STCL',
  'ST (L)',
  'STC (L)',
]);

const RIGHT_SIDED_CENTRAL_CODES = new Set([
  'DCR',
  'RCB',
  'DC (R)',
  'AMCR',
  'RAM',
  'AMC (R)',
  'STR',
  'STCR',
  'ST (R)',
  'STC (R)',
]);

function extractCentralSideHint(raw: string): 'L' | 'R' | null {
  const upper = raw.trim().toUpperCase();
  if (LEFT_SIDED_CENTRAL_CODES.has(upper)) return 'L';
  if (RIGHT_SIDED_CENTRAL_CODES.has(upper)) return 'R';
  return null;
}

export function inferBlueprintSlotPositionGroup(pos: string): string {
  const canonical = normalizeCanonicalPositionCode(pos);
  return canonical ? CANONICAL_CODE_TO_POSITION_GROUP[canonical] : 'Central Midfielder';
}

/**
 * Resolves Left/Center/Right flanks for a blueprint starter list using lineup
 * context:
 * - Outer centre-backs (`DCL`/`LCB`, `DCR`/`RCB`) in a back-3 (with a central `DC`)
 *   map to `'L'` and `'R'`, while back-4 paired CBs remain `'C'` (R482).
 * - Dual attacking midfielders (`AMCL`/`LAM`, `AMCR`/`RAM`) in wingerless shapes
 *   (zero `AML`/`AMR`/`ML`/`MR`) map to `'L'` and `'R'`.
 * - Dual sided strikers (`STL`/`STCL`, `STR`/`STCR`) map to `'L'` and `'R'`.
 */
export function inferBlueprintLineupFlanks(positions: readonly string[]): TacticalFlank[] {
  const parsed = positions.map((pos) => {
    const canonical = normalizeCanonicalPositionCode(pos);
    const sideHint = extractCentralSideHint(pos);
    return { canonical, sideHint };
  });

  let dcCount = 0;
  let hasCenterDc = false;
  let hasLeftDc = false;
  let hasRightDc = false;

  let amcCount = 0;
  let hasLeftAmc = false;
  let hasRightAmc = false;
  let hasWideWingerOrMid = false;

  let stCount = 0;
  let hasLeftSt = false;
  let hasRightSt = false;

  for (let i = 0; i < parsed.length; i++) {
    const { canonical, sideHint } = parsed[i];
    if (canonical === 'DC') {
      dcCount += 1;
      if (sideHint === 'L') hasLeftDc = true;
      else if (sideHint === 'R') hasRightDc = true;
      else hasCenterDc = true;
    } else if (canonical === 'AMC') {
      amcCount += 1;
      if (sideHint === 'L') hasLeftAmc = true;
      else if (sideHint === 'R') hasRightAmc = true;
    } else if (
      canonical === 'AML' ||
      canonical === 'AMR' ||
      canonical === 'ML' ||
      canonical === 'MR'
    ) {
      hasWideWingerOrMid = true;
    } else if (canonical === 'ST') {
      stCount += 1;
      if (sideHint === 'L') hasLeftSt = true;
      else if (sideHint === 'R') hasRightSt = true;
    }
  }

  const isBackThree = dcCount === 3 && hasCenterDc && hasLeftDc && hasRightDc;
  const isDualWingerlessAm = amcCount === 2 && hasLeftAmc && hasRightAmc && !hasWideWingerOrMid;
  const isDualSidedStrikers = stCount === 2 && hasLeftSt && hasRightSt;

  return parsed.map(({ canonical, sideHint }) => {
    if (!canonical) return 'C';
    if (canonical === 'DC' && isBackThree && sideHint) {
      return sideHint;
    }
    if (canonical === 'AMC' && isDualWingerlessAm && sideHint) {
      return sideHint;
    }
    if (canonical === 'ST' && isDualSidedStrikers && sideHint) {
      return sideHint;
    }
    return CANONICAL_CODE_TO_FLANK[canonical];
  });
}

/**
 * Canonical goalkeeper predicate with optional precomputed boolean for hot loops.
 * Supports callers that pass only `position` without `positionRatings`.
 */
export function resolveIsGoalkeeperPlayer(
  player: Pick<PlayerRecord, 'position'> & Partial<Pick<PlayerRecord, 'positionRatings'>>,
  precomputedIsGoalkeeper?: boolean,
  indexedRatings?: ReadonlyMap<string, number> | null,
): boolean {
  if (typeof precomputedIsGoalkeeper === 'boolean') {
    return precomputedIsGoalkeeper;
  }
  if (indexedRatings !== undefined) {
    return resolveIsGoalkeeperFromIndexedRatings(player.position, indexedRatings);
  }
  return isGoalkeeperPlayer({
    position: player.position,
    positionRatings: player.positionRatings,
  });
}

/**
 * Fast goalkeeper classification reusing a pre-indexed `normalizePositionRatingsMap`
 * result to avoid scanning `positionRatings` twice in solver hot loops.
 */
export function resolveIsGoalkeeperFromIndexedRatings(
  position: string | null | undefined,
  indexedRatings: ReadonlyMap<string, number> | null,
): boolean {
  if (indexedRatings !== null) {
    const gkRating = indexedRatings.get('GK');
    return typeof gkRating === 'number' && gkRating >= 15;
  }
  return isGoalkeeperPosition(position);
}

/**
 * Resolves a player's normalized position ratings map, applying the legacy
 * striker (`ST`/`STC`) fallback from `position` and `secondaryPositions` when a
 * populated `positionRatings` map omits striker keys altogether.
 *
 * Non-striker positions are never fabricated when `positionRatings` is populated.
 */
export function resolvePlayerPositionRatingsWithLegacyStrikerFallback(
  player: Pick<PlayerRecord, 'position' | 'secondaryPositions' | 'positionRatings'>,
): Record<string, number> {
  const normalized = normalizePositionRatingsMap(player.positionRatings);
  if (normalized) {
    const map: Record<string, number> = Object.fromEntries(normalized);
    if (!('ST' in map) && !('STC' in map)) {
      if (parseFmPositions(player.position).includes('ST')) {
        map['ST'] = 20;
        map['STC'] = 20;
      } else {
        for (const sec of player.secondaryPositions ?? []) {
          if (parseFmPositions(sec).includes('ST')) {
            map['ST'] = 15;
            map['STC'] = 15;
            break;
          }
        }
      }
    }
    return map;
  }

  const map: Record<string, number> = {};
  for (const code of parseFmPositions(player.position)) {
    if (code === 'ST') {
      map['STC'] = 20;
      map['ST'] = 20;
    } else {
      map[code] = 20;
    }
  }
  for (const sec of player.secondaryPositions ?? []) {
    for (const code of parseFmPositions(sec)) {
      if (code === 'ST') {
        if (!('STC' in map)) map['STC'] = 15;
        if (!('ST' in map)) map['ST'] = 15;
      } else if (!(code in map)) {
        map[code] = 15;
      }
    }
  }
  return map;
}
