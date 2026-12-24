/**
 * Lightweight FM27 accuracy guard with zero JSON catalog imports.
 * Used by AutoSyncWorkspace for instant chat-turn fact-checking without pulling
 * fm27KnowledgeBase.ts and fm27Roles.json into the cold-start bundle.
 */

import { RAW_CA_PA_PATTERNS } from './caPaPrivacy.ts';

export const RETIRED_FM24_ROLES = [
  'Mezzala',
  'Enganche',
  'Trequartista',
  'Carrilero',
  'Raumdeuter',
  'Segundo Volante',
  'Inverted Wing-Back',
  'Complete Wing-Back',
  'Roam From Position',
  'Pressing Forward',
  'Advanced Forward',
  'Complete Forward',
  'Shadow Striker',
  'Regista',
  'Roaming Playmaker',
  'Roam Playmaker',
  'Ball-Winning Midfielder',
  'Ball-Playing Defender',
  'Libero',
  'Inverted Winger',
  'Inverted Full-Back',
  'Anchor',
  'Wide Playmaker',
  'Defensive Winger',
  'No-Nonsense Full-Back',
  'Wide Target Forward',
  'Attacking Wing-Back',
] as const;

export const OOP_ONLY_FM27_ROLES = [
  'Line-Holding Keeper',
  'Sweeper Keeper',
  'Covering Centre-Back',
  'Stopping Centre-Back',
  'Covering Wide Centre-Back',
  'Stopping Wide Centre-Back',
  'Holding Full-Back',
  'Pressing Full-Back',
  'Holding Wing-Back',
  'Pressing Wing-Back',
  'Dropping Defensive Midfielder',
  'Pressing Defensive Midfielder',
  'Screening Defensive Midfielder',
  'Wide Covering Defensive Midfielder',
  'Pressing Central Midfielder',
  'Screening Central Midfielder',
  'Wide Covering Central Midfielder',
  'Tracking Wide Midfielder',
  'Wide Outlet Wide Midfielder',
  'Central Outlet Attacking Midfielder',
  'Splitting Outlet Attacking Midfielder',
  'Tracking Attacking Midfielder',
  'Inside Outlet Winger',
  'Tracking Winger',
  'Wide Outlet Winger',
  'Central Outlet Centre Forward',
  'Splitting Outlet Centre Forward',
  'Tracking Centre Forward',
] as const;

export const IP_ONLY_FM27_ROLES = [
  'Ball-Playing Goalkeeper',
  'No-Nonsense Goalkeeper',
  'Ball-Playing Centre-Back',
  'No-Nonsense Centre-Back',
  'Advanced Centre-Back',
  'Overlapping Centre-Back',
  'Inside Full-Back',
  'Inside Wing-Back',
  'Playmaking Wing-Back',
  'Advanced Wing-Back',
  'Box-to-Box Midfielder',
  'Box-to-Box Playmaker',
  'Deep-Lying Playmaker',
  'Half-Back',
  'Advanced Playmaker',
  'Midfield Playmaker',
  'Wide Central Midfielder',
  'Inside Winger',
  'Playmaking Winger',
  'Channel Midfielder',
  'Free Role',
  'Second Striker',
  'Wide Forward',
  'Inside Forward',
  'Channel Forward',
  'Deep-Lying Forward',
  'False Nine',
  'Poacher',
  'Target Forward',
] as const;

export const SHARED_FM27_ROLES = [
  'Goalkeeper',
  'Centre-Back',
  'Wide Centre-Back',
  'Full-Back',
  'Wing-Back',
  'Defensive Midfielder',
  'Central Midfielder',
  'Wide Midfielder',
  'Attacking Midfielder',
  'Winger',
  'Centre Forward',
] as const;

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildFlexibleRolePattern(role: string): string {
  return escapeRegexLiteral(role).replace(/-/g, '[-\\s]+');
}

const KNOWN_ROLE_DUTY_ANCHOR_PATTERN = Array.from(
  new Set<string>([
    ...IP_ONLY_FM27_ROLES,
    ...OOP_ONLY_FM27_ROLES,
    ...SHARED_FM27_ROLES,
    ...RETIRED_FM24_ROLES,
  ]),
)
  .sort((a, b) => b.length - a.length)
  .map((role) => buildFlexibleRolePattern(role))
  .join('|');

export const RETIRED_FM24_DUTY_PATTERNS: RegExp[] = [
  /\b(Defend|Support|Attack)\s+duty\b/i,
  /\bDefend\/Support\/Attack\s+dut(?:y|ies)\b/i,
  /(?<!\b(?:[Ff]ocus(?:ed|ing)?|[Rr]el(?:y|ies|ying|ied)|[Dd]epend(?:s|ing)?|[Cc]oncentrat(?:e|es|ing)|[Cc]ount(?:s|ing)?|[Ee]mphasis(?:e|ze)?|[Ww]ork(?:s|ing)?|[Bb]uild(?:s|ing)?)\s)\b[Oo]n\s+(Defend|Support|Attack)\b(?!\s+(?:and\s+[Dd]efen[cs]e|transitions?|from\s+the)\b)/,
  /(?<!\b(?:Set\s+Pieces?|Corners?|Free\s+Kicks?|Throw[- ]Ins?|Transitions?|Penalties)\s)\((Defend|Support|Attack)\)/,
  /\b(CB|FB|WB|DM|CM|AM|IW|IF|AF|PF|W|ST|CF|DLP|AP|BBM|BWM|GK|SK|WCB|BPD|IWB|CWB|SV|MEZ|RPM|REG|CAR|SS|DLF|F9|HB|NCB|IFB|CD|TF|TM|LB|RB|LW|RW|MC|AMC|AMR|AML|STC|DC|DR|DL|WBR|WBL)\s*[-–—]\s*(De|Su|At|Defend|Support|Attack)\b/,
  new RegExp(
    `\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})\\s*[-–—]\\s*(?:Defend|Support|Attack)\\b`,
    'i',
  ),
  new RegExp(`\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})\\s*[-–—]\\s*(?:De|Su|At)\\b`),
];

export const RAW_CA_PA_LEAK_PATTERNS: readonly RegExp[] = RAW_CA_PA_PATTERNS;

export const HIDDEN_ATTRIBUTE_LEAK_PATTERNS: RegExp[] = [
  /\b(?:consistency|important matches|big matches|injury proneness|ambition|professionalism|dirtiness|adaptability|controversy|loyalty|pressure|sportsmanship|temperament|versatility)(?:\s*[:=]\s*|\s+(?:is|of|at)\s+|\s+)(?:20|1\d|[1-9])(?:\s*\/\s*20)?\b(?!\s*%|\.\d|:\d{2}\b|\s*\/\s*(?!20\b)\d+|\s*(?:★|⭐|stars?\b)|\s*[-–]\s*\d|\s+on\s+\d|\s*[-–]\s*(?:year|month|week|day|match|game|season|fixture|man|men|player|step|part|goal|point|nil)\b|\s*(?:times?|mins?|minutes?|secs?|seconds?|yards?|met(?:er|re)s?|goals?|shots?|passes?|matches?|games?|fixtures?|seasons?|weeks?|days?|months?|years?|hours?|points?|pts|players?|men|defenders?|midfielders?|forwards?|strikers?|wingers?|zones?|thirds?|lines?|phases?|turns?|rounds?|wins?|draws?|loss(?:es)?|defeats?|tackles?|interceptions?|clearances?|blocks?|duels?|fouls?|cards?|saves?|assists?|cross(?:es)?|dribbles?|chances?|corners?|recover(?:y|ies)|clean\s+sheets?|st|nd|rd|th)\b)/i,
  /\b(?:consistency|important matches|big matches|injury proneness|ambition|professionalism|dirtiness|adaptability|controversy|loyalty|pressure|sportsmanship|temperament|versatility)\s*\(\s*(?:20|1\d|[1-9])(?:\s*\/\s*20)?\s*\)/i,
  /\|\s*(?:consistency|important matches|big matches|injury proneness|ambition|professionalism|dirtiness|adaptability|controversy|loyalty|pressure|sportsmanship|temperament|versatility)\s*\|\s*(?:20|1\d|[1-9])(?:\s*\/\s*20)?\s*\|/i,
  /(?<!\d[.,-])\b(?:(?:20|1\d|[1-9])\s*\/\s*20\s+(?:consistency|important matches|big matches|injury proneness|ambition|professionalism|dirtiness|adaptability|controversy|loyalty|pressure|sportsmanship|temperament|versatility)|(?:20|1\d|[1-9])\s+(?:consistency|injury proneness|ambition|professionalism|dirtiness|adaptability|controversy|loyalty|sportsmanship|temperament|versatility)|(?:20|1\d)\s+(?:important matches|big matches|pressure))\b/i,
];

export function normalizeInlineMarkdown(text: string): string {
  return text.replace(/\*\*|__|`/g, '').replace(/\*/g, '');
}

function normalizeRoleForPhaseLookup(role: string | null | undefined): string {
  if (typeof role !== 'string') return '';
  return normalizeInlineMarkdown(role)
    .trim()
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(
      /(?:\s*[-–—]\s*(?:support|attack|defend|su|at|de|in[- ]possession|out[- ]of[- ]possession|ip|oop))+\s*$/i,
      '',
    )
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/[-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const OOP_ONLY_FM27_ROLE_SET = new Set<string>(
  OOP_ONLY_FM27_ROLES.map((role) => normalizeRoleForPhaseLookup(role)),
);

const IP_ONLY_FM27_ROLE_SET = new Set<string>(
  IP_ONLY_FM27_ROLES.map((role) => normalizeRoleForPhaseLookup(role)),
);

const RETIRED_FM24_ROLE_MATCHERS: ReadonlyArray<{
  role: (typeof RETIRED_FM24_ROLES)[number];
  roleRegex: RegExp;
  proseRegexes: RegExp[];
}> = RETIRED_FM24_ROLES.map((role) => {
  const flexible = buildFlexibleRolePattern(role);
  const pluralSuffix = role === 'Anchor' || role === 'Roam From Position' ? '' : 's?';
  const roleRegex = new RegExp(`\\b${flexible}${pluralSuffix}\\b`, 'i');
  // Avoid false positives on verb usage like "to anchor build-up play" or "Anchor the midfield"
  // while still flagging capitalized role references or explicit role phrasing ("as an anchor", "anchor role").
  const proseRegexes =
    role === 'Anchor'
      ? [
          /\bAnchor\b(?!\s+(?:the|our|your|his|her|their|this|that|build[- ]?up|play|rest[- ]?defen[cs]e|zone)\b)/,
          /\b(?:as\s+an?\s+anchor|anchor\s+(?:role|man|dm|midfielder)|dm\s+anchor)\b/i,
        ]
      : [roleRegex];
  return { role, roleRegex, proseRegexes };
});

const OOP_ROLE_AS_IP_MATCHERS: ReadonlyArray<{ role: string; patterns: [RegExp, RegExp] }> =
  OOP_ONLY_FM27_ROLES.map((role) => {
    const flexible = buildFlexibleRolePattern(role);
    return {
      role,
      patterns: [
        new RegExp(`\\b${flexible}\\b\\s*(?:role\\s*)?(?:\\(\\s*)?(?:IP|in[- ]possession)\\b`, 'i'),
        new RegExp(
          `\\b(?:in[- ]possession|IP)\\s*(?:role\\s*)?(?:[:=\\-–—]|as\\s+an?)\\s*${flexible}\\b`,
          'i',
        ),
      ],
    };
  });

const IP_ROLE_AS_OOP_MATCHERS: ReadonlyArray<{ role: string; patterns: [RegExp, RegExp] }> =
  IP_ONLY_FM27_ROLES.map((role) => {
    const flexible = buildFlexibleRolePattern(role);
    return {
      role,
      patterns: [
        new RegExp(
          `\\b${flexible}\\b\\s*(?:(?:role\\s*)?(?:\\(\\s*)?OOP\\b|(?:role\\s+|\\(\\s*)out[- ]of[- ]possession\\b|(?:role\\s*)?[:=\\-–—]\\s*(?:OOP|out[- ]of[- ]possession)\\b(?!\\s*[:=]))`,
          'i',
        ),
        new RegExp(
          `\\b(?:out[- ]of[- ]possession|OOP)\\s*(?:role\\s*)?(?:[:=\\-–—]|as\\s+an?)\\s*${flexible}\\b`,
          'i',
        ),
      ],
    };
  });

const NEGATIVE_CONTEXT_PATTERNS: RegExp[] = [
  /\b(?:retired|deprecated|legacy|obsolete|abolished)\b/i,
  /\b(?:removed|dropped|replaced|eliminated)\s+(?:from|in|by|for)\s+(?:fm27|fm\s*27|separate\s+ip|dual[- ]phase|in[- ]possession|out[- ]of[- ]possession)\b/i,
  /\b(?:fm24|fm\s*24|fm27|fm\s*27|legacy|retired|old)\b[^.?!;\n]{0,60}\b(?:removed|dropped|replaced|eliminated)\b/i,
  /\b(?:removed|dropped|replaced|eliminated)\b[^.?!;\n]{0,60}\b(?:fm24|fm\s*24|fm27|fm\s*27|dut(?:y|ies)|roles?\s+(?:in|from)\s+fm27)\b/i,
  /\bavoid\s+(?:using\s+|mentioning\s+|recommending\s+)?(?:retired|legacy|fm24|fm\s*24|old)\b/i,
  /\b(?:do|does|did)\s+not\s+(?:exist|use|have|include|feature)\b/i,
  /\b(?:don't|doesn't)\s+(?:use|have|include|feature)\b/i,
  /\bthere\s+(?:is|are)\s+no\b[^,;.?!\n]{0,60}\b(?:in\s+fm\s*27|fm\s*24|dut(?:y|ies)|roles?)\b/i,
  /\bno\s+longer\s+(?:exist|exists|available|in\s+fm27|used)\b/i,
  /\b(?:doesn't|don't|isn't|aren't|is\s+not|are\s+not)\s+(?:exist|in\s+fm27|available|valid|an?\s+(?:ip|oop|in[- ]possession|out[- ]of[- ]possession))\b/i,
  /\b(?:never\s+use|stop\s+using|not\s+in\s+fm27|absent\s+from\s+fm27)\b/i,
];

function splitIntoClauses(text: string): string[] {
  return text
    .split(/(?:\r?\n|[!?;]+|\.+(?=\s|$)|,\s+(?=(?:so|but|however|instead)\b))+/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function isNegativeContextClause(clause: string): boolean {
  return NEGATIVE_CONTEXT_PATTERNS.some((pattern) => pattern.test(clause));
}

function findRetiredFm24RolesInClauses(
  positiveClauses: readonly string[],
): Array<(typeof RETIRED_FM24_ROLES)[number]> {
  const found: Array<(typeof RETIRED_FM24_ROLES)[number]> = [];
  for (const { role: retired, proseRegexes } of RETIRED_FM24_ROLE_MATCHERS) {
    if (positiveClauses.some((clause) => proseRegexes.some((re) => re.test(clause)))) {
      found.push(retired);
    }
  }
  return found;
}

/**
 * Finds retired FM24 role names mentioned in positive-context prose clauses,
 * respecting the `Anchor` verb guard and negative-context clause filtering.
 */
export function findRetiredFm24RolesInProse(
  text: string,
): Array<(typeof RETIRED_FM24_ROLES)[number]> {
  const safeText = normalizeInlineMarkdown(text || '');
  const positiveClauses = splitIntoClauses(safeText).filter(
    (clause) => !isNegativeContextClause(clause),
  );
  return findRetiredFm24RolesInClauses(positiveClauses);
}

/**
 * Lightweight check for retired FM24 role strings (case-insensitive, trimmed, word-boundary)
 * without importing fm27Roles.json or fm27KnowledgeBase.ts.
 */
export function isRetiredFm24Role(role: string | null | undefined): boolean {
  const trimmed = typeof role === 'string' ? normalizeInlineMarkdown(role).trim() : '';
  if (!trimmed) return false;
  return RETIRED_FM24_ROLE_MATCHERS.some(({ roleRegex }) => roleRegex.test(trimmed));
}

/**
 * Lightweight check for legacy FM24 duty suffixes (e.g. "(Support)", "- Attack", "DLP-Su")
 * without importing fm27Roles.json or fm27KnowledgeBase.ts.
 */
export function hasRetiredFm24Duty(role: string | null | undefined): boolean {
  const trimmed = typeof role === 'string' ? normalizeInlineMarkdown(role).trim() : '';
  if (!trimmed) return false;
  return RETIRED_FM24_DUTY_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Returns true if the role string matches an Out-of-Possession-only FM27 role.
 * Shared roles and custom shorthands (e.g. "Press") return false.
 */
export function isOopOnlyFm27Role(role: string | null | undefined): boolean {
  const normalized = normalizeRoleForPhaseLookup(role);
  return normalized.length > 0 && OOP_ONLY_FM27_ROLE_SET.has(normalized);
}

/**
 * Returns true if the role string matches an In-Possession-only FM27 role.
 * Shared roles and custom shorthands (e.g. "Press") return false.
 */
export function isIpOnlyFm27Role(role: string | null | undefined): boolean {
  const normalized = normalizeRoleForPhaseLookup(role);
  return normalized.length > 0 && IP_ONLY_FM27_ROLE_SET.has(normalized);
}

export interface Fm27ResponseWarningCheck {
  passed: boolean;
  warnings: string[];
}

export interface Fm27ResponseWarningOptions {
  expectedCurrencySymbol?: string | null;
}

const SUPPORTED_CURRENCY_SYMBOLS = ['£', '€', '$'] as const;

function collectSensitiveLeakWarnings(
  safeText: string,
  options?: Fm27ResponseWarningOptions,
): string[] {
  const warnings: string[] = [];

  for (const caPaPattern of RAW_CA_PA_LEAK_PATTERNS) {
    caPaPattern.lastIndex = 0;
    const matched = caPaPattern.test(safeText);
    caPaPattern.lastIndex = 0;
    if (matched) {
      warnings.push(
        'Detected raw numeric CA/PA reference — display relative Star Ratings and FM27 Engine Metrics only.',
      );
      break;
    }
  }

  for (const hiddenPattern of HIDDEN_ATTRIBUTE_LEAK_PATTERNS) {
    const match = safeText.match(hiddenPattern);
    if (match) {
      warnings.push(
        `Detected raw numeric hidden attribute reference ("${match[0]}") — use qualitative scout reports instead of hidden 1-20 numbers.`,
      );
      break;
    }
  }

  const expectedCurrency = options?.expectedCurrencySymbol;
  if (
    typeof expectedCurrency === 'string' &&
    (SUPPORTED_CURRENCY_SYMBOLS as readonly string[]).includes(expectedCurrency)
  ) {
    for (const foreignSymbol of SUPPORTED_CURRENCY_SYMBOLS) {
      if (foreignSymbol === expectedCurrency) continue;
      const foreignAmountRegex = new RegExp(`${escapeRegexLiteral(foreignSymbol)}\\s*\\d`);
      if (foreignAmountRegex.test(safeText)) {
        warnings.push(
          `Detected foreign currency symbol "${foreignSymbol}" — active save currency is "${expectedCurrency}".`,
        );
      }
    }
  }

  return warnings;
}

/**
 * Validates structured `playerUpdates` role strings (`ipRole`, `oopRole`) for
 * retired FM24 roles, IP/OOP phase conflation, legacy FM24 duties (deduplicated
 * to one role-level warning per role string), plus raw CA/PA values, hidden
 * 1-20 attributes, and foreign currency symbols when `expectedCurrencySymbol`
 * is provided.
 */
export function collectPlayerUpdateRoleWarnings(
  playerUpdates: unknown,
  options?: Fm27ResponseWarningOptions,
): string[] {
  if (!Array.isArray(playerUpdates)) {
    return [];
  }
  const warnings: string[] = [];
  for (const item of playerUpdates) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const playerName =
      typeof record.name === 'string' && record.name.trim().length > 0
        ? record.name.trim()
        : 'player';

    if (typeof record.ipRole === 'string' && record.ipRole.trim().length > 0) {
      const ipRole = record.ipRole.trim();
      if (isRetiredFm24Role(ipRole)) {
        warnings.push(
          `Structured playerUpdates ipRole for ${playerName} used retired FM24 role "${ipRole}" — use an authentic FM27 IP role instead.`,
        );
      } else if (isOopOnlyFm27Role(ipRole)) {
        warnings.push(
          `Conflated FM27 phase in playerUpdates for ${playerName}: ipRole "${ipRole}" is an Out-of-Possession (OOP) role, not an In-Possession (IP) role.`,
        );
      } else if (hasRetiredFm24Duty(ipRole)) {
        warnings.push(
          `Structured playerUpdates ipRole for ${playerName} used legacy FM24 duty syntax "${ipRole}" — FM27 uses separate IP and OOP roles without duties.`,
        );
      }
      warnings.push(...collectSensitiveLeakWarnings(normalizeInlineMarkdown(ipRole), options));
    }

    if (typeof record.oopRole === 'string' && record.oopRole.trim().length > 0) {
      const oopRole = record.oopRole.trim();
      if (isRetiredFm24Role(oopRole)) {
        warnings.push(
          `Structured playerUpdates oopRole for ${playerName} used retired FM24 role "${oopRole}" — use an authentic FM27 OOP role instead.`,
        );
      } else if (isIpOnlyFm27Role(oopRole)) {
        warnings.push(
          `Conflated FM27 phase in playerUpdates for ${playerName}: oopRole "${oopRole}" is an In-Possession (IP) role, not an Out-of-Possession (OOP) role.`,
        );
      } else if (hasRetiredFm24Duty(oopRole)) {
        warnings.push(
          `Structured playerUpdates oopRole for ${playerName} used legacy FM24 duty syntax "${oopRole}" — FM27 uses separate IP and OOP roles without duties.`,
        );
      }
      warnings.push(...collectSensitiveLeakWarnings(normalizeInlineMarkdown(oopRole), options));
    }
  }
  return Array.from(new Set(warnings));
}

export function checkFm27ResponseWarnings(
  text: string,
  options?: Fm27ResponseWarningOptions,
): Fm27ResponseWarningCheck {
  const safeText = normalizeInlineMarkdown(text || '');
  const warnings: string[] = [];
  const clauses = splitIntoClauses(safeText);
  const positiveClauses = clauses.filter((clause) => !isNegativeContextClause(clause));

  for (const retired of findRetiredFm24RolesInClauses(positiveClauses)) {
    warnings.push(
      `Mentioned retired FM24 role "${retired}" — use an authentic FM27 IP/OOP role instead.`,
    );
  }

  let dutyFlagged = false;
  for (const clause of positiveClauses) {
    if (dutyFlagged) break;
    for (const dutyPattern of RETIRED_FM24_DUTY_PATTERNS) {
      const m = clause.match(dutyPattern);
      if (m) {
        warnings.push(
          `Mentioned legacy FM24 duty syntax ("${m[0]}") — FM27 uses separate IP and OOP roles.`,
        );
        dutyFlagged = true;
        break;
      }
    }
  }

  for (const { role, patterns } of OOP_ROLE_AS_IP_MATCHERS) {
    if (positiveClauses.some((clause) => patterns.some((p) => p.test(clause)))) {
      warnings.push(
        `Conflated FM27 phase: "${role}" is an Out-of-Possession (OOP) role, not an In-Possession (IP) role.`,
      );
    }
  }

  for (const { role, patterns } of IP_ROLE_AS_OOP_MATCHERS) {
    if (positiveClauses.some((clause) => patterns.some((p) => p.test(clause)))) {
      warnings.push(
        `Conflated FM27 phase: "${role}" is an In-Possession (IP) role, not an Out-of-Possession (OOP) role.`,
      );
    }
  }

  warnings.push(...collectSensitiveLeakWarnings(safeText, options));

  return {
    passed: warnings.length === 0,
    warnings,
  };
}
