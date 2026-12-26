/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ActiveTransferOffer, AgreedIncomingDeal } from '../types/fmSave';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';

/**
 * Shared agreed / future incoming deals summary for live Analyst context and offline briefings.
 */
export function formatAgreedDealsSummary(
  agreedDeals: ReadonlyArray<AgreedIncomingDeal> | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string | null {
  if (!Array.isArray(agreedDeals) || agreedDeals.length === 0) return null;
  return agreedDeals
    .slice(0, 5)
    .map((d) => {
      const wagePart =
        typeof d.weeklyWage === 'number' && d.weeklyWage > 0
          ? formatWeeklyWage(d.weeklyWage, currencySymbol)
          : 'wage tbd';
      const fromPart = d.fromClub ? ` from ${d.fromClub}` : '';
      const datePart = d.transferDate ? ` (${d.transferDate})` : '';
      return `${d.playerName} [${d.dealType}${fromPart}, ${wagePart}${datePart}]`;
    })
    .join(' | ');
}

/**
 * Shared active transfer & loan offers summary for Recruitment UI and live Analyst context (R110, R112, R121).
 */
export function formatActiveTransferOffersSummary(
  offers: ActiveTransferOffer[] | null | undefined,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): string | null {
  if (!Array.isArray(offers) || offers.length === 0) return null;
  return offers
    .slice(0, 6)
    .map((o) => {
      const dir = o.isLoan
        ? o.direction === 'incoming'
          ? 'Loan bid for'
          : 'Loan offer for'
        : o.direction === 'incoming'
          ? 'Bid for'
          : 'Offer for';
      const club = o.otherClubName
        ? o.direction === 'incoming'
          ? ` from ${o.otherClubName}`
          : ` by ${o.otherClubName}`
        : '';
      if (o.isLoan) {
        const feeParts: string[] = [];
        if (typeof o.playingMonthlyFee === 'number' && o.playingMonthlyFee > 0) {
          feeParts.push(`${formatClubMoney(o.playingMonthlyFee, currencySymbol)}/mo playing fee`);
        }
        if (typeof o.unusedMonthlyFee === 'number' && o.unusedMonthlyFee > 0) {
          feeParts.push(`${formatClubMoney(o.unusedMonthlyFee, currencySymbol)}/mo unused fee`);
        }
        if (typeof o.playingWagePercent === 'number' && o.playingWagePercent > 0) {
          feeParts.push(`${Math.round(o.playingWagePercent)}% playing wage`);
        }
        if (typeof o.unusedWagePercent === 'number' && o.unusedWagePercent > 0) {
          feeParts.push(`${Math.round(o.unusedWagePercent)}% unused wage`);
        }
        const loanFeeText = feeParts.length > 0 ? feeParts.join(' · ') : 'Loan';
        return `${dir} ${o.playerName}${club} (${loanFeeText}, ${o.status})`;
      }
      const totalAddOns = (o.installmentsTotal ?? 0) + (o.appearanceFeesTotal ?? 0);
      const feeText =
        o.fee > 0
          ? `${formatClubMoney(o.fee, currencySymbol)}${totalAddOns > 0 ? ` + ${formatClubMoney(totalAddOns, currencySymbol)} add-ons` : ''}`
          : totalAddOns > 0
            ? `${formatClubMoney(totalAddOns, currencySymbol)} add-ons`
            : 'Free/Unspecified';
      return `${dir} ${o.playerName}${club} (${feeText}, ${o.status})`;
    })
    .join(' | ');
}
