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

const MAX_POSITION_STRING_RATINGS_CACHE_SIZE = 512;
const POSITION_STRING_RATINGS_CACHE = new Map<string, Readonly<Record<string, number>>>();
const STRIKER_POSITION_CACHE = new Map<string, boolean>();

function setBoundedCacheEntry<V>(cache: Map<string, V>, maxSize: number, key: string, value: V): V {
  if (cache.size >= maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
  return value;
}

function hasStrikerInRawPosition(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const upper = raw.trim().toUpperCase();
  if (!upper) return false;
  const cached = STRIKER_POSITION_CACHE.get(upper);
  if (cached !== undefined) return cached;
  return setBoundedCacheEntry(
    STRIKER_POSITION_CACHE,
    MAX_POSITION_STRING_RATINGS_CACHE_SIZE,
    upper,
    parseFmPositions(upper).includes('ST'),
  );
}

export function normalizePlayerPositionStringKey(
  position: string | null | undefined,
  secondaryPositions?: readonly string[] | null,
): string {
  const main = position ? position.trim().toUpperCase() : '';
  if (!secondaryPositions || secondaryPositions.length === 0) return main;
  let secKey = '';
  for (let i = 0; i < secondaryPositions.length; i++) {
    const raw = secondaryPositions[i];
    if (!raw) continue;
    const upper = raw.trim().toUpperCase();
    if (!upper) continue;
    secKey = secKey ? `${secKey}\u001f${upper}` : upper;
  }
  return secKey ? `${main}\u001e${secKey}` : main;
}

export function hasPopulatedPositionRatings(
  ratings: Record<string, number> | null | undefined,
): boolean {
  if (!ratings) return false;
  for (const k in ratings) {
    if (!Object.hasOwn(ratings, k)) continue;
    const v = ratings[k];
    if (typeof v === 'number' && Number.isFinite(v) && v > 1 && k.trim().length > 0) {
      return true;
    }
  }
  return false;
}

function resolveCachedPositionStringRatings(
  position: string | null | undefined,
  secondaryPositions?: readonly string[] | null,
): Readonly<Record<string, number>> {
  const key = normalizePlayerPositionStringKey(position, secondaryPositions);
  const cached = POSITION_STRING_RATINGS_CACHE.get(key);
  if (cached) return cached;

  const map: Record<string, number> = {};
  for (const code of parseFmPositions(position)) {
    if (code === 'ST') {
      map['STC'] = 20;
      map['ST'] = 20;
    } else {
      map[code] = 20;
    }
  }
  for (const sec of secondaryPositions ?? []) {
    for (const code of parseFmPositions(sec)) {
      if (code === 'ST') {
        if (!('STC' in map)) map['STC'] = 15;
        if (!('ST' in map)) map['ST'] = 15;
      } else if (!(code in map)) {
        map[code] = 15;
      }
    }
  }
  return setBoundedCacheEntry(
    POSITION_STRING_RATINGS_CACHE,
    MAX_POSITION_STRING_RATINGS_CACHE_SIZE,
    key,
    Object.freeze(map),
  );
}

/**
 * Resolves the legacy striker (`ST`/`STC`) fallback rating from raw position
 * strings when a populated `positionRatings` map omits both `ST` and `STC`.
 */
export function resolveLegacyStrikerFallbackRating(
  position: string | null | undefined,
  secondaryPositions?: readonly string[] | null,
): 0 | 15 | 20 {
  if (hasStrikerInRawPosition(position)) return 20;
  if (secondaryPositions) {
    for (let i = 0; i < secondaryPositions.length; i++) {
      if (hasStrikerInRawPosition(secondaryPositions[i])) return 15;
    }
  }
  return 0;
}

/**
 * Internal read-only position-rating resolver with legacy striker (`ST`/`STC`) fallback.
 * Returns a frozen cached object when derived strictly from position strings.
 */
export function resolvePlayerPositionRatingsReadonly(
  player: Pick<PlayerRecord, 'position' | 'secondaryPositions' | 'positionRatings'>,
  preReadPositionRatings?: Record<string, number> | null,
): Readonly<Record<string, number>> {
  const positionRatings =
    preReadPositionRatings !== undefined ? preReadPositionRatings : player.positionRatings;
  if (!hasPopulatedPositionRatings(positionRatings)) {
    return resolveCachedPositionStringRatings(player.position, player.secondaryPositions);
  }
  const normalized = normalizePositionRatingsMap(positionRatings);
  if (normalized) {
    const map: Record<string, number> = Object.fromEntries(normalized);
    if (!('ST' in map) && !('STC' in map)) {
      const strikerFallback = resolveLegacyStrikerFallbackRating(
        player.position,
        player.secondaryPositions,
      );
      if (strikerFallback > 0) {
        map['ST'] = strikerFallback;
        map['STC'] = strikerFallback;
      }
    }
    return map;
  }
  return resolveCachedPositionStringRatings(player.position, player.secondaryPositions);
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
  const resolved = resolvePlayerPositionRatingsReadonly(player);
  return Object.isFrozen(resolved) ? { ...resolved } : (resolved as Record<string, number>);
}
