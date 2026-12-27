/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R766: Shared-Budget Multi-Position Window Transfer Planner.
 * Pure solver that reads `SquadTransferAuditSummary` positional needs,
 * `ShortlistAuditSummary` candidates by bucket, and reconciled club transfer
 * and weekly wage headroom (respecting R764 `PostDealBudgetLedger` when present).
 *
 * Strictly visible FM27 data only (zero raw CA/PA): visible attributes,
 * dual-phase IP/OOP role fit, Club DNA, personality modifiers, age, and real
 * wages/fees.
 */

import type { PlayerRecord } from '../types/fm27';
import type { PostDealBudgetLedger } from './postDealBudgetLedger';
import type { ShortlistBudgetEvaluation, ShortlistTargetAdvice } from './shortlistAdviceEngine';
import type {
  PlayerTransferAdvice,
  PositionBucketCode,
  PositionalSigningNeed,
  SquadTransferAuditSummary,
} from './transferAudit';
import type { PlanMove, PlanPositionGroup } from './transferPlan';
import { readValidAge } from './ageValidity';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatCompactCurrency,
  formatCompactWeeklyWageOrZero,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { resolveClubWeeklyWageShare } from './loanSemantics';
import { classifyPositionGroup } from './positionGroup';
import { resolveTargetExpectedWagePw } from './targetWagePrecedence';
import { readValidMarketValue } from './valuationGuards';

export const WINDOW_PLAN_BUCKET_ORDER: readonly PositionBucketCode[] = [
  'GK',
  'RB',
  'CB',
  'LB',
  'DM',
  'CM',
  'AM',
  'W',
  'ST',
];

export const WINDOW_PLAN_MAX_ALTERNATIVES = 5;

export type WindowPlanIssueKind =
  'thin_cover' | 'ageing_succession' | 'expiring_slot' | 'weak_starter';

export type WindowPlanDealRoute = ShortlistBudgetEvaluation['dealRoute'];

export type WindowPlanBudgetStatus = 'on_track' | 'tight' | 'over_budget';

export interface SpendingRoom {
  transferCash: number | null;
  weeklyWageRoom: number | null;
}

export interface WindowPlanCandidate {
  candidateKey: string;
  advice: ShortlistTargetAdvice;
  playerName: string;
  age: number | null;
  dealRoute: WindowPlanDealRoute;
  dealRouteLabel: string;
  estimatedFee: number;
  expectedWagePw: number;
  netWeeklyWageDelta: number | null;
  roleFitPct: number;
  oopRoleFitPct: number;
  dnaFitPct: number | null;
  priorityScore: number;
  affordableWithSlotRoom: boolean;
  willing: boolean;
  eligibleForAutoPick: boolean;
  blockedReason: string | null;
}

export interface WindowPlanSlot {
  bucketCode: PositionBucketCode;
  bucketLabel: string;
  urgencyScore: number;
  issues: WindowPlanIssueKind[];
  primaryIssueLabel: string;
  picked: WindowPlanCandidate | null;
  isManualOverride: boolean;
  alternatives: WindowPlanCandidate[];
  /** Total non-picked candidate count before slicing to `WINDOW_PLAN_MAX_ALTERNATIVES`. */
  totalAlternativeCount: number;
  /** Plain-English warning when slot is unfilled or when higher-ranked cash targets exceed remaining room. */
  warning: string | null;
  roomBeforeSlot: SpendingRoom;
  roomAfterSlot: SpendingRoom;
}

export interface WindowPlanSuggestedExit {
  playerId: string;
  player: PlayerRecord;
  verdict: PlayerTransferAdvice['verdict'];
  estimatedFeeIn: number;
  weeklyWageRelief: number;
  included: boolean;
}

export interface WindowPlanRouteCounts {
  free_agent: number;
  pre_contract: number;
  loan_option: number;
  cash_fee: number;
}

export interface WindowTransferPlan {
  currencySymbol: CurrencySymbol;
  usesReconciledLedger: boolean;
  baseRoom: SpendingRoom;
  effectiveStartingRoom: SpendingRoom;
  remainingRoom: SpendingRoom;
  totalTransferSpend: number;
  totalWeeklyWageAdded: number;
  totalExitFeesIn: number;
  totalExitWageRelief: number;
  netTransferSpend: number;
  netWeeklyWageDelta: number;
  slots: WindowPlanSlot[];
  filledSlotCount: number;
  unfilledSlotCount: number;
  routeCounts: WindowPlanRouteCounts;
  budgetStatus: WindowPlanBudgetStatus;
  budgetStatusLabel: string;
  suggestedExits: WindowPlanSuggestedExit[];
  includedExitCount: number;
}

export interface WindowTransferPlannerInput {
  audit: Pick<SquadTransferAuditSummary, 'positionalNeeds' | 'clubProfile' | 'tierBenchmarks'> & {
    playerAdvice?: readonly PlayerTransferAdvice[];
  };
  shortlistByBucketCode: Readonly<Record<string, readonly ShortlistTargetAdvice[]>>;
  moveOnItems?: readonly PlayerTransferAdvice[];
  postDealBudgetLedger?: PostDealBudgetLedger | null;
  /** Manual user overrides per bucket: candidateKey to force-pick, or null to intentionally leave unfilled. */
  overrides?: Readonly<Partial<Record<PositionBucketCode, string | null>>>;
  /** Explicit set/list of suggested exit playerIds toggled on by the manager. */
  includedExitIds?: ReadonlySet<string> | readonly string[];
  /** Convenience toggle to include all suggested exits when `includedExitIds` is omitted. */
  includeAllSuggestedExits?: boolean;
  currencySymbol?: CurrencySymbol;
}

const MOVE_ON_VERDICTS = new Set<PlayerTransferAdvice['verdict']>([
  'Sell / Transfer List',
  'Replace Before Selling',
  'Let Expire',
]);

const ISSUE_LABELS: Readonly<Record<WindowPlanIssueKind, string>> = {
  thin_cover: 'Thin Cover',
  ageing_succession: 'Ageing / Succession',
  expiring_slot: 'Expiring Slot',
  weak_starter: 'Weak Starter',
};

const DEAL_ROUTE_LABELS: Readonly<Record<WindowPlanDealRoute, string>> = {
  free_agent: 'Free Agent',
  pre_contract: 'Pre-Contract',
  loan_option: 'Loan Option',
  cash_fee: 'Cash Fee',
  not_for_sale: 'Not For Sale',
};

const BUCKET_TO_PLAN_GROUP: Readonly<Record<PositionBucketCode, PlanPositionGroup>> = {
  GK: 'GK',
  RB: 'DEF',
  CB: 'DEF',
  LB: 'DEF',
  DM: 'MID',
  CM: 'MID',
  AM: 'MID',
  W: 'MID',
  ST: 'FWD',
};

export function getWindowPlanCandidateKey(advice: ShortlistTargetAdvice): string {
  const uid = advice.target.uid;
  if (typeof uid === 'number' && Number.isFinite(uid) && uid > 0) {
    return `uid:${uid}`;
  }
  const normalizedName = (advice.target.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const normalizedClub = (advice.target.currentClub || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return `name:${normalizedName}|${normalizedClub}`;
}

export function getDealRouteLabel(route: WindowPlanDealRoute): string {
  return DEAL_ROUTE_LABELS[route];
}

function toFiniteMoney(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function toFiniteNullable(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

function resolveCandidateFeeCost(advice: ShortlistTargetAdvice): number | null {
  const route = advice.budget.dealRoute;
  if (route === 'free_agent' || route === 'pre_contract' || route === 'loan_option') {
    return 0;
  }
  const budgetFee = toFiniteMoney(advice.budget.estimatedFee);
  if (budgetFee > 0) return budgetFee;
  const openingBidFee = toFiniteMoney(advice.bidEstimate?.openingBid);
  if (openingBidFee > 0) return openingBidFee;
  return route === 'cash_fee' ? null : 0;
}

function resolveCandidateWageCost(advice: ShortlistTargetAdvice): number {
  const expected = toFiniteMoney(advice.budget.expectedWagePw);
  if (expected > 0) return expected;
  return resolveTargetExpectedWagePw(advice.target) ?? 0;
}

function resolveSlotIssues(
  need: PositionalSigningNeed,
  playerAdviceById: ReadonlyMap<string, PlayerTransferAdvice>,
  starterFloor: number,
  bucketCandidates: readonly ShortlistTargetAdvice[],
): { issues: WindowPlanIssueKind[]; urgencyScore: number } {
  const issues: WindowPlanIssueKind[] = [];
  let urgencyScore = 0;

  const isEmpty = need.currentCount === 0 && need.effectiveReadyCount === 0;
  const isThin =
    need.status === 'Need Signing' || isEmpty || need.effectiveReadyCount < need.idealMin;
  if (isThin) {
    issues.push('thin_cover');
    urgencyScore += isEmpty ? 120 : 85;
    urgencyScore += Math.max(0, need.idealMin - need.effectiveReadyCount) * 15;
  }

  const seniorAges = need.seniorPrimaryPlayers
    .map((p) => readValidAge(p.age))
    .filter((a): a is number => a !== null);
  const avgSeniorAge =
    seniorAges.length > 0 ? seniorAges.reduce((s, a) => s + a, 0) / seniorAges.length : 0;
  const hasAgeingGap = need.hasSuccessionGap || (seniorAges.length > 0 && avgSeniorAge >= 30);
  if (hasAgeingGap) {
    issues.push('ageing_succession');
    urgencyScore += need.hasSuccessionGap ? 55 : 40;
  }

  const hasExpiringSenior = need.seniorPrimaryPlayers.some((p) => {
    const advice = playerAdviceById.get(p.id);
    if (advice && advice.monthsLeft !== null) {
      return advice.monthsLeft <= 12;
    }
    return (
      typeof p.contractExpiryMonths === 'number' &&
      Number.isFinite(p.contractExpiryMonths) &&
      p.contractExpiryMonths > 0 &&
      p.contractExpiryMonths <= 12
    );
  });
  if (hasExpiringSenior) {
    issues.push('expiring_slot');
    urgencyScore += 45;
  }

  const bestSeniorStars = need.seniorPrimaryPlayers.reduce(
    (best, p) =>
      typeof p.ability === 'number' && Number.isFinite(p.ability)
        ? Math.max(best, p.ability)
        : best,
    0,
  );
  const hasDirectUpgrade = bucketCandidates.some((c) => c.tier === 'direct_xi_upgrade');
  const isWeakStarter =
    (need.seniorPrimaryPlayers.length > 0 &&
      starterFloor > 0 &&
      bestSeniorStars > 0 &&
      bestSeniorStars < starterFloor - 0.25) ||
    hasDirectUpgrade;
  if (isWeakStarter) {
    issues.push('weak_starter');
    urgencyScore += 35;
  }

  return { issues, urgencyScore };
}

function evaluateCandidateAgainstRoom(
  advice: ShortlistTargetAdvice,
  room: SpendingRoom,
  currencySymbol: CurrencySymbol,
): WindowPlanCandidate {
  const candidateKey = getWindowPlanCandidateKey(advice);
  const dealRoute = advice.budget.dealRoute;
  const resolvedFee = resolveCandidateFeeCost(advice);
  const isUnvaluedCashFee = dealRoute === 'cash_fee' && resolvedFee === null;
  const estimatedFee = resolvedFee ?? 0;
  const expectedWagePw = resolveCandidateWageCost(advice);

  let willing = true;
  let affordableWithSlotRoom = true;
  let blockedReason: string | null = null;

  if (dealRoute === 'not_for_sale') {
    willing = false;
    blockedReason = 'Parent club considers player not for sale';
  } else if (advice.willingness?.verdict === 'Unlikely') {
    willing = false;
    blockedReason =
      advice.willingness.reasons[0] || 'Player is unlikely to join at current club standing';
  } else if (dealRoute === 'loan_option' && advice.loanRealism?.verdict === 'Unavailable') {
    willing = false;
    blockedReason =
      advice.loanRealism.reasons[0] || 'Parent club is unwilling to loan out this player';
  }

  if (isUnvaluedCashFee) {
    affordableWithSlotRoom = false;
    if (!blockedReason) {
      blockedReason =
        'Cash transfer fee is unvalued and cannot be verified against remaining transfer cash';
    }
  } else if (estimatedFee > 0) {
    const availableCash = room.transferCash;
    if (availableCash === null) {
      affordableWithSlotRoom = false;
      if (!blockedReason) {
        blockedReason = `Transfer fee (${formatCompactCurrency(estimatedFee, currencySymbol)}) has no verified transfer cash headroom`;
      }
    } else if (estimatedFee > availableCash) {
      affordableWithSlotRoom = false;
      if (!blockedReason) {
        const leftLabel =
          availableCash > 0
            ? formatCompactCurrency(availableCash, currencySymbol)
            : `${currencySymbol}0`;
        blockedReason = `Fee (${formatCompactCurrency(estimatedFee, currencySymbol)}) exceeds remaining ${leftLabel} transfer budget`;
      }
    }
  }

  if (expectedWagePw > 0 && room.weeklyWageRoom !== null && expectedWagePw > room.weeklyWageRoom) {
    affordableWithSlotRoom = false;
    if (!blockedReason) {
      const leftWageLabel =
        room.weeklyWageRoom > 0
          ? formatCompactWeeklyWageOrZero(room.weeklyWageRoom, currencySymbol)
          : `${currencySymbol}0/wk`;
      blockedReason = `Wage (${formatCompactWeeklyWageOrZero(expectedWagePw, currencySymbol)}) exceeds remaining ${leftWageLabel} wage room`;
    }
  }

  return {
    candidateKey,
    advice,
    playerName: advice.target.name,
    age: readValidAge(advice.target.age),
    dealRoute,
    dealRouteLabel: getDealRouteLabel(dealRoute),
    estimatedFee,
    expectedWagePw,
    netWeeklyWageDelta: advice.budget.netWeeklyWageDelta,
    roleFitPct: Math.round(advice.ipRoleFitPct),
    oopRoleFitPct: Math.round(advice.oopRoleFitPct),
    dnaFitPct: typeof advice.dnaFitPct === 'number' ? Math.round(advice.dnaFitPct) : null,
    priorityScore: advice.priorityScore,
    affordableWithSlotRoom,
    willing,
    eligibleForAutoPick: affordableWithSlotRoom && willing,
    blockedReason,
  };
}

function compareCandidatesForSlot(a: WindowPlanCandidate, b: WindowPlanCandidate): number {
  if (a.eligibleForAutoPick !== b.eligibleForAutoPick) {
    return a.eligibleForAutoPick ? -1 : 1;
  }
  if (b.priorityScore !== a.priorityScore) {
    return b.priorityScore - a.priorityScore;
  }
  if (b.roleFitPct !== a.roleFitPct) {
    return b.roleFitPct - a.roleFitPct;
  }
  if (a.estimatedFee !== b.estimatedFee) {
    return a.estimatedFee - b.estimatedFee;
  }
  return a.expectedWagePw - b.expectedWagePw;
}

function buildSuggestedExits(
  moveOnItems: readonly PlayerTransferAdvice[],
  includedSet: ReadonlySet<string>,
  includeAll: boolean,
): WindowPlanSuggestedExit[] {
  const seen = new Set<string>();
  const exits: WindowPlanSuggestedExit[] = [];
  for (const item of moveOnItems) {
    if (!MOVE_ON_VERDICTS.has(item.verdict)) continue;
    if (seen.has(item.player.id)) continue;
    seen.add(item.player.id);

    const estimatedFeeIn =
      item.verdict === 'Let Expire'
        ? 0
        : (readValidMarketValue(item.player, { requirePositive: true }) ?? 0);
    const wageShare = resolveClubWeeklyWageShare(item.player);
    const weeklyWageRelief = toFiniteMoney(wageShare ?? item.player.wagePw);
    if (estimatedFeeIn === 0 && weeklyWageRelief === 0) continue;

    exits.push({
      playerId: item.player.id,
      player: item.player,
      verdict: item.verdict,
      estimatedFeeIn,
      weeklyWageRelief,
      included: includeAll || includedSet.has(item.player.id),
    });
  }
  return exits.sort(
    (a, b) => b.estimatedFeeIn - a.estimatedFeeIn || b.weeklyWageRelief - a.weeklyWageRelief,
  );
}

export function countFlaggedPositionalGaps(
  positionalNeeds: readonly PositionalSigningNeed[],
): number {
  let count = 0;
  for (const need of positionalNeeds) {
    const isEmpty = need.currentCount === 0 && need.effectiveReadyCount === 0;
    const isThin =
      need.status === 'Need Signing' || isEmpty || need.effectiveReadyCount < need.idealMin;
    if (isThin || need.hasSuccessionGap) {
      count += 1;
    }
  }
  return count;
}

export function resolveBaseSpendingRoom(
  audit: WindowTransferPlannerInput['audit'],
  postDealBudgetLedger?: PostDealBudgetLedger | null,
): { baseRoom: SpendingRoom; usesReconciledLedger: boolean } {
  const ledgerAvailable = Boolean(postDealBudgetLedger?.available);
  const ledgerTransfer = ledgerAvailable
    ? toFiniteNullable(postDealBudgetLedger?.afterSettledAndAgreed.transferBudget)
    : null;
  const ledgerWage = ledgerAvailable
    ? toFiniteNullable(postDealBudgetLedger?.afterSettledAndAgreed.wageRoomWeekly)
    : null;

  const fallbackTransfer = toFiniteNullable(audit.clubProfile?.transferBudgetRemaining);
  const fallbackWage = toFiniteNullable(audit.clubProfile?.wageHeadroomWeekly);

  const usesReconciledLedger = ledgerAvailable && (ledgerTransfer !== null || ledgerWage !== null);

  return {
    baseRoom: {
      transferCash: ledgerTransfer ?? fallbackTransfer,
      weeklyWageRoom: ledgerWage ?? fallbackWage,
    },
    usesReconciledLedger,
  };
}

export function resolveBudgetStatus(
  startingRoom: SpendingRoom,
  remainingRoom: SpendingRoom,
): { status: WindowPlanBudgetStatus; label: string } {
  const overCash = remainingRoom.transferCash !== null && remainingRoom.transferCash < 0;
  const overWage = remainingRoom.weeklyWageRoom !== null && remainingRoom.weeklyWageRoom < 0;
  if (overCash || overWage) {
    return { status: 'over_budget', label: 'Over Budget' };
  }
  const tightCash =
    startingRoom.transferCash !== null &&
    startingRoom.transferCash > 0 &&
    remainingRoom.transferCash !== null &&
    remainingRoom.transferCash / startingRoom.transferCash <= 0.15;
  const tightWage =
    startingRoom.weeklyWageRoom !== null &&
    startingRoom.weeklyWageRoom > 0 &&
    remainingRoom.weeklyWageRoom !== null &&
    remainingRoom.weeklyWageRoom / startingRoom.weeklyWageRoom <= 0.15;
  if (tightCash || tightWage) {
    return { status: 'tight', label: 'Tight' };
  }
  return { status: 'on_track', label: 'On Track' };
}

export function buildWindowTransferPlan(input: WindowTransferPlannerInput): WindowTransferPlan {
  const {
    audit,
    shortlistByBucketCode,
    postDealBudgetLedger = null,
    overrides = {},
    includeAllSuggestedExits = false,
  } = input;

  const currencySymbol: CurrencySymbol =
    input.currencySymbol ??
    postDealBudgetLedger?.currencySymbol ??
    resolveCurrencySymbol(
      audit.clubProfile?.balanceLabel,
      audit.clubProfile?.wageComplianceLabel,
    ) ??
    DEFAULT_CURRENCY_SYMBOL;

  const includedSet =
    input.includedExitIds instanceof Set
      ? input.includedExitIds
      : new Set<string>(input.includedExitIds ?? []);

  const rawMoveOnItems =
    input.moveOnItems ??
    (audit.playerAdvice ?? []).filter((item) => MOVE_ON_VERDICTS.has(item.verdict));

  const suggestedExits = buildSuggestedExits(
    rawMoveOnItems,
    includedSet,
    includeAllSuggestedExits && input.includedExitIds === undefined,
  );

  const includedExits = suggestedExits.filter((e) => e.included);
  const totalExitFeesIn = includedExits.reduce((sum, e) => sum + e.estimatedFeeIn, 0);
  const totalExitWageRelief = includedExits.reduce((sum, e) => sum + e.weeklyWageRelief, 0);

  const { baseRoom, usesReconciledLedger } = resolveBaseSpendingRoom(audit, postDealBudgetLedger);

  const effectiveStartingRoom: SpendingRoom = {
    transferCash:
      baseRoom.transferCash !== null
        ? baseRoom.transferCash + totalExitFeesIn
        : totalExitFeesIn > 0
          ? totalExitFeesIn
          : null,
    weeklyWageRoom:
      baseRoom.weeklyWageRoom !== null
        ? baseRoom.weeklyWageRoom + totalExitWageRelief
        : totalExitWageRelief > 0
          ? totalExitWageRelief
          : null,
  };

  const playerAdviceById = new Map<string, PlayerTransferAdvice>();
  for (const item of audit.playerAdvice ?? []) {
    playerAdviceById.set(item.player.id, item);
  }

  const starterFloor = audit.tierBenchmarks?.firstTeamStarterFloor ?? 0;
  const positionalNeeds = audit.positionalNeeds ?? [];

  const flaggedNeeds = positionalNeeds
    .map((need) => {
      const bucketCandidates = shortlistByBucketCode[need.code] ?? [];
      const { issues, urgencyScore } = resolveSlotIssues(
        need,
        playerAdviceById,
        starterFloor,
        bucketCandidates,
      );
      return { need, issues, urgencyScore };
    })
    .filter((entry) => entry.issues.length > 0)
    .sort((a, b) => {
      if (b.urgencyScore !== a.urgencyScore) return b.urgencyScore - a.urgencyScore;
      return (
        WINDOW_PLAN_BUCKET_ORDER.indexOf(a.need.code) -
        WINDOW_PLAN_BUCKET_ORDER.indexOf(b.need.code)
      );
    });

  // Track players already picked across slots (zero duplicates).
  const takenTargetKeys = new Set<string>();
  let remainingCash = effectiveStartingRoom.transferCash;
  let remainingWage = effectiveStartingRoom.weeklyWageRoom;

  const routeCounts: WindowPlanRouteCounts = {
    free_agent: 0,
    pre_contract: 0,
    loan_option: 0,
    cash_fee: 0,
  };
  let totalTransferSpend = 0;
  let totalWeeklyWageAdded = 0;

  const slots: WindowPlanSlot[] = [];

  for (const { need, issues, urgencyScore } of flaggedNeeds) {
    const roomBeforeSlot: SpendingRoom = {
      transferCash: remainingCash,
      weeklyWageRoom: remainingWage,
    };

    const rawBucketCandidates = shortlistByBucketCode[need.code] ?? [];
    const seenInBucket = new Set<string>();
    const evaluatedCandidates: WindowPlanCandidate[] = [];
    for (const advice of rawBucketCandidates) {
      const key = getWindowPlanCandidateKey(advice);
      if (seenInBucket.has(key) || takenTargetKeys.has(key)) continue;
      seenInBucket.add(key);
      evaluatedCandidates.push(
        evaluateCandidateAgainstRoom(advice, roomBeforeSlot, currencySymbol),
      );
    }

    evaluatedCandidates.sort(compareCandidatesForSlot);

    const hasExplicitOverride = Object.hasOwn(overrides, need.code);
    const overrideKey = hasExplicitOverride ? overrides[need.code] : undefined;

    let picked: WindowPlanCandidate | null = null;
    let isManualOverride = false;

    if (hasExplicitOverride) {
      if (overrideKey === null) {
        picked = null;
        isManualOverride = true;
      } else if (typeof overrideKey === 'string') {
        const matched = evaluatedCandidates.find((c) => c.candidateKey === overrideKey) ?? null;
        if (matched) {
          picked = matched;
          isManualOverride = true;
        }
      }
    }

    if (!isManualOverride) {
      picked = evaluatedCandidates.find((c) => c.eligibleForAutoPick) ?? null;
    }

    if (picked) {
      takenTargetKeys.add(picked.candidateKey);
      totalTransferSpend += picked.estimatedFee;
      totalWeeklyWageAdded += picked.expectedWagePw;
      if (remainingCash !== null) {
        remainingCash -= picked.estimatedFee;
      }
      if (remainingWage !== null) {
        remainingWage -= picked.expectedWagePw;
      }
      if (picked.dealRoute !== 'not_for_sale') {
        routeCounts[picked.dealRoute] += 1;
      }
    }

    const roomAfterSlot: SpendingRoom = {
      transferCash: remainingCash,
      weeklyWageRoom: remainingWage,
    };

    const allAlternatives = evaluatedCandidates.filter(
      (c) => c.candidateKey !== picked?.candidateKey,
    );
    const totalAlternativeCount = allAlternatives.length;
    const alternatives = allAlternatives.slice(0, WINDOW_PLAN_MAX_ALTERNATIVES);

    let warning: string | null = null;
    if (!picked) {
      if (evaluatedCandidates.length === 0) {
        warning =
          rawBucketCandidates.length > 0
            ? 'All shortlisted targets for this slot are already assigned to higher-priority positions'
            : 'No shortlisted targets available for this position';
      } else {
        const topBlocked = evaluatedCandidates[0];
        warning =
          topBlocked.blockedReason ?? 'No shortlisted targets fit remaining window headroom';
      }
    } else if (!picked.eligibleForAutoPick && picked.blockedReason) {
      warning = picked.blockedReason;
    } else if (picked.dealRoute !== 'cash_fee') {
      const blockedCashCandidate = evaluatedCandidates.find(
        (c) =>
          c.dealRoute === 'cash_fee' &&
          !c.affordableWithSlotRoom &&
          c.estimatedFee > 0 &&
          roomBeforeSlot.transferCash !== null &&
          c.estimatedFee > roomBeforeSlot.transferCash,
      );
      if (blockedCashCandidate && roomBeforeSlot.transferCash !== null) {
        const budgetLabel =
          roomBeforeSlot.transferCash > 0
            ? formatCompactCurrency(roomBeforeSlot.transferCash, currencySymbol)
            : `${currencySymbol}0`;
        warning = `Cash targets exceed remaining ${budgetLabel} budget`;
      }
    }

    slots.push({
      bucketCode: need.code,
      bucketLabel: need.label,
      urgencyScore,
      issues,
      primaryIssueLabel: ISSUE_LABELS[issues[0]],
      picked,
      isManualOverride,
      alternatives,
      totalAlternativeCount,
      warning,
      roomBeforeSlot,
      roomAfterSlot,
    });
  }

  const remainingRoom: SpendingRoom = {
    transferCash: remainingCash,
    weeklyWageRoom: remainingWage,
  };

  const { status: budgetStatus, label: budgetStatusLabel } = resolveBudgetStatus(
    effectiveStartingRoom,
    remainingRoom,
  );

  const filledSlotCount = slots.filter((s) => s.picked !== null).length;

  return {
    currencySymbol,
    usesReconciledLedger,
    baseRoom,
    effectiveStartingRoom,
    remainingRoom,
    totalTransferSpend,
    totalWeeklyWageAdded,
    totalExitFeesIn,
    totalExitWageRelief,
    netTransferSpend: totalTransferSpend - totalExitFeesIn,
    netWeeklyWageDelta: totalWeeklyWageAdded - totalExitWageRelief,
    slots,
    filledSlotCount,
    unfilledSlotCount: slots.length - filledSlotCount,
    routeCounts,
    budgetStatus,
    budgetStatusLabel,
    suggestedExits,
    includedExitCount: includedExits.length,
  };
}

export function buildPlanMovesFromWindowPlan(
  plan: WindowTransferPlan,
  options: {
    maxMoves?: number;
    makeId?: (index: number) => string;
  } = {},
): PlanMove[] {
  const maxMoves = Math.max(1, options.maxMoves ?? 40);
  const makeId = options.makeId ?? ((index: number) => `window-plan-${index + 1}`);
  const moves: PlanMove[] = [];

  for (const slot of plan.slots) {
    if (!slot.picked || moves.length >= maxMoves) continue;
    const pick = slot.picked;
    moves.push({
      id: makeId(moves.length),
      kind: 'sign',
      playerId: null,
      playerName: pick.playerName,
      position: BUCKET_TO_PLAN_GROUP[slot.bucketCode],
      age: pick.age,
      wagePw: pick.expectedWagePw,
      fee: pick.estimatedFee,
      note: `${slot.bucketCode} · ${pick.dealRouteLabel} (Role Fit ${pick.roleFitPct}%)`,
    });
  }

  for (const exit of plan.suggestedExits) {
    if (!exit.included || moves.length >= maxMoves) continue;
    const isRelease = exit.verdict === 'Let Expire';
    moves.push({
      id: makeId(moves.length),
      kind: isRelease ? 'release' : 'sell',
      playerId: exit.playerId,
      playerName: exit.player.name,
      position: classifyPositionGroup(exit.player.position),
      age: readValidAge(exit.player.age),
      wagePw: exit.weeklyWageRelief,
      fee: isRelease ? 0 : exit.estimatedFeeIn,
      note: `Window plan exit (${exit.verdict})`,
    });
  }

  return moves.slice(0, maxMoves);
}
