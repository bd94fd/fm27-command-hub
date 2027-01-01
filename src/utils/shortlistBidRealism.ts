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
  formatCompactAnnualMoney,
  formatExactMoney,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import {
  evaluateTargetEligibility,
  prepareFifaEligibilityContext,
  type PreparedFifaEligibilityContext,
} from './fifaEligibility';
import {
  getPreContractWindowMonths,
  isEnglandDomesticTransfer,
  resolveTargetContractExpiryMonths,
} from './contractExpiryHelper';
import type {
  ShortlistAuditSummary,
  ShortlistBudgetEvaluation,
  ShortlistRecommendationTier,
  ShortlistTargetAdvice,
} from './shortlistAdviceEngine';
import type { PositionBucketCode, SquadTransferAuditSummary } from './transferAudit';
import { readValidTransferValue } from './valuationGuards';

export type SigningWillingnessVerdict = 'Likely' | 'Possible' | 'Unlikely' | 'Unknown';

export type LoanRealismVerdict = 'Realistic' | 'Stretch' | 'Unavailable';

export type LoanPromiseTier = 'Regular Starter' | 'Squad Player' | 'Impact Sub / Backup';

export type OfferedSquadRole = 'Starter' | 'Rotation' | 'Backup';

export interface ShortlistLoanRealismEvaluation {
  verdict: LoanRealismVerdict;
  parentClubStatus: string | null;
  demandedPromise: LoanPromiseTier | null;
  offeredRole: OfferedSquadRole;
  starterFloor: number;
  rotationFloor: number;
  promiseSummary: string;
  badgeLabel: string;
  reasons: string[];
}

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
    preparedEligibility?: PreparedFifaEligibilityContext;
  } = {},
): ShortlistBidEstimate {
  const currencySymbol = options.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const eligibility = evaluateTargetEligibility(
    target,
    options.preparedEligibility ?? {
      managedClubCountry: options.managedClubCountry ?? null,
      gameDateIso: options.gameDateIso ?? null,
    },
  );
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
      ? `3-year instalment split: ${formatClubMoney(upfront, currencySymbol)} upfront + 3×${formatCompactAnnualMoney(perYear, currencySymbol)} to protect immediate transfer cash.`
      : null;

  const cashTight =
    options.isInDebt === true ||
    (typeof options.availableTransferCash === 'number' &&
      Number.isFinite(options.availableTransferCash) &&
      estHigh > options.availableTransferCash * 0.75);
  const sellOnTip = cashTight && openingBid >= 25_000 ? CASH_TIGHT_SELL_ON_TIP : null;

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

function isUnavailableParentClubStatus(statusLower: string): boolean {
  return (
    /\bstar\b/.test(statusLower) ||
    statusLower.includes('important') ||
    statusLower.includes('regular') ||
    statusLower.includes('first choice') ||
    statusLower.includes('first-choice')
  );
}

function resolveDemandedLoanPromise(statusLower: string, age: number | null): LoanPromiseTier {
  if (statusLower.includes('squad')) {
    return 'Regular Starter';
  }
  if (statusLower.includes('impact')) {
    return 'Squad Player';
  }
  if (
    statusLower.includes('surplus') ||
    statusLower.includes('not needed') ||
    statusLower.includes('emergency') ||
    statusLower.includes('backup')
  ) {
    return 'Impact Sub / Backup';
  }
  if (
    statusLower.includes('fringe') ||
    statusLower.includes('prospect') ||
    statusLower.includes('youngster') ||
    statusLower.includes('youth') ||
    statusLower.includes('reserve')
  ) {
    return age !== null && age <= 21 ? 'Squad Player' : 'Impact Sub / Backup';
  }
  return age !== null && age <= 21 ? 'Squad Player' : 'Impact Sub / Backup';
}

function promiseTierRank(tier: LoanPromiseTier): number {
  if (tier === 'Regular Starter') return 3;
  if (tier === 'Squad Player') return 2;
  return 1;
}

function offeredRoleRank(role: OfferedSquadRole): number {
  if (role === 'Starter') return 3;
  if (role === 'Rotation') return 2;
  return 1;
}

export function isShortlistLoanCandidate(
  input:
    | Pick<ShortlistTargetAdvice, 'target' | 'budget'>
    | Pick<RecruitmentTarget, 'isFreeAgent' | 'isLoanCandidate' | 'transferValueState'>,
): boolean {
  const target = 'target' in input ? input.target : input;
  const dealRoute = 'budget' in input ? input.budget.dealRoute : undefined;
  if (target.isFreeAgent || dealRoute === 'free_agent') return false;
  if (dealRoute === 'not_for_sale' || target.transferValueState === 'capped') return false;
  return Boolean(target.isLoanCandidate) || dealRoute === 'loan_option';
}

export function evaluateLoanTermsRealism(
  item: Pick<
    ShortlistTargetAdvice,
    | 'target'
    | 'syntheticPlayer'
    | 'ipRoleFitPct'
    | 'oopRoleFitPct'
    | 'footballDelta'
    | 'targetIncumbent'
  > & {
    budget?: Pick<ShortlistTargetAdvice['budget'], 'dealRoute'>;
  },
  tierBenchmarks: Pick<
    SquadTransferAuditSummary['tierBenchmarks'],
    'firstTeamStarterFloor' | 'firstTeamRotationFloor'
  >,
): ShortlistLoanRealismEvaluation | null {
  if (item.target.isFreeAgent || item.budget?.dealRoute === 'free_agent') {
    return null;
  }

  const starterFloor = Number.isFinite(tierBenchmarks.firstTeamStarterFloor)
    ? tierBenchmarks.firstTeamStarterFloor
    : 3.0;
  const rotationFloor = Number.isFinite(tierBenchmarks.firstTeamRotationFloor)
    ? tierBenchmarks.firstTeamRotationFloor
    : Math.max(2.5, Number((starterFloor - 0.5).toFixed(1)));

  const ability = Number.isFinite(item.syntheticPlayer.ability) ? item.syntheticPlayer.ability : 0;
  const bestRoleFit = Math.max(
    Number.isFinite(item.ipRoleFitPct) ? item.ipRoleFitPct : 0,
    Number.isFinite(item.oopRoleFitPct) ? item.oopRoleFitPct : 0,
  );
  const beatsIncumbent =
    item.targetIncumbent !== null && item.footballDelta !== null && item.footballDelta >= 2;
  const matchesIncumbent =
    item.targetIncumbent !== null && item.footballDelta !== null && item.footballDelta >= -3;

  let offeredRole: OfferedSquadRole;
  if (
    (ability >= starterFloor &&
      (beatsIncumbent || item.targetIncumbent === null || bestRoleFit >= 75)) ||
    (beatsIncumbent && ability >= rotationFloor && bestRoleFit >= 72)
  ) {
    offeredRole = 'Starter';
  } else if (
    ability >= rotationFloor ||
    (bestRoleFit >= 70 && (matchesIncumbent || item.targetIncumbent === null))
  ) {
    offeredRole = 'Rotation';
  } else {
    offeredRole = 'Backup';
  }

  const rawStatus =
    typeof item.target.squadStatus === 'string' ? item.target.squadStatus.trim() : '';
  const parentClubStatus = rawStatus.length > 0 ? rawStatus : null;
  const age =
    typeof item.target.age === 'number' && Number.isFinite(item.target.age) && item.target.age > 0
      ? item.target.age
      : null;

  if (!item.target.isFreeAgent && parentClubStatus) {
    const statusLower = parentClubStatus.toLowerCase();
    if (isUnavailableParentClubStatus(statusLower)) {
      return {
        verdict: 'Unavailable',
        parentClubStatus,
        demandedPromise: null,
        offeredRole,
        starterFloor,
        rotationFloor,
        promiseSummary: `Unavailable · Parent club counts on ${parentClubStatus}`,
        badgeLabel: 'Loan: Unavailable',
        reasons: [
          `Parent club counts on player (${parentClubStatus}) — unlikely to sanction a loan.`,
          `Your squad could offer ${offeredRole} (${ability.toFixed(1)}★ vs ${starterFloor.toFixed(1)}★ starter / ${rotationFloor.toFixed(1)}★ rotation floor).`,
        ],
      };
    }

    const demandedPromise = resolveDemandedLoanPromise(statusLower, age);
    const gap = promiseTierRank(demandedPromise) - offeredRoleRank(offeredRole);
    const floorContext =
      offeredRole === 'Starter'
        ? `meets ${starterFloor.toFixed(1)}★ starter floor`
        : offeredRole === 'Rotation'
          ? `meets ${rotationFloor.toFixed(1)}★ rotation floor`
          : `below ${rotationFloor.toFixed(1)}★ rotation floor`;

    if (gap <= 0) {
      return {
        verdict: 'Realistic',
        parentClubStatus,
        demandedPromise,
        offeredRole,
        starterFloor,
        rotationFloor,
        promiseSummary: `Demands ${demandedPromise} · Offer ${offeredRole}`,
        badgeLabel: `Loan: Realistic · ${offeredRole}`,
        reasons: [
          `Parent club role (${parentClubStatus}) points to a ${demandedPromise} loan promise.`,
          `Your squad can offer ${offeredRole} (${ability.toFixed(1)}★, ${bestRoleFit}% role fit — ${floorContext}), meeting their expectation.`,
        ],
      };
    }

    if (gap === 1) {
      return {
        verdict: 'Stretch',
        parentClubStatus,
        demandedPromise,
        offeredRole,
        starterFloor,
        rotationFloor,
        promiseSummary: `Stretch · Demands ${demandedPromise}, offer ${offeredRole}`,
        badgeLabel: `Loan: Stretch · ${offeredRole}`,
        reasons: [
          `Parent club role (${parentClubStatus}) typically demands a ${demandedPromise} promise.`,
          `Your squad realistically offers ${offeredRole} (${ability.toFixed(1)}★, ${bestRoleFit}% role fit — ${floorContext}), one tier below their demand.`,
        ],
      };
    }

    return {
      verdict: 'Unavailable',
      parentClubStatus,
      demandedPromise,
      offeredRole,
      starterFloor,
      rotationFloor,
      promiseSummary: `Unavailable · Demands ${demandedPromise}, offer ${offeredRole}`,
      badgeLabel: 'Loan: Unavailable',
      reasons: [
        `Parent club role (${parentClubStatus}) demands a ${demandedPromise} promise, which is too high for a ${offeredRole} role.`,
        `Current visible profile (${ability.toFixed(1)}★, ${bestRoleFit}% role fit) sits below your ${rotationFloor.toFixed(1)}★ rotation floor.`,
      ],
    };
  }

  const fallbackPromise: LoanPromiseTier =
    age !== null && age <= 21 ? 'Squad Player' : 'Impact Sub / Backup';
  return {
    verdict: 'Stretch',
    parentClubStatus: null,
    demandedPromise: fallbackPromise,
    offeredRole,
    starterFloor,
    rotationFloor,
    promiseSummary: `Status unverified · Offer ${offeredRole}`,
    badgeLabel: `Loan: Stretch · ${offeredRole}`,
    reasons: [
      'Parent-club squad status is missing/unverified — confirm loan availability and playing-time promise in FM27.',
      `Your squad can realistically offer ${offeredRole} (${ability.toFixed(1)}★ vs ${starterFloor.toFixed(1)}★ starter / ${rotationFloor.toFixed(1)}★ rotation floor; ${bestRoleFit}% role fit).`,
    ],
  };
}

const MAX_BID_REALISM_CACHE_ENTRIES = 4;

interface BidRealismCacheEntry<V> {
  readonly contextKey: string;
  readonly value: V;
}

interface StaticBidPair {
  readonly bidCashTight: ShortlistBidEstimate;
  readonly bidCashRelaxed: ShortlistBidEstimate;
}

const STATIC_BID_BASE_CACHE = new WeakMap<
  RecruitmentTarget,
  BidRealismCacheEntry<StaticBidPair>[]
>();
const STATIC_WILLINGNESS_CACHE = new WeakMap<
  RecruitmentTarget,
  BidRealismCacheEntry<ShortlistWillingnessEvaluation>[]
>();
const BID_REALISM_ITEM_CACHE = new WeakMap<
  ShortlistTargetAdvice,
  BidRealismCacheEntry<ShortlistTargetAdvice>[]
>();
const BID_REALISM_SUMMARY_CACHE = new WeakMap<
  ShortlistAuditSummary,
  BidRealismCacheEntry<ShortlistAuditSummary>[]
>();

function getCachedBidRealismEntry<K extends object, V>(
  cache: WeakMap<K, BidRealismCacheEntry<V>[]>,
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
  cache: WeakMap<K, BidRealismCacheEntry<V>[]>,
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

const CASH_TIGHT_SELL_ON_TIP =
  'Cash is tight: offer 10–15% profit from next sale to trim upfront fee by ~10–15% (avoid >20% on U23 high-resale targets).';

function getOrComputeCachedTargetBid(
  target: RecruitmentTarget,
  staticKey: string,
  options: {
    currencySymbol: CurrencySymbol;
    availableTransferCash: number;
    isInDebt: boolean;
    managedClubCountry: string | null;
    gameDateIso: string | null;
    preparedEligibility: PreparedFifaEligibilityContext;
  },
): ShortlistBidEstimate {
  let pair = getCachedBidRealismEntry(STATIC_BID_BASE_CACHE, target, staticKey);
  if (!pair) {
    const base = estimateTargetBid(target, options);
    const hasTightSellOn =
      typeof base.openingBid === 'number' &&
      base.openingBid >= 25_000 &&
      base.estimatedAskingHigh !== null;
    pair = {
      bidCashTight:
        hasTightSellOn && base.sellOnTip === null
          ? { ...base, sellOnTip: CASH_TIGHT_SELL_ON_TIP }
          : base,
      bidCashRelaxed:
        hasTightSellOn && base.sellOnTip !== null ? { ...base, sellOnTip: null } : base,
    };
    setCachedBidRealismEntry(STATIC_BID_BASE_CACHE, target, staticKey, pair);
  }
  const estHigh = pair.bidCashTight.estimatedAskingHigh;
  const cashTight =
    options.isInDebt || (estHigh !== null && estHigh > options.availableTransferCash * 0.75);
  return cashTight ? pair.bidCashTight : pair.bidCashRelaxed;
}

function getOrComputeCachedWillingness(
  target: RecruitmentTarget,
  repKey: string,
  managedClubReputation: number | null,
): ShortlistWillingnessEvaluation {
  const cached = getCachedBidRealismEntry(STATIC_WILLINGNESS_CACHE, target, repKey);
  if (cached) return cached;
  const value = evaluateSigningWillingness(target, managedClubReputation);
  setCachedBidRealismEntry(STATIC_WILLINGNESS_CACHE, target, repKey, value);
  return value;
}

const UNCOMPUTED = Symbol('uncomputed');
const BID_REALISM_SYNC_THRESHOLD = 500;
const BID_REALISM_ASYNC_SLICE_BUDGET_MS = 16;

interface BidRealismRunContext {
  readonly bk: string;
  readonly bo: {
    currencySymbol: CurrencySymbol;
    availableTransferCash: number;
    isInDebt: boolean;
    managedClubCountry: string | null;
    gameDateIso: string | null;
    preparedEligibility: PreparedFifaEligibilityContext;
  };
  readonly wk: string;
  readonly rep: number | null;
  readonly pc: number | null;
  readonly lb: {
    readonly firstTeamStarterFloor: number;
    readonly firstTeamRotationFloor: number;
  };
}

export interface AttachBidRealismOptions {
  audit: SquadTransferAuditSummary;
  transferBudgetRemaining?: number | null;
  pendingBidsTransferBudgetRemaining?: number | null;
  managedClubReputation?: number | null;
  managedClubCountry?: string | null;
  gameDateIso?: string | null;
}

export interface AttachBidRealismAsyncOptions {
  signal?: AbortSignal;
  sliceBudgetMs?: number;
}

const DELEGATED_BASE_KEYS =
  'target syntheticPlayer bucketCode exactSlot tier tierLabel badgeTone priorityScore isActionable bestIpRole bestOopRole ipRoleFitPct oopRoleFitPct dnaFitPct archetypeName archetypeScore targetIncumbent incumbentRoleLabel comparison footballDelta character matchedNeed headline howFitsNow howFitsFuture whyUpgradeOrHold'.split(
    ' ',
  ) as ReadonlyArray<
    Exclude<
      keyof ShortlistTargetAdvice,
      'bidEstimate' | 'willingness' | 'loanRealism' | 'budget' | 'dealStructureAdvice'
    >
  >;

function withBudgetFeeLabel(
  baseBudget: ShortlistBudgetEvaluation,
  feeLabel: string,
): ShortlistBudgetEvaluation {
  const cloned: ShortlistBudgetEvaluation = {
    passesBudgetGate: baseBudget.passesBudgetGate,
    dealRoute: baseBudget.dealRoute,
    estimatedFee: baseBudget.estimatedFee,
    feeLabel,
    expectedWagePw: baseBudget.expectedWagePw,
    netWeeklyWageDelta: baseBudget.netWeeklyWageDelta,
    budgetSummary: '',
    whenViableNote: null,
  };
  const descriptors: PropertyDescriptorMap = {
    budgetSummary: {
      configurable: true,
      enumerable: true,
      get: () => baseBudget.budgetSummary,
    },
    whenViableNote: {
      configurable: true,
      enumerable: true,
      get: () => baseBudget.whenViableNote,
    },
  };
  if (baseBudget.pendingBidsExhaustBudget) {
    cloned.pendingBidsExhaustBudget = true;
    descriptors.pendingBidsWarning = {
      configurable: true,
      enumerable: true,
      get: () => baseBudget.pendingBidsWarning,
    };
  }
  Object.defineProperties(cloned, descriptors);
  return cloned;
}

class LazyBidRealismAdvice {
  readonly _b: ShortlistTargetAdvice;
  private readonly _c: BidRealismRunContext;
  private readonly _f: boolean;
  private _be: ShortlistBidEstimate | typeof UNCOMPUTED = UNCOMPUTED;
  private _w: ShortlistWillingnessEvaluation | typeof UNCOMPUTED = UNCOMPUTED;
  private _lr: ShortlistLoanRealismEvaluation | undefined | typeof UNCOMPUTED;
  private _bu: ShortlistBudgetEvaluation | typeof UNCOMPUTED = UNCOMPUTED;
  private _ds: string | typeof UNCOMPUTED = UNCOMPUTED;

  constructor(base: ShortlistTargetAdvice, ctx: BidRealismRunContext) {
    this._b = base;
    this._c = ctx;
    const baseBudget = base.budget;
    const isFree = Boolean(base.target.isFreeAgent || baseBudget.dealRoute === 'free_agent');
    this._f = isFree;
    this._lr = isFree
      ? undefined
      : base.target.isLoanCandidate || baseBudget.dealRoute === 'loan_option'
        ? (evaluateLoanTermsRealism(base, ctx.lb) ?? undefined)
        : UNCOMPUTED;
  }

  get bidEstimate(): ShortlistBidEstimate {
    if (this._be === UNCOMPUTED) {
      this._be = getOrComputeCachedTargetBid(this._b.target, this._c.bk, this._c.bo);
    }
    return this._be;
  }

  get willingness(): ShortlistWillingnessEvaluation {
    if (this._w === UNCOMPUTED) {
      this._w = getOrComputeCachedWillingness(this._b.target, this._c.wk, this._c.rep);
    }
    return this._w;
  }

  get loanRealism(): ShortlistLoanRealismEvaluation | undefined {
    if (this._lr === UNCOMPUTED) {
      this._lr = evaluateLoanTermsRealism(this._b, this._c.lb) ?? undefined;
    }
    return this._lr;
  }

  get budget(): ShortlistBudgetEvaluation {
    if (this._bu === UNCOMPUTED) {
      const baseBudget = this._b.budget;
      let feeLabel = baseBudget.feeLabel;
      if (baseBudget.dealRoute === 'loan_option') {
        const loanRealism = this._f ? undefined : this.loanRealism;
        if (loanRealism) {
          const range = this.bidEstimate.askingRangeLabel;
          feeLabel = `Loan Enquiry · 1-Yr Cover (${range ? `${range} · ` : ''}${loanRealism.promiseSummary})`;
        }
      } else if (baseBudget.dealRoute === 'cash_fee' && !feeLabel.startsWith('Clause ')) {
        feeLabel = this.bidEstimate.askingRangeLabel || feeLabel;
      }
      this._bu =
        feeLabel === baseBudget.feeLabel ? baseBudget : withBudgetFeeLabel(baseBudget, feeLabel);
    }
    return this._bu;
  }

  get dealStructureAdvice(): string {
    if (this._ds === UNCOMPUTED) {
      const baseBudget = this._b.budget;
      let advice = this._b.dealStructureAdvice;
      if (
        baseBudget.passesBudgetGate &&
        (baseBudget.dealRoute === 'pre_contract' || baseBudget.dealRoute === 'cash_fee')
      ) {
        const bidEstimate = this.bidEstimate;
        if (baseBudget.dealRoute === 'pre_contract' && bidEstimate.u24TribunalWarning) {
          advice = bidEstimate.u24TribunalWarning;
        } else if (
          baseBudget.dealRoute === 'cash_fee' &&
          bidEstimate.openingBidLabel &&
          bidEstimate.walkAwayLabel
        ) {
          const leverage = bidEstimate.instalmentTip || bidEstimate.sellOnTip;
          advice = `Est. opening bid ${bidEstimate.openingBidLabel}, walk-away cap ${bidEstimate.walkAwayLabel}.${leverage ? ` ${leverage}` : ''}`;
        }
        if (
          baseBudget.dealRoute === 'cash_fee' &&
          this._c.pc !== null &&
          typeof bidEstimate.openingBid === 'number' &&
          bidEstimate.openingBid > this._c.pc
        ) {
          advice = `${advice} Warning: open pending bids leave ${formatClubMoney(this._c.pc, this._c.bo.currencySymbol)} remaining if they complete.`;
        }
      }
      this._ds = advice;
    }
    return this._ds;
  }

  toJSON(): ShortlistTargetAdvice {
    const out: ShortlistTargetAdvice = {
      ...this._b,
      comparison: this._b.comparison,
      headline: this._b.headline,
      howFitsNow: this._b.howFitsNow,
      howFitsFuture: this._b.howFitsFuture,
      whyUpgradeOrHold: this._b.whyUpgradeOrHold,
      budget: this.budget,
      bidEstimate: this.bidEstimate,
      willingness: this.willingness,
      dealStructureAdvice: this.dealStructureAdvice,
    };
    const loanRealism = this.loanRealism;
    if (loanRealism !== undefined) {
      out.loanRealism = loanRealism;
    } else {
      delete out.loanRealism;
    }
    return out;
  }
}

for (const key of DELEGATED_BASE_KEYS) {
  Object.defineProperty(LazyBidRealismAdvice.prototype, key, {
    enumerable: true,
    configurable: true,
    get(this: LazyBidRealismAdvice) {
      return this._b[key];
    },
  });
}

function createLazyBidRealismAdvice(
  item: ShortlistTargetAdvice,
  ctx: BidRealismRunContext,
): ShortlistTargetAdvice {
  return new LazyBidRealismAdvice(item, ctx) as unknown as ShortlistTargetAdvice;
}

function createBidRealismRunContext(options: AttachBidRealismOptions): {
  contextKey: string;
  runContext: BidRealismRunContext;
} {
  const {
    audit,
    transferBudgetRemaining = null,
    pendingBidsTransferBudgetRemaining = null,
    managedClubReputation = null,
    managedClubCountry = null,
    gameDateIso = null,
  } = options;
  const currencySymbol =
    audit.clubProfile.currencySymbol ??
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

  const loanBenchmarks = {
    firstTeamStarterFloor: audit.tierBenchmarks?.firstTeamStarterFloor ?? 3.0,
    firstTeamRotationFloor: audit.tierBenchmarks?.firstTeamRotationFloor ?? 2.5,
  };

  const contextKey = `${currencySymbol}|${availableTransferCash}|${pendingCashAfterBids ?? ''}|${audit.clubProfile.isInDebt ? 1 : 0}|${managedClubReputation ?? ''}|${managedClubCountry ?? ''}|${gameDateIso ?? ''}|${loanBenchmarks.firstTeamStarterFloor}|${loanBenchmarks.firstTeamRotationFloor}`;

  const preparedEligibility = prepareFifaEligibilityContext({
    managedClubCountry,
    gameDateIso,
  });
  const effectiveTransferCash =
    pendingCashAfterBids !== null
      ? Math.min(availableTransferCash, pendingCashAfterBids)
      : availableTransferCash;
  const runContext: BidRealismRunContext = {
    bk: `${currencySymbol}|${managedClubCountry ?? ''}|${gameDateIso ?? ''}`,
    bo: {
      currencySymbol,
      availableTransferCash: effectiveTransferCash,
      isInDebt: audit.clubProfile.isInDebt,
      managedClubCountry,
      gameDateIso,
      preparedEligibility,
    },
    wk: `${managedClubReputation ?? ''}`,
    rep: managedClubReputation,
    pc: pendingCashAfterBids,
    lb: loanBenchmarks,
  };

  return { contextKey, runContext };
}

function prepareBidRealismRun(
  summary: ShortlistAuditSummary,
  options: AttachBidRealismOptions,
):
  | { cachedSummary: ShortlistAuditSummary }
  | { cachedSummary: null; contextKey: string; runContext: BidRealismRunContext } {
  const { contextKey, runContext } = createBidRealismRunContext(options);
  const cachedSummary = getCachedBidRealismEntry(BID_REALISM_SUMMARY_CACHE, summary, contextKey);
  if (cachedSummary) {
    return { cachedSummary };
  }
  return { cachedSummary: null, contextKey, runContext };
}

function finalizeEnrichedShortlistSummary(
  summary: ShortlistAuditSummary,
  contextKey: string,
  items: ShortlistTargetAdvice[],
  enrichedMap: Map<ShortlistTargetAdvice, ShortlistTargetAdvice>,
): ShortlistAuditSummary {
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

function getOrCreateEnrichedAdvice(
  item: ShortlistTargetAdvice,
  contextKey: string,
  runContext: BidRealismRunContext,
): ShortlistTargetAdvice {
  let enriched = getCachedBidRealismEntry(BID_REALISM_ITEM_CACHE, item, contextKey);
  if (!enriched) {
    enriched = createLazyBidRealismAdvice(item, runContext);
    setCachedBidRealismEntry(BID_REALISM_ITEM_CACHE, item, contextKey, enriched);
  }
  return enriched;
}

export function attachBidRealismToShortlistAudit(
  summary: ShortlistAuditSummary,
  options: AttachBidRealismOptions,
): ShortlistAuditSummary {
  if (summary.items.length === 0) return summary;

  const prep = prepareBidRealismRun(summary, options);
  if (prep.cachedSummary) return prep.cachedSummary;

  const { contextKey, runContext } = prep;
  const enrichedMap = new Map<ShortlistTargetAdvice, ShortlistTargetAdvice>();
  const items: ShortlistTargetAdvice[] = new Array(summary.items.length);

  for (let i = 0; i < summary.items.length; i++) {
    const item = summary.items[i];
    const enriched = getOrCreateEnrichedAdvice(item, contextKey, runContext);
    items[i] = enriched;
    enrichedMap.set(item, enriched);
  }

  return finalizeEnrichedShortlistSummary(summary, contextKey, items, enrichedMap);
}

/**
 * Time-sliced cancellable bid-realism enrichment (R873).
 * Uses the synchronous fast path for empty, cached, or small (<= 500) shortlists and
 * yields between 16ms macrotask slices for large cold shortlists while honoring AbortSignal.
 */
export async function attachBidRealismToShortlistAuditAsync(
  summary: ShortlistAuditSummary,
  options: AttachBidRealismOptions,
  asyncOptions: AttachBidRealismAsyncOptions = {},
): Promise<ShortlistAuditSummary | null> {
  const { signal, sliceBudgetMs = BID_REALISM_ASYNC_SLICE_BUDGET_MS } = asyncOptions;
  if (signal?.aborted) return null;
  if (summary.items.length === 0) return summary;

  const prep = prepareBidRealismRun(summary, options);
  if (prep.cachedSummary) return prep.cachedSummary;

  if (summary.items.length <= BID_REALISM_SYNC_THRESHOLD) {
    return attachBidRealismToShortlistAudit(summary, options);
  }

  const { contextKey, runContext } = prep;
  const total = summary.items.length;
  const enrichedMap = new Map<ShortlistTargetAdvice, ShortlistTargetAdvice>();
  const items: ShortlistTargetAdvice[] = new Array(total);
  const budgetMs = Math.max(4, sliceBudgetMs);
  let sliceStart = performance.now();

  for (let i = 0; i < total; i++) {
    if ((i & 15) === 0 && i > 0) {
      if (signal?.aborted) return null;
      if (performance.now() - sliceStart >= budgetMs) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (signal?.aborted) return null;
        sliceStart = performance.now();
      }
    }

    const item = summary.items[i];
    const enriched = getOrCreateEnrichedAdvice(item, contextKey, runContext);
    items[i] = enriched;
    enrichedMap.set(item, enriched);
  }

  if (signal?.aborted) return null;
  return finalizeEnrichedShortlistSummary(summary, contextKey, items, enrichedMap);
}

type ShortlistTierSummaryKey =
  | 'directUpgrades'
  | 'gapFillersNow'
  | 'cheaperBackups'
  | 'futureSuccessors'
  | 'budgetBlocked'
  | 'belowLevel';

const TIER_TO_SUMMARY_KEY: Readonly<Record<ShortlistRecommendationTier, ShortlistTierSummaryKey>> =
  {
    direct_xi_upgrade: 'directUpgrades',
    fills_gap_now: 'gapFillersNow',
    cheaper_squad_upgrade: 'cheaperBackups',
    future_succession: 'futureSuccessors',
    monitor_budget_blocked: 'budgetBlocked',
    below_squad_level: 'belowLevel',
  };

function findAdviceIndex(
  list: readonly ShortlistTargetAdvice[],
  targetItem: ShortlistTargetAdvice,
): number {
  const uid = targetItem.target.uid;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === targetItem || list[i].target.uid === uid) return i;
  }
  return -1;
}

function removeAdviceFromList(
  list: readonly ShortlistTargetAdvice[],
  prevItem: ShortlistTargetAdvice,
): ShortlistTargetAdvice[] {
  const idx = findAdviceIndex(list, prevItem);
  if (idx === -1) return list as ShortlistTargetAdvice[];
  const next = new Array<ShortlistTargetAdvice>(list.length - 1);
  for (let i = 0; i < idx; i++) next[i] = list[i];
  for (let i = idx + 1; i < list.length; i++) next[i - 1] = list[i];
  return next;
}

function upsertAdviceInPriorityOrder(
  list: readonly ShortlistTargetAdvice[],
  prevItem: ShortlistTargetAdvice | null,
  nextItem: ShortlistTargetAdvice,
  getOrderIndex: (uid: number) => number,
): ShortlistTargetAdvice[] {
  const prevIdx = prevItem ? findAdviceIndex(list, prevItem) : -1;
  if (prevIdx !== -1 && prevItem && prevItem.priorityScore === nextItem.priorityScore) {
    const next = list.slice();
    next[prevIdx] = nextItem;
    return next;
  }

  const base = prevIdx !== -1 ? removeAdviceFromList(list, prevItem!) : list;
  const nextScore = nextItem.priorityScore;
  let insertAt = base.length;
  for (let i = 0; i < base.length; i++) {
    const score = base[i].priorityScore;
    if (score < nextScore) {
      insertAt = i;
      break;
    }
    if (score === nextScore) {
      if (getOrderIndex(nextItem.target.uid) < getOrderIndex(base[i].target.uid)) {
        insertAt = i;
        break;
      }
    }
  }
  const next = new Array<ShortlistTargetAdvice>(base.length + 1);
  for (let i = 0; i < insertAt; i++) next[i] = base[i];
  next[insertAt] = nextItem;
  for (let i = insertAt; i < base.length; i++) next[i + 1] = base[i];
  return next;
}

function isLoanViableAdvice(item: ShortlistTargetAdvice): boolean {
  return item.budget.passesBudgetGate && item.budget.dealRoute === 'loan_option';
}

/**
 * Incrementally patches a single updated shortlist target inside a warm enriched
 * `ShortlistAuditSummary`, updating only that target and its affected summary buckets
 * (`items`, tier arrays, `actionableCount`, `bySquadPlayerId`, `byBucketCode`, and
 * `loanViableTargets`) with output identical to a full `attachBidRealismToShortlistAudit` sweep.
 */
export function patchBidRealismTargetInShortlistAudit(
  prevSummary: ShortlistAuditSummary,
  prevItem: ShortlistTargetAdvice,
  nextBaseItem: ShortlistTargetAdvice,
  options: AttachBidRealismOptions,
  shortlistTargets?: readonly RecruitmentTarget[],
): ShortlistAuditSummary {
  const { contextKey, runContext } = createBidRealismRunContext(options);
  const nextItem = getOrCreateEnrichedAdvice(nextBaseItem, contextKey, runContext);

  let targetOrderMap: Map<number, number> | null = null;
  const getOrderIndex = (uid: number): number => {
    if (!shortlistTargets) return Number.POSITIVE_INFINITY;
    if (!targetOrderMap) {
      targetOrderMap = new Map<number, number>();
      for (let i = 0; i < shortlistTargets.length; i++) {
        targetOrderMap.set(shortlistTargets[i].uid, i);
      }
    }
    return targetOrderMap.get(uid) ?? Number.POSITIVE_INFINITY;
  };

  const items = upsertAdviceInPriorityOrder(prevSummary.items, prevItem, nextItem, getOrderIndex);

  const prevTierKey = TIER_TO_SUMMARY_KEY[prevItem.tier];
  const nextTierKey = TIER_TO_SUMMARY_KEY[nextItem.tier];
  const tierPatch: Partial<Pick<ShortlistAuditSummary, ShortlistTierSummaryKey>> = {};
  if (prevTierKey === nextTierKey) {
    tierPatch[nextTierKey] = upsertAdviceInPriorityOrder(
      prevSummary[nextTierKey],
      prevItem,
      nextItem,
      getOrderIndex,
    );
  } else {
    tierPatch[prevTierKey] = removeAdviceFromList(prevSummary[prevTierKey], prevItem);
    tierPatch[nextTierKey] = upsertAdviceInPriorityOrder(
      prevSummary[nextTierKey],
      null,
      nextItem,
      getOrderIndex,
    );
  }

  const actionableCount =
    prevSummary.actionableCount + (nextItem.isActionable ? 1 : 0) - (prevItem.isActionable ? 1 : 0);

  const byBucketCode: Record<PositionBucketCode, ShortlistTargetAdvice[]> = {
    ...prevSummary.byBucketCode,
  };
  if (prevItem.bucketCode === nextItem.bucketCode) {
    byBucketCode[nextItem.bucketCode] = upsertAdviceInPriorityOrder(
      prevSummary.byBucketCode[nextItem.bucketCode],
      prevItem,
      nextItem,
      getOrderIndex,
    );
  } else {
    byBucketCode[prevItem.bucketCode] = removeAdviceFromList(
      prevSummary.byBucketCode[prevItem.bucketCode],
      prevItem,
    );
    byBucketCode[nextItem.bucketCode] = upsertAdviceInPriorityOrder(
      prevSummary.byBucketCode[nextItem.bucketCode],
      null,
      nextItem,
      getOrderIndex,
    );
  }

  const prevSquadId =
    prevItem.isActionable && prevItem.targetIncumbent ? prevItem.targetIncumbent.id : null;
  const nextSquadId =
    nextItem.isActionable && nextItem.targetIncumbent ? nextItem.targetIncumbent.id : null;
  let bySquadPlayerId = prevSummary.bySquadPlayerId;
  if (prevSquadId !== null || nextSquadId !== null) {
    bySquadPlayerId = { ...prevSummary.bySquadPlayerId };
    if (prevSquadId === nextSquadId && nextSquadId !== null) {
      bySquadPlayerId[nextSquadId] = upsertAdviceInPriorityOrder(
        prevSummary.bySquadPlayerId[nextSquadId] ?? [],
        prevItem,
        nextItem,
        getOrderIndex,
      );
    } else {
      if (prevSquadId !== null) {
        const remaining = removeAdviceFromList(
          prevSummary.bySquadPlayerId[prevSquadId] ?? [],
          prevItem,
        );
        if (remaining.length === 0) {
          delete bySquadPlayerId[prevSquadId];
        } else {
          bySquadPlayerId[prevSquadId] = remaining;
        }
      }
      if (nextSquadId !== null) {
        bySquadPlayerId[nextSquadId] = upsertAdviceInPriorityOrder(
          prevSummary.bySquadPlayerId[nextSquadId] ?? [],
          null,
          nextItem,
          getOrderIndex,
        );
      }
    }
  }

  const prevLoan = isLoanViableAdvice(prevItem);
  const nextLoan = isLoanViableAdvice(nextItem);
  let loanViableTargets = prevSummary.loanViableTargets;
  if (prevLoan && nextLoan) {
    loanViableTargets = upsertAdviceInPriorityOrder(
      prevSummary.loanViableTargets,
      prevItem,
      nextItem,
      getOrderIndex,
    );
  } else if (prevLoan) {
    loanViableTargets = removeAdviceFromList(prevSummary.loanViableTargets, prevItem);
  } else if (nextLoan) {
    loanViableTargets = upsertAdviceInPriorityOrder(
      prevSummary.loanViableTargets,
      null,
      nextItem,
      getOrderIndex,
    );
  }

  return {
    ...prevSummary,
    ...tierPatch,
    items,
    actionableCount,
    bySquadPlayerId,
    byBucketCode,
    loanViableTargets,
  };
}
