/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared FM27 transfer and market valuation state guards (Roadmap: R615).
 * Pure leaf module with zero imports so shortlist bid realism and filter engines
 * never treat `unset`, `capped`, non-finite, or negative valuations as real money.
 */

export type ValuationState = 'known' | 'unset' | 'capped' | 'zero' | string | null | undefined;

export interface ValuationGuardOptions {
  state?: ValuationState;
  capped?: boolean;
  requirePositive?: boolean;
}

/**
 * Normalizes a numeric transfer or market valuation against its decoded state.
 * Returns `null` when `capped` is true, `state` is `'unset'`, `'capped'`, or `'zero'`,
 * or `value` is not a finite non-negative number (or `<= 0` when `requirePositive` is true).
 */
export function readValidValuation(
  value: unknown,
  options: ValuationGuardOptions = {},
): number | null {
  if (options.capped === true) return null;
  const normalizedState =
    typeof options.state === 'string' ? options.state.trim().toLowerCase() : null;
  if (normalizedState === 'unset' || normalizedState === 'capped' || normalizedState === 'zero') {
    return null;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (options.requirePositive ? value <= 0 : value < 0) return null;
  return value;
}

/**
 * Reads a player's decoded `marketValue`, returning `null` when `marketValueCapped`
 * is true, `marketValueState` is `'unset'` or `'capped'`, or the value is non-finite/negative.
 */
export function readValidMarketValue(
  player: {
    marketValue?: number | null;
    marketValueCapped?: boolean | null;
    marketValueState?: ValuationState;
  },
  options: { requirePositive?: boolean } = {},
): number | null {
  return readValidValuation(player.marketValue, {
    state: player.marketValueState,
    capped: player.marketValueCapped === true,
    requirePositive: options.requirePositive,
  });
}

/**
 * Reads a recruitment target's decoded `transferValue`, returning `null` when
 * `transferValueState` is `'unset'` or `'capped'`, or the value is non-finite/negative.
 */
export function readValidTransferValue(
  target: {
    transferValue?: number | null;
    transferValueState?: ValuationState;
  },
  options: { requirePositive?: boolean } = {},
): number | null {
  return readValidValuation(target.transferValue, {
    state: target.transferValueState,
    requirePositive: options.requirePositive,
  });
}
