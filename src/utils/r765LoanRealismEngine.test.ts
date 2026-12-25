/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R765 unit tests:
 * - Deterministic `evaluateLoanTermsRealism` evaluator (strictly visible FM27 fields, zero raw CA/PA)
 * - `attachBidRealismToShortlistAudit` loanRealism attachment, feeLabel replacement, and cache invalidation
 * - `shortlistFilterEngine` Loan Realism filtering, near-miss relaxation, active badges, and preset persistence
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  attachBidRealismToShortlistAudit,
  evaluateLoanTermsRealism,
  isShortlistLoanCandidate,
} from './shortlistBidRealism';
import { evaluateInGameShortlist, type ShortlistTargetAdvice } from './shortlistAdviceEngine';
import {
  buildShortlistActiveFilterBadges,
  countActiveShortlistAdvancedFilters,
  EMPTY_SHORTLIST_ADVANCED_FILTERS,
  findShortlistNearMisses,
  matchesShortlistAdvancedFilters,
  matchesShortlistTierFilter,
} from './shortlistFilterEngine';
import {
  createShortlistFilterPreset,
  normalizeShortlistFilterPresets,
} from './shortlistFilterPresets';
import { buildSquadTransferAudit } from './transferAudit';

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9701,
    name: "Callum O'Hare",
    age: 21,
    nationality: 'England',
    currentClub: 'Brighton U21',
    primaryPosition: 'D (R)',
    positionRatings: { 'D (R)': 20, 'WB (R)': 18 },
    preferredFoot: 'Right',
    heightCm: 179,
    personality: 'Professional',
    isFreeAgent: false,
    isLoanCandidate: true,
    expires: '30/06/2028',
    contractExpiryMonths: 24,
    currentWagePw: 4_000,
    demandedWageEur: 4_000,
    transferValue: 2_500_000,
    transferValueState: 'ok',
    shortlistOrigin: 'in_game_shortlist',
    playerReputation: 5200,
    clubReputation: 6400,
    squadStatus: 'Fringe Player',
    clubCountry: 'England',
    attributes: {
      pace: 16,
      acceleration: 16,
      stamina: 16,
      tackling: 16,
      marking: 15,
      positioning: 16,
      crossing: 15,
      passing: 15,
      dribbling: 15,
      firstTouch: 15,
      technique: 15,
      decisions: 16,
      anticipation: 16,
      composure: 15,
      concentration: 15,
      teamwork: 16,
      offTheBall: 15,
      workRate: 16,
      determination: 16,
    },
    ...overrides,
  };
}

function makeAdviceStub(
  targetOverrides: Partial<RecruitmentTarget>,
  adviceOverrides: Partial<
    Pick<
      ShortlistTargetAdvice,
      'syntheticPlayer' | 'ipRoleFitPct' | 'oopRoleFitPct' | 'footballDelta' | 'targetIncumbent'
    >
  > = {},
): Pick<
  ShortlistTargetAdvice,
  | 'target'
  | 'syntheticPlayer'
  | 'ipRoleFitPct'
  | 'oopRoleFitPct'
  | 'footballDelta'
  | 'targetIncumbent'
> {
  const target = makeTarget(targetOverrides);
  return {
    target,
    syntheticPlayer: makeComponentPlayer({
      id: `target-${target.uid}`,
      name: target.name,
      age: target.age ?? 21,
      ability: 2.8,
      potential: 3.8,
      position: target.primaryPosition,
    }),
    ipRoleFitPct: 76,
    oopRoleFitPct: 74,
    footballDelta: 0,
    targetIncumbent: makeComponentPlayer({ id: 'inc-1', name: 'Incumbent RB', ability: 3.0 }),
    ...adviceOverrides,
  };
}

const FLOORS = {
  firstTeamStarterFloor: 3.0,
  firstTeamRotationFloor: 2.5,
};

test('R765: evaluateLoanTermsRealism marks parent-club Star, Important, Regular Starter, and First Choice GK as Unavailable', () => {
  for (const status of [
    'Star Player',
    'Important Player',
    'Regular Starter',
    'First Choice Goalkeeper',
  ]) {
    const res = evaluateLoanTermsRealism(makeAdviceStub({ squadStatus: status, age: 25 }), FLOORS);
    assert.ok(res);
    assert.equal(res.verdict, 'Unavailable', `Expected ${status} to be Unavailable`);
    assert.equal(res.parentClubStatus, status);
    assert.equal(res.demandedPromise, null);
    assert.equal(res.badgeLabel, 'Loan: Unavailable');
    assert.ok(res.reasons.some((r) => r.includes(status)));
  }
});

test('R765: evaluateLoanTermsRealism maps U21 Fringe Player meeting rotation floor to Realistic Rotation', () => {
  const res = evaluateLoanTermsRealism(
    makeAdviceStub(
      { squadStatus: 'Fringe Player', age: 21 },
      {
        syntheticPlayer: makeComponentPlayer({ ability: 2.7 }),
        ipRoleFitPct: 78,
        oopRoleFitPct: 73,
      },
    ),
    FLOORS,
  );
  assert.ok(res);
  assert.equal(res.verdict, 'Realistic');
  assert.equal(res.parentClubStatus, 'Fringe Player');
  assert.equal(res.demandedPromise, 'Squad Player');
  assert.equal(res.offeredRole, 'Rotation');
  assert.equal(res.badgeLabel, 'Loan: Realistic · Rotation');
  assert.match(res.promiseSummary, /Demands Squad Player · Offer Rotation/);
});

test('R765: evaluateLoanTermsRealism classifies Squad Player vs Starter, Rotation, and Backup offered roles', () => {
  // Squad Player (demands Regular Starter) + Starter offered -> Realistic
  const starterLoan = evaluateLoanTermsRealism(
    makeAdviceStub(
      { squadStatus: 'Squad Player', age: 20 },
      {
        syntheticPlayer: makeComponentPlayer({ ability: 3.4 }),
        ipRoleFitPct: 80,
        oopRoleFitPct: 77,
        footballDelta: 4,
      },
    ),
    FLOORS,
  );
  assert.ok(starterLoan);
  assert.equal(starterLoan.verdict, 'Realistic');
  assert.equal(starterLoan.demandedPromise, 'Regular Starter');
  assert.equal(starterLoan.offeredRole, 'Starter');
  assert.equal(starterLoan.badgeLabel, 'Loan: Realistic · Starter');

  // Squad Player (demands Regular Starter) + Rotation offered -> Stretch (gap = 1)
  const stretchLoan = evaluateLoanTermsRealism(
    makeAdviceStub(
      { squadStatus: 'Squad Player', age: 20 },
      {
        syntheticPlayer: makeComponentPlayer({ ability: 2.7 }),
        ipRoleFitPct: 74,
        oopRoleFitPct: 71,
        footballDelta: -1,
      },
    ),
    FLOORS,
  );
  assert.ok(stretchLoan);
  assert.equal(stretchLoan.verdict, 'Stretch');
  assert.equal(stretchLoan.demandedPromise, 'Regular Starter');
  assert.equal(stretchLoan.offeredRole, 'Rotation');
  assert.equal(stretchLoan.badgeLabel, 'Loan: Stretch · Rotation');

  // Squad Player (demands Regular Starter) + Backup offered -> Unavailable (gap = 2)
  const gapTooWide = evaluateLoanTermsRealism(
    makeAdviceStub(
      { squadStatus: 'Squad Player', age: 20 },
      {
        syntheticPlayer: makeComponentPlayer({ ability: 1.8 }),
        ipRoleFitPct: 60,
        oopRoleFitPct: 58,
        footballDelta: -8,
      },
    ),
    FLOORS,
  );
  assert.ok(gapTooWide);
  assert.equal(gapTooWide.verdict, 'Unavailable');
  assert.equal(gapTooWide.demandedPromise, 'Regular Starter');
  assert.equal(gapTooWide.offeredRole, 'Backup');
  assert.equal(gapTooWide.badgeLabel, 'Loan: Unavailable');
});

test('R765: evaluateLoanTermsRealism handles Impact Sub, Surplus, senior Fringe, unrecognized status, and missing squadStatus safely', () => {
  const impactSub = evaluateLoanTermsRealism(
    makeAdviceStub({ squadStatus: 'Impact Sub', age: 23 }),
    FLOORS,
  );
  assert.ok(impactSub);
  assert.equal(impactSub.demandedPromise, 'Squad Player');
  assert.equal(impactSub.verdict, 'Realistic');

  const surplus = evaluateLoanTermsRealism(
    makeAdviceStub(
      { squadStatus: 'Surplus to Requirements', age: 27 },
      {
        syntheticPlayer: makeComponentPlayer({ ability: 2.0 }),
        ipRoleFitPct: 62,
        oopRoleFitPct: 60,
      },
    ),
    FLOORS,
  );
  assert.ok(surplus);
  assert.equal(surplus.demandedPromise, 'Impact Sub / Backup');
  assert.equal(surplus.offeredRole, 'Backup');
  assert.equal(surplus.verdict, 'Realistic');

  const seniorFringe = evaluateLoanTermsRealism(
    makeAdviceStub({ squadStatus: 'Fringe Player', age: 25 }),
    FLOORS,
  );
  assert.ok(seniorFringe);
  assert.equal(seniorFringe.demandedPromise, 'Impact Sub / Backup');
  assert.equal(seniorFringe.verdict, 'Realistic');

  const customStatus = evaluateLoanTermsRealism(
    makeAdviceStub({ squadStatus: 'Development Loanee', age: 19 }),
    FLOORS,
  );
  assert.ok(customStatus);
  assert.equal(customStatus.demandedPromise, 'Squad Player');
  assert.equal(customStatus.verdict, 'Realistic');

  // Missing / empty squadStatus falls back to Stretch with explicit unverified note
  const missingStatus = evaluateLoanTermsRealism(
    makeAdviceStub({ squadStatus: undefined, age: 21 }),
    FLOORS,
  );
  assert.ok(missingStatus);
  assert.equal(missingStatus.verdict, 'Stretch');
  assert.equal(missingStatus.parentClubStatus, null);
  assert.match(missingStatus.promiseSummary, /Status unverified/i);
  assert.ok(missingStatus.reasons.some((r) => /missing\/unverified/i.test(r)));

  const emptyStatus = evaluateLoanTermsRealism(
    makeAdviceStub({ squadStatus: '   ', age: 26 }),
    FLOORS,
  );
  assert.ok(emptyStatus);
  assert.equal(emptyStatus.verdict, 'Stretch');
  assert.equal(emptyStatus.demandedPromise, 'Impact Sub / Backup');
});

test('R765: attachBidRealismToShortlistAudit attaches loanRealism, replaces terms unverified on loan_option, never blocks permanent transfers, and invalidates cache on floor changes', () => {
  const squad = makeComponentSquad();
  const audit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: 25_000_000,
    transferBudgetRemaining: 10_000_000,
    wageBudgetWeekly: 900_000,
    wagePayrollWeekly: 600_000,
  });

  const loanCandidate = makeTarget({
    uid: 9710,
    name: 'Loan Fringe Kid',
    age: 20,
    squadStatus: 'Fringe Player',
    isLoanCandidate: true,
    transferValue: 18_000_000, // exceeds budget -> routes to loan_option
  });
  const permanentStarter = makeTarget({
    uid: 9711,
    name: 'Permanent Starter Cash Buy',
    age: 25,
    squadStatus: 'Regular Starter',
    isLoanCandidate: false,
    transferValue: 2_000_000, // affordable permanent cash_fee
  });
  const freeAgent = makeTarget({
    uid: 9712,
    name: 'Free Agent Vet',
    age: 28,
    isFreeAgent: true,
    isLoanCandidate: false,
    squadStatus: 'Regular Starter',
    transferValue: 0,
  });

  const base = evaluateInGameShortlist({
    shortlistTargets: [loanCandidate, permanentStarter, freeAgent],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 10_000_000,
  });

  const enriched = attachBidRealismToShortlistAudit(base, {
    audit,
    transferBudgetRemaining: 10_000_000,
    managedClubReputation: 7000,
  });

  const loanItem = enriched.items.find((i) => i.target.uid === 9710);
  assert.ok(loanItem?.loanRealism);
  assert.equal(loanItem.budget.dealRoute, 'loan_option');
  assert.equal(loanItem.budget.feeLabel.includes('terms unverified'), false);
  assert.match(loanItem.budget.feeLabel, /Loan Enquiry · 1-Yr Cover/);

  // Permanent cash_fee and free_agent remain unblocked even when loanRealism is Unavailable
  const permItem = enriched.items.find((i) => i.target.uid === 9711);
  assert.ok(permItem?.loanRealism);
  assert.equal(permItem.budget.dealRoute, 'cash_fee');
  assert.equal(permItem.loanRealism.verdict, 'Unavailable');
  assert.equal(permItem.budget.passesBudgetGate, true);

  const freeItem = enriched.items.find((i) => i.target.uid === 9712);
  assert.equal(freeItem?.loanRealism, undefined);
  assert.equal(freeItem?.budget.dealRoute, 'free_agent');
  assert.equal(freeItem?.budget.passesBudgetGate, true);

  // Cache invalidates when tierBenchmarks floors change
  const stricterAudit = {
    ...audit,
    tierBenchmarks: {
      ...audit.tierBenchmarks,
      firstTeamStarterFloor: 4.5,
      firstTeamRotationFloor: 4.0,
    },
  };
  const enrichedStricter = attachBidRealismToShortlistAudit(base, {
    audit: stricterAudit,
    transferBudgetRemaining: 10_000_000,
    managedClubReputation: 7000,
  });
  assert.notEqual(enrichedStricter, enriched);
  const stricterLoan = enrichedStricter.items.find((i) => i.target.uid === 9710);
  assert.equal(stricterLoan?.loanRealism?.starterFloor, 4.5);
});

test('R765: shortlistFilterEngine filters Loan Realism, reports near-misses/badges, and persists presets', () => {
  const squad = makeComponentSquad();
  const audit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: 5_000_000,
    transferBudgetRemaining: 500_000,
    wageBudgetWeekly: 500_000,
    wagePayrollWeekly: 350_000,
  });

  const realisticTarget = makeTarget({
    uid: 9721,
    name: 'Realistic Fringe U21',
    age: 20,
    squadStatus: 'Fringe Player',
    isLoanCandidate: true,
    transferValue: 5_000_000,
  });
  const stretchTarget = makeTarget({
    uid: 9722,
    name: 'Unverified Status Loan',
    age: 21,
    squadStatus: undefined,
    isLoanCandidate: true,
    transferValue: 5_000_000,
  });
  const unavailableTarget = makeTarget({
    uid: 9723,
    name: 'Parent Starter RB',
    age: 26,
    squadStatus: 'Regular Starter',
    isLoanCandidate: true,
    transferValue: 5_000_000,
  });

  const base = evaluateInGameShortlist({
    shortlistTargets: [realisticTarget, stretchTarget, unavailableTarget],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 500_000,
  });
  const enriched = attachBidRealismToShortlistAudit(base, {
    audit,
    transferBudgetRemaining: 500_000,
  });

  const realisticItem = enriched.items.find((i) => i.target.uid === 9721)!;
  const stretchItem = enriched.items.find((i) => i.target.uid === 9722)!;
  const unavailableItem = enriched.items.find((i) => i.target.uid === 9723)!;

  assert.equal(realisticItem.loanRealism?.verdict, 'Realistic');
  assert.equal(stretchItem.loanRealism?.verdict, 'Stretch');
  assert.equal(unavailableItem.loanRealism?.verdict, 'Unavailable');

  // Filter counts
  assert.equal(
    countActiveShortlistAdvancedFilters({
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      loanRealism: 'REALISTIC',
    }),
    1,
  );
  assert.equal(countActiveShortlistAdvancedFilters(EMPTY_SHORTLIST_ADVANCED_FILTERS), 0);

  // REALISTIC only
  const realisticOnlyFilter = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    loanRealism: 'REALISTIC' as const,
  };
  assert.equal(matchesShortlistAdvancedFilters(realisticItem, realisticOnlyFilter), true);
  assert.equal(matchesShortlistAdvancedFilters(stretchItem, realisticOnlyFilter), false);
  assert.equal(matchesShortlistAdvancedFilters(unavailableItem, realisticOnlyFilter), false);

  // REALISTIC_OR_STRETCH
  const realisticOrStretchFilter = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    loanRealism: 'REALISTIC_OR_STRETCH' as const,
  };
  assert.equal(matchesShortlistAdvancedFilters(realisticItem, realisticOrStretchFilter), true);
  assert.equal(matchesShortlistAdvancedFilters(stretchItem, realisticOrStretchFilter), true);
  assert.equal(matchesShortlistAdvancedFilters(unavailableItem, realisticOrStretchFilter), false);

  // HIDE_UNAVAILABLE
  const hideUnavailableFilter = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    loanRealism: 'HIDE_UNAVAILABLE' as const,
  };
  assert.equal(matchesShortlistAdvancedFilters(realisticItem, hideUnavailableFilter), true);
  assert.equal(matchesShortlistAdvancedFilters(stretchItem, hideUnavailableFilter), true);
  assert.equal(matchesShortlistAdvancedFilters(unavailableItem, hideUnavailableFilter), false);

  // Near-misses & active filter badges
  const nearMisses = findShortlistNearMisses({
    allItems: enriched.items,
    matchedItems: [realisticItem],
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
    advancedFilters: realisticOnlyFilter,
  });
  const stretchNearMiss = nearMisses.find((nm) => nm.item.target.uid === 9722);
  assert.ok(stretchNearMiss);
  assert.equal(stretchNearMiss.relaxAction?.kind, 'clear_loan_realism');
  assert.ok(stretchNearMiss.missedReasons.some((r) => /Loan Realism: Stretch/i.test(r)));

  const badges = buildShortlistActiveFilterBadges({
    tierFilter: 'LOAN',
    posFilter: 'ALL',
    search: '',
    advancedFilters: realisticOnlyFilter,
  });
  assert.ok(
    badges.some(
      (b) => b.label === 'Loan: Realistic Only' && b.relaxAction?.kind === 'clear_loan_realism',
    ),
  );

  // Preset persistence & legacy default normalization
  const { preset } = createShortlistFilterPreset([], {
    name: 'Realistic Loans',
    tierFilter: 'LOAN',
    ranges: EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
    loanRealism: 'REALISTIC_OR_STRETCH',
    ipRole: 'ALL',
    oopRole: 'ALL',
    roleMatchMode: 'fit',
    roleFitMinPct: 75,
    attributeRules: [],
  });
  assert.equal(preset.loanRealism, 'REALISTIC_OR_STRETCH');
  const restored = normalizeShortlistFilterPresets([
    preset,
    { ...preset, id: 'legacy', loanRealism: undefined },
  ]);
  assert.equal(restored[0].loanRealism, 'REALISTIC_OR_STRETCH');
  assert.equal(restored[1].loanRealism, 'ALL');
});

test('R805: free agents return null loanRealism, are excluded from active loan filters, and shared loan candidate predicate matches healthy-budget loan candidates', () => {
  const freeAgentStub = makeAdviceStub({
    isFreeAgent: true,
    isLoanCandidate: true,
    squadStatus: undefined,
    age: 23,
  });
  assert.equal(evaluateLoanTermsRealism(freeAgentStub, FLOORS), null);
  assert.equal(
    evaluateLoanTermsRealism(
      { ...makeAdviceStub({ isFreeAgent: false }), budget: { dealRoute: 'free_agent' } },
      FLOORS,
    ),
    null,
  );

  const squad = makeComponentSquad();
  const healthyAudit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: 25_000_000,
    transferBudgetRemaining: 12_000_000,
    wageBudgetWeekly: 500_000,
    wagePayrollWeekly: 300_000,
  });

  const healthyLoanCandidate = makeTarget({
    uid: 9801,
    name: 'Healthy Budget Loanee',
    age: 20,
    squadStatus: 'Fringe Player',
    isLoanCandidate: true,
    isFreeAgent: false,
    transferValue: 1_500_000,
  });
  const cappedNotForSale = makeTarget({
    uid: 9802,
    name: 'Capped Untouchable',
    age: 21,
    squadStatus: 'Fringe Player',
    isLoanCandidate: true,
    isFreeAgent: false,
    transferValueState: 'capped',
    transferValue: 100_000_000,
  });
  const unattachedFreeAgent = makeTarget({
    uid: 9803,
    name: 'Unattached Free Agent',
    age: 24,
    isFreeAgent: true,
    isLoanCandidate: true,
    transferValue: 0,
  });

  const base = evaluateInGameShortlist({
    shortlistTargets: [healthyLoanCandidate, cappedNotForSale, unattachedFreeAgent],
    squadPlayers: squad,
    audit: healthyAudit,
    transferBudgetRemaining: 12_000_000,
  });
  const enriched = attachBidRealismToShortlistAudit(base, {
    audit: healthyAudit,
    transferBudgetRemaining: 12_000_000,
  });

  const loanItem = enriched.items.find((i) => i.target.uid === 9801)!;
  const cappedItem = enriched.items.find((i) => i.target.uid === 9802)!;
  const freeItem = enriched.items.find((i) => i.target.uid === 9803)!;

  // Healthy budget assigns cash_fee, yet shared predicate & LOAN tier still include the contracted loan candidate
  assert.equal(loanItem.budget.dealRoute, 'cash_fee');
  assert.equal(isShortlistLoanCandidate(loanItem), true);
  assert.equal(matchesShortlistTierFilter(loanItem, 'LOAN', []), true);
  assert.equal(loanItem.loanRealism?.verdict, 'Realistic');

  // Capped / not_for_sale and free agents are excluded from shared loan candidate predicate and LOAN tier
  assert.equal(cappedItem.budget.dealRoute, 'not_for_sale');
  assert.equal(isShortlistLoanCandidate(cappedItem), false);
  assert.equal(matchesShortlistTierFilter(cappedItem, 'LOAN', []), false);

  assert.equal(freeItem.loanRealism, undefined);
  assert.equal(isShortlistLoanCandidate(freeItem), false);
  assert.equal(matchesShortlistTierFilter(freeItem, 'LOAN', []), false);

  // Active loanRealism filters exclude targets with missing loanRealism (free agents), while ALL allows them
  assert.equal(
    matchesShortlistAdvancedFilters(freeItem, {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      loanRealism: 'ALL',
    }),
    true,
  );
  for (const filter of ['REALISTIC', 'REALISTIC_OR_STRETCH', 'HIDE_UNAVAILABLE'] as const) {
    assert.equal(
      matchesShortlistAdvancedFilters(freeItem, {
        ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
        loanRealism: filter,
      }),
      false,
      `Expected free agent without loanRealism to fail ${filter} filter`,
    );
  }
});
