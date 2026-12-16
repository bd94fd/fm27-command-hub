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

export const CANONICAL_FM_POSITION_CODES: readonly CanonicalFmPositionCode[] = [
  'GK',
  'DL',
  'DC',
  'DR',
  'WBL',
  'WBR',
  'DM',
  'ML',
  'MC',
  'MR',
  'AML',
  'AMC',
  'AMR',
  'ST',
] as const;

const EXACT_CODE_MAP: Readonly<Record<string, CanonicalFmPositionCode>> = {
  GK: 'GK',
  DL: 'DL',
  LB: 'DL',
  DC: 'DC',
  CB: 'DC',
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
  ML: 'ML',
  LM: 'ML',
  MC: 'MC',
  CM: 'MC',
  MR: 'MR',
  RM: 'MR',
  AML: 'AML',
  LW: 'AML',
  AMC: 'AMC',
  CAM: 'AMC',
  AM: 'AMC',
  AMR: 'AMR',
  RW: 'AMR',
  ST: 'ST',
  STC: 'ST',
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
  return EXACT_CODE_MAP[cleaned] ?? null;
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

  return result;
}

/**
 * Convenience wrapper returning a Set of canonical 14-slot pitch codes.
 */
export function parseFmPositionSet(raw: string | null | undefined): Set<CanonicalFmPositionCode> {
  return new Set(parseFmPositions(raw));
}
