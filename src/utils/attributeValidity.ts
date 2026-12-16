/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared FM27 attribute-validity helpers (1..20 scale).
 * Enforces the Zero Fake Data invariant: undefined, null, NaN, non-finite,
 * and <= 0 values are treated as unencoded (`null`) rather than fabricated.
 */

/**
 * Reads a decoded FM27 attribute in the valid 1..20 range.
 * Returns `null` for `undefined`, `null`, `NaN`, non-finite, or `<= 0` values.
 */
export function readValidAttribute(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return Math.min(20, Math.max(1, raw));
}

/**
 * Type guard checking whether a raw value is a valid finite FM27 attribute in 1..20.
 */
export function isValidAttribute(raw: unknown): raw is number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 && raw <= 20;
}

/**
 * Reads a named attribute from a player-like record, returning `null` if absent or invalid.
 */
export function readPlayerAttribute(
  player: { attributes?: object | null } | null | undefined,
  key: string,
): number | null {
  const attrs = player?.attributes as Record<string, unknown> | null | undefined;
  return readValidAttribute(attrs?.[key]);
}

/**
 * Reads a named attribute from a staff attribute map, returning `null` if absent or invalid.
 */
export function readStaffAttribute<T extends object>(
  attrs: T | null | undefined,
  key: keyof T & string,
): number | null {
  if (!attrs) return null;
  return readValidAttribute((attrs as Record<string, unknown>)[key]);
}
