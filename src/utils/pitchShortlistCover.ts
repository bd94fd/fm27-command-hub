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
import {
  evaluatePlayerForResolvedSlot,
  resolveNaturalPositionRatingsForSlot,
  resolveSlotEvaluationContext,
  type SolvedSlot,
} from './bestXiSolver';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatWeeklyWage,
  type CurrencySymbol,
} from './formatting';
import { buildScoutTargetPlayerRecord, classifyExactPositionSlot } from './recruitmentHelpers';
import type { RoleWeightOverridesMap } from './roleAttributeFit';
import { isShortlistTargetUnavailableOrDismissed } from './shortlistAgentQuotes';
import {
  formatAgentQuoteBadge,
  type ShortlistAgentQuote,
  type ShortlistAgentQuoteMap,
} from './shortlistAgentQuotesSchema';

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

interface RankedShortlistCoverMatch {
  target: RecruitmentTarget;
  quote: ShortlistAgentQuote | undefined;
  combinedFitPct: number;
  ipFitPct: number;
  oopFitPct: number;
  isNaturalPosition: boolean;
  sortScore: number;
}

function compareRankedCoverMatches(
  a: RankedShortlistCoverMatch,
  b: RankedShortlistCoverMatch,
): number {
  if (b.sortScore !== a.sortScore) return b.sortScore - a.sortScore;
  if (b.combinedFitPct !== a.combinedFitPct) {
    return b.combinedFitPct - a.combinedFitPct;
  }
  return a.target.name.localeCompare(b.target.name);
}

function insertBoundedTopK(
  topMatches: RankedShortlistCoverMatch[],
  entry: RankedShortlistCoverMatch,
  limit: number,
): void {
  if (topMatches.length === limit && compareRankedCoverMatches(entry, topMatches[limit - 1]) >= 0) {
    return;
  }
  let insertIdx = topMatches.length;
  while (insertIdx > 0 && compareRankedCoverMatches(entry, topMatches[insertIdx - 1]) < 0) {
    insertIdx -= 1;
  }
  topMatches.splice(insertIdx, 0, entry);
  if (topMatches.length > limit) {
    topMatches.pop();
  }
}

/**
 * Find the top shortlisted transfer targets who fit a specific pitch slot's
 * IP/OOP role and flank (R143). Excludes Not For Sale targets and any target
 * marked Not Interested or dismissed in the user's Agent Quote log (R142/R782).
 *
 * R752: Hoists slot role lookups above the scan loop, pre-filters non-natural
 * targets before buildScoutTargetPlayerRecord (non-natural targets cap at 54%
 * combined fit and can never pass the 60% filter), maintains a bounded top-K
 * array of size `limit`, and formats display labels only for final winners.
 */
export function findShortlistCoverTargets(
  targets: readonly RecruitmentTarget[],
  slot: SolvedSlot,
  quotes: ShortlistAgentQuoteMap = {},
  limit = 3,
  currencySymbol: CurrencySymbol = DEFAULT_CURRENCY_SYMBOL,
  customRoleWeights?: RoleWeightOverridesMap | null,
): ShortlistCoverCandidate[] {
  if (!targets.length || limit <= 0) return [];

  const resolvedSlot = resolveSlotEvaluationContext(
    slot.positionGroup,
    slot.ipRole,
    slot.oopRole,
    slot.flank,
  );
  const topMatches: RankedShortlistCoverMatch[] = [];

  for (const target of targets) {
    const quote = quotes[String(target.uid)];
    if (isShortlistTargetUnavailableOrDismissed(target, quote)) continue;

    const exactSlot = classifyExactPositionSlot(target.primaryPosition);
    const indexedRatings = resolveNaturalPositionRatingsForSlot(
      {
        primaryPosition: target.primaryPosition,
        secondaryPositions: target.secondaryPositions,
        positionRatings: target.positionRatings,
        classifiedPrimarySlot: exactSlot,
      },
      resolvedSlot.positionGroup,
      resolvedSlot.flank,
    );
    if (!indexedRatings) continue;

    const adapter = buildScoutTargetPlayerRecord(target, exactSlot);
    const score = evaluatePlayerForResolvedSlot(
      adapter,
      resolvedSlot,
      customRoleWeights,
      indexedRatings,
    );
    if (!score.isNaturalPosition && score.combinedFitPct < 60) continue;

    const interestBoost = quote?.interest === 'interested' ? 4 : 0;
    const naturalBoost = score.isNaturalPosition ? 8 : 0;

    insertBoundedTopK(
      topMatches,
      {
        target,
        quote,
        combinedFitPct: score.combinedFitPct,
        ipFitPct: score.ipFitPct,
        oopFitPct: score.oopFitPct,
        isNaturalPosition: score.isNaturalPosition,
        sortScore: score.combinedFitPct + naturalBoost + interestBoost,
      },
      limit,
    );
  }

  return topMatches.map(
    ({ target, quote, combinedFitPct, ipFitPct, oopFitPct, isNaturalPosition }) => {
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

      const fitDeltaVsStarter = slot.player ? combinedFitPct - slot.combinedFitPct : null;

      return {
        target,
        combinedFitPct,
        ipFitPct,
        oopFitPct,
        isNaturalPosition,
        fitDeltaVsStarter,
        quoteBadge,
        wageLabel,
        dealLabel,
      };
    },
  );
}
