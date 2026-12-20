/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Synchronous server-side FM27 accuracy validator for all AI JSON responses.
 * Runs the shared lightweight `checkFm27ResponseWarnings` guard across every
 * user-facing string field in the response payload, emits a structured warning
 * log when violations occur, and attaches additive `accuracyWarnings`.
 */

import {
  checkFm27ResponseWarnings,
  hasRetiredFm24Duty,
  isIpOnlyFm27Role,
  isOopOnlyFm27Role,
  isRetiredFm24Role,
} from '../src/utils/fm27AccuracyCheck.ts';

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

function collectPlayerUpdateRoleWarnings(payload: Record<string, unknown>): string[] {
  const rawUpdates = payload.playerUpdates;
  if (!Array.isArray(rawUpdates)) {
    return [];
  }
  const warnings: string[] = [];
  for (const item of rawUpdates) {
    if (!item || typeof item !== 'object') continue;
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
    }
  }
  return warnings;
}

export interface ServerAccuracyValidationMeta {
  route: string;
  requestId?: string;
  expectedCurrencySymbol?: string | null;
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
  const structuredWarnings = collectPlayerUpdateRoleWarnings(payload);
  const texts: string[] = [];
  collectUserFacingStrings(payload, texts);
  if (texts.length === 0 && structuredWarnings.length === 0) {
    return [];
  }

  const proseWarnings =
    texts.length > 0
      ? checkFm27ResponseWarnings(texts.join('\n'), {
          expectedCurrencySymbol: meta.expectedCurrencySymbol,
        }).warnings
      : [];
  const combinedWarnings = [...structuredWarnings, ...proseWarnings];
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
