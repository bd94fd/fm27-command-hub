/**
 * Canonical FM27 zero-raw-CA/PA privacy utility shared across client context
 * builders, pre-flight payload diagnostics, server AI routes, and FM27
 * response accuracy checks.
 *
 * Matches:
 * - Combined slash pairs (uppercase `CA/PA`): `CA/PA: 145/175`, `CA/PA of 145/175`,
 *   `CA/PA is 145/175`, `CA/PA ~145/175`, `CA/PA of around 145/175`
 * - Spelled-out labels (case-insensitive): `Current Ability: 138`, `Potential Ability 180`,
 *   `Potential Ability: -10`, `Current Ability ~145`, `Potential Ability around 175`,
 *   `Current Ability (145)`, `| Current Ability | 145 |`, `145 Current Ability`
 * - Compact slash forms (uppercase `CA`/`PA`): `CA145/PA175`, `CA 145 / PA -10`
 * - Uppercase `CA`/`PA` with colons, equals, spaces, prose connectors (`of`, `is`, `at`),
 *   and optional approximate markers (`~`, `≈`, `around`, `about`, `approx.`, `approx`,
 *   `approximately`, `roughly`), including negative PA ranges (`-1` to `-10` and half-steps
 *   like `-8.5`): `CA: 155`, `PA=178`, `CA ~145`, `PA ≈ 175`, `PA is ~175`, `PA -8.5`,
 *   `CA of 138`, `PA is 165`, `CA at 130`
 * - Uppercase `CA`/`PA` parenthesized, Markdown table cells, and reversed forms:
 *   `CA (145)`, `CA (~145)`, `PA (-9)`, `| CA | 145 |`, `145 CA`, `~145 CA`, `-8.5 PA`
 *
 * Enforces uppercase matching on short `CA`/`PA` abbreviations so mixed-case or
 * lowercase tokens like `Pa=14`, `ca=12`, and `ca 145` are NOT over-redacted, while
 * protecting `/5` star ratings (`4/5 stars`, `3/5★`), decimal stars (`3.5★`), and
 * percentages (`PA 85%`).
 */
const ci = (p: string) =>
  p.replace(/(?<!\\)[a-z]/gi, (c) => `[${c.toUpperCase()}${c.toLowerCase()}]`);

const W_TOK = '(?:\\*\\*|__|\\*|_|`|["\'])';
const N_TOK = '(?:\\*\\*|__|\\*|_|`)';
const W = `${W_TOK}?`;
const W_L = `(?:(?<![A-Za-z0-9])${W_TOK}|(?<![A-Za-z0-9_]))`;
const W_R = `(?:${W_TOK}(?![A-Za-z0-9])|(?![A-Za-z0-9_]))`;
const N_L = `(?:(?<![A-Za-z0-9])${N_TOK}|(?<![A-Za-z0-9_]))`;
const N_R = `(?:${N_TOK}(?![A-Za-z0-9])|(?![A-Za-z0-9_]))`;
const CONN = ci(
  '(?:is|of|at|(?:sits|stands|hovers)\\s+(?:at|around|near|in)|(?:estimated|projected|peaks)\\s+(?:at|around|near)|rated(?:\\s+(?:at|around|near))?|projects\\s+to|reaches|equals)',
);
const APPROX = `(?:(?:[~≈]\\s*|${ci('(?:approx(?:\\.|imately)?|around|about|roughly)')}\\s+))?`;
const NEG = '-(?:10|[1-9]5|[1-9](?:\\.\\d)?)';
const V13 = `(?:${NEG}|\\d{1,3}(?:\\s*[-–—]\\s*\\d{1,3})?)`;
const V23 = `(?:${NEG}|\\d{2,3}(?:\\s*[-–—]\\s*\\d{2,3})?)`;
const VS = `(?:${NEG}|\\d{2,3})`;
const STAR = `${ci('star')}s?(?![A-Za-z0-9])`;
const GUARD = `(?!\\.\\d|\\s*\\/\\s*5(?:\\s*(?:★|⭐|${STAR})|\\b)|\\s*(?:%|★|⭐)|(?<=(?:^|[^\\d.-])[1-5](?:\\s*[-–—]\\s*[1-5])?)(?:\\s*[-–—]\\s*[1-5])?\\s*${STAR})`;
const REV = `(?:(?<=^|[\\s(,|])|(?<![A-Za-z0-9])${W_TOK})(?:[~≈]\\s*)?`;
const CP = `(?:\\s*[:=]${W}\\s*|\\s+[-–—]\\s+|\\s+(?:${CONN}\\s+)?)`;

const mk = (l: string, v: string, f = 'g', c = CP): RegExp =>
  new RegExp(`${W_L}${l}${W_R}${c}${W_L}${APPROX}${v}${GUARD}${W_R}`, f);

const trio = (l: string, v: string, f = 'g'): RegExp[] => [
  mk(l, v, f),
  new RegExp(`${N_L}${l}${N_R}\\s*\\(\\s*${N_L}${APPROX}${v}${GUARD}${N_R}\\s*\\)`, f),
  new RegExp(`\\|\\s*${N_L}${l}${N_R}\\s*\\|\\s*${N_L}${APPROX}${v}${GUARD}${N_R}\\s*\\|`, f),
];

export const RAW_CA_PA_PATTERNS: readonly RegExp[] = [
  ...trio('CA\\s*\\/\\s*PA', `${V13}\\s*\\/\\s*${APPROX}${V13}`),
  new RegExp(
    `${REV}${VS}\\s*\\/\\s*${APPROX}${VS}(?:\\s+(?:CA\\s*\\/\\s*PA|CA|PA)${W_R}(?!\\s*(?:[:=]|\\d|-\\d))|\\s*\\(\\s*(?:CA\\s*\\/\\s*PA|CA|PA)\\s*\\)${W_R})`,
    'g',
  ),
  new RegExp(
    `${REV}${VS}\\s*\\(\\s*CA\\s*\\)\\s*\\/\\s*${APPROX}${VS}\\s*\\(\\s*PA\\s*\\)${W_R}`,
    'g',
  ),
  new RegExp(`${W_L}CA\\s*${APPROX}\\d{2,3}\\s*\\/\\s*PA\\s*${APPROX}${VS}${GUARD}${W_R}`, 'g'),
  ...trio('(?:CA|PA)', `${V23}\\s*\\/\\s*${APPROX}${V23}`),
  ...trio(
    'Current(?:\\s+Ability)?\\s*\\/\\s*Potential\\s+Ability(?:\\s*\\(\\s*CA\\s*\\/\\s*PA\\s*\\))?',
    `${V13}\\s*\\/\\s*${APPROX}${V13}`,
    'gi',
  ),
  ...trio(
    '(?:Current|Potential)\\s+Ability(?:\\s*\\(\\s*(?:CA|PA)\\s*\\))?',
    `${V23}\\s*\\/\\s*${APPROX}${V23}`,
    'gi',
  ),
  ...trio('(?:Current|Potential)\\s+Ability(?:\\s*\\(\\s*(?:CA|PA)\\s*\\))?', V13, 'gi'),
  new RegExp(
    `${REV}(?:${NEG}|\\d{2,3})\\s+(?:Current|Potential)\\s+Ability(?:\\s*\\(\\s*(?:CA|PA)\\s*\\))?${W_R}`,
    'gi',
  ),
  mk('(?:CA|PA)', V13, 'g', `(?:\\s*[:=]${W}\\s*|\\s+[-–—]\\s+)`),
  mk('(?:CA|PA)', V23, 'g', `\\s+(?:${CONN}\\s+)?`),
  trio('(?:CA|PA)', V23)[1],
  trio('(?:CA|PA)', V13)[2],
  new RegExp(`${W_L}(?:CA|PA)(?:[~≈]\\s*)?${VS}${GUARD}${W_R}`, 'g'),
  new RegExp(
    `${REV}${VS}(?:\\s+(?:CA|PA)${W_R}(?!\\s*(?:[:=]|\\d|-\\d))|\\s*\\(\\s*(?:CA|PA)\\s*\\)${W_R})`,
    'g',
  ),
];

const FORBIDDEN_CA_PA_KEY_RE = /^(?:raw_?)?(?:ca|pa|ca_?pa|current_?ability|potential_?ability)$/i;

/**
 * Returns true if a JSON object key name is a forbidden raw CA/PA key
 * (such as `ca`, `pa`, `ca_pa`, `raw_ca`, `current_ability`, or `potential_ability`).
 */
export function isForbiddenCaPaKey(key: string): boolean {
  return FORBIDDEN_CA_PA_KEY_RE.test(key.trim());
}

const TABLE_CELL_WRAP_RE = /^[\s*_`"']+|[\s*_`"']+$/g;
const TABLE_SEP_CELL_RE = /^:?-{2,}:?$/;
const TABLE_CA_PA_HEADER_RE = new RegExp(
  `^(?:(?:${ci('raw')}\\s+)?(?:CA|PA|CA\\s*\\/\\s*PA)|${ci('(?:current(?:\\s+ability)?\\s*\\/\\s*potential\\s+ability|current\\s+ability|potential\\s+ability|ability|potential)')}(?:\\s*\\(\\s*(?:CA|PA|CA\\s*\\/\\s*PA)\\s*\\))?)$`,
);
const TABLE_NEG_RE = new RegExp(`^${NEG}$`);
const TABLE_APPROX_PREFIX_RE =
  /^(?:(?:approx(?:\.|imately)?|around|about|roughly)\s+)?(?:[~≈]\s*)?/i;
const TABLE_TRAILING_QUALIFIER_RE = /\s*\([^()]*\)\s*$/;
const TABLE_RANGE_RE = /^(\d{1,3})(?:\s*[-–—]\s*|\s+to\s+)(\d{1,3})$/i;

function isRawCaPaCellPart(raw: string, allowLowInt: boolean): boolean {
  const token = raw
    .replace(TABLE_TRAILING_QUALIFIER_RE, '')
    .trim()
    .replace(TABLE_APPROX_PREFIX_RE, '')
    .trim();
  if (!token) return false;
  if (TABLE_NEG_RE.test(token)) return true;
  if (/^\d{1,3}$/.test(token)) {
    const n = Number(token);
    return allowLowInt ? n >= 1 && n <= 200 : n >= 6 && n <= 200;
  }
  const rangeMatch = token.match(TABLE_RANGE_RE);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    const min = allowLowInt ? 1 : 6;
    return a >= min && a <= 200 && b >= min && b <= 200;
  }
  return false;
}

function isRawCaPaTableCell(rawCell: string): boolean {
  const cleaned = rawCell.replace(TABLE_CELL_WRAP_RE, '').trim();
  if (!cleaned || /%|★|⭐|stars?/i.test(cleaned)) return false;
  const stripped = cleaned.replace(TABLE_TRAILING_QUALIFIER_RE, '').trim();
  if (!stripped) return false;
  if (stripped.includes('/')) {
    const halves = stripped.split('/');
    if (halves.length !== 2) return false;
    const [left, right] = halves;
    if (!isRawCaPaCellPart(left, true) || !isRawCaPaCellPart(right, true)) return false;
    return isRawCaPaCellPart(left, false) || isRawCaPaCellPart(right, false);
  }
  return isRawCaPaCellPart(stripped, false);
}

export interface MarkdownPipeTableScanOptions {
  /**
   * Given a cleaned header cell (markdown wrappers stripped and trimmed),
   * returns a non-empty label if this column should be scanned, or null otherwise.
   */
  resolveHeader: (cleanedCell: string) => string | null;
  /**
   * Given a raw cell string from a data row under a matched column header,
   * returns true if the cell contains a sensitive numeric value.
   */
  isSensitiveCell: (rawCell: string) => boolean;
  /**
   * Optional callback invoked for each detected sensitive cell.
   * When omitted, the cell is redacted in-place with `[redacted]`.
   */
  onMatch?: (headerLabel: string, rawCell: string) => void;
}

function parsePipeRow(line: string | undefined): {
  parts: string[];
  lead: number;
  cellCount: number;
  isSep: boolean;
} | null {
  if (!line || !line.includes('|')) return null;
  const parts = line.split('|');
  const lead = line.trimStart().startsWith('|') ? 1 : 0;
  const trail = line.trimEnd().endsWith('|') ? 1 : 0;
  const cellCount = parts.length - lead - trail;
  if (cellCount <= 0) return null;
  let nonEmpty = 0;
  let sepCount = 0;
  for (let c = 0; c < cellCount; c++) {
    const cell = parts[lead + c].replace(TABLE_CELL_WRAP_RE, '').trim();
    if (!cell) continue;
    nonEmpty++;
    if (TABLE_SEP_CELL_RE.test(cell)) sepCount++;
  }
  return { parts, lead, cellCount, isSep: nonEmpty > 0 && sepCount === nonEmpty };
}

/**
 * Lightweight, dependency-free header-aware Markdown pipe-table scanner
 * shared by CA/PA, hidden-attribute, and phase-validation utilities.
 *
 * Uses an explicit table state machine that binds `activeCols` only on the
 * first pipe row of a table block or on a row followed by a Markdown separator
 * line, never resetting `activeCols` on a data row containing header keywords.
 */
export function scanMarkdownPipeTables(
  text: string,
  options: MarkdownPipeTableScanOptions,
): string {
  if (!text.includes('|')) return text;
  const segments = text.split(/(\r?\n)/);
  let locked = false;
  let activeCols: Map<number, string> | null = null;
  let changed = false;

  for (let i = 0; i < segments.length; i += 2) {
    const row = parsePipeRow(segments[i]);
    if (!row) {
      locked = false;
      activeCols = null;
      continue;
    }

    if (row.isSep) {
      locked = true;
      continue;
    }

    const nextIsSeparator = parsePipeRow(segments[i + 2])?.isSep === true;
    if (nextIsSeparator || !locked) {
      const headerCols = new Map<number, string>();
      for (let c = 0; c < row.cellCount; c++) {
        const cell = row.parts[row.lead + c].replace(TABLE_CELL_WRAP_RE, '').trim();
        if (!cell) continue;
        const headerLabel = options.resolveHeader(cell);
        if (headerLabel) headerCols.set(c, headerLabel);
      }
      if (nextIsSeparator || headerCols.size > 0) {
        locked = true;
        activeCols = headerCols.size > 0 ? headerCols : null;
      }
      continue;
    }

    if (!activeCols) continue;

    let lineChanged = false;
    for (const [colIdx, headerLabel] of activeCols) {
      if (colIdx >= row.cellCount) continue;
      const partIdx = row.lead + colIdx;
      const rawCell = row.parts[partIdx];
      if (!options.isSensitiveCell(rawCell)) continue;
      if (options.onMatch) {
        options.onMatch(headerLabel, rawCell);
      } else {
        row.parts[partIdx] = rawCell.replace(/\S(?:[\s\S]*\S)?/, '[redacted]');
        lineChanged = true;
      }
    }

    if (lineChanged) {
      segments[i] = row.parts.join('|');
      changed = true;
    }
  }

  return changed ? segments.join('') : text;
}

function scanPipeTables(text: string, matches?: string[]): string {
  return scanMarkdownPipeTables(text, {
    resolveHeader: (cell) => (TABLE_CA_PA_HEADER_RE.test(cell) ? cell : null),
    isSensitiveCell: isRawCaPaTableCell,
    ...(matches
      ? {
          onMatch: (headerLabel, rawCell) => {
            matches.push(`${headerLabel}: ${rawCell.trim()}`);
          },
        }
      : {}),
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Redacts all raw numeric CA/PA tokens with `[redacted]`.
 */
export function scrubRawCaPaTokens(text: string): string {
  let result = text;
  for (const pattern of RAW_CA_PA_PATTERNS) {
    result = result.replace(pattern, '[redacted]');
  }
  return scanPipeTables(result);
}

export interface ScrubRawCaPaPayloadOptions {
  stripForbiddenKeys?: boolean;
}

/**
 * Recursively scrubs raw numeric CA/PA tokens from all string values inside
 * arrays and plain JSON objects. Optionally strips keys named `ca`, `pa`,
 * `current_ability`, or `potential_ability` (used for untrusted AI inputs).
 */
export function scrubRawCaPaInPayload<T>(value: T, options?: ScrubRawCaPaPayloadOptions): T {
  if (typeof value === 'string') {
    return scrubRawCaPaTokens(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubRawCaPaInPayload(item, options)) as T;
  }
  if (isPlainRecord(value)) {
    const stripForbiddenKeys = options?.stripForbiddenKeys === true;
    const next: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (stripForbiddenKeys && FORBIDDEN_CA_PA_KEY_RE.test(key.trim())) {
        continue;
      }
      next[key] = scrubRawCaPaInPayload(entry, options);
    }
    return next as T;
  }
  return value;
}

/**
 * Detects any raw numeric CA/PA tokens matching the canonical pattern list
 * across both prose and header-aware Markdown pipe tables.
 */
export function detectRawCaPaTokens(
  text: string,
  patterns: readonly RegExp[] = RAW_CA_PA_PATTERNS,
): string[] {
  if (!text) return [];
  const matches: string[] = [];
  let remaining = text;
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    remaining = remaining.replace(pattern, (hit) => {
      matches.push(hit);
      return ' '.repeat(hit.length);
    });
  }
  scanPipeTables(remaining, matches);
  return matches;
}
