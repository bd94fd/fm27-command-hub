/**
 * Canonical FM27 zero-raw-CA/PA privacy utility shared across client context
 * builders, pre-flight payload diagnostics, server AI routes, and FM27
 * response accuracy checks.
 *
 * Matches:
 * - Spelled-out labels (case-insensitive): `Current Ability: 138`, `Potential Ability 180`,
 *   `Potential Ability: -10`, `Current Ability (145)`, `| Current Ability | 145 |`,
 *   `145 Current Ability`
 * - Compact slash forms (uppercase `CA`/`PA`): `CA145/PA175`, `CA 145 / PA -10`
 * - Uppercase `CA`/`PA` with colons, equals, spaces, or prepositions (`of`, `is`, `at`),
 *   including negative PA ranges (`-1` to `-10` and half-steps like `-8.5`):
 *   `CA: 155`, `PA=178`, `CA 145`, `PA -8.5`, `CA of 138`, `PA is 165`, `CA at 130`
 * - Uppercase `CA`/`PA` parenthesized, Markdown table cells, and reversed forms:
 *   `CA (145)`, `PA (-9)`, `| CA | 145 |`, `145 CA`, `-8.5 PA`
 *
 * Enforces uppercase matching on short `CA`/`PA` abbreviations so mixed-case or
 * lowercase tokens like `Pa=14`, `ca=12`, and `ca 145` are NOT over-redacted.
 */
export const RAW_CA_PA_PATTERNS: readonly RegExp[] = [
  /(?:\*\*|__|\*|`|["'])?\bCA\s*\/\s*PA\b(?:\*\*|__|\*|`|["'])?\s*[:=]?(?:\*\*|__|\*|`|["'])?\s*(?:\*\*|__|\*|`|["'])?(?:-(?:10|[1-9](?:\.\d)?)|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)\s*\/\s*(?:-(?:10|[1-9](?:\.\d)?)|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))(?:\*\*|__|\*|`|["'])?/g,
  /\bCA\s*\d{2,3}\s*\/\s*PA\s*(?:-(?:10|[1-9](?:\.\d)?)|\d{2,3})\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))/g,
  /(?:\*\*|__|\*|`|["'])?\b(?:Current\s+Ability|Potential\s+Ability)\b(?:\*\*|__|\*|`|["'])?(?:\s*[:=](?:\*\*|__|\*|`|["'])?\s*|\s+(?:is|of|at)\s+|\s+)(?:\*\*|__|\*|`|["'])?(?:-(?:10|[1-9](?:\.\d)?)|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))(?:\*\*|__|\*|`|["'])?/gi,
  /(?:\*\*|__|\*|`)?\b(?:Current\s+Ability|Potential\s+Ability)\b(?:\*\*|__|\*|`)?\s*\(\s*(?:\*\*|__|\*|`)?(?:-(?:10|[1-9](?:\.\d)?)|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))(?:\*\*|__|\*|`)?\s*\)/gi,
  /\|\s*(?:\*\*|__|\*|`)?(?:Current\s+Ability|Potential\s+Ability)(?:\*\*|__|\*|`)?\s*\|\s*(?:\*\*|__|\*|`)?(?:-(?:10|[1-9](?:\.\d)?)|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))(?:\*\*|__|\*|`)?\s*\|/gi,
  /(?<=^|[\s(,|])(?:-(?:10|[1-9](?:\.\d)?)|\b\d{2,3})\s+(?:Current\s+Ability|Potential\s+Ability)\b/gi,
  /(?:\*\*|__|\*|`|["'])?\b(?:CA|PA)\b(?:\*\*|__|\*|`|["'])?\s*[:=](?:\*\*|__|\*|`|["'])?\s*(?:\*\*|__|\*|`|["'])?(?:-(?:10|[1-9](?:\.\d)?)|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))(?:\*\*|__|\*|`|["'])?/g,
  /(?:\*\*|__|\*|`|["'])?\b(?:CA|PA)\b(?:\*\*|__|\*|`|["'])?\s+(?:(?:[Ii][Ss]|[Oo][Ff]|[Aa][Tt])\s+)?(?:\*\*|__|\*|`|["'])?(?:-(?:10|[1-9](?:\.\d)?)|\d{2,3}(?:\s*[-–—]\s*\d{2,3})?)\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))(?:\*\*|__|\*|`|["'])?/g,
  /(?:\*\*|__|\*|`)?\b(?:CA|PA)\b(?:\*\*|__|\*|`)?\s*\(\s*(?:\*\*|__|\*|`)?(?:-(?:10|[1-9](?:\.\d)?)|\d{2,3}(?:\s*[-–—]\s*\d{2,3})?)\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))(?:\*\*|__|\*|`)?\s*\)/g,
  /\|\s*(?:\*\*|__|\*|`)?(?:CA|PA)(?:\*\*|__|\*|`)?\s*\|\s*(?:\*\*|__|\*|`)?(?:-(?:10|[1-9](?:\.\d)?)|\d{1,3}(?:\s*[-–—]\s*\d{1,3})?)\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))(?:\*\*|__|\*|`)?\s*\|/g,
  /\b(?:CA|PA)(?:-(?:10|[1-9](?:\.\d)?)|\d{2,3})\b(?!\.\d|\s*\/\s*5(?:\s*(?:★|⭐|stars?\b)|\b)|\s*(?:%|★|⭐|stars?\b))/g,
  /(?<=^|[\s(,|])(?:-(?:10|[1-9](?:\.\d)?)|\b\d{2,3})\s+(?:CA|PA)\b(?!\s*(?:[:=]|\d|-\d))/g,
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
