/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Deterministic Bid Estimator & Rep-vs-You Signing Willingness Engine (Roadmap: R522).
 * Kept in a dedicated module outside `shortlistAdviceEngine.ts` so `offlineBriefingEngine`
 * stays lean and within its incremental bundle budget.
 */

import type { RecruitmentTarget } from '../types/fmSave';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatExactMoney,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { evaluateTargetEligibility } from './fifaEligibility';
import {
  getPreContractWindowMonths,
  isEnglandDomesticTransfer,
  resolveTargetContractExpiryMonths,
} from './contractExpiryHelper';
import type { ShortlistAuditSummary, ShortlistTargetAdvice } from './shortlistAdviceEngine';
import type { PositionBucketCode, SquadTransferAuditSummary } from './transferAudit';
import { readValidTransferValue } from './valuationGuards';

export type SigningWillingnessVerdict = 'Likely' | 'Possible' | 'Unlikely' | 'Unknown';

export interface ShortlistBidEstimate {
  estimatedAskingLow: number | null;
  estimatedAskingHigh: number | null;
  openingBid: number | null;
  walkAwayCap: number | null;
  askingRangeLabel: string | null;
  openingBidLabel: string | null;
  walkAwayLabel: string | null;
  basisNote: string;
  instalmentTip: string | null;
  sellOnTip: string | null;
  u24TribunalWarning: string | null;
  fifaMinorWarning: string | null;
}

export interface ShortlistWillingnessEvaluation {
  verdict: SigningWillingnessVerdict;
  repDelta: number | null;
  reasons: string[];
}

function roundBidAmount(amount: number): number {
  if (amount <= 0) return 0;
  if (amount >= 10_000_000) return Math.round(amount / 500_000) * 500_000;
  if (amount >= 1_000_000) return Math.round(amount / 100_000) * 100_000;
  if (amount >= 100_000) return Math.round(amount / 10_000) * 10_000;
  if (amount >= 10_000) return Math.round(amount / 1_000) * 1_000;
  return Math.round(amount / 500) * 500;
}

function getSquadStatusBidMultiplier(squadStatus: string | null | undefined): {
  multiplier: number;
  label: string | null;
} {
  if (!squadStatus) return { multiplier: 1.0, label: null };
  const s = squadStatus.trim().toLowerCase();
  if (/\bstar\b/.test(s) || s.includes('important')) {
    return { multiplier: 1.15, label: squadStatus };
  }
  if (s.includes('regular') || s.includes('first choice') || s.includes('first-choice')) {
    return { multiplier: 1.05, label: squadStatus };
  }
  if (s.includes('surplus')) {
    return { multiplier: 0.65, label: squadStatus };
  }
  if (s.includes('fringe') || s.includes('emergency') || s.includes('backup')) {
    return { multiplier: 0.85, label: squadStatus };
  }
  if (s.includes('squad') || s.includes('impact')) {
    return { multiplier: 0.95, label: squadStatus };
  }
  return { multiplier: 1.0, label: squadStatus };
}

export function estimateTargetBid(
  target: RecruitmentTarget,
  options: {
    currencySymbol?: CurrencySymbol;
    availableTransferCash?: number | null;
    isInDebt?: boolean;
    managedClubCountry?: string | null;
    gameDateIso?: string | null;
  } = {},
): ShortlistBidEstimate {
  const currencySymbol = options.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const eligibility = evaluateTargetEligibility(target, {
    managedClubCountry: options.managedClubCountry ?? null,
    gameDateIso: options.gameDateIso ?? null,
  });
  const fifaMinorWarning = eligibility.fifaMinorWarning;
  const effectiveExpiryMonths = resolveTargetContractExpiryMonths(target);
  const isEnglandDomestic = isEnglandDomesticTransfer(
    target.clubCountry,
    options.managedClubCountry,
  );
  const preContractWindowMonths = getPreContractWindowMonths(
    target.clubCountry,
    options.managedClubCountry,
  );
  const isPreContractEligible =
    effectiveExpiryMonths !== null && effectiveExpiryMonths <= preContractWindowMonths;

  const u24TribunalWarning =
    !target.isFreeAgent &&
    typeof target.age === 'number' &&
    target.age > 0 &&
    target.age < 24 &&
    isPreContractEligible &&
    isEnglandDomestic
      ? `England U24 Tribunal Warning: ${target.name} is ${target.age} with ${effectiveExpiryMonths}m left at an English club — domestic pre-contract signings require a tribunal development compensation fee.`
      : null;

  if (target.isFreeAgent) {
    return {
      estimatedAskingLow: 0,
      estimatedAskingHigh: 0,
      openingBid: 0,
      walkAwayCap: 0,
      askingRangeLabel: `${formatExactMoney(0, currencySymbol)} Free`,
      openingBidLabel: null,
      walkAwayLabel: null,
      basisNote:
        'Unattached free agent — no transfer fee required (confirm signing-on fee & agent fee in-game).',
      instalmentTip: null,
      sellOnTip: null,
      u24TribunalWarning: null,
      fifaMinorWarning,
    };
  }

  if (isPreContractEligible) {
    return {
      estimatedAskingLow: 0,
      estimatedAskingHigh: 0,
      openingBid: 0,
      walkAwayCap: 0,
      askingRangeLabel: `${formatExactMoney(0, currencySymbol)} Pre-Contract (${effectiveExpiryMonths}m left)`,
      openingBidLabel: null,
      walkAwayLabel: null,
      basisNote: u24TribunalWarning
        ? `Contract expiring within ${preContractWindowMonths === 1 ? '1 month' : '6 months'} — domestic England U24 compensation may apply.`
        : isEnglandDomestic
          ? 'Contract expiring within 1 month — eligible for domestic England pre-contract approach without a transfer fee.'
          : 'Contract expiring within 6 months — eligible for pre-contract approach without a transfer fee.',
      instalmentTip: null,
      sellOnTip: null,
      u24TribunalWarning,
      fifaMinorWarning,
    };
  }

  if (target.transferValueState === 'capped') {
    return {
      estimatedAskingLow: null,
      estimatedAskingHigh: null,
      openingBid: null,
      walkAwayCap: null,
      askingRangeLabel: 'Not For Sale',
      openingBidLabel: null,
      walkAwayLabel: null,
      basisNote: `${target.currentClub || 'Selling club'} valuation is capped (Not For Sale) — wait for contract wind-down or transfer listing.`,
      instalmentTip: null,
      sellOnTip: null,
      u24TribunalWarning: null,
      fifaMinorWarning,
    };
  }

  const minReleaseClause = (target.contractDetails?.releaseClauses || [])
    .filter(
      (rc) =>
        typeof rc.amount === 'number' &&
        Number.isFinite(rc.amount) &&
        rc.amount > 0 &&
        /minimum|release|relegation/i.test(rc.type || ''),
    )
    .map((rc) => rc.amount)
    .sort((a, b) => a - b)[0];

  const rawTransferVal = readValidTransferValue(target, { requirePositive: true });

  const baseVal = rawTransferVal ?? minReleaseClause ?? null;
  if (baseVal === null || baseVal <= 0) {
    return {
      estimatedAskingLow: null,
      estimatedAskingHigh: null,
      openingBid: null,
      walkAwayCap: null,
      askingRangeLabel: null,
      openingBidLabel: null,
      walkAwayLabel: null,
      basisNote:
        'Deterministic estimate unavailable (no transfer valuation or release clause decoded).',
      instalmentTip: null,
      sellOnTip: null,
      u24TribunalWarning: null,
      fifaMinorWarning,
    };
  }

  let contractLow = 0.95;
  let contractHigh = 1.1;
  let contractNote = 'contract length unknown';
  if (effectiveExpiryMonths !== null) {
    if (effectiveExpiryMonths <= 12) {
      contractLow = 0.78;
      contractHigh = 0.92;
      contractNote = `expiring in ${effectiveExpiryMonths}m (buyer leverage)`;
    } else if (effectiveExpiryMonths <= 24) {
      contractLow = 0.95;
      contractHigh = 1.1;
      contractNote = `${effectiveExpiryMonths}m contract`;
    } else if (effectiveExpiryMonths <= 36) {
      contractLow = 1.05;
      contractHigh = 1.22;
      contractNote = `${effectiveExpiryMonths}m contract`;
    } else {
      contractLow = 1.15;
      contractHigh = 1.35;
      contractNote = `long ${effectiveExpiryMonths}m contract`;
    }
  }

  const { multiplier: statusMult, label: statusLabel } = getSquadStatusBidMultiplier(
    target.squadStatus,
  );

  let estLow = roundBidAmount(baseVal * contractLow * statusMult);
  let estHigh = roundBidAmount(baseVal * contractHigh * statusMult);
  if (estLow <= 0) estLow = baseVal;
  if (estHigh < estLow) estHigh = estLow;

  let clauseCapped = false;
  if (minReleaseClause && minReleaseClause > 0) {
    if (estHigh >= minReleaseClause) {
      estHigh = minReleaseClause;
      clauseCapped = true;
    }
    if (estLow > minReleaseClause) {
      estLow = minReleaseClause;
      clauseCapped = true;
    }
  }

  let openingBid = roundBidAmount(estLow * 0.88);
  if (openingBid <= 0) openingBid = estLow;
  if (minReleaseClause && openingBid > minReleaseClause) {
    openingBid = minReleaseClause;
  }

  let walkAwayCap = roundBidAmount(estHigh * 1.08);
  if (walkAwayCap < estHigh) walkAwayCap = estHigh;
  if (minReleaseClause && walkAwayCap > minReleaseClause) {
    walkAwayCap = minReleaseClause;
  }

  const askingRangeLabel =
    estLow === estHigh
      ? `Est. ${formatClubMoney(estLow, currencySymbol)}`
      : `Est. ${formatClubMoney(estLow, currencySymbol)}–${formatClubMoney(estHigh, currencySymbol)}`;
  const openingBidLabel = formatClubMoney(openingBid, currencySymbol);
  const walkAwayLabel = formatClubMoney(walkAwayCap, currencySymbol);

  const upfront = roundBidAmount(openingBid * 0.5);
  const perYear = roundBidAmount((openingBid - upfront) / 3);
  const instalmentTip =
    openingBid >= 50_000
      ? `3-year instalment split: ${formatClubMoney(upfront, currencySymbol)} upfront + 3×${formatClubMoney(perYear, currencySymbol)}/yr to protect immediate transfer cash.`
      : null;

  const cashTight =
    options.isInDebt === true ||
    (typeof options.availableTransferCash === 'number' &&
      Number.isFinite(options.availableTransferCash) &&
      estHigh > options.availableTransferCash * 0.75);
  const sellOnTip =
    cashTight && openingBid >= 25_000
      ? 'Cash is tight: offer 10–15% profit from next sale to trim upfront fee by ~10–15% (avoid >20% on U23 high-resale targets).'
      : null;

  const basisParts = [
    clauseCapped && minReleaseClause
      ? `capped by ${formatClubMoney(minReleaseClause, currencySymbol)} release clause`
      : contractNote,
    statusLabel ? `${statusLabel} status` : null,
  ].filter(Boolean);

  return {
    estimatedAskingLow: estLow,
    estimatedAskingHigh: estHigh,
    openingBid,
    walkAwayCap,
    askingRangeLabel,
    openingBidLabel,
    walkAwayLabel,
    basisNote: `Deterministic estimate (${basisParts.join(', ')}) — not a guaranteed AI acceptance price.`,
    instalmentTip,
    sellOnTip,
    u24TribunalWarning,
    fifaMinorWarning,
  };
}

export function evaluateSigningWillingness(
  target: RecruitmentTarget,
  managedClubReputation?: number | null,
): ShortlistWillingnessEvaluation {
  const ourRep =
    typeof managedClubReputation === 'number' &&
    Number.isFinite(managedClubReputation) &&
    managedClubReputation > 0
      ? managedClubReputation
      : null;

  const playerRep =
    typeof target.playerReputation === 'number' &&
    Number.isFinite(target.playerReputation) &&
    target.playerReputation > 0
      ? target.playerReputation
      : null;

  const clubRep =
    !target.isFreeAgent &&
    typeof target.clubReputation === 'number' &&
    Number.isFinite(target.clubReputation) &&
    target.clubReputation > 0
      ? target.clubReputation
      : null;

  if (ourRep === null || (playerRep === null && clubRep === null)) {
    return {
      verdict: 'Unknown',
      repDelta: null,
      reasons: ['Reputation data unavailable — re-sync save for Rep vs You check.'],
    };
  }

  const clubGap = clubRep !== null ? clubRep - ourRep : null;
  const playerGap = playerRep !== null ? playerRep - ourRep : null;
  const repDelta =
    clubGap !== null && playerGap !== null
      ? Math.max(clubGap, playerGap)
      : (clubGap ?? playerGap ?? 0);

  const statusLower = (target.squadStatus || '').toLowerCase();
  const isSurplusOrFringe =
    statusLower.includes('surplus') ||
    statusLower.includes('fringe') ||
    statusLower.includes('emergency') ||
    statusLower.includes('backup');
  const isKeyStarter =
    statusLower.includes('star') ||
    statusLower.includes('important') ||
    statusLower.includes('first choice') ||
    statusLower.includes('first-choice');
  const effectiveExpiryMonths = resolveTargetContractExpiryMonths(target);
  const expiringSoon =
    !target.isFreeAgent && effectiveExpiryMonths !== null && effectiveExpiryMonths <= 6;

  const reasons: string[] = [];
  if (clubGap !== null) {
    reasons.push(
      clubGap > 0
        ? `Selling club rep is +${clubGap.toLocaleString()} above yours (${clubRep?.toLocaleString()} vs ${ourRep.toLocaleString()}).`
        : `Your club matches or exceeds selling club stature (${ourRep.toLocaleString()} vs ${clubRep?.toLocaleString()}).`,
    );
  }
  if (playerGap !== null && (clubGap === null || Math.abs(playerGap - clubGap) >= 300)) {
    reasons.push(
      playerGap > 0
        ? `Player rep is +${playerGap.toLocaleString()} above your club (${playerRep?.toLocaleString()} vs ${ourRep.toLocaleString()}).`
        : `Player rep (${playerRep?.toLocaleString()}) fits within your club's pull (${ourRep.toLocaleString()}).`,
    );
  }
  if (target.squadStatus) {
    reasons.push(`Current role: ${target.squadStatus}.`);
  }
  if (target.isFreeAgent) {
    reasons.push('Unattached free agent — higher openness to offers.');
  } else if (expiringSoon && effectiveExpiryMonths !== null) {
    reasons.push(`Contract expiring in ${effectiveExpiryMonths}m increases willingness to listen.`);
  }

  let verdict: SigningWillingnessVerdict;
  if (repDelta >= 1500) {
    if ((target.isFreeAgent || isSurplusOrFringe) && (playerGap === null || playerGap < 1500)) {
      verdict = 'Possible';
    } else {
      verdict = 'Unlikely';
      reasons.unshift('Decisive step-down (≥1,500 rep gap) — likely to reject talks.');
    }
  } else if (repDelta >= 500) {
    if (isKeyStarter && clubGap !== null && clubGap >= 1000 && !expiringSoon) {
      verdict = 'Unlikely';
      reasons.unshift('Key starter at a notably bigger club (≥1,000 rep gap).');
    } else if (target.isFreeAgent && (playerGap ?? 0) < 900) {
      verdict = 'Likely';
    } else {
      verdict = 'Possible';
      reasons.unshift('Minor reputation step-down (500–1,499 gap) — achievable with strong terms.');
    }
  } else {
    verdict = 'Likely';
  }

  return {
    verdict,
    repDelta,
    reasons,
  };
}

const MAX_BID_REALISM_CACHE_ENTRIES = 4;

interface BidRealismItemCacheEntry {
  readonly contextKey: string;
  readonly value: ShortlistTargetAdvice;
}

interface BidRealismSummaryCacheEntry {
  readonly contextKey: string;
  readonly value: ShortlistAuditSummary;
}

const BID_REALISM_ITEM_CACHE = new WeakMap<ShortlistTargetAdvice, BidRealismItemCacheEntry[]>();
const BID_REALISM_SUMMARY_CACHE = new WeakMap<
  ShortlistAuditSummary,
  BidRealismSummaryCacheEntry[]
>();

function getCachedBidRealismEntry<K extends object, V>(
  cache: WeakMap<K, Array<{ readonly contextKey: string; readonly value: V }>>,
  key: K,
  contextKey: string,
): V | undefined {
  const entries = cache.get(key);
  if (!entries) return undefined;
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].contextKey === contextKey) return entries[i].value;
  }
  return undefined;
}

function setCachedBidRealismEntry<K extends object, V>(
  cache: WeakMap<K, Array<{ readonly contextKey: string; readonly value: V }>>,
  key: K,
  contextKey: string,
  value: V,
): void {
  let entries = cache.get(key);
  if (!entries) {
    entries = [];
    cache.set(key, entries);
  } else if (entries.length >= MAX_BID_REALISM_CACHE_ENTRIES) {
    entries.shift();
  }
  entries.push({ contextKey, value });
}

export function attachBidRealismToShortlistAudit(
  summary: ShortlistAuditSummary,
  options: {
    audit: SquadTransferAuditSummary;
    transferBudgetRemaining?: number | null;
    pendingBidsTransferBudgetRemaining?: number | null;
    managedClubReputation?: number | null;
    managedClubCountry?: string | null;
    gameDateIso?: string | null;
  },
): ShortlistAuditSummary {
  if (summary.items.length === 0) return summary;

  const {
    audit,
    transferBudgetRemaining = null,
    pendingBidsTransferBudgetRemaining = null,
    managedClubReputation = null,
    managedClubCountry = null,
    gameDateIso = null,
  } = options;
  const currencySymbol =
    resolveCurrencySymbol(audit.clubProfile.balanceLabel, audit.clubProfile.wageComplianceLabel) ??
    DEFAULT_CURRENCY_SYMBOL;
  const availableTransferCash =
    typeof transferBudgetRemaining === 'number' && Number.isFinite(transferBudgetRemaining)
      ? Math.max(0, transferBudgetRemaining)
      : audit.clubProfile.isInDebt
        ? 0
        : Math.max(0, Math.round((audit.clubProfile.balanceNum ?? 0) * 0.25));
  const pendingCashAfterBids =
    typeof pendingBidsTransferBudgetRemaining === 'number' &&
    Number.isFinite(pendingBidsTransferBudgetRemaining)
      ? Math.max(0, pendingBidsTransferBudgetRemaining)
      : null;

  const contextKey = `${currencySymbol}|${availableTransferCash}|${pendingCashAfterBids ?? ''}|${audit.clubProfile.isInDebt ? 1 : 0}|${managedClubReputation ?? ''}|${managedClubCountry ?? ''}|${gameDateIso ?? ''}`;
  const cachedSummary = getCachedBidRealismEntry(BID_REALISM_SUMMARY_CACHE, summary, contextKey);
  if (cachedSummary) {
    return cachedSummary;
  }

  const enrichedMap = new Map<ShortlistTargetAdvice, ShortlistTargetAdvice>();
  const items = summary.items.map((item) => {
    const cachedItem = getCachedBidRealismEntry(BID_REALISM_ITEM_CACHE, item, contextKey);
    if (cachedItem) {
      enrichedMap.set(item, cachedItem);
      return cachedItem;
    }

    const effectiveTransferCash =
      pendingCashAfterBids !== null
        ? Math.min(availableTransferCash, pendingCashAfterBids)
        : availableTransferCash;
    const bidEstimate = estimateTargetBid(item.target, {
      currencySymbol,
      availableTransferCash: effectiveTransferCash,
      isInDebt: audit.clubProfile.isInDebt,
      managedClubCountry,
      gameDateIso,
    });
    const willingness = evaluateSigningWillingness(item.target, managedClubReputation);

    let feeLabel = item.budget.feeLabel;
    if (item.budget.dealRoute === 'loan_option' && bidEstimate.askingRangeLabel) {
      feeLabel = `Loan Enquiry · 1-Yr Cover (${bidEstimate.askingRangeLabel} · terms unverified)`;
    } else if (
      item.budget.dealRoute === 'cash_fee' &&
      !feeLabel.startsWith('Clause ') &&
      bidEstimate.askingRangeLabel
    ) {
      feeLabel = bidEstimate.askingRangeLabel;
    }

    let dealStructureAdvice = item.dealStructureAdvice;
    if (item.budget.passesBudgetGate) {
      if (item.budget.dealRoute === 'pre_contract' && bidEstimate.u24TribunalWarning) {
        dealStructureAdvice = bidEstimate.u24TribunalWarning;
      } else if (
        item.budget.dealRoute === 'cash_fee' &&
        bidEstimate.openingBidLabel &&
        bidEstimate.walkAwayLabel
      ) {
        const leverageBits = [bidEstimate.instalmentTip, bidEstimate.sellOnTip].filter(Boolean);
        dealStructureAdvice = `Est. opening bid ${bidEstimate.openingBidLabel}, walk-away cap ${bidEstimate.walkAwayLabel}.${leverageBits.length > 0 ? ` ${leverageBits[0]}` : ''}`;
      }
      if (
        item.budget.dealRoute === 'cash_fee' &&
        pendingCashAfterBids !== null &&
        typeof bidEstimate.openingBid === 'number' &&
        bidEstimate.openingBid > pendingCashAfterBids
      ) {
        dealStructureAdvice = `${dealStructureAdvice} Warning: open pending bids leave ${formatClubMoney(pendingCashAfterBids, currencySymbol)} remaining if they complete.`;
      }
    }

    const enriched: ShortlistTargetAdvice = {
      ...item,
      budget: feeLabel === item.budget.feeLabel ? item.budget : { ...item.budget, feeLabel },
      bidEstimate,
      willingness,
      dealStructureAdvice,
    };
    setCachedBidRealismEntry(BID_REALISM_ITEM_CACHE, item, contextKey, enriched);
    enrichedMap.set(item, enriched);
    return enriched;
  });

  const remap = (list: ShortlistTargetAdvice[]): ShortlistTargetAdvice[] =>
    list.map((item) => enrichedMap.get(item) ?? item);

  const bySquadPlayerId: Record<string, ShortlistTargetAdvice[]> = {};
  for (const [playerId, list] of Object.entries(summary.bySquadPlayerId)) {
    bySquadPlayerId[playerId] = remap(list);
  }

  const byBucketCode = {} as Record<PositionBucketCode, ShortlistTargetAdvice[]>;
  for (const [bucket, list] of Object.entries(summary.byBucketCode) as Array<
    [PositionBucketCode, ShortlistTargetAdvice[]]
  >) {
    byBucketCode[bucket] = remap(list);
  }

  const enrichedSummary: ShortlistAuditSummary = {
    ...summary,
    items,
    directUpgrades: remap(summary.directUpgrades),
    gapFillersNow: remap(summary.gapFillersNow),
    cheaperBackups: remap(summary.cheaperBackups),
    futureSuccessors: remap(summary.futureSuccessors),
    budgetBlocked: remap(summary.budgetBlocked),
    belowLevel: remap(summary.belowLevel),
    bySquadPlayerId,
    byBucketCode,
    loanViableTargets: remap(summary.loanViableTargets),
  };
  setCachedBidRealismEntry(BID_REALISM_SUMMARY_CACHE, summary, contextKey, enrichedSummary);
  return enrichedSummary;
}
