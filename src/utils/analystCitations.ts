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

const SINGLE_INLINE_CITATION_SOURCE = `\\[(?:(?:${MULTI_PART_SECTION_PREFIX})[ \\t]*·[ \\t]*[^\\]\\n\\s][^\\]\\n]{0,59}|Knowledge Base(?:[ \\t]*·[ \\t]*[^\\]\\n\\s][^\\]\\n]{0,59})?)\\](?!\\()`;

const EMPHASIZED_SINGLE_CITATION_SOURCE = `(?:\\*\\*\\*[ \\t]*${SINGLE_INLINE_CITATION_SOURCE}[ \\t]*\\*\\*\\*|\\*\\*[ \\t]*${SINGLE_INLINE_CITATION_SOURCE}[ \\t]*\\*\\*|\\*[ \\t]*${SINGLE_INLINE_CITATION_SOURCE}[ \\t]*\\*|${SINGLE_INLINE_CITATION_SOURCE})`;

const INLINE_CITATION_PATTERN = new RegExp(
  `\\[((?:(?:${MULTI_PART_SECTION_PREFIX})[ \\t]*·[ \\t]*[^\\]\\n\\s][^\\]\\n]{0,59}|Knowledge Base(?:[ \\t]*·[ \\t]*[^\\]\\n\\s][^\\]\\n]{0,59})?))\\](?!\\()`,
  'g',
);

const PARENTHESIZED_CITATION_GROUP_SOURCE = `\\([ \\t]*${EMPHASIZED_SINGLE_CITATION_SOURCE}(?:[ \\t]*(?:[,;/·&]|and)?[ \\t]*${EMPHASIZED_SINGLE_CITATION_SOURCE})*[ \\t]*\\)`;

const PARENTHESIZED_CITATION_GROUP_PATTERN = new RegExp(PARENTHESIZED_CITATION_GROUP_SOURCE, 'g');

const EMPHASIZED_PARENTHESIZED_CITATION_PATTERN = new RegExp(
  `(?:\\*\\*\\*[ \\t]*${PARENTHESIZED_CITATION_GROUP_SOURCE}[ \\t]*\\*\\*\\*|\\*\\*[ \\t]*${PARENTHESIZED_CITATION_GROUP_SOURCE}[ \\t]*\\*\\*|\\*[ \\t]*${PARENTHESIZED_CITATION_GROUP_SOURCE}[ \\t]*\\*)`,
  'g',
);

const PLAIN_CITATION_GROUP_SOURCE = `${SINGLE_INLINE_CITATION_SOURCE}(?:[ \\t]*(?:,[ \\t]*and|[,;/·&]|and)?[ \\t]*${SINGLE_INLINE_CITATION_SOURCE})*`;

const PLAIN_CITATION_GROUP_PATTERN = new RegExp(PLAIN_CITATION_GROUP_SOURCE, 'g');

const EMPHASIZED_CITATION_GROUP_PATTERN = new RegExp(
  `(?:\\*\\*\\*[ \\t]*${PLAIN_CITATION_GROUP_SOURCE}[ \\t]*\\*\\*\\*|\\*\\*[ \\t]*${PLAIN_CITATION_GROUP_SOURCE}[ \\t]*\\*\\*|\\*[ \\t]*${PLAIN_CITATION_GROUP_SOURCE}[ \\t]*\\*)`,
  'g',
);

const CLOSING_EMPHASIS_LOOKAHEAD = '(?=(?:\\*{1,3}|_{1,3}|~~)(?:$|[\\s.,;:!?)\\]]))';

const PARENTHESIZED_CITATION_BEFORE_CLOSING_EMPHASIS_PATTERN = new RegExp(
  `[ \\t]*${PARENTHESIZED_CITATION_GROUP_SOURCE}[ \\t]*${CLOSING_EMPHASIS_LOOKAHEAD}`,
  'g',
);

const PLAIN_CITATION_BEFORE_CLOSING_EMPHASIS_PATTERN = new RegExp(
  `[ \\t]*${PLAIN_CITATION_GROUP_SOURCE}[ \\t]*${CLOSING_EMPHASIS_LOOKAHEAD}`,
  'g',
);

const CODE_FENCE_OPEN_PATTERN = /^(`{3,}|~{3,})(.*)$/;

interface OpenCodeFence {
  char: '`' | '~';
  length: number;
}

function matchCodeFenceOpen(trimmedLine: string): OpenCodeFence | null {
  const match = trimmedLine.match(CODE_FENCE_OPEN_PATTERN);
  if (!match) return null;
  const marker = match[1];
  const char = marker[0] as '`' | '~';
  const infoString = match[2];
  // Backtick code fences cannot contain backticks in their info string (CommonMark).
  if (char === '`' && infoString.includes('`')) return null;
  return { char, length: marker.length };
}

function isCodeFenceClose(trimmedLine: string, fence: OpenCodeFence): boolean {
  return (
    trimmedLine.length >= fence.length && trimmedLine === fence.char.repeat(trimmedLine.length)
  );
}

function maskInlineCodeSpans(body: string): {
  masked: string;
  restore: (cleaned: string) => string;
} {
  if (!body.includes('`')) {
    return { masked: body, restore: (cleaned) => cleaned };
  }
  let sentinel = 'FM27CODESPAN';
  while (body.includes(sentinel)) {
    sentinel += 'X';
  }
  const spans: string[] = [];
  let out = '';
  let i = 0;
  while (i < body.length) {
    if (body[i] !== '`') {
      out += body[i++];
      continue;
    }
    let openEnd = i;
    while (openEnd < body.length && body[openEnd] === '`') {
      openEnd += 1;
    }
    const tickCount = openEnd - i;
    let closeStart = -1;
    let j = openEnd;
    while (j < body.length) {
      if (body[j] !== '`') {
        j += 1;
        continue;
      }
      let runEnd = j;
      while (runEnd < body.length && body[runEnd] === '`') {
        runEnd += 1;
      }
      if (runEnd - j === tickCount) {
        closeStart = j;
        break;
      }
      j = runEnd;
    }
    if (closeStart !== -1) {
      const spanEnd = closeStart + tickCount;
      const idx = spans.length;
      spans.push(body.slice(i, spanEnd));
      out += `${sentinel}${idx}END`;
      i = spanEnd;
    } else {
      out += body.slice(i, openEnd);
      i = openEnd;
    }
  }
  if (spans.length === 0) {
    return { masked: body, restore: (cleaned) => cleaned };
  }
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
    const trimmed = line.trim();
    if (!openFence) {
      const matchedOpen = matchCodeFenceOpen(trimmed);
      if (matchedOpen) {
        openFence = matchedOpen;
        continue;
      }
    } else {
      if (isCodeFenceClose(trimmed, openFence)) {
        openFence = null;
      }
      continue;
    }
    for (const match of line.matchAll(INLINE_CITATION_PATTERN)) {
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
      const trimmed = line.trim();
      if (!openFence) {
        const matchedOpen = matchCodeFenceOpen(trimmed);
        if (matchedOpen) {
          openFence = matchedOpen;
          return line.trimEnd();
        }
      } else {
        if (isCodeFenceClose(trimmed, openFence)) {
          openFence = null;
          return line.trimEnd();
        }
        return line;
      }
      const indentMatch = line.match(/^[ \t]*/);
      const indent = indentMatch ? indentMatch[0] : '';
      const { masked, restore } = maskInlineCodeSpans(line.slice(indent.length));
      const cleanedBody = restore(
        masked
          .replace(EMPHASIZED_PARENTHESIZED_CITATION_PATTERN, '')
          .replace(PARENTHESIZED_CITATION_BEFORE_CLOSING_EMPHASIS_PATTERN, '')
          .replace(PARENTHESIZED_CITATION_GROUP_PATTERN, '')
          .replace(EMPHASIZED_CITATION_GROUP_PATTERN, '')
          .replace(PLAIN_CITATION_BEFORE_CLOSING_EMPHASIS_PATTERN, '')
          .replace(PLAIN_CITATION_GROUP_PATTERN, '')
          .replace(/\s+([.,;:!?)])/g, '$1')
          .replace(/\([ \t]+/g, '(')
          .replace(/[ \t]{2,}/g, ' ')
          .trimStart(),
      );
      return `${indent}${cleanedBody}`.trimEnd();
    })
    .join('\n');
}

export function mergeAnalystCitations(
  raw: unknown,
  ...sources: Array<string | readonly string[] | null | undefined>
): string[] {
  const extracted: string[] = [];
  for (const source of sources) {
    if (typeof source === 'string') {
      extracted.push(...extractInlineCitations(source));
    } else if (Array.isArray(source)) {
      for (const item of source) {
        if (typeof item === 'string') {
          extracted.push(...extractInlineCitations(item));
        }
      }
    }
  }
  return normalizeAnalystCitations([...normalizeAnalystCitations(raw), ...extracted]);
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
  const normalizedRaw = normalizeAnalystCitations(raw);
  const extracted: AnalystCitationSection[] = [];
  for (const source of sources) {
    if (typeof source === 'string') {
      extracted.push(...normalizeCanonicalAnalystCitations(extractInlineCitations(source)));
    } else if (Array.isArray(source)) {
      for (const item of source) {
        if (typeof item === 'string') {
          extracted.push(...normalizeCanonicalAnalystCitations(extractInlineCitations(item)));
        }
      }
    }
  }
  return normalizeAnalystCitations([...normalizedRaw, ...extracted]);
}
