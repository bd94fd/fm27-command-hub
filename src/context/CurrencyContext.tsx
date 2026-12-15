/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Save-scoped currency context resolved once at the App shell level so every
 * workspace, KPI strip, chart, and modal formats money with the active save's
 * currency symbol instead of hardcoding `£`.
 */

import React, { createContext, useContext, useMemo } from 'react';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatCurrencyBadge,
  getCurrencyCode,
  type CurrencySymbol,
} from '../utils/formatting';

export interface CurrencyContextValue {
  currencySymbol: CurrencySymbol;
  currencyCode: 'GBP' | 'EUR' | 'USD';
  currencyBadge: string;
}

const DEFAULT_CONTEXT_VALUE: CurrencyContextValue = {
  currencySymbol: DEFAULT_CURRENCY_SYMBOL,
  currencyCode: getCurrencyCode(DEFAULT_CURRENCY_SYMBOL),
  currencyBadge: formatCurrencyBadge(DEFAULT_CURRENCY_SYMBOL),
};

const CurrencyContext = createContext<CurrencyContextValue>(DEFAULT_CONTEXT_VALUE);

export interface CurrencyProviderProps {
  currencySymbol: CurrencySymbol;
  children: React.ReactNode;
}

export const CurrencyProvider: React.FC<CurrencyProviderProps> = ({
  currencySymbol,
  children,
}) => {
  const value = useMemo<CurrencyContextValue>(
    () => ({
      currencySymbol,
      currencyCode: getCurrencyCode(currencySymbol),
      currencyBadge: formatCurrencyBadge(currencySymbol),
    }),
    [currencySymbol]
  );

  return (
    <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
  );
};

export function useCurrency(): CurrencyContextValue {
  return useContext(CurrencyContext);
}
