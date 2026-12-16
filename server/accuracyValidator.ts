/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Synchronous server-side FM27 accuracy validator for all AI JSON responses.
 * Runs the shared lightweight `checkFm27ResponseWarnings` guard across every
 * user-facing string field in the response payload, emits a structured warning
 * log when violations occur, and attaches additive `accuracyWarnings`.
 */

import { checkFm27ResponseWarnings } from '../src/utils/fm27AccuracyCheck.ts';

const SKIPPED_KEYS = new Set([
  'sourceCitations',
  'accuracyWarnings',
  'inGameDate',
  'venue',
  'result',
  'score',
]);

function collectUserFacingStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      out.push(trimmed);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectUserFacingStrings(item, out);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SKIPPED_KEYS.has(key)) continue;
      collectUserFacingStrings(entry, out);
    }
  }
}

export interface ServerAccuracyValidationMeta {
  route: string;
  requestId?: string;
}

/**
 * Validates all user-facing text fields of an AI JSON payload synchronously.
 * When warnings are detected, attaches additive `accuracyWarnings` to `payload`
 * and logs a structured warning event without blocking or rewriting the reply.
 */
export function attachServerAccuracyWarnings(
  payload: Record<string, unknown>,
  meta: ServerAccuracyValidationMeta,
): string[] {
  const texts: string[] = [];
  collectUserFacingStrings(payload, texts);
  if (texts.length === 0) {
    return [];
  }

  const check = checkFm27ResponseWarnings(texts.join('\n'));
  if (check.passed || check.warnings.length === 0) {
    return [];
  }

  const uniqueWarnings = Array.from(new Set(check.warnings));
  payload.accuracyWarnings = uniqueWarnings;

  console.warn(
    '[FM27 accuracy warning]',
    JSON.stringify({
      type: 'accuracy_warning',
      route: meta.route,
      ...(meta.requestId ? { requestId: meta.requestId } : {}),
      warningCount: uniqueWarnings.length,
      warnings: uniqueWarnings,
    }),
  );

  return uniqueWarnings;
}
