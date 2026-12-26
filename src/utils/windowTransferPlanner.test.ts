/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit tests for R766 Shared-Budget Multi-Position Window Transfer Planner.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { PostDealBudgetLedger } from './postDealBudgetLedger';
import { evaluateInGameShortlist, type ShortlistTargetAdvice } from './shortlistAdviceEngine';
import {
  buildSquadTransferAudit,
  type PlayerTransferAdvice,
  type PositionBucketCode,
  type PositionalSigningNeed,
  type SquadTransferAuditSummary,
} from './transferAudit';
import { buildPlanImpact } from './transferPlan';
import {
  buildPlanMovesFromWindowPlan,
  buildWindowTransferPlan,
  getDealRouteLabel,
  getWindowPlanCandidateKey,
  WINDOW_PLAN_MAX_ALTERNATIVES,
} from './windowTransferPlanner';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    uid: 1001,
    number: 4,
    name: 'Senior Starter',
    position: 'D (C)',
    apps: '20',
    minutes: 1700,
    rating: 7.0,
    goals: 1,
    xG: 0.8,
    xGPer90: 0.04,
    assists: 1,
    xA: 0.6,
    xAPer90: 0.03,
    drbPer90: 0.5,
    prPassesPer90: 4.0,
    hdrPct: 68,
    intPer90: 1.8,
    tckPct: 78,
    personality: 'Professional',
    age: 28,
    ability: 3.5,
    potential: 3.5,
    potentialUncertain: false,
    expires: '2029-06-30',
    contractExpiryMonths: 30,
    nation: 'England',
    wagePw: 20_000,
    marketValue: 4_000_000,
    marketValueState: 'ok',
    status: 'Starter',
    attributes: { tackling: 15, marking: 15, positioning: 14 },
    ipRole: 'Ball-Playing Defender',
    oopRole: 'Stopper',
    notes: '',
    ...overrides,
  };
}

function makeNeed(
  code: PositionBucketCode,
  overrides: Partial<PositionalSigningNeed> = {},
): PositionalSigningNeed {
  return {
    code,
    label: code,
    currentCount: 2,
    effectiveReadyCount: 2,
    totalWithCoverCount: 2,
    idealMin: 2,
    idealMax: 3,
    status: 'Balanced',
    hasSuccessionGap: false,
    seniorPrimaryPlayers: [makePlayer({ id: `starter-${code}`, position: code })],
    secondaryCoverPlayers: [],
    firstTeamReadyYouthPlayers: [],
    academyProspectPlayers: [],
    youthReservePlayers: [],
    onLoanPlayers: [],
    players: [],
    scoutProfile: '',
    ...overrides,
  };
}

function makeCandidate(
  name: string,
  bucketCode: PositionBucketCode,
  options: {
    uid?: number;
    age?: number;
    dealRoute?: ShortlistTargetAdvice['budget']['dealRoute'];
    estimatedFee?: number | null;
    openingBid?: number | null;
    expectedWagePw?: number;
    netWeeklyWageDelta?: number | null;
    ipRoleFitPct?: number;
    oopRoleFitPct?: number;
    dnaFitPct?: number | null;
    priorityScore?: number;
    tier?: ShortlistTargetAdvice['tier'];
    willingnessVerdict?: 'Likely' | 'Possible' | 'Unlikely' | 'Unknown';
    willingnessReasons?: string[];
    loanVerdict?: 'Realistic' | 'Stretch' | 'Unavailable';
    loanReasons?: string[];
    club?: string;
  } = {},
): ShortlistTargetAdvice {
  const target: RecruitmentTarget = {
    uid: options.uid ?? 0,
    name,
    currentClub: options.club ?? 'Rival FC',
    primaryPosition: bucketCode,
    age: options.age ?? 23,
    nationality: 'England',
    currentWagePw: options.expectedWagePw ?? 12_000,
    demandedWageEur: 0,
    contractExpiryMonths: 18,
    transferValue: options.estimatedFee ?? 0,
    isFreeAgent: options.dealRoute === 'free_agent',
    attributes: { pace: 14, passing: 14 },
  };
  return {
    target,
    syntheticPlayer: makePlayer({ id: `target-${name}`, name, age: options.age ?? 23 }),
    bucketCode,
    exactSlot: bucketCode as ShortlistTargetAdvice['exactSlot'],
    tier: options.tier ?? 'fills_gap_now',
    tierLabel: 'Fills Gap Now',
    badgeTone: 'sky',
    priorityScore: options.priorityScore ?? 75,
    isActionable: true,
    bestIpRole: 'Central Defender',
    bestOopRole: 'Stopper',
    ipRoleFitPct: options.ipRoleFitPct ?? 80,
    oopRoleFitPct: options.oopRoleFitPct ?? 78,
    dnaFitPct: options.dnaFitPct === undefined ? 76 : options.dnaFitPct,
    archetypeName: 'Composed Defender',
    archetypeScore: 78,
    targetIncumbent: null,
    incumbentRoleLabel: null,
    comparison: null,
    footballDelta: 4,
    budget: {
      passesBudgetGate: true,
      dealRoute: options.dealRoute ?? 'cash_fee',
      estimatedFee: options.estimatedFee === undefined ? 2_000_000 : options.estimatedFee,
      feeLabel: 'Fee',
      expectedWagePw: options.expectedWagePw ?? 12_000,
      netWeeklyWageDelta: options.netWeeklyWageDelta ?? 12_000,
      budgetSummary: 'Fits budget',
      whenViableNote: null,
    },
    bidEstimate:
      options.openingBid !== undefined
        ? {
            estimatedAskingLow: options.openingBid,
            estimatedAskingHigh: options.openingBid,
            openingBid: options.openingBid,
            walkAwayCap: options.openingBid,
            askingRangeLabel: null,
            openingBidLabel: null,
            walkAwayLabel: null,
            basisNote: '',
            instalmentTip: null,
            sellOnTip: null,
            u24TribunalWarning: null,
            fifaMinorWarning: null,
          }
        : undefined,
    willingness: options.willingnessVerdict
      ? {
          verdict: options.willingnessVerdict,
          repDelta: 0,
          reasons: options.willingnessReasons ?? [],
        }
      : undefined,
    loanRealism: options.loanVerdict
      ? {
          verdict: options.loanVerdict,
          parentClubStatus: 'Regular Starter',
          demandedPromise: 'Regular Starter',
          offeredRole: 'Rotation',
          starterFloor: 3.5,
          rotationFloor: 3.0,
          promiseSummary: '',
          badgeLabel: options.loanVerdict,
          reasons: options.loanReasons ?? [],
        }
      : undefined,
    character: {
      modifier: 2,
      personalityLabel: 'Professional',
      positiveSignals: [],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: '',
    howFitsNow: '',
    howFitsFuture: '',
    whyUpgradeOrHold: '',
    dealStructureAdvice: '',
  };
}

function makeAudit(
  needs: PositionalSigningNeed[],
  options: {
    transferBudgetRemaining?: number | null;
    wageHeadroomWeekly?: number | null;
    firstTeamStarterFloor?: number;
    playerAdvice?: PlayerTransferAdvice[];
  } = {},
): Pick<SquadTransferAuditSummary, 'positionalNeeds' | 'clubProfile' | 'tierBenchmarks'> & {
  playerAdvice: PlayerTransferAdvice[];
} {
  return {
    positionalNeeds: needs,
    clubProfile: {
      balanceNum: 20_000_000,
      balanceLabel: '£20M',
      isInDebt: false,
      wagePayrollWeekly: 100_000,
      wageBudgetWeekly: 142_000,
      wageHeadroomWeekly:
        options.wageHeadroomWeekly === undefined ? 42_000 : options.wageHeadroomWeekly,
      wageComplianceSeverity: 'safe',
      wageComplianceLabel: '£100k/wk / £142k/wk',
      isMateriallyOverWageBudget: false,
      transferBudgetRemaining:
        options.transferBudgetRemaining === undefined
          ? 14_500_000
          : options.transferBudgetRemaining,
      monthlyBurnRate: null,
      strategyLabel: 'Balanced',
      strategyHeadline: '',
    } as unknown as SquadTransferAuditSummary['clubProfile'],
    tierBenchmarks: {
      p75PaidWeeklyWage: 25_000,
      medianPaidWeeklyWage: 15_000,
      p75AbilityStars: 3.5,
      top11AvgAbility: 3.5,
      firstTeamStarterFloor: options.firstTeamStarterFloor ?? 3.5,
      firstTeamRotationFloor: 3.0,
      squadBestAbility: 4.0,
      divisionCompared: false,
      divisionDeficits: [],
    },
    playerAdvice: options.playerAdvice ?? [],
  };
}

describe('windowTransferPlanner (R766)', () => {
  test('contains zero raw CA/PA references in source or outputs', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/utils/windowTransferPlanner.ts'),
      'utf8',
    );
    assert.equal(/\.(ca|pa)\b|currentAbility|potentialAbility/i.test(source), false);

    const plan = buildWindowTransferPlan({
      audit: makeAudit([
        makeNeed('LB', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ]),
      shortlistByBucketCode: {
        LB: [
          makeCandidate('Lukas Meier', 'LB', {
            uid: 101,
            dealRoute: 'free_agent',
            estimatedFee: 0,
            expectedWagePw: 14_000,
          }),
        ],
      },
    });
    const moves = buildPlanMovesFromWindowPlan(plan);
    const serialized = JSON.stringify({ plan, moves });
    assert.equal(/\b(CA|PA)\s*[:=]?\s*\d{2,3}\b/.test(serialized), false);
  });

  test('orders flagged buckets by urgency (thin cover > ageing/succession > expiring > weak starter)', () => {
    const audit = makeAudit([
      makeNeed('ST', {
        status: 'Balanced',
        seniorPrimaryPlayers: [makePlayer({ id: 'st-1', position: 'ST', ability: 2.5, age: 25 })],
      }),
      makeNeed('DM', {
        status: 'Balanced',
        seniorPrimaryPlayers: [
          makePlayer({
            id: 'dm-1',
            position: 'DM',
            ability: 3.5,
            age: 26,
            contractExpiryMonths: 6,
          }),
        ],
      }),
      makeNeed('CB', {
        status: 'Balanced',
        hasSuccessionGap: true,
        seniorPrimaryPlayers: [makePlayer({ id: 'cb-1', position: 'CB', ability: 3.5, age: 31 })],
      }),
      makeNeed('LB', {
        status: 'Need Signing',
        currentCount: 0,
        effectiveReadyCount: 0,
        seniorPrimaryPlayers: [],
      }),
    ]);

    const plan = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: {},
    });

    assert.deepEqual(
      plan.slots.map((s) => s.bucketCode),
      ['LB', 'CB', 'DM', 'ST'],
    );
    assert.deepEqual(
      plan.slots.map((s) => s.primaryIssueLabel),
      ['Thin Cover', 'Ageing / Succession', 'Expiring Slot', 'Weak Starter'],
    );
  });

  test('deducts shared SpendingRoom across mixed routes and charges zero fee for free agents and pre-contracts', () => {
    const audit = makeAudit(
      [
        makeNeed('LB', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
        makeNeed('CB', { hasSuccessionGap: true }),
        makeNeed('DM', {
          seniorPrimaryPlayers: [makePlayer({ id: 'dm-1', contractExpiryMonths: 5 })],
        }),
        makeNeed('ST', {
          seniorPrimaryPlayers: [makePlayer({ id: 'st-1', ability: 2.5 })],
        }),
      ],
      { transferBudgetRemaining: 10_000_000, wageHeadroomWeekly: 45_000 },
    );

    const plan = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: {
        LB: [
          makeCandidate('Lukas Meier', 'LB', {
            uid: 101,
            dealRoute: 'free_agent',
            estimatedFee: 500_000, // free agent must deduct £0 fee even if valuation is non-zero
            expectedWagePw: 14_000,
            priorityScore: 90,
          }),
        ],
        CB: [
          makeCandidate('Tomas Silva', 'CB', {
            uid: 102,
            dealRoute: 'cash_fee',
            estimatedFee: 6_800_000,
            expectedWagePw: 16_000,
            priorityScore: 88,
          }),
        ],
        DM: [
          makeCandidate('Mateo Ruiz', 'DM', {
            uid: 103,
            dealRoute: 'pre_contract',
            estimatedFee: 2_000_000, // pre-contract must deduct £0 fee
            expectedWagePw: 9_000,
            priorityScore: 84,
          }),
        ],
        ST: [
          makeCandidate('Expensive Striker', 'ST', {
            uid: 104,
            dealRoute: 'cash_fee',
            estimatedFee: 5_000_000, // exceeds remaining £3.2M
            expectedWagePw: 10_000,
            priorityScore: 95,
          }),
          makeCandidate('Noah Kone', 'ST', {
            uid: 105,
            dealRoute: 'loan_option',
            estimatedFee: 0,
            expectedWagePw: 6_000,
            priorityScore: 80,
          }),
        ],
      },
    });

    assert.equal(plan.filledSlotCount, 4);
    assert.equal(plan.totalTransferSpend, 6_800_000);
    assert.equal(plan.remainingRoom.transferCash, 3_200_000);
    assert.equal(plan.totalWeeklyWageAdded, 45_000);
    assert.equal(plan.remainingRoom.weeklyWageRoom, 0);
    assert.deepEqual(plan.routeCounts, {
      free_agent: 1,
      pre_contract: 1,
      loan_option: 1,
      cash_fee: 1,
    });
    assert.equal(plan.slots[3].picked?.playerName, 'Noah Kone');
    assert.match(plan.slots[3].warning ?? '', /Cash targets exceed remaining £3\.20M budget/);
    assert.equal(plan.budgetStatus, 'tight');
  });

  test('respects R764 PostDealBudgetLedger reconciled figures when present', () => {
    const ledger: PostDealBudgetLedger = {
      available: true,
      currencySymbol: '€',
      hasPriorSnapshot: false,
      priorSnapshotDate: null,
      monthlyCutoffLabel: null,
      reconciliationNote: 'Reconciled after agreed deals',
      monthlyRecord: {
        transferBudget: 15_000_000,
        transferBudgetLabel: '€15M',
        transferDeltaFromPrevious: 0,
        transferDeltaLabel: null,
        wageRoomWeekly: 40_000,
        wageRoomLabel: '€40k/wk',
        wageDeltaFromPrevious: 0,
      },
      afterSettledAndAgreed: {
        transferBudget: 4_000_000,
        transferBudgetLabel: '€4M',
        transferDeltaFromPrevious: -11_000_000,
        transferDeltaLabel: '-€11M',
        wageRoomWeekly: 15_000,
        wageRoomLabel: '€15k/wk',
        wageDeltaFromPrevious: -25_000,
      },
      ifPendingBidsComplete: {
        transferBudget: 4_000_000,
        transferBudgetLabel: '€4M',
        transferDeltaFromPrevious: 0,
        transferDeltaLabel: null,
        wageRoomWeekly: 15_000,
        wageRoomLabel: '€15k/wk',
        wageDeltaFromPrevious: 0,
      },
      committedTransferFeesOut: 11_000_000,
      committedWeeklyWageDelta: 25_000,
      pendingIncomingFeesOut: 0,
      pendingIncomingWeeklyWageDelta: 0,
      pendingOutgoingFeesIn: 0,
      pendingOutgoingWeeklyWageRelief: 0,
      pendingBidsExhaustBudget: false,
      commitments: [],
      postCutoffArrivalCount: 0,
      postCutoffDepartureCount: 0,
      agreedIncomingCount: 1,
      pendingIncomingBidCount: 0,
      pendingOutgoingOfferCount: 0,
    };

    const plan = buildWindowTransferPlan({
      audit: makeAudit(
        [makeNeed('CB', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 })],
        {
          transferBudgetRemaining: 15_000_000,
          wageHeadroomWeekly: 40_000,
        },
      ),
      shortlistByBucketCode: {
        CB: [
          makeCandidate('Too Pricey After Agreed Deal', 'CB', {
            uid: 201,
            dealRoute: 'cash_fee',
            estimatedFee: 6_000_000,
            expectedWagePw: 10_000,
          }),
        ],
      },
      postDealBudgetLedger: ledger,
    });

    assert.equal(plan.usesReconciledLedger, true);
    assert.equal(plan.currencySymbol, '€');
    assert.equal(plan.effectiveStartingRoom.transferCash, 4_000_000);
    assert.equal(plan.effectiveStartingRoom.weeklyWageRoom, 15_000);
    assert.equal(plan.slots[0].picked, null);
    assert.match(plan.slots[0].warning ?? '', /exceeds remaining €4\.00M transfer budget/);
  });

  test('deduplicates multi-position targets across slots so one player is never picked twice', () => {
    const versatilePlayer = makeCandidate('Versatile Defender', 'LB', {
      uid: 301,
      dealRoute: 'free_agent',
      estimatedFee: 0,
      expectedWagePw: 10_000,
      priorityScore: 95,
    });
    const cbBackup = makeCandidate('Dedicated CB', 'CB', {
      uid: 302,
      dealRoute: 'free_agent',
      estimatedFee: 0,
      expectedWagePw: 9_000,
      priorityScore: 80,
    });

    const plan = buildWindowTransferPlan({
      audit: makeAudit([
        makeNeed('LB', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
        makeNeed('CB', {
          status: 'Need Signing',
          currentCount: 1,
          effectiveReadyCount: 1,
          idealMin: 2,
        }),
      ]),
      shortlistByBucketCode: {
        LB: [versatilePlayer],
        CB: [{ ...versatilePlayer, bucketCode: 'CB' }, cbBackup],
      },
    });

    assert.equal(plan.slots[0].bucketCode, 'LB');
    assert.equal(plan.slots[0].picked?.playerName, 'Versatile Defender');
    assert.equal(plan.slots[1].bucketCode, 'CB');
    assert.equal(plan.slots[1].picked?.playerName, 'Dedicated CB');
    assert.equal(
      plan.slots[1].alternatives.some((a) => a.playerName === 'Versatile Defender'),
      false,
    );
  });

  test('attaches up to 5 ranked alternatives and recalculates headroom & downstream affordability on inline swap', () => {
    const cbAlts = Array.from({ length: 7 }, (_, i) =>
      makeCandidate(`CB Option ${i + 1}`, 'CB', {
        uid: 400 + i,
        dealRoute: i === 0 ? 'cash_fee' : 'free_agent',
        estimatedFee: i === 0 ? 8_000_000 : 0,
        expectedWagePw: 10_000 + i * 1_000,
        priorityScore: 90 - i * 2,
      }),
    );
    const stTarget = makeCandidate('Cash Striker', 'ST', {
      uid: 500,
      dealRoute: 'cash_fee',
      estimatedFee: 5_000_000,
      expectedWagePw: 12_000,
      priorityScore: 88,
    });

    const baseAudit = makeAudit(
      [
        makeNeed('CB', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
        makeNeed('ST', { hasSuccessionGap: true }),
      ],
      { transferBudgetRemaining: 10_000_000, wageHeadroomWeekly: 40_000 },
    );

    const initial = buildWindowTransferPlan({
      audit: baseAudit,
      shortlistByBucketCode: { CB: cbAlts, ST: [stTarget] },
    });

    assert.equal(initial.slots[0].picked?.playerName, 'CB Option 1');
    assert.equal(initial.slots[0].alternatives.length, WINDOW_PLAN_MAX_ALTERNATIVES);
    // Remaining cash is £2M, so £5M striker cannot be auto-picked
    assert.equal(initial.slots[1].picked, null);

    // Swap CB to CB Option 2 (Free Agent, £0 fee) -> ST now becomes affordable!
    const altKey = getWindowPlanCandidateKey(cbAlts[1]);
    const swapped = buildWindowTransferPlan({
      audit: baseAudit,
      shortlistByBucketCode: { CB: cbAlts, ST: [stTarget] },
      overrides: { CB: altKey },
    });

    assert.equal(swapped.slots[0].picked?.playerName, 'CB Option 2');
    assert.equal(swapped.slots[0].isManualOverride, true);
    assert.equal(swapped.slots[1].picked?.playerName, 'Cash Striker');
    assert.equal(swapped.totalTransferSpend, 5_000_000);
    assert.equal(swapped.remainingRoom.transferCash, 5_000_000);
  });

  test('flags unwilling, not-for-sale, unavailable-loan, and over-wage targets with plain-English reasons', () => {
    const audit = makeAudit(
      [makeNeed('CM', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 })],
      { transferBudgetRemaining: 10_000_000, wageHeadroomWeekly: 5_000 },
    );

    const plan = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: {
        CM: [
          makeCandidate('Not For Sale Mid', 'CM', {
            uid: 601,
            dealRoute: 'not_for_sale',
            estimatedFee: 0,
            expectedWagePw: 3_000,
          }),
          makeCandidate('Unwilling Star', 'CM', {
            uid: 602,
            dealRoute: 'free_agent',
            estimatedFee: 0,
            expectedWagePw: 3_000,
            willingnessVerdict: 'Unlikely',
            willingnessReasons: ['Club reputation gap is too wide'],
          }),
          makeCandidate('Loan Unavailable', 'CM', {
            uid: 603,
            dealRoute: 'loan_option',
            estimatedFee: 0,
            expectedWagePw: 3_000,
            loanVerdict: 'Unavailable',
            loanReasons: ['Parent club counts him as a Regular Starter'],
          }),
          makeCandidate('Too Expensive Wage', 'CM', {
            uid: 604,
            dealRoute: 'free_agent',
            estimatedFee: 0,
            expectedWagePw: 12_000,
          }),
        ],
      },
    });

    assert.equal(plan.slots[0].picked, null);
    assert.ok(plan.slots[0].warning);
    const reasons = plan.slots[0].alternatives.map((a) => a.blockedReason);
    assert.equal(
      reasons.some((r) => /not for sale/i.test(r ?? '')),
      true,
    );
    assert.equal(
      reasons.some((r) => /reputation gap/i.test(r ?? '')),
      true,
    );
    assert.equal(
      reasons.some((r) => /Regular Starter/i.test(r ?? '')),
      true,
    );
    assert.equal(
      reasons.some((r) => /exceeds remaining .* wage room/i.test(r ?? '')),
      true,
    );
  });

  test('toggles suggested exits to expand shared headroom and exports accurate PlanMoves for buildPlanImpact', () => {
    const exitPlayer1 = makePlayer({
      id: 'exit-1',
      name: 'Surplus Midfielder',
      position: 'MC',
      wagePw: 18_000,
      marketValue: 4_200_000,
      marketValueState: 'ok',
    });
    const exitPlayer2 = makePlayer({
      id: 'exit-2',
      name: 'Expiring Backup',
      position: 'DR',
      wagePw: 8_000,
      marketValue: 1_000_000,
      marketValueState: 'ok',
    });

    const moveOnItems = [
      { player: exitPlayer1, verdict: 'Sell / Transfer List' as const, monthsLeft: 18 },
      { player: exitPlayer2, verdict: 'Let Expire' as const, monthsLeft: 4 },
    ] as unknown as PlayerTransferAdvice[];

    const audit = makeAudit(
      [makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 })],
      { transferBudgetRemaining: 2_000_000, wageHeadroomWeekly: 5_000 },
    );

    const target = makeCandidate('Funded Striker', 'ST', {
      uid: 701,
      dealRoute: 'cash_fee',
      estimatedFee: 5_000_000,
      expectedWagePw: 20_000,
    });

    const withoutExits = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: { ST: [target] },
      moveOnItems,
      includeAllSuggestedExits: false,
    });
    assert.equal(withoutExits.slots[0].picked, null);

    const withExits = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: { ST: [target] },
      moveOnItems,
      includeAllSuggestedExits: true,
    });
    assert.equal(withExits.includedExitCount, 2);
    assert.equal(withExits.totalExitFeesIn, 4_200_000); // Let Expire adds £0 fee
    assert.equal(withExits.totalExitWageRelief, 26_000);
    assert.equal(withExits.slots[0].picked?.playerName, 'Funded Striker');
    assert.equal(withExits.remainingRoom.transferCash, 1_200_000);
    assert.equal(withExits.remainingRoom.weeklyWageRoom, 11_000);

    const moves = buildPlanMovesFromWindowPlan(withExits, { maxMoves: 40 });
    assert.equal(moves.length, 3);
    assert.deepEqual(
      moves.map((m) => m.kind),
      ['sign', 'sell', 'release'],
    );

    const impact = buildPlanImpact([exitPlayer1, exitPlayer2], moves, {
      balance: 10_000_000,
      monthlyNet: 0,
      monthlyBurnRate: 0,
      wagePayrollWeekly: 100_000,
      wageBudgetWeekly: 105_000,
      currencySymbol: '£',
      baselineRunwayMonths: null,
      baselineRunwayLabel: 'Sustainable',
    });
    assert.equal(impact.feeOut, 5_000_000);
    assert.equal(impact.feeIn, 4_200_000);
    assert.equal(impact.wageDeltaWeekly, -6_000); // +20k - 18k - 8k

    // Respects maxMoves cap
    const capped = buildPlanMovesFromWindowPlan(withExits, { maxMoves: 2 });
    assert.equal(capped.length, 2);
  });

  test('handles null budget headroom, manual null override, and helper edge cases cleanly', () => {
    const candidate = makeCandidate('Fallback Target', 'GK', {
      dealRoute: 'cash_fee',
      estimatedFee: null,
      openingBid: 1_500_000,
      expectedWagePw: 4_000,
      dnaFitPct: null,
    });
    assert.match(getWindowPlanCandidateKey(candidate), /^name:fallback target\|rival fc$/);
    assert.equal(getDealRouteLabel('pre_contract'), 'Pre-Contract');

    const audit = makeAudit(
      [makeNeed('GK', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 })],
      { transferBudgetRemaining: null, wageHeadroomWeekly: null },
    );

    const plan = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: { GK: [candidate] },
    });
    assert.equal(plan.slots[0].picked, null);
    assert.match(plan.slots[0].warning ?? '', /no verified transfer cash headroom/);

    const manualSkip = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: { GK: [candidate] },
      overrides: { GK: null },
    });
    assert.equal(manualSkip.slots[0].picked, null);
    assert.equal(manualSkip.slots[0].isManualOverride, true);
  });

  test('R781: loan_option targets with realistic non-zero permanent estimatedFee deduct £0 transfer cash in auto-pick, manual override, and exported PlanMoves', () => {
    const loanCandidate = makeCandidate('Lucas Loanee', 'ST', {
      uid: 7811,
      dealRoute: 'loan_option',
      estimatedFee: 5_000_000, // permanent parent valuation far above £500K budget
      expectedWagePw: 4_500,
      priorityScore: 88,
    });
    const unavailableLoan = makeCandidate('Blocked Loanee', 'ST', {
      uid: 7812,
      dealRoute: 'loan_option',
      estimatedFee: 4_000_000,
      expectedWagePw: 3_000,
      loanVerdict: 'Unavailable',
      priorityScore: 95,
    });
    const overWageLoan = makeCandidate('Expensive Loanee', 'ST', {
      uid: 7813,
      dealRoute: 'loan_option',
      estimatedFee: 4_000_000,
      expectedWagePw: 18_000, // exceeds £10K wage room
      priorityScore: 92,
    });

    const audit = makeAudit(
      [makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 })],
      { transferBudgetRemaining: 500_000, wageHeadroomWeekly: 10_000 },
    );

    const autoPlan = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: { ST: [unavailableLoan, overWageLoan, loanCandidate] },
    });

    assert.equal(autoPlan.filledSlotCount, 1);
    assert.equal(autoPlan.slots[0].picked?.playerName, 'Lucas Loanee');
    assert.equal(autoPlan.slots[0].picked?.estimatedFee, 0);
    assert.equal(autoPlan.totalTransferSpend, 0);
    assert.equal(autoPlan.remainingRoom.transferCash, 500_000);
    assert.equal(autoPlan.totalWeeklyWageAdded, 4_500);
    assert.equal(autoPlan.remainingRoom.weeklyWageRoom, 5_500);
    assert.equal(autoPlan.budgetStatus, 'on_track');

    // Unavailable loan and over-wage loan remain blocked
    const altUnavailable = autoPlan.slots[0].alternatives.find(
      (c) => c.playerName === 'Blocked Loanee',
    );
    const altOverWage = autoPlan.slots[0].alternatives.find(
      (c) => c.playerName === 'Expensive Loanee',
    );
    assert.equal(altUnavailable?.eligibleForAutoPick, false);
    assert.equal(altOverWage?.eligibleForAutoPick, false);

    // Exported transfer plan moves record £0 fee for loan_option
    const exportedMoves = buildPlanMovesFromWindowPlan(autoPlan);
    assert.equal(exportedMoves.length, 1);
    assert.equal(exportedMoves[0].fee, 0);
    assert.equal(exportedMoves[0].wagePw, 4_500);

    // Manual override of a £5M-valued loan_option target keeps transferCash at £500K (not -£4.5M)
    const manualPlan = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: { ST: [loanCandidate] },
      overrides: { ST: getWindowPlanCandidateKey(loanCandidate) },
    });
    assert.equal(manualPlan.slots[0].isManualOverride, true);
    assert.equal(manualPlan.slots[0].picked?.estimatedFee, 0);
    assert.equal(manualPlan.remainingRoom.transferCash, 500_000);
    assert.equal(manualPlan.remainingRoom.weeklyWageRoom, 5_500);
    assert.equal(manualPlan.budgetStatus, 'on_track');

    // End-to-end with real evaluateInGameShortlist output carrying permanent valuation
    const squad: PlayerRecord[] = [
      makePlayer({ id: 'gk-1', uid: 1, position: 'GK', wagePw: 4_000, ability: 3.5 }),
      makePlayer({ id: 'cb-1', uid: 2, position: 'DC', wagePw: 4_000, ability: 3.5 }),
      makePlayer({ id: 'cb-2', uid: 3, position: 'DC', wagePw: 4_000, ability: 3.5 }),
      makePlayer({ id: 'cm-1', uid: 4, position: 'MC', wagePw: 4_000, ability: 3.5 }),
    ];
    const realAudit = buildSquadTransferAudit(squad, '15/08/2027', {
      balanceNum: 5_000_000,
      wagePayrollWeekly: 16_000,
      wageBudgetWeekly: 30_000,
      transferBudgetRemaining: 500_000,
    });
    const loanTarget: RecruitmentTarget = {
      uid: 91001,
      name: 'Real Loan Striker',
      age: 20,
      nationality: 'ENG',
      primaryPosition: 'ST',
      currentClub: 'Premier Parent FC',
      currentWagePw: 8_000,
      demandedWageEur: 0,
      transferValue: 5_000_000,
      isFreeAgent: false,
      isLoanCandidate: true,
      contractExpiryMonths: 36,
      attributes: { pace: 15, acceleration: 15, finishing: 14, offTheBall: 14, composure: 13 },
    };
    const shortlist = evaluateInGameShortlist({
      shortlistTargets: [loanTarget],
      squadPlayers: squad,
      audit: realAudit,
      transferBudgetRemaining: 500_000,
    });
    const stItem = shortlist.byBucketCode.ST?.[0];
    assert.ok(stItem);
    assert.equal(stItem.budget.dealRoute, 'loan_option');
    assert.equal(stItem.budget.estimatedFee, 5_000_000);
    assert.equal(stItem.budget.passesBudgetGate, true);

    const e2ePlan = buildWindowTransferPlan({
      audit: realAudit,
      shortlistByBucketCode: shortlist.byBucketCode,
    });
    const stSlot = e2ePlan.slots.find((s) => s.bucketCode === 'ST');
    assert.ok(stSlot);
    assert.equal(stSlot.picked?.playerName, 'Real Loan Striker');
    assert.equal(stSlot.picked?.estimatedFee, 0);
    assert.equal(e2ePlan.remainingRoom.transferCash, 500_000);
  });

  test('R781: resolveSlotIssues ignores undecoded contractExpiryMonths: 0 sentinels while flagging valid expiring contracts', () => {
    const healthyZeroSentinelWithAdvice = makePlayer({
      id: 'cb-healthy-advice',
      uid: 8001,
      name: 'Healthy Advice CB',
      position: 'DC',
      age: 25,
      ability: 4.0,
      contractExpiryMonths: 0,
    });
    const healthyZeroSentinelNullMonths = makePlayer({
      id: 'cb-null-months',
      uid: 8002,
      name: 'Null Months CB',
      position: 'DC',
      age: 25,
      ability: 4.0,
      contractExpiryMonths: 0,
    });
    const healthyLongContract = makePlayer({
      id: 'cb-long',
      uid: 8003,
      name: 'Long Contract CB',
      position: 'DC',
      age: 24,
      ability: 4.0,
      contractExpiryMonths: 36,
    });
    const expiringFallbackPlayer = makePlayer({
      id: 'rb-expiring-fallback',
      uid: 8004,
      name: 'Expiring Fallback RB',
      position: 'DR',
      age: 25,
      ability: 4.0,
      contractExpiryMonths: 6,
    });
    const expiredAuditedPlayer = makePlayer({
      id: 'lb-expired-audited',
      uid: 8005,
      name: 'Expired Audited LB',
      position: 'DL',
      age: 25,
      ability: 4.0,
      contractExpiryMonths: 0,
    });

    const auditWithAdvice = makeAudit(
      [
        makeNeed('CB', {
          status: 'Balanced',
          currentCount: 3,
          effectiveReadyCount: 3,
          idealMin: 2,
          seniorPrimaryPlayers: [
            healthyZeroSentinelWithAdvice,
            healthyZeroSentinelNullMonths,
            healthyLongContract,
          ],
        }),
        makeNeed('RB', {
          status: 'Balanced',
          currentCount: 2,
          effectiveReadyCount: 2,
          idealMin: 2,
          seniorPrimaryPlayers: [
            expiringFallbackPlayer,
            makePlayer({ id: 'rb-2', age: 24, ability: 4, contractExpiryMonths: 30 }),
          ],
        }),
        makeNeed('LB', {
          status: 'Balanced',
          currentCount: 2,
          effectiveReadyCount: 2,
          idealMin: 2,
          seniorPrimaryPlayers: [
            expiredAuditedPlayer,
            makePlayer({ id: 'lb-2', age: 24, ability: 4, contractExpiryMonths: 30 }),
          ],
        }),
      ],
      {
        transferBudgetRemaining: 5_000_000,
        wageHeadroomWeekly: 20_000,
        playerAdvice: [
          {
            player: healthyZeroSentinelWithAdvice,
            verdict: 'Core Keep',
            monthsLeft: 48,
            age: 25,
            isExpiring: false,
            reasons: [],
            priority: 1,
          } as unknown as PlayerTransferAdvice,
          {
            player: healthyZeroSentinelNullMonths,
            verdict: 'Core Keep',
            monthsLeft: null,
            age: 25,
            isExpiring: false,
            reasons: [],
            priority: 1,
          } as unknown as PlayerTransferAdvice,
          {
            player: expiredAuditedPlayer,
            verdict: 'Let Expire',
            monthsLeft: 0,
            age: 25,
            isExpiring: true,
            reasons: [],
            priority: 1,
          } as unknown as PlayerTransferAdvice,
        ],
      },
    );

    const plan = buildWindowTransferPlan({
      audit: auditWithAdvice,
      shortlistByBucketCode: {},
    });

    // CB with contractExpiryMonths: 0 (monthsLeft: 48 and null) must NOT be flagged
    assert.equal(
      plan.slots.find((s) => s.bucketCode === 'CB'),
      undefined,
    );
    // RB with contractExpiryMonths: 6 (no advice) MUST be flagged as expiring_slot (+45 urgency)
    const rbSlot = plan.slots.find((s) => s.bucketCode === 'RB');
    assert.ok(rbSlot);
    assert.deepEqual(rbSlot.issues, ['expiring_slot']);
    assert.equal(rbSlot.urgencyScore, 45);
    // LB with audited monthsLeft: 0 MUST still be flagged as expiring_slot (+45 urgency)
    const lbSlot = plan.slots.find((s) => s.bucketCode === 'LB');
    assert.ok(lbSlot);
    assert.deepEqual(lbSlot.issues, ['expiring_slot']);
    assert.equal(lbSlot.urgencyScore, 45);

    // When audit.playerAdvice is omitted entirely, contractExpiryMonths: 0 still does not flag
    const auditWithoutAdvice = makeAudit(
      [
        makeNeed('CB', {
          status: 'Balanced',
          currentCount: 2,
          effectiveReadyCount: 2,
          idealMin: 2,
          seniorPrimaryPlayers: [healthyZeroSentinelNullMonths, healthyLongContract],
        }),
      ],
      { transferBudgetRemaining: 5_000_000, wageHeadroomWeekly: 20_000 },
    );
    const planWithoutAdvice = buildWindowTransferPlan({
      audit: auditWithoutAdvice,
      shortlistByBucketCode: {},
    });
    assert.equal(planWithoutAdvice.slots.length, 0);
  });

  test('R804: reports totalAlternativeCount before slicing alternatives to WINDOW_PLAN_MAX_ALTERNATIVES', () => {
    const audit = makeAudit(
      [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
        makeNeed('CB', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      { transferBudgetRemaining: 20_000_000, wageHeadroomWeekly: 100_000 },
    );

    const stCandidates = Array.from({ length: 8 }, (_, idx) =>
      makeCandidate(`Striker ${idx + 1}`, 'ST', {
        uid: 7000 + idx,
        dealRoute: 'free_agent',
        estimatedFee: 0,
        expectedWagePw: 5_000,
        priorityScore: 95 - idx,
      }),
    );
    const cbCandidates = Array.from({ length: 3 }, (_, idx) =>
      makeCandidate(`Defender ${idx + 1}`, 'CB', {
        uid: 7100 + idx,
        dealRoute: 'free_agent',
        estimatedFee: 0,
        expectedWagePw: 5_000,
        priorityScore: 90 - idx,
      }),
    );

    const plan = buildWindowTransferPlan({
      audit,
      shortlistByBucketCode: { ST: stCandidates, CB: cbCandidates },
    });

    const stSlot = plan.slots.find((s) => s.bucketCode === 'ST');
    assert.ok(stSlot);
    assert.equal(stSlot.alternatives.length, WINDOW_PLAN_MAX_ALTERNATIVES);
    assert.equal(stSlot.totalAlternativeCount, 7);

    const cbSlot = plan.slots.find((s) => s.bucketCode === 'CB');
    assert.ok(cbSlot);
    assert.equal(cbSlot.alternatives.length, 2);
    assert.equal(cbSlot.totalAlternativeCount, 2);
  });

  test('R816: excludes unvalued cash_fee targets from auto-pick, keeps them in alternatives, and picks verified alternatives instead', () => {
    const unvaluedStar = makeCandidate('Unvalued Star', 'ST', {
      uid: 8161,
      dealRoute: 'cash_fee',
      estimatedFee: null,
      expectedWagePw: 3_000,
      priorityScore: 96,
      tier: 'direct_xi_upgrade',
    });
    const verifiedFree = makeCandidate('Verified Free ST', 'ST', {
      uid: 8162,
      dealRoute: 'free_agent',
      estimatedFee: 0,
      expectedWagePw: 3_000,
      priorityScore: 80,
    });
    const valuedOpeningBid = makeCandidate('Valued Via Opening Bid ST', 'CB', {
      uid: 8163,
      dealRoute: 'cash_fee',
      estimatedFee: null,
      openingBid: 150_000,
      expectedWagePw: 3_000,
      priorityScore: 84,
    });

    // 1) Indebted / £0 transfer cash club with only an unvalued cash_fee target -> unfilled slot with clear blockedReason
    const indebtedAudit = makeAudit(
      [makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 })],
      { transferBudgetRemaining: 0, wageHeadroomWeekly: 10_000 },
    );
    const alonePlan = buildWindowTransferPlan({
      audit: indebtedAudit,
      shortlistByBucketCode: { ST: [unvaluedStar] },
    });
    const aloneSlot = alonePlan.slots[0];
    assert.equal(aloneSlot.picked, null);
    assert.equal(aloneSlot.alternatives.length, 1);
    assert.equal(aloneSlot.alternatives[0].playerName, 'Unvalued Star');
    assert.equal(aloneSlot.alternatives[0].affordableWithSlotRoom, false);
    assert.equal(aloneSlot.alternatives[0].eligibleForAutoPick, false);
    assert.match(aloneSlot.alternatives[0].blockedReason ?? '', /unvalued/i);
    assert.match(aloneSlot.warning ?? '', /unvalued/i);

    // 2) Solvent club with positive transfer cash -> still blocks unvalued cash_fee from auto-pick, picks verified free agent & keeps unvalued target in alternatives; valued openingBid cash_fee still auto-picks
    const solventAudit = makeAudit(
      [
        makeNeed('ST', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
        makeNeed('CB', { status: 'Need Signing', currentCount: 0, effectiveReadyCount: 0 }),
      ],
      { transferBudgetRemaining: 500_000, wageHeadroomWeekly: 20_000 },
    );
    const mixedPlan = buildWindowTransferPlan({
      audit: solventAudit,
      shortlistByBucketCode: {
        ST: [unvaluedStar, verifiedFree],
        CB: [valuedOpeningBid],
      },
    });
    const stSlot = mixedPlan.slots.find((s) => s.bucketCode === 'ST');
    const cbSlot = mixedPlan.slots.find((s) => s.bucketCode === 'CB');
    assert.ok(stSlot && cbSlot);
    assert.equal(stSlot.picked?.playerName, 'Verified Free ST');
    assert.equal(stSlot.picked?.estimatedFee, 0);
    assert.equal(stSlot.alternatives.length, 1);
    assert.equal(stSlot.alternatives[0].playerName, 'Unvalued Star');
    assert.equal(stSlot.alternatives[0].affordableWithSlotRoom, false);
    assert.equal(stSlot.alternatives[0].eligibleForAutoPick, false);
    assert.match(stSlot.alternatives[0].blockedReason ?? '', /unvalued/i);

    assert.equal(cbSlot.picked?.playerName, 'Valued Via Opening Bid ST');
    assert.equal(cbSlot.picked?.estimatedFee, 150_000);
    assert.equal(cbSlot.picked?.eligibleForAutoPick, true);
  });
});
