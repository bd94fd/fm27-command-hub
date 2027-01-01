/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared zero-dependency numeric and name normalization guards for client
 * utility modules. Kept dependency-free so it can live in
 * `hub-shared-core` without introducing circular imports or new chunks.
 */

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function toFiniteOrNull(value: unknown): number | null {
  return isFiniteNumber(value) ? value : null;
}

export function toRoundedFiniteOrNull(value: number | null | undefined): number | null {
  return isFiniteNumber(value) ? Math.round(value) : null;
}

export function toPositiveRoundedInt(value: number | null | undefined): number {
  return isFiniteNumber(value) && value > 0 ? Math.round(value) : 0;
}

export function clampFinite(value: number | null | undefined, min: number, max: number): number {
  if (!isFiniteNumber(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function normalizeNameKey(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}
