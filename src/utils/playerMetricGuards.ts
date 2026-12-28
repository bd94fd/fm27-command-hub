/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared FM27 positive metric guards for star ability, potential, and match rating.
 * Pure leaf module reusing `readValidAge` so undecoded 0 / non-finite sentinels
 * never corrupt averages, deltas, or comparators.
 */

import { readValidAge } from './ageValidity';

export const readValidAbility = readValidAge;
export const readValidPotential = readValidAge;
export const readValidRating = readValidAge;

/**
 * Computes non-negative star potential headroom (`potential - ability`) only when
 * both ability and potential are strictly positive finite numbers; returns `null`
 * when either value is undecoded (`0`, negative, non-finite, or missing).
 */
export function readValidStarHeadroom(ability: unknown, potential: unknown): number | null {
  const validAbility = readValidAbility(ability);
  const validPotential = readValidPotential(potential);
  if (validAbility === null || validPotential === null) return null;
  return Math.max(0, validPotential - validAbility);
}

/**
 * Averages strictly positive finite numeric values, returning `null` when none exist.
 */
export function computePositiveAverage(values: readonly unknown[], decimals = 2): number | null {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = readValidAge(values[i]);
    if (v !== null) {
      sum += v;
      count++;
    }
  }
  return count > 0 ? Number((sum / count).toFixed(decimals)) : null;
}
