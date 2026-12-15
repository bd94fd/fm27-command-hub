/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic graders for the FM27 AI Analyst evaluation suite (R66).
 * Used by unit tests and `src/utils/uiSanityChecks.ts`, not Promptfoo.
 */

export interface EvalAssertionResult {
  pass: boolean;
  reason: string;
}

/** Rejects raw numeric CA/PA or hidden attribute leaks in Analyst answers. */
export function assertNoRawCaPa(text: string): EvalAssertionResult {
  const caPaPattern = /\b(?:CA|PA|current ability|potential ability)\s*[:=]?\s*\d{2,3}\b/i;
  const hiddenPattern =
    /\b(?:consistency|important matches|injury proneness|dirtiness)\s*[:=]\s*\d{1,2}\b/i;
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
