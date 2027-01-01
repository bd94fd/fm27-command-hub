/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Targeted In-Game Shortlist Advice, Gap-Fit & Direct First-Team Upgrade Engine.
 * Evaluates strictly the manager's decoded In-Game FM27 Shortlist against live squad gaps,
 * First-Team incumbents, personality/traits, and the club's Strict Financial Budget Gate
 * using visible attributes, FM27 Dual-Phase IP/OOP role scores, and real wages/fees (ZERO raw CA/PA).
 */

import type { PlayerRecord } from '../types/fm27';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatCompactWeeklyWageOrZero,
  formatExactMoney,
  formatSignedWeeklyWageDelta,
  formatWeeklyWage,
  resolveCurrencySymbol,
} from './formatting';
import type {
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import { isAgeAtMost, readValidAge } from './ageValidity';
import { readValidAttribute } from './attributeValidity';
import { ClubDnaPillarWeights, evaluatePlayerClubDnaScore } from './clubDnaEngine';
import {
  getMonthsUntilPreContractWindow,
  getPreContractWindowMonths,
  resolveTargetContractExpiryMonths,
} from './contractExpiryHelper';
import { evaluateDualPhaseRoles } from './dualPhaseRoleEngine';
import { resolvePositionRatingsWithPrimaryFallback } from './fmPositionParser';
import type { RoleWeightOverridesMap } from './roleAttributeFit';
import { readValidMarketValue, readValidTransferValue } from './valuationGuards';
import { resolveTargetExpectedWagePw } from './targetWagePrecedence';
import {
  buildScoutTargetPlayerRecord,
  buildTargetVsStarterComparison,
  classifyExactPositionSlot,
  computeTargetBestRoleFit,
  evaluatePlaybookArchetype,
  ExactPositionSlot,
  PlaybookArchetypeMatch,
  TargetVsStarterComparison,
} from './recruitmentHelpers';
import { formatAge } from './displayValue';
import type {
  PlayerTransferAdvice,
  PositionBucketCode,
  PositionalSigningNeed,
  SquadTransferAuditSummary,
} from './transferAudit';

export type ShortlistRecommendationTier =
  | 'direct_xi_upgrade'
  | 'fills_gap_now'
  | 'cheaper_squad_upgrade'
  | 'future_succession'
  | 'monitor_budget_blocked'
  | 'below_squad_level';

export interface ShortlistBudgetEvaluation {
  passesBudgetGate: boolean;
  dealRoute: 'free_agent' | 'pre_contract' | 'loan_option' | 'cash_fee' | 'not_for_sale';
  estimatedFee: number | null;
  feeLabel: string;
  expectedWagePw: number;
  netWeeklyWageDelta: number | null; // negative = cheaper than incumbent
  budgetSummary: string;
  whenViableNote: string | null;
  pendingBidsExhaustBudget?: boolean;
  pendingBidsWarning?: string | null;
}

export interface ShortlistCharacterEvaluation {
  modifier: number; // -10 .. +8 holistic score delta
  personalityLabel: string;
  positiveSignals: string[];
  riskSignals: string[];
  traitNotes: string[];
  hasSeriousRedFlag: boolean;
}

import type {
  LoanPromiseTier,
  LoanRealismVerdict,
  OfferedSquadRole,
  ShortlistBidEstimate,
  ShortlistLoanRealismEvaluation,
  ShortlistWillingnessEvaluation,
  SigningWillingnessVerdict,
} from './shortlistBidRealism';

export type {
  LoanPromiseTier,
  LoanRealismVerdict,
  OfferedSquadRole,
  ShortlistBidEstimate,
  ShortlistLoanRealismEvaluation,
  ShortlistWillingnessEvaluation,
  SigningWillingnessVerdict,
};

export interface ShortlistTargetAdvice {
  target: RecruitmentTarget;
  syntheticPlayer: PlayerRecord;
  bucketCode: PositionBucketCode;
  exactSlot: ExactPositionSlot;
  tier: ShortlistRecommendationTier;
  tierLabel: string;
  badgeTone: 'emerald' | 'sky' | 'teal' | 'purple' | 'amber' | 'slate';
  priorityScore: number; // higher = show first
  isActionable: boolean; // passes strict budget gate & genuinely helps now or future
  bestIpRole: string;
  bestOopRole: string;
  ipRoleFitPct: number;
  oopRoleFitPct: number;
  dnaFitPct: number | null;
  archetypeName: string;
  archetypeScore: number;
  /** The specific squad player this shortlisted target upgrades or replaces (First-Team starter or paid backup). */
  targetIncumbent: PlayerRecord | null;
  incumbentRoleLabel: 'First-Team Starter' | 'Senior Rotation/Backup' | 'Expiring/Exit Slot' | null;
  comparison: TargetVsStarterComparison | null;
  footballDelta: number | null; // positive = target outperforms incumbent on holistic role+DNA+character
  budget: ShortlistBudgetEvaluation;
  bidEstimate?: ShortlistBidEstimate;
  willingness?: ShortlistWillingnessEvaluation;
  loanRealism?: ShortlistLoanRealismEvaluation;
  character: ShortlistCharacterEvaluation;
  /** Which positional need or succession gap this player addresses, if any. */
  matchedNeed: PositionalSigningNeed | null;
  /** Plain-English tactical & squad-building narratives */
  headline: string;
  howFitsNow: string;
  howFitsFuture: string;
  whyUpgradeOrHold: string;
  dealStructureAdvice: string;
}

export interface ShortlistAuditSummary {
  items: ShortlistTargetAdvice[];
  directUpgrades: ShortlistTargetAdvice[];
  gapFillersNow: ShortlistTargetAdvice[];
  cheaperBackups: ShortlistTargetAdvice[];
  futureSuccessors: ShortlistTargetAdvice[];
  budgetBlocked: ShortlistTargetAdvice[];
  belowLevel: ShortlistTargetAdvice[];
  actionableCount: number;
  /** Inline lookup: squad player id -> best actionable shortlist upgrades/replacements for that player */
  bySquadPlayerId: Record<string, ShortlistTargetAdvice[]>;
  /** Inline lookup: positional bucket -> top matching shortlist players (actionable first, then blocked) */
  byBucketCode: Record<PositionBucketCode, ShortlistTargetAdvice[]>;
  /** Loan-viable shortlist options (passing budget gate via loan route) */
  loanViableTargets: ShortlistTargetAdvice[];
}

export interface EvaluateShortlistOptions {
  shortlistTargets: RecruitmentTarget[];
  squadPlayers: PlayerRecord[];
  audit: SquadTransferAuditSummary;
  divisionBenchmarks?: DivisionBenchmarks | null;
  lastMatchTactic?: LastMatchTacticBlueprint | null;
  clubDnaWeights?: ClubDnaPillarWeights;
  transferBudgetRemaining?: number | null;
  pendingBidsTransferBudgetRemaining?: number | null;
  managedClubReputation?: number | null;
  managedClubCountry?: string | null;
  gameDateIso?: string | null;
  customRoleWeights?: RoleWeightOverridesMap | null;
}

export function mapExactSlotToBucketCode(slot: ExactPositionSlot): PositionBucketCode {
  switch (slot) {
    case 'GK':
      return 'GK';
    case 'DR':
      return 'RB';
    case 'DL':
      return 'LB';
    case 'DC':
      return 'CB';
    case 'DM':
      return 'DM';
    case 'MC':
      return 'CM';
    case 'AMC':
      return 'AM';
    case 'AML':
    case 'AMR':
      return 'W';
    case 'STC':
      return 'ST';
    default:
      return 'CM';
  }
}

const POSITIVE_TRAIT_HINTS: Array<{ match: RegExp; note: string; bonus: number }> = [
  { match: /places shots/i, note: 'Places Shots (reliable finishing)', bonus: 1.5 },
  {
    match: /likes to beat offside trap/i,
    note: 'Beats Offside Trap (suits counter transitions)',
    bonus: 1.2,
  },
  { match: /tries killer balls/i, note: 'Tries Killer Balls (line-breaking vision)', bonus: 1.2 },
  { match: /plays one-twos/i, note: 'Plays One-Twos (sharp combination play)', bonus: 1.0 },
  { match: /dictates tempo/i, note: 'Dictates Tempo (controls build-up rhythm)', bonus: 1.2 },
  { match: /marks opponent tightly/i, note: 'Marks Tightly (strong OOP discipline)', bonus: 1.0 },
  { match: /does not dive into tackles/i, note: 'Stays On Feet (low foul/card risk)', bonus: 1.0 },
  {
    match: /arrives late in opponent/i,
    note: 'Arrives Late in Box (second-wave goal threat)',
    bonus: 1.0,
  },
  { match: /gets forward whenever possible/i, note: 'Overlaps Naturally (adds width)', bonus: 0.8 },
];

const RISKY_TRAIT_HINTS: Array<{ match: RegExp; note: string; penalty: number }> = [
  { match: /argues with officials/i, note: 'Argues With Officials (card/ban risk)', penalty: -1.5 },
  { match: /dwells on ball/i, note: 'Dwells On Ball (press turnover risk)', penalty: -2.0 },
  { match: /dives into tackles/i, note: 'Dives Into Tackles (foul/red-card risk)', penalty: -1.5 },
  {
    match: /shoots from distance/i,
    note: 'Shoots From Distance (wastes possession)',
    penalty: -1.0,
  },
  { match: /stops play/i, note: 'Stops Play (slows counter-attacks)', penalty: -1.2 },
  {
    match: /avoids using weaker foot/i,
    note: 'One-Footed (predictable under press)',
    penalty: -0.8,
  },
];

export function evaluateTargetCharacter(
  target: RecruitmentTarget,
  synthetic: PlayerRecord,
): ShortlistCharacterEvaluation {
  const personalityLabel = (target.personality || synthetic.personality || 'Balanced').trim();
  const persLower = personalityLabel.toLowerCase();
  const det = readValidAttribute(synthetic.attributes?.determination);
  const badges = target.scoutBadges || [];
  const traits = target.traits || [];

  let modifier = 0;
  const positiveSignals: string[] = [];
  const riskSignals: string[] = [];
  const traitNotes: string[] = [];
  let hasSeriousRedFlag = false;

  if (persLower.includes('model citizen') || persLower.includes('model professional')) {
    modifier += 5;
    positiveSignals.push(`${personalityLabel} personality`);
  } else if (
    persLower.includes('professional') ||
    persLower.includes('resolute') ||
    persLower.includes('perfectionist') ||
    persLower.includes('driven') ||
    persLower.includes('spirited') ||
    persLower.includes('determined')
  ) {
    modifier += 3;
    positiveSignals.push(`${personalityLabel} mentality`);
  } else if (
    persLower.includes('unambitious') ||
    persLower.includes('casual') ||
    persLower.includes('slack') ||
    persLower.includes('temperamental') ||
    persLower.includes('low determination') ||
    persLower.includes('spineless') ||
    persLower.includes('easily discouraged')
  ) {
    modifier -= 6;
    hasSeriousRedFlag = true;
    riskSignals.push(`${personalityLabel} personality`);
  }

  if (det !== null && det >= 15) {
    modifier += 1.5;
    positiveSignals.push(`Det ${det}/20`);
  } else if (det !== null && det <= 8) {
    modifier -= 2.5;
    riskSignals.push(`Low Det (${det}/20)`);
  }

  if (badges.includes('Consistent Performer')) {
    modifier += 2.5;
    positiveSignals.push('Consistent Performer');
  }
  if (badges.includes('Big-Game Player')) {
    modifier += 1.5;
    positiveSignals.push('Big-Game Player');
  }
  if (badges.includes('Versatile')) {
    modifier += 1;
    positiveSignals.push('Versatile');
  }
  if (badges.includes('Injury-Prone')) {
    modifier -= 6;
    hasSeriousRedFlag = true;
    riskSignals.push('Injury-Prone');
  }

  for (const tr of traits) {
    for (const posRule of POSITIVE_TRAIT_HINTS) {
      if (posRule.match.test(tr)) {
        modifier += posRule.bonus;
        traitNotes.push(`+ ${posRule.note}`);
        break;
      }
    }
    for (const negRule of RISKY_TRAIT_HINTS) {
      if (negRule.match.test(tr)) {
        modifier += negRule.penalty;
        traitNotes.push(`! ${negRule.note}`);
        break;
      }
    }
  }

  return {
    modifier: Math.max(-10, Math.min(8, Math.round(modifier * 10) / 10)),
    personalityLabel,
    positiveSignals,
    riskSignals,
    traitNotes: traitNotes.slice(0, 3),
    hasSeriousRedFlag,
  };
}

function scorePlayerCharacterSimple(p: PlayerRecord): number {
  const persLower = (p.personality || '').toLowerCase();
  const det = readValidAttribute(p.attributes?.determination);
  const badges = p.scoutBadges || [];
  let mod = 0;
  if (persLower.includes('model citizen') || persLower.includes('model professional')) mod += 5;
  else if (
    persLower.includes('professional') ||
    persLower.includes('resolute') ||
    persLower.includes('driven') ||
    persLower.includes('spirited') ||
    persLower.includes('determined')
  ) {
    mod += 3;
  } else if (
    persLower.includes('unambitious') ||
    persLower.includes('casual') ||
    persLower.includes('slack') ||
    persLower.includes('temperamental')
  ) {
    mod -= 6;
  }
  if (det !== null && det >= 15) mod += 1.5;
  else if (det !== null && det <= 8) mod -= 2.5;
  if (badges.includes('Consistent Performer')) mod += 2.5;
  if (badges.includes('Big-Game Player')) mod += 1.5;
  if (badges.includes('Injury-Prone')) mod -= 6;
  return mod;
}

const ARCHETYPE_PRIMARY_KEYS: Record<ExactPositionSlot, readonly string[]> = {
  GK: ['agility', 'reflexes'],
  STC: ['finishing', 'composure', 'offTheBall', 'pace', 'jumpingReach'],
  AML: ['pace', 'acceleration', 'offTheBall', 'workRate', 'stamina', 'crossing', 'dribbling'],
  AMR: ['pace', 'acceleration', 'offTheBall', 'workRate', 'stamina', 'crossing', 'dribbling'],
  DC: ['positioning', 'anticipation', 'concentration', 'jumpingReach', 'leadership'],
  DL: ['tackling', 'positioning', 'stamina', 'pace', 'acceleration', 'passing'],
  DR: ['tackling', 'positioning', 'stamina', 'pace', 'acceleration', 'passing'],
  DM: ['stamina', 'workRate', 'decisions', 'positioning', 'firstTouch', 'passing'],
  MC: ['stamina', 'workRate', 'decisions', 'positioning', 'firstTouch', 'passing'],
  AMC: ['stamina', 'workRate', 'decisions', 'positioning', 'firstTouch', 'passing'],
};

function hasAllArchetypeAttributes(
  slot: ExactPositionSlot,
  attributes: RecruitmentTarget['attributes'] | undefined,
): boolean {
  if (!attributes) return false;
  const raw = attributes as Record<string, number | undefined>;
  const keys = ARCHETYPE_PRIMARY_KEYS[slot];
  for (let i = 0; i < keys.length; i++) {
    const v = raw[keys[i]];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      return false;
    }
  }
  return true;
}

function computeHolisticFootballScore(
  player: PlayerRecord,
  positionRef: string,
  dnaScore: number | null,
  ipFitPct: number,
  oopFitPct: number,
  charMod: number,
  precomputedArchScore?: number,
): number {
  const archScore =
    precomputedArchScore ?? evaluatePlaybookArchetype(positionRef, player.attributes).score;
  const dualRole = ipFitPct * 0.6 + oopFitPct * 0.4;
  if (dnaScore === null) {
    return Math.round(((dualRole * 0.45 + archScore * 0.2) / 0.65 + charMod) * 10) / 10;
  }
  return Math.round((dualRole * 0.45 + dnaScore * 0.35 + archScore * 0.2 + charMod) * 10) / 10;
}

function findMinReleaseClause(target: RecruitmentTarget): number | undefined {
  const clauses = target.contractDetails?.releaseClauses;
  if (!clauses || clauses.length === 0) return undefined;
  let min: number | undefined;
  for (let i = 0; i < clauses.length; i++) {
    const rc = clauses[i];
    if (
      typeof rc.amount === 'number' &&
      Number.isFinite(rc.amount) &&
      rc.amount > 0 &&
      /minimum|release|relegation/i.test(rc.type || '')
    ) {
      if (min === undefined || rc.amount < min) min = rc.amount;
    }
  }
  return min;
}

interface TargetBudgetProfile {
  target: RecruitmentTarget;
  audit: SquadTransferAuditSummary;
  managedClubCountry?: string | null;
  currencySymbol: ReturnType<typeof resolveCurrencySymbol>;
  isInDebt: boolean;
  isOverWageCap: boolean;
  wageHeadroom: number | null;
  availableTransferCash: number;
  maxSoloWage: number;
  minReleaseClause: number | undefined;
  effectiveExpiryMonths: number;
  estimatedFee: number | null;
  knownDemandedWage: number;
  loanReferenceWage: number;
  dealRoute: ShortlistBudgetEvaluation['dealRoute'];
  expectedWagePw: number;
  loanParentWageBlocked: boolean;
}

interface BudgetGateNumericProbe {
  passesBudgetGate: boolean;
  feePasses: boolean;
  wagePasses: boolean;
  netWeeklyWageDelta: number | null;
  expectedWagePw: number;
  incumbentWage: number;
  incumbentMarketVal: number;
}

function extractTargetBudgetProfile(
  target: RecruitmentTarget,
  audit: SquadTransferAuditSummary,
  transferBudgetRemaining: number | null | undefined,
  managedClubCountry?: string | null,
  precomputedCurrencySymbol?: ReturnType<typeof resolveCurrencySymbol>,
): TargetBudgetProfile {
  const { clubProfile, leagueLevelCalibration, loanAdvice, tierBenchmarks } = audit;
  const currencySymbol =
    precomputedCurrencySymbol ??
    clubProfile.currencySymbol ??
    resolveCurrencySymbol(clubProfile.balanceLabel, clubProfile.wageComplianceLabel) ??
    DEFAULT_CURRENCY_SYMBOL;
  const isInDebt = clubProfile.isInDebt;
  const isOverWageCap = clubProfile.isMateriallyOverWageBudget;
  const wageHeadroom = clubProfile.wageHeadroomWeekly;

  // Resolve release clause if lower than valuation
  const minReleaseClause = findMinReleaseClause(target);

  const rawTransferVal = readValidTransferValue(target, { requirePositive: true });

  const effectiveExpiryMonths = resolveTargetContractExpiryMonths(target) ?? 0;
  const preContractWindowMonths = getPreContractWindowMonths(
    target.clubCountry,
    managedClubCountry,
  );

  let estimatedFee: number | null;
  if (
    target.isFreeAgent ||
    (effectiveExpiryMonths > 0 && effectiveExpiryMonths <= preContractWindowMonths)
  ) {
    estimatedFee = 0;
  } else if (minReleaseClause && (!rawTransferVal || minReleaseClause < rawTransferVal)) {
    estimatedFee = minReleaseClause;
  } else {
    estimatedFee = rawTransferVal;
  }

  const currentClubWage =
    typeof target.currentWagePw === 'number' &&
    Number.isFinite(target.currentWagePw) &&
    target.currentWagePw > 0
      ? Math.round(target.currentWagePw)
      : 0;
  const knownDemandedWage =
    typeof target.demandedWageEur === 'number' &&
    Number.isFinite(target.demandedWageEur) &&
    target.demandedWageEur > 0
      ? Math.round(target.demandedWageEur)
      : 0;
  const preferredTargetWage = resolveTargetExpectedWagePw(target) ?? 0;
  const loanReferenceWage = currentClubWage || knownDemandedWage;

  // Determine deal route & expected weekly wage (R781: prefer finite demandedWageEur > 0 over currentWagePw for permanent/pre-contract/free deals; keep loanReferenceWage separate for loan share & parent-club guardrails)
  let dealRoute: ShortlistBudgetEvaluation['dealRoute'] = 'cash_fee';
  let expectedWagePw = preferredTargetWage;

  const availableTransferCash =
    typeof transferBudgetRemaining === 'number' && Number.isFinite(transferBudgetRemaining)
      ? Math.max(0, transferBudgetRemaining)
      : isInDebt
        ? 0
        : Math.max(0, Math.round((clubProfile.balanceNum ?? 0) * 0.25));

  if (target.isFreeAgent) {
    dealRoute = 'free_agent';
    expectedWagePw = Math.max(
      0,
      Math.round(
        preferredTargetWage > 0
          ? preferredTargetWage
          : Math.min(
              tierBenchmarks.medianPaidWeeklyWage || 250,
              Math.max(120, Math.round((tierBenchmarks.medianPaidWeeklyWage || 250) * 0.85)),
            ),
      ),
    );
  } else if (effectiveExpiryMonths > 0 && effectiveExpiryMonths <= preContractWindowMonths) {
    dealRoute = 'pre_contract';
    expectedWagePw = preferredTargetWage;
  } else if (target.transferValueState === 'capped') {
    // R141: Never turn a Not For Sale player into a speculative £0 Loan Path
    dealRoute = 'not_for_sale';
  } else if (
    target.isLoanCandidate &&
    (isInDebt ||
      (typeof transferBudgetRemaining === 'number' &&
        estimatedFee !== null &&
        estimatedFee > transferBudgetRemaining) ||
      (estimatedFee !== null && estimatedFee > 15_000 && (clubProfile.balanceNum ?? 0) < 100_000))
  ) {
    dealRoute = 'loan_option';
    expectedWagePw = Math.min(
      loanAdvice.incomingLoanPriorities[0]?.maxWeeklyWageSharePw ??
        Math.round(loanReferenceWage * 0.35),
      Math.round(loanReferenceWage * 0.35),
    );
  } else {
    dealRoute = 'cash_fee';
    expectedWagePw = preferredTargetWage;
  }

  const maxSoloWage =
    wageHeadroom !== null
      ? Math.max(0, wageHeadroom)
      : Math.max(tierBenchmarks.p75PaidWeeklyWage, 250);

  // Lower-league debt guardrail: even loan candidates whose parent wage is huge (> 3.5x squad p75) won't realistically come on 0-30% share
  const loanParentWageBlocked =
    dealRoute === 'loan_option' &&
    loanReferenceWage > Math.max(1500, (tierBenchmarks.p75PaidWeeklyWage || 400) * 4.5) &&
    (isInDebt ||
      leagueLevelCalibration.divisionMedianWeeklyWage === null ||
      leagueLevelCalibration.divisionMedianWeeklyWage < 600);

  return {
    target,
    audit,
    managedClubCountry,
    currencySymbol,
    isInDebt,
    isOverWageCap,
    wageHeadroom,
    availableTransferCash,
    maxSoloWage,
    minReleaseClause,
    effectiveExpiryMonths,
    estimatedFee,
    knownDemandedWage,
    loanReferenceWage,
    dealRoute,
    expectedWagePw,
    loanParentWageBlocked,
  };
}

function probeBudgetGateNumeric(
  profile: TargetBudgetProfile,
  incumbent: PlayerRecord | null,
): BudgetGateNumericProbe {
  const {
    isInDebt,
    isOverWageCap,
    wageHeadroom,
    availableTransferCash,
    maxSoloWage,
    estimatedFee,
    dealRoute,
    expectedWagePw,
    loanParentWageBlocked,
  } = profile;

  const incumbentWage = incumbent ? Math.max(0, incumbent.wagePw || 0) : 0;
  const incumbentMarketVal = incumbent
    ? (readValidMarketValue(incumbent, { requirePositive: true }) ?? 0)
    : 0;

  const netWeeklyWageDelta =
    incumbent && Number.isFinite(expectedWagePw) && expectedWagePw > 0
      ? expectedWagePw - incumbentWage
      : null;

  // Strict Club Budget Gate — 1) Fee Check
  let feePasses = true;
  if (dealRoute === 'not_for_sale') {
    feePasses = false;
  } else if (dealRoute === 'cash_fee') {
    if (estimatedFee === null) {
      if (isInDebt || availableTransferCash <= 0) {
        feePasses = false;
      }
    } else {
      const fundedBySale =
        !isInDebt &&
        incumbentMarketVal > 0 &&
        incumbentMarketVal + availableTransferCash >= estimatedFee;
      if (
        (isInDebt && estimatedFee > 0) ||
        (estimatedFee > availableTransferCash && !fundedBySale)
      ) {
        feePasses = false;
      }
    }
  }

  // Strict Club Budget Gate — 2) Wage Check
  let wagePasses = true;
  if (isOverWageCap) {
    if ((incumbent && expectedWagePw > incumbentWage) || (!incumbent && expectedWagePw > 120)) {
      wagePasses = false;
    }
  } else if (wageHeadroom !== null) {
    const allowedWage = incumbent ? Math.max(0, wageHeadroom + incumbentWage) : maxSoloWage;
    const ceiling = isInDebt ? allowedWage : Math.round(allowedWage * 1.1);
    if (expectedWagePw > ceiling && expectedWagePw > 0) {
      wagePasses = false;
    }
  }

  if (loanParentWageBlocked) {
    wagePasses = false;
  }

  return {
    passesBudgetGate: feePasses && wagePasses,
    feePasses,
    wagePasses,
    netWeeklyWageDelta,
    expectedWagePw,
    incumbentWage,
    incumbentMarketVal,
  };
}

const UNCOMPUTED = Symbol('shortlistUncomputed');

function formatBudgetFeeLabel(profile: TargetBudgetProfile): string {
  const { currencySymbol, dealRoute, effectiveExpiryMonths, minReleaseClause, estimatedFee } =
    profile;
  if (dealRoute === 'free_agent') {
    return `${formatExactMoney(0, currencySymbol)} Free Transfer`;
  }
  if (dealRoute === 'pre_contract') {
    return `${formatExactMoney(0, currencySymbol)} Pre-Contract (${effectiveExpiryMonths}m left)`;
  }
  if (dealRoute === 'not_for_sale') {
    return 'Not For Sale';
  }
  if (dealRoute === 'loan_option') {
    return `Loan Enquiry · 1-Yr Cover (${estimatedFee ? `Val ${formatClubMoney(estimatedFee, currencySymbol)}` : 'Club'} · terms unverified)`;
  }
  if (minReleaseClause && estimatedFee === minReleaseClause) {
    return `Clause ${formatClubMoney(minReleaseClause, currencySymbol)}`;
  }
  if (estimatedFee !== null && estimatedFee > 0) {
    return `Est. ${formatClubMoney(estimatedFee, currencySymbol)}`;
  }
  return 'Transfer Fee Required';
}

function formatBudgetSummaryText(
  profile: TargetBudgetProfile,
  incumbent: PlayerRecord | null,
  probe: BudgetGateNumericProbe,
  feeLabel: string,
  pendingBidsWarning: string | null,
): string {
  const {
    target,
    audit,
    currencySymbol,
    isInDebt,
    isOverWageCap,
    wageHeadroom,
    availableTransferCash,
    effectiveExpiryMonths,
    estimatedFee,
    knownDemandedWage,
    loanReferenceWage,
    dealRoute,
    expectedWagePw,
    loanParentWageBlocked,
  } = profile;
  const { clubProfile, leagueLevelCalibration } = audit;
  const { passesBudgetGate, feePasses, wagePasses, netWeeklyWageDelta, incumbentWage } = probe;

  if (passesBudgetGate) {
    let summary: string;
    if (dealRoute === 'free_agent') {
      const zeroFeeLabel = formatExactMoney(0, currencySymbol);
      summary =
        knownDemandedWage > 0 && incumbent
          ? `${zeroFeeLabel} fee · est. ${formatWeeklyWage(expectedWagePw, currencySymbol)} (${netWeeklyWageDelta !== null && netWeeklyWageDelta <= 0 ? `saves ${formatCompactWeeklyWageOrZero(Math.abs(netWeeklyWageDelta), currencySymbol)} vs ${incumbent.name}` : `within budget`})`
          : `${zeroFeeLabel} Free Transfer · offer 2-week trial & Ask Agent in FM27 (wage demand & interest unverified)`;
    } else if (dealRoute === 'pre_contract') {
      const zeroFeeLabel = formatExactMoney(0, currencySymbol);
      const wagePart =
        loanReferenceWage > 0
          ? `current club wage ${formatWeeklyWage(loanReferenceWage, currencySymbol)}`
          : 'current club wage unlisted';
      summary = `${zeroFeeLabel} Pre-Contract (${effectiveExpiryMonths}m left) · ${wagePart} (check domestic rules, interest & wage demand)`;
    } else if (dealRoute === 'loan_option') {
      const wagePart =
        loanReferenceWage > 0
          ? `parent club wage ${formatWeeklyWage(loanReferenceWage, currencySymbol)}`
          : 'parent club wage unlisted';
      summary = `1-season loan enquiry only · ${wagePart} (loan listing, wage %, monthly fees & interest unverified)`;
    } else {
      const wagePart =
        loanReferenceWage > 0
          ? `current club wage ${formatWeeklyWage(loanReferenceWage, currencySymbol)}`
          : 'current club wage unlisted';
      summary =
        estimatedFee === null
          ? `${feeLabel} (transfer fee unverified — confirm asking price before bidding) · ${wagePart} (wage demand & interest unverified)`
          : `${feeLabel} · ${wagePart} (wage demand & interest unverified)`;
    }
    return pendingBidsWarning ? `${summary} · ${pendingBidsWarning}` : summary;
  }

  let feeBlockReason: string | null = null;
  if (!feePasses) {
    if (dealRoute === 'not_for_sale') {
      feeBlockReason = `${target.currentClub || 'His club'} lists him as Not For Sale`;
    } else if (estimatedFee === null) {
      feeBlockReason = isInDebt
        ? `Transfer fee is required but unvalued — blocked while club is in ${clubProfile.balanceLabel} debt`
        : `Transfer fee is required but unvalued — no available transfer budget (${formatExactMoney(0, currencySymbol)}) to fund a cash deal`;
    } else if (isInDebt && estimatedFee > 0) {
      feeBlockReason = `Cash fee (${formatClubMoney(estimatedFee, currencySymbol)}) blocked while club is in ${clubProfile.balanceLabel} debt`;
    } else {
      feeBlockReason = `Est. fee (${formatClubMoney(estimatedFee, currencySymbol)}) exceeds available transfer budget (${formatClubMoney(availableTransferCash, currencySymbol)})`;
    }
  }

  let wageBlockReason: string | null = null;
  if (!feeBlockReason && !wagePasses) {
    if (loanParentWageBlocked) {
      wageBlockReason = `Parent club wage (${formatWeeklyWage(loanReferenceWage, currencySymbol)}) is far above ${leagueLevelCalibration.competitionName} scale`;
    } else if (isOverWageCap) {
      wageBlockReason = incumbent
        ? `Wage (${formatWeeklyWage(expectedWagePw, currencySymbol)}) is ${formatSignedWeeklyWageDelta(expectedWagePw - incumbentWage, currencySymbol, 'compact')} higher than ${incumbent.name} while over wage cap`
        : `Wage (${formatWeeklyWage(expectedWagePw, currencySymbol)}) adds payroll while ${clubProfile.wageComplianceLabel}`;
    } else {
      wageBlockReason = incumbent
        ? `Wage (${formatWeeklyWage(expectedWagePw, currencySymbol)}) exceeds headroom even after offloading ${incumbent.name} (${formatCompactWeeklyWageOrZero(incumbentWage, currencySymbol)})`
        : `Wage (${formatWeeklyWage(expectedWagePw, currencySymbol)}) exceeds remaining weekly headroom (${formatCompactWeeklyWageOrZero(Math.max(0, wageHeadroom ?? 0), currencySymbol)})`;
    }
  }

  return feeBlockReason || wageBlockReason || 'Outside current club budget';
}

function formatBudgetWhenViableNote(
  profile: TargetBudgetProfile,
  incumbent: PlayerRecord | null,
  probe: BudgetGateNumericProbe,
): string | null {
  if (probe.passesBudgetGate) return null;
  const { target, managedClubCountry, currencySymbol, effectiveExpiryMonths } = profile;
  const { feePasses, wagePasses, incumbentWage } = probe;
  const monthsToBosman = !feePasses
    ? getMonthsUntilPreContractWindow(effectiveExpiryMonths, target.clubCountry, managedClubCountry)
    : null;
  if (monthsToBosman !== null) {
    return isAgeAtMost(target.age, 23)
      ? `Check if loan-listed for a 1-season stopgap (ask parent club for terms), or revisit in ${monthsToBosman}m near his pre-contract window.`
      : `Revisit in ${monthsToBosman}m for a pre-contract check, or once club debt/transfer budget clears.`;
  }
  if (!wagePasses) {
    return incumbent
      ? `Only viable after offloading ${incumbent.name} (${formatCompactWeeklyWageOrZero(incumbentWage, currencySymbol)}) or clearing surplus wages first.`
      : `Only viable once surplus wages are actually cleared from the payroll.`;
  }
  return null;
}

const SHORTLIST_BUDGET_STATE = Symbol('shortlistBudgetState');

interface ShortlistBudgetLazyState {
  readonly profile: TargetBudgetProfile;
  readonly incumbent: PlayerRecord | null;
  readonly probe: BudgetGateNumericProbe;
  readonly cashAfterPending: number;
  feeLabel: string | typeof UNCOMPUTED;
  budgetSummary: string | typeof UNCOMPUTED;
  whenViableNote: string | null | typeof UNCOMPUTED;
  pendingBidsWarning: string | null | typeof UNCOMPUTED;
}

class LazyShortlistBudgetEvaluation implements ShortlistBudgetEvaluation {
  readonly passesBudgetGate: boolean;
  readonly dealRoute: ShortlistBudgetEvaluation['dealRoute'];
  estimatedFee: number | null;
  readonly expectedWagePw: number;
  readonly netWeeklyWageDelta: number | null;
  readonly pendingBidsExhaustBudget?: boolean;
  readonly [SHORTLIST_BUDGET_STATE]: ShortlistBudgetLazyState;

  // Prototype getter type declarations (defined as configurable, enumerable on prototype below)
  declare readonly feeLabel: string;
  declare readonly budgetSummary: string;
  declare readonly whenViableNote: string | null;
  declare readonly pendingBidsWarning: string | null | undefined;

  constructor(
    passesBudgetGate: boolean,
    dealRoute: ShortlistBudgetEvaluation['dealRoute'],
    estimatedFee: number | null,
    expectedWagePw: number,
    netWeeklyWageDelta: number | null,
    pendingBidsExhaustBudget: boolean,
    lazyState: ShortlistBudgetLazyState,
  ) {
    this.passesBudgetGate = passesBudgetGate;
    this.dealRoute = dealRoute;
    this.estimatedFee = estimatedFee;
    this.expectedWagePw = expectedWagePw;
    this.netWeeklyWageDelta = netWeeklyWageDelta;
    if (pendingBidsExhaustBudget) {
      this.pendingBidsExhaustBudget = true;
    }
    this[SHORTLIST_BUDGET_STATE] = lazyState;
  }

  toJSON(): ShortlistBudgetEvaluation {
    const result: ShortlistBudgetEvaluation = {
      passesBudgetGate: this.passesBudgetGate,
      dealRoute: this.dealRoute,
      estimatedFee: this.estimatedFee,
      feeLabel: this.feeLabel,
      expectedWagePw: this.expectedWagePw,
      netWeeklyWageDelta: this.netWeeklyWageDelta,
      budgetSummary: this.budgetSummary,
      whenViableNote: this.whenViableNote,
    };
    if (this.pendingBidsExhaustBudget) {
      result.pendingBidsExhaustBudget = true;
      result.pendingBidsWarning = this.pendingBidsWarning;
    }
    return result;
  }
}

Object.defineProperties(LazyShortlistBudgetEvaluation.prototype, {
  feeLabel: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistBudgetEvaluation): string {
      const state = this[SHORTLIST_BUDGET_STATE];
      if (state.feeLabel === UNCOMPUTED) {
        state.feeLabel = formatBudgetFeeLabel(state.profile);
      }
      return state.feeLabel;
    },
  },
  budgetSummary: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistBudgetEvaluation): string {
      const state = this[SHORTLIST_BUDGET_STATE];
      if (state.budgetSummary === UNCOMPUTED) {
        state.budgetSummary = formatBudgetSummaryText(
          state.profile,
          state.incumbent,
          state.probe,
          this.feeLabel,
          this.pendingBidsExhaustBudget ? (this.pendingBidsWarning ?? null) : null,
        );
      }
      return state.budgetSummary;
    },
  },
  whenViableNote: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistBudgetEvaluation): string | null {
      const state = this[SHORTLIST_BUDGET_STATE];
      if (state.whenViableNote === UNCOMPUTED) {
        state.whenViableNote = formatBudgetWhenViableNote(
          state.profile,
          state.incumbent,
          state.probe,
        );
      }
      return state.whenViableNote;
    },
  },
  pendingBidsWarning: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistBudgetEvaluation): string | null | undefined {
      if (!this.pendingBidsExhaustBudget) return undefined;
      const state = this[SHORTLIST_BUDGET_STATE];
      if (state.pendingBidsWarning === UNCOMPUTED) {
        state.pendingBidsWarning = `Open bids leave ${formatClubMoney(state.cashAfterPending, state.profile.currencySymbol)} — this signing would exceed budget if pending bids complete`;
      }
      return state.pendingBidsWarning;
    },
  },
});

function finalizeBudgetEvaluation(
  profile: TargetBudgetProfile,
  incumbent: PlayerRecord | null,
  probe: BudgetGateNumericProbe,
  pendingBidsTransferBudgetRemaining?: number | null,
): ShortlistBudgetEvaluation {
  const { isInDebt, estimatedFee, dealRoute, expectedWagePw } = profile;
  const { passesBudgetGate, netWeeklyWageDelta, incumbentMarketVal } = probe;

  let pendingBidsExhaustBudget = false;
  let cashAfterPending = 0;
  if (
    passesBudgetGate &&
    dealRoute === 'cash_fee' &&
    typeof pendingBidsTransferBudgetRemaining === 'number' &&
    Number.isFinite(pendingBidsTransferBudgetRemaining) &&
    (estimatedFee ?? 0) > 0
  ) {
    const reqFee = estimatedFee ?? 0;
    cashAfterPending = Math.max(0, pendingBidsTransferBudgetRemaining);
    const fundedBySaleAfterPending =
      !isInDebt && incumbentMarketVal > 0 && incumbentMarketVal + cashAfterPending >= reqFee;
    if (reqFee > cashAfterPending && !fundedBySaleAfterPending) {
      pendingBidsExhaustBudget = true;
    }
  }

  return new LazyShortlistBudgetEvaluation(
    passesBudgetGate,
    dealRoute,
    estimatedFee,
    expectedWagePw,
    netWeeklyWageDelta,
    pendingBidsExhaustBudget,
    {
      profile,
      incumbent,
      probe,
      cashAfterPending,
      feeLabel: UNCOMPUTED,
      budgetSummary: UNCOMPUTED,
      whenViableNote: UNCOMPUTED,
      pendingBidsWarning: UNCOMPUTED,
    },
  );
}

interface BucketPlayersEntry {
  need: PositionalSigningNeed | null;
  starters: PlayerRecord[];
  backups: PlayerRecord[];
  exitCandidates: PlayerTransferAdvice[];
  exitPlayers: PlayerRecord[];
  hasReplaceBeforeSelling: boolean;
  hasLetExpireExit: boolean;
}

const EMPTY_BUCKET_PLAYERS_ENTRY: BucketPlayersEntry = {
  need: null,
  starters: [],
  backups: [],
  exitCandidates: [],
  exitPlayers: [],
  hasReplaceBeforeSelling: false,
  hasLetExpireExit: false,
};

function buildBucketPlayersIndex(
  audit: SquadTransferAuditSummary,
): Map<PositionBucketCode, BucketPlayersEntry> {
  const index = new Map<PositionBucketCode, BucketPlayersEntry>();

  for (const need of audit.positionalNeeds) {
    if (!index.has(need.code)) {
      const activeSeniors = (need.seniorPrimaryPlayers || []).filter(
        (p) =>
          p.status !== 'Surplus' && !/surplus/i.test(p.contractDetails?.promisedPlayingTime || ''),
      );
      const starterSlots = need.code === 'CB' || need.code === 'CM' || need.code === 'W' ? 2 : 1;
      index.set(need.code, {
        need,
        starters: activeSeniors.slice(0, starterSlots),
        backups: activeSeniors.slice(starterSlots),
        exitCandidates: [],
        exitPlayers: [],
        hasReplaceBeforeSelling: false,
        hasLetExpireExit: false,
      });
    }
  }

  for (const advice of audit.playerAdvice) {
    if (
      advice.squadTier === 'senior' &&
      (advice.verdict === 'Replace Before Selling' ||
        advice.verdict === 'Sell / Transfer List' ||
        advice.verdict === 'Let Expire')
    ) {
      let entry = index.get(advice.primaryBucketCode);
      if (!entry) {
        entry = {
          need: null,
          starters: [],
          backups: [],
          exitCandidates: [],
          exitPlayers: [],
          hasReplaceBeforeSelling: false,
          hasLetExpireExit: false,
        };
        index.set(advice.primaryBucketCode, entry);
      }
      entry.exitCandidates.push(advice);
      entry.exitPlayers.push(advice.player);
      if (advice.verdict === 'Replace Before Selling') entry.hasReplaceBeforeSelling = true;
      else if (advice.verdict === 'Let Expire') entry.hasLetExpireExit = true;
    }
  }

  return index;
}

interface StaticTargetSquadMatch {
  readonly need: PositionalSigningNeed | null;
  readonly hasReplace: boolean;
  readonly hasExpire: boolean;
  readonly starter: {
    player: PlayerRecord;
    delta: number;
    trailsOnBothFitAndDna: boolean;
  } | null;
  readonly backup: {
    player: PlayerRecord;
    delta: number;
    isExitSlot: boolean;
  } | null;
  readonly beatsStarter: boolean;
  readonly meetsBase: boolean;
  readonly youngSucc: boolean;
  readonly incumbent: PlayerRecord | null;
  readonly roleLabel: ShortlistTargetAdvice['incumbentRoleLabel'];
  readonly delta: number | null;
  readonly charBit: string;
}

function formatAttrEdgeText(comparison: TargetVsStarterComparison | null): string {
  const axes = comparison?.radarAxes;
  if (!axes || axes.length === 0) return '';
  const edges = axes
    .filter((a) => a.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 3)
    .map((a) => `${a.label} +${a.delta}`);
  return edges.length > 0 ? ` (${edges.join(', ')})` : '';
}

const TIER_BASE_SCORE: Record<ShortlistRecommendationTier, number> = {
  direct_xi_upgrade: 1000,
  fills_gap_now: 800,
  cheaper_squad_upgrade: 650,
  future_succession: 500,
  monitor_budget_blocked: 250,
  below_squad_level: 50,
};

interface StaticTargetFootballProfile {
  readonly synthetic: PlayerRecord;
  readonly exactSlot: ExactPositionSlot;
  readonly bucketCode: PositionBucketCode;
  readonly ipRole: string;
  readonly oopRole: string;
  readonly ipFit: number;
  readonly oopFit: number;
  readonly dna: number | null;
  readonly archetype: PlaybookArchetypeMatch;
  readonly character: ShortlistCharacterEvaluation;
  readonly holistic: number;
}

interface SquadStaticCacheEntry {
  readonly bench: DivisionBenchmarks | null;
  readonly dnaKey: string;
  readonly roleKey: string;
  readonly squad: readonly PlayerRecord[];
  readonly buckets: ReturnType<typeof buildBucketPlayersIndex>;
  readonly baseCache: Map<
    string,
    { dna: number | null; ipFit: number; oopFit: number; charMod: number }
  >;
  readonly scoreCache: Map<
    string,
    { score: number; dna: number | null; ipFit: number; oopFit: number }
  >;
  readonly archCache: Map<string, PlaybookArchetypeMatch>;
  readonly targetProfiles: WeakMap<RecruitmentTarget, StaticTargetFootballProfile>;
  readonly matchCache: WeakMap<RecruitmentTarget, StaticTargetSquadMatch>;
}

interface ShortlistContextCacheEntry {
  readonly divisionBenchmarks: DivisionBenchmarks | null;
  readonly lastMatchTactic: LastMatchTacticBlueprint | null;
  readonly clubDnaWeightsKey: string;
  readonly customRoleWeightsKey: string;
  readonly transferBudgetRemaining: number | null;
  readonly pendingBidsTransferBudgetRemaining: number | null;
  readonly managedClubCountry: string | null;
  readonly gameDateIso: string | null;
  readonly squadPlayers: readonly PlayerRecord[];
  readonly squadStatic: SquadStaticCacheEntry;
  readonly currencySymbol: ReturnType<typeof resolveCurrencySymbol>;
  readonly targetAdviceCache: WeakMap<RecruitmentTarget, ShortlistTargetAdvice>;
}

const MAX_CONTEXT_CACHE_ENTRIES_PER_AUDIT = 4;
const SHORTLIST_EVAL_CACHE = new WeakMap<SquadTransferAuditSummary, ShortlistContextCacheEntry[]>();
const SHORTLIST_SQUAD_STATIC_CACHE = new WeakMap<
  SquadTransferAuditSummary,
  SquadStaticCacheEntry[]
>();

function getOrCreateCacheList<K extends object, V>(map: WeakMap<K, V[]>, key: K): V[] {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  return list;
}

function pushBounded<T>(list: T[], item: T): T {
  if (list.length >= MAX_CONTEXT_CACHE_ENTRIES_PER_AUDIT) list.shift();
  list.push(item);
  return item;
}

function getOrCreateSquadStaticCache(
  audit: SquadTransferAuditSummary,
  bench: DivisionBenchmarks | null,
  dnaKey: string,
  roleKey: string,
  squad: readonly PlayerRecord[],
): SquadStaticCacheEntry {
  const entries = getOrCreateCacheList(SHORTLIST_SQUAD_STATIC_CACHE, audit);
  const hit = entries.find(
    (e) => e.bench === bench && e.dnaKey === dnaKey && e.roleKey === roleKey && e.squad === squad,
  );
  if (hit) return hit;
  return pushBounded(entries, {
    bench,
    dnaKey,
    roleKey,
    squad,
    buckets: buildBucketPlayersIndex(audit),
    baseCache: new Map(),
    scoreCache: new Map(),
    archCache: new Map(),
    targetProfiles: new WeakMap(),
    matchCache: new WeakMap(),
  });
}

function serializeClubDnaWeightsKey(weights: ClubDnaPillarWeights | undefined): string {
  return weights
    ? `${weights.physicalIntensity}|${weights.technicalSecurity}|${weights.tacticalDiscipline}|${weights.aerialDominance}`
    : '';
}

function serializeCustomRoleWeightsKey(weights: RoleWeightOverridesMap | null | undefined): string {
  return weights && Object.keys(weights).length > 0 ? JSON.stringify(weights) : '';
}

type ShortlistContextLookupOptions = Omit<EvaluateShortlistOptions, 'shortlistTargets'>;

function findShortlistContextCacheEntry(
  entries: readonly ShortlistContextCacheEntry[],
  options: ShortlistContextLookupOptions,
  clubDnaWeightsKey: string,
  customRoleWeightsKey: string,
): ShortlistContextCacheEntry | undefined {
  return entries.find(
    (e) =>
      e.divisionBenchmarks === (options.divisionBenchmarks ?? null) &&
      e.lastMatchTactic === (options.lastMatchTactic ?? null) &&
      e.clubDnaWeightsKey === clubDnaWeightsKey &&
      e.customRoleWeightsKey === customRoleWeightsKey &&
      Object.is(e.transferBudgetRemaining, options.transferBudgetRemaining ?? null) &&
      Object.is(
        e.pendingBidsTransferBudgetRemaining,
        options.pendingBidsTransferBudgetRemaining ?? null,
      ) &&
      e.managedClubCountry === (options.managedClubCountry ?? null) &&
      e.gameDateIso === (options.gameDateIso ?? null) &&
      e.squadPlayers === options.squadPlayers,
  );
}

function getOrCreateShortlistContextCache(
  options: ShortlistContextLookupOptions,
): ShortlistContextCacheEntry {
  const {
    audit,
    squadPlayers,
    divisionBenchmarks = null,
    lastMatchTactic = null,
    clubDnaWeights,
    customRoleWeights = null,
    transferBudgetRemaining = null,
    pendingBidsTransferBudgetRemaining = null,
    managedClubCountry = null,
    gameDateIso = null,
  } = options;
  const clubDnaWeightsKey = serializeClubDnaWeightsKey(clubDnaWeights);
  const customRoleWeightsKey = serializeCustomRoleWeightsKey(customRoleWeights);
  const entries = getOrCreateCacheList(SHORTLIST_EVAL_CACHE, audit);
  const hit = findShortlistContextCacheEntry(
    entries,
    options,
    clubDnaWeightsKey,
    customRoleWeightsKey,
  );
  if (hit) return hit;

  return pushBounded(entries, {
    divisionBenchmarks,
    lastMatchTactic,
    clubDnaWeightsKey,
    customRoleWeightsKey,
    transferBudgetRemaining,
    pendingBidsTransferBudgetRemaining,
    managedClubCountry,
    gameDateIso,
    squadPlayers,
    squadStatic: getOrCreateSquadStaticCache(
      audit,
      divisionBenchmarks,
      clubDnaWeightsKey,
      customRoleWeightsKey,
      squadPlayers,
    ),
    currencySymbol:
      audit.clubProfile.currencySymbol ??
      resolveCurrencySymbol(audit.clubProfile.balanceLabel, audit.clubProfile.wageComplianceLabel),
    targetAdviceCache: new WeakMap(),
  });
}

/**
 * Checks whether `SHORTLIST_EVAL_CACHE` already holds a warm context entry
 * (and cached per-target advice for every target in `shortlistTargets`, when provided)
 * without mutating caches or scoring any targets.
 */
export function hasWarmShortlistEvaluationCache(
  options: ShortlistContextLookupOptions & {
    shortlistTargets?: readonly RecruitmentTarget[];
  },
): boolean {
  const entries = SHORTLIST_EVAL_CACHE.get(options.audit);
  if (!entries || entries.length === 0) return false;
  const entry = findShortlistContextCacheEntry(
    entries,
    options,
    serializeClubDnaWeightsKey(options.clubDnaWeights),
    serializeCustomRoleWeightsKey(options.customRoleWeights),
  );
  if (!entry) return false;
  const { shortlistTargets } = options;
  if (!shortlistTargets || shortlistTargets.length === 0) return true;
  for (let i = 0; i < shortlistTargets.length; i++) {
    if (!entry.targetAdviceCache.has(shortlistTargets[i])) return false;
  }
  return true;
}

function createEmptyByBucket(): Record<PositionBucketCode, ShortlistTargetAdvice[]> {
  return { GK: [], RB: [], CB: [], LB: [], DM: [], CM: [], AM: [], W: [], ST: [] };
}

export const SHORTLIST_SYNC_EVAL_THRESHOLD = 500;
const SHORTLIST_ASYNC_SLICE_BUDGET_MS = 16;

export interface EvaluateShortlistAsyncOptions {
  signal?: AbortSignal;
  sliceBudgetMs?: number;
  onProgress?: (progress: { processed: number; total: number }) => void;
}

interface ShortlistDetailNarratives {
  howFitsNow: string;
  howFitsFuture: string;
  whyUpgradeOrHold: string;
  dealStructureAdvice: string;
}

interface ShortlistNarrativeState {
  hasReplaceBeforeSelling: boolean;
  beatsStarterClearly: boolean;
  hasKnownTargetWage: boolean;
  isSuccessionGap: boolean;
  charBit: string;
  formationLabel: string;
  competitionName: string;
  currencySymbol: ReturnType<typeof resolveCurrencySymbol>;
  targetArchetype: PlaybookArchetypeMatch;
  getStarterArchetype: (
    player: PlayerRecord,
    exactSlot: ExactPositionSlot,
    primaryPosition: string,
  ) => PlaybookArchetypeMatch;
  comparison: TargetVsStarterComparison | null | typeof UNCOMPUTED;
  headline: string | null;
  details: ShortlistDetailNarratives | null;
}

const SHORTLIST_NARRATIVE_STATE = Symbol('shortlistNarrativeState');

function buildShortlistTargetHeadline(
  advice: ShortlistTargetAdvice,
  state: ShortlistNarrativeState,
): string {
  const { target, bucketCode, tier, targetIncumbent, budget, matchedNeed: need } = advice;
  const { hasReplaceBeforeSelling, beatsStarterClearly, currencySymbol } = state;

  if (tier === 'direct_xi_upgrade' && targetIncumbent) {
    return `Direct First-Team Upgrade on ${targetIncumbent.name} (${bucketCode})`;
  }
  if (tier === 'fills_gap_now') {
    return hasReplaceBeforeSelling && targetIncumbent
      ? `Unlocks Selling ${targetIncumbent.name} & Covers ${bucketCode} Now`
      : `Plugs Immediate ${bucketCode} Depth Gap (${need?.effectiveReadyCount ?? 0}/${need?.idealMin ?? 2} Ready)`;
  }
  if (tier === 'cheaper_squad_upgrade' && targetIncumbent) {
    const savedPw = Math.abs(budget.netWeeklyWageDelta ?? 0);
    return `Cheaper ${bucketCode} Upgrade vs ${targetIncumbent.name} (Saves ${formatWeeklyWage(savedPw, currencySymbol)})`;
  }
  if (tier === 'future_succession') {
    return `U23 ${bucketCode} Successor for Next 12–24 Months (Age ${formatAge(target.age)})`;
  }
  if (tier === 'monitor_budget_blocked') {
    return targetIncumbent && beatsStarterClearly
      ? `Football Upgrade on ${targetIncumbent.name} — Blocked by Club Budget Today`
      : `Strong ${bucketCode} Fit — Outside Current Club Budget`;
  }
  return need?.status === 'Promote Internal'
    ? `Skip — Promote Ready U21 at ${bucketCode} Instead`
    : `No Clear Upgrade Over Current ${bucketCode} Options`;
}

function buildShortlistTargetDetailNarratives(
  advice: ShortlistTargetAdvice,
  state: ShortlistNarrativeState,
): ShortlistDetailNarratives {
  const {
    target,
    syntheticPlayer: synthetic,
    bucketCode,
    tier,
    bestIpRole,
    bestOopRole,
    ipRoleFitPct,
    oopRoleFitPct,
    targetIncumbent,
    footballDelta,
    budget,
    character,
    matchedNeed: need,
  } = advice;
  const {
    beatsStarterClearly,
    hasKnownTargetWage,
    isSuccessionGap,
    charBit,
    formationLabel,
    competitionName,
    currencySymbol,
  } = state;
  const attrEdgeText = formatAttrEdgeText(advice.comparison);

  let howFitsNow = '';
  let howFitsFuture = '';
  let whyUpgradeOrHold = '';
  let dealStructureAdvice = '';

  const validTargetAge = readValidAge(target.age);
  const validIncumbentAge = targetIncumbent ? readValidAge(targetIncumbent.age) : null;

  if (tier === 'direct_xi_upgrade' && targetIncumbent) {
    const wagePhrase = !hasKnownTargetWage
      ? 'within budget (wage TBD)'
      : budget.netWeeklyWageDelta !== null && budget.netWeeklyWageDelta < 0
        ? `saving ${formatWeeklyWage(Math.abs(budget.netWeeklyWageDelta), currencySymbol)}`
        : budget.netWeeklyWageDelta === 0
          ? 'on matching wages'
          : `for ${formatSignedWeeklyWageDelta(budget.netWeeklyWageDelta ?? 0, currencySymbol, 'compact')} within budget`;
    const safeDelta = footballDelta ?? 0;
    const deltaPhrase =
      safeDelta > 0
        ? `Beats ${targetIncumbent.name} by +${safeDelta.toFixed(1)} overall role/DNA score`
        : `Matches ${targetIncumbent.name} on overall role/DNA score (${safeDelta.toFixed(1)})`;
    howFitsNow = `Steps straight into your ${formationLabel} starting XI as ${bestIpRole} (IP ${ipRoleFitPct}%) / ${bestOopRole} (OOP ${oopRoleFitPct}%), directly improving on ${targetIncumbent.name}${attrEdgeText} while ${wagePhrase}.`;
    howFitsFuture =
      validTargetAge === null
        ? `Age not decoded — verify his age curve before committing to a long contract.`
        : validTargetAge <= 23
          ? `At Age ${validTargetAge} (${character.personalityLabel}), he locks down ${bucketCode} for the next 3+ seasons with strong development and resale upside.`
          : validTargetAge <= 27
            ? `Entering his peak years (Age ${validTargetAge}, ${character.personalityLabel}) — gives immediate reliability over the next 2–3 seasons.`
            : `Experienced bridge (Age ${validTargetAge}) — raises your matchday floor right now while you develop a U23 successor behind him.`;
    whyUpgradeOrHold = `${deltaPhrase}${attrEdgeText}${charBit}. ${budget.budgetSummary}.`;
  } else if (tier === 'fills_gap_now') {
    howFitsNow = `Fills an open first-team ${bucketCode} slot immediately in your ${formationLabel} as ${bestIpRole} (IP ${ipRoleFitPct}%) / ${bestOopRole} (OOP ${oopRoleFitPct}%), meeting your ${competitionName} standard without stretching finances.`;
    howFitsFuture =
      validTargetAge === null
        ? `Age not decoded — verify his age curve before committing to a long contract.`
        : validTargetAge <= 23
          ? `Age ${validTargetAge} (${character.personalityLabel}) — can grow from rotation cover into a multi-season starter.`
          : `Age ${validTargetAge} (${character.personalityLabel}) — stabilises ${bucketCode} depth this season while keeping wage commitments disciplined.`;
    whyUpgradeOrHold = `Directly resolves your ${bucketCode} shortage${attrEdgeText}${charBit}. ${budget.budgetSummary}.`;
  } else if (tier === 'cheaper_squad_upgrade' && targetIncumbent) {
    const savedPw = Math.abs(budget.netWeeklyWageDelta ?? 0);
    howFitsNow = `Replaces ${targetIncumbent.name} (${formatCompactWeeklyWageOrZero(targetIncumbent.wagePw, currencySymbol)}) in the ${bucketCode} rotation as ${bestIpRole} / ${bestOopRole} (${ipRoleFitPct}% IP fit) while trimming ${formatWeeklyWage(savedPw, currencySymbol)} off payroll.`;
    howFitsFuture =
      validTargetAge !== null && validIncumbentAge !== null && validTargetAge < validIncumbentAge
        ? `${validIncumbentAge - validTargetAge} years younger than ${targetIncumbent.name} — lowers squad age and wage bill simultaneously.`
        : `Keeps matchday cover intact on leaner wages so funds can go toward priority starters.`;
    whyUpgradeOrHold = `Matches or improves on ${targetIncumbent.name}${attrEdgeText} at lower weekly cost${charBit}. ${budget.budgetSummary}.`;
  } else if (tier === 'future_succession') {
    const validDet = readValidAttribute(synthetic.attributes?.determination);
    const detSuffix = validDet !== null ? `, Det ${validDet}/20` : '';
    howFitsNow = `Joins as rotational ${bucketCode} cover (${bestIpRole} IP ${ipRoleFitPct}% / ${bestOopRole} OOP ${oopRoleFitPct}%) to learn your ${formationLabel} without blocking your current starter.`;
    howFitsFuture =
      budget.dealRoute === 'loan_option'
        ? `Loan enquiry is strictly a 1-season stopgap (extensions are rare and you do not own the resale asset) unless you negotiate an affordable optional future fee.`
        : isSuccessionGap
          ? `Directly fixes your 28+ ${bucketCode} Succession Gap — ready to inherit the starting role within 12–18 months (${character.personalityLabel}${detSuffix}).`
          : `Potential future ${bucketCode} option when expiring contracts depart — confirm interest and wage demands in FM27 before committing.`;
    whyUpgradeOrHold = `Strong age-curve & character fit (Age ${formatAge(target.age)}, ${character.personalityLabel}${charBit}). ${budget.budgetSummary}.`;
  } else if (tier === 'monitor_budget_blocked') {
    howFitsNow = `On the pitch he would ${beatsStarterClearly && targetIncumbent ? `upgrade ${targetIncumbent.name}${attrEdgeText}` : `strengthen ${bucketCode}`} as ${bestIpRole} (${ipRoleFitPct}% IP), but ${budget.budgetSummary}.`;
    howFitsFuture =
      budget.whenViableNote ||
      `Keep on your in-game shortlist and monitor his contract/asking price next window.`;
    whyUpgradeOrHold =
      `Blocked by Strict Club Budget Gate: ${budget.budgetSummary}. ${budget.whenViableNote || ''}`.trim();
  } else {
    howFitsNow = targetIncumbent
      ? `Currently behind ${targetIncumbent.name} for ${bestIpRole} IP / ${bestOopRole} OOP (${ipRoleFitPct}% fit) with ${need?.effectiveReadyCount ?? 0} ready options already at the club.`
      : `Depth at ${bucketCode} is already covered internally.`;
    howFitsFuture = character.hasSeriousRedFlag
      ? `Character/durability flag (${character.riskSignals.join(', ')}) makes him a poor long-term investment — safe to trim from your in-game shortlist.`
      : `Does not improve your current starter or solve a succession gap — safe to remove from your FM27 shortlist to keep focus sharp.`;
    whyUpgradeOrHold = `${character.riskSignals.length > 0 ? `Flagged: ${character.riskSignals.join(', ')}. ` : ''}${budget.budgetSummary}.`;
  }

  // Deal Structure Advice (base guidance; enriched with deterministic bid anchors in shortlistBidRealism.ts)
  if (!budget.passesBudgetGate) {
    dealStructureAdvice =
      budget.whenViableNote ||
      'Keep on your shortlist — do not pay cash fees or break wage cap right now.';
  } else if (budget.dealRoute === 'free_agent') {
    dealStructureAdvice =
      'Offer a 2-week Free Trial first and Ask Agent About Availability in FM27 to confirm interest, wage demand, signing fee, and any U23 compensation.';
  } else if (budget.dealRoute === 'pre_contract') {
    const adviceMonths = resolveTargetContractExpiryMonths(target) ?? 0;
    dealStructureAdvice = `Check domestic Bosman eligibility (${adviceMonths}m left) and Ask Agent in FM27 for interest & wage demands before offering a pre-contract.`;
  } else if (budget.dealRoute === 'loan_option') {
    dealStructureAdvice = `1-season stopgap enquiry only — check Scout Report for interest & Ask Agent / ${target.currentClub || 'parent club'} in FM27 for loan listing, wage %, monthly fees, and playing-time promises.`;
  } else {
    dealStructureAdvice = `Check Scout Report for interest & sell-on clauses, then Ask Agent About Availability in FM27 to verify wage demands.`;
  }

  return {
    howFitsNow,
    howFitsFuture,
    whyUpgradeOrHold,
    dealStructureAdvice,
  };
}

class LazyShortlistAdvice {
  readonly target: RecruitmentTarget;
  readonly syntheticPlayer: PlayerRecord;
  readonly bucketCode: PositionBucketCode;
  readonly exactSlot: ExactPositionSlot;
  readonly tier: ShortlistRecommendationTier;
  readonly tierLabel: string;
  readonly badgeTone: ShortlistTargetAdvice['badgeTone'];
  readonly priorityScore: number;
  readonly isActionable: boolean;
  readonly bestIpRole: string;
  readonly bestOopRole: string;
  readonly ipRoleFitPct: number;
  readonly oopRoleFitPct: number;
  readonly dnaFitPct: number | null;
  readonly archetypeName: string;
  readonly archetypeScore: number;
  readonly targetIncumbent: PlayerRecord | null;
  readonly incumbentRoleLabel: ShortlistTargetAdvice['incumbentRoleLabel'];
  readonly footballDelta: number | null;
  readonly budget: ShortlistBudgetEvaluation;
  readonly character: ShortlistCharacterEvaluation;
  readonly matchedNeed: PositionalSigningNeed | null;
  readonly [SHORTLIST_NARRATIVE_STATE]: ShortlistNarrativeState;

  // Prototype getter type declarations (defined as enumerable on prototype below)
  declare readonly comparison: TargetVsStarterComparison | null;
  declare readonly headline: string;
  declare readonly howFitsNow: string;
  declare readonly howFitsFuture: string;
  declare readonly whyUpgradeOrHold: string;
  declare readonly dealStructureAdvice: string;

  constructor(
    target: RecruitmentTarget,
    syntheticPlayer: PlayerRecord,
    bucketCode: PositionBucketCode,
    exactSlot: ExactPositionSlot,
    tier: ShortlistRecommendationTier,
    tierLabel: string,
    badgeTone: ShortlistTargetAdvice['badgeTone'],
    priorityScore: number,
    isActionable: boolean,
    bestIpRole: string,
    bestOopRole: string,
    ipRoleFitPct: number,
    oopRoleFitPct: number,
    dnaFitPct: number | null,
    archetypeName: string,
    archetypeScore: number,
    targetIncumbent: PlayerRecord | null,
    incumbentRoleLabel: ShortlistTargetAdvice['incumbentRoleLabel'],
    footballDelta: number | null,
    budget: ShortlistBudgetEvaluation,
    character: ShortlistCharacterEvaluation,
    matchedNeed: PositionalSigningNeed | null,
    narrativeState: ShortlistNarrativeState,
  ) {
    this.target = target;
    this.syntheticPlayer = syntheticPlayer;
    this.bucketCode = bucketCode;
    this.exactSlot = exactSlot;
    this.tier = tier;
    this.tierLabel = tierLabel;
    this.badgeTone = badgeTone;
    this.priorityScore = priorityScore;
    this.isActionable = isActionable;
    this.bestIpRole = bestIpRole;
    this.bestOopRole = bestOopRole;
    this.ipRoleFitPct = ipRoleFitPct;
    this.oopRoleFitPct = oopRoleFitPct;
    this.dnaFitPct = dnaFitPct;
    this.archetypeName = archetypeName;
    this.archetypeScore = archetypeScore;
    this.targetIncumbent = targetIncumbent;
    this.incumbentRoleLabel = incumbentRoleLabel;
    this.footballDelta = footballDelta;
    this.budget = budget;
    this.character = character;
    this.matchedNeed = matchedNeed;
    this[SHORTLIST_NARRATIVE_STATE] = narrativeState;
  }

  toJSON(): ShortlistTargetAdvice {
    return {
      target: this.target,
      syntheticPlayer: this.syntheticPlayer,
      bucketCode: this.bucketCode,
      exactSlot: this.exactSlot,
      tier: this.tier,
      tierLabel: this.tierLabel,
      badgeTone: this.badgeTone,
      priorityScore: this.priorityScore,
      isActionable: this.isActionable,
      bestIpRole: this.bestIpRole,
      bestOopRole: this.bestOopRole,
      ipRoleFitPct: this.ipRoleFitPct,
      oopRoleFitPct: this.oopRoleFitPct,
      dnaFitPct: this.dnaFitPct,
      archetypeName: this.archetypeName,
      archetypeScore: this.archetypeScore,
      targetIncumbent: this.targetIncumbent,
      incumbentRoleLabel: this.incumbentRoleLabel,
      comparison: this.comparison,
      footballDelta: this.footballDelta,
      budget: this.budget,
      character: this.character,
      matchedNeed: this.matchedNeed,
      headline: this.headline,
      howFitsNow: this.howFitsNow,
      howFitsFuture: this.howFitsFuture,
      whyUpgradeOrHold: this.whyUpgradeOrHold,
      dealStructureAdvice: this.dealStructureAdvice,
    };
  }
}

Object.defineProperties(LazyShortlistAdvice.prototype, {
  comparison: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistAdvice): TargetVsStarterComparison | null {
      const state = this[SHORTLIST_NARRATIVE_STATE];
      if (state.comparison === UNCOMPUTED) {
        state.comparison = this.targetIncumbent
          ? buildTargetVsStarterComparison(this.target, this.targetIncumbent, {
              syntheticTarget: this.syntheticPlayer,
              targetArchetype: state.targetArchetype,
              starterArchetype: state.getStarterArchetype(
                this.targetIncumbent,
                this.exactSlot,
                this.target.primaryPosition,
              ),
              exactSlot: this.exactSlot,
            })
          : null;
      }
      return state.comparison;
    },
  },
  headline: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistAdvice): string {
      const state = this[SHORTLIST_NARRATIVE_STATE];
      return (state.headline ??= buildShortlistTargetHeadline(this, state));
    },
  },
  howFitsNow: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistAdvice): string {
      const state = this[SHORTLIST_NARRATIVE_STATE];
      return (state.details ??= buildShortlistTargetDetailNarratives(this, state)).howFitsNow;
    },
  },
  howFitsFuture: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistAdvice): string {
      const state = this[SHORTLIST_NARRATIVE_STATE];
      return (state.details ??= buildShortlistTargetDetailNarratives(this, state)).howFitsFuture;
    },
  },
  whyUpgradeOrHold: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistAdvice): string {
      const state = this[SHORTLIST_NARRATIVE_STATE];
      return (state.details ??= buildShortlistTargetDetailNarratives(this, state)).whyUpgradeOrHold;
    },
  },
  dealStructureAdvice: {
    configurable: true,
    enumerable: true,
    get(this: LazyShortlistAdvice): string {
      const state = this[SHORTLIST_NARRATIVE_STATE];
      return (state.details ??= buildShortlistTargetDetailNarratives(this, state))
        .dealStructureAdvice;
    },
  },
});

function createEmptyShortlistAuditSummary(): ShortlistAuditSummary {
  return {
    items: [],
    directUpgrades: [],
    gapFillersNow: [],
    cheaperBackups: [],
    futureSuccessors: [],
    budgetBlocked: [],
    belowLevel: [],
    actionableCount: 0,
    bySquadPlayerId: {},
    byBucketCode: createEmptyByBucket(),
    loanViableTargets: [],
  };
}

function finalizeShortlistAuditSummary(items: ShortlistTargetAdvice[]): ShortlistAuditSummary {
  items.sort((a, b) => b.priorityScore - a.priorityScore);

  const bySquadPlayerId: Record<string, ShortlistTargetAdvice[]> = {};
  const byBucketCode = createEmptyByBucket();

  const directUpgrades: ShortlistTargetAdvice[] = [];
  const gapFillersNow: ShortlistTargetAdvice[] = [];
  const cheaperBackups: ShortlistTargetAdvice[] = [];
  const futureSuccessors: ShortlistTargetAdvice[] = [];
  const budgetBlocked: ShortlistTargetAdvice[] = [];
  const belowLevel: ShortlistTargetAdvice[] = [];
  const loanViableTargets: ShortlistTargetAdvice[] = [];
  const tierBuckets: Record<ShortlistRecommendationTier, ShortlistTargetAdvice[]> = {
    direct_xi_upgrade: directUpgrades,
    fills_gap_now: gapFillersNow,
    cheaper_squad_upgrade: cheaperBackups,
    future_succession: futureSuccessors,
    monitor_budget_blocked: budgetBlocked,
    below_squad_level: belowLevel,
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    byBucketCode[item.bucketCode].push(item);
    if (item.isActionable && item.targetIncumbent) {
      (bySquadPlayerId[item.targetIncumbent.id] ??= []).push(item);
    }
    tierBuckets[item.tier].push(item);
    if (item.budget.passesBudgetGate && item.budget.dealRoute === 'loan_option') {
      loanViableTargets.push(item);
    }
  }

  return {
    items,
    directUpgrades,
    gapFillersNow,
    cheaperBackups,
    futureSuccessors,
    budgetBlocked,
    belowLevel,
    actionableCount:
      directUpgrades.length +
      gapFillersNow.length +
      cheaperBackups.length +
      futureSuccessors.length,
    bySquadPlayerId,
    byBucketCode,
    loanViableTargets,
  };
}

function yieldShortlistMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createShortlistTargetEvaluator(
  options: EvaluateShortlistOptions,
): (target: RecruitmentTarget) => ShortlistTargetAdvice {
  const {
    audit,
    divisionBenchmarks = null,
    lastMatchTactic = null,
    clubDnaWeights,
    customRoleWeights = null,
    transferBudgetRemaining = null,
    pendingBidsTransferBudgetRemaining = null,
    managedClubCountry = null,
  } = options;

  const contextCache = getOrCreateShortlistContextCache(options);
  const { currencySymbol, squadStatic, targetAdviceCache } = contextCache;
  const {
    buckets: bucketPlayersIndex,
    baseCache: squadBaseCache,
    scoreCache: squadScoreCache,
    archCache: starterArchetypeCache,
    targetProfiles,
    matchCache: targetMatchCache,
  } = squadStatic;
  const formationLabel = lastMatchTactic?.inPossessionFormation || '4-3-3';
  const competitionName = audit.leagueLevelCalibration.competitionName;

  const getStarterArchetype = (
    starter: PlayerRecord,
    exactSlot: ExactPositionSlot,
    primaryPosition: string,
  ): PlaybookArchetypeMatch => {
    const key = `${starter.id}::${exactSlot}`;
    const cached = starterArchetypeCache.get(key);
    if (cached) return cached;
    const computed = evaluatePlaybookArchetype(primaryPosition, starter.attributes);
    starterArchetypeCache.set(key, computed);
    return computed;
  };
  const getSquadPlayerScore = (p: PlayerRecord, exactSlot: ExactPositionSlot, posRef: string) => {
    const key = `${p.id}::${exactSlot}`;
    const cached = squadScoreCache.get(key);
    if (cached) return cached;

    let base = squadBaseCache.get(p.id);
    if (!base) {
      const dna = evaluatePlayerClubDnaScore(
        p.position,
        p.attributes,
        clubDnaWeights,
        divisionBenchmarks,
      );
      const dual = evaluateDualPhaseRoles(p, 1, customRoleWeights);
      const ipFit = dual.bestInPossession?.fit ?? 55;
      const oopFit = dual.bestOutOfPossession?.fit ?? ipFit;
      const charMod = scorePlayerCharacterSimple(p);
      base = { dna, ipFit, oopFit, charMod };
      squadBaseCache.set(p.id, base);
    }
    const score = computeHolisticFootballScore(
      p,
      posRef,
      base.dna,
      base.ipFit,
      base.oopFit,
      base.charMod,
    );
    const entry = { score, dna: base.dna, ipFit: base.ipFit, oopFit: base.oopFit };
    squadScoreCache.set(key, entry);
    return entry;
  };

  return (target: RecruitmentTarget): ShortlistTargetAdvice => {
    const cachedAdvice = targetAdviceCache.get(target);
    if (cachedAdvice) return cachedAdvice;

    let staticProfile = targetProfiles.get(target);
    if (!staticProfile) {
      const exactSlot = classifyExactPositionSlot(target.primaryPosition);
      const resolvedPositionRatings = resolvePositionRatingsWithPrimaryFallback(
        target.positionRatings,
        exactSlot,
      );
      const synthetic = buildScoutTargetPlayerRecord(target, exactSlot, resolvedPositionRatings);
      const bucketCode = mapExactSlotToBucketCode(exactSlot);

      const dual = evaluateDualPhaseRoles(synthetic, 1, customRoleWeights, resolvedPositionRatings);
      const needsFallbackRole =
        !dual.bestInPossession || !dual.bestInPossession.name || dual.bestInPossession.fit == null;
      const fallbackRole = needsFallbackRole ? computeTargetBestRoleFit(target) : null;
      const bestIpRole =
        dual.bestInPossession?.name || fallbackRole?.roleName || 'Central Midfielder';
      const bestOopRole = dual.bestOutOfPossession?.name || bestIpRole;
      const ipRoleFitPct = dual.bestInPossession?.fit ?? fallbackRole?.fitPct ?? 50;
      const oopRoleFitPct = dual.bestOutOfPossession?.fit ?? ipRoleFitPct;

      const dnaScore = evaluatePlayerClubDnaScore(
        target.primaryPosition,
        synthetic.attributes,
        clubDnaWeights,
        divisionBenchmarks,
      );
      const archetype = evaluatePlaybookArchetype(
        target.primaryPosition,
        target.attributes,
        exactSlot,
      );
      const character = evaluateTargetCharacter(target, synthetic);
      const precomputedArchScore = hasAllArchetypeAttributes(exactSlot, target.attributes)
        ? archetype.score
        : undefined;
      const targetHolistic = computeHolisticFootballScore(
        synthetic,
        target.primaryPosition,
        dnaScore,
        ipRoleFitPct,
        oopRoleFitPct,
        character.modifier,
        precomputedArchScore,
      );

      staticProfile = {
        synthetic,
        exactSlot,
        bucketCode,
        ipRole: bestIpRole,
        oopRole: bestOopRole,
        ipFit: ipRoleFitPct,
        oopFit: oopRoleFitPct,
        dna: dnaScore,
        archetype,
        character,
        holistic: targetHolistic,
      };
      targetProfiles.set(target, staticProfile);
    }

    const {
      synthetic,
      exactSlot,
      bucketCode,
      ipRole: bestIpRole,
      oopRole: bestOopRole,
      ipFit: ipRoleFitPct,
      oopFit: oopRoleFitPct,
      dna: dnaScore,
      archetype,
      character,
      holistic: targetHolistic,
    } = staticProfile;

    let squadMatch = targetMatchCache.get(target);
    if (!squadMatch) {
      const {
        need,
        starters,
        backups,
        exitCandidates,
        exitPlayers,
        hasReplaceBeforeSelling,
        hasLetExpireExit,
      } = bucketPlayersIndex.get(bucketCode) ?? EMPTY_BUCKET_PLAYERS_ENTRY;

      // Find the weakest current starter we could directly upgrade, or an exit/backup candidate
      const targetDualFit = ipRoleFitPct * 0.6 + oopRoleFitPct * 0.4;
      let bestStarterToUpgrade: {
        player: PlayerRecord;
        delta: number;
        trailsOnBothFitAndDna: boolean;
      } | null = null;
      for (let i = 0; i < starters.length; i++) {
        const st = starters[i];
        const stEval = getSquadPlayerScore(st, exactSlot, target.primaryPosition);
        const delta = Math.round((targetHolistic - stEval.score) * 10) / 10;
        const stDualFit = stEval.ipFit * 0.6 + stEval.oopFit * 0.4;
        const trailsOnBothFitAndDna =
          targetDualFit < stDualFit - 0.5 &&
          dnaScore !== null &&
          stEval.dna !== null &&
          dnaScore < stEval.dna - 0.5;
        if (!bestStarterToUpgrade || delta > bestStarterToUpgrade.delta) {
          bestStarterToUpgrade = { player: st, delta, trailsOnBothFitAndDna };
        }
      }

      const pickBestCandidate = (
        players: readonly PlayerRecord[],
        isExitSlot: boolean,
      ): { player: PlayerRecord; delta: number; isExitSlot: boolean } | null => {
        let best: { player: PlayerRecord; delta: number; isExitSlot: boolean } | null = null;
        for (let i = 0; i < players.length; i++) {
          const p = players[i];
          const delta =
            Math.round(
              (targetHolistic - getSquadPlayerScore(p, exactSlot, target.primaryPosition).score) *
                10,
            ) / 10;
          if (!best || delta > best.delta) best = { player: p, delta, isExitSlot };
        }
        return best;
      };
      const bestExitOrBackup =
        pickBestCandidate(exitPlayers, true) ?? pickBestCandidate(backups, false);

      let initialTargetIncumbent: PlayerRecord | null = null;
      let initialIncumbentRoleLabel: ShortlistTargetAdvice['incumbentRoleLabel'] = null;
      let initialFootballDelta: number | null = null;

      const beatsStarterClearly =
        bestStarterToUpgrade !== null &&
        bestStarterToUpgrade.delta >= 2.5 &&
        !bestStarterToUpgrade.trailsOnBothFitAndDna &&
        !character.hasSeriousRedFlag;

      if (beatsStarterClearly && bestStarterToUpgrade) {
        initialTargetIncumbent = bestStarterToUpgrade.player;
        initialIncumbentRoleLabel = 'First-Team Starter';
        initialFootballDelta = bestStarterToUpgrade.delta;
      } else if ((hasReplaceBeforeSelling || exitCandidates.length > 0) && bestExitOrBackup) {
        initialTargetIncumbent = bestExitOrBackup.player;
        initialIncumbentRoleLabel = 'Expiring/Exit Slot';
        initialFootballDelta = bestExitOrBackup.delta;
      } else if (bestStarterToUpgrade) {
        initialTargetIncumbent = bestStarterToUpgrade.player;
        initialIncumbentRoleLabel = 'First-Team Starter';
        initialFootballDelta = bestStarterToUpgrade.delta;
      } else if (bestExitOrBackup) {
        initialTargetIncumbent = bestExitOrBackup.player;
        initialIncumbentRoleLabel = 'Senior Rotation/Backup';
        initialFootballDelta = bestExitOrBackup.delta;
      }

      const meetsStarterBaseline =
        ipRoleFitPct >= 58 ||
        (dnaScore !== null && dnaScore >= 56) ||
        (initialFootballDelta ?? -99) >= -1;
      const isYoungSuccessorProfile =
        isAgeAtMost(target.age, 23) &&
        !character.hasSeriousRedFlag &&
        ((dnaScore !== null && dnaScore >= 52) ||
          ipRoleFitPct >= 55 ||
          (initialFootballDelta ?? -99) >= -4);
      const charBit =
        character.positiveSignals.length > 0
          ? ` · ${character.positiveSignals.slice(0, 2).join(', ')}`
          : character.riskSignals.length > 0
            ? ` · Watch: ${character.riskSignals.slice(0, 2).join(', ')}`
            : '';

      squadMatch = {
        need,
        hasReplace: hasReplaceBeforeSelling,
        hasExpire: hasLetExpireExit,
        starter: bestStarterToUpgrade,
        backup: bestExitOrBackup,
        beatsStarter: beatsStarterClearly,
        meetsBase: meetsStarterBaseline,
        youngSucc: isYoungSuccessorProfile,
        incumbent: initialTargetIncumbent,
        roleLabel: initialIncumbentRoleLabel,
        delta: initialFootballDelta,
        charBit,
      };
      targetMatchCache.set(target, squadMatch);
    }

    const {
      need,
      hasReplace: hasReplaceBeforeSelling,
      hasExpire: hasLetExpireExit,
      starter: bestStarterToUpgrade,
      backup: bestExitOrBackup,
      beatsStarter: beatsStarterClearly,
      meetsBase: meetsStarterBaseline,
      youngSucc: isYoungSuccessorProfile,
      charBit,
    } = squadMatch;
    const isGenuineSigningGap = need?.status === 'Need Signing';
    const isSuccessionGap = Boolean(need?.hasSuccessionGap);

    let targetIncumbent = squadMatch.incumbent;
    let incumbentRoleLabel = squadMatch.roleLabel;
    let footballDelta = squadMatch.delta;

    const budgetProfile = extractTargetBudgetProfile(
      target,
      audit,
      transferBudgetRemaining,
      managedClubCountry,
      currencySymbol,
    );
    let budgetProbe = probeBudgetGateNumeric(budgetProfile, targetIncumbent);

    // Classify into exact tier
    let tierState: [ShortlistRecommendationTier, string, ShortlistTargetAdvice['badgeTone']] = [
      'below_squad_level',
      'Below Squad Level',
      'slate',
    ];

    // An undecoded/zero wage must never invent a fake weekly saving vs a paid squad player.
    const hasKnownTargetWage =
      target.isFreeAgent ||
      (typeof target.currentWagePw === 'number' && target.currentWagePw > 0) ||
      (typeof target.demandedWageEur === 'number' && target.demandedWageEur > 0);

    const probeFor = (candidate: { player: PlayerRecord } | null) =>
      candidate && targetIncumbent?.id !== candidate.player.id
        ? probeBudgetGateNumeric(budgetProfile, candidate.player)
        : budgetProbe;

    const switchIncumbent = (next: PlayerRecord, nextProbe: BudgetGateNumericProbe) => {
      if (targetIncumbent?.id !== next.id) {
        targetIncumbent = next;
        budgetProbe = nextProbe;
      }
    };

    const starterBudget = probeFor(bestStarterToUpgrade);
    const backupBudget = probeFor(bestExitOrBackup);

    const cheaperThanStarterSameLevel =
      bestStarterToUpgrade !== null &&
      bestStarterToUpgrade.delta >= 0.5 &&
      !bestStarterToUpgrade.trailsOnBothFitAndDna &&
      hasKnownTargetWage &&
      starterBudget.passesBudgetGate &&
      starterBudget.netWeeklyWageDelta !== null &&
      starterBudget.netWeeklyWageDelta <= -75 &&
      !character.hasSeriousRedFlag;

    const fitsCheaperBackupOnFootball =
      bestExitOrBackup !== null &&
      bestExitOrBackup.delta >= -0.5 &&
      hasKnownTargetWage &&
      backupBudget.expectedWagePw <= (bestExitOrBackup.player.wagePw || 0) - 40 &&
      !character.hasSeriousRedFlag;

    const cheaperBackupUpgrade = fitsCheaperBackupOnFootball && backupBudget.passesBudgetGate;

    const isFootballUpgradeOrGapFit =
      beatsStarterClearly ||
      cheaperThanStarterSameLevel ||
      (isGenuineSigningGap && meetsStarterBaseline) ||
      (hasReplaceBeforeSelling && meetsStarterBaseline) ||
      fitsCheaperBackupOnFootball ||
      ((isSuccessionGap || hasLetExpireExit) && isYoungSuccessorProfile);

    const canUseFutureSuccession =
      budgetProbe.passesBudgetGate &&
      (isSuccessionGap || hasLetExpireExit) &&
      isYoungSuccessorProfile;

    if (!budgetProbe.passesBudgetGate && !cheaperThanStarterSameLevel && !cheaperBackupUpgrade) {
      tierState = isFootballUpgradeOrGapFit
        ? ['monitor_budget_blocked', 'Watch · Fee/Wage Blocked', 'amber']
        : ['below_squad_level', 'Skip · Covered & Costly', 'slate'];
    } else if (
      ((beatsStarterClearly && starterBudget.passesBudgetGate) || cheaperThanStarterSameLevel) &&
      bestStarterToUpgrade
    ) {
      if (targetIncumbent?.id !== bestStarterToUpgrade.player.id) {
        incumbentRoleLabel = 'First-Team Starter';
        footballDelta = bestStarterToUpgrade.delta;
        switchIncumbent(bestStarterToUpgrade.player, starterBudget);
      }
      tierState = ['direct_xi_upgrade', 'Direct XI Upgrade', 'emerald'];
    } else if (
      budgetProbe.passesBudgetGate &&
      (isGenuineSigningGap || hasReplaceBeforeSelling) &&
      meetsStarterBaseline
    ) {
      tierState = ['fills_gap_now', 'Fills Gap Now', 'sky'];
    } else if (
      (cheaperBackupUpgrade || (fitsCheaperBackupOnFootball && !canUseFutureSuccession)) &&
      bestExitOrBackup
    ) {
      switchIncumbent(bestExitOrBackup.player, backupBudget);
      incumbentRoleLabel = bestExitOrBackup.isExitSlot
        ? 'Expiring/Exit Slot'
        : 'Senior Rotation/Backup';
      footballDelta = bestExitOrBackup.delta;
      tierState = cheaperBackupUpgrade
        ? ['cheaper_squad_upgrade', 'Cheaper Squad Upgrade', 'teal']
        : ['monitor_budget_blocked', 'Watch · Fee/Wage Blocked', 'amber'];
    } else if (canUseFutureSuccession) {
      tierState = ['future_succession', 'Future U23 Successor', 'purple'];
    } else {
      tierState = [
        'below_squad_level',
        need?.status === 'Promote Internal'
          ? 'Skip · U21 Ready Internally'
          : 'Depth Only · Covered',
        'slate',
      ];
    }

    const budget = finalizeBudgetEvaluation(
      budgetProfile,
      targetIncumbent,
      budgetProbe,
      pendingBidsTransferBudgetRemaining,
    );

    const [tier, tierLabel, badgeTone] = tierState;

    const isActionable =
      tier === 'direct_xi_upgrade' ||
      tier === 'fills_gap_now' ||
      tier === 'cheaper_squad_upgrade' ||
      tier === 'future_succession';

    const priorityScore =
      TIER_BASE_SCORE[tier] +
      (footballDelta ?? 0) * 6 +
      (dnaScore ?? 0) * 0.5 +
      ipRoleFitPct * 0.4 +
      (budget.netWeeklyWageDelta !== null && budget.netWeeklyWageDelta < 0 ? 18 : 0);

    const advice: ShortlistTargetAdvice = new LazyShortlistAdvice(
      target,
      synthetic,
      bucketCode,
      exactSlot,
      tier,
      tierLabel,
      badgeTone,
      Math.round(priorityScore * 10) / 10,
      isActionable,
      bestIpRole,
      bestOopRole,
      ipRoleFitPct,
      oopRoleFitPct,
      dnaScore,
      archetype.name,
      archetype.score,
      targetIncumbent,
      incumbentRoleLabel,
      footballDelta,
      budget,
      character,
      need,
      {
        hasReplaceBeforeSelling,
        beatsStarterClearly,
        hasKnownTargetWage,
        isSuccessionGap,
        charBit,
        formationLabel,
        competitionName,
        currencySymbol,
        targetArchetype: archetype,
        getStarterArchetype,
        comparison: UNCOMPUTED,
        headline: null,
        details: null,
      },
    );

    targetAdviceCache.set(target, advice);
    return advice;
  };
}

/**
 * Evaluates a single shortlist target using the shared warm context cache,
 * enabling O(1) single-target re-evaluation after an individual quote edit.
 */
export function evaluateSingleShortlistTarget(
  target: RecruitmentTarget,
  options: Omit<EvaluateShortlistOptions, 'shortlistTargets'>,
): ShortlistTargetAdvice {
  const evaluateTarget = createShortlistTargetEvaluator({
    ...options,
    shortlistTargets: [target],
  });
  return evaluateTarget(target);
}

/**
 * Evaluates every player on the manager's in-game FM27 shortlist against the live squad,
 * positional needs, succession gaps, First-Team starters, personality/traits, and Strict Club Budget Gate.
 */
export function evaluateInGameShortlist(options: EvaluateShortlistOptions): ShortlistAuditSummary {
  const { shortlistTargets } = options;
  if (!shortlistTargets.length) {
    return createEmptyShortlistAuditSummary();
  }

  const evaluateTarget = createShortlistTargetEvaluator(options);
  const items: ShortlistTargetAdvice[] = new Array(shortlistTargets.length);
  for (let i = 0; i < shortlistTargets.length; i++) {
    items[i] = evaluateTarget(shortlistTargets[i]);
  }
  return finalizeShortlistAuditSummary(items);
}

/**
 * Time-sliced cancellable shortlist evaluator (R825).
 * Runs synchronously for small/warm shortlists (<= 500 targets) and yields between
 * 16ms main-thread slices for large cold shortlists so recruitment UI remains responsive.
 */
export async function evaluateInGameShortlistAsync(
  options: EvaluateShortlistOptions,
  asyncOptions: EvaluateShortlistAsyncOptions = {},
): Promise<ShortlistAuditSummary | null> {
  const { shortlistTargets } = options;
  const { signal, sliceBudgetMs = SHORTLIST_ASYNC_SLICE_BUDGET_MS, onProgress } = asyncOptions;
  if (signal?.aborted) return null;
  if (!shortlistTargets.length) {
    return createEmptyShortlistAuditSummary();
  }
  if (
    shortlistTargets.length <= SHORTLIST_SYNC_EVAL_THRESHOLD ||
    hasWarmShortlistEvaluationCache(options)
  ) {
    return evaluateInGameShortlist(options);
  }

  const evaluateTarget = createShortlistTargetEvaluator(options);
  const total = shortlistTargets.length;
  const items: ShortlistTargetAdvice[] = new Array(total);
  const budgetMs = Math.max(4, sliceBudgetMs);
  let sliceStart = performance.now();

  for (let i = 0; i < total; i++) {
    if ((i & 15) === 0 && i > 0) {
      if (signal?.aborted) return null;
      if (performance.now() - sliceStart >= budgetMs) {
        onProgress?.({ processed: i, total });
        await yieldShortlistMacrotask();
        if (signal?.aborted) return null;
        sliceStart = performance.now();
      }
    }
    items[i] = evaluateTarget(shortlistTargets[i]);
  }

  if (signal?.aborted) return null;
  onProgress?.({ processed: total, total });
  return finalizeShortlistAuditSummary(items);
}
