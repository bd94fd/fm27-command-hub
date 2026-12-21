/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared FM27 positive-age validation helpers.
 * Enforces the Zero Fake Data invariant: undefined, null, NaN, non-finite,
 * and <= 0 ages are treated as unknown (`null`) so upper-bound checks (`<=`)
 * never misclassify unknown-age senior players as youth prospects.
 */

/**
 * Reads a decoded player age as a positive finite number.
 * Returns `null` for `undefined`, `null`, `NaN`, non-finite, non-number, or `<= 0` values.
 */
export function readValidAge(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return raw;
}

/**
 * Type guard checking whether a raw value is a valid positive finite age.
 */
export function isValidAge(raw: unknown): raw is number {
  return readValidAge(raw) !== null;
}

/**
 * Returns true only when `raw` is a valid positive finite age and `<= maxAge`.
 */
export function isAgeAtMost(raw: unknown, maxAge: number): boolean {
  const age = readValidAge(raw);
  return age !== null && age <= maxAge;
}

/**
 * Returns true only when `raw` is a valid positive finite age and `>= minAge`.
 */
export function isAgeAtLeast(raw: unknown, minAge: number): boolean {
  const age = readValidAge(raw);
  return age !== null && age >= minAge;
}

/**
 * Returns true only when `raw` is a valid positive finite age within `[minAge, maxAge]`.
 */
export function isAgeInRange(raw: unknown, minAge: number, maxAge: number): boolean {
  const age = readValidAge(raw);
  return age !== null && age >= minAge && age <= maxAge;
}
