/**
 * Canonical FM27 hidden-attribute anti-spoiler privacy utility shared across
 * server AI routes, FM27 response accuracy checks, and evaluation assertions.
 */

import { scanMarkdownPipeTables } from './caPaPrivacy.ts';

export const CANONICAL_HIDDEN_ATTRIBUTES = [
  'Consistency',
  'Important Matches',
  'Injury Proneness',
  'Ambition',
  'Professionalism',
  'Dirtiness',
  'Adaptability',
  'Controversy',
  'Loyalty',
  'Pressure',
  'Sportsmanship',
  'Temperament',
  'Versatility',
] as const;

export type CanonicalHiddenAttribute = (typeof CANONICAL_HIDDEN_ATTRIBUTES)[number];

const CANONICAL_BY_ALIAS: Readonly<Record<string, CanonicalHiddenAttribute>> = {
  ...Object.fromEntries(CANONICAL_HIDDEN_ATTRIBUTES.map((name) => [name.toLowerCase(), name])),
  'big matches': 'Important Matches',
};

const HIDDEN_ATTR_BASE_NAMES = [
  ...CANONICAL_HIDDEN_ATTRIBUTES.map((n) => n.toLowerCase()),
  'big matches',
];
const HIDDEN_ATTR_NAMES = HIDDEN_ATTR_BASE_NAMES.map((n) => n.replace(/ /g, '[\\s-]+')).join('|');
const HIDDEN_ATTR_SIMPLE = CANONICAL_HIDDEN_ATTRIBUTES.filter(
  (n) => n !== 'Important Matches' && n !== 'Pressure',
)
  .map((n) => n.toLowerCase().replace(/ /g, '[\\s-]+'))
  .join('|');
const HIDDEN_APPROX = '(?:[~≈]\\s*|(?:approx(?:\\.|imately)?|around|about|roughly)\\s+)?';
const HIDDEN_NUM_1_20 = '(?:20|1\\d|[1-9])';
const HIDDEN_VALUE_1_20 = `(?:${HIDDEN_NUM_1_20}(?:\\s*[-–—]\\s*${HIDDEN_NUM_1_20})?)(?:\\s*\\/\\s*20)?`;
const HIDDEN_VALUE_10_20 = '(?:20|1\\d)(?:\\s*[-–—]\\s*(?:20|1\\d))?';
const HIDDEN_PROSE_LOOKAHEAD =
  '(?!\\s*%|\\.\\d|:\\d{2}\\b|\\s*\\/\\s*(?!20\\b)\\d+|\\s*(?:★|⭐|stars?\\b)|\\s*[-–—]\\s*(?:\\d|(?:on|year|month|week|day|match|game|season|fixture|man|men|player|step|part|goal|point|nil)\\b)|\\s+on\\s+\\d|\\s*(?:times?|mins?|minutes?|secs?|seconds?|yards?|met(?:er|re)s?|goals?|shots?|passes?|matches?|games?|fixtures?|seasons?|weeks?|days?|months?|years?|hours?|points?|pts|players?|men|defenders?|midfielders?|forwards?|strikers?|wingers?|zones?|thirds?|lines?|phases?|turns?|rounds?|wins?|draws?|loss(?:es)?|defeats?|tackles?|interceptions?|clearances?|blocks?|duels?|fouls?|cards?|saves?|assists?|cross(?:es)?|dribbles?|chances?|corners?|recover(?:y|ies)|clean\\s+sheets?|st|nd|rd|th)\\b)';

function buildHiddenAttributePatterns(markdownWrapped: boolean, flags: string): RegExp[] {
  const tok = '(?:\\*\\*|__|\\*|_|`)';
  const l = markdownWrapped ? `(?:(?<![A-Za-z0-9])${tok}|(?<![A-Za-z0-9_]))` : '\\b';
  const r = markdownWrapped ? `(?:${tok}(?![A-Za-z0-9])|(?![A-Za-z0-9_]))` : '\\b';
  const conn = markdownWrapped
    ? `(?:\\s*[:=]${tok}?\\s*|\\s+[-–—]\\s+|\\s+(?:(?:is|of|at|rated(?:\\s+at)?|scored?(?:\\s+of|\\s+at)?|sits\\s+at|stands\\s+at)\\s+)?)`
    : '(?:\\s*[:=]\\s*|\\s+[-–—]\\s+|\\s+(?:(?:is|of|at|rated(?:\\s+at)?|scored?(?:\\s+of|\\s+at)?|sits\\s+at|stands\\s+at)\\s+)?)';
  const w = (inner: string) => (markdownWrapped ? `${l}${inner}${r}` : `\\b${inner}\\b`);
  const wNoEndBoundary = (inner: string) => (markdownWrapped ? `${l}${inner}${r}` : `\\b${inner}`);

  return [
    new RegExp(
      `${w(`(?:${HIDDEN_ATTR_NAMES})`)}${conn}${markdownWrapped ? l : ''}${HIDDEN_APPROX}${HIDDEN_VALUE_1_20}${r}${HIDDEN_PROSE_LOOKAHEAD}`,
      flags,
    ),
    new RegExp(
      `${w(`(?:${HIDDEN_ATTR_NAMES})`)}\\s*\\(\\s*${markdownWrapped ? l : ''}${HIDDEN_APPROX}${HIDDEN_VALUE_1_20}${markdownWrapped ? r : ''}\\s*\\)`,
      flags,
    ),
    new RegExp(
      `\\|\\s*${markdownWrapped ? l : ''}(?:${HIDDEN_ATTR_NAMES})${markdownWrapped ? r : ''}\\s*\\|\\s*${markdownWrapped ? l : ''}${HIDDEN_APPROX}${HIDDEN_VALUE_1_20}${markdownWrapped ? r : ''}\\s*\\|`,
      flags,
    ),
    new RegExp(
      `(?<!\\d[.,-])(?:${wNoEndBoundary(`${HIDDEN_NUM_1_20}(?:\\s*[-–—]\\s*${HIDDEN_NUM_1_20})?\\s*\\/\\s*20`)}\\s+${w(`(?:${HIDDEN_ATTR_NAMES})`)}|${wNoEndBoundary(`${HIDDEN_NUM_1_20}(?:\\s*[-–—]\\s*${HIDDEN_NUM_1_20})?`)}\\s+${w(`(?:${HIDDEN_ATTR_SIMPLE})`)}|(?<!\\b(?:played|started|won|lost|missed|logged|featured\\s+in|appeared\\s+in|across|over|last|next|in|after|of)\\s+)${wNoEndBoundary(HIDDEN_VALUE_10_20)}\\s+${w('(?:important[\\s-]+matches|big[\\s-]+matches)')}(?!\\s+(?:this\\s+season|last\\s+season|so\\s+far|in\\s+a\\s+row|remaining|left|played|started|ahead|to\\s+go)\\b)|${wNoEndBoundary(HIDDEN_VALUE_10_20)}\\s+${w('pressure')}(?!\\s+(?:triggers?|traps?|phases?|moments?|situations?|events?|actions?|zones?|regains?|waves?|passes?|points?|sequences?)\\b))`,
      flags,
    ),
  ];
}

export const HIDDEN_ATTRIBUTE_LEAK_PATTERNS: RegExp[] = buildHiddenAttributePatterns(false, 'i');

const GLOBAL_HIDDEN_ATTRIBUTE_LEAK_PATTERNS: readonly RegExp[] = HIDDEN_ATTRIBUTE_LEAK_PATTERNS.map(
  (pattern) =>
    new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`),
);

const CUSTOM_GLOBAL_LEAK_PATTERN_CACHE = new WeakMap<RegExp, RegExp>();

function toGlobalLeakPattern(pattern: RegExp): RegExp {
  if (pattern.global) {
    pattern.lastIndex = 0;
    return pattern;
  }
  let cached = CUSTOM_GLOBAL_LEAK_PATTERN_CACHE.get(pattern);
  if (!cached) {
    cached = new RegExp(pattern.source, `${pattern.flags}g`);
    CUSTOM_GLOBAL_LEAK_PATTERN_CACHE.set(pattern, cached);
  }
  cached.lastIndex = 0;
  return cached;
}

const HYPHENATED_PAIR_RE = /\b(\d{1,2})\s*[-–—]\s*(\d{1,2})\b/;
const SCORELINE_ATTR_BARE_PAIR_RE =
  /^(?:big[\s-]+matches|important[\s-]+matches|pressure)\s+(\d{1,2})\s*[-–—]\s*(\d{1,2})$/i;
const SCORELINE_CUE_RE = /\b(?:up|down|against|won|lost)\b/i;
const HIDDEN_ATTR_EXTRACT_RE = new RegExp(`\\b(${HIDDEN_ATTR_NAMES})\\b`, 'i');
const INLINE_MD_UNDERSCORE_RE = /(?<![\p{L}\p{N}])_(?!\s)([^\n]+?)(?<!\s)_(?![\p{L}\p{N}])/gu;

const TABLE_CELL_WRAP_RE = /^[\s*_`"']+|[\s*_`"']+$/g;
const TABLE_HIDDEN_HEADER_RE = new RegExp(
  `^(?:(?:raw|hidden)\\s+)?(${HIDDEN_ATTR_NAMES})(?:\\s*\\(\\s*(?:1\\s*[-–—]\\s*20|\\/\\s*20)\\s*\\))?$`,
  'i',
);
const TABLE_HIDDEN_INT_RE = /^(?:20|1\d|[1-9])(?:\s*\/\s*20)?$/;
const TABLE_HIDDEN_APPROX_PREFIX_RE =
  /^(?:(?:approx(?:\.|imately)?|around|about|roughly)\s+)?(?:[~≈]\s*)?/i;
const TABLE_HIDDEN_TRAILING_QUALIFIER_RE = /\s*\([^()]*\)\s*$/;
const TABLE_HIDDEN_RANGE_RE =
  /^(20|1\d|[1-9])(?:\s*[-–—]\s*|\s+to\s+)(20|1\d|[1-9])(?:\s*\/\s*20)?$/i;

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*|__|`/g, '')
    .replace(/\*/g, '')
    .replace(INLINE_MD_UNDERSCORE_RE, '$1');
}

function resolveCanonicalHiddenAttribute(label: string): CanonicalHiddenAttribute | null {
  const normalized = label
    .replace(TABLE_CELL_WRAP_RE, '')
    .replace(/[\s-]+/g, ' ')
    .trim()
    .toLowerCase();
  return CANONICAL_BY_ALIAS[normalized] ?? null;
}

function resolveHiddenAttributeTableHeader(cleanedCell: string): CanonicalHiddenAttribute | null {
  const match = cleanedCell.match(TABLE_HIDDEN_HEADER_RE);
  if (!match) return null;
  return resolveCanonicalHiddenAttribute(match[1]);
}

function isHiddenAttributeTableCell(rawCell: string): boolean {
  const cleaned = rawCell.replace(TABLE_CELL_WRAP_RE, '').trim();
  if (!cleaned || /%|★|⭐|stars?/i.test(cleaned)) return false;
  const token = cleaned
    .replace(TABLE_HIDDEN_TRAILING_QUALIFIER_RE, '')
    .trim()
    .replace(TABLE_HIDDEN_APPROX_PREFIX_RE, '')
    .trim();
  if (!token) return false;
  if (TABLE_HIDDEN_INT_RE.test(token)) {
    return true;
  }
  const rangeMatch = token.match(TABLE_HIDDEN_RANGE_RE);
  if (rangeMatch) {
    const first = Number(rangeMatch[1]);
    const second = Number(rangeMatch[2]);
    return first < second && !(first === 1 && second === 20);
  }
  return false;
}

function isBareScorelineContext(safeText: string, matchIndex: number, matchText: string): boolean {
  const strippedMatch = matchText.replace(/[*_`]/g, '');
  if (!SCORELINE_ATTR_BARE_PAIR_RE.test(strippedMatch)) {
    return false;
  }
  const beforeRaw = safeText.slice(Math.max(0, matchIndex - 40), matchIndex);
  const lastBoundary = Math.max(
    beforeRaw.lastIndexOf('.'),
    beforeRaw.lastIndexOf('!'),
    beforeRaw.lastIndexOf('?'),
    beforeRaw.lastIndexOf(';'),
    beforeRaw.lastIndexOf('\n'),
  );
  const before = lastBoundary === -1 ? beforeRaw : beforeRaw.slice(lastBoundary + 1);

  const afterStart = matchIndex + matchText.length;
  const afterRaw = safeText.slice(afterStart, Math.min(safeText.length, afterStart + 40));
  const nextBoundaryMatch = afterRaw.match(/[.!?;\n]/);
  const after =
    nextBoundaryMatch && nextBoundaryMatch.index !== undefined
      ? afterRaw.slice(0, nextBoundaryMatch.index)
      : afterRaw;

  return SCORELINE_CUE_RE.test(`${before} ${after}`);
}

function isSkippedScorelineMatch(text: string, matchIndex: number, matchText: string): boolean {
  const pairMatch = matchText.match(HYPHENATED_PAIR_RE);
  if (!pairMatch) return false;
  const first = Number(pairMatch[1]);
  const second = Number(pairMatch[2]);
  if (first >= second || (first === 1 && second === 20)) {
    return true;
  }
  return isBareScorelineContext(text, matchIndex, matchText);
}

function extractCanonicalFromMatch(matchText: string): CanonicalHiddenAttribute | null {
  const attrMatch = matchText.replace(/[*_`]/g, '').match(HIDDEN_ATTR_EXTRACT_RE);
  if (!attrMatch) return null;
  return resolveCanonicalHiddenAttribute(attrMatch[1]);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Scans the entire text (prose, parenthesized pairs, single-row tables,
 * reversed forms, and multi-row Markdown pipe tables) for raw 1–20 hidden
 * attribute leaks and returns every unique canonical attribute name without
 * echoing any raw numeric values.
 */
export function detectHiddenAttributeNames(text: string): CanonicalHiddenAttribute[] {
  if (!text) return [];
  const hits: Array<{ index: number; canonical: CanonicalHiddenAttribute }> = [];
  let remaining = stripInlineMarkdown(text);

  for (const pattern of GLOBAL_HIDDEN_ATTRIBUTE_LEAK_PATTERNS) {
    pattern.lastIndex = 0;
    remaining = remaining.replace(pattern, (matchText, ...args: unknown[]) => {
      const offset =
        typeof args[args.length - 2] === 'number' ? (args[args.length - 2] as number) : 0;
      if (isSkippedScorelineMatch(remaining, offset, matchText)) {
        return matchText;
      }
      const canonical = extractCanonicalFromMatch(matchText);
      if (canonical) {
        hits.push({ index: offset, canonical });
      }
      return ' '.repeat(matchText.length);
    });
  }

  const tableAttributes: CanonicalHiddenAttribute[] = [];
  scanMarkdownPipeTables(remaining, {
    resolveHeader: resolveHiddenAttributeTableHeader,
    isSensitiveCell: isHiddenAttributeTableCell,
    onMatch: (headerLabel) => {
      const canonical = resolveCanonicalHiddenAttribute(headerLabel);
      if (canonical) {
        tableAttributes.push(canonical);
      }
    },
  });

  hits.sort((a, b) => a.index - b.index);
  const seen = new Set<CanonicalHiddenAttribute>();
  const ordered: CanonicalHiddenAttribute[] = [];
  for (const hit of hits) {
    if (!seen.has(hit.canonical)) {
      seen.add(hit.canonical);
      ordered.push(hit.canonical);
    }
  }
  for (const attr of tableAttributes) {
    if (!seen.has(attr)) {
      seen.add(attr);
      ordered.push(attr);
    }
  }
  return ordered;
}

/**
 * Compatibility wrapper: scans normalized prose (and multi-row Markdown pipe
 * tables when using the default pattern list) for raw numeric 1–20
 * hidden-attribute leaks, returning the first raw matched snippet or `null`.
 */
export function findHiddenAttributeLeak(
  safeText: string,
  patterns: readonly RegExp[] = HIDDEN_ATTRIBUTE_LEAK_PATTERNS,
): string | null {
  if (!safeText) return null;
  const useDefault = patterns === HIDDEN_ATTRIBUTE_LEAK_PATTERNS;
  const normalizedText = useDefault ? stripInlineMarkdown(safeText) : safeText;
  const activePatterns = useDefault ? GLOBAL_HIDDEN_ATTRIBUTE_LEAK_PATTERNS : patterns;
  for (const pattern of activePatterns) {
    const globalPattern = useDefault ? pattern : toGlobalLeakPattern(pattern);
    globalPattern.lastIndex = 0;
    for (const match of normalizedText.matchAll(globalPattern)) {
      const matchText = match[0];
      if (isSkippedScorelineMatch(normalizedText, match.index ?? 0, matchText)) {
        continue;
      }
      return matchText;
    }
  }
  if (useDefault) {
    let tableMatch: string | null = null;
    scanMarkdownPipeTables(normalizedText, {
      resolveHeader: resolveHiddenAttributeTableHeader,
      isSensitiveCell: isHiddenAttributeTableCell,
      onMatch: (headerLabel, rawCell) => {
        if (tableMatch === null) {
          tableMatch = `${headerLabel}: ${rawCell.trim()}`;
        }
      },
    });
    if (tableMatch !== null) {
      return tableMatch;
    }
  }
  return null;
}

let cachedScrubPatterns: readonly RegExp[] | null = null;
let cachedForbiddenKeyRe: RegExp | null = null;

function getScrubPatterns(): readonly RegExp[] {
  if (!cachedScrubPatterns) {
    cachedScrubPatterns = buildHiddenAttributePatterns(true, 'gi');
  }
  return cachedScrubPatterns;
}

function getForbiddenHiddenAttributeKeyRe(): RegExp {
  if (!cachedForbiddenKeyRe) {
    cachedForbiddenKeyRe = new RegExp(
      `^(?:(?:raw|hidden)[_-]?)?(?:${HIDDEN_ATTR_BASE_NAMES.map((n) => n.replace(/ /g, '[_-]?')).join('|')})$`,
      'i',
    );
  }
  return cachedForbiddenKeyRe;
}

/**
 * Returns true if a JSON object key name is a forbidden hidden-attribute key
 * (such as `consistency`, `injury_proneness`, `importantMatches`, or `big_matches`).
 */
export function isForbiddenHiddenAttributeKey(key: string): boolean {
  return getForbiddenHiddenAttributeKeyRe().test(key.trim());
}

/**
 * Redacts all raw 1–20 hidden-attribute leaks across prose, parenthesized
 * pairs, reversed forms, single-row tables, and multi-row Markdown pipe tables
 * with `[redacted]`, while preserving match scorelines, percentages, star
 * ratings, and qualitative scout phrasing.
 */
export function scrubHiddenAttributeTokens(text: string): string {
  if (!text) return text;
  let result = text;
  for (const pattern of getScrubPatterns()) {
    pattern.lastIndex = 0;
    result = result.replace(pattern, (matchText, ...args: unknown[]) => {
      const offset =
        typeof args[args.length - 2] === 'number' ? (args[args.length - 2] as number) : 0;
      if (isSkippedScorelineMatch(result, offset, matchText)) {
        return matchText;
      }
      return '[redacted]';
    });
  }
  return scanMarkdownPipeTables(result, {
    resolveHeader: resolveHiddenAttributeTableHeader,
    isSensitiveCell: isHiddenAttributeTableCell,
  });
}

export interface ScrubHiddenAttributesPayloadOptions {
  stripForbiddenKeys?: boolean;
}

/**
 * Recursively scrubs raw 1–20 hidden-attribute tokens from all string values
 * inside arrays and plain JSON objects. Optionally strips forbidden
 * hidden-attribute JSON keys (used for untrusted AI request payloads).
 */
export function scrubHiddenAttributesInPayload<T>(
  value: T,
  options?: ScrubHiddenAttributesPayloadOptions,
): T {
  if (typeof value === 'string') {
    return scrubHiddenAttributeTokens(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubHiddenAttributesInPayload(item, options)) as T;
  }
  if (isPlainRecord(value)) {
    const stripForbiddenKeys = options?.stripForbiddenKeys === true;
    const forbiddenKeyRe = stripForbiddenKeys ? getForbiddenHiddenAttributeKeyRe() : null;
    const next: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (forbiddenKeyRe && forbiddenKeyRe.test(key.trim())) {
        continue;
      }
      next[key] = scrubHiddenAttributesInPayload(entry, options);
    }
    return next as T;
  }
  return value;
}
