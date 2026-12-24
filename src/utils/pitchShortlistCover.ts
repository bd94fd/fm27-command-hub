/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure helper for R143 Shortlist Position Cover matching in the Tactics
 * Position Depth & Cover drill-down sheet. Kept in its own lazy-loaded module
 * so TacticalWarRoom's initial static closure never pulls recruitmentHelpers.
 * Strictly zero fake data and zero raw CA/PA.
 */

import type { RecruitmentTarget } from '../types/fmSave';
import { evaluatePlayerForSlot, type SolvedSlot } from './bestXiSolver';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import { buildScoutTargetPlayerRecord } from './recruitmentHelpers';
import { formatAgentQuoteBadge, type ShortlistAgentQuoteMap } from './shortlistAgentQuotesSchema';

export interface ShortlistCoverCandidate {
  target: RecruitmentTarget;
  combinedFitPct: number;
  ipFitPct: number;
  oopFitPct: number;
  isNaturalPosition: boolean;
  fitDeltaVsStarter: number | null;
  quoteBadge: ReturnType<typeof formatAgentQuoteBadge> | null;
  wageLabel: string;
  dealLabel: string;
}

/**
 * Find the top shortlisted transfer targets who fit a specific pitch slot's
 * IP/OOP role and flank (R143). Excludes Not For Sale targets and any target
 * marked Not Interested in the user's Agent Quote log (R142).
 */
export function findShortlistCoverTargets(
  targets: readonly RecruitmentTarget[],
  slot: SolvedSlot,
  quotes: ShortlistAgentQuoteMap = {},
  limit = 3,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
): ShortlistCoverCandidate[] {
  if (!targets.length || limit <= 0) return [];

  const matches: Array<ShortlistCoverCandidate & { sortScore: number }> = [];

  for (const target of targets) {
    if (target.transferValueState === 'capped') continue;
    const quote = quotes[String(target.uid)];
    if (quote?.interest === 'not_interested') continue;

    const adapter = buildScoutTargetPlayerRecord(target);
    const score = evaluatePlayerForSlot(
      adapter,
      slot.positionGroup,
      slot.ipRole,
      slot.oopRole,
      slot.flank,
    );
    if (!score.isNaturalPosition && score.combinedFitPct < 60) continue;

    const quoteBadge = quote ? formatAgentQuoteBadge(quote, currencySymbol) : null;

    let wageLabel = 'Wage unverified';
    if (quote?.quotedWagePw && quote.quotedWagePw > 0) {
      wageLabel = `${formatWeeklyWage(quote.quotedWagePw, currencySymbol)} (Agent)`;
    } else if (target.currentWagePw && target.currentWagePw > 0) {
      wageLabel = `Now ${formatWeeklyWage(target.currentWagePw, currencySymbol)} · ask agent`;
    } else if (target.demandedWageEur && target.demandedWageEur > 0) {
      wageLabel = `${formatWeeklyWage(target.demandedWageEur, currencySymbol)} (Est.)`;
    }

    let dealLabel = 'Check Availability';
    if (quote) {
      const baseDeal =
        quote.dealType === 'free'
          ? 'Free'
          : quote.dealType === 'loan_1yr'
            ? '1-Yr Loan'
            : 'Permanent';
      dealLabel =
        quote.quotedFee && quote.quotedFee > 0
          ? `${baseDeal} · ${formatClubMoney(quote.quotedFee, currencySymbol)}`
          : baseDeal;
    } else if (target.isFreeAgent) {
      dealLabel = 'Free Agent';
    } else if (target.isLoanCandidate) {
      dealLabel = 'Loan Listed (1-Yr)';
    } else if (target.contractExpiryMonths > 0 && target.contractExpiryMonths <= 6) {
      dealLabel = 'Expiring ≤6m';
    }

    const fitDeltaVsStarter = slot.player ? score.combinedFitPct - slot.combinedFitPct : null;

    const interestBoost = quote?.interest === 'interested' ? 4 : 0;
    const naturalBoost = score.isNaturalPosition ? 8 : 0;

    matches.push({
      target,
      combinedFitPct: score.combinedFitPct,
      ipFitPct: score.ipFitPct,
      oopFitPct: score.oopFitPct,
      isNaturalPosition: score.isNaturalPosition,
      fitDeltaVsStarter,
      quoteBadge,
      wageLabel,
      dealLabel,
      sortScore: score.combinedFitPct + naturalBoost + interestBoost,
    });
  }

  matches.sort((a, b) => {
    if (b.sortScore !== a.sortScore) return b.sortScore - a.sortScore;
    if (b.combinedFitPct !== a.combinedFitPct) {
      return b.combinedFitPct - a.combinedFitPct;
    }
    return a.target.name.localeCompare(b.target.name);
  });

  return matches.slice(0, limit).map(({ sortScore: _sortScore, ...rest }) => rest);
}
