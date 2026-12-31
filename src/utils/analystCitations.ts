export const ANALYST_CITATION_SECTIONS = [
  'Hub · Live Club Snapshot',
  'Hub · Finances',
  'Hub · Data Quality',
  'Hub · Save Compatibility',
  'Hub · Journey',
  'Hub · Auto-Sync',
  'Squad · Roster',
  'Squad · Player Detail',
  'Squad · Best XI',
  'Squad · Tactical War Room',
  'Staff · Directory',
  'Staff · Staff Detail',
  'Transfers · Shortlist',
  'Transfers · Positional Depth',
  'Matches · Match Log',
  'Matches · Last Match Blueprint',
  'Tactics & Corners · Set Pieces',
  'Knowledge Base',
  'Analyst · Prior Conversation',
] as const;

export type AnalystCitationSection = (typeof ANALYST_CITATION_SECTIONS)[number];

const CANONICAL_ANALYST_CITATION_SET: ReadonlySet<string> = new Set(ANALYST_CITATION_SECTIONS);

export function isCanonicalAnalystCitation(value: unknown): value is AnalystCitationSection {
  return typeof value === 'string' && CANONICAL_ANALYST_CITATION_SET.has(value);
}

const MULTI_PART_SECTION_PREFIX = 'Hub|Squad|Staff|Transfers|Matches|Tactics & Corners|Analyst';

const WS = '[ \\t]*';
const CARD_LABEL = `${WS}·${WS}[^\\]\\n\\s][^\\]\\n]{0,59}`;
const INLINE_CITATION_INNER = `(?:(?:${MULTI_PART_SECTION_PREFIX})${CARD_LABEL}|Knowledge Base(?:${CARD_LABEL})?)`;
const SINGLE_INLINE_CITATION_SOURCE = `\\[${INLINE_CITATION_INNER}\\](?!\\()`;
const INLINE_CITATION_PATTERN = new RegExp(`\\[(${INLINE_CITATION_INNER})\\](?!\\()`, 'g');

const wrapEmphasisSource = (inner: string): string =>
  '\\*{3},\\*{2},\\*,_{3},_{2},_,~~'
    .split(',')
    .map((m) => `${m}${WS}${inner}${WS}${m}`)
    .join('|');

const EMPHASIZED_SINGLE_CITATION_SOURCE = `(?:${wrapEmphasisSource(SINGLE_INLINE_CITATION_SOURCE)}|${SINGLE_INLINE_CITATION_SOURCE})`;
const PARENTHESIZED_CITATION_GROUP_SOURCE = `\\(${WS}${EMPHASIZED_SINGLE_CITATION_SOURCE}(?:${WS}(?:[,;/·&]|and)?${WS}${EMPHASIZED_SINGLE_CITATION_SOURCE})*${WS}\\)`;
const PLAIN_CITATION_GROUP_SOURCE = `${SINGLE_INLINE_CITATION_SOURCE}(?:${WS}(?:,${WS}and|[,;/·&]|and)?${WS}${SINGLE_INLINE_CITATION_SOURCE})*`;

const EMPH = '\\*{1,3}|_{1,3}|~~';
const OPEN_EMPHASIS_PREFIX = `(^|[\\s(\\[{"'>|/])(${EMPH})`;
const CLOSE_EMPHASIS_LOOKAHEAD = `(?=(?:${EMPH})(?:$|[\\s.,;:!?)\\]]))`;

const CITATION_STRIP_PASSES = [
  PARENTHESIZED_CITATION_GROUP_SOURCE,
  PLAIN_CITATION_GROUP_SOURCE,
].map(
  (src) =>
    [
      new RegExp(wrapEmphasisSource(src), 'g'),
      new RegExp(`${OPEN_EMPHASIS_PREFIX}${src}${WS}`, 'g'),
      new RegExp(`${WS}${src}${WS}${CLOSE_EMPHASIS_LOOKAHEAD}`, 'g'),
      new RegExp(src, 'g'),
    ] as const,
);
const BARE_LIST_MARKER_PATTERN = /^(?:[-*]|\d+[.)])$/;

const CODE_FENCE_OPEN_PATTERN = /^(`{3,}|~{3,})(.*)$/;

interface OpenCodeFence {
  char: '`' | '~';
  length: number;
}

function nextCodeFence(trimmedLine: string, openFence: OpenCodeFence | null): OpenCodeFence | null {
  if (!openFence) {
    const match = trimmedLine.match(CODE_FENCE_OPEN_PATTERN);
    if (!match) return null;
    const char = match[1][0] as '`' | '~';
    return char === '`' && match[2].includes('`') ? null : { char, length: match[1].length };
  }
  return trimmedLine.length >= openFence.length &&
    trimmedLine === openFence.char.repeat(trimmedLine.length)
    ? null
    : openFence;
}

const identityText = (text: string): string => text;

function maskInlineCodeSpans(body: string): {
  masked: string;
  restore: (cleaned: string) => string;
} {
  if (!body.includes('`')) return { masked: body, restore: identityText };
  let sentinel = 'FM27CODESPAN';
  while (body.includes(sentinel)) sentinel += 'X';
  const spans: string[] = [];
  const runEnd = (pos: number): number => {
    let end = pos;
    while (body[end] === '`') end += 1;
    return end;
  };
  let out = '';
  for (let i = 0; i < body.length;) {
    if (body[i] !== '`') {
      out += body[i++];
      continue;
    }
    const openEnd = runEnd(i);
    const tickCount = openEnd - i;
    let closeStart = -1;
    for (let j = openEnd; j < body.length;) {
      if (body[j] !== '`') {
        j += 1;
        continue;
      }
      const next = runEnd(j);
      if (next - j === tickCount) {
        closeStart = j;
        break;
      }
      j = next;
    }
    if (closeStart !== -1) {
      const spanEnd = closeStart + tickCount;
      out += `${sentinel}${spans.push(body.slice(i, spanEnd)) - 1}END`;
      i = spanEnd;
    } else {
      out += body.slice(i, openEnd);
      i = openEnd;
    }
  }
  if (spans.length === 0) return { masked: body, restore: identityText };
  const restorePattern = new RegExp(`${sentinel}(\\d+)END`, 'g');
  return {
    masked: out,
    restore: (cleaned) => cleaned.replace(restorePattern, (_, idx: string) => spans[Number(idx)]),
  };
}

export function buildAnalystCitationPromptRules(): string {
  return `CITATION & GROUNDING LAW (MANDATORY):
- Ground every factual claim — every number, player/staff name, role, fixture, wage, finance figure, date, table position, or decoded field — strictly in the live app context or Knowledge Base.
- Write clean, natural coaching prose WITHOUT cluttering headings or sentences with inline [Section · Card] bracket tags.
- Return every UI section you relied on in sourceCitations[], de-duplicated, using ONLY these exact UI section labels:
${ANALYST_CITATION_SECTIONS.map((section) => `  - ${section}`).join('\n')}
- A fact from a previous Analyst answer cites "Analyst · Prior Conversation". Pure FM27 mechanics from the verified Knowledge Base cite "Knowledge Base".
- If a fact is not exposed in this save, state clearly that it is not exposed in this save. NEVER invent a number or name to fill the gap.
- Every answer MUST return at least one source citation in sourceCitations[]. An answer with no sourceCitations is invalid.`;
}

export function normalizeAnalystCitations(raw: unknown, limit = 10): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const cleaned = item.replace(/^\[|\]$/g, '').trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

export function normalizeCanonicalAnalystCitations(
  raw: unknown,
  limit = 10,
): AnalystCitationSection[] {
  return normalizeAnalystCitations(raw, limit).filter((label): label is AnalystCitationSection =>
    isCanonicalAnalystCitation(label),
  );
}

export function extractInlineCitations(markdown?: string | null): string[] {
  if (typeof markdown !== 'string' || markdown.length === 0) return [];
  const found: string[] = [];
  let openFence: OpenCodeFence | null = null;
  for (const line of markdown.split('\n')) {
    const next = nextCodeFence(line.trim(), openFence);
    if (openFence || next) {
      openFence = next;
      continue;
    }
    const { masked } = maskInlineCodeSpans(line);
    for (const match of masked.matchAll(INLINE_CITATION_PATTERN)) {
      const label = match[1].trim();
      if (label) found.push(label);
    }
  }
  return normalizeAnalystCitations(found);
}

/**
 * Removes redundant inline `[Hub · Finances]` / `[Squad · Player Detail]` tags
 * from rendered prose so the Analyst reads naturally while the same sources
 * remain visible in the structured "Grounded in" footer chips.
 */
export function stripInlineCitations(markdown?: string | null): string {
  if (typeof markdown !== 'string' || markdown.length === 0) return '';
  let openFence: OpenCodeFence | null = null;
  return markdown
    .split('\n')
    .map((line) => {
      const next = nextCodeFence(line.trim(), openFence);
      if (openFence || next) {
        const isBoundary = !openFence || !next;
        openFence = next;
        return isBoundary ? line.trimEnd() : line;
      }
      const indent = line.match(/^[ \t]*/)![0];
      const rawBody = line.slice(indent.length);
      const { masked, restore } = maskInlineCodeSpans(rawBody);
      let stripped = masked;
      for (const [wrapped, afterOpen, beforeClose, plain] of CITATION_STRIP_PASSES) {
        stripped = stripped
          .replace(wrapped, '')
          .replace(afterOpen, '$1$2')
          .replace(beforeClose, '')
          .replace(plain, '');
      }
      const cleanedBody = restore(
        stripped
          .replace(/\s+([.,;:!?)])/g, '$1')
          .replace(/\([ \t]+/g, '(')
          .replace(/[ \t]{2,}/g, ' ')
          .trimStart(),
      ).trimEnd();
      if (cleanedBody !== rawBody.trim() && BARE_LIST_MARKER_PATTERN.test(cleanedBody)) {
        return '';
      }
      return `${indent}${cleanedBody}`.trimEnd();
    })
    .join('\n');
}

function collectSourceCitations(
  sources: ReadonlyArray<string | readonly string[] | null | undefined>,
  canonicalOnly = false,
): string[] {
  const extracted: string[] = [];
  for (const source of sources) {
    const items = typeof source === 'string' ? [source] : Array.isArray(source) ? source : [];
    for (const item of items) {
      if (typeof item !== 'string') continue;
      const list = extractInlineCitations(item);
      extracted.push(...(canonicalOnly ? normalizeCanonicalAnalystCitations(list) : list));
    }
  }
  return extracted;
}

export function mergeAnalystCitations(
  raw: unknown,
  ...sources: Array<string | readonly string[] | null | undefined>
): string[] {
  return normalizeAnalystCitations([
    ...normalizeAnalystCitations(raw),
    ...collectSourceCitations(sources),
  ]);
}

/**
 * Merges structured `sourceCitations` with canonical inline `[Section · Card]` prose citations
 * for server-side route contract validation. Preserves non-array or non-canonical raw entries
 * so `validateAiRouteResponseContract` can fail closed with HTTP 502 while allowing valid
 * canonical inline prose citations to rescue an empty or omitted array.
 */
export function mergeRouteAnalystCitations(
  raw: unknown,
  ...sources: Array<string | readonly string[] | null | undefined>
): unknown {
  if (raw !== undefined && !Array.isArray(raw)) {
    return raw;
  }
  if (Array.isArray(raw) && raw.some((item) => typeof item !== 'string')) {
    return raw;
  }
  return normalizeAnalystCitations([
    ...normalizeAnalystCitations(raw),
    ...collectSourceCitations(sources, true),
  ]);
}
