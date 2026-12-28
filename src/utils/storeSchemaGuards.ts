/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared zero-dependency runtime guards for lightweight companion store schema
 * modules in `shared-lazy-store-schemas` and v3 campaign backups (`companionStores.ts`).
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readCleanString(value: unknown, fallback = '', maxLen = 400): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

export function isSafeRecordKey(key: string): boolean {
  return key !== '__proto__' && key !== 'constructor' && key !== 'prototype';
}
