import { PlayerRecord } from '../types/fm27';
import { clampAttributeValue, type RecruitmentTarget } from '../types/fmSave';
import { inferFm27Roles } from './fm27RoleMatcher';
import { parseFmDate } from './fmDate';
import { isPlaceholderValue, normalizePlayerName } from './displayValue';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatStarRating,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';

export interface ParsedPlayerDelta {
  name: string;
  position?: string;
  apps?: string;
  minutes?: number;
  rating?: number | null;
  goals?: number;
  xG?: number;
  xGPer90?: number;
  assists?: number;
  xA?: number;
  xAPer90?: number;
  drbPer90?: number;
  prPassesPer90?: number;
  hdrPct?: number;
  intPer90?: number;
  tckPct?: number;
  personality?: string;
  age?: number;
  ability?: number;
  potential?: number;
  expires?: string;
  nation?: string;
  club?: string;
  isFreeAgent?: boolean;
  wagePw?: number;
  transferValue?: number;
  attributes?: Partial<PlayerRecord['attributes']>;
}

export type FmExportValidationStatus = 'valid' | 'missing_columns' | 'no_player_rows';

export interface FmExportValidationSummary {
  status: FmExportValidationStatus;
  missingRequirements: string[];
  detectedHeaders: string[];
  message: string | null;
}

export interface ParsedFmExportResult {
  fileName: string;
  format: 'CSV' | 'HTML' | 'RTF_TEXT';
  exportType: 'FM_ATTRIBUTES_TABLE' | 'FM_STATS_TABLE' | 'FM_SCHEDULE_TABLE' | 'FM_GENERIC_TABLE';
  rowCount: number;
  headers: string[];
  parsedPlayers: ParsedPlayerDelta[];
  rawPreviewLines: string[];
  detectedDate: string | null;
  detectedClubName: string | null;
  detectedCurrencySymbol: CurrencySymbol | null;
  attributeCoverageCount: number;
  hasWagesSynced: boolean;
  validation: FmExportValidationSummary;
  promptContext: string;
}

export type SquadMergeMode = 'initial' | 'merge' | 'replace';

export interface SquadMergeResult {
  updatedSquad: PlayerRecord[];
  matchedCount: number;
  addedCount: number;
  replacedCount: number;
  mode: SquadMergeMode;
  changedPlayers: Array<{
    name: string;
    changes: string[];
  }>;
  previousSquad?: PlayerRecord[];
  undo?: () => void;
}

function detectCsvDelimiter(cleanText: string): ',' | ';' {
  const firstLine = cleanText.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  let commas = 0;
  let semicolons = 0;
  let inQuotes = false;

  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (inQuotes) {
      if (ch === '"' && firstLine[i + 1] === '"') {
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      commas++;
    } else if (ch === ';') {
      semicolons++;
    }
  }

  return semicolons > commas && semicolons > 0 ? ';' : ',';
}

/**
 * RFC-4180 compliant CSV line splitter supporting quoted fields and comma or semicolon delimiters.
 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  const cleanText = text.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(cleanText);

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentCell.trim());
        currentCell = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentCell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += ch;
      }
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
  }

  return rows;
}

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  // Core HTML/XML & whitespace
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  // Currencies
  pound: '£',
  euro: '€',
  yen: '¥',
  cent: '¢',
  curren: '¤',
  // Punctuation & symbols
  ndash: '\u2013',
  mdash: '\u2014',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  middot: '·',
  bull: '•',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  iexcl: '¡',
  iquest: '¿',
  ordm: 'º',
  ordf: 'ª',
  copy: '©',
  reg: '®',
  trade: '™',
  // Latin-1 Supplement & common Latin Extended-A accented letters
  Agrave: 'À',
  Aacute: 'Á',
  Acirc: 'Â',
  Atilde: 'Ã',
  Auml: 'Ä',
  Aring: 'Å',
  AElig: 'Æ',
  Ccedil: 'Ç',
  Cacute: 'Ć',
  Ccaron: 'Č',
  ETH: 'Ð',
  Dstrok: 'Đ',
  Egrave: 'È',
  Eacute: 'É',
  Ecirc: 'Ê',
  Euml: 'Ë',
  Ecaron: 'Ě',
  Eogon: 'Ę',
  Gbreve: 'Ğ',
  Igrave: 'Ì',
  Iacute: 'Í',
  Icirc: 'Î',
  Iuml: 'Ï',
  Idot: 'İ',
  Lstrok: 'Ł',
  Ntilde: 'Ñ',
  Nacute: 'Ń',
  Ncaron: 'Ň',
  Ograve: 'Ò',
  Oacute: 'Ó',
  Ocirc: 'Ô',
  Otilde: 'Õ',
  Ouml: 'Ö',
  Oslash: 'Ø',
  OElig: 'Œ',
  Odblac: 'Ő',
  Rcaron: 'Ř',
  Scaron: 'Š',
  Scedil: 'Ş',
  Sacute: 'Ś',
  THORN: 'Þ',
  Tcaron: 'Ť',
  Tcedil: 'Ţ',
  Ugrave: 'Ù',
  Uacute: 'Ú',
  Ucirc: 'Û',
  Uuml: 'Ü',
  Uring: 'Ů',
  Udblac: 'Ű',
  Yacute: 'Ý',
  Yuml: 'Ÿ',
  Zcaron: 'Ž',
  Zacute: 'Ź',
  Zdot: 'Ż',
  agrave: 'à',
  aacute: 'á',
  acirc: 'â',
  atilde: 'ã',
  auml: 'ä',
  aring: 'å',
  aelig: 'æ',
  ccedil: 'ç',
  cacute: 'ć',
  ccaron: 'č',
  eth: 'ð',
  dstrok: 'đ',
  egrave: 'è',
  eacute: 'é',
  ecirc: 'ê',
  euml: 'ë',
  ecaron: 'ě',
  eogon: 'ę',
  gbreve: 'ğ',
  igrave: 'ì',
  iacute: 'í',
  icirc: 'î',
  iuml: 'ï',
  inodot: 'ı',
  lstrok: 'ł',
  ntilde: 'ñ',
  nacute: 'ń',
  ncaron: 'ň',
  ograve: 'ò',
  oacute: 'ó',
  ocirc: 'ô',
  otilde: 'õ',
  ouml: 'ö',
  oslash: 'ø',
  oelig: 'œ',
  odblac: 'ő',
  rcaron: 'ř',
  scaron: 'š',
  scedil: 'ş',
  sacute: 'ś',
  szlig: 'ß',
  thorn: 'þ',
  tcaron: 'ť',
  tcedil: 'ţ',
  ugrave: 'ù',
  uacute: 'ú',
  ucirc: 'û',
  uuml: 'ü',
  uring: 'ů',
  udblac: 'ű',
  yacute: 'ý',
  yuml: 'ÿ',
  zcaron: 'ž',
  zacute: 'ź',
  zdot: 'ż',
};

function decodeHtmlEntities(text: string): string {
  if (text.indexOf('&') === -1) return text;
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-zA-Z][a-zA-Z0-9]+));/gi,
    (match, dec: string | undefined, hex: string | undefined, named: string | undefined) => {
      if (dec !== undefined) {
        const cp = Number.parseInt(dec, 10);
        if (Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16);
        if (Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
          return String.fromCodePoint(cp);
        }
        return match;
      }
      if (named !== undefined) {
        if (Object.hasOwn(NAMED_HTML_ENTITIES, named)) {
          return NAMED_HTML_ENTITIES[named];
        }
        const lower = named.toLowerCase();
        if (Object.hasOwn(NAMED_HTML_ENTITIES, lower)) {
          return NAMED_HTML_ENTITIES[lower];
        }
      }
      return match;
    },
  );
}

const HTML_TR_RE = /<tr[\s\S]*?<\/tr>/gi;
const HTML_CELL_INNER_RE = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
const HTML_TAG_RE = /<[^>]+>/g;
const ANY_WHITESPACE_RE = /\s/;
const MULTI_WHITESPACE_RE = /\s+/g;

/**
 * Parses FM27 Ctrl+P HTML table exports (<table><tr><th>/<td>...) into a 2D matrix.
 */
export function parseHtmlTableRows(html: string): string[][] {
  const rows: string[][] = [];
  HTML_TR_RE.lastIndex = 0;
  let trMatch: RegExpExecArray | null;

  while ((trMatch = HTML_TR_RE.exec(html)) !== null) {
    const tr = trMatch[0];
    const cells: string[] = [];
    let hasNonEmpty = false;
    HTML_CELL_INNER_RE.lastIndex = 0;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = HTML_CELL_INNER_RE.exec(tr)) !== null) {
      let cell = cellMatch[1];
      if (cell.indexOf('<') !== -1) {
        cell = cell.replace(HTML_TAG_RE, ' ');
      }
      if (cell.indexOf('&') !== -1) {
        cell = decodeHtmlEntities(cell);
      }
      cell = cell.trim();
      if (cell.length > 0) {
        if (ANY_WHITESPACE_RE.test(cell)) {
          cell = cell.replace(MULTI_WHITESPACE_RE, ' ');
        }
        hasNonEmpty = true;
      }
      cells.push(cell);
    }

    if (hasNonEmpty) {
      rows.push(cells);
    }
  }

  return rows;
}

/**
 * Parses FM27 Ctrl+P RTF / Pipe-delimited Text exports (| Name | Pos | Apps | ...) into a 2D matrix.
 */
export function parsePipeTableRows(text: string): string[][] {
  const rows: string[][] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.includes('|')) continue;
    if (/^[|\s=+-]+$/.test(trimmed)) continue;

    const parts = trimmed
      .split('|')
      .map((c) => c.trim())
      .filter((_, idx, arr) => {
        if (idx === 0 && arr[0] === '') return false;
        if (idx === arr.length - 1 && arr[arr.length - 1] === '') return false;
        return true;
      });

    if (parts.length >= 2) {
      rows.push(parts);
    }
  }
  return rows;
}

type NumericParseMode = 'integer' | 'decimal' | 'auto';

function normalizeLocaleNumericString(
  raw: string,
  mode: NumericParseMode = 'auto',
): string | undefined {
  const stripped = raw
    .replace(/[\u00A0\u202F\u2009]/g, ' ')
    .replace(/[%£€$]/g, '')
    .trim();
  if (!stripped || stripped === '-' || stripped === '—' || stripped.toLowerCase() === 'n/a') {
    return undefined;
  }

  // Strip space thousands separators (e.g. "1 240", "1 240,50", "1 240.50")
  const compact = stripped.replace(/\s+/g, '');
  if (!/^[+-]?\d[\d.,]*$/.test(compact)) {
    return undefined;
  }

  const hasDot = compact.includes('.');
  const hasComma = compact.includes(',');

  if (hasDot && hasComma) {
    const lastDot = compact.lastIndexOf('.');
    const lastComma = compact.lastIndexOf(',');
    if (lastComma > lastDot) {
      return compact.replace(/\./g, '').replace(',', '.');
    }
    return compact.replace(/,/g, '');
  }

  if (hasComma) {
    const commaCount = (compact.match(/,/g) || []).length;
    if (commaCount > 1) {
      return compact.replace(/,/g, '');
    }
    if ((mode === 'integer' || mode === 'auto') && /^[+-]?[1-9]\d{0,2},\d{3}$/.test(compact)) {
      return compact.replace(',', '');
    }
    return compact.replace(',', '.');
  }

  if (hasDot) {
    const dotCount = (compact.match(/\./g) || []).length;
    if (dotCount > 1) {
      return compact.replace(/\./g, '');
    }
    if ((mode === 'integer' || mode === 'auto') && /^[+-]?[1-9]\d{0,2}\.\d{3}$/.test(compact)) {
      return compact.replace('.', '');
    }
    return compact;
  }

  return compact;
}

function toNumber(val: string | undefined, mode: NumericParseMode = 'auto'): number | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  const len = trimmed.length;
  if (len === 0) return undefined;

  if (len === 1) {
    const c0 = trimmed.charCodeAt(0);
    if (c0 >= 48 && c0 <= 57) return c0 - 48;
    if (c0 === 45 || c0 === 0x2014) return undefined;
  } else if (len === 2) {
    const c0 = trimmed.charCodeAt(0);
    const c1 = trimmed.charCodeAt(1);
    if (c0 >= 48 && c0 <= 57 && c1 >= 48 && c1 <= 57) {
      return (c0 - 48) * 10 + (c1 - 48);
    }
  }

  // Fast path for plain ASCII integers (all modes) and plain ASCII decimals (`mode === 'decimal'`).
  // Any locale-formatted input (e.g. European thousands separators like "1.200" in 'integer'/'auto'
  // mode, commas, currency symbols, internal spaces) falls back to `normalizeLocaleNumericString`.
  const first = trimmed.charCodeAt(0);
  const start = first === 43 || first === 45 ? 1 : 0;
  if (start < len) {
    const firstDigit = trimmed.charCodeAt(start);
    if (firstDigit >= 48 && firstDigit <= 57) {
      let dotCount = 0;
      let isPlainAscii = true;
      for (let i = start + 1; i < len; i++) {
        const ch = trimmed.charCodeAt(i);
        if (ch >= 48 && ch <= 57) continue;
        if (ch === 46 && mode === 'decimal' && dotCount === 0) {
          dotCount = 1;
          continue;
        }
        isPlainAscii = false;
        break;
      }
      if (isPlainAscii) {
        const num = Number(trimmed);
        return Number.isFinite(num) ? num : undefined;
      }
    }
  }

  const normalized = normalizeLocaleNumericString(trimmed, mode);
  if (!normalized) return undefined;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : undefined;
}

/**
 * Detects an explicit currency symbol (`€`, `£`, `$`) or ISO code (`EUR`, `GBP`, `USD`)
 * from an FM27 wage or transfer value cell without defaulting to GBP.
 */
export function detectCurrencySymbolFromCell(raw: string | undefined): CurrencySymbol | null {
  if (!raw) return null;
  const text = String(raw);
  if (text.includes('€') || /\bEUR\b/i.test(text)) return '€';
  if (text.includes('£') || /\bGBP\b/i.test(text)) return '£';
  if (text.includes('$') || /\bUSD\b/i.test(text)) return '$';
  return null;
}

/**
 * Parses FM27 wage strings (`£1,200 p/w`, `€1.200 p/w`, `€1 200 p/w`, `€52,5K p/a`, `$4,000 p/m`, `€1,5M p/a`)
 * into a weekly integer wage (`wagePw`), or `undefined` when absent/unparseable.
 */
export function parseWageToWeekly(
  raw: string | undefined,
  headerHint?: string,
): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed === '-' ||
    trimmed === '—' ||
    /^(?:n\/a|none|free|amateur|youth|unattached)$/i.test(trimmed)
  ) {
    return undefined;
  }
  if (/^-/.test(trimmed)) return undefined;

  const annualRe = /(?:p\/a|\/yr|\/year|\bpa\b|\bper\s+year\b|\bper\s+annum\b|\bannual\b)/i;
  const monthlyRe = /(?:p\/m|\/mo|\/month|\bpm\b|\bper\s+month\b|\bmonthly\b)/i;
  const weeklyRe = /(?:p\/w|\/wk|\/week|\bpw\b|\bper\s+week\b|\bweekly\b)/i;

  let period: 'week' | 'month' | 'year' = 'week';
  if (annualRe.test(trimmed)) period = 'year';
  else if (monthlyRe.test(trimmed)) period = 'month';
  else if (weeklyRe.test(trimmed)) period = 'week';
  else if (headerHint && annualRe.test(headerHint)) period = 'year';
  else if (headerHint && monthlyRe.test(headerHint)) period = 'month';

  const stripped = trimmed
    .replace(/[\u00A0\u202F\u2009]/g, ' ')
    .replace(/[£€$]/g, '')
    .replace(/\b(?:gbp|eur|usd)\b/gi, '');
  const match = stripped.match(/(\d+(?:[.,]\d+| \d{3})*)\s*([km])?(?=\s|$|\/|p)/i);
  if (!match) return undefined;

  const suffix = (match[2] || '').toLowerCase();
  const base = toNumber(match[1], suffix ? 'decimal' : 'integer');
  if (base === undefined || base < 0) return undefined;

  const multiplier = suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1;
  const amount = base * multiplier;

  if (period === 'year') return Math.round(amount / 52);
  if (period === 'month') return Math.round((amount * 12) / 52);
  return Math.round(amount);
}

/**
 * Parses FM27 transfer value / asking price strings (`£5.2M`, `€850K`, `£2M - £4M`, `£0`)
 * into an integer amount, or `undefined` when absent/unparseable (never invents defaults).
 */
export function parseTransferValueToAmount(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed === '-' ||
    trimmed === '—' ||
    /^(?:n\/a|none|not for sale|unknown|unvalued)$/i.test(trimmed)
  ) {
    return undefined;
  }

  const stripped = trimmed
    .replace(/[\u00A0\u202F\u2009]/g, ' ')
    .replace(/[£€$]/g, '')
    .replace(/\b(?:gbp|eur|usd)\b/gi, '');

  const tokenMatches = Array.from(stripped.matchAll(/(\d+(?:[.,]\d+| \d{3})*)\s*([km])?/gi));
  if (tokenMatches.length === 0) return undefined;

  const parsedAmounts: number[] = [];
  for (const m of tokenMatches.slice(0, 2)) {
    const suffix = (m[2] || '').toLowerCase();
    const base = toNumber(m[1], suffix ? 'decimal' : 'integer');
    if (base === undefined || base < 0) continue;
    const multiplier = suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1;
    parsedAmounts.push(Math.round(base * multiplier));
  }

  if (parsedAmounts.length === 0) return undefined;
  if (parsedAmounts.length === 2) {
    return Math.round((parsedAmounts[0] + parsedAmounts[1]) / 2);
  }
  return parsedAmounts[0];
}

/**
 * Zero Raw CA/PA Guarantee: accepts only 1.0–5.0 star ratings (English or European comma decimal)
 * and rejects raw 1–200 CA/PA integers.
 */
function parseStarRating(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[★⭐\s]|stars?/gi, '').trim();
  const num = toNumber(cleaned, 'decimal');
  if (num === undefined || num < 1.0 || num > 5.0) return undefined;
  return num;
}

type AttributeKey = keyof PlayerRecord['attributes'];

// Compact [attributeKey, ...exactOrLongAliases] table for all 47 FM27 attributes
const FM27_ATTRIBUTE_SPECS: ReadonlyArray<readonly [AttributeKey, ...string[]]> = [
  // Technical (14)
  ['corners', 'corners', 'cor'],
  ['crossing', 'crossing', 'cro'],
  ['dribbling', 'dribbling', 'dri'],
  ['finishing', 'finishing', 'fin'],
  ['firstTouch', 'first touch', 'fir'],
  ['freeKicks', 'free kick taking', 'free kicks', 'fre'],
  ['heading', 'heading', 'hea'],
  ['longShots', 'long shots', 'lon'],
  ['longThrows', 'long throws', 'l th', 'lth'],
  ['marking', 'marking', 'mar'],
  ['passing', 'passing', 'pas'],
  ['penalties', 'penalty taking', 'penalties', 'pen'],
  ['tackling', 'tackling', 'tck'],
  ['technique', 'technique', 'tec'],
  // Mental (14)
  ['aggression', 'aggression', 'agg'],
  ['anticipation', 'anticipation', 'ant'],
  ['bravery', 'bravery', 'bra'],
  ['composure', 'composure', 'cmp'],
  ['concentration', 'concentration', 'cnt'],
  ['decisions', 'decisions', 'dec'],
  ['determination', 'determination', 'det'],
  ['flair', 'flair', 'fla'],
  ['leadership', 'leadership', 'ldr'],
  ['offTheBall', 'off the ball', 'otb'],
  ['positioning', 'positioning', 'psn', 'pos'],
  ['teamwork', 'teamwork', 'team work', 'tea'],
  ['vision', 'vision', 'vis'],
  ['workRate', 'work rate', 'wor'],
  // Physical (8)
  ['acceleration', 'acceleration', 'acc'],
  ['agility', 'agility', 'agi'],
  ['balance', 'balance', 'bal'],
  ['jumpingReach', 'jumping reach', 'jum'],
  ['naturalFitness', 'natural fitness', 'nat'],
  ['pace', 'pace', 'pac'],
  ['stamina', 'stamina', 'sta'],
  ['strength', 'strength', 'str'],
  // Goalkeeping (11)
  ['aerialReach', 'aerial reach', 'aer'],
  ['commandOfArea', 'command of area', 'cmd'],
  ['communication', 'communication', 'com'],
  ['eccentricity', 'eccentricity', 'ecc'],
  ['handling', 'handling', 'han'],
  ['kicking', 'kicking', 'kic'],
  ['oneOnOnes', 'one on ones', '1 on 1s', '1v1', 'ono'],
  ['punching', 'punching (tendency)', 'punching', 'pun'],
  ['reflexes', 'reflexes', 'ref'],
  ['rushingOut', 'rushing out (tendency)', 'rushing out', 'tro'],
  ['throwing', 'throwing', 'thr'],
];

const IGNORED_CLUB_VALUES = new Set(['', '-', '—', 'n/a', 'none', 'unattached', 'free agent']);

function isNumericAttributeColumn(dataRows: string[][], idx: number): boolean {
  let sampled = 0;
  let numericInRange = 0;
  for (const row of dataRows.slice(0, 25)) {
    const raw = row[idx]?.trim();
    if (!raw || raw === '-' || raw === '—' || raw.toLowerCase() === 'n/a') continue;
    sampled++;
    if (/^\d{1,2}$/.test(raw)) {
      const n = Number(raw);
      if (n >= 1 && n <= 20) numericInRange++;
    }
  }
  return sampled > 0 && numericInRange / sampled >= 0.7;
}

const RAW_CA_PA_HEADER_RE =
  /^(?:(?:raw\s+)?(?:ca|pa|ca\s*\/\s*pa)|(?:current(?:\s+ability)?\s*\/\s*potential\s+ability|current\s+ability|potential\s+ability|ability|potential)(?:\s*\(\s*(?:ca|pa|ca\s*\/\s*pa)\s*\))?)$/i;

function isRawCaPaNumericValue(n: number): boolean {
  return n > 5.0 || (n <= -1 && n >= -10) || (n <= -15 && n >= -95);
}

function columnContainsRawCaPa(dataRows: string[][], idx: number): boolean {
  if (idx === -1) return false;
  for (const row of dataRows) {
    const raw = row[idx]?.replace(/[★⭐\s]|stars?/gi, '').trim();
    if (!raw) continue;
    const parts = raw.includes('/') ? raw.split('/') : [raw];
    for (const part of parts) {
      const n = toNumber(part, 'decimal');
      if (n !== undefined && isRawCaPaNumericValue(n)) return true;
    }
  }
  return false;
}

const DATE_TOKEN_RE = /\b\d{1,2}\/\d{1,2}\/20\d{2}\b/g;
const EXPLICIT_DATE_META_RE =
  /(?:^|\n)\s*(?:save\s*date|game\s*date|in-game\s*date|export\s*date|date)\s*[:=]\s*(\d{1,2}\/\d{1,2}\/20\d{2})\b/gi;

function detectScopedDate(
  content: string,
  format: 'CSV' | 'HTML' | 'RTF_TEXT',
  exportType: ParsedFmExportResult['exportType'],
  dataRows: string[][],
  dateColIdx: number,
): string | null {
  if (exportType === 'FM_SCHEDULE_TABLE' && dateColIdx !== -1) {
    let latest: string | null = null;
    for (const row of dataRows) {
      const cell = row[dateColIdx];
      if (!cell) continue;
      const matches = cell.match(DATE_TOKEN_RE);
      if (matches && matches.length > 0) {
        latest = matches[matches.length - 1];
      }
    }
    return latest;
  }

  let nonTableText = '';
  if (format === 'HTML') {
    nonTableText = content.replace(/<table[\s\S]*?<\/table>/gi, '\n').replace(/<[^>]+>/g, ' ');
  } else if (format === 'RTF_TEXT') {
    nonTableText = content
      .split(/\r?\n/)
      .filter((line) => !line.includes('|'))
      .join('\n');
  } else {
    nonTableText = content
      .split(/\r?\n/)
      .filter((line) => !line.includes(',') && !line.includes(';'))
      .join('\n');
  }

  let latestMeta: string | null = null;
  for (const match of nonTableText.matchAll(EXPLICIT_DATE_META_RE)) {
    if (match[1]) latestMeta = match[1];
  }
  return latestMeta;
}

/**
 * Parses any FM27 structured export (.csv, .html, .rtf, .txt) into typed player deltas & prompt context.
 */
export function parseFmStructuredExport(content: string, fileName: string): ParsedFmExportResult {
  const lowerName = fileName.toLowerCase();
  let format: 'CSV' | 'HTML' | 'RTF_TEXT' = 'CSV';
  let rows: string[][] = [];

  if (lowerName.endsWith('.html') || lowerName.endsWith('.htm') || /<table[\s>]/i.test(content)) {
    format = 'HTML';
    rows = parseHtmlTableRows(content);
  } else if (lowerName.endsWith('.rtf') || (lowerName.endsWith('.txt') && content.includes('|'))) {
    format = 'RTF_TEXT';
    rows = parsePipeTableRows(content);
  } else {
    format = 'CSV';
    rows = parseCsvRows(content);
  }

  const rawHeaders = rows[0] || [];
  const rawDataRows = rows.slice(1);

  // FM-View-Exporter resilience:
  // 1. Guard against FM's ~255-column export quirk by capping at 255 columns.
  // 2. Strip blank / icon-only columns (e.g. empty <th>, 'inf', 'rec', 'icon') that can shift or pollute headers.
  const ICON_ONLY_HEADERS = new Set(['', 'inf', 'rec', 'icon', 'status icon', '—', '-']);
  const keptIndices: number[] = [];
  const maxCols = Math.min(rawHeaders.length, 255);
  for (let i = 0; i < maxCols; i++) {
    const normalized = rawHeaders[i].toLowerCase().replace(/\s+/g, ' ').trim();
    if (!ICON_ONLY_HEADERS.has(normalized)) {
      keptIndices.push(i);
    }
  }
  const useIndices =
    keptIndices.length > 0 ? keptIndices : rawHeaders.slice(0, 255).map((_, i) => i);
  const initialHeaders = useIndices.map((i) => rawHeaders[i] ?? '');
  const initialDataRows = rawDataRows.map((r) => useIndices.map((i) => r[i] ?? ''));
  const initialLowerHeaders = initialHeaders.map((h) =>
    h.toLowerCase().replace(/\s+/g, ' ').trim(),
  );

  // Zero-raw-CA/PA guardrail: strip any CA/PA column containing raw 1-200 or negative PA values
  // across all export types while preserving valid 0.5-5.0 star rating columns.
  const safeColIndices: number[] = [];
  for (let i = 0; i < initialHeaders.length; i++) {
    if (
      RAW_CA_PA_HEADER_RE.test(initialLowerHeaders[i]) &&
      columnContainsRawCaPa(initialDataRows, i)
    ) {
      continue;
    }
    safeColIndices.push(i);
  }
  const headers = safeColIndices.map((i) => initialHeaders[i]);
  const dataRows = initialDataRows.map((r) => safeColIndices.map((i) => r[i] ?? ''));
  const lowerHeaders = safeColIndices.map((i) => initialLowerHeaders[i]);

  const colIndex = (candidates: string[]): number => {
    for (const c of candidates) {
      const exact = lowerHeaders.findIndex((h) => h === c);
      if (exact !== -1) return exact;
    }
    for (const c of candidates) {
      const escaped = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const boundaryRe = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9/])`);
      const bounded = lowerHeaders.findIndex((h) => boundaryRe.test(h));
      if (bounded !== -1) return bounded;
    }
    for (const c of candidates) {
      if (c.length < 4) continue;
      const partial = lowerHeaders.findIndex((h) => h.includes(c));
      if (partial !== -1) return partial;
    }
    return -1;
  };

  const nameIdx = colIndex(['player', 'name']);

  // Disambiguate Position ('pos') and Nationality ('nat') from numeric Positioning / Natural Fitness columns
  const findTextColumn = (preferred: string[], ambiguousShort: string): number => {
    const pref = colIndex(preferred);
    if (pref !== -1) return pref;
    for (let i = 0; i < lowerHeaders.length; i++) {
      if (lowerHeaders[i] === ambiguousShort && !isNumericAttributeColumn(dataRows, i)) {
        return i;
      }
    }
    return -1;
  };

  const posIdx = findTextColumn(['position', 'best pos', 'nat pos'], 'pos');
  const natIdx = findTextColumn(['nation', 'nationality'], 'nat');

  // Club / Team column (exact match so attributes like "Team Work" or "Home-Grown Club" never collide)
  const findClubColumn = (): number => {
    for (const exactName of ['club', 'team', 'current club', 'club name', 'team name']) {
      const exact = lowerHeaders.findIndex((h) => h === exactName);
      if (exact !== -1) return exact;
    }
    return -1;
  };
  const clubIdx = findClubColumn();
  const wageIdx = colIndex(['wage p/w', 'wage p/m', 'wage p/a', 'wage', 'salary']);
  const valueIdx = colIndex(['transfer value', 'asking price', 'est. fee', 'est. cost', 'value']);

  // Resolve all 47 FM27 attributes (36 outfield + 11 goalkeeping)
  const attrIndices = new Map<AttributeKey, number>();
  for (const [key, ...aliases] of FM27_ATTRIBUTE_SPECS) {
    const disambiguate = key === 'positioning' || key === 'naturalFitness';
    let matched = -1;
    for (const candidate of aliases) {
      const idx = lowerHeaders.findIndex((h, i) => {
        if (h !== candidate) return false;
        if (disambiguate && (i === posIdx || i === natIdx)) return false;
        if (
          disambiguate &&
          (candidate === 'pos' || candidate === 'nat') &&
          dataRows.length > 0 &&
          !isNumericAttributeColumn(dataRows, i)
        ) {
          return false;
        }
        return true;
      });
      if (idx !== -1) {
        matched = idx;
        break;
      }
    }
    if (matched === -1) {
      for (const alias of aliases) {
        if (alias.length < 4) continue;
        const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const boundaryRe = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9/])`);
        const idx = lowerHeaders.findIndex((h) => boundaryRe.test(h));
        if (idx !== -1) {
          matched = idx;
          break;
        }
      }
    }
    if (matched !== -1) {
      attrIndices.set(key, matched);
    }
  }

  // Detect export type: >= 3 recognized attribute headers qualifies as an attribute table
  // (supports GK-only and partial-attribute views without requiring Pace + Stamina + Passing).
  const hasAttributes = attrIndices.size >= 3;
  const hasSeasonStats =
    colIndex(['rating', 'av rat', 'avr', 'avg rat']) !== -1 ||
    colIndex(['xg/90', 'xg']) !== -1 ||
    colIndex(['minutes', 'mins', 'mlg']) !== -1;
  const dateIdx = colIndex(['date']);
  const hasSchedule = colIndex(['opponent', 'opposition']) !== -1 && dateIdx !== -1;

  let exportType: ParsedFmExportResult['exportType'] = 'FM_GENERIC_TABLE';
  if (hasAttributes) exportType = 'FM_ATTRIBUTES_TABLE';
  else if (hasSeasonStats) exportType = 'FM_STATS_TABLE';
  else if (hasSchedule) exportType = 'FM_SCHEDULE_TABLE';

  const parsedPlayers: ParsedPlayerDelta[] = [];
  const populatedAttrKeys = new Set<AttributeKey>();
  let hasWagesSynced = false;
  const clubCounts = new Map<string, number>();
  const currencyCounts = new Map<CurrencySymbol, number>();
  const recordCurrencyCell = (raw: string | undefined): void => {
    const detected = detectCurrencySymbolFromCell(raw);
    if (detected) {
      currencyCounts.set(detected, (currencyCounts.get(detected) || 0) + 1);
    }
  };

  if ((hasAttributes || hasSeasonStats || wageIdx !== -1 || valueIdx !== -1) && nameIdx !== -1) {
    const appsIdx = colIndex(['apps', 'app']);
    const minsIdx = colIndex(['minutes', 'mins', 'mlg']);
    const ratingIdx = colIndex(['rating', 'av rat', 'avr', 'avg rat']);
    const goalsIdx = colIndex(['goals', 'gls']);
    const xgIdx = colIndex(['xg']);
    const xg90Idx = colIndex(['xg/90']);
    const astIdx = colIndex(['assists', 'ast', 'asts']);
    const xaIdx = colIndex(['xa']);
    const xa90Idx = colIndex(['xa/90']);
    const drb90Idx = colIndex(['drb/90', 'drb pg']);
    const prPassIdx = colIndex(['pr passes/90', 'prog passes/90', 'pr pass/90']);
    const hdrIdx = colIndex(['hdr %', 'hdr%']);
    const intIdx = colIndex(['int/90']);
    const tckRIdx = colIndex(['tck r', 'tck %', 'tck%']);
    const persIdx = colIndex(['personality', 'pers']);
    const ageIdx = colIndex(['age']);
    const rawAbilIdx = colIndex(['ability', 'current ability', 'ca']);
    const rawPotIdx = colIndex(['potential', 'potential ability', 'pa']);
    const abilIdx = columnContainsRawCaPa(dataRows, rawAbilIdx) ? -1 : rawAbilIdx;
    const potIdx = columnContainsRawCaPa(dataRows, rawPotIdx) ? -1 : rawPotIdx;
    const expIdx = colIndex(['expires', 'exp']);
    const wageHeader = wageIdx !== -1 ? headers[wageIdx] : undefined;

    for (const row of dataRows) {
      const playerName = row[nameIdx]?.trim();
      if (!playerName) continue;

      if (clubIdx !== -1) {
        const clubVal = row[clubIdx]?.trim() || '';
        if (!IGNORED_CLUB_VALUES.has(clubVal.toLowerCase())) {
          clubCounts.set(clubVal, (clubCounts.get(clubVal) || 0) + 1);
        }
      }

      const delta: ParsedPlayerDelta = { name: playerName };
      if (clubIdx !== -1) {
        const clubVal = row[clubIdx]?.trim() || '';
        if (/^(?:free agent|unattached)$/i.test(clubVal)) {
          delta.isFreeAgent = true;
        } else if (!IGNORED_CLUB_VALUES.has(clubVal.toLowerCase())) {
          delta.club = clubVal;
        }
      }
      if (valueIdx !== -1) {
        recordCurrencyCell(row[valueIdx]);
        const parsedValue = parseTransferValueToAmount(row[valueIdx]);
        if (parsedValue !== undefined) {
          delta.transferValue = parsedValue;
        }
      }
      if (posIdx !== -1 && !isPlaceholderValue(row[posIdx])) delta.position = row[posIdx].trim();
      if (appsIdx !== -1 && !isPlaceholderValue(row[appsIdx])) delta.apps = row[appsIdx].trim();
      if (minsIdx !== -1) delta.minutes = toNumber(row[minsIdx], 'integer');
      if (ratingIdx !== -1) {
        const r = toNumber(row[ratingIdx], 'decimal');
        delta.rating = r !== undefined ? r : null;
      }
      if (goalsIdx !== -1) delta.goals = toNumber(row[goalsIdx], 'integer');
      if (xgIdx !== -1) delta.xG = toNumber(row[xgIdx], 'decimal');
      if (xg90Idx !== -1) delta.xGPer90 = toNumber(row[xg90Idx], 'decimal');
      if (astIdx !== -1) delta.assists = toNumber(row[astIdx], 'integer');
      if (xaIdx !== -1) delta.xA = toNumber(row[xaIdx], 'decimal');
      if (xa90Idx !== -1) delta.xAPer90 = toNumber(row[xa90Idx], 'decimal');
      if (drb90Idx !== -1) delta.drbPer90 = toNumber(row[drb90Idx], 'decimal');
      if (prPassIdx !== -1) delta.prPassesPer90 = toNumber(row[prPassIdx], 'decimal');
      if (hdrIdx !== -1) delta.hdrPct = toNumber(row[hdrIdx], 'decimal');
      if (intIdx !== -1) delta.intPer90 = toNumber(row[intIdx], 'decimal');
      if (tckRIdx !== -1) delta.tckPct = toNumber(row[tckRIdx], 'decimal');
      if (persIdx !== -1 && !isPlaceholderValue(row[persIdx])) {
        delta.personality = row[persIdx].trim();
      }
      if (ageIdx !== -1) delta.age = toNumber(row[ageIdx], 'integer');
      if (abilIdx !== -1) {
        const star = parseStarRating(row[abilIdx]);
        if (star !== undefined) delta.ability = star;
      }
      if (potIdx !== -1) {
        const star = parseStarRating(row[potIdx]);
        if (star !== undefined) delta.potential = star;
      }
      if (expIdx !== -1 && !isPlaceholderValue(row[expIdx])) delta.expires = row[expIdx].trim();
      if (natIdx !== -1 && !isPlaceholderValue(row[natIdx])) delta.nation = row[natIdx].trim();
      if (wageIdx !== -1) {
        recordCurrencyCell(row[wageIdx]);
        const weeklyWage = parseWageToWeekly(row[wageIdx], wageHeader);
        if (weeklyWage !== undefined) {
          delta.wagePw = weeklyWage;
          hasWagesSynced = true;
        }
      }

      if (hasAttributes) {
        const attrs: Partial<PlayerRecord['attributes']> = {};
        for (const [key, idx] of attrIndices.entries()) {
          const parsedVal = toNumber(row[idx], 'integer');
          if (parsedVal !== undefined) {
            attrs[key] = clampAttributeValue(parsedVal);
            populatedAttrKeys.add(key);
          }
        }
        if (Object.keys(attrs).length > 0) {
          delta.attributes = attrs;
        }
      }

      parsedPlayers.push(delta);
    }
  }

  let detectedClubName: string | null = null;
  let bestClubCount = 0;
  for (const [club, count] of clubCounts.entries()) {
    if (count > bestClubCount) {
      bestClubCount = count;
      detectedClubName = club;
    }
  }

  let detectedCurrencySymbol: CurrencySymbol | null = null;
  let bestCurrencyCount = 0;
  for (const [symbol, count] of currencyCounts.entries()) {
    if (count > bestCurrencyCount) {
      bestCurrencyCount = count;
      detectedCurrencySymbol = symbol;
    }
  }

  // Scope detectedDate strictly to schedule Date columns or explicit non-table date metadata
  const detectedDate = detectScopedDate(content, format, exportType, dataRows, dateIdx);

  const previewRows = headers.length > 0 ? [headers, ...dataRows] : [];
  const rawPreviewLines = previewRows.slice(0, 35).map((r) => r.join(' | '));

  const promptContext = `[IMPORTED FM27 ${format} EXPORT: ${fileName} | Type: ${exportType} | Rows: ${dataRows.length}]
Columns: ${headers.join(', ')}
${rawPreviewLines.join('\n')}`;

  const detectedHeaders = headers.filter((header) => header.trim().length > 0).slice(0, 12);
  const missingRequirements: string[] = [];
  if (nameIdx === -1) {
    missingRequirements.push('Player Name');
  }
  if (!hasAttributes && !hasSeasonStats && wageIdx === -1 && valueIdx === -1) {
    missingRequirements.push('at least 3 attributes, season stats, or wages');
  }

  let validation: FmExportValidationSummary;
  if (missingRequirements.length > 0) {
    validation = {
      status: 'missing_columns',
      missingRequirements,
      detectedHeaders,
      message: `Could not read players from ${fileName}. Missing required columns: ${missingRequirements.join(', and ')}.`,
    };
  } else if (parsedPlayers.length === 0) {
    validation = {
      status: 'no_player_rows',
      missingRequirements: ['at least 1 player row'],
      detectedHeaders,
      message: `Could not read players from ${fileName}. Matching headers were found, but no player rows were detected.`,
    };
  } else {
    validation = {
      status: 'valid',
      missingRequirements: [],
      detectedHeaders,
      message: null,
    };
  }

  return {
    fileName,
    format,
    exportType,
    rowCount: dataRows.length,
    headers,
    parsedPlayers,
    rawPreviewLines,
    detectedDate,
    detectedClubName,
    detectedCurrencySymbol,
    attributeCoverageCount: populatedAttrKeys.size,
    hasWagesSynced,
    validation,
    promptContext,
  };
}

function buildImportedPlayerRecord(
  p: ParsedPlayerDelta,
  number: number,
  usedIds: Set<string>,
): PlayerRecord {
  const { ipRole, oopRole } = inferFm27Roles(p.position || 'UTL', p.attributes);
  const assignedStatus: PlayerRecord['status'] =
    (p.minutes || 0) > 180 || (p.ability && p.ability >= 3.5)
      ? 'Starter'
      : (p.minutes || 0) > 45 || (p.ability && p.ability >= 2.5)
        ? 'Rotation'
        : p.age && p.age <= 21
          ? 'Youth'
          : 'Surplus';
  const finalAttrs: PlayerRecord['attributes'] = {
    ...(p.attributes || {}),
  };
  const slug = normalizePlayerName(p.name).replace(/\s+/g, '-') || 'player';
  const baseId = `imported-${number}-${slug}`;
  let id = baseId;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${baseId}-${suffix++}`;
  }
  usedIds.add(id);

  return {
    id,
    number,
    name: p.name,
    position: !isPlaceholderValue(p.position) ? p.position!.trim() : 'UTL',
    apps: !isPlaceholderValue(p.apps) ? p.apps!.trim() : '0',
    minutes: p.minutes || 0,
    rating: p.rating ?? null,
    goals: p.goals || 0,
    xG: p.xG || 0,
    xGPer90: p.xGPer90 || 0,
    assists: p.assists || 0,
    xA: p.xA || 0,
    xAPer90: p.xAPer90 || 0,
    drbPer90: p.drbPer90 || 0,
    prPassesPer90: p.prPassesPer90 || 0,
    hdrPct: p.hdrPct || 0,
    intPer90: p.intPer90 || 0,
    tckPct: p.tckPct || 0,
    personality: !isPlaceholderValue(p.personality) ? p.personality!.trim() : MISSING_VALUE,
    age: typeof p.age === 'number' && Number.isFinite(p.age) && p.age > 0 ? p.age : NaN,
    ability: typeof p.ability === 'number' && Number.isFinite(p.ability) ? p.ability : NaN,
    potential: typeof p.potential === 'number' && Number.isFinite(p.potential) ? p.potential : NaN,
    expires: !isPlaceholderValue(p.expires) ? p.expires!.trim() : MISSING_VALUE,
    nation: !isPlaceholderValue(p.nation) ? p.nation!.trim() : MISSING_VALUE,
    wagePw: typeof p.wagePw === 'number' && Number.isFinite(p.wagePw) ? p.wagePw : NaN,
    status: assignedStatus,
    attributes: finalAttrs,
    ipRole,
    oopRole,
    notes: `Imported from FM27 export view`,
  };
}

function buildFreshSquadFromParsedPlayers(parsedPlayers: ParsedPlayerDelta[]): PlayerRecord[] {
  const usedIds = new Set<string>();
  const seenNormalizedNames = new Set<string>();
  const freshSquad: PlayerRecord[] = [];
  for (const p of parsedPlayers) {
    const norm = normalizePlayerName(p.name);
    if (norm && seenNormalizedNames.has(norm)) continue;
    if (norm) seenNormalizedNames.add(norm);
    freshSquad.push(buildImportedPlayerRecord(p, freshSquad.length + 1, usedIds));
  }
  return freshSquad;
}

/**
 * Merges parsed FM27 CSV/HTML/RTF player deltas into the live squad database:
 * - Empty squad: builds an initial squad (`mode: 'initial'`).
 * - Existing squad with >= 1 match: updates matched players in place and appends
 *   every unmatched imported player with a unique ID and sequential squad number (`mode: 'merge'`).
 * - Existing squad with 0 matches: replaces the squad with the newly built roster (`mode: 'replace'`).
 */
export function mergeParsedPlayersIntoSquad(
  currentSquad: PlayerRecord[],
  parsedPlayers: ParsedPlayerDelta[],
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): SquadMergeResult {
  if (parsedPlayers.length === 0) {
    return {
      updatedSquad: currentSquad,
      matchedCount: 0,
      addedCount: 0,
      replacedCount: 0,
      mode: currentSquad.length === 0 ? 'initial' : 'merge',
      changedPlayers: [],
    };
  }

  if (currentSquad.length === 0) {
    const newSquad = buildFreshSquadFromParsedPlayers(parsedPlayers);
    return {
      updatedSquad: newSquad,
      matchedCount: newSquad.length,
      addedCount: newSquad.length,
      replacedCount: 0,
      mode: 'initial',
      changedPlayers: newSquad.map((p) => ({
        name: p.name,
        changes: [`Imported new player #${p.number} (${p.position})`],
      })),
    };
  }

  const byNormalizedName = new Map<string, ParsedPlayerDelta>();
  for (const p of parsedPlayers) {
    byNormalizedName.set(normalizePlayerName(p.name), p);
  }

  const matchedNormalizedNames = new Set<string>();
  const matchedDeltaBySquadIdx: Array<ParsedPlayerDelta | undefined> = new Array(
    currentSquad.length,
  ).fill(undefined);
  const squadNorms = currentSquad.map((player) => normalizePlayerName(player.name));

  // Pass 1: Resolve all exact normalized-name matches and mark those import rows as claimed.
  for (let i = 0; i < currentSquad.length; i++) {
    const norm = squadNorms[i];
    const exact = byNormalizedName.get(norm);
    if (exact) {
      matchedDeltaBySquadIdx[i] = exact;
      matchedNormalizedNames.add(norm);
    }
  }

  // Pass 2: Surname fallback only when an unclaimed import row matches a single unmatched
  // squad player and that surname is unique across the full squad and remaining import rows.
  const extractFallbackSurname = (norm: string): string | null => {
    const lastName = norm.split(' ').slice(-1)[0];
    return lastName && lastName.length >= 5 ? lastName : null;
  };

  const squadSurnameCounts = new Map<string, number>();
  for (const norm of squadNorms) {
    const surname = extractFallbackSurname(norm);
    if (surname) {
      squadSurnameCounts.set(surname, (squadSurnameCounts.get(surname) || 0) + 1);
    }
  }

  const remainingBySurname = new Map<string, Array<{ norm: string; delta: ParsedPlayerDelta }>>();
  for (const [norm, delta] of byNormalizedName.entries()) {
    if (matchedNormalizedNames.has(norm)) continue;
    const surname = extractFallbackSurname(norm);
    if (!surname) continue;
    const bucket = remainingBySurname.get(surname);
    if (bucket) {
      bucket.push({ norm, delta });
    } else {
      remainingBySurname.set(surname, [{ norm, delta }]);
    }
  }

  for (let i = 0; i < currentSquad.length; i++) {
    if (matchedDeltaBySquadIdx[i]) continue;
    const surname = extractFallbackSurname(squadNorms[i]);
    if (!surname) continue;
    if (squadSurnameCounts.get(surname) !== 1) continue;
    const remainingMatches = remainingBySurname.get(surname);
    if (!remainingMatches || remainingMatches.length !== 1) continue;
    const candidate = remainingMatches[0];
    if (!candidate.norm.endsWith(` ${surname}`)) continue;
    matchedDeltaBySquadIdx[i] = candidate.delta;
    matchedNormalizedNames.add(candidate.norm);
  }

  let matchedCount = 0;
  const changedPlayers: Array<{ name: string; changes: string[] }> = [];

  const updatedExisting = currentSquad.map((player, idx) => {
    const delta = matchedDeltaBySquadIdx[idx];
    if (!delta) return player;
    matchedCount++;

    const changes: string[] = [];
    const next: PlayerRecord = {
      ...player,
      attributes: { ...player.attributes },
    };

    if (delta.apps !== undefined && !isPlaceholderValue(delta.apps) && delta.apps !== player.apps) {
      const nextApps = delta.apps.trim();
      if (nextApps !== player.apps) {
        changes.push(`Apps ${player.apps}→${nextApps}`);
        next.apps = nextApps;
      }
    }
    if (delta.minutes !== undefined && delta.minutes !== player.minutes) {
      changes.push(`Mins ${player.minutes}→${delta.minutes}`);
      next.minutes = delta.minutes;
    }
    if (delta.rating !== undefined && delta.rating !== player.rating) {
      changes.push(`Rating ${player.rating ?? MISSING_VALUE}→${delta.rating ?? MISSING_VALUE}`);
      next.rating = delta.rating;
    }
    if (delta.goals !== undefined && delta.goals !== player.goals) {
      changes.push(`Goals ${player.goals}→${delta.goals}`);
      next.goals = delta.goals;
    }
    if (delta.xG !== undefined && delta.xG !== player.xG) {
      changes.push(`xG ${player.xG}→${delta.xG}`);
      next.xG = delta.xG;
    }
    if (delta.xGPer90 !== undefined) next.xGPer90 = delta.xGPer90;
    if (delta.assists !== undefined && delta.assists !== player.assists) {
      changes.push(`Assists ${player.assists}→${delta.assists}`);
      next.assists = delta.assists;
    }
    if (delta.xA !== undefined && delta.xA !== player.xA) {
      changes.push(`xA ${player.xA}→${delta.xA}`);
      next.xA = delta.xA;
    }
    if (delta.xAPer90 !== undefined) next.xAPer90 = delta.xAPer90;
    if (delta.drbPer90 !== undefined) next.drbPer90 = delta.drbPer90;
    if (delta.prPassesPer90 !== undefined) next.prPassesPer90 = delta.prPassesPer90;
    if (delta.hdrPct !== undefined) next.hdrPct = delta.hdrPct;
    if (delta.intPer90 !== undefined) next.intPer90 = delta.intPer90;
    if (delta.tckPct !== undefined) next.tckPct = delta.tckPct;
    if (delta.personality !== undefined && !isPlaceholderValue(delta.personality)) {
      next.personality = delta.personality.trim();
    }
    if (delta.age !== undefined) next.age = delta.age;
    if (delta.ability !== undefined && delta.ability !== player.ability) {
      changes.push(`CA ${formatStarRating(player.ability)}→${formatStarRating(delta.ability)}`);
      next.ability = delta.ability;
    }
    if (delta.potential !== undefined && delta.potential !== player.potential) {
      changes.push(`PA ${formatStarRating(player.potential)}→${formatStarRating(delta.potential)}`);
      next.potential = delta.potential;
    }
    if (delta.expires !== undefined && !isPlaceholderValue(delta.expires)) {
      next.expires = delta.expires.trim();
    }
    if (delta.nation !== undefined && !isPlaceholderValue(delta.nation)) {
      next.nation = delta.nation.trim();
    }
    if (
      typeof delta.wagePw === 'number' &&
      Number.isFinite(delta.wagePw) &&
      delta.wagePw !== player.wagePw
    ) {
      changes.push(
        `Wage ${formatWeeklyWage(player.wagePw, currencySymbol)}→${formatWeeklyWage(delta.wagePw, currencySymbol)}`,
      );
      next.wagePw = delta.wagePw;
    }

    if (delta.attributes) {
      const attrKeys = Object.keys(delta.attributes) as Array<keyof PlayerRecord['attributes']>;
      for (const k of attrKeys) {
        const nextVal = delta.attributes[k];
        if (nextVal !== undefined && nextVal !== player.attributes[k]) {
          changes.push(`${k} ${player.attributes[k] ?? MISSING_VALUE}→${nextVal}`);
          next.attributes[k] = nextVal;
        }
      }
      const inferred = inferFm27Roles(next.position || 'UTL', next.attributes);
      next.ipRole = inferred.ipRole;
      next.oopRole = inferred.oopRole;
    }

    if (changes.length > 0) {
      changedPlayers.push({ name: player.name, changes });
    }

    return next;
  });

  if (matchedCount === 0) {
    const replacementSquad = buildFreshSquadFromParsedPlayers(parsedPlayers);
    return {
      updatedSquad: replacementSquad,
      matchedCount: 0,
      addedCount: replacementSquad.length,
      replacedCount: currentSquad.length,
      mode: 'replace',
      changedPlayers: replacementSquad.map((p) => ({
        name: p.name,
        changes: [`Imported new player #${p.number} (${p.position})`],
      })),
    };
  }

  const usedIds = new Set<string>(currentSquad.map((p) => p.id));
  const appendedNormalizedNames = new Set<string>();
  let nextNumber =
    currentSquad.reduce(
      (max, p) =>
        typeof p.number === 'number' && Number.isFinite(p.number) && p.number > max
          ? p.number
          : max,
      0,
    ) + 1;

  const addedPlayers: PlayerRecord[] = [];
  for (const delta of parsedPlayers) {
    const norm = normalizePlayerName(delta.name);
    if (matchedNormalizedNames.has(norm)) continue;
    if (norm && appendedNormalizedNames.has(norm)) continue;
    if (norm) appendedNormalizedNames.add(norm);
    const added = buildImportedPlayerRecord(delta, nextNumber++, usedIds);
    addedPlayers.push(added);
    changedPlayers.push({
      name: added.name,
      changes: [`Imported new player #${added.number} (${added.position})`],
    });
  }

  return {
    updatedSquad: addedPlayers.length > 0 ? [...updatedExisting, ...addedPlayers] : updatedExisting,
    matchedCount,
    addedCount: addedPlayers.length,
    replacedCount: 0,
    mode: 'merge',
    changedPlayers,
  };
}

function buildImportedTargetUid(name: string): number {
  const normalized = normalizePlayerName(name);
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positiveBucket = (hash >>> 0) % 899_999;
  return -(100_000 + positiveBucket);
}

function estimateContractExpiryMonths(
  expires: string | undefined,
  referenceDate?: string | null,
): number {
  const expiryDate = parseFmDate(expires);
  if (!expiryDate) return 0;
  const ref = parseFmDate(referenceDate, { allowBareYear: false }) ?? new Date();
  const refDayStart = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());
  if (expiryDate.getTime() < refDayStart) return 0;
  const months =
    (expiryDate.getUTCFullYear() - ref.getUTCFullYear()) * 12 +
    (expiryDate.getUTCMonth() - ref.getUTCMonth());
  return Math.max(1, months);
}

function splitExportPositions(rawPosition: string | undefined): {
  primaryPosition: string;
  secondaryPositions: string[];
} {
  if (!rawPosition || !rawPosition.trim()) {
    return { primaryPosition: 'UTL', secondaryPositions: [] };
  }
  const tokens = rawPosition
    .split(/[,/]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return { primaryPosition: 'UTL', secondaryPositions: [] };
  }
  return {
    primaryPosition: tokens[0],
    secondaryPositions: tokens.slice(1),
  };
}

/**
 * Pure mapper converting parsed FM27 structured scouting view exports into RecruitmentTarget
 * records without modifying the managed squad or inventing default values for omitted fields.
 * Zero Raw CA/PA compliant: ignores any raw 1-200 CA/PA columns.
 */
export function mapParsedPlayersToRecruitmentTargets(
  parsedPlayers: readonly ParsedPlayerDelta[],
  options: { referenceDate?: string | null } = {},
): RecruitmentTarget[] {
  const mapped: RecruitmentTarget[] = [];

  for (const delta of parsedPlayers) {
    const trimmedName = delta.name.trim();
    if (!trimmedName) continue;

    const { primaryPosition, secondaryPositions } = splitExportPositions(delta.position);
    const hasWage = typeof delta.wagePw === 'number' && Number.isFinite(delta.wagePw);
    const hasFee = typeof delta.transferValue === 'number' && Number.isFinite(delta.transferValue);
    const hasAge = typeof delta.age === 'number' && Number.isFinite(delta.age) && delta.age > 0;
    const expiryMonths = estimateContractExpiryMonths(delta.expires, options.referenceDate);

    mapped.push({
      uid: buildImportedTargetUid(trimmedName),
      name: trimmedName,
      age: hasAge ? delta.age! : null,
      nationality: delta.nation?.trim() || '',
      primaryPosition,
      ...(secondaryPositions.length > 0 ? { secondaryPositions } : {}),
      ...(delta.club ? { currentClub: delta.club } : {}),
      shortlistOrigin: 'scouting_view_import',
      personality: delta.personality?.trim() || null,
      currentWagePw: hasWage ? delta.wagePw! : null,
      transferValue: hasFee ? delta.transferValue! : null,
      transferValueState: hasFee ? (delta.transferValue === 0 ? 'zero' : 'ok') : 'unset',
      isFreeAgent: Boolean(delta.isFreeAgent),
      contractExpiryMonths: expiryMonths,
      expires: delta.expires?.trim() || null,
      demandedWageEur: hasWage ? delta.wagePw! : 0,
      attributes: delta.attributes ? { ...delta.attributes } : {},
    });
  }

  return mapped;
}

/**
 * Merges incoming scouting targets into an existing target list, deduplicating by normalized
 * player name so multi-file scouting imports combine cleanly without inventing missing fields.
 */
export function mergeRecruitmentTargetsByName(
  existing: readonly RecruitmentTarget[],
  incoming: readonly RecruitmentTarget[],
): RecruitmentTarget[] {
  if (incoming.length === 0) return [...existing];

  const byKey = new Map<string, number>();
  const merged: RecruitmentTarget[] = existing.map((target, index) => {
    byKey.set(normalizePlayerName(target.name), index);
    return target;
  });

  for (const next of incoming) {
    const key = normalizePlayerName(next.name);
    if (!key) continue;
    const existingIdx = byKey.get(key);
    if (existingIdx === undefined) {
      byKey.set(key, merged.length);
      merged.push(next);
      continue;
    }

    const prev = merged[existingIdx];
    merged[existingIdx] = {
      ...prev,
      age: next.age !== null ? next.age : prev.age,
      nationality: next.nationality || prev.nationality,
      primaryPosition:
        next.primaryPosition && next.primaryPosition !== 'UTL'
          ? next.primaryPosition
          : prev.primaryPosition,
      secondaryPositions:
        next.secondaryPositions && next.secondaryPositions.length > 0
          ? next.secondaryPositions
          : prev.secondaryPositions,
      currentClub: next.currentClub ?? prev.currentClub,
      personality: next.personality ?? prev.personality,
      currentWagePw:
        next.currentWagePw !== null && next.currentWagePw !== undefined
          ? next.currentWagePw
          : prev.currentWagePw,
      transferValue:
        next.transferValue !== null && next.transferValue !== undefined
          ? next.transferValue
          : prev.transferValue,
      transferValueState:
        next.transferValue !== null && next.transferValue !== undefined
          ? next.transferValueState
          : prev.transferValueState,
      isFreeAgent: next.isFreeAgent || prev.isFreeAgent,
      contractExpiryMonths:
        next.contractExpiryMonths > 0 ? next.contractExpiryMonths : prev.contractExpiryMonths,
      expires: next.expires ?? prev.expires,
      demandedWageEur: next.demandedWageEur > 0 ? next.demandedWageEur : prev.demandedWageEur,
      attributes: {
        ...prev.attributes,
        ...next.attributes,
      },
    };
  }

  return merged;
}
