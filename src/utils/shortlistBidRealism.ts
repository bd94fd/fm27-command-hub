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
import type { ShortlistAuditSummary, ShortlistTargetAdvice } from './shortlistAdviceEngine';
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
      ? `3-year instalment split: ${formatClubMoney(upfront, currencySymbol)} upfront + 3×${formatClubMoney(perYear, currencySymbol)}/yr to protect immediate transfer cash.`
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

function memoOnce<T>(fn: () => T): () => T {
  let done = false;
  let val: T;
  return () => {
    if (!done) {
      done = true;
      val = fn();
    }
    return val;
  };
}

function createLazyBidRealismAdvice(
  item: ShortlistTargetAdvice,
  bidStaticKey: string,
  bidOptions: {
    currencySymbol: CurrencySymbol;
    availableTransferCash: number;
    isInDebt: boolean;
    managedClubCountry: string | null;
    gameDateIso: string | null;
    preparedEligibility: PreparedFifaEligibilityContext;
  },
  willingnessRepKey: string,
  managedClubReputation: number | null,
  pendingCashAfterBids: number | null,
  loanBenchmarks: {
    readonly firstTeamStarterFloor: number;
    readonly firstTeamRotationFloor: number;
  },
): ShortlistTargetAdvice {
  const isFreeAgentTarget = item.target.isFreeAgent || item.budget.dealRoute === 'free_agent';
  const baseBudget = item.budget;
  const needsLazyBudget =
    baseBudget.dealRoute === 'loan_option' ||
    (baseBudget.dealRoute === 'cash_fee' && !baseBudget.feeLabel.startsWith('Clause '));
  const needsLazyDealAdvice =
    baseBudget.passesBudgetGate &&
    (baseBudget.dealRoute === 'pre_contract' || baseBudget.dealRoute === 'cash_fee');

  const resolveBid = memoOnce(() =>
    getOrComputeCachedTargetBid(item.target, bidStaticKey, bidOptions),
  );
  const resolveWillingness = memoOnce(() =>
    getOrComputeCachedWillingness(item.target, willingnessRepKey, managedClubReputation),
  );
  const resolveLoan = memoOnce(() => evaluateLoanTermsRealism(item, loanBenchmarks) ?? undefined);
  const resolveBudget = memoOnce(() => {
    let feeLabel = baseBudget.feeLabel;
    if (baseBudget.dealRoute === 'loan_option') {
      const loanRealism = isFreeAgentTarget ? undefined : resolveLoan();
      if (loanRealism) {
        const range = resolveBid().askingRangeLabel;
        feeLabel = `Loan Enquiry · 1-Yr Cover (${range ? `${range} · ` : ''}${loanRealism.promiseSummary})`;
      }
    } else if (baseBudget.dealRoute === 'cash_fee' && !feeLabel.startsWith('Clause ')) {
      feeLabel = resolveBid().askingRangeLabel || feeLabel;
    }
    return feeLabel === baseBudget.feeLabel ? baseBudget : { ...baseBudget, feeLabel };
  });
  const resolveDealAdvice = memoOnce(() => {
    let dealStructureAdvice = item.dealStructureAdvice;
    if (needsLazyDealAdvice) {
      const bidEstimate = resolveBid();
      if (baseBudget.dealRoute === 'pre_contract' && bidEstimate.u24TribunalWarning) {
        dealStructureAdvice = bidEstimate.u24TribunalWarning;
      } else if (
        baseBudget.dealRoute === 'cash_fee' &&
        bidEstimate.openingBidLabel &&
        bidEstimate.walkAwayLabel
      ) {
        const leverage = bidEstimate.instalmentTip || bidEstimate.sellOnTip;
        dealStructureAdvice = `Est. opening bid ${bidEstimate.openingBidLabel}, walk-away cap ${bidEstimate.walkAwayLabel}.${leverage ? ` ${leverage}` : ''}`;
      }
      if (
        baseBudget.dealRoute === 'cash_fee' &&
        pendingCashAfterBids !== null &&
        typeof bidEstimate.openingBid === 'number' &&
        bidEstimate.openingBid > pendingCashAfterBids
      ) {
        dealStructureAdvice = `${dealStructureAdvice} Warning: open pending bids leave ${formatClubMoney(pendingCashAfterBids, bidOptions.currencySymbol)} remaining if they complete.`;
      }
    }
    return dealStructureAdvice;
  });

  const enriched = Object.defineProperties(
    Object.create(Object.prototype),
    Object.getOwnPropertyDescriptors(item),
  ) as ShortlistTargetAdvice;
  const defineLazy = <K extends keyof ShortlistTargetAdvice>(
    key: K,
    get: () => ShortlistTargetAdvice[K],
  ) => {
    Object.defineProperty(enriched, key, { configurable: true, enumerable: true, get });
  };
  defineLazy('dealStructureAdvice', resolveDealAdvice);
  if (needsLazyBudget) defineLazy('budget', resolveBudget);
  defineLazy('bidEstimate', resolveBid);
  defineLazy('willingness', resolveWillingness);
  if (!isFreeAgentTarget) {
    if (Boolean(item.target.isLoanCandidate) || baseBudget.dealRoute === 'loan_option') {
      enriched.loanRealism = resolveLoan();
    } else {
      defineLazy('loanRealism', resolveLoan);
    }
  }

  return enriched;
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
  const cachedSummary = getCachedBidRealismEntry(BID_REALISM_SUMMARY_CACHE, summary, contextKey);
  if (cachedSummary) {
    return cachedSummary;
  }

  const preparedEligibility = prepareFifaEligibilityContext({
    managedClubCountry,
    gameDateIso,
  });
  const effectiveTransferCash =
    pendingCashAfterBids !== null
      ? Math.min(availableTransferCash, pendingCashAfterBids)
      : availableTransferCash;
  const bidOptions = {
    currencySymbol,
    availableTransferCash: effectiveTransferCash,
    isInDebt: audit.clubProfile.isInDebt,
    managedClubCountry,
    gameDateIso,
    preparedEligibility,
  };
  const bidStaticKey = `${currencySymbol}|${managedClubCountry ?? ''}|${gameDateIso ?? ''}`;
  const willingnessRepKey = `${managedClubReputation ?? ''}`;

  const enrichedMap = new Map<ShortlistTargetAdvice, ShortlistTargetAdvice>();
  const items: ShortlistTargetAdvice[] = new Array(summary.items.length);

  for (let i = 0; i < summary.items.length; i++) {
    const item = summary.items[i];
    let enriched = getCachedBidRealismEntry(BID_REALISM_ITEM_CACHE, item, contextKey);
    if (!enriched) {
      enriched = createLazyBidRealismAdvice(
        item,
        bidStaticKey,
        bidOptions,
        willingnessRepKey,
        managedClubReputation,
        pendingCashAfterBids,
        loanBenchmarks,
      );
      setCachedBidRealismEntry(BID_REALISM_ITEM_CACHE, item, contextKey, enriched);
    }

    items[i] = enriched;
    enrichedMap.set(item, enriched);
  }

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
