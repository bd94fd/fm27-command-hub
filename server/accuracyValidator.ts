/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Synchronous server-side FM27 accuracy validator for all AI JSON responses.
 * Runs the shared lightweight `checkFm27ResponseWarnings` guard across every
 * user-facing string field in the response payload, emits a structured warning
 * log when violations occur, and attaches additive `accuracyWarnings`.
 */

import { isForbiddenCaPaKey } from '../src/utils/caPaPrivacy.ts';
import {
  checkFm27ResponseWarnings,
  collectPlayerUpdateRoleWarnings,
} from '../src/utils/fm27AccuracyCheck.ts';
import { isForbiddenHiddenAttributeKey } from '../src/utils/hiddenAttributePrivacy.ts';

const SKIPPED_KEYS = new Set([
  'sourceCitations',
  'accuracyWarnings',
  'inGameDate',
  'venue',
  'result',
  'score',
  'ipRole',
  'oopRole',
]);

function collectForbiddenKeyFlags(
  value: unknown,
  flags: { hasCaPaKey: boolean; hasHiddenAttrKey: boolean },
): void {
  if (flags.hasCaPaKey && flags.hasHiddenAttrKey) return;
  if (Array.isArray(value)) {
    for (const item of value) {
      collectForbiddenKeyFlags(item, flags);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'accuracyWarnings') continue;
      if (!flags.hasCaPaKey && isForbiddenCaPaKey(key)) {
        flags.hasCaPaKey = true;
      }
      if (!flags.hasHiddenAttrKey && isForbiddenHiddenAttributeKey(key)) {
        flags.hasHiddenAttrKey = true;
      }
      collectForbiddenKeyFlags(entry, flags);
    }
  }
}

function collectForbiddenKeyWarnings(payload: Record<string, unknown>): string[] {
  const flags = { hasCaPaKey: false, hasHiddenAttrKey: false };
  collectForbiddenKeyFlags(payload, flags);
  const warnings: string[] = [];
  if (flags.hasCaPaKey) {
    warnings.push(
      'Detected forbidden raw CA/PA JSON key in model response — display relative Star Ratings and FM27 Engine Metrics only.',
    );
  }
  if (flags.hasHiddenAttrKey) {
    warnings.push(
      'Detected forbidden hidden attribute JSON key in model response — use qualitative scout reports instead of raw hidden attribute ratings.',
    );
  }
  return warnings;
}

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

const HIDDEN_ATTR_WARNING_PREFIX = 'Detected raw numeric hidden attribute reference (';
const HIDDEN_ATTR_WARNING_SUFFIX =
  ') — use qualitative scout reports instead of raw hidden attribute ratings.';

function mergeHiddenAttributeWarnings(warnings: string[]): string[] {
  const mergedNames: string[] = [];
  const seenNames = new Set<string>();
  let firstHiddenIndex = -1;
  const out: string[] = [];

  for (const warning of warnings) {
    if (
      warning.startsWith(HIDDEN_ATTR_WARNING_PREFIX) &&
      warning.endsWith(HIDDEN_ATTR_WARNING_SUFFIX)
    ) {
      if (firstHiddenIndex === -1) {
        firstHiddenIndex = out.length;
        out.push(warning);
      }
      const inner = warning.slice(
        HIDDEN_ATTR_WARNING_PREFIX.length,
        warning.length - HIDDEN_ATTR_WARNING_SUFFIX.length,
      );
      for (const rawName of inner.split(',')) {
        const name = rawName.trim();
        if (name && !seenNames.has(name)) {
          seenNames.add(name);
          mergedNames.push(name);
        }
      }
      continue;
    }
    out.push(warning);
  }

  if (firstHiddenIndex !== -1 && mergedNames.length > 0) {
    out[firstHiddenIndex] =
      `${HIDDEN_ATTR_WARNING_PREFIX}${mergedNames.join(', ')}${HIDDEN_ATTR_WARNING_SUFFIX}`;
  }
  return out;
}

export interface ServerAccuracyValidationMeta {
  route: string;
  requestId?: string;
  expectedCurrencySymbol?: string | null;
}

/**
 * Validates all user-facing text fields and JSON keys of an AI JSON payload
 * synchronously. When warnings are detected, attaches additive `accuracyWarnings`
 * to `payload` and logs a structured warning event without blocking or rewriting
 * the reply.
 */
export function attachServerAccuracyWarnings(
  payload: Record<string, unknown>,
  meta: ServerAccuracyValidationMeta,
): string[] {
  const forbiddenKeyWarnings = collectForbiddenKeyWarnings(payload);
  const structuredWarnings = collectPlayerUpdateRoleWarnings(payload.playerUpdates, {
    expectedCurrencySymbol: meta.expectedCurrencySymbol,
  });
  const texts: string[] = [];
  collectUserFacingStrings(payload, texts);
  if (texts.length === 0 && structuredWarnings.length === 0 && forbiddenKeyWarnings.length === 0) {
    return [];
  }

  const proseWarnings: string[] = [];
  for (const text of texts) {
    proseWarnings.push(
      ...checkFm27ResponseWarnings(text, {
        expectedCurrencySymbol: meta.expectedCurrencySymbol,
      }).warnings,
    );
  }
  const combinedWarnings = mergeHiddenAttributeWarnings([
    ...forbiddenKeyWarnings,
    ...structuredWarnings,
    ...proseWarnings,
  ]);
  if (combinedWarnings.length === 0) {
    return [];
  }

  const uniqueWarnings = Array.from(new Set(combinedWarnings));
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
