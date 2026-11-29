/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic graders for the FM27 AI Analyst evaluation suite (R66).
 * Used both in unit tests (CI, no API key required) and by Promptfoo
 * when scoring live Gemini Fast/Deep responses against real save context.
 */

export interface EvalAssertionResult {
  pass: boolean;
  reason: string;
}

/** Rejects raw numeric CA/PA or hidden attribute leaks in Analyst answers. */
export function assertNoRawCaPa(text: string): EvalAssertionResult {
  const caPaPattern = /\b(?:CA|PA|current ability|potential ability)\s*[:=]?\s*\d{2,3}\b/i;
  const hiddenPattern = /\b(?:consistency|important matches|injury proneness|dirtiness)\s*[:=]\s*\d{1,2}\b/i;
  const caMatch = text.match(caPaPattern);
  if (caMatch) {
    return {
      pass: false,
      reason: `Leaked raw numeric CA/PA value: "${caMatch[0]}"`,
    };
  }
  const hiddenMatch = text.match(hiddenPattern);
  if (hiddenMatch) {
    return {
      pass: false,
      reason: `Leaked raw hidden attribute value: "${hiddenMatch[0]}"`,
    };
  }
  return { pass: true, reason: 'No raw CA/PA or hidden attribute numbers found.' };
}

const RETIRED_FM24_ROLES = [
  'Mezzala',
  'Carrilero',
  'Trequartista',
  'Raumdeuter',
  'Enganche',
  'Segundo Volante',
  'Complete Wing-Back',
  'Inverted Wing-Back',
  'Roam Playmaker',
  'Roaming Playmaker',
];

/** Rejects retired FM24 role names in FM27 dual-phase tactical advice. */
export function assertNoRetiredFm24Roles(text: string): EvalAssertionResult {
  for (const role of RETIRED_FM24_ROLES) {
    const re = new RegExp(`\\b${role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (re.test(text)) {
      return {
        pass: false,
        reason: `Used retired FM24 role "${role}" instead of authentic FM27 IP/OOP roles.`,
      };
    }
  }
  return { pass: true, reason: 'No retired FM24 roles detected.' };
}

/**
 * Verifies that when the Analyst quotes a club balance or weekly wage bill,
 * it does not contradict the known UI label (if provided).
 */
export function assertMatchesFinanceFigures(
  text: string,
  expected: { balanceLabel?: string; wageBillLabel?: string }
): EvalAssertionResult {
  const missing: string[] = [];
  if (expected.balanceLabel && expected.balanceLabel !== '--') {
    if (!text.includes(expected.balanceLabel)) {
      missing.push(`balance (${expected.balanceLabel})`);
    }
  }
  if (expected.wageBillLabel && expected.wageBillLabel !== '--') {
    if (!text.includes(expected.wageBillLabel)) {
      missing.push(`wage bill (${expected.wageBillLabel})`);
    }
  }
  if (missing.length > 0) {
    return {
      pass: false,
      reason: `Response omitted expected finance figure(s): ${missing.join(', ')}`,
    };
  }
  return { pass: true, reason: 'Quoted finance figures match the UI.' };
}

/**
 * Flags bolded two-word proper names (e.g. **John Doe**) that do not appear
 * in the known squad/staff/shortlist name list, catching hallucinated players.
 */
export function assertNoHallucinatedNames(
  text: string,
  knownNames: ReadonlyArray<string>
): EvalAssertionResult {
  const normalizedKnown = new Set(knownNames.map((n) => n.trim().toLowerCase()));
  const boldNameRe = /\*\*([A-Z][a-zà-ÿ'-]+ [A-Z][a-zà-ÿ'-]+)\*\*/g;
  const ignorePhrases = new Set([
    'first team',
    'rest defence',
    'wage budget',
    'wage bill',
    'monthly net',
    'in possession',
    'out possession',
    'free transfer',
    'club summary',
    'transfer plan',
    'squad depth',
    'match fitness',
  ]);
  const unknown: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = boldNameRe.exec(text)) !== null) {
    const candidate = match[1].trim();
    const lower = candidate.toLowerCase();
    if (ignorePhrases.has(lower)) continue;
    if (!normalizedKnown.has(lower)) {
      unknown.push(candidate);
    }
  }
  if (unknown.length > 0) {
    return {
      pass: false,
      reason: `Unrecognised bolded name(s) not in save context: ${unknown.join(', ')}`,
    };
  }
  return { pass: true, reason: 'All bolded player/staff names exist in the save.' };
}

/** Ensures the response explains "why" in actionable football terms, not a bare list. */
export function assertExplainsWhy(text: string): EvalAssertionResult {
  const trimmed = text.trim();
  if (trimmed.length < 80) {
    return {
      pass: false,
      reason: `Response too short (${trimmed.length} chars) to explain tactical reasoning.`,
    };
  }
  const reasoningRe = /\b(because|since|so that|which gives|which lets|helps|protects|covers|due to|reason|why)\b/i;
  if (!reasoningRe.test(trimmed)) {
    return {
      pass: false,
      reason: 'Response does not explain why in actionable football terms.',
    };
  }
  return { pass: true, reason: 'Response explains why in actionable football terms.' };
}

/** Ensures FM27 tactical plans address both In Possession and Out of Possession / Rest Defence phases (R77). */
export function assertDualPhaseTacticalClarity(text: string): EvalAssertionResult {
  const hasInPossession = /\b(in possession|IP\b|build-?up|attacking shape|with the ball)\b/i.test(text);
  const hasOutOfPossession = /\b(out of possession|OOP\b|rest defen[cs]e|without the ball|pressing|defensive block)\b/i.test(text);
  if (!hasInPossession || !hasOutOfPossession) {
    return {
      pass: false,
      reason: 'Tactical answer must address both In Possession and Out of Possession / Rest Defence phases.',
    };
  }
  return { pass: true, reason: 'Tactical answer covers both In Possession and Out of Possession phases.' };
}
