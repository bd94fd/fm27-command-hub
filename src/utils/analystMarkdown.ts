import { stripInlineCitations } from './analystCitations';

export type AnalystMarkdownBlock =
  | { type: 'spacer' }
  | { type: 'divider' }
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'h4'; text: string }
  | { type: 'bullet'; text: string }
  | { type: 'numbered'; index: string; text: string }
  | { type: 'paragraph'; text: string };

export type AnalystInlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string };

const DIVIDER_PATTERN = /^(?:---+|\*\*\*+|___+)$/;
const NUMBERED_LIST_PATTERN = /^(\d+)[.)]\s+(.+)$/;
const INLINE_TOKEN_PATTERN = /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;

/**
 * Parses Analyst markdown into clean structural blocks while stripping
 * redundant inline `[Hub · ...]` citation brackets (which already appear in
 * the structured "Grounded in" footer chips).
 */
export function parseAnalystMarkdownBlocks(
  markdown?: string | null
): AnalystMarkdownBlock[] {
  const cleaned = stripInlineCitations(markdown);
  if (!cleaned.trim()) return [];

  const blocks: AnalystMarkdownBlock[] = [];
  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      if (blocks.length > 0 && blocks[blocks.length - 1].type !== 'spacer') {
        blocks.push({ type: 'spacer' });
      }
      continue;
    }

    if (DIVIDER_PATTERN.test(line)) {
      blocks.push({ type: 'divider' });
      continue;
    }
    if (line.startsWith('#### ')) {
      blocks.push({ type: 'h4', text: line.replace(/^####\s+/, '') });
      continue;
    }
    if (line.startsWith('### ')) {
      blocks.push({ type: 'h3', text: line.replace(/^###\s+/, '') });
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push({ type: 'h2', text: line.replace(/^##\s+/, '') });
      continue;
    }
    if (line.startsWith('* ') || line.startsWith('- ')) {
      blocks.push({ type: 'bullet', text: line.replace(/^[*-]\s+/, '') });
      continue;
    }
    const numberedMatch = line.match(NUMBERED_LIST_PATTERN);
    if (numberedMatch) {
      blocks.push({
        type: 'numbered',
        index: numberedMatch[1],
        text: numberedMatch[2],
      });
      continue;
    }
    blocks.push({ type: 'paragraph', text: line });
  }

  while (blocks.length > 0 && blocks[blocks.length - 1].type === 'spacer') {
    blocks.pop();
  }
  return blocks;
}

/**
 * Splits a single line of Analyst prose into bold, italic, code, and plain
 * text runs so raw `*asterisks*` and `` `backticks` `` never leak onto screen.
 */
export function parseAnalystInlineTokens(text: string): AnalystInlineToken[] {
  if (!text) return [];
  const tokens: AnalystInlineToken[] = [];
  for (const part of text.split(INLINE_TOKEN_PATTERN)) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      tokens.push({ type: 'bold', text: part.slice(2, -2) });
    } else if (
      part.startsWith('*') &&
      part.endsWith('*') &&
      !part.startsWith('**') &&
      part.length > 2
    ) {
      tokens.push({ type: 'italic', text: part.slice(1, -1) });
    } else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      tokens.push({ type: 'code', text: part.slice(1, -1) });
    } else {
      tokens.push({ type: 'text', text: part });
    }
  }
  return tokens;
}
