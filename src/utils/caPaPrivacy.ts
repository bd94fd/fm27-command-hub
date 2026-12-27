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

const N_TOK = '(?:\\*\\*|__|\\*|_|`)';
const W_TOK = `(?:${N_TOK}|["'])`;
const W = `${W_TOK}?`;
const bL = (t: string) => `(?:(?<![^\\W_])${t}|(?<!\\w))`;
const bR = (t: string) => `(?:${t}(?![^\\W_])|(?!\\w))`;
const [W_L, W_R, N_L, N_R] = [bL(W_TOK), bR(W_TOK), bL(N_TOK), bR(N_TOK)];
const CONN = ci(
  '(?:is|of|at|(?:sits|stands|hovers)\\s+(?:at|around|near|in)|(?:estimated|projected|peaks)\\s+(?:at|around|near)|rated(?:\\s+(?:at|around|near))?|projects\\s+to|reaches|equals)',
);
const APPROX = `(?:(?:[~≈]\\s*|${ci('(?:approx(?:\\.|imately)?|around|about|roughly)')}\\s+))?`;
const NEG = '-(?:10|[1-9]5|[1-9](?:\\.\\d)?)';
const rng = (d: string) => `(?:${NEG}|\\d{${d}}(?:\\s*[-–—]\\s*\\d{${d}})?)`;
const V13 = rng('1,3');
const V23 = rng('2,3');
const VS = `(?:${NEG}|\\d{2,3})`;
const STAR = `${ci('star')}s?(?![^\\W_])`;
const GUARD = `(?!\\.\\d|\\s*\\/\\s*5(?:\\s*(?:★|⭐|${STAR})|\\b)|\\s*(?:%|★|⭐)|(?<=(?:^|[^\\d.-])[1-5](?:\\s*[-–—]\\s*[1-5])?)(?:\\s*[-–—]\\s*[1-5])?\\s*${STAR})`;
const REV = `(?:(?<=^|[\\s(,|])|(?<![^\\W_])${W_TOK})(?:[~≈]\\s*)?`;
const CP = `(?:\\s*[:=]${W}\\s*|\\s+(?:${CONN}\\s+)?)`;
const NO_TRAIL = '(?!\\s*(?:[:=]|\\d|-\\d))';
const CP_LBL = '(?:CA|PA)';
const AB_LBL = '(?:Current|Potential)\\s+Ability';
const sl = (v: string) => `${v}\\s*\\/\\s*${APPROX}${v}`;

const mk = (l: string, v: string, f = 'g', c = CP): RegExp =>
  new RegExp(`${W_L}${l}${W_R}${c}${W_L}${APPROX}${v}${GUARD}${W_R}`, f);

const trio = (l: string, v: string, f = 'g'): RegExp[] => [
  mk(l, v, f),
  new RegExp(`${N_L}${l}${N_R}\\s*\\(\\s*${N_L}${APPROX}${v}${GUARD}${N_R}\\s*\\)`, f),
  new RegExp(`\\|\\s*${N_L}${l}${N_R}\\s*\\|\\s*${N_L}${APPROX}${v}${GUARD}${N_R}\\s*\\|`, f),
];

export const RAW_CA_PA_PATTERNS: readonly RegExp[] = [
  ...trio('CA\\s*\\/\\s*PA', sl(V13)),
  new RegExp(`${REV}${sl(VS)}\\s+(?:CA\\s*\\/\\s*PA|CA|PA)${W_R}${NO_TRAIL}`, 'g'),
  new RegExp(`${W_L}CA\\s*${APPROX}\\d{2,3}\\s*\\/\\s*PA\\s*${APPROX}${VS}${GUARD}${W_R}`, 'g'),
  ...trio(CP_LBL, sl(V23)),
  ...trio('Current(?:\\s+Ability)?\\s*\\/\\s*Potential\\s+Ability', sl(V13), 'gi'),
  ...trio(AB_LBL, `(?:${sl(V23)}|${V13})`, 'gi'),
  new RegExp(`${REV}${VS}\\s+${AB_LBL}${W_R}`, 'gi'),
  mk(CP_LBL, V13, 'g', `\\s*[:=]${W}\\s*`),
  mk(CP_LBL, V23, 'g', `\\s+(?:${CONN}\\s+)?`),
  trio(CP_LBL, V23)[1],
  trio(CP_LBL, V13)[2],
  new RegExp(`${W_L}${CP_LBL}(?:[~≈]\\s*)?${VS}${GUARD}${W_R}`, 'g'),
  new RegExp(`${REV}${VS}\\s+${CP_LBL}${W_R}${NO_TRAIL}`, 'g'),
];

const FORBIDDEN_CA_PA_KEY_RE = /^(?:raw_?)?(?:ca|pa|ca_?pa|current_?ability|potential_?ability)$/i;

const isPlainRecord = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

/**
 * Redacts all raw numeric CA/PA tokens with `[redacted]`.
 */
export const scrubRawCaPaTokens = (text: string): string =>
  RAW_CA_PA_PATTERNS.reduce((r, p) => r.replace(p, '[redacted]'), text);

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
