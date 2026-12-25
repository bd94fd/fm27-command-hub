/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { MISSING_VALUE } from './displayValue';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatCompactWeeklyWageOrZero,
  type CurrencySymbol,
} from './formatting';

export interface SquadWageSubtotal {
  count: number;
  knownWeekly: number;
  missingWageCount: number;
  /** Never presented as club payroll — it is the sum of individual player contracts. */
  label: string;
}

/**
 * Sum of individual player contracts, labelled as a squad subtotal only. FM27's finance
 * table Player Wage Bill is the canonical player wage figure; staff wages are separate.
 * This helper must never be rendered under a total-club-payroll label.
 */
export function computeSquadWageSubtotal(
  wages: ReadonlyArray<number | null | undefined> | null | undefined,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL,
): SquadWageSubtotal {
  const list = wages ?? [];
  let knownWeekly = 0;
  let missingWageCount = 0;
  for (const wage of list) {
    if (typeof wage === 'number' && Number.isFinite(wage) && wage > 0) {
      knownWeekly += wage;
    } else {
      missingWageCount += 1;
    }
  }
  const sym = (currencySymbol || DEFAULT_CURRENCY_SYMBOL) as CurrencySymbol;
  const compactKnown = formatCompactWeeklyWageOrZero(knownWeekly, sym);
  const label =
    list.length === 0
      ? MISSING_VALUE
      : missingWageCount > 0
        ? `${compactKnown} known (${missingWageCount} of ${list.length} with no weekly wage — youth/amateur/loan)`
        : compactKnown;
  return { count: list.length, knownWeekly, missingWageCount, label };
}
