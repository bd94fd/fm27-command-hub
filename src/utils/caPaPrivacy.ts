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
const MD_WRAP = '(?:\\*\\*|__|\\*|`|["\'])?';
const MD_WRAP_NO_QUOTE = '(?:\\*\\*|__|\\*|`)?';
const PROSE_CONNECTOR = '(?:[Ii][Ss]|[Oo][Ff]|[Aa][Tt])';
const APPROX_WORD =
  '(?:[Aa][Pp][Pp][Rr][Oo][Xx](?:\\.|[Ii][Mm][Aa][Tt][Ee][Ll][Yy])?|[Aa][Rr][Oo][Uu][Nn][Dd]|[Aa][Bb][Oo][Uu][Tt]|[Rr][Oo][Uu][Gg][Hh][Ll][Yy])';
const OPT_APPROX = `(?:(?:[~≈]\\s*|${APPROX_WORD}\\s+))?`;
const NEG_PA_VALUE = '-(?:10|[1-9](?:\\.\\d)?)';
const VALUE_1_3 = `(?:${NEG_PA_VALUE}|\\d{1,3}(?:\\s*[-–—]\\s*\\d{1,3})?)`;
const VALUE_2_3 = `(?:${NEG_PA_VALUE}|\\d{2,3}(?:\\s*[-–—]\\s*\\d{2,3})?)`;
const VALUE_SINGLE_2_3 = `(?:${NEG_PA_VALUE}|\\d{2,3})`;
const SAFE_VALUE_GUARD =
  '(?!\\.\\d|\\s*\\/\\s*5(?:\\s*(?:★|⭐|stars?\\b)|\\b)|\\s*(?:%|★|⭐|stars?\\b))';
const REVERSED_PREFIX = '(?<=^|[\\s(,|])(?:[~≈]\\s*)?';
const FULL_LABEL = '(?:Current|Potential)\\s+Ability';
const SHORT_LABEL = '(?:CA|PA)';
const COLON_OR_PROSE = `(?:\\s*[:=]${MD_WRAP}\\s*|\\s+(?:${PROSE_CONNECTOR}\\s+)?)`;

const makeParenPattern = (label: string, value: string, flags: string) =>
  new RegExp(
    `${MD_WRAP_NO_QUOTE}\\b${label}\\b${MD_WRAP_NO_QUOTE}\\s*\\(\\s*${MD_WRAP_NO_QUOTE}${OPT_APPROX}${value}\\b${SAFE_VALUE_GUARD}${MD_WRAP_NO_QUOTE}\\s*\\)`,
    flags,
  );

const makeTablePattern = (label: string, flags: string) =>
  new RegExp(
    `\\|\\s*${MD_WRAP_NO_QUOTE}${label}${MD_WRAP_NO_QUOTE}\\s*\\|\\s*${MD_WRAP_NO_QUOTE}${OPT_APPROX}${VALUE_1_3}\\b${SAFE_VALUE_GUARD}${MD_WRAP_NO_QUOTE}\\s*\\|`,
    flags,
  );

export const RAW_CA_PA_PATTERNS: readonly RegExp[] = [
  // Combined `CA/PA` pair with `:`, `=`, prose connector (`of`/`is`/`at`), and optional approx marker
  new RegExp(
    `${MD_WRAP}\\bCA\\s*\\/\\s*PA\\b${MD_WRAP}${COLON_OR_PROSE}${MD_WRAP}${OPT_APPROX}${VALUE_1_3}\\s*\\/\\s*${OPT_APPROX}${VALUE_1_3}\\b${SAFE_VALUE_GUARD}${MD_WRAP}`,
    'g',
  ),
  // Compact paired `CA 145 / PA 175` or `CA145/PA-10`
  new RegExp(
    `\\bCA\\s*${OPT_APPROX}\\d{2,3}\\s*\\/\\s*PA\\s*${OPT_APPROX}${VALUE_SINGLE_2_3}\\b${SAFE_VALUE_GUARD}`,
    'g',
  ),
  // Spelled-out `Current Ability` / `Potential Ability` with `:`, `=`, prose connector, or space + approx
  new RegExp(
    `${MD_WRAP}\\b${FULL_LABEL}\\b${MD_WRAP}${COLON_OR_PROSE}${MD_WRAP}${OPT_APPROX}${VALUE_1_3}\\b${SAFE_VALUE_GUARD}${MD_WRAP}`,
    'gi',
  ),
  // Spelled-out parenthesized: `Current Ability (145)`, `Potential Ability (~175)`
  makeParenPattern(FULL_LABEL, VALUE_1_3, 'gi'),
  // Spelled-out Markdown table cell: `| Current Ability | 145 |`
  makeTablePattern(FULL_LABEL, 'gi'),
  // Spelled-out reversed: `145 Current Ability`, `~145 Current Ability`, `-8.5 Potential Ability`
  new RegExp(`${REVERSED_PREFIX}(?:${NEG_PA_VALUE}|\\b\\d{2,3})\\s+${FULL_LABEL}\\b`, 'gi'),
  // Short uppercase `CA`/`PA` with `:` or `=` and optional approx marker
  new RegExp(
    `${MD_WRAP}\\b${SHORT_LABEL}\\b${MD_WRAP}\\s*[:=]${MD_WRAP}\\s*${MD_WRAP}${OPT_APPROX}${VALUE_1_3}\\b${SAFE_VALUE_GUARD}${MD_WRAP}`,
    'g',
  ),
  // Short uppercase `CA`/`PA` with space, optional prose connector (`is`/`of`/`at`), and optional approx marker
  new RegExp(
    `${MD_WRAP}\\b${SHORT_LABEL}\\b${MD_WRAP}\\s+(?:${PROSE_CONNECTOR}\\s+)?${MD_WRAP}${OPT_APPROX}${VALUE_2_3}\\b${SAFE_VALUE_GUARD}${MD_WRAP}`,
    'g',
  ),
  // Short uppercase `CA`/`PA` parenthesized: `CA (145)`, `CA (~145)`, `PA (-9)`
  makeParenPattern(SHORT_LABEL, VALUE_2_3, 'g'),
  // Short uppercase `CA`/`PA` Markdown table cell: `| CA | 145 |`, `| PA | ~175 |`
  makeTablePattern(SHORT_LABEL, 'g'),
  // Compact no-space `CA145`, `PA-9`, `CA~145`
  new RegExp(`\\b${SHORT_LABEL}(?:[~≈]\\s*)?${VALUE_SINGLE_2_3}\\b${SAFE_VALUE_GUARD}`, 'g'),
  // Short uppercase `CA`/`PA` reversed: `145 CA`, `~145 CA`, `-8.5 PA`
  new RegExp(
    `${REVERSED_PREFIX}(?:${NEG_PA_VALUE}|\\b\\d{2,3})\\s+${SHORT_LABEL}\\b(?!\\s*(?:[:=]|\\d|-\\d))`,
    'g',
  ),
];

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
