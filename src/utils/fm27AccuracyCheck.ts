/**
 * Lightweight FM27 Patch 27.1.0 accuracy guard with zero JSON catalog imports.
 * Used by AutoSyncWorkspace for instant chat-turn fact-checking without pulling
 * fm27KnowledgeBase.ts and fm27Roles.json into the cold-start bundle.
 */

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

export const RETIRED_FM24_DUTY_PATTERNS: RegExp[] = [
  /\b(Defend|Support|Attack)\s+duty\b/i,
  /\bDefend\/Support\/Attack\s+dut(?:y|ies)\b/i,
  /\((Defend|Support|Attack)\)/i,
  /\b(CB|FB|WB|DM|CM|AM|IW|IF|AF|PF|W)\s*-\s*(De|Su|At)\b/,
];

export const RAW_CA_PA_LEAK_PATTERNS: RegExp[] = [
  /\bCA\s*[:=]?\s*\d{2,3}\b/i,
  /\bPA\s*[:=]?\s*\d{2,3}\b/i,
  /\bCA\s*\d{2,3}\s*\/\s*PA\s*\d{2,3}\b/i,
];

export const HIDDEN_ATTRIBUTE_LEAK_PATTERNS: RegExp[] = [
  /\b(?:consistency|important matches|injury proneness|ambition|professionalism|dirtiness)\s*(?:[:=]|\bis\b|\bof\b|\bat\b)?\s*\d{1,2}(?:\s*\/\s*20)?\b/i,
];

const OOP_ONLY_FM27_ROLES = [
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

const IP_ONLY_FM27_ROLES = [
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

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RETIRED_FM24_ROLE_MATCHERS: ReadonlyArray<{
  role: (typeof RETIRED_FM24_ROLES)[number];
  roleRegex: RegExp;
  proseRegexes: RegExp[];
}> = RETIRED_FM24_ROLES.map((role) => {
  const escaped = escapeRegexLiteral(role);
  const roleRegex = new RegExp(`\\b${escaped}\\b`, 'i');
  // Avoid false positives on lowercase verb usage like "to anchor build-up play" or "to anchor Zone 5"
  // while still flagging capitalized "Anchor" or explicit role phrasing ("as an anchor", "anchor role").
  const proseRegexes =
    role === 'Anchor'
      ? [/\bAnchor\b/, /\b(?:as\s+an?\s+anchor|anchor\s+(?:role|man|dm|midfielder)|dm\s+anchor)\b/i]
      : [roleRegex];
  return { role, roleRegex, proseRegexes };
});

const OOP_ROLE_AS_IP_MATCHERS: ReadonlyArray<{ role: string; patterns: [RegExp, RegExp] }> =
  OOP_ONLY_FM27_ROLES.map((role) => {
    const escaped = escapeRegexLiteral(role);
    return {
      role,
      patterns: [
        new RegExp(`\\b${escaped}\\b\\s*(?:role\\s*)?(?:\\(\\s*)?(?:IP|in[- ]possession)\\b`, 'i'),
        new RegExp(
          `\\b(?:in[- ]possession|IP)\\s*(?:role\\s*)?(?:[:=\\-–]|as\\s+an?)\\s*${escaped}\\b`,
          'i',
        ),
      ],
    };
  });

const IP_ROLE_AS_OOP_MATCHERS: ReadonlyArray<{ role: string; patterns: [RegExp, RegExp] }> =
  IP_ONLY_FM27_ROLES.map((role) => {
    const escaped = escapeRegexLiteral(role);
    return {
      role,
      patterns: [
        new RegExp(
          `\\b${escaped}\\b\\s*(?:role\\s*)?(?:\\(\\s*)?(?:OOP|out[- ]of[- ]possession)\\b`,
          'i',
        ),
        new RegExp(
          `\\b(?:out[- ]of[- ]possession|OOP)\\s*(?:role\\s*)?(?:[:=\\-–]|as\\s+an?)\\s*${escaped}\\b`,
          'i',
        ),
      ],
    };
  });

const NEGATIVE_CONTEXT_PATTERNS: RegExp[] = [
  /\b(?:retired|removed|replaced|deprecated|legacy|obsolete|abolished|eliminated|dropped)\b/i,
  /\b(?:do|does|did)\s+not\s+exist\b/i,
  /\bno\s+longer\s+(?:exist|exists|available|in\s+fm27|used)\b/i,
  /\b(?:doesn't|don't|isn't|aren't|is\s+not|are\s+not)\s+(?:exist|in\s+fm27|available|valid|an?\s+(?:ip|oop|in[- ]possession|out[- ]of[- ]possession))\b/i,
  /\b(?:avoid|never\s+use|stop\s+using|not\s+in\s+fm27|absent\s+from\s+fm27)\b/i,
];

function splitIntoClauses(text: string): string[] {
  return text
    .split(/(?:\r?\n|[.!?;])+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function isNegativeContextClause(clause: string): boolean {
  return NEGATIVE_CONTEXT_PATTERNS.some((pattern) => pattern.test(clause));
}

/**
 * Lightweight check for retired FM24 role strings (case-insensitive, trimmed, word-boundary)
 * without importing fm27Roles.json or fm27KnowledgeBase.ts.
 */
export function isRetiredFm24Role(role: string | null | undefined): boolean {
  const trimmed = typeof role === 'string' ? role.trim() : '';
  if (!trimmed) return false;
  return RETIRED_FM24_ROLE_MATCHERS.some(({ roleRegex }) => roleRegex.test(trimmed));
}

export interface Fm27ResponseWarningCheck {
  passed: boolean;
  warnings: string[];
}

export function checkFm27ResponseWarnings(text: string): Fm27ResponseWarningCheck {
  const safeText = text || '';
  const warnings: string[] = [];
  const clauses = splitIntoClauses(safeText);
  const positiveClauses = clauses.filter((clause) => !isNegativeContextClause(clause));

  for (const { role: retired, proseRegexes } of RETIRED_FM24_ROLE_MATCHERS) {
    if (positiveClauses.some((clause) => proseRegexes.some((re) => re.test(clause)))) {
      warnings.push(
        `Mentioned retired FM24 role "${retired}" — use an authentic FM27 IP/OOP role instead.`,
      );
    }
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

  for (const caPaPattern of RAW_CA_PA_LEAK_PATTERNS) {
    if (caPaPattern.test(safeText)) {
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

  return {
    passed: warnings.length === 0,
    warnings,
  };
}
