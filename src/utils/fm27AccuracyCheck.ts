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
] as const;

export const RETIRED_FM24_DUTY_PATTERNS: RegExp[] = [
  /\b(Defend|Support|Attack)\s+duty\b/i,
  /\((Defend|Support|Attack)\)/i,
  /\b(CB|FB|WB|DM|CM|AM|IW|IF|AF|PF|W)\s*-\s*(De|Su|At)\b/,
];

export const RAW_CA_PA_LEAK_PATTERNS: RegExp[] = [
  /\bCA\s*[:=]?\s*\d{2,3}\b/i,
  /\bPA\s*[:=]?\s*\d{2,3}\b/i,
  /\bCA\s*\d{2,3}\s*\/\s*PA\s*\d{2,3}\b/i,
];

export const HIDDEN_ATTRIBUTE_LEAK_PATTERNS: RegExp[] = [
  /\b(?:consistency|important matches|injury proneness|dirtiness)\s*[:=]\s*\d{1,2}\b/i,
];

const RETIRED_FM24_ROLE_MATCHERS: ReadonlyArray<{
  role: (typeof RETIRED_FM24_ROLES)[number];
  regex: RegExp;
}> = RETIRED_FM24_ROLES.map((role) => ({
  role,
  regex: new RegExp(`\\b${role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'),
}));

/**
 * Lightweight check for retired FM24 role strings (case-insensitive, trimmed, word-boundary)
 * without importing fm27Roles.json or fm27KnowledgeBase.ts.
 */
export function isRetiredFm24Role(role: string | null | undefined): boolean {
  const trimmed = typeof role === 'string' ? role.trim() : '';
  if (!trimmed) return false;
  return RETIRED_FM24_ROLE_MATCHERS.some(({ regex }) => regex.test(trimmed));
}

export interface Fm27ResponseWarningCheck {
  passed: boolean;
  warnings: string[];
}

export function checkFm27ResponseWarnings(text: string): Fm27ResponseWarningCheck {
  const safeText = text || '';
  const warnings: string[] = [];

  for (const { role: retired, regex } of RETIRED_FM24_ROLE_MATCHERS) {
    if (regex.test(safeText)) {
      warnings.push(
        `Mentioned retired FM24 role "${retired}" — use an authentic FM27 IP/OOP role instead.`,
      );
    }
  }

  for (const dutyPattern of RETIRED_FM24_DUTY_PATTERNS) {
    const m = safeText.match(dutyPattern);
    if (m) {
      warnings.push(
        `Mentioned legacy FM24 duty syntax ("${m[0]}") — FM27 uses separate IP and OOP roles.`,
      );
      break;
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
