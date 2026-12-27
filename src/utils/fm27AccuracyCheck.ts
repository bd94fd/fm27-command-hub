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

const KNOWN_ROLE_DUTY_ANCHOR_PATTERN = [
  ...new Set<string>([
    ...IP_ONLY_FM27_ROLES,
    ...OOP_ONLY_FM27_ROLES,
    ...SHARED_FM27_ROLES,
    ...RETIRED_FM24_ROLES,
  ]),
]
  .sort((a, b) => b.length - a.length)
  .map(buildFlexibleRolePattern)
  .join('|');

const LEGACY_ROLE_ABBR_PATTERN =
  'CB|FB|WB|DM|CM|AM|IW|IF|AF|PF|W|ST|CF|DLP|AP|BBM|BWM|GK|SK|WCB|BPD|IWB|CWB|SV|MEZ|RPM|REG|CAR|SS|DLF|F9|HB|NCB|IFB|CD|TF|TM|LB|RB|LW|RW|MC|AMC|AMR|AML|STC|DC|DR|DL|WBR|WBL';

const DUTY_FULL = '(?:Defend|Support|Attack)';
const DUTY_SHORT = '(?:De|Su|At)';
const DASH = '\\s*[-–—]\\s*';

export const RETIRED_FM24_DUTY_PATTERNS: RegExp[] = [
  /\b(?:(?:Defend|Support|Attack)\s+duty|Defend\/Support\/Attack\s+dut(?:y|ies))\b/i,
  /(?<!\b(?:[Ff]ocus(?:ed|ing)?|[Rr]el(?:y|ies|ying|ied)|[Dd]epend(?:s|ing)?|[Cc]oncentrat(?:e|es|ing)|[Cc]ount(?:s|ing)?|[Ee]mphasis(?:e|ze)?|[Ww]ork(?:s|ing)?|[Bb]uild(?:s|ing)?)\s)\b[Oo]n\s+(Defend|Support|Attack)\b(?!\s+(?:and\s+[Dd]efen[cs]e|transitions?|from\s+the)\b)/,
  /(?<!\b(?:Set\s+Pieces?|Corners?|Free\s+Kicks?|Throw[- ]Ins?|Transitions?|Penalties|(?:Phase|Stage|Step|Part|Wave|Unit|Group|Block)(?:\s+\d+)?)\s)\((Defend|Support|Attack)\)/,
  new RegExp(
    `\\b(${LEGACY_ROLE_ABBR_PATTERN})(?:${DASH}(?:${DUTY_SHORT}|${DUTY_FULL})\\b|\\s*\\(\\s*${DUTY_SHORT}\\s*\\))`,
  ),
  new RegExp(
    `\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})(?:(?:${DASH}|\\s+on\\s+)${DUTY_FULL}\\b|\\s*\\(\\s*${DUTY_FULL}\\s*\\))`,
    'i',
  ),
  new RegExp(
    `\\b(?:${KNOWN_ROLE_DUTY_ANCHOR_PATTERN})(?:${DASH}${DUTY_SHORT}\\b|\\s*\\(\\s*${DUTY_SHORT}\\s*\\))`,
  ),
];

export const RAW_CA_PA_LEAK_PATTERNS: readonly RegExp[] = RAW_CA_PA_PATTERNS;

const HIDDEN_ATTR_SIMPLE =
  'consistency|injury proneness|ambition|professionalism|dirtiness|adaptability|controversy|loyalty|sportsmanship|temperament|versatility';
const HIDDEN_ATTR_NAMES = `${HIDDEN_ATTR_SIMPLE}|(?:important|big) matches|pressure`;
const HIDDEN_APPROX = '(?:[~≈]\\s*|(?:approx(?:\\.|imately)?|around|about|roughly)\\s+)?';
const HIDDEN_CONNECTOR =
  '(?:\\s*[:=]\\s*|\\s+(?:(?:is|of|at|rated(?:\\s+at)?|scored?(?:\\s+of|\\s+at)?|sits\\s+at|stands\\s+at)\\s+)?)';
const HIDDEN_NUM_1_20 = '(?:20|1\\d|[1-9])';
const HIDDEN_RANGE = `${HIDDEN_NUM_1_20}(?:${DASH}${HIDDEN_NUM_1_20})?`;
const HIDDEN_VALUE_1_20 = `(?:${HIDDEN_RANGE})(?:\\s*\\/\\s*20)?`;
const HIDDEN_VALUE_10_20 = `(?:20|1\\d)(?:${DASH}(?:20|1\\d))?`;

export const HIDDEN_ATTRIBUTE_LEAK_PATTERNS: RegExp[] = [
  new RegExp(
    `\\b(?:${HIDDEN_ATTR_NAMES})${HIDDEN_CONNECTOR}${HIDDEN_APPROX}${HIDDEN_VALUE_1_20}\\b(?!\\s*%|\\.\\d|:\\d{2}\\b|\\s*\\/\\s*(?!20\\b)\\d+|\\s*(?:★|⭐|stars?\\b)|${DASH}(?:\\d|on\\b|year|month|week|day|match|game|season|fixture|m[ae]n|player|step|part|goal|point|nil)\\b|\\s+on\\s+\\d|\\s*(?:times?|min(?:ute)?s?|sec(?:ond)?s?|yards?|met(?:er|re)s?|goals?|shots?|passes?|matches?|games?|fixtures?|seasons?|weeks?|days?|months?|years?|hours?|points?|pts|players?|men|defenders?|midfielders?|forwards?|strikers?|wingers?|zones?|thirds?|lines?|phases?|turns?|rounds?|wins?|draws?|loss(?:es)?|defeats?|tackles?|interceptions?|clearances?|blocks?|duels?|fouls?|cards?|saves?|assists?|cross(?:es)?|dribbles?|chances?|corners?|recover(?:y|ies)|clean\\s+sheets?|st|nd|rd|th)\\b)`,
    'i',
  ),
  new RegExp(
    `\\b(?:${HIDDEN_ATTR_NAMES})\\s*\\(\\s*${HIDDEN_APPROX}${HIDDEN_VALUE_1_20}\\s*\\)`,
    'i',
  ),
  new RegExp(
    `\\|\\s*(?:${HIDDEN_ATTR_NAMES})\\s*\\|\\s*${HIDDEN_APPROX}${HIDDEN_VALUE_1_20}\\s*\\|`,
    'i',
  ),
  new RegExp(
    `(?<!\\d[.,-])(?:\\b${HIDDEN_RANGE}\\s*\\/\\s*20\\s+(?:${HIDDEN_ATTR_NAMES})|\\b${HIDDEN_RANGE}\\s+(?:${HIDDEN_ATTR_SIMPLE})|(?<!\\b(?:played|started|won|lost|missed|logged|featured\\s+in|appeared\\s+in|across|over|last|next|in|after|of)\\s+)\\b${HIDDEN_VALUE_10_20}\\s+(?:important|big) matches(?!\\s+(?:this\\s+season|last\\s+season|so\\s+far|in\\s+a\\s+row|remaining|left|played|started|ahead|to\\s+go)\\b)|\\b${HIDDEN_VALUE_10_20}\\s+pressure(?!\\s+(?:triggers?|traps?|phases?|moments?|situations?|events?|actions?|zones?|regains?|waves?|passes?|points?|sequences?)\\b))\\b`,
    'i',
  ),
];

/**
 * Scans normalized prose globally for raw numeric 1–20 hidden-attribute leaks,
 * rejecting descending/equal hyphenated pairs (e.g. `2-1`, `3-2`) and bare
 * whitespace-joined match scorelines after `big matches` / `important matches`
 * / `pressure` while continuing past skipped scorelines so later leaks are caught.
 */
export function findHiddenAttributeLeak(
  safeText: string,
  patterns: readonly RegExp[] = HIDDEN_ATTRIBUTE_LEAK_PATTERNS,
): string | null {
  if (!safeText) return null;
  for (const p of patterns) {
    const re = new RegExp(p.source, p.flags.includes('g') ? p.flags : `${p.flags}g`);
    for (const m of safeText.matchAll(re)) {
      const hit = m[0];
      const pair = hit.match(/\b(\d{1,2})\s*[-–—]\s*(\d{1,2})\b/);
      if (pair) {
        if (+pair[1] >= +pair[2]) continue;
        if (/^(?:(?:big|important) matches|pressure)\s+\d{1,2}\s*[-–—]\s*\d{1,2}$/i.test(hit)) {
          const i = m.index ?? 0;
          const b =
            safeText
              .slice(Math.max(0, i - 40), i)
              .split(/[.!?;\n]/)
              .pop() ?? '';
          const a = safeText.slice(i + hit.length, i + hit.length + 40).split(/[.!?;\n]/)[0] ?? '';
          if (/\b(?:up|down|against|won|lost)\b/i.test(`${b} ${a}`)) continue;
        }
      }
      return hit;
    }
  }
  return null;
}

const SINGLE_UNDERSCORE_EMPHASIS_RE = /(?<![\p{L}\p{N}])_(?!\s)([^\n]+?)(?<!\s)_(?![\p{L}\p{N}])/gu;

export function normalizeInlineMarkdown(text: string): string {
  return text.replace(/__|[`*]/g, '').replace(SINGLE_UNDERSCORE_EMPHASIS_RE, '$1');
}

const normTrim = (s: string | null | undefined): string =>
  typeof s === 'string' ? normalizeInlineMarkdown(s).trim() : '';

const ROLE_SUFFIX_RE =
  /(?:\s*[-–—]\s*(?:support|attack|defend|su|at|de|in[- ]possession|out[- ]of[- ]possession|ip|oop))+\s*$/i;

function normalizeRoleForPhaseLookup(role: string | null | undefined): string {
  const s = normTrim(role);
  return s
    ? s
        .replace(/\s*\([^)]*\)\s*$/, '')
        .replace(ROLE_SUFFIX_RE, '')
        .replace(/\s*\([^)]*\)\s*$/, '')
        .replace(/[-–—\s]+/g, ' ')
        .toLowerCase()
    : '';
}

const OOP_ONLY_FM27_ROLE_SET = new Set(OOP_ONLY_FM27_ROLES.map(normalizeRoleForPhaseLookup));
const IP_ONLY_FM27_ROLE_SET = new Set(IP_ONLY_FM27_ROLES.map(normalizeRoleForPhaseLookup));

const RETIRED_FM24_ROLE_MATCHERS = RETIRED_FM24_ROLES.map((role) => {
  const flexible = buildFlexibleRolePattern(role);
  const roleRegex = new RegExp(
    `\\b${flexible}${role === 'Anchor' || role === 'Roam From Position' ? '' : 's?'}\\b`,
    'i',
  );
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

const buildRoleAssignmentRegex = (r: string): RegExp =>
  new RegExp(
    `\\b(?:(?:(?:use(?:s|d|ing)?|(?:assign|deploy|field)(?:s|ed|ing)?|run(?:s|ning)?|try(?:ing)?|play(?:s|ing)?|as)\\s+(?:an?\\s+)?|(?:to|into)\\s+an?\\s+)${r}|${r}\\s+role)\\b`,
    'i',
  );

const buildPhaseMatchers = (roles: readonly string[], phaseRe: string, suffixRe: string) =>
  roles.map((role) => {
    const f = buildFlexibleRolePattern(role);
    return {
      role,
      assignmentRegex: buildRoleAssignmentRegex(f),
      patterns: [
        new RegExp(`\\b${f}\\b\\s*${suffixRe}`, 'i'),
        new RegExp(`\\b(?:${phaseRe})\\s*(?:role\\s*)?(?:[:=\\-–—]|as\\s+an?)\\s*${f}\\b`, 'i'),
      ] as [RegExp, RegExp],
    };
  });

const OOP_ROLE_AS_IP_MATCHERS = buildPhaseMatchers(
  OOP_ONLY_FM27_ROLES,
  'in[- ]possession|IP',
  '(?:role\\s*)?(?:\\(\\s*)?(?:IP|in[- ]possession)\\b',
);

const IP_ROLE_AS_OOP_MATCHERS = buildPhaseMatchers(
  IP_ONLY_FM27_ROLES,
  'out[- ]of[- ]possession|OOP',
  '(?:(?:role\\s*)?(?:\\(\\s*)?OOP\\b|(?:role\\s+|\\(\\s*)out[- ]of[- ]possession\\b|(?:role\\s*)?[:=\\-–—]\\s*(?:OOP|out[- ]of[- ]possession)\\b(?!\\s*[:=]))',
);

const NEGATIVE_CONTEXT_PATTERNS: RegExp[] = [
  /\b(?:retired|deprecated|legacy|obsolete|abolished)\b/i,
  /\b(?:removed|dropped|replaced|eliminated)\s+(?:from|in|by|for)\s+(?:fm\s*27|separate\s+ip|dual[- ]phase|in[- ]possession|out[- ]of[- ]possession)\b/i,
  /\b(?:fm\s*2[47]|legacy|retired|old)\b[^.?!;\n]{0,60}\b(?:removed|dropped|replaced|eliminated)\b/i,
  /\b(?:removed|dropped|replaced|eliminated)\b[^.?!;\n]{0,60}\b(?:fm\s*2[47]|dut(?:y|ies)|roles?\s+(?:in|from)\s+fm27)\b/i,
  /\bavoid\s+(?:using\s+|mentioning\s+|recommending\s+)?(?:retired|legacy|fm\s*24|old)\b/i,
  /\b(?:(?:do|does|did)\s+not\s+(?:exist|use|have|include|feature)|(?:don't|doesn't)\s+(?:use|have|include|feature))\b/i,
  /\bthere\s+(?:is|are)\s+no\b[^,;.?!\n]{0,60}\b(?:in\s+fm\s*27|fm\s*24|dut(?:y|ies)|roles?)\b/i,
  /\bno\s+longer\s+(?:exists?|available|in\s+fm27|used)\b/i,
  /\b(?:doesn't|don't|isn't|aren't|is\s+not|are\s+not)\s+(?:exist|in\s+fm27|available|valid|an?\s+(?:ip|oop|in[- ]possession|out[- ]of[- ]possession))\b/i,
  /\b(?:never\s+use|stop\s+using|not\s+in\s+fm27|absent\s+from\s+fm27)\b/i,
];

const CLAUSE_SPLIT_RE =
  /(?:\r?\n|[!?;]+|\.+(?=\s|$)|,\s+(?=(?:so|but|however|instead)\b)|(?<!\b(?:in[- ]possession|out[- ]of[- ]possession|ip|oop)(?:\s+role)?):(?!(?:\d{2}\b|\s*(?:in[- ]possession|out[- ]of[- ]possession|ip|oop)\b))|(?<!\b(?:in[- ]possession|out[- ]of[- ]possession|ip|oop)(?:\s+role)?)\s+[-–—]\s+(?!(?:in[- ]possession|out[- ]of[- ]possession|ip|oop|defend|support|attack|de|su|at)\b))+/i;

function splitIntroductoryNegativeCommas(clause: string): string[] {
  const out: string[] = [];
  let rem = clause.trim();
  while (rem) {
    let idx = -1;
    for (let pos = 0; (pos = rem.indexOf(',', pos)) !== -1; pos++) {
      const head = rem.slice(0, pos).trim();
      if (head && rem.slice(pos + 1).trim() && isNegativeContextClause(head)) {
        idx = pos;
        break;
      }
    }
    if (idx === -1) return [...out, rem];
    out.push(rem.slice(0, idx).trim());
    rem = rem.slice(idx + 1).trim();
  }
  return out;
}

const splitIntoClauses = (text: string): string[] =>
  text
    .split(CLAUSE_SPLIT_RE)
    .flatMap((part) => (part.trim() ? splitIntroductoryNegativeCommas(part) : []));

const isNegativeContextClause = (clause: string): boolean =>
  NEGATIVE_CONTEXT_PATTERNS.some((p) => p.test(clause));

function findRetiredFm24RolesInClauses(
  positiveClauses: readonly string[],
): Array<(typeof RETIRED_FM24_ROLES)[number]> {
  return RETIRED_FM24_ROLE_MATCHERS.filter(({ proseRegexes }) =>
    positiveClauses.some((c) => proseRegexes.some((re) => re.test(c))),
  ).map(({ role }) => role);
}

/**
 * Finds retired FM24 role names mentioned in positive-context prose clauses,
 * respecting the `Anchor` verb guard and negative-context clause filtering.
 */
export function findRetiredFm24RolesInProse(
  text: string,
): Array<(typeof RETIRED_FM24_ROLES)[number]> {
  return findRetiredFm24RolesInClauses(
    splitIntoClauses(normalizeInlineMarkdown(text || '')).filter(
      (c) => !isNegativeContextClause(c),
    ),
  );
}

/**
 * Lightweight check for retired FM24 role strings (case-insensitive, trimmed, word-boundary)
 * without importing fm27Roles.json or fm27KnowledgeBase.ts.
 */
export function isRetiredFm24Role(role: string | null | undefined): boolean {
  const trimmed = normTrim(role);
  return !!trimmed && RETIRED_FM24_ROLE_MATCHERS.some(({ roleRegex }) => roleRegex.test(trimmed));
}

/**
 * Lightweight check for legacy FM24 duty suffixes (e.g. "(Support)", "- Attack", "DLP-Su")
 * without importing fm27Roles.json or fm27KnowledgeBase.ts.
 */
export function hasRetiredFm24Duty(role: string | null | undefined): boolean {
  const trimmed = normTrim(role);
  return !!trimmed && RETIRED_FM24_DUTY_PATTERNS.some((p) => p.test(trimmed));
}

/**
 * Returns true if the role string matches an Out-of-Possession-only FM27 role.
 * Shared roles and custom shorthands (e.g. "Press") return false.
 */
export function isOopOnlyFm27Role(role: string | null | undefined): boolean {
  return OOP_ONLY_FM27_ROLE_SET.has(normalizeRoleForPhaseLookup(role));
}

/**
 * Returns true if the role string matches an In-Possession-only FM27 role.
 * Shared roles and custom shorthands (e.g. "Press") return false.
 */
export function isIpOnlyFm27Role(role: string | null | undefined): boolean {
  return IP_ONLY_FM27_ROLE_SET.has(normalizeRoleForPhaseLookup(role));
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

  if (
    RAW_CA_PA_LEAK_PATTERNS.some((p) => {
      p.lastIndex = 0;
      const ok = p.test(safeText);
      p.lastIndex = 0;
      return ok;
    })
  ) {
    warnings.push(
      'Detected raw numeric CA/PA reference — display relative Star Ratings and FM27 Engine Metrics only.',
    );
  }

  const hiddenLeak = findHiddenAttributeLeak(safeText);
  if (hiddenLeak) {
    warnings.push(
      `Detected raw numeric hidden attribute reference ("${hiddenLeak}") — use qualitative scout reports instead of hidden 1-20 numbers.`,
    );
  }

  const exp = options?.expectedCurrencySymbol;
  if (exp && (SUPPORTED_CURRENCY_SYMBOLS as readonly string[]).includes(exp)) {
    for (const sym of SUPPORTED_CURRENCY_SYMBOLS) {
      if (sym !== exp && new RegExp(`${escapeRegexLiteral(sym)}\\s*\\d`).test(safeText)) {
        warnings.push(
          `Detected foreign currency symbol "${sym}" — active save currency is "${exp}".`,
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

    const roleFields = [
      ['ipRole', 'IP', isOopOnlyFm27Role, 'Out-of-Possession (OOP)', 'In-Possession (IP)'],
      ['oopRole', 'OOP', isIpOnlyFm27Role, 'In-Possession (IP)', 'Out-of-Possession (OOP)'],
    ] as const;

    for (const [field, phase, isWrongPhase, actualPhase, expectedPhase] of roleFields) {
      const raw = record[field];
      if (typeof raw !== 'string' || raw.trim().length === 0) continue;
      const role = raw.trim();
      if (isRetiredFm24Role(role)) {
        warnings.push(
          `Structured playerUpdates ${field} for ${playerName} used retired FM24 role "${role}" — use an authentic FM27 ${phase} role instead.`,
        );
      } else if (isWrongPhase(role)) {
        warnings.push(
          `Conflated FM27 phase in playerUpdates for ${playerName}: ${field} "${role}" is an ${actualPhase} role, not an ${expectedPhase} role.`,
        );
      } else if (hasRetiredFm24Duty(role)) {
        warnings.push(
          `Structured playerUpdates ${field} for ${playerName} used legacy FM24 duty syntax "${role}" — FM27 uses separate IP and OOP roles without duties.`,
        );
      }
      warnings.push(...collectSensitiveLeakWarnings(normalizeInlineMarkdown(role), options));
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

  const clausePhaseMeta = positiveClauses.map((clause) => {
    const hasIp = IP_PHASE_CUE_RE.test(clause);
    const hasOop = OOP_PHASE_CUE_RE.test(clause);
    return {
      clause,
      ipOnlyProse: hasIp && !hasOop,
      oopOnlyProse: hasOop && !hasIp,
    };
  });

  const phaseChecks = [
    [OOP_ROLE_AS_IP_MATCHERS, 'ipOnlyProse', 'Out-of-Possession (OOP)', 'In-Possession (IP)'],
    [IP_ROLE_AS_OOP_MATCHERS, 'oopOnlyProse', 'In-Possession (IP)', 'Out-of-Possession (OOP)'],
  ] as const;

  for (const [matchers, phaseKey, actualPhase, expectedPhase] of phaseChecks) {
    for (const { role, assignmentRegex, patterns } of matchers) {
      if (
        clausePhaseMeta.some(
          (meta) =>
            patterns.some((p) => p.test(meta.clause)) ||
            (meta[phaseKey] && assignmentRegex.test(meta.clause)),
        )
      ) {
        warnings.push(
          `Conflated FM27 phase: "${role}" is an ${actualPhase} role, not an ${expectedPhase} role.`,
        );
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
  const all = [
    ...(Array.isArray(existingWarnings) ? existingWarnings : []),
    ...(proseText.trim() ? checkFm27ResponseWarnings(proseText, options).warnings : []),
  ];
  return [...new Set(all.flatMap((w) => (typeof w === 'string' && w.trim() ? [w.trim()] : [])))];
}
