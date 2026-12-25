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
  formatExactMoney,
  formatExactWeeklyWage,
  formatSignedWeeklyWageDelta,
  resolveCurrencySymbol,
} from './formatting';
import type {
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import { isAgeAtMost, readValidAge } from './ageValidity';
import { readValidAttribute } from './attributeValidity';
import { ClubDnaPillarWeights, evaluatePlayerClubDna } from './clubDnaEngine';
import {
  getPreContractWindowMonths,
  resolveTargetContractExpiryMonths,
} from './contractExpiryHelper';
import { evaluateDualPhaseRoles } from './dualPhaseRoleEngine';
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

function evaluateBudgetGate(
  target: RecruitmentTarget,
  incumbent: PlayerRecord | null,
  audit: SquadTransferAuditSummary,
  transferBudgetRemaining: number | null | undefined,
  managedClubCountry?: string | null,
  pendingBidsTransferBudgetRemaining?: number | null,
): ShortlistBudgetEvaluation {
  const { clubProfile, leagueLevelCalibration, loanAdvice, tierBenchmarks } = audit;
  const currencySymbol =
    resolveCurrencySymbol(clubProfile.balanceLabel, clubProfile.wageComplianceLabel) ??
    DEFAULT_CURRENCY_SYMBOL;
  const isInDebt = clubProfile.isInDebt;
  const isOverWageCap = clubProfile.isMateriallyOverWageBudget;
  const wageHeadroom = clubProfile.wageHeadroomWeekly;
  const incumbentWage = incumbent ? Math.max(0, incumbent.wagePw || 0) : 0;
  const incumbentMarketVal = incumbent
    ? (readValidMarketValue(incumbent, { requirePositive: true }) ?? 0)
    : 0;

  // Resolve release clause if lower than valuation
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
  let feeLabel = 'Fee Required';

  const zeroFeeLabel = formatExactMoney(0, currencySymbol);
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
    feeLabel = `${zeroFeeLabel} Free Transfer`;
  } else if (effectiveExpiryMonths > 0 && effectiveExpiryMonths <= preContractWindowMonths) {
    dealRoute = 'pre_contract';
    expectedWagePw = preferredTargetWage;
    feeLabel = `${zeroFeeLabel} Pre-Contract (${effectiveExpiryMonths}m left)`;
  } else if (target.transferValueState === 'capped') {
    // R141: Never turn a Not For Sale player into a speculative £0 Loan Path
    dealRoute = 'not_for_sale';
    feeLabel = 'Not For Sale';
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
    feeLabel = `Loan Enquiry · 1-Yr Cover (${estimatedFee ? `Val ${formatClubMoney(estimatedFee, currencySymbol)}` : 'Club'} · terms unverified)`;
  } else {
    dealRoute = 'cash_fee';
    expectedWagePw = preferredTargetWage;
    if (minReleaseClause && estimatedFee === minReleaseClause) {
      feeLabel = `Clause ${formatClubMoney(minReleaseClause, currencySymbol)}`;
    } else if (estimatedFee !== null && estimatedFee > 0) {
      feeLabel = `Est. ${formatClubMoney(estimatedFee, currencySymbol)}`;
    } else {
      feeLabel = 'Transfer Fee Required';
    }
  }

  const netWeeklyWageDelta = incumbent ? expectedWagePw - incumbentWage : null;

  // Strict Club Budget Gate — 1) Fee Check

  let feePasses = true;
  let feeBlockReason: string | null = null;
  if (dealRoute === 'not_for_sale') {
    feePasses = false;
    feeBlockReason = `${target.currentClub || 'His club'} lists him as Not For Sale`;
  } else if (dealRoute === 'cash_fee') {
    const reqFee = estimatedFee ?? 0;
    const fundedBySale =
      !isInDebt && incumbentMarketVal > 0 && incumbentMarketVal + availableTransferCash >= reqFee;
    if (isInDebt && reqFee > 0) {
      feePasses = false;
      feeBlockReason = `Cash fee (${formatClubMoney(reqFee, currencySymbol)}) blocked while club is in ${clubProfile.balanceLabel} debt`;
    } else if (reqFee > availableTransferCash && !fundedBySale) {
      feePasses = false;
      feeBlockReason = `Est. fee (${formatClubMoney(reqFee, currencySymbol)}) exceeds available transfer budget (${formatClubMoney(availableTransferCash, currencySymbol)})`;
    }
  }

  // Strict Club Budget Gate — 2) Wage Check
  let wagePasses = true;
  let wageBlockReason: string | null = null;
  const maxSoloWage =
    wageHeadroom !== null
      ? Math.max(0, wageHeadroom)
      : Math.max(tierBenchmarks.p75PaidWeeklyWage, 250);
  const maxFundedWage = Math.max(0, (wageHeadroom ?? 0) + incumbentWage);

  if (isOverWageCap) {
    // When materially over wage cap, must either be cheaper/equal to incumbent or virtually free (<= £120/wk)
    if (incumbent && expectedWagePw > incumbentWage) {
      wagePasses = false;
      wageBlockReason = `Wage (${formatExactWeeklyWage(expectedWagePw, currencySymbol)}) is ${formatSignedWeeklyWageDelta(expectedWagePw - incumbentWage, currencySymbol)} higher than ${incumbent.name} while over wage cap`;
    } else if (!incumbent && expectedWagePw > 120) {
      wagePasses = false;
      wageBlockReason = `Wage (${formatExactWeeklyWage(expectedWagePw, currencySymbol)}) adds payroll while ${clubProfile.wageComplianceLabel}`;
    }
  } else if (wageHeadroom !== null) {
    const allowedWage = incumbent ? maxFundedWage : maxSoloWage;
    // Allow tiny 10% negotiation buffer when not in debt
    const ceiling = isInDebt ? allowedWage : Math.round(allowedWage * 1.1);
    if (expectedWagePw > ceiling && expectedWagePw > 0) {
      wagePasses = false;
      wageBlockReason = incumbent
        ? `Wage (${formatExactWeeklyWage(expectedWagePw, currencySymbol)}) exceeds headroom even after offloading ${incumbent.name} (${formatExactWeeklyWage(incumbentWage, currencySymbol)})`
        : `Wage (${formatExactWeeklyWage(expectedWagePw, currencySymbol)}) exceeds remaining weekly headroom (${formatExactWeeklyWage(Math.max(0, wageHeadroom), currencySymbol)})`;
    }
  }

  // Lower-league debt guardrail: even loan candidates whose parent wage is huge (> 3.5x squad p75) won't realistically come on 0-30% share
  if (
    dealRoute === 'loan_option' &&
    loanReferenceWage > Math.max(1500, (tierBenchmarks.p75PaidWeeklyWage || 400) * 4.5) &&
    (isInDebt ||
      leagueLevelCalibration.divisionMedianWeeklyWage === null ||
      leagueLevelCalibration.divisionMedianWeeklyWage < 600)
  ) {
    wagePasses = false;
    wageBlockReason = `Parent club wage (${formatExactWeeklyWage(loanReferenceWage, currencySymbol)}) is far above ${leagueLevelCalibration.competitionName} scale`;
  }

  const passesBudgetGate = feePasses && wagePasses;
  let pendingBidsExhaustBudget = false;
  let pendingBidsWarning: string | null = null;
  if (
    passesBudgetGate &&
    dealRoute === 'cash_fee' &&
    typeof pendingBidsTransferBudgetRemaining === 'number' &&
    Number.isFinite(pendingBidsTransferBudgetRemaining) &&
    (estimatedFee ?? 0) > 0
  ) {
    const reqFee = estimatedFee ?? 0;
    const cashAfterPending = Math.max(0, pendingBidsTransferBudgetRemaining);
    const fundedBySaleAfterPending =
      !isInDebt && incumbentMarketVal > 0 && incumbentMarketVal + cashAfterPending >= reqFee;
    if (reqFee > cashAfterPending && !fundedBySaleAfterPending) {
      pendingBidsExhaustBudget = true;
      pendingBidsWarning = `Open bids leave ${formatClubMoney(cashAfterPending, currencySymbol)} — this signing would exceed budget if pending bids complete`;
    }
  }

  let budgetSummary = '';
  let whenViableNote: string | null = null;
  if (passesBudgetGate) {
    if (dealRoute === 'free_agent') {
      budgetSummary =
        knownDemandedWage > 0 && incumbent
          ? `${zeroFeeLabel} fee · est. ${formatExactWeeklyWage(expectedWagePw, currencySymbol)} (${netWeeklyWageDelta !== null && netWeeklyWageDelta <= 0 ? `saves ${formatExactWeeklyWage(Math.abs(netWeeklyWageDelta), currencySymbol)} vs ${incumbent.name}` : `within budget`})`
          : `${zeroFeeLabel} Free Transfer · offer 2-week trial & Ask Agent in FM27 (wage demand & interest unverified)`;
    } else if (dealRoute === 'pre_contract') {
      const wagePart =
        loanReferenceWage > 0
          ? `current club wage ${formatExactWeeklyWage(loanReferenceWage, currencySymbol)}`
          : 'current club wage unlisted';
      budgetSummary = `${zeroFeeLabel} Pre-Contract (${effectiveExpiryMonths}m left) · ${wagePart} (check domestic rules, interest & wage demand)`;
    } else if (dealRoute === 'loan_option') {
      const wagePart =
        loanReferenceWage > 0
          ? `parent club wage ${formatExactWeeklyWage(loanReferenceWage, currencySymbol)}`
          : 'parent club wage unlisted';
      budgetSummary = `1-season loan enquiry only · ${wagePart} (loan listing, wage %, monthly fees & interest unverified)`;
    } else {
      const wagePart =
        loanReferenceWage > 0
          ? `current club wage ${formatExactWeeklyWage(loanReferenceWage, currencySymbol)}`
          : 'current club wage unlisted';
      budgetSummary = `${feeLabel} · ${wagePart} (wage demand & interest unverified)`;
    }
    if (pendingBidsWarning) {
      budgetSummary = `${budgetSummary} · ${pendingBidsWarning}`;
    }
  } else {
    budgetSummary = feeBlockReason || wageBlockReason || 'Outside current club budget';
    if (!feePasses && effectiveExpiryMonths > 6) {
      const monthsToBosman = Math.max(1, effectiveExpiryMonths - 6);
      whenViableNote = isAgeAtMost(target.age, 23)
        ? `Check if loan-listed for a 1-season stopgap (ask parent club for terms), or revisit in ${monthsToBosman}m near his pre-contract window.`
        : `Revisit in ${monthsToBosman}m for a pre-contract check, or once club debt/transfer budget clears.`;
    } else if (!wagePasses) {
      whenViableNote = incumbent
        ? `Only viable after offloading ${incumbent.name} (${formatExactWeeklyWage(incumbentWage, currencySymbol)}) or clearing surplus wages first.`
        : `Only viable once surplus wages are actually cleared from the payroll.`;
    }
  }

  return {
    passesBudgetGate,
    dealRoute,
    estimatedFee,
    feeLabel,
    expectedWagePw,
    netWeeklyWageDelta,
    budgetSummary,
    whenViableNote,
    ...(pendingBidsExhaustBudget ? { pendingBidsExhaustBudget, pendingBidsWarning } : {}),
  };
}

interface BucketPlayersEntry {
  need: PositionalSigningNeed | null;
  activeSeniors: PlayerRecord[];
  exitCandidates: PlayerTransferAdvice[];
}

const EMPTY_BUCKET_PLAYERS_ENTRY: BucketPlayersEntry = {
  need: null,
  activeSeniors: [],
  exitCandidates: [],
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
      index.set(need.code, { need, activeSeniors, exitCandidates: [] });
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
        entry = { need: null, activeSeniors: [], exitCandidates: [] };
        index.set(advice.primaryBucketCode, entry);
      }
      entry.exitCandidates.push(advice);
    }
  }

  return index;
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
  readonly bucketPlayersIndex: ReturnType<typeof buildBucketPlayersIndex>;
  readonly currencySymbol: ReturnType<typeof resolveCurrencySymbol>;
  readonly squadBaseCache: Map<
    string,
    { dna: number | null; ipFit: number; oopFit: number; charMod: number }
  >;
  readonly squadScoreCache: Map<
    string,
    { score: number; dna: number | null; ipFit: number; oopFit: number }
  >;
  readonly targetAdviceCache: WeakMap<RecruitmentTarget, ShortlistTargetAdvice>;
}

const MAX_CONTEXT_CACHE_ENTRIES_PER_AUDIT = 4;
const SHORTLIST_EVAL_CACHE = new WeakMap<SquadTransferAuditSummary, ShortlistContextCacheEntry[]>();

function serializeClubDnaWeightsKey(weights: ClubDnaPillarWeights | undefined): string {
  if (!weights) return '';
  return `${weights.physicalIntensity}|${weights.technicalSecurity}|${weights.tacticalDiscipline}|${weights.aerialDominance}`;
}

function serializeCustomRoleWeightsKey(weights: RoleWeightOverridesMap | null | undefined): string {
  if (!weights) return '';
  const keys = Object.keys(weights);
  if (keys.length === 0) return '';
  return JSON.stringify(weights);
}

function getOrCreateShortlistContextCache(
  audit: SquadTransferAuditSummary,
  divisionBenchmarks: DivisionBenchmarks | null,
  lastMatchTactic: LastMatchTacticBlueprint | null,
  clubDnaWeights: ClubDnaPillarWeights | undefined,
  customRoleWeights: RoleWeightOverridesMap | null | undefined,
  transferBudgetRemaining: number | null,
  pendingBidsTransferBudgetRemaining: number | null,
  managedClubCountry: string | null,
  gameDateIso: string | null,
  squadPlayers: readonly PlayerRecord[],
): ShortlistContextCacheEntry {
  const clubDnaWeightsKey = serializeClubDnaWeightsKey(clubDnaWeights);
  const customRoleWeightsKey = serializeCustomRoleWeightsKey(customRoleWeights);
  let entries = SHORTLIST_EVAL_CACHE.get(audit);
  if (entries) {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (
        entry.divisionBenchmarks === divisionBenchmarks &&
        entry.lastMatchTactic === lastMatchTactic &&
        entry.clubDnaWeightsKey === clubDnaWeightsKey &&
        entry.customRoleWeightsKey === customRoleWeightsKey &&
        Object.is(entry.transferBudgetRemaining, transferBudgetRemaining) &&
        Object.is(entry.pendingBidsTransferBudgetRemaining, pendingBidsTransferBudgetRemaining) &&
        entry.managedClubCountry === managedClubCountry &&
        entry.gameDateIso === gameDateIso &&
        entry.squadPlayers === squadPlayers
      ) {
        return entry;
      }
    }
  } else {
    entries = [];
    SHORTLIST_EVAL_CACHE.set(audit, entries);
  }

  const created: ShortlistContextCacheEntry = {
    divisionBenchmarks,
    lastMatchTactic,
    clubDnaWeightsKey,
    customRoleWeightsKey,
    transferBudgetRemaining,
    pendingBidsTransferBudgetRemaining,
    managedClubCountry,
    gameDateIso,
    squadPlayers,
    bucketPlayersIndex: buildBucketPlayersIndex(audit),
    currencySymbol: resolveCurrencySymbol(
      audit.clubProfile.balanceLabel,
      audit.clubProfile.wageComplianceLabel,
    ),
    squadBaseCache: new Map(),
    squadScoreCache: new Map(),
    targetAdviceCache: new WeakMap(),
  };

  if (entries.length >= MAX_CONTEXT_CACHE_ENTRIES_PER_AUDIT) {
    entries.shift();
  }
  entries.push(created);
  return created;
}

/**
 * Checks whether `SHORTLIST_EVAL_CACHE` already holds a warm context entry
 * (and cached per-target advice for every target in `shortlistTargets`, when provided)
 * without mutating caches or scoring any targets.
 */
export function hasWarmShortlistEvaluationCache(
  options: Omit<EvaluateShortlistOptions, 'shortlistTargets'> & {
    shortlistTargets?: readonly RecruitmentTarget[];
  },
): boolean {
  const {
    shortlistTargets,
    squadPlayers,
    audit,
    divisionBenchmarks = null,
    lastMatchTactic = null,
    clubDnaWeights,
    customRoleWeights = null,
    transferBudgetRemaining = null,
    pendingBidsTransferBudgetRemaining = null,
    managedClubCountry = null,
    gameDateIso = null,
  } = options;
  const entries = SHORTLIST_EVAL_CACHE.get(audit);
  if (!entries || entries.length === 0) return false;
  const clubDnaWeightsKey = serializeClubDnaWeightsKey(clubDnaWeights);
  const customRoleWeightsKey = serializeCustomRoleWeightsKey(customRoleWeights);
  const entry = entries.find(
    (e) =>
      e.divisionBenchmarks === divisionBenchmarks &&
      e.lastMatchTactic === lastMatchTactic &&
      e.clubDnaWeightsKey === clubDnaWeightsKey &&
      e.customRoleWeightsKey === customRoleWeightsKey &&
      Object.is(e.transferBudgetRemaining, transferBudgetRemaining) &&
      Object.is(e.pendingBidsTransferBudgetRemaining, pendingBidsTransferBudgetRemaining) &&
      e.managedClubCountry === managedClubCountry &&
      e.gameDateIso === gameDateIso &&
      e.squadPlayers === squadPlayers,
  );
  if (!entry) return false;
  if (!shortlistTargets || shortlistTargets.length === 0) return true;
  for (let i = 0; i < shortlistTargets.length; i++) {
    if (!entry.targetAdviceCache.has(shortlistTargets[i])) return false;
  }
  return true;
}

/**
 * Evaluates every player on the manager's in-game FM27 shortlist against the live squad,
 * positional needs, succession gaps, First-Team starters, personality/traits, and Strict Club Budget Gate.
 */
export function evaluateInGameShortlist(options: EvaluateShortlistOptions): ShortlistAuditSummary {
  const {
    shortlistTargets,
    squadPlayers,
    audit,
    divisionBenchmarks = null,
    lastMatchTactic = null,
    clubDnaWeights,
    customRoleWeights = null,
    transferBudgetRemaining = null,
    pendingBidsTransferBudgetRemaining = null,
    managedClubCountry = null,
    gameDateIso = null,
  } = options;

  const emptyByBucket: Record<PositionBucketCode, ShortlistTargetAdvice[]> = {
    GK: [],
    RB: [],
    CB: [],
    LB: [],
    DM: [],
    CM: [],
    AM: [],
    W: [],
    ST: [],
  };

  if (!shortlistTargets.length) {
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
      byBucketCode: emptyByBucket,
      loanViableTargets: [],
    };
  }

  const contextCache = getOrCreateShortlistContextCache(
    audit,
    divisionBenchmarks,
    lastMatchTactic,
    clubDnaWeights,
    customRoleWeights,
    transferBudgetRemaining,
    pendingBidsTransferBudgetRemaining,
    managedClubCountry,
    gameDateIso,
    squadPlayers,
  );
  const { bucketPlayersIndex, currencySymbol, squadBaseCache, squadScoreCache, targetAdviceCache } =
    contextCache;
  const getSquadPlayerScore = (p: PlayerRecord, posRef: string) => {
    const key = `${p.id}::${posRef}`;
    const cached = squadScoreCache.get(key);
    if (cached) return cached;

    let base = squadBaseCache.get(p.id);
    if (!base) {
      const dna = evaluatePlayerClubDna(
        p.position,
        p.attributes,
        clubDnaWeights,
        divisionBenchmarks,
      ).overallDnaScore;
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

  const items: ShortlistTargetAdvice[] = shortlistTargets.map((target) => {
    const cachedAdvice = targetAdviceCache.get(target);
    if (cachedAdvice) return cachedAdvice;
    const synthetic = buildScoutTargetPlayerRecord(target);
    const exactSlot = classifyExactPositionSlot(target.primaryPosition);
    const bucketCode = mapExactSlotToBucketCode(exactSlot);

    const dual = evaluateDualPhaseRoles(synthetic, 2, customRoleWeights);
    const needsFallbackRole =
      !dual.bestInPossession || !dual.bestInPossession.name || dual.bestInPossession.fit == null;
    const fallbackRole = needsFallbackRole ? computeTargetBestRoleFit(target) : null;
    const bestIpRole =
      dual.bestInPossession?.name || fallbackRole?.roleName || 'Central Midfielder';
    const bestOopRole = dual.bestOutOfPossession?.name || bestIpRole;
    const ipRoleFitPct = dual.bestInPossession?.fit ?? fallbackRole?.fitPct ?? 50;
    const oopRoleFitPct = dual.bestOutOfPossession?.fit ?? ipRoleFitPct;

    const dna = evaluatePlayerClubDna(
      target.primaryPosition,
      synthetic.attributes,
      clubDnaWeights,
      divisionBenchmarks,
    );
    const archetype = evaluatePlaybookArchetype(target.primaryPosition, target.attributes);
    const character = evaluateTargetCharacter(target, synthetic);
    const precomputedArchScore = hasAllArchetypeAttributes(exactSlot, target.attributes)
      ? archetype.score
      : undefined;
    const targetHolistic = computeHolisticFootballScore(
      synthetic,
      target.primaryPosition,
      dna.overallDnaScore,
      ipRoleFitPct,
      oopRoleFitPct,
      character.modifier,
      precomputedArchScore,
    );

    const { need, activeSeniors, exitCandidates } =
      bucketPlayersIndex.get(bucketCode) ?? EMPTY_BUCKET_PLAYERS_ENTRY;

    // Determine primary starters in this bucket (top 2 for CB/CM/W, top 1 for GK/RB/LB/DM/AM/ST)
    const starterSlots = bucketCode === 'CB' || bucketCode === 'CM' || bucketCode === 'W' ? 2 : 1;
    const starters = activeSeniors.slice(0, starterSlots);
    const backups = activeSeniors.slice(starterSlots);

    // Find the weakest current starter we could directly upgrade, or an exit/backup candidate
    const targetDualFit = ipRoleFitPct * 0.6 + oopRoleFitPct * 0.4;
    let bestStarterToUpgrade: {
      player: PlayerRecord;
      delta: number;
      trailsOnBothFitAndDna: boolean;
    } | null = null;
    for (const st of starters) {
      const stEval = getSquadPlayerScore(st, target.primaryPosition);
      const delta = Math.round((targetHolistic - stEval.score) * 10) / 10;
      const stDualFit = stEval.ipFit * 0.6 + stEval.oopFit * 0.4;
      const trailsOnBothFitAndDna =
        targetDualFit < stDualFit - 0.5 &&
        dna.overallDnaScore !== null &&
        stEval.dna !== null &&
        dna.overallDnaScore < stEval.dna - 0.5;
      if (!bestStarterToUpgrade || delta > bestStarterToUpgrade.delta) {
        bestStarterToUpgrade = { player: st, delta, trailsOnBothFitAndDna };
      }
    }

    let bestExitOrBackup: {
      player: PlayerRecord;
      delta: number;
      isExitSlot: boolean;
    } | null = null;
    for (const ex of exitCandidates) {
      const exEval = getSquadPlayerScore(ex.player, target.primaryPosition);
      const delta = Math.round((targetHolistic - exEval.score) * 10) / 10;
      if (!bestExitOrBackup || delta > bestExitOrBackup.delta) {
        bestExitOrBackup = { player: ex.player, delta, isExitSlot: true };
      }
    }
    if (!bestExitOrBackup) {
      for (const bk of backups) {
        const bkEval = getSquadPlayerScore(bk, target.primaryPosition);
        const delta = Math.round((targetHolistic - bkEval.score) * 10) / 10;
        if (!bestExitOrBackup || delta > bestExitOrBackup.delta) {
          bestExitOrBackup = { player: bk, delta, isExitSlot: false };
        }
      }
    }

    const isGenuineSigningGap = need?.status === 'Need Signing';
    const isSuccessionGap = Boolean(need?.hasSuccessionGap);
    const hasReplaceBeforeSelling = exitCandidates.some(
      (e) => e.verdict === 'Replace Before Selling',
    );

    // Pick the primary incumbent to compare against & test budget against
    let targetIncumbent: PlayerRecord | null = null;
    let incumbentRoleLabel: ShortlistTargetAdvice['incumbentRoleLabel'] = null;
    let footballDelta: number | null = null;

    const beatsStarterClearly =
      bestStarterToUpgrade !== null &&
      bestStarterToUpgrade.delta >= 2.5 &&
      !bestStarterToUpgrade.trailsOnBothFitAndDna &&
      !character.hasSeriousRedFlag;

    if (beatsStarterClearly && bestStarterToUpgrade) {
      targetIncumbent = bestStarterToUpgrade.player;
      incumbentRoleLabel = 'First-Team Starter';
      footballDelta = bestStarterToUpgrade.delta;
    } else if ((hasReplaceBeforeSelling || exitCandidates.length > 0) && bestExitOrBackup) {
      targetIncumbent = bestExitOrBackup.player;
      incumbentRoleLabel = 'Expiring/Exit Slot';
      footballDelta = bestExitOrBackup.delta;
    } else if (bestStarterToUpgrade) {
      targetIncumbent = bestStarterToUpgrade.player;
      incumbentRoleLabel = 'First-Team Starter';
      footballDelta = bestStarterToUpgrade.delta;
    } else if (bestExitOrBackup) {
      targetIncumbent = bestExitOrBackup.player;
      incumbentRoleLabel = 'Senior Rotation/Backup';
      footballDelta = bestExitOrBackup.delta;
    }

    const comparisonPrecomputed = { syntheticTarget: synthetic, targetArchetype: archetype };
    let comparison = targetIncumbent
      ? buildTargetVsStarterComparison(target, targetIncumbent, comparisonPrecomputed)
      : null;

    let budget = evaluateBudgetGate(
      target,
      targetIncumbent,
      audit,
      transferBudgetRemaining,
      managedClubCountry,
      pendingBidsTransferBudgetRemaining,
    );

    // Determine whether target meets division/squad baseline quality
    const meetsStarterBaseline =
      ipRoleFitPct >= 58 ||
      (dna.overallDnaScore !== null && dna.overallDnaScore >= 56) ||
      (footballDelta ?? -99) >= -1;
    const isYoungSuccessorProfile =
      isAgeAtMost(target.age, 23) &&
      !character.hasSeriousRedFlag &&
      ((dna.overallDnaScore !== null && dna.overallDnaScore >= 52) ||
        ipRoleFitPct >= 55 ||
        (footballDelta ?? -99) >= -4);
    const hasLetExpireExit = exitCandidates.some((e) => e.verdict === 'Let Expire');

    // Classify into exact tier
    let tier: ShortlistRecommendationTier = 'below_squad_level';
    let tierLabel = 'Below Squad Level';
    let badgeTone: ShortlistTargetAdvice['badgeTone'] = 'slate';

    // An undecoded/zero wage must never invent a fake weekly saving vs a paid squad player.
    const hasKnownTargetWage =
      target.isFreeAgent ||
      (typeof target.currentWagePw === 'number' && target.currentWagePw > 0) ||
      (typeof target.demandedWageEur === 'number' && target.demandedWageEur > 0);

    const starterBudget =
      bestStarterToUpgrade && targetIncumbent?.id !== bestStarterToUpgrade.player.id
        ? evaluateBudgetGate(
            target,
            bestStarterToUpgrade.player,
            audit,
            transferBudgetRemaining,
            managedClubCountry,
            pendingBidsTransferBudgetRemaining,
          )
        : budget;

    const cheaperThanStarterSameLevel =
      bestStarterToUpgrade !== null &&
      bestStarterToUpgrade.delta >= 0.5 &&
      !bestStarterToUpgrade.trailsOnBothFitAndDna &&
      hasKnownTargetWage &&
      starterBudget.passesBudgetGate &&
      starterBudget.netWeeklyWageDelta !== null &&
      starterBudget.netWeeklyWageDelta <= -75 &&
      !character.hasSeriousRedFlag;

    const cheaperBackupUpgrade =
      bestExitOrBackup !== null &&
      bestExitOrBackup.delta >= -0.5 &&
      hasKnownTargetWage &&
      budget.expectedWagePw <= (bestExitOrBackup.player.wagePw || 0) - 40 &&
      !character.hasSeriousRedFlag;

    const isFootballUpgradeOrGapFit =
      beatsStarterClearly ||
      cheaperThanStarterSameLevel ||
      (isGenuineSigningGap && meetsStarterBaseline) ||
      (hasReplaceBeforeSelling && meetsStarterBaseline) ||
      cheaperBackupUpgrade ||
      ((isSuccessionGap || hasLetExpireExit) && isYoungSuccessorProfile);

    if (
      !budget.passesBudgetGate &&
      !(cheaperThanStarterSameLevel && starterBudget.passesBudgetGate)
    ) {
      if (isFootballUpgradeOrGapFit) {
        tier = 'monitor_budget_blocked';
        tierLabel = 'Watch · Fee/Wage Blocked';
        badgeTone = 'amber';
      } else {
        tier = 'below_squad_level';
        tierLabel = 'Skip · Covered & Costly';
        badgeTone = 'slate';
      }
    } else if ((beatsStarterClearly || cheaperThanStarterSameLevel) && bestStarterToUpgrade) {
      if (targetIncumbent?.id !== bestStarterToUpgrade.player.id) {
        targetIncumbent = bestStarterToUpgrade.player;
        incumbentRoleLabel = 'First-Team Starter';
        footballDelta = bestStarterToUpgrade.delta;
        comparison = buildTargetVsStarterComparison(target, targetIncumbent, comparisonPrecomputed);
        budget = starterBudget;
      }
      tier = 'direct_xi_upgrade';
      tierLabel = 'Direct XI Upgrade';
      badgeTone = 'emerald';
    } else if ((isGenuineSigningGap || hasReplaceBeforeSelling) && meetsStarterBaseline) {
      tier = 'fills_gap_now';
      tierLabel = 'Fills Gap Now';
      badgeTone = 'sky';
    } else if (cheaperBackupUpgrade && bestExitOrBackup) {
      const switchedIncumbent = targetIncumbent?.id !== bestExitOrBackup.player.id;
      targetIncumbent = bestExitOrBackup.player;
      incumbentRoleLabel = bestExitOrBackup.isExitSlot
        ? 'Expiring/Exit Slot'
        : 'Senior Rotation/Backup';
      footballDelta = bestExitOrBackup.delta;
      if (switchedIncumbent) {
        comparison = buildTargetVsStarterComparison(target, targetIncumbent, comparisonPrecomputed);
        budget = evaluateBudgetGate(
          target,
          targetIncumbent,
          audit,
          transferBudgetRemaining,
          managedClubCountry,
          pendingBidsTransferBudgetRemaining,
        );
      }
      tier = 'cheaper_squad_upgrade';
      tierLabel = 'Cheaper Squad Upgrade';
      badgeTone = 'teal';
    } else if ((isSuccessionGap || hasLetExpireExit) && isYoungSuccessorProfile) {
      tier = 'future_succession';
      tierLabel = 'Future U23 Successor';
      badgeTone = 'purple';
    } else {
      tier = 'below_squad_level';
      tierLabel =
        need?.status === 'Promote Internal'
          ? 'Skip · U21 Ready Internally'
          : 'Depth Only · Covered';
      badgeTone = 'slate';
    }

    const isActionable =
      tier === 'direct_xi_upgrade' ||
      tier === 'fills_gap_now' ||
      tier === 'cheaper_squad_upgrade' ||
      tier === 'future_succession';

    // Build crisp plain-English narratives ("Now", "Future", "Why", "Deal")
    const topPosDeltas = (comparison?.radarAxes || [])
      .filter((ax) => ax.delta > 0)
      .sort((a, b) => b.delta - a.delta)
      .slice(0, 3)
      .map((ax) => `${ax.label} +${ax.delta}`);
    const attrEdgeText = topPosDeltas.length > 0 ? ` (${topPosDeltas.join(', ')})` : '';
    const charBit =
      character.positiveSignals.length > 0
        ? ` · ${character.positiveSignals.slice(0, 2).join(', ')}`
        : character.riskSignals.length > 0
          ? ` · Watch: ${character.riskSignals.slice(0, 2).join(', ')}`
          : '';
    const formationLabel = lastMatchTactic?.inPossessionFormation || '4-3-3';

    let headline = '';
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
          ? `saving ${formatExactWeeklyWage(Math.abs(budget.netWeeklyWageDelta), currencySymbol)}`
          : budget.netWeeklyWageDelta === 0
            ? 'on matching wages'
            : `for ${formatSignedWeeklyWageDelta(budget.netWeeklyWageDelta ?? 0, currencySymbol)} within budget`;
      const safeDelta = footballDelta ?? 0;
      const deltaPhrase =
        safeDelta > 0
          ? `Beats ${targetIncumbent.name} by +${safeDelta.toFixed(1)} overall role/DNA score`
          : `Matches ${targetIncumbent.name} on overall role/DNA score (${safeDelta.toFixed(1)})`;
      headline = `Direct First-Team Upgrade on ${targetIncumbent.name} (${bucketCode})`;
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
      headline =
        hasReplaceBeforeSelling && targetIncumbent
          ? `Unlocks Selling ${targetIncumbent.name} & Covers ${bucketCode} Now`
          : `Plugs Immediate ${bucketCode} Depth Gap (${need?.effectiveReadyCount ?? 0}/${need?.idealMin ?? 2} Ready)`;
      howFitsNow = `Fills an open first-team ${bucketCode} slot immediately in your ${formationLabel} as ${bestIpRole} (IP ${ipRoleFitPct}%) / ${bestOopRole} (OOP ${oopRoleFitPct}%), meeting your ${audit.leagueLevelCalibration.competitionName} standard without stretching finances.`;
      howFitsFuture =
        validTargetAge === null
          ? `Age not decoded — verify his age curve before committing to a long contract.`
          : validTargetAge <= 23
            ? `Age ${validTargetAge} (${character.personalityLabel}) — can grow from rotation cover into a multi-season starter.`
            : `Age ${validTargetAge} (${character.personalityLabel}) — stabilises ${bucketCode} depth this season while keeping wage commitments disciplined.`;
      whyUpgradeOrHold = `Directly resolves your ${bucketCode} shortage${attrEdgeText}${charBit}. ${budget.budgetSummary}.`;
    } else if (tier === 'cheaper_squad_upgrade' && targetIncumbent) {
      const savedPw = Math.abs(budget.netWeeklyWageDelta ?? 0);
      headline = `Cheaper ${bucketCode} Upgrade vs ${targetIncumbent.name} (Saves ${formatExactWeeklyWage(savedPw, currencySymbol)})`;
      howFitsNow = `Replaces ${targetIncumbent.name} (${formatExactWeeklyWage(targetIncumbent.wagePw, currencySymbol)}) in the ${bucketCode} rotation as ${bestIpRole} / ${bestOopRole} (${ipRoleFitPct}% IP fit) while trimming ${formatExactWeeklyWage(savedPw, currencySymbol)} off payroll.`;
      howFitsFuture =
        validTargetAge !== null && validIncumbentAge !== null && validTargetAge < validIncumbentAge
          ? `${validIncumbentAge - validTargetAge} years younger than ${targetIncumbent.name} — lowers squad age and wage bill simultaneously.`
          : `Keeps matchday cover intact on leaner wages so funds can go toward priority starters.`;
      whyUpgradeOrHold = `Matches or improves on ${targetIncumbent.name}${attrEdgeText} at lower weekly cost${charBit}. ${budget.budgetSummary}.`;
    } else if (tier === 'future_succession') {
      const validDet = readValidAttribute(synthetic.attributes?.determination);
      const detSuffix = validDet !== null ? `, Det ${validDet}/20` : '';
      headline = `U23 ${bucketCode} Successor for Next 12–24 Months (Age ${formatAge(target.age)})`;
      howFitsNow = `Joins as rotational ${bucketCode} cover (${bestIpRole} IP ${ipRoleFitPct}% / ${bestOopRole} OOP ${oopRoleFitPct}%) to learn your ${formationLabel} without blocking your current starter.`;
      howFitsFuture =
        budget.dealRoute === 'loan_option'
          ? `Loan enquiry is strictly a 1-season stopgap (extensions are rare and you do not own the resale asset) unless you negotiate an affordable optional future fee.`
          : isSuccessionGap
            ? `Directly fixes your 28+ ${bucketCode} Succession Gap — ready to inherit the starting role within 12–18 months (${character.personalityLabel}${detSuffix}).`
            : `Potential future ${bucketCode} option when expiring contracts depart — confirm interest and wage demands in FM27 before committing.`;
      whyUpgradeOrHold = `Strong age-curve & character fit (Age ${formatAge(target.age)}, ${character.personalityLabel}${charBit}). ${budget.budgetSummary}.`;
    } else if (tier === 'monitor_budget_blocked') {
      headline =
        targetIncumbent && beatsStarterClearly
          ? `Football Upgrade on ${targetIncumbent.name} — Blocked by Club Budget Today`
          : `Strong ${bucketCode} Fit — Outside Current Club Budget`;
      howFitsNow = `On the pitch he would ${beatsStarterClearly && targetIncumbent ? `upgrade ${targetIncumbent.name}${attrEdgeText}` : `strengthen ${bucketCode}`} as ${bestIpRole} (${ipRoleFitPct}% IP), but ${budget.budgetSummary}.`;
      howFitsFuture =
        budget.whenViableNote ||
        `Keep on your in-game shortlist and monitor his contract/asking price next window.`;
      whyUpgradeOrHold =
        `Blocked by Strict Club Budget Gate: ${budget.budgetSummary}. ${budget.whenViableNote || ''}`.trim();
    } else {
      headline =
        need?.status === 'Promote Internal'
          ? `Skip — Promote Ready U21 at ${bucketCode} Instead`
          : `No Clear Upgrade Over Current ${bucketCode} Options`;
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

    const tierBaseScore: Record<ShortlistRecommendationTier, number> = {
      direct_xi_upgrade: 1000,
      fills_gap_now: 800,
      cheaper_squad_upgrade: 650,
      future_succession: 500,
      monitor_budget_blocked: 250,
      below_squad_level: 50,
    };
    const priorityScore =
      tierBaseScore[tier] +
      (footballDelta ?? 0) * 6 +
      (dna.overallDnaScore ?? 0) * 0.5 +
      ipRoleFitPct * 0.4 +
      (budget.netWeeklyWageDelta !== null && budget.netWeeklyWageDelta < 0 ? 18 : 0);

    const advice: ShortlistTargetAdvice = {
      target,
      syntheticPlayer: synthetic,
      bucketCode,
      exactSlot,
      tier,
      tierLabel,
      badgeTone,
      priorityScore: Math.round(priorityScore * 10) / 10,
      isActionable,
      bestIpRole,
      bestOopRole,
      ipRoleFitPct,
      oopRoleFitPct,
      dnaFitPct: dna.overallDnaScore,
      archetypeName: archetype.name,
      archetypeScore: archetype.score,
      targetIncumbent,
      incumbentRoleLabel,
      comparison,
      footballDelta,
      budget,
      character,
      matchedNeed: need,
      headline,
      howFitsNow,
      howFitsFuture,
      whyUpgradeOrHold,
      dealStructureAdvice,
    };
    targetAdviceCache.set(target, advice);
    return advice;
  });

  items.sort((a, b) => b.priorityScore - a.priorityScore);

  const bySquadPlayerId: Record<string, ShortlistTargetAdvice[]> = {};
  const byBucketCode: Record<PositionBucketCode, ShortlistTargetAdvice[]> = {
    GK: [],
    RB: [],
    CB: [],
    LB: [],
    DM: [],
    CM: [],
    AM: [],
    W: [],
    ST: [],
  };

  for (const item of items) {
    byBucketCode[item.bucketCode].push(item);
    if (item.isActionable && item.targetIncumbent) {
      const pid = item.targetIncumbent.id;
      if (!bySquadPlayerId[pid]) bySquadPlayerId[pid] = [];
      bySquadPlayerId[pid].push(item);
    }
  }

  const directUpgrades = items.filter((i) => i.tier === 'direct_xi_upgrade');
  const gapFillersNow = items.filter((i) => i.tier === 'fills_gap_now');
  const cheaperBackups = items.filter((i) => i.tier === 'cheaper_squad_upgrade');
  const futureSuccessors = items.filter((i) => i.tier === 'future_succession');
  const budgetBlocked = items.filter((i) => i.tier === 'monitor_budget_blocked');
  const belowLevel = items.filter((i) => i.tier === 'below_squad_level');
  const loanViableTargets = items.filter(
    (i) => i.budget.passesBudgetGate && i.budget.dealRoute === 'loan_option',
  );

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
