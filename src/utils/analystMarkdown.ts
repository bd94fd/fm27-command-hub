import { stripInlineCitations } from './analystCitations';

export type AnalystMarkdownBlock =
  | { type: 'spacer' }
  | { type: 'divider' }
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'h4'; text: string }
  | { type: 'blockquote'; text: string }
  | { type: 'code-block'; code: string; language?: string }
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
const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{1,}:?$/;
const CODE_FENCE_OPEN_PATTERN = /^`{3,}([^`]*)$/;
const CODE_FENCE_CLOSE_PATTERN = /^`{3,}$/;
const ALPHANUMERIC_CHAR_PATTERN = /[\p{L}\p{N}]/u;
const MAX_BULLET_DEPTH = 2;

function findClosingBacktick(text: string, openIndex: number): number {
  const close = text.indexOf('`', openIndex + 1);
  if (close === -1 || close === openIndex + 1) return -1;
  const newline = text.indexOf('\n', openIndex + 1);
  if (newline !== -1 && newline < close) return -1;
  return close;
}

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
  if (inner.endsWith('|')) {
    let backslashes = 0;
    for (let k = inner.length - 2; k >= 0 && inner[k] === '\\'; k -= 1) {
      backslashes += 1;
    }
    if (backslashes % 2 === 0) {
      inner = inner.slice(0, -1);
    }
  }
  const cells: string[] = [];
  let current = '';
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') {
      current += '|';
      i += 2;
      continue;
    }
    if (ch === '`') {
      const codeEnd = findClosingBacktick(inner, i);
      if (codeEnd !== -1) {
        current += inner.slice(i, codeEnd + 1);
        i = codeEnd + 1;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  cells.push(current.trim());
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

    const fenceOpenMatch = line.match(CODE_FENCE_OPEN_PATTERN);
    if (fenceOpenMatch) {
      const language = fenceOpenMatch[1].trim().split(/\s+/)[0] || undefined;
      const codeLines: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < rawLines.length) {
        if (CODE_FENCE_CLOSE_PATTERN.test(rawLines[j].trim())) {
          closed = true;
          j += 1;
          break;
        }
        codeLines.push(rawLines[j]);
        j += 1;
      }
      if (closed || codeLines.length > 0) {
        blocks.push({
          type: 'code-block',
          code: codeLines.join('\n'),
          ...(language ? { language } : {}),
        });
      }
      i = j;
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
    if (/^#{4,6} /.test(line)) {
      blocks.push({ type: 'h4', text: line.replace(/^#{4,6}\s+/, '') });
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

function isAlphanumericChar(ch: string | undefined): boolean {
  return ch !== undefined && ALPHANUMERIC_CHAR_PATTERN.test(ch);
}

function pushCoalescedToken(
  tokens: AnalystInlineToken[],
  type: AnalystInlineToken['type'],
  text: string,
): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type && type !== 'code') {
    last.text += text;
    return;
  }
  tokens.push({ type, text });
}

function findClosingSingleAsterisk(text: string, openIndex: number): number {
  let j = openIndex + 1;
  while (j < text.length) {
    if (text[j] === '`') {
      const codeEnd = findClosingBacktick(text, j);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (text[j] === '*') {
      const prev = text[j - 1];
      const next = text[j + 1];
      if (prev !== '*' && !/\s/.test(prev) && next !== '*' && !isAlphanumericChar(next)) {
        return j;
      }
    }
    j += 1;
  }
  return -1;
}

function findClosingDoubleAsterisk(text: string, openIndex: number): number {
  let j = openIndex + 2;
  while (j < text.length - 1) {
    if (text[j] === '`') {
      const codeEnd = findClosingBacktick(text, j);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (text[j] === '*' && text[j + 1] === '*') {
      // Handle `**bold *italic***` where `***` ends both inner italic and outer bold.
      if (text[j + 2] === '*' && j > openIndex + 2 && !/\s/.test(text[j - 1])) {
        return j + 1;
      }
      if (j > openIndex + 2 && !/\s/.test(text[j - 1])) {
        return j;
      }
    }
    j += 1;
  }
  return -1;
}

function findClosingTripleAsterisk(text: string, openIndex: number): number {
  let j = openIndex + 3;
  while (j < text.length - 2) {
    if (text[j] === '`') {
      const codeEnd = findClosingBacktick(text, j);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (text[j] === '*' && text[j + 1] === '*' && text[j + 2] === '*') {
      if (j > openIndex + 3 && !/\s/.test(text[j - 1])) {
        return j;
      }
    }
    j += 1;
  }
  return -1;
}

function tokenizeEmphasisSegment(
  segment: string,
  baseType: 'text' | 'bold' | 'italic' | 'bold-italic',
  tokens: AnalystInlineToken[],
): void {
  let i = 0;
  while (i < segment.length) {
    if (segment[i] === '`') {
      const codeEnd = findClosingBacktick(segment, i);
      if (codeEnd !== -1) {
        tokens.push({ type: 'code', text: segment.slice(i + 1, codeEnd) });
        i = codeEnd + 1;
        continue;
      }
      pushCoalescedToken(tokens, baseType, '`');
      i += 1;
      continue;
    }

    if (segment[i] !== '*') {
      const nextStar = segment.indexOf('*', i);
      const nextBacktick = segment.indexOf('`', i);
      let end = segment.length;
      if (nextStar !== -1 && nextStar < end) end = nextStar;
      if (nextBacktick !== -1 && nextBacktick < end) end = nextBacktick;
      pushCoalescedToken(tokens, baseType, segment.slice(i, end));
      i = end;
      continue;
    }

    if (
      baseType === 'text' &&
      segment.startsWith('***', i) &&
      i + 3 < segment.length &&
      !/\s/.test(segment[i + 3]) &&
      segment[i + 3] !== '*'
    ) {
      const close = findClosingTripleAsterisk(segment, i);
      if (close !== -1) {
        const inner = segment.slice(i + 3, close);
        tokenizeEmphasisSegment(inner, 'bold-italic', tokens);
        i = close + 3;
        continue;
      }
    }

    if (
      baseType === 'text' &&
      segment.startsWith('**', i) &&
      i + 2 < segment.length &&
      !/\s/.test(segment[i + 2]) &&
      segment[i + 2] !== '*'
    ) {
      const close = findClosingDoubleAsterisk(segment, i);
      if (close !== -1) {
        const inner = segment.slice(i + 2, close);
        tokenizeEmphasisSegment(inner, 'bold', tokens);
        i = close + 2;
        continue;
      }
      pushCoalescedToken(tokens, baseType, '**');
      i += 2;
      continue;
    }

    if (
      (baseType === 'text' || baseType === 'bold') &&
      segment[i] === '*' &&
      segment[i + 1] !== '*' &&
      i + 1 < segment.length &&
      !/\s/.test(segment[i + 1]) &&
      !isAlphanumericChar(segment[i - 1])
    ) {
      const close = findClosingSingleAsterisk(segment, i);
      if (close !== -1) {
        const inner = segment.slice(i + 1, close);
        tokenizeEmphasisSegment(inner, baseType === 'bold' ? 'bold-italic' : 'italic', tokens);
        i = close + 1;
        continue;
      }
    }

    pushCoalescedToken(tokens, baseType, '*');
    i += 1;
  }
}

/**
 * Splits a single line of Analyst prose into bold-italic, bold, italic, code,
 * and plain text runs so raw `*asterisks*` and `` `backticks` `` never leak
 * onto screen. Backticked code spans are skipped when matching closing
 * emphasis delimiters so asterisks inside code stay inert while emphasis
 * wrapping inline code tokenizes cleanly.
 */
export function parseAnalystInlineTokens(text: string): AnalystInlineToken[] {
  if (!text) return [];
  const tokens: AnalystInlineToken[] = [];
  tokenizeEmphasisSegment(text, 'text', tokens);
  return tokens;
}
