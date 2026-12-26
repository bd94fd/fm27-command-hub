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
  | { type: 'numbered'; index: string; text: string; depth?: number }
  | { type: 'paragraph'; text: string };

export type AnalystInlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold-italic'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strikethrough'; text: string }
  | { type: 'link'; text: string; href: string };

const DIVIDER_PATTERN = /^(?:---+|\*\*\*+|___+)$/;
const NUMBERED_LIST_PATTERN = /^(\d+)[.)]\s+(.+)$/;
const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{1,}:?$/;
const CODE_FENCE_OPEN_PATTERN = /^(`{3,}|~{3,})(.*)$/;
const ALPHANUMERIC_CHAR_PATTERN = /[\p{L}\p{N}]/u;
const MAX_LIST_DEPTH = 2;

function findClosingBacktick(text: string, openIndex: number): number {
  const close = text.indexOf('`', openIndex + 1);
  if (close === -1 || close === openIndex + 1) return -1;
  const newline = text.indexOf('\n', openIndex + 1);
  if (newline !== -1 && newline < close) return -1;
  return close;
}

function measureListDepth(rawLine: string): number {
  const indentMatch = rawLine.match(/^[ \t]*/);
  if (!indentMatch || !indentMatch[0]) return 0;
  let spaces = 0;
  for (const ch of indentMatch[0]) {
    spaces += ch === '\t' ? 2 : 1;
  }
  return Math.min(MAX_LIST_DEPTH, Math.floor(spaces / 2));
}

function isClosingCodeFence(trimmedLine: string, fenceChar: string, minLength: number): boolean {
  if (trimmedLine.length < minLength) return false;
  for (let idx = 0; idx < trimmedLine.length; idx += 1) {
    if (trimmedLine[idx] !== fenceChar) return false;
  }
  return true;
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
      const fenceMarker = fenceOpenMatch[1];
      const fenceChar = fenceMarker[0];
      const infoString = fenceOpenMatch[2];
      // Backtick code fences cannot contain backticks in their info string (CommonMark).
      if (fenceChar !== '`' || !infoString.includes('`')) {
        const language = infoString.trim().split(/\s+/)[0] || undefined;
        const codeLines: string[] = [];
        let j = i + 1;
        let closed = false;
        while (j < rawLines.length) {
          if (isClosingCodeFence(rawLines[j].trim(), fenceChar, fenceMarker.length)) {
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
        depth: measureListDepth(rawLine),
      });
      i += 1;
      continue;
    }
    const numberedMatch = line.match(NUMBERED_LIST_PATTERN);
    if (numberedMatch) {
      const depth = measureListDepth(rawLine);
      blocks.push({
        type: 'numbered',
        index: numberedMatch[1],
        text: numberedMatch[2],
        ...(depth > 0 ? { depth } : {}),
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

export type AnalystNestedListGroup =
  | { type: 'bullet-list'; items: AnalystBulletListItem[] }
  | { type: 'numbered-list'; start: number; items: AnalystNumberedListItem[] };

export interface AnalystBulletListItem {
  text: string;
  depth: number;
  children: AnalystBulletListItem[];
  nestedLists?: AnalystNestedListGroup[];
}

export interface AnalystNumberedListItem {
  index: string;
  text: string;
  children?: AnalystNestedListGroup[];
}

export type AnalystMarkdownRenderGroup =
  | Exclude<AnalystMarkdownBlock, { type: 'bullet' } | { type: 'numbered' }>
  | { type: 'bullet-list'; items: AnalystBulletListItem[] }
  | { type: 'numbered-list'; start: number; items: AnalystNumberedListItem[] };

type ListBlock = Extract<AnalystMarkdownBlock, { type: 'bullet' } | { type: 'numbered' }>;

function isListBlock(block: AnalystMarkdownBlock): block is ListBlock {
  return block.type === 'bullet' || block.type === 'numbered';
}

function getListBlockDepth(block: ListBlock): number {
  return block.type === 'bullet' ? block.depth : (block.depth ?? 0);
}

function groupListSlice(listBlocks: ListBlock[]): AnalystNestedListGroup[] {
  const groups: AnalystNestedListGroup[] = [];
  let i = 0;

  while (i < listBlocks.length) {
    const current = listBlocks[i];
    const baseDepth = getListBlockDepth(current);

    if (current.type === 'bullet') {
      const items: AnalystBulletListItem[] = [];
      while (i < listBlocks.length) {
        const block = listBlocks[i];
        const depth = getListBlockDepth(block);
        if (block.type === 'bullet' && depth <= baseDepth) {
          if (depth < baseDepth && items.length > 0) break;
          const item: AnalystBulletListItem = {
            text: block.text,
            depth: block.depth,
            children: [],
          };
          i += 1;
          const childBlocks: ListBlock[] = [];
          while (i < listBlocks.length && getListBlockDepth(listBlocks[i]) > block.depth) {
            childBlocks.push(listBlocks[i]);
            i += 1;
          }
          if (childBlocks.length > 0) {
            const childGroups = groupListSlice(childBlocks);
            for (const childGroup of childGroups) {
              if (childGroup.type === 'bullet-list' && !item.nestedLists) {
                item.children.push(...childGroup.items);
              } else {
                if (!item.nestedLists) item.nestedLists = [];
                item.nestedLists.push(childGroup);
              }
            }
          }
          items.push(item);
          continue;
        }
        break;
      }
      if (items.length > 0) {
        groups.push({ type: 'bullet-list', items });
      }
      continue;
    }

    const items: AnalystNumberedListItem[] = [];
    while (i < listBlocks.length) {
      const block = listBlocks[i];
      const depth = getListBlockDepth(block);
      if (block.type === 'numbered' && depth <= baseDepth) {
        if (depth < baseDepth && items.length > 0) break;
        const item: AnalystNumberedListItem = {
          index: block.index,
          text: block.text,
        };
        i += 1;
        const childBlocks: ListBlock[] = [];
        while (i < listBlocks.length && getListBlockDepth(listBlocks[i]) > depth) {
          childBlocks.push(listBlocks[i]);
          i += 1;
        }
        if (childBlocks.length > 0) {
          item.children = groupListSlice(childBlocks);
        }
        items.push(item);
        continue;
      }
      break;
    }
    if (items.length > 0) {
      const parsedStart = Number.parseInt(items[0]?.index ?? '1', 10);
      groups.push({
        type: 'numbered-list',
        start: Number.isFinite(parsedStart) && parsedStart > 0 ? parsedStart : 1,
        items,
      });
    }
  }

  return groups;
}

/**
 * Groups consecutive `bullet` and `numbered` blocks into semantic list groups
 * so UI renderers emit valid `<ul>`, `<ol>`, and `<li>` structures (WCAG 1.3.1 / G115).
 * Indented sub-bullets and nested numbered items attach recursively as children
 * of their parent item without splitting the outer ordered list.
 */
export function groupAnalystMarkdownBlocks(
  blocks: AnalystMarkdownBlock[],
): AnalystMarkdownRenderGroup[] {
  const groups: AnalystMarkdownRenderGroup[] = [];
  let i = 0;

  while (i < blocks.length) {
    const block = blocks[i];
    if (isListBlock(block)) {
      const run: ListBlock[] = [];
      while (i < blocks.length && isListBlock(blocks[i])) {
        run.push(blocks[i] as ListBlock);
        i += 1;
      }
      groups.push(...groupListSlice(run));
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

type EmphasisBaseType = 'text' | 'bold' | 'italic' | 'bold-italic';

function pushCoalescedToken(
  tokens: AnalystInlineToken[],
  type: EmphasisBaseType,
  text: string,
): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type) {
    last.text += text;
    return;
  }
  tokens.push({ type, text });
}

function findClosingSingleDelim(text: string, openIndex: number, delim: '*' | '_'): number {
  let j = openIndex + 1;
  while (j < text.length) {
    if (text[j] === '`') {
      const codeEnd = findClosingBacktick(text, j);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (text[j] === delim) {
      // Handle `*italic **bold***` or `_italic __bold___` where 3 delimiters close both inner bold and outer italic.
      if (
        text[j + 1] === delim &&
        text[j + 2] === delim &&
        j > openIndex + 1 &&
        !/\s/.test(text[j - 1]) &&
        !isAlphanumericChar(text[j + 3])
      ) {
        return j + 2;
      }
      // Skip inner double delimiter (`**` or `__`) so nested bold inside italic does not prematurely close the outer italic.
      if (text[j + 1] === delim) {
        j += 2;
        continue;
      }
      const prev = text[j - 1];
      const next = text[j + 1];
      if (prev !== delim && !/\s/.test(prev) && next !== delim && !isAlphanumericChar(next)) {
        return j;
      }
    }
    j += 1;
  }
  return -1;
}

function findClosingDoubleDelim(text: string, openIndex: number, delim: '*' | '_'): number {
  let j = openIndex + 2;
  while (j < text.length - 1) {
    if (text[j] === '`') {
      const codeEnd = findClosingBacktick(text, j);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (text[j] === delim && text[j + 1] === delim) {
      // Handle `**bold *italic***` or `__bold _italic___` where 3 delimiters end both inner italic and outer bold.
      if (
        text[j + 2] === delim &&
        j > openIndex + 2 &&
        !/\s/.test(text[j - 1]) &&
        (delim !== '_' || !isAlphanumericChar(text[j + 3]))
      ) {
        return j + 1;
      }
      if (
        j > openIndex + 2 &&
        !/\s/.test(text[j - 1]) &&
        (delim !== '_' || !isAlphanumericChar(text[j + 2]))
      ) {
        return j;
      }
    }
    j += 1;
  }
  return -1;
}

function findClosingTripleDelim(text: string, openIndex: number, delim: '*' | '_'): number {
  let j = openIndex + 3;
  while (j < text.length - 2) {
    if (text[j] === '`') {
      const codeEnd = findClosingBacktick(text, j);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (text[j] === delim && text[j + 1] === delim && text[j + 2] === delim) {
      if (
        j > openIndex + 3 &&
        !/\s/.test(text[j - 1]) &&
        (delim !== '_' || !isAlphanumericChar(text[j + 3]))
      ) {
        return j;
      }
    }
    j += 1;
  }
  return -1;
}

function findClosingStrikethrough(text: string, openIndex: number): number {
  let j = openIndex + 2;
  while (j < text.length - 1) {
    if (text[j] === '`') {
      const codeEnd = findClosingBacktick(text, j);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (text[j] === '~' && text[j + 1] === '~') {
      if (j > openIndex + 2 && !/\s/.test(text[j - 1])) {
        return j;
      }
    }
    j += 1;
  }
  return -1;
}

function parseSafeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function parseInlineLinkAt(
  text: string,
  openBracketIndex: number,
): { label: string; href: string; nextIndex: number } | null {
  let j = openBracketIndex + 1;
  let closeBracket = -1;
  while (j < text.length) {
    const ch = text[j];
    if (ch === '\n' || ch === '[') return null;
    if (ch === '`') {
      const codeEnd = findClosingBacktick(text, j);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (ch === ']') {
      closeBracket = j;
      break;
    }
    j += 1;
  }
  if (closeBracket === -1 || closeBracket === openBracketIndex + 1) return null;
  if (text[closeBracket + 1] !== '(') return null;

  const urlStart = closeBracket + 2;
  let k = urlStart;
  let parenDepth = 0;
  let closeParen = -1;
  while (k < text.length) {
    const ch = text[k];
    if (ch === '\n') return null;
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      if (parenDepth === 0) {
        closeParen = k;
        break;
      }
      parenDepth -= 1;
    }
    k += 1;
  }
  if (closeParen === -1) return null;

  const label = text.slice(openBracketIndex + 1, closeBracket).trim();
  const rawUrl = text.slice(urlStart, closeParen);
  if (!label) return null;
  const safeHref = parseSafeHttpUrl(rawUrl);
  if (!safeHref) return null;

  return {
    label,
    href: safeHref,
    nextIndex: closeParen + 1,
  };
}

function findNextSpecialIndex(segment: string, startIndex: number): number {
  let end = segment.length;
  for (const ch of ['*', '_', '~', '`', '['] as const) {
    const idx = segment.indexOf(ch, startIndex);
    if (idx !== -1 && idx < end) end = idx;
  }
  return end;
}

function tokenizeEmphasisSegment(
  segment: string,
  baseType: EmphasisBaseType,
  tokens: AnalystInlineToken[],
): void {
  let i = 0;
  while (i < segment.length) {
    const ch = segment[i];

    if (ch === '`') {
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

    if (ch === '[') {
      const parsedLink = parseInlineLinkAt(segment, i);
      if (parsedLink) {
        tokens.push({ type: 'link', text: parsedLink.label, href: parsedLink.href });
        i = parsedLink.nextIndex;
        continue;
      }
      pushCoalescedToken(tokens, baseType, '[');
      i += 1;
      continue;
    }

    if (ch === '~') {
      if (
        segment.startsWith('~~', i) &&
        i + 2 < segment.length &&
        !/\s/.test(segment[i + 2]) &&
        segment[i + 2] !== '~'
      ) {
        const close = findClosingStrikethrough(segment, i);
        if (close !== -1) {
          tokens.push({ type: 'strikethrough', text: segment.slice(i + 2, close) });
          i = close + 2;
          continue;
        }
        pushCoalescedToken(tokens, baseType, '~~');
        i += 2;
        continue;
      }
      pushCoalescedToken(tokens, baseType, '~');
      i += 1;
      continue;
    }

    if (ch !== '*' && ch !== '_') {
      const end = findNextSpecialIndex(segment, i);
      pushCoalescedToken(tokens, baseType, segment.slice(i, end));
      i = end;
      continue;
    }

    const delim: '*' | '_' = ch;
    const isWordBoundarySafe = delim !== '_' || !isAlphanumericChar(segment[i - 1]);
    const triple = delim + delim + delim;
    const dbl = delim + delim;

    if (
      isWordBoundarySafe &&
      baseType === 'text' &&
      segment.startsWith(triple, i) &&
      i + 3 < segment.length &&
      !/\s/.test(segment[i + 3]) &&
      segment[i + 3] !== delim
    ) {
      const close = findClosingTripleDelim(segment, i, delim);
      if (close !== -1) {
        const inner = segment.slice(i + 3, close);
        tokenizeEmphasisSegment(inner, 'bold-italic', tokens);
        i = close + 3;
        continue;
      }
    }

    if (
      isWordBoundarySafe &&
      (baseType === 'text' || baseType === 'italic') &&
      segment.startsWith(dbl, i) &&
      i + 2 < segment.length &&
      !/\s/.test(segment[i + 2]) &&
      segment[i + 2] !== delim
    ) {
      const close = findClosingDoubleDelim(segment, i, delim);
      if (close !== -1) {
        const inner = segment.slice(i + 2, close);
        tokenizeEmphasisSegment(inner, baseType === 'italic' ? 'bold-italic' : 'bold', tokens);
        i = close + 2;
        continue;
      }
      pushCoalescedToken(tokens, baseType, dbl);
      i += 2;
      continue;
    }

    if (
      (baseType === 'text' || baseType === 'bold') &&
      segment[i] === delim &&
      segment[i + 1] !== delim &&
      i + 1 < segment.length &&
      !/\s/.test(segment[i + 1]) &&
      !isAlphanumericChar(segment[i - 1])
    ) {
      const close = findClosingSingleDelim(segment, i, delim);
      if (close !== -1) {
        const inner = segment.slice(i + 1, close);
        tokenizeEmphasisSegment(inner, baseType === 'bold' ? 'bold-italic' : 'italic', tokens);
        i = close + 1;
        continue;
      }
    }

    pushCoalescedToken(tokens, baseType, delim);
    i += 1;
  }
}

/**
 * Splits a single line of Analyst prose into bold-italic, bold, italic, code,
 * strikethrough, safe http(s) link, and plain text runs so raw Markdown markers
 * never leak onto screen. Backticked code spans are skipped when matching
 * closing emphasis delimiters, underscore emphasis enforces word boundaries so
 * `snake_case` stays literal, and unsafe link schemes stay plain text.
 */
export function parseAnalystInlineTokens(text: string): AnalystInlineToken[] {
  if (!text) return [];
  const tokens: AnalystInlineToken[] = [];
  tokenizeEmphasisSegment(text, 'text', tokens);
  return tokens;
}
