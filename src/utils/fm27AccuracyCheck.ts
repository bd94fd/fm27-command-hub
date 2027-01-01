/**
 * Lightweight FM27 accuracy guard with zero JSON catalog imports.
 * Used by AutoSyncWorkspace for instant chat-turn fact-checking without pulling
 * fm27KnowledgeBase.ts and fm27Roles.json into the cold-start bundle.
 */

import { detectRawCaPaTokens, RAW_CA_PA_PATTERNS, scanMarkdownPipeTables } from './caPaPrivacy.ts';
import {
  detectHiddenAttributeNames,
  findHiddenAttributeLeak,
  HIDDEN_ATTRIBUTE_LEAK_PATTERNS,
} from './hiddenAttributePrivacy.ts';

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

const LEGACY_ROLE_ABBR_PATTERN =
  'CB|FB|WB|DM|CM|AM|IW|IF|AF|PF|W|ST|CF|DLP|AP|BBM|BWM|GK|SK|WCB|BPD|IWB|CWB|SV|MEZ|RPM|REG|CAR|SS|DLF|F9|HB|NCB|IFB|CD|TF|TM|LB|RB|LW|RW|MC|AMC|AMR|AML|STC|DC|DR|DL|WBR|WBL';

const ABBR_DUTY_TOKEN_PATTERN =
  '(?:De\\b(?!\\s+(?:[A-Z]|(?:la|le|los|las|van|der|den)\\b))|Su\\b|At\\b(?!\\s+(?:\\d|(?:home|away|the|a|an|this|that|his|her|their|our|your|my|full|peak|high|low|mid|best|worst|least|most|times|present|once|first|last|age|club|league)\\b|[A-Z])))';

export const RETIRED_FM24_DUTY_PATTERNS: RegExp[] = [
  /\b(Defend|Support|Attack)\s+duty\b/i,
  /\bDefend\/Support\/Attack\s+dut(?:y|ies)\b/i,
  /(?<!\b(?:[Ff]ocus(?:ed|ing)?|[Rr]el(?:y|ies|ying|ied)|[Dd]epend(?:s|ing)?|[Cc]oncentrat(?:e|es|ing)|[Cc]ount(?:s|ing)?|[Ee]mphasis(?:e|ze)?|[Ww]ork(?:s|ing)?|[Bb]uild(?:s|ing)?)\s)\b[Oo]n\s+(Defend|Support|Attack)\b(?!\s+(?:and\s+[Dd]efen[cs]e|transitions?|from\s+the)\b)/,
  /(?<!\b(?:Set\s+Pieces?|Corners?|Free\s+Kicks?|Throw[- ]Ins?|Transitions?|Penalties|(?:Phase|Stage|Step|Part|Wave|Unit|Group|Block)(?:\s+\d+)?)\s)\((Defend|Support|Attack)\)/,
  new RegExp(
    `\\b(${LEGACY_ROLE_ABBR_PATTERN})\\s*[-–—]\\s*(?:${ABBR_DUTY_TOKEN_PATTERN}|(?:Defend|Support|Attack)\\b)`,
  ),
  new RegExp(`\\b(?:${LEGACY_ROLE_ABBR_PATTERN})\\s*\\(\\s*(?:De|Su|At)\\s*\\)`),
  new RegExp(
    `\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})\\s*[-–—]\\s*(?:Defend|Support|Attack)\\b`,
    'i',
  ),
  new RegExp(`\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})\\s*[-–—]\\s*${ABBR_DUTY_TOKEN_PATTERN}`),
  new RegExp(`\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})\\s+on\\s+(?:Defend|Support|Attack)\\b`, 'i'),
  new RegExp(
    `\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})\\s*\\(\\s*(?:Defend|Support|Attack)\\s*\\)`,
    'i',
  ),
  new RegExp(`\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})\\s*\\(\\s*(?:De|Su|At)\\s*\\)`),
];

export const RAW_CA_PA_LEAK_PATTERNS: readonly RegExp[] = RAW_CA_PA_PATTERNS;

export { findHiddenAttributeLeak, HIDDEN_ATTRIBUTE_LEAK_PATTERNS };

const SINGLE_UNDERSCORE_EMPHASIS_RE = /(?<![\p{L}\p{N}])_(?!\s)([^\n]+?)(?<!\s)_(?![\p{L}\p{N}])/gu;

export function normalizeInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*|__|`/g, '')
    .replace(/\*/g, '')
    .replace(SINGLE_UNDERSCORE_EMPHASIS_RE, '$1');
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
          /\bAnchor\b(?!\s+(?:the|our|your|his|her|their|this|that|build[- ]?up|play|rest[- ]?defen[cs]e|zone|midfield|in|behind|between|deep|central|defensive|possession|transitions?)\b)/,
          /\b(?:as\s+an?\s+anchor|anchor\s+(?:role|man|dm|midfielder)|dm\s+anchor)\b/i,
        ]
      : [roleRegex];
  return { role, roleRegex, proseRegexes };
});

const IP_PHASE_CUE_RE = /\b(?:in[- ]possession|IP)\b/i;
const OOP_PHASE_CUE_RE = /\b(?:out[- ]of[- ]possession|OOP)\b/i;

function buildRoleAssignmentRegex(flexibleRole: string): RegExp {
  return new RegExp(
    `(?:\\b(?:use(?:s|d|ing)?|assign(?:s|ed|ing)?|deploy(?:s|ed|ing)?|field(?:s|ed|ing)?|run(?:s|ning)?|try(?:ing)?|play(?:s|ing)?)\\s+(?:an?\\s+)?${flexibleRole}\\b|\\b(?:as\\s+(?:an?\\s+)?|(?:to|into)\\s+an?\\s+)${flexibleRole}\\b|\\b${flexibleRole}\\s+role\\b)`,
    'i',
  );
}

const IP_PHASE_LABEL =
  '(?:in[- ]possession(?:\\s*\\(\\s*IP\\s*\\))?|IP(?:\\s*\\(\\s*in[- ]possession\\s*\\))?)';
const OOP_PHASE_LABEL =
  '(?:out[- ]of[- ]possession(?:\\s*\\(\\s*OOP\\s*\\))?|OOP(?:\\s*\\(\\s*out[- ]of[- ]possession\\s*\\))?)';
const PHASE_LABEL_NOUN_SUFFIX =
  '(?:\\s+(?:roles?|setup|shape|structure|phase|plan|system|tactics?|instructions?|assignments?|press(?:ing)?|block|formation|adjustments?|changes?|tweaks?))?';
const ANY_PHASE_LABEL = `(?:${IP_PHASE_LABEL}|${OOP_PHASE_LABEL})${PHASE_LABEL_NOUN_SUFFIX}`;

const OOP_ROLE_AS_IP_MATCHERS: ReadonlyArray<{
  role: string;
  roleRegex: RegExp;
  assignmentRegex: RegExp;
  leadingRoleRegex: RegExp;
  patterns: [RegExp, RegExp];
}> = OOP_ONLY_FM27_ROLES.map((role) => {
  const flexible = buildFlexibleRolePattern(role);
  return {
    role,
    roleRegex: new RegExp(`\\b${flexible}\\b`, 'i'),
    assignmentRegex: buildRoleAssignmentRegex(flexible),
    leadingRoleRegex: new RegExp(`^(?:an?\\s+)?${flexible}\\b`, 'i'),
    patterns: [
      new RegExp(
        `\\b${flexible}\\b\\s*(?:(?:role\\s*)?(?:\\(\\s*)?(?:in\\s+)?IP\\b(?!\\s*[:=])|(?:role\\s+|\\(\\s*)in[- ]possession\\b|(?:role\\s*)?[:=\\-–—]\\s*(?:IP|in[- ]possession)\\b(?!\\s*[:=]))`,
        'i',
      ),
      new RegExp(
        `\\b${IP_PHASE_LABEL}${PHASE_LABEL_NOUN_SUFFIX}\\s*(?:[:=\\-–—]|as\\s+an?)\\s*(?:an?\\s+)?${flexible}\\b`,
        'i',
      ),
    ],
  };
});

const IP_ROLE_AS_OOP_MATCHERS: ReadonlyArray<{
  role: string;
  roleRegex: RegExp;
  assignmentRegex: RegExp;
  leadingRoleRegex: RegExp;
  patterns: [RegExp, RegExp];
}> = IP_ONLY_FM27_ROLES.map((role) => {
  const flexible = buildFlexibleRolePattern(role);
  return {
    role,
    roleRegex: new RegExp(`\\b${flexible}\\b`, 'i'),
    assignmentRegex: buildRoleAssignmentRegex(flexible),
    leadingRoleRegex: new RegExp(`^(?:an?\\s+)?${flexible}\\b`, 'i'),
    patterns: [
      new RegExp(
        `\\b${flexible}\\b\\s*(?:(?:role\\s*)?(?:\\(\\s*)?(?:in\\s+)?OOP\\b(?!\\s*[:=])|(?:role\\s+|\\(\\s*)out[- ]of[- ]possession\\b|(?:role\\s*)?[:=\\-–—]\\s*(?:OOP|out[- ]of[- ]possession)\\b(?!\\s*[:=]))`,
        'i',
      ),
      new RegExp(
        `\\b${OOP_PHASE_LABEL}${PHASE_LABEL_NOUN_SUFFIX}\\s*(?:[:=\\-–—]|as\\s+an?)\\s*(?:an?\\s+)?${flexible}\\b`,
        'i',
      ),
    ],
  };
});

const PHASE_CLAUSE_ASSIGNMENT_LEAD_RE =
  /\b(?:use(?:s|d|ing)?|assign(?:s|ed|ing)?|deploy(?:s|ed|ing)?|field(?:s|ed|ing)?|run(?:s|ning)?|try(?:ing)?|play(?:s|ing)?|set(?:s|ting)?|pair(?:s|ed|ing)?|switch(?:es|ed|ing)?|convert(?:s|ed|ing)?|as\s+an?)\b/i;

const MIXED_PHASE_SPLIT_RE = new RegExp(
  `(?:,?\\s+(?:and|while|whereas|with|but)\\s+|(?:\\s*,\\s*|\\s+)(?=${ANY_PHASE_LABEL}\\s*[:=–—-]))`,
  'i',
);

const TABLE_IP_HEADER_RE = new RegExp(
  `^(?:${IP_PHASE_LABEL}(?:\\s+roles?)?|roles?\\s*\\(\\s*(?:ip|in[- ]possession)\\s*\\))$`,
  'i',
);
const TABLE_OOP_HEADER_RE = new RegExp(
  `^(?:${OOP_PHASE_LABEL}(?:\\s+roles?)?|roles?\\s*\\(\\s*(?:oop|out[- ]of[- ]possession)\\s*\\))$`,
  'i',
);
const MARKDOWN_HEADING_RE = /^#{1,6}\s+(.+)$/;
const MARKDOWN_HORIZONTAL_RULE_RE = /^([-*_])(?:\s*\1){2,}$/;
const MARKDOWN_LIST_ITEM_RE = /^(?:[-*+]|\d+[.)])\s+(.+)$/;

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

const CLAUSE_SPLIT_RE = new RegExp(
  `(?:\\r?\\n|[!?;]+|\\.+(?=\\s|$)|,\\s+(?=(?:so|but|however|instead)\\b)|(?<!\\b${ANY_PHASE_LABEL}):(?!(?:\\d{2}\\b|\\s*(?:in[- ]possession|out[- ]of[- ]possession|ip|oop)\\b))|(?<!\\b${ANY_PHASE_LABEL})\\s+[-–—]\\s+(?!(?:in[- ]possession|out[- ]of[- ]possession|ip|oop|defend|support|attack|de|su|at)\\b))+`,
  'i',
);

function splitIntroductoryNegativeCommas(clause: string): string[] {
  const result: string[] = [];
  let remaining = clause.trim();
  while (remaining.length > 0) {
    let splitIdx = -1;
    let searchFrom = 0;
    while (searchFrom < remaining.length) {
      const commaIdx = remaining.indexOf(',', searchFrom);
      if (commaIdx === -1) break;
      const prefix = remaining.slice(0, commaIdx).trim();
      const suffix = remaining.slice(commaIdx + 1).trim();
      if (prefix.length > 0 && suffix.length > 0 && isNegativeContextClause(prefix)) {
        splitIdx = commaIdx;
        break;
      }
      searchFrom = commaIdx + 1;
    }
    if (splitIdx === -1) {
      result.push(remaining);
      break;
    }
    result.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx + 1).trim();
  }
  return result;
}

function splitIntoClauses(text: string): string[] {
  const initial = text
    .split(CLAUSE_SPLIT_RE)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const clauses: string[] = [];
  for (const part of initial) {
    clauses.push(...splitIntroductoryNegativeCommas(part));
  }
  return clauses;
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

const CURRENCY_AMOUNT_REGEX_BY_SYMBOL = Object.fromEntries(
  SUPPORTED_CURRENCY_SYMBOLS.map((symbol) => [
    symbol,
    new RegExp(`${escapeRegexLiteral(symbol)}\\s*\\d`),
  ]),
) as Readonly<Record<(typeof SUPPORTED_CURRENCY_SYMBOLS)[number], RegExp>>;

function collectSensitiveLeakWarnings(
  safeText: string,
  options?: Fm27ResponseWarningOptions,
): string[] {
  const warnings: string[] = [];

  if (detectRawCaPaTokens(safeText).length > 0) {
    warnings.push(
      'Detected raw numeric CA/PA reference — display relative Star Ratings and FM27 Engine Metrics only.',
    );
  }

  const leakedHiddenAttributes = detectHiddenAttributeNames(safeText);
  if (leakedHiddenAttributes.length > 0) {
    warnings.push(
      `Detected raw numeric hidden attribute reference (${leakedHiddenAttributes.join(', ')}) — use qualitative scout reports instead of raw hidden attribute ratings.`,
    );
  }

  const expectedCurrency = options?.expectedCurrencySymbol;
  if (
    typeof expectedCurrency === 'string' &&
    (SUPPORTED_CURRENCY_SYMBOLS as readonly string[]).includes(expectedCurrency)
  ) {
    for (const foreignSymbol of SUPPORTED_CURRENCY_SYMBOLS) {
      if (foreignSymbol === expectedCurrency) continue;
      if (CURRENCY_AMOUNT_REGEX_BY_SYMBOL[foreignSymbol].test(safeText)) {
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

  const ipClauses: Array<{ clause: string; ipOnlyProse: boolean; inheritedAssignment: boolean }> =
    [];
  const oopClauses: Array<{ clause: string; oopOnlyProse: boolean; inheritedAssignment: boolean }> =
    [];
  for (const clause of positiveClauses) {
    const hasIp = IP_PHASE_CUE_RE.test(clause);
    const hasOop = OOP_PHASE_CUE_RE.test(clause);
    if (hasIp && hasOop) {
      const subParts = clause
        .split(MIXED_PHASE_SPLIT_RE)
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      const canSplitPhases =
        subParts.length >= 2 &&
        subParts.some((part) => IP_PHASE_CUE_RE.test(part) !== OOP_PHASE_CUE_RE.test(part));
      if (canSplitPhases) {
        const parentHasAssignment = PHASE_CLAUSE_ASSIGNMENT_LEAD_RE.test(clause);
        for (let idx = 0; idx < subParts.length; idx++) {
          const sub = subParts[idx];
          if (isNegativeContextClause(sub)) continue;
          const subHasIp = IP_PHASE_CUE_RE.test(sub);
          const subHasOop = OOP_PHASE_CUE_RE.test(sub);
          const inheritedAssignment = idx > 0 && parentHasAssignment;
          if (subHasIp) {
            ipClauses.push({ clause: sub, ipOnlyProse: !subHasOop, inheritedAssignment });
          }
          if (subHasOop) {
            oopClauses.push({ clause: sub, oopOnlyProse: !subHasIp, inheritedAssignment });
          }
        }
        continue;
      }
    }
    if (hasIp) {
      ipClauses.push({ clause, ipOnlyProse: !hasOop, inheritedAssignment: false });
    }
    if (hasOop) {
      oopClauses.push({ clause, oopOnlyProse: !hasIp, inheritedAssignment: false });
    }
  }

  const pushPhaseWarning = (message: string): void => {
    if (!warnings.includes(message)) {
      warnings.push(message);
    }
  };

  if (ipClauses.length > 0) {
    for (const { role, assignmentRegex, leadingRoleRegex, patterns } of OOP_ROLE_AS_IP_MATCHERS) {
      if (
        ipClauses.some(
          ({ clause, ipOnlyProse, inheritedAssignment }) =>
            patterns.some((p) => p.test(clause)) ||
            (ipOnlyProse &&
              (assignmentRegex.test(clause) ||
                (inheritedAssignment && leadingRoleRegex.test(clause)))),
        )
      ) {
        pushPhaseWarning(
          `Conflated FM27 phase: "${role}" is an Out-of-Possession (OOP) role, not an In-Possession (IP) role.`,
        );
      }
    }
  }

  if (oopClauses.length > 0) {
    for (const { role, assignmentRegex, leadingRoleRegex, patterns } of IP_ROLE_AS_OOP_MATCHERS) {
      if (
        oopClauses.some(
          ({ clause, oopOnlyProse, inheritedAssignment }) =>
            patterns.some((p) => p.test(clause)) ||
            (oopOnlyProse &&
              (assignmentRegex.test(clause) ||
                (inheritedAssignment && leadingRoleRegex.test(clause)))),
        )
      ) {
        pushPhaseWarning(
          `Conflated FM27 phase: "${role}" is an In-Possession (IP) role, not an Out-of-Possession (OOP) role.`,
        );
      }
    }
  }

  const flagScopedRoles = (phase: 'IP' | 'OOP', snippet: string): void => {
    if (isNegativeContextClause(snippet)) return;
    if (phase === 'IP') {
      if (OOP_PHASE_CUE_RE.test(snippet)) return;
      for (const { role, roleRegex } of OOP_ROLE_AS_IP_MATCHERS) {
        if (roleRegex.test(snippet)) {
          pushPhaseWarning(
            `Conflated FM27 phase: "${role}" is an Out-of-Possession (OOP) role, not an In-Possession (IP) role.`,
          );
        }
      }
    } else {
      if (IP_PHASE_CUE_RE.test(snippet)) return;
      for (const { role, roleRegex } of IP_ROLE_AS_OOP_MATCHERS) {
        if (roleRegex.test(snippet)) {
          pushPhaseWarning(
            `Conflated FM27 phase: "${role}" is an In-Possession (IP) role, not an Out-of-Possession (OOP) role.`,
          );
        }
      }
    }
  };

  scanMarkdownPipeTables(safeText, {
    resolveHeader: (cleanedCell) =>
      TABLE_IP_HEADER_RE.test(cleanedCell)
        ? 'IP'
        : TABLE_OOP_HEADER_RE.test(cleanedCell)
          ? 'OOP'
          : null,
    isSensitiveCell: (rawCell) => rawCell.trim().length > 0,
    onMatch: (phase, rawCell) => flagScopedRoles(phase as 'IP' | 'OOP', rawCell.trim()),
  });

  if (text && text.includes('#')) {
    let activeHeadingPhase: 'IP' | 'OOP' | null = null;
    let hasSeenListUnderHeading = false;
    for (const rawLine of text.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (MARKDOWN_HORIZONTAL_RULE_RE.test(trimmed)) {
        activeHeadingPhase = null;
        hasSeenListUnderHeading = false;
        continue;
      }
      const headingMatch = trimmed.match(MARKDOWN_HEADING_RE);
      if (headingMatch) {
        const headingText = normalizeInlineMarkdown(headingMatch[1]).trim();
        const headingHasIp = IP_PHASE_CUE_RE.test(headingText);
        const headingHasOop = OOP_PHASE_CUE_RE.test(headingText);
        activeHeadingPhase =
          !isNegativeContextClause(headingText) && headingHasIp !== headingHasOop
            ? headingHasIp
              ? 'IP'
              : 'OOP'
            : null;
        hasSeenListUnderHeading = false;
        continue;
      }
      const listMatch = trimmed.match(MARKDOWN_LIST_ITEM_RE);
      if (listMatch) {
        if (activeHeadingPhase) {
          hasSeenListUnderHeading = true;
          for (const subClause of splitIntoClauses(normalizeInlineMarkdown(listMatch[1]).trim())) {
            flagScopedRoles(activeHeadingPhase, subClause);
          }
        }
        continue;
      }
      if (hasSeenListUnderHeading) {
        activeHeadingPhase = null;
        hasSeenListUnderHeading = false;
      }
    }
  }

  warnings.push(...collectSensitiveLeakWarnings(safeText, options));

  return {
    passed: warnings.length === 0,
    warnings,
  };
}

/**
 * Runs client-side `checkFm27ResponseWarnings` on prose text and merges
 * deduplicated warnings with any existing server-attached `accuracyWarnings`.
 */
export function mergeFm27AccuracyWarnings(
  existingWarnings: readonly string[] | undefined,
  proseText: string,
  options?: Fm27ResponseWarningOptions,
): string[] {
  const fallbackWarnings = proseText.trim()
    ? checkFm27ResponseWarnings(proseText, options).warnings
    : [];
  const serverWarnings = Array.isArray(existingWarnings) ? existingWarnings : [];
  if (serverWarnings.length === 0 && fallbackWarnings.length === 0) {
    return [];
  }
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const warning of [...serverWarnings, ...fallbackWarnings]) {
    if (typeof warning !== 'string') continue;
    const trimmed = warning.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      merged.push(trimmed);
    }
  }
  return merged;
}
