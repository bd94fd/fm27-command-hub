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
  | { type: 'bold-italic'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string };

const DIVIDER_PATTERN = /^(?:---+|\*\*\*+|___+)$/;
const NUMBERED_LIST_PATTERN = /^(\d+)[.)]\s+(.+)$/;
const INLINE_CODE_PATTERN = /(`[^`\n]+`)/g;
const INLINE_EMPHASIS_PATTERN = /(\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;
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
    if (line.startsWith('# ')) {
      blocks.push({ type: 'h2', text: line.replace(/^#\s+/, '') });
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

export interface AnalystBulletListItem {
  text: string;
  depth: number;
  children: AnalystBulletListItem[];
}

export interface AnalystNumberedListItem {
  index: string;
  text: string;
}

export type AnalystMarkdownRenderGroup =
  | Exclude<AnalystMarkdownBlock, { type: 'bullet' } | { type: 'numbered' }>
  | { type: 'bullet-list'; items: AnalystBulletListItem[] }
  | { type: 'numbered-list'; start: number; items: AnalystNumberedListItem[] };

function buildBulletTree(
  rawBullets: Array<{ text: string; depth: number }>,
): AnalystBulletListItem[] {
  const roots: AnalystBulletListItem[] = [];
  const stack: AnalystBulletListItem[] = [];

  for (const bullet of rawBullets) {
    const node: AnalystBulletListItem = {
      text: bullet.text,
      depth: bullet.depth,
      children: [],
    };
    while (stack.length > 0 && stack[stack.length - 1].depth >= bullet.depth) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    stack.push(node);
  }

  return roots;
}

/**
 * Groups consecutive `bullet` and `numbered` blocks into semantic list groups
 * so UI renderers emit valid `<ul>`, `<ol>`, and `<li>` structures (WCAG 1.3.1 / G115).
 */
export function groupAnalystMarkdownBlocks(
  blocks: AnalystMarkdownBlock[],
): AnalystMarkdownRenderGroup[] {
  const groups: AnalystMarkdownRenderGroup[] = [];
  let i = 0;

  while (i < blocks.length) {
    const block = blocks[i];
    if (block.type === 'bullet') {
      const run: Array<{ text: string; depth: number }> = [];
      while (i < blocks.length && blocks[i].type === 'bullet') {
        const b = blocks[i] as Extract<AnalystMarkdownBlock, { type: 'bullet' }>;
        run.push({ text: b.text, depth: b.depth });
        i += 1;
      }
      groups.push({ type: 'bullet-list', items: buildBulletTree(run) });
      continue;
    }

    if (block.type === 'numbered') {
      const items: AnalystNumberedListItem[] = [];
      while (i < blocks.length && blocks[i].type === 'numbered') {
        const n = blocks[i] as Extract<AnalystMarkdownBlock, { type: 'numbered' }>;
        items.push({ index: n.index, text: n.text });
        i += 1;
      }
      const parsedStart = Number.parseInt(items[0]?.index ?? '1', 10);
      groups.push({
        type: 'numbered-list',
        start: Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : 1,
        items,
      });
      continue;
    }

    groups.push(block);
    i += 1;
  }

  return groups;
}

/**
 * Splits a single line of Analyst prose into bold-italic, bold, italic, code,
 * and plain text runs so raw `*asterisks*` and `` `backticks` `` never leak
 * onto screen. Inline code spans are isolated first so asterisks inside code
 * or unmatched asterisks before a code span never corrupt tokenization.
 */
export function parseAnalystInlineTokens(text: string): AnalystInlineToken[] {
  if (!text) return [];
  const tokens: AnalystInlineToken[] = [];
  for (const segment of text.split(INLINE_CODE_PATTERN)) {
    if (!segment) continue;
    if (segment.startsWith('`') && segment.endsWith('`') && segment.length > 2) {
      tokens.push({ type: 'code', text: segment.slice(1, -1) });
      continue;
    }
    for (const part of segment.split(INLINE_EMPHASIS_PATTERN)) {
      if (!part) continue;
      if (part.startsWith('***') && part.endsWith('***') && part.length > 6) {
        tokens.push({ type: 'bold-italic', text: part.slice(3, -3) });
      } else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        tokens.push({ type: 'bold', text: part.slice(2, -2) });
      } else if (
        part.startsWith('*') &&
        part.endsWith('*') &&
        !part.startsWith('**') &&
        part.length > 2
      ) {
        tokens.push({ type: 'italic', text: part.slice(1, -1) });
      } else {
        tokens.push({ type: 'text', text: part });
      }
    }
  }
  return tokens;
}
