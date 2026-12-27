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
const CP = `(?:\\s*[:=]${W}\\s*|\\s+(?:${CONN}\\s+)?)`;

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
    `${REV}${VS}\\s*\\/\\s*${APPROX}${VS}\\s+(?:CA\\s*\\/\\s*PA|CA|PA)${W_R}(?!\\s*(?:[:=]|\\d|-\\d))`,
    'g',
  ),
  new RegExp(`${W_L}CA\\s*${APPROX}\\d{2,3}\\s*\\/\\s*PA\\s*${APPROX}${VS}${GUARD}${W_R}`, 'g'),
  ...trio('(?:CA|PA)', `${V23}\\s*\\/\\s*${APPROX}${V23}`),
  ...trio(
    'Current(?:\\s+Ability)?\\s*\\/\\s*Potential\\s+Ability',
    `${V13}\\s*\\/\\s*${APPROX}${V13}`,
    'gi',
  ),
  ...trio('(?:Current|Potential)\\s+Ability', `${V23}\\s*\\/\\s*${APPROX}${V23}`, 'gi'),
  ...trio('(?:Current|Potential)\\s+Ability', V13, 'gi'),
  new RegExp(`${REV}(?:${NEG}|\\d{2,3})\\s+(?:Current|Potential)\\s+Ability${W_R}`, 'gi'),
  mk('(?:CA|PA)', V13, 'g', `\\s*[:=]${W}\\s*`),
  mk('(?:CA|PA)', V23, 'g', `\\s+(?:${CONN}\\s+)?`),
  trio('(?:CA|PA)', V23)[1],
  trio('(?:CA|PA)', V13)[2],
  new RegExp(`${W_L}(?:CA|PA)(?:[~≈]\\s*)?${VS}${GUARD}${W_R}`, 'g'),
  new RegExp(`${REV}(?:${NEG}|\\d{2,3})\\s+(?:CA|PA)${W_R}(?!\\s*(?:[:=]|\\d|-\\d))`, 'g'),
];

const FORBIDDEN_CA_PA_KEY_RE = /^(?:raw_?)?(?:ca|pa|ca_?pa|current_?ability|potential_?ability)$/i;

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
  return result;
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
 * Detects any raw numeric CA/PA tokens matching the canonical pattern list.
 */
export function detectRawCaPaTokens(text: string): string[] {
  if (!text) return [];
  const matches: string[] = [];
  let remaining = text;
  for (const pattern of RAW_CA_PA_PATTERNS) {
    pattern.lastIndex = 0;
    remaining = remaining.replace(pattern, (hit) => {
      matches.push(hit);
      return ' '.repeat(hit.length);
    });
  }
  return matches;
}
