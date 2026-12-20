/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic graders for the FM27 AI Analyst evaluation suite (R66).
 * Used by unit tests and `src/utils/uiSanityChecks.ts`, not Promptfoo.
 */

import {
  findRetiredFm24RolesInProse,
  HIDDEN_ATTRIBUTE_LEAK_PATTERNS,
  normalizeInlineMarkdown,
  RAW_CA_PA_LEAK_PATTERNS,
} from './fm27AccuracyCheck';

export interface EvalAssertionResult {
  pass: boolean;
  reason: string;
}

/** Rejects raw numeric CA/PA or hidden attribute leaks in Analyst answers. */
export function assertNoRawCaPa(text: string): EvalAssertionResult {
  const normalizedText = normalizeInlineMarkdown(text || '');
  for (const caPaPattern of RAW_CA_PA_LEAK_PATTERNS) {
    caPaPattern.lastIndex = 0;
    const caMatch = normalizedText.match(caPaPattern);
    caPaPattern.lastIndex = 0;
    if (caMatch) {
      return {
        pass: false,
        reason: `Leaked raw numeric CA/PA value: "${caMatch[0]}"`,
      };
    }
  }
  for (const hiddenPattern of HIDDEN_ATTRIBUTE_LEAK_PATTERNS) {
    const hiddenMatch = normalizedText.match(hiddenPattern);
    if (hiddenMatch) {
      return {
        pass: false,
        reason: `Leaked raw hidden attribute value: "${hiddenMatch[0]}"`,
      };
    }
  }
  return { pass: true, reason: 'No raw CA/PA or hidden attribute numbers found.' };
}

/** Rejects retired FM24 role names in FM27 dual-phase tactical advice. */
export function assertNoRetiredFm24Roles(text: string): EvalAssertionResult {
  const retiredRoles = findRetiredFm24RolesInProse(text);
  if (retiredRoles.length > 0) {
    return {
      pass: false,
      reason: `Used retired FM24 role "${retiredRoles[0]}" instead of authentic FM27 IP/OOP roles.`,
    };
  }
  return { pass: true, reason: 'No retired FM24 roles detected.' };
}
