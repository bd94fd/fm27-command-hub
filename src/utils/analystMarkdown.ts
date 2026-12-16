import { stripInlineCitations } from './analystCitations';

export type AnalystMarkdownBlock =
  | { type: 'spacer' }
  | { type: 'divider' }
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'h4'; text: string }
  | { type: 'blockquote'; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'bullet'; text: string; depth: number }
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
const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{3,}:?$/;
const MAX_BULLET_DEPTH = 2;

function measureBulletDepth(rawLine: string): number {
  const indentMatch = rawLine.match(/^[ \t]*/);
  if (!indentMatch || !indentMatch[0]) return 0;
  let spaces = 0;
  for (const ch of indentMatch[0]) {
    spaces += ch === '\t' ? 2 : 1;
  }
  return Math.min(MAX_BULLET_DEPTH, Math.floor(spaces / 2));
}

function parseTableCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes('|')) return null;
  let inner = trimmed;
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|')) inner = inner.slice(0, -1);
  const cells = inner.split('|').map((cell) => cell.trim());
  if (cells.length < 2) return null;
  return cells;
}

function isTableHeaderCandidate(line: string): string[] | null {
  const trimmed = line.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('>') ||
    trimmed.startsWith('- ') ||
    trimmed.startsWith('* ')
  ) {
    return null;
  }
  const cells = parseTableCells(trimmed);
  if (!cells || cells.every((cell) => cell.length === 0)) return null;
  return cells;
}

function isTableSeparatorRow(line: string, expectedCols: number): boolean {
  const cells = parseTableCells(line);
  if (!cells || cells.length !== expectedCols) return false;
  return cells.every((cell) => TABLE_SEPARATOR_CELL_PATTERN.test(cell));
}

/**
 * Parses Analyst markdown into clean structural blocks while stripping
 * redundant inline `[Hub · ...]` citation brackets (which already appear in
 * the structured "Grounded in" footer chips).
 */
export function parseAnalystMarkdownBlocks(markdown?: string | null): AnalystMarkdownBlock[] {
  const cleaned = stripInlineCitations(markdown);
  if (!cleaned.trim()) return [];

  const rawLines = cleaned.split('\n');
  const blocks: AnalystMarkdownBlock[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const rawLine = rawLines[i];
    const line = rawLine.trim();
    if (!line) {
      if (blocks.length > 0 && blocks[blocks.length - 1].type !== 'spacer') {
        blocks.push({ type: 'spacer' });
      }
      i += 1;
      continue;
    }

    const headerCells = isTableHeaderCandidate(line);
    if (
      headerCells &&
      i + 1 < rawLines.length &&
      isTableSeparatorRow(rawLines[i + 1], headerCells.length)
    ) {
      const rows: string[][] = [];
      let j = i + 2;
      while (j < rawLines.length) {
        const rowLine = rawLines[j].trim();
        if (
          !rowLine ||
          DIVIDER_PATTERN.test(rowLine) ||
          rowLine.startsWith('#') ||
          rowLine.startsWith('>')
        ) {
          break;
        }
        const rowCells = parseTableCells(rowLine);
        if (!rowCells) break;
        const normalizedRow = headerCells.map((_, colIdx) => rowCells[colIdx] ?? '');
        rows.push(normalizedRow);
        j += 1;
      }
      blocks.push({ type: 'table', headers: headerCells, rows });
      i = j;
      continue;
    }

    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      let j = i;
      while (j < rawLines.length) {
        const quoteLine = rawLines[j].trim();
        if (!quoteLine.startsWith('>')) break;
        const text = quoteLine.replace(/^>\s?/, '').trim();
        if (text) quoteLines.push(text);
        j += 1;
      }
      if (quoteLines.length > 0) {
        blocks.push({ type: 'blockquote', text: quoteLines.join(' ') });
      }
      i = j;
      continue;
    }

    if (DIVIDER_PATTERN.test(line)) {
      blocks.push({ type: 'divider' });
      i += 1;
      continue;
    }
    if (line.startsWith('#### ')) {
      blocks.push({ type: 'h4', text: line.replace(/^####\s+/, '') });
      i += 1;
      continue;
    }
    if (line.startsWith('### ')) {
      blocks.push({ type: 'h3', text: line.replace(/^###\s+/, '') });
      i += 1;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push({ type: 'h2', text: line.replace(/^##\s+/, '') });
      i += 1;
      continue;
    }
    if (line.startsWith('* ') || line.startsWith('- ')) {
      blocks.push({
        type: 'bullet',
        text: line.replace(/^[*-]\s+/, ''),
        depth: measureBulletDepth(rawLine),
      });
      i += 1;
      continue;
    }
    const numberedMatch = line.match(NUMBERED_LIST_PATTERN);
    if (numberedMatch) {
      blocks.push({
        type: 'numbered',
        index: numberedMatch[1],
        text: numberedMatch[2],
      });
      i += 1;
      continue;
    }
    blocks.push({ type: 'paragraph', text: line });
    i += 1;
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
