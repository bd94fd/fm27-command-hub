/**
 * Canonical FM27 zero-raw-CA/PA privacy utility shared across client context
 * builders, pre-flight payload diagnostics, and server AI routes.
 *
 * Matches:
 * - Spelled-out labels: `Current Ability: 138`, `Potential Ability 180`
 * - Colon/equals abbreviations: `CA: 155`, `PA=178`
 * - Uppercase space-delimited tokens only: `CA 145`, `PA 175`
 *   (uppercase-only so normal lowercase prose is not over-redacted)
 */
export const RAW_CA_PA_PATTERNS: readonly RegExp[] = [
  /\b(?:Current\s+Ability|Potential\s+Ability)(?:\s*[:=]\s*|\s+)\d{1,3}\b/gi,
  /\b(?:CA|PA)\s*[:=]\s*\d{1,3}\b/gi,
  /\b(?:CA|PA)\s+\d{2,3}\b/g,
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
  for (const pattern of RAW_CA_PA_PATTERNS) {
    pattern.lastIndex = 0;
    for (const hit of text.matchAll(pattern)) {
      matches.push(hit[0]);
    }
  }
  return matches;
}
