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
  | { type: 'strikethrough'; text: string; children?: AnalystInlineToken[] }
  | { type: 'link'; text: string; href: string; title?: string; children?: AnalystInlineToken[] };

const DIVIDER_PATTERN = /^(?:---+|\*\*\*+|___+)$/;
const NUMBERED_LIST_PATTERN = /^(\d+)[.)]\s+(.+)$/;
const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{1,}:?$/;
const CODE_FENCE_OPEN_PATTERN = /^(`{3,}|~{3,})(.*)$/;
const LINK_TARGET_PATTERN =
  /^(?:<([^\s<>]+)>|(\S+))(?:\s+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|\(((?:\\.|[^()\\])*)\)))?$/;
const SPECIAL_INLINE_PATTERN = /[*_~`[]/g;
const ALPHANUMERIC_CHAR_PATTERN = /[\p{L}\p{N}]/u;
const MAX_LIST_DEPTH = 2;
const MAX_INLINE_RECURSION_DEPTH = 6;

function findClosingBacktick(text: string, openIndex: number): number {
  const close = text.indexOf('`', openIndex + 1);
  if (close === -1 || close === openIndex + 1) return -1;
  const newline = text.indexOf('\n', openIndex + 1);
  return newline !== -1 && newline < close ? -1 : close;
}

function measureListDepth(rawLine: string): number {
  const width = rawLine.match(/^[ \t]*/)?.[0].replace(/\t/g, '  ').length ?? 0;
  return Math.min(MAX_LIST_DEPTH, Math.floor(width / 2));
}

function parseTableCells(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes('|')) return null;
  let inner = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed;
  const trailingPipe = inner.match(/\\*\|$/);
  if (trailingPipe && trailingPipe[0].length % 2 === 1) inner = inner.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < inner.length;) {
    const afterCode = nextAfterBacktick(inner, i);
    if (afterCode !== -1) {
      current += inner.slice(i, afterCode);
      i = afterCode;
    } else if (inner[i] === '\\' && inner[i + 1] === '|') {
      current += '|';
      i += 2;
    } else if (inner[i] === '|') {
      cells.push(current.trim());
      current = '';
      i += 1;
    } else {
      current += inner[i++];
    }
  }
  cells.push(current.trim());
  return cells.length < 2 ? null : cells;
}

function matchCodeFenceOpen(
  line: string,
): { marker: string; char: string; infoString: string } | null {
  const match = line.match(CODE_FENCE_OPEN_PATTERN);
  if (!match) return null;
  const marker = match[1];
  const char = marker[0];
  const infoString = match[2];
  // Backtick code fences cannot contain backticks in their info string (CommonMark).
  if (char === '`' && infoString.includes('`')) return null;
  return { marker, char, infoString };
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

    const fenceOpen = matchCodeFenceOpen(line);
    if (fenceOpen) {
      const { marker: fenceMarker, char: fenceChar, infoString } = fenceOpen;
      const language = infoString.trim().split(/\s+/)[0] || undefined;
      const codeLines: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < rawLines.length) {
        const t = rawLines[j].trim();
        if (t.length >= fenceMarker.length && t === fenceChar.repeat(t.length)) {
          closed = true;
          j += 1;
          break;
        }
        codeLines.push(rawLines[j++]);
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

    const headerCells = /^(?:[#>]|[-*] )/.test(line) ? null : parseTableCells(line);
    const sepCells =
      headerCells?.some(Boolean) && i + 1 < rawLines.length
        ? parseTableCells(rawLines[i + 1])
        : null;
    if (
      headerCells &&
      sepCells &&
      sepCells.length === headerCells.length &&
      sepCells.every((cell) => TABLE_SEPARATOR_CELL_PATTERN.test(cell))
    ) {
      const rows: string[][] = [];
      let j = i + 2;
      while (j < rawLines.length) {
        const rowLine = rawLines[j].trim();
        if (
          !rowLine ||
          DIVIDER_PATTERN.test(rowLine) ||
          rowLine.startsWith('#') ||
          rowLine.startsWith('>') ||
          rowLine.startsWith('- ') ||
          rowLine.startsWith('* ') ||
          NUMBERED_LIST_PATTERN.test(rowLine) ||
          matchCodeFenceOpen(rowLine) !== null
        ) {
          break;
        }
        const rowCells = parseTableCells(rowLine);
        if (!rowCells) break;
        rows.push(headerCells.map((_, colIdx) => rowCells[colIdx] ?? ''));
        j += 1;
      }
      blocks.push({ type: 'table', headers: headerCells, rows });
      i = j;
      continue;
    }

    if (line[0] === '>') {
      const quoteLines: string[] = [];
      while (i < rawLines.length && rawLines[i].trim().startsWith('>')) {
        const text = rawLines[i++].trim().replace(/^>\s?/, '').trim();
        if (text) quoteLines.push(text);
      }
      if (quoteLines.length > 0) blocks.push({ type: 'blockquote', text: quoteLines.join(' ') });
      continue;
    }

    if (DIVIDER_PATTERN.test(line)) {
      blocks.push({ type: 'divider' });
      i += 1;
      continue;
    }
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push({
        type: level >= 4 ? 'h4' : level === 3 ? 'h3' : 'h2',
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }
    if (line.startsWith('* ') || line.startsWith('- ')) {
      blocks.push({
        type: 'bullet',
        text: line.slice(2).trimStart(),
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

  const collectChildGroups = (parentDepth: number): AnalystNestedListGroup[] => {
    const childBlocks: ListBlock[] = [];
    while (i < listBlocks.length && getListBlockDepth(listBlocks[i]) > parentDepth) {
      childBlocks.push(listBlocks[i++]);
    }
    return childBlocks.length > 0 ? groupListSlice(childBlocks) : [];
  };

  while (i < listBlocks.length) {
    const baseType = listBlocks[i].type;
    const baseDepth = getListBlockDepth(listBlocks[i]);

    if (baseType === 'bullet') {
      const items: AnalystBulletListItem[] = [];
      while (i < listBlocks.length) {
        const block = listBlocks[i];
        if (
          block.type !== 'bullet' ||
          block.depth > baseDepth ||
          (block.depth < baseDepth && items.length > 0)
        ) {
          break;
        }
        const item: AnalystBulletListItem = { text: block.text, depth: block.depth, children: [] };
        i += 1;
        for (const childGroup of collectChildGroups(block.depth)) {
          if (childGroup.type === 'bullet-list' && !item.nestedLists) {
            item.children.push(...childGroup.items);
          } else {
            (item.nestedLists ??= []).push(childGroup);
          }
        }
        items.push(item);
      }
      if (items.length > 0) groups.push({ type: 'bullet-list', items });
      continue;
    }

    const items: AnalystNumberedListItem[] = [];
    while (i < listBlocks.length) {
      const block = listBlocks[i];
      const depth = getListBlockDepth(block);
      if (
        block.type !== 'numbered' ||
        depth > baseDepth ||
        (depth < baseDepth && items.length > 0)
      ) {
        break;
      }
      const item: AnalystNumberedListItem = { index: block.index, text: block.text };
      i += 1;
      const children = collectChildGroups(depth);
      if (children.length > 0) item.children = children;
      items.push(item);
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

function nextAfterBacktick(text: string, idx: number): number {
  if (text[idx] !== '`') return -1;
  const end = findClosingBacktick(text, idx);
  return end === -1 ? -1 : end + 1;
}

function findClosingDelim(
  text: string,
  openIndex: number,
  delim: '*' | '_' | '~',
  count: 1 | 2 | 3,
  searchStart = openIndex + count,
): number {
  const limit = text.length - (count - 1);
  let j = searchStart;
  while (j < limit) {
    const afterCode = nextAfterBacktick(text, j);
    if (afterCode !== -1) {
      j = afterCode;
      continue;
    }
    if (text[j] === delim) {
      const prev = text[j - 1];
      const hasDouble = text[j + 1] === delim;
      const hasTriple = hasDouble && text[j + 2] === delim;
      const nonSpaceBefore = j > openIndex + count && !/\s/.test(prev);
      const boundaryOk = (afterIdx: number) => delim !== '_' || !isAlphanumericChar(text[afterIdx]);

      if (count === 1) {
        if (hasTriple && nonSpaceBefore && !isAlphanumericChar(text[j + 3])) return j + 2;
        if (hasDouble) {
          j += 2;
          continue;
        }
        if (prev !== delim && !/\s/.test(prev) && !isAlphanumericChar(text[j + 1])) return j;
      } else if (count === 2 && hasDouble && nonSpaceBefore) {
        if (delim !== '~' && hasTriple && boundaryOk(j + 3)) return j + 1;
        if (boundaryOk(j + 2)) return j;
      } else if (count === 3 && hasTriple && nonSpaceBefore && boundaryOk(j + 3)) {
        return j;
      }
    }
    j += 1;
  }
  return -1;
}

function parseSafeHttpUrl(rawTarget: string): { href: string; title?: string } | null {
  const match = rawTarget.trim().match(LINK_TARGET_PATTERN);
  if (!match) return null;
  try {
    const { protocol, href } = new URL(match[1] ?? match[2]);
    if (protocol !== 'http:' && protocol !== 'https:') return null;
    const title = (match[3] ?? match[4] ?? match[5])?.replace(/\\(.)/g, '$1');
    return title ? { href, title } : { href };
  } catch {
    return null;
  }
}

function parseInlineLinkAt(
  text: string,
  openBracketIndex: number,
): { label: string; href: string; title?: string; nextIndex: number } | null {
  let j = openBracketIndex + 1;
  let closeBracket = -1;
  while (j < text.length) {
    const ch = text[j];
    if (ch === '\n' || ch === '[') return null;
    const afterCode = nextAfterBacktick(text, j);
    if (afterCode !== -1) {
      j = afterCode;
      continue;
    }
    if (ch === ']') {
      closeBracket = j;
      break;
    }
    j += 1;
  }
  if (closeBracket <= openBracketIndex + 1 || text[closeBracket + 1] !== '(') return null;

  const urlStart = closeBracket + 2;
  let k = urlStart;
  let parenDepth = 0;
  let inQuote = '';
  let closeParen = -1;
  while (k < text.length) {
    const ch = text[k];
    if (ch === '\n') return null;
    if (inQuote) {
      if (ch === '\\' && k + 1 < text.length) k += 1;
      else if (ch === inQuote) inQuote = '';
    } else if ((ch === '"' || ch === "'") && k > urlStart && /\s/.test(text[k - 1])) {
      inQuote = ch;
    } else if (ch === '(') {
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
  const safeTarget = label ? parseSafeHttpUrl(text.slice(urlStart, closeParen)) : null;
  return safeTarget ? { label, ...safeTarget, nextIndex: closeParen + 1 } : null;
}

function findNextSpecialIndex(segment: string, startIndex: number): number {
  SPECIAL_INLINE_PATTERN.lastIndex = startIndex;
  return SPECIAL_INLINE_PATTERN.exec(segment)?.index ?? segment.length;
}

function tokenizeEmphasisSegment(
  segment: string,
  baseType: EmphasisBaseType,
  tokens: AnalystInlineToken[],
  depth = 0,
  inLink = false,
): void {
  if (!segment) return;
  if (depth >= MAX_INLINE_RECURSION_DEPTH) {
    pushCoalescedToken(tokens, baseType, segment);
    return;
  }

  const emit = (sub: string, nextBase: EmphasisBaseType): void =>
    tokenizeEmphasisSegment(sub, nextBase, tokens, depth + 1, inLink);

  const parseNested = (inner: string, childInLink: boolean) => {
    const children: AnalystInlineToken[] = [];
    tokenizeEmphasisSegment(inner, baseType, children, depth + 1, childInLink);
    const hasChildren =
      children.length > 1 || (children.length === 1 && children[0].type !== 'text');
    return {
      text: flattenAnalystInlineTokens(children) || inner,
      ...(hasChildren ? { children } : {}),
    };
  };

  let i = 0;
  const canOpen = (len: number, ch: string): boolean =>
    segment.startsWith(ch.repeat(len), i) &&
    i + len < segment.length &&
    !/\s/.test(segment[i + len]) &&
    segment[i + len] !== ch;

  while (i < segment.length) {
    const ch = segment[i];

    if (ch === '`') {
      const codeEnd = findClosingBacktick(segment, i);
      if (codeEnd !== -1) {
        tokens.push({ type: 'code', text: segment.slice(i + 1, codeEnd) });
        i = codeEnd + 1;
        continue;
      }
    } else if (ch === '[' && !inLink) {
      const parsedLink = parseInlineLinkAt(segment, i);
      if (parsedLink) {
        tokens.push({
          type: 'link',
          ...parseNested(parsedLink.label, true),
          href: parsedLink.href,
          ...(parsedLink.title ? { title: parsedLink.title } : {}),
        });
        i = parsedLink.nextIndex;
        continue;
      }
    } else if (ch === '~' && canOpen(2, '~')) {
      const close = findClosingDelim(segment, i, '~', 2);
      if (close !== -1) {
        tokens.push({
          type: 'strikethrough',
          ...parseNested(segment.slice(i + 2, close), inLink),
        });
        i = close + 2;
        continue;
      }
      pushCoalescedToken(tokens, baseType, '~~');
      i += 2;
      continue;
    } else if (ch === '*' || ch === '_') {
      const isWordBoundarySafe = ch !== '_' || !isAlphanumericChar(segment[i - 1]);

      if (isWordBoundarySafe && baseType === 'text' && canOpen(3, ch)) {
        const close = findClosingDelim(segment, i, ch, 3);
        if (close !== -1) {
          emit(segment.slice(i + 3, close), 'bold-italic');
          i = close + 3;
          continue;
        }
        // Handle asymmetric triple delimiters (`***bold** and italic*` and `***italic* and bold**`).
        const pair = (innerLen: 1 | 2) => {
          const outerLen = (3 - innerLen) as 1 | 2;
          const c = findClosingDelim(segment, i + outerLen, ch, innerLen);
          const o = c !== -1 ? findClosingDelim(segment, i, ch, outerLen, c + innerLen) : -1;
          return o !== -1 ? ([c, o, innerLen] as const) : null;
        };
        const p2 = pair(2);
        const p1 = pair(1);
        const chosen = p2 && (!p1 || p2[0] < p1[0]) ? p2 : p1;
        if (chosen) {
          const [innerEnd, outerEnd, innerLen] = chosen;
          emit(segment.slice(i + 3, innerEnd), 'bold-italic');
          emit(segment.slice(innerEnd + innerLen, outerEnd), innerLen === 2 ? 'italic' : 'bold');
          i = outerEnd + (3 - innerLen);
          continue;
        }
      }

      if (isWordBoundarySafe && (baseType === 'text' || baseType === 'italic') && canOpen(2, ch)) {
        const close = findClosingDelim(segment, i, ch, 2);
        if (close !== -1) {
          emit(segment.slice(i + 2, close), baseType === 'italic' ? 'bold-italic' : 'bold');
          i = close + 2;
          continue;
        }
        pushCoalescedToken(tokens, baseType, ch + ch);
        i += 2;
        continue;
      }

      if (
        (baseType === 'text' || baseType === 'bold') &&
        !isAlphanumericChar(segment[i - 1]) &&
        canOpen(1, ch)
      ) {
        const close = findClosingDelim(segment, i, ch, 1);
        if (close !== -1) {
          emit(segment.slice(i + 1, close), baseType === 'bold' ? 'bold-italic' : 'italic');
          i = close + 1;
          continue;
        }
      }
    } else if (ch !== '[' && ch !== '~') {
      const end = findNextSpecialIndex(segment, i);
      pushCoalescedToken(tokens, baseType, segment.slice(i, end));
      i = end;
      continue;
    }

    pushCoalescedToken(tokens, baseType, ch);
    i += 1;
  }
}

/**
 * Flattens an Analyst inline token tree into plain text, recursing into
 * nested `strikethrough` and `link` children when present.
 */
export function flattenAnalystInlineTokens(tokens: readonly AnalystInlineToken[]): string {
  let out = '';
  for (const token of tokens) {
    out +=
      (token.type === 'strikethrough' || token.type === 'link') && token.children
        ? flattenAnalystInlineTokens(token.children)
        : token.text;
  }
  return out;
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
  tokenizeEmphasisSegment(text, 'text', tokens, 0, false);
  return tokens;
}

/**
 * Extracts normalized plain text from Analyst Markdown by routing through the
 * shared block and inline parsers so collapsed previews and labels never drift
 * from the main renderer.
 */
export function extractAnalystMarkdownPlainText(markdown?: string | null): string {
  const parts: string[] = [];
  const push = (text: string): void => {
    const plain = text.replace(/\s+/g, ' ').trim();
    if (plain) parts.push(plain);
  };

  for (const block of parseAnalystMarkdownBlocks(markdown)) {
    if (block.type === 'code-block') push(block.code);
    else if (block.type === 'table') {
      for (const cell of [...block.headers, ...block.rows.flat()]) {
        push(flattenAnalystInlineTokens(parseAnalystInlineTokens(cell)));
      }
    } else if ('text' in block) {
      push(flattenAnalystInlineTokens(parseAnalystInlineTokens(block.text)));
    }
  }

  return parts.join(' ');
}
