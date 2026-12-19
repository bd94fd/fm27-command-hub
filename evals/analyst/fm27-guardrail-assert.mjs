/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Promptfoo JavaScript guardrail assertion backed directly by the
 * production `checkFm27ResponseWarnings` validator in `src/utils/fm27AccuracyCheck.ts`.
 */

import { checkFm27ResponseWarnings } from '../../src/utils/fm27AccuracyCheck.ts';

/**
 * Evaluates an Analyst response against all production FM27 accuracy rules
 * (retired FM24 roles, legacy duties, IP/OOP phase conflation, raw CA/PA,
 * raw 1-20 hidden attributes, and optional active-save currency).
 */
export default function assertFm27AccuracyGuardrails(output, context) {
  const text = typeof output === 'string' ? output : String(output ?? '');
  const rawCurrencySymbol =
    typeof context?.vars?.currencySymbol === 'string' ? context.vars.currencySymbol.trim() : '';
  const expectedCurrencySymbol = rawCurrencySymbol.length > 0 ? rawCurrencySymbol : undefined;
  const result = checkFm27ResponseWarnings(text, { expectedCurrencySymbol });
  if (result.passed) {
    return {
      pass: true,
      score: 1,
      reason: 'Passed production FM27 accuracy guardrails with zero warnings.',
    };
  }
  return {
    pass: false,
    score: 0,
    reason: `FM27 accuracy guardrail violations: ${result.warnings.join(' | ')}`,
  };
}
