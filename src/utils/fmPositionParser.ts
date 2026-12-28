/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Football Manager position string parser.
 * Converts standard and compound FM position strings (e.g. "D (C)", "D/WB (RL)",
 * "M/AM (RLC)", "DM, M (C)", compact aliases like "CB", "CM", "LW", "STC")
 * into canonical 14-slot pitch codes without substring collisions.
 */

export type CanonicalFmPositionCode =
  | 'GK'
  | 'DL'
  | 'DC'
  | 'DR'
  | 'WBL'
  | 'WBR'
  | 'DM'
  | 'ML'
  | 'MC'
  | 'MR'
  | 'AML'
  | 'AMC'
  | 'AMR'
  | 'ST';

const EXACT_CODE_MAP: Readonly<Record<string, CanonicalFmPositionCode>> = {
  GK: 'GK',
  DL: 'DL',
  LB: 'DL',
  DC: 'DC',
  DCL: 'DC',
  DCR: 'DC',
  CB: 'DC',
  LCB: 'DC',
  RCB: 'DC',
  SW: 'DC',
  DR: 'DR',
  RB: 'DR',
  WBL: 'WBL',
  LWB: 'WBL',
  WBR: 'WBR',
  RWB: 'WBR',
  DM: 'DM',
  DMC: 'DM',
  CDM: 'DM',
  LDM: 'DM',
  RDM: 'DM',
  DML: 'DM',
  DMR: 'DM',
  DMCL: 'DM',
  DMCR: 'DM',
  ML: 'ML',
  LM: 'ML',
  MC: 'MC',
  MCL: 'MC',
  MCR: 'MC',
  CM: 'MC',
  LCM: 'MC',
  RCM: 'MC',
  MR: 'MR',
  RM: 'MR',
  AML: 'AML',
  LW: 'AML',
  LWF: 'AML',
  AMC: 'AMC',
  AMCL: 'AMC',
  AMCR: 'AMC',
  CAM: 'AMC',
  AM: 'AMC',
  LAM: 'AMC',
  RAM: 'AMC',
  AMR: 'AMR',
  RW: 'AMR',
  RWF: 'AMR',
  ST: 'ST',
  STC: 'ST',
  STCL: 'ST',
  STCR: 'ST',
  STL: 'ST',
  STR: 'ST',
  CF: 'ST',
  F: 'ST',
};

type PositionSide = 'L' | 'R' | 'C';

const LINE_PREFIX_SIDE_MAP: Readonly<
  Record<string, Partial<Record<PositionSide, CanonicalFmPositionCode>>>
> = {
  D: { L: 'DL', C: 'DC', R: 'DR' },
  WB: { L: 'WBL', R: 'WBR' },
  M: { L: 'ML', C: 'MC', R: 'MR' },
  AM: { L: 'AML', C: 'AMC', R: 'AMR' },
  DM: { L: 'DM', C: 'DM', R: 'DM' },
  ST: { L: 'ST', C: 'ST', R: 'ST' },
  GK: { L: 'GK', C: 'GK', R: 'GK' },
};

const PAREN_GROUP_RE = /([A-Z]+(?:\s*\/\s*[A-Z]+)*)\s*\(([^)]+)\)/g;
const MAX_PARSED_POSITIONS_CACHE_SIZE = 512;
const PARSED_POSITIONS_CACHE = new Map<string, readonly CanonicalFmPositionCode[]>();

/**
 * Normalizes a single FM position code or compact alias into one of the
 * 14 canonical pitch codes, or returns null when unrecognized.
 */
export function normalizeCanonicalPositionCode(
  raw: string | null | undefined,
): CanonicalFmPositionCode | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  const exact = EXACT_CODE_MAP[cleaned];
  if (exact) return exact;
  const parsed = parseFmPositions(cleaned);
  return parsed.length === 1 ? parsed[0] : null;
}

function addCode(
  target: CanonicalFmPositionCode[],
  seen: Set<CanonicalFmPositionCode>,
  code: CanonicalFmPositionCode | null | undefined,
): void {
  if (!code || seen.has(code)) return;
  seen.add(code);
  target.push(code);
}

function extractSides(rawSides: string): PositionSide[] {
  const sides: PositionSide[] = [];
  const seen = new Set<PositionSide>();
  for (let i = 0; i < rawSides.length; i++) {
    const ch = rawSides[i];
    if ((ch === 'L' || ch === 'R' || ch === 'C') && !seen.has(ch)) {
      seen.add(ch);
      sides.push(ch);
    }
  }
  return sides;
}

function expandPrefixChainWithSides(
  prefixChain: string,
  sides: readonly PositionSide[],
  target: CanonicalFmPositionCode[],
  seen: Set<CanonicalFmPositionCode>,
): void {
  const prefixes = prefixChain
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const prefix of prefixes) {
    const lineMap = LINE_PREFIX_SIDE_MAP[prefix];
    if (lineMap && sides.length > 0) {
      for (const side of sides) {
        addCode(target, seen, lineMap[side]);
      }
      continue;
    }
    const exact = EXACT_CODE_MAP[prefix];
    if (exact) {
      addCode(target, seen, exact);
    }
  }
}

/**
 * Parses any standard or compound Football Manager position string into
 * deduplicated canonical 14-slot pitch codes in encounter order.
 */
export function parseFmPositions(raw: string | null | undefined): CanonicalFmPositionCode[] {
  if (!raw) return [];
  const upper = raw.trim().toUpperCase();
  if (!upper) return [];

  const cached = PARSED_POSITIONS_CACHE.get(upper);
  if (cached) return cached.slice();

  const result: CanonicalFmPositionCode[] = [];
  const seen = new Set<CanonicalFmPositionCode>();

  // Scan left-to-right so standalone tokens before a parenthesized group
  // (e.g. "DM, M (C)") preserve exact encounter order.
  const parseStandaloneTokens = (segment: string) => {
    const tokens = segment.split(/[\s,;/]+/).filter(Boolean);
    for (const token of tokens) {
      const code = EXACT_CODE_MAP[token];
      if (code) {
        addCode(result, seen, code);
      }
    }
  };

  let lastIndex = 0;
  for (const match of upper.matchAll(PAREN_GROUP_RE)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > lastIndex) {
      parseStandaloneTokens(upper.slice(lastIndex, matchIndex));
    }
    const sides = extractSides(match[2]);
    expandPrefixChainWithSides(match[1], sides, result, seen);
    lastIndex = matchIndex + match[0].length;
  }

  if (lastIndex < upper.length) {
    parseStandaloneTokens(upper.slice(lastIndex));
  }

  if (PARSED_POSITIONS_CACHE.size >= MAX_PARSED_POSITIONS_CACHE_SIZE) {
    const oldestKey = PARSED_POSITIONS_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      PARSED_POSITIONS_CACHE.delete(oldestKey);
    }
  }
  PARSED_POSITIONS_CACHE.set(upper, result);
  return result.slice();
}

/**
 * Convenience wrapper returning a Set of canonical 14-slot pitch codes.
 */
export function parseFmPositionSet(raw: string | null | undefined): Set<CanonicalFmPositionCode> {
  return new Set(parseFmPositions(raw));
}

/**
 * Normalizes a raw FM positionRatings object by trimming and uppercasing keys,
 * merging case-variant or padded duplicates with Math.max, and synchronizing
 * ST <-> STC ratings. Returns null when missing or when no rating exceeds 1.
 */
export function normalizePositionRatingsMap(
  ratings: Record<string, number> | null | undefined,
): Map<string, number> | null {
  if (!ratings) return null;
  let hasPopulated = false;
  const normalized = new Map<string, number>();

  for (const k in ratings) {
    if (!Object.hasOwn(ratings, k)) continue;
    const v = ratings[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const up = k.trim().toUpperCase();
    if (!up) continue;
    if (v > 1) {
      hasPopulated = true;
    }
    const prev = normalized.get(up);
    if (prev === undefined || v > prev) {
      normalized.set(up, v);
    }
  }

  if (!hasPopulated) return null;

  const st = normalized.get('ST');
  const stc = normalized.get('STC');
  if (st !== undefined || stc !== undefined) {
    const maxStriker = st === undefined ? stc! : stc === undefined ? st : Math.max(st, stc);
    normalized.set('ST', maxStriker);
    normalized.set('STC', maxStriker);
  }

  return normalized;
}

/**
 * Normalizes a raw FM positionRatings object case-insensitively (via
 * `normalizePositionRatingsMap`) and applies a natural-20 fallback for the
 * canonical primary slot (syncing ST <-> STC) only when no numeric rating
 * already exists for that canonical slot.
 */
export function resolvePositionRatingsWithPrimaryFallback(
  ratings: Record<string, number> | null | undefined,
  primarySlot: string,
): Map<string, number> {
  const normalizedSlot = primarySlot.trim().toUpperCase();
  const slotKey = normalizedSlot === 'STC' ? 'ST' : normalizedSlot || 'MC';
  const normalized = normalizePositionRatingsMap(ratings) ?? new Map<string, number>();

  if (!normalized.has(slotKey)) {
    normalized.set(slotKey, 20);
  }
  if (slotKey === 'ST' && !normalized.has('STC')) {
    normalized.set('STC', normalized.get('ST') ?? 20);
  }

  return normalized;
}
