/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatExactMoney,
  formatExactWeeklyWage,
  type CurrencySymbol,
} from './formatting';

/**
 * Formats a decoded non-release contract clause (wage rise, sell-on %,
 * appearance-based extension, landmark bonus) identically for UI cards
 * and the AI Analyst context.
 */
export function formatContractClauseSummary(
  clause: NonNullable<NonNullable<PlayerRecord['contractDetails']>['otherClauses']>[number],
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string {
  const details: string[] = [];
  if (typeof clause.percentage === 'number' && clause.percentage > 0) {
    details.push(`${clause.percentage}%`);
  }
  if (typeof clause.amount === 'number' && clause.amount > 0) {
    details.push(
      clause.category === 'wage_rise'
        ? formatExactWeeklyWage(clause.amount, currencySymbol)
        : formatExactMoney(clause.amount, currencySymbol),
    );
  }
  if (typeof clause.triggerCount === 'number' && clause.triggerCount > 0) {
    const unit = clause.label.toLowerCase().includes('cap')
      ? 'caps'
      : clause.label.toLowerCase().includes('assist') &&
          !clause.label.toLowerCase().includes('goal')
        ? 'assists'
        : clause.label.toLowerCase().includes('goal')
          ? 'goals'
          : 'apps';
    details.push(`at ${clause.triggerCount} ${unit}`);
  }
  return details.length > 0 ? `${clause.label} (${details.join(' · ')})` : clause.label;
}
