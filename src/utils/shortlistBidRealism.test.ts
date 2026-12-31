/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Roadmap R587 dedicated unit tests for `src/utils/shortlistBidRealism.ts`:
 * - All `roundBidAmount` tiers and `getSquadStatusBidMultiplier` groups
 * - Free agents, pre-contracts, England U24 tribunal warnings, capped valuations
 * - Release-clause filtering, sorting, fallback valuation, and capping
 * - Contract-length tiers, instalment tips, and cash-tight sell-on tips
 * - Signing willingness thresholds, override rules, and reason deduplication
 * - `attachBidRealismToShortlistAudit`
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { RecruitmentTarget } from '../types/fmSave';
import { makeComponentSquad } from '../test/componentFixtures';
import {
  evaluateInGameShortlist,
  evaluateSingleShortlistTarget,
  type ShortlistAuditSummary,
  type ShortlistTargetAdvice,
} from './shortlistAdviceEngine';
import {
  attachBidRealismToShortlistAudit,
  attachBidRealismToShortlistAuditAsync,
  estimateTargetBid,
  evaluateSigningWillingness,
  patchBidRealismTargetInShortlistAudit,
} from './shortlistBidRealism';
import { buildSquadTransferAudit } from './transferAudit';

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9101,
    name: 'Alessandro Moretti',
    age: 24,
    nationality: 'Italy',
    currentClub: 'Sassuolo',
    primaryPosition: 'ST (C)',
    positionRatings: { 'ST (C)': 20 },
    preferredFoot: 'Right',
    heightCm: 183,
    personality: 'Professional',
    isFreeAgent: false,
    expires: '30/06/2028',
    contractExpiryMonths: 24,
    currentWagePw: 20_000,
    demandedWageEur: 28_000,
    transferValue: 5_000_000,
    transferValueState: 'ok',
    shortlistOrigin: 'in_game_shortlist',
    playerReputation: 6800,
    clubReputation: 7000,
    squadStatus: 'Regular Starter',
    clubCountry: 'Italy',
    attributes: {
      finishing: 15,
      dribbling: 14,
      firstTouch: 15,
      passing: 13,
      offTheBall: 15,
      composure: 14,
      pace: 15,
      acceleration: 15,
      determination: 15,
    },
    ...overrides,
  };
}

test('R587: estimateTargetBid exercises every roundBidAmount tier and instalment/sell-on tip thresholds', () => {
  // < 10k tier (rounds to nearest 500; openingBid < 25k -> no instalment or sell-on tip)
  const micro = estimateTargetBid(
    makeTarget({ transferValue: 4_300, contractExpiryMonths: 18, squadStatus: undefined }),
    { currencySymbol: '£', isInDebt: true },
  );
  assert.equal(micro.estimatedAskingLow, 4_000);
  assert.equal(micro.estimatedAskingHigh, 4_500);
  assert.equal(micro.openingBid, 3_500);
  assert.equal(micro.walkAwayCap, 5_000);
  assert.equal(micro.instalmentTip, null);
  assert.equal(micro.sellOnTip, null);

  // Tiny value where roundBidAmount(estLow * 0.88) or estLow rounds to 0 -> falls back to baseVal / estLow
  const tiny = estimateTargetBid(
    makeTarget({ transferValue: 200, contractExpiryMonths: 18, squadStatus: undefined }),
    { currencySymbol: '£' },
  );
  assert.equal(tiny.estimatedAskingLow, 200);
  assert.equal(tiny.estimatedAskingHigh, 200);
  assert.equal(tiny.openingBid, 200);
  assert.equal(tiny.askingRangeLabel, 'Est. £200');

  // 10k-99k tier (rounds to nearest 1,000; openingBid >= 25k and < 50k -> sellOnTip only)
  const small = estimateTargetBid(
    makeTarget({ transferValue: 40_000, contractExpiryMonths: 18, squadStatus: undefined }),
    { currencySymbol: '£', isInDebt: true },
  );
  assert.equal(small.estimatedAskingLow, 38_000);
  assert.equal(small.estimatedAskingHigh, 44_000);
  assert.equal(small.openingBid, 33_000);
  assert.equal(small.walkAwayCap, 48_000);
  assert.equal(small.instalmentTip, null);
  assert.ok(small.sellOnTip?.includes('10–15% profit from next sale'));

  // 100k-999k tier (rounds to nearest 10,000; openingBid >= 50k -> instalmentTip present)
  const medium = estimateTargetBid(
    makeTarget({ transferValue: 450_000, contractExpiryMonths: 18, squadStatus: undefined }),
    { currencySymbol: '€', availableTransferCash: 5_000_000 },
  );
  assert.equal(medium.estimatedAskingLow, 430_000);
  assert.equal(medium.estimatedAskingHigh, 500_000);
  assert.equal(medium.openingBid, 380_000);
  assert.ok(medium.instalmentTip?.includes('3-year instalment split'));
  assert.equal(medium.sellOnTip, null);

  // 1M-9.9M tier (rounds to nearest 100,000)
  const million = estimateTargetBid(
    makeTarget({ transferValue: 4_500_000, contractExpiryMonths: 18, squadStatus: undefined }),
    { currencySymbol: '$', availableTransferCash: 3_000_000 },
  );
  assert.equal(million.estimatedAskingLow, 4_300_000);
  assert.equal(million.estimatedAskingHigh, 5_000_000);
  assert.ok(million.sellOnTip);

  // >= 10M tier (rounds to nearest 500,000)
  const elite = estimateTargetBid(
    makeTarget({ transferValue: 20_000_000, contractExpiryMonths: 18, squadStatus: undefined }),
  );
  assert.equal(elite.estimatedAskingLow, 19_000_000);
  assert.equal(elite.estimatedAskingHigh, 22_000_000);
  assert.equal(elite.walkAwayCap, 24_000_000);
});

test('R587: estimateTargetBid applies all getSquadStatusBidMultiplier groups and contract-length tiers', () => {
  const baseValue = 1_000_000;
  const statusCases: Array<[string | undefined, number]> = [
    [undefined, 1.0],
    ['Star Player', 1.15],
    ['Important Player', 1.15],
    ['Regular Starter', 1.05],
    ['First-Choice GK', 1.05],
    ['Surplus to Requirements', 0.65],
    ['Fringe Player', 0.85],
    ['Emergency Backup', 0.85],
    ['Squad Player', 0.95],
    ['Impact Sub', 0.95],
    ['Breakthrough Prospect', 1.0],
  ];

  for (const [squadStatus, expectedMult] of statusCases) {
    const res = estimateTargetBid(
      makeTarget({ transferValue: baseValue, contractExpiryMonths: 18, squadStatus }),
    );
    const expectedLow = Math.round((baseValue * 0.95 * expectedMult) / 10_000) * 10_000;
    const expectedLowRounded =
      baseValue * 0.95 * expectedMult >= 1_000_000
        ? Math.round((baseValue * 0.95 * expectedMult) / 100_000) * 100_000
        : expectedLow;
    assert.equal(res.estimatedAskingLow, expectedLowRounded, `status=${String(squadStatus)}`);
    if (squadStatus) {
      assert.ok(res.basisNote.includes(`${squadStatus} status`));
    } else {
      assert.equal(res.basisNote.includes('status'), false);
    }
  }

  // Contract-length tiers: 0m (no expires -> unknown), 10m (<=12), 20m (13-24), 30m (25-36), 48m (>36)
  const tier0 = estimateTargetBid(
    makeTarget({
      transferValue: 1_000_000,
      contractExpiryMonths: 0,
      expires: '',
      squadStatus: undefined,
    }),
  );
  assert.ok(tier0.basisNote.includes('contract length unknown'));
  assert.equal(tier0.basisNote.includes('18m left'), false);
  assert.equal(tier0.estimatedAskingLow, 950_000);
  assert.equal(tier0.estimatedAskingHigh, 1_100_000);

  // Imminent expiry (contractExpiryMonths === 0 with valid expires) yields pre-contract pricing AND Possible willingness
  const imminentStarter = makeTarget({
    contractExpiryMonths: 0,
    expires: '30/06/2027',
    squadStatus: 'Star Player',
    clubReputation: 7000,
    playerReputation: 6500,
  });
  const imminentBid = estimateTargetBid(imminentStarter, { currencySymbol: '£' });
  assert.equal(imminentBid.askingRangeLabel, '£0 Pre-Contract (1m left)');
  const imminentWillingness = evaluateSigningWillingness(imminentStarter, 6000);
  assert.equal(imminentWillingness.verdict, 'Possible');
  assert.ok(
    imminentWillingness.reasons.some((r) =>
      /Contract expiring in 1m increases willingness/i.test(r),
    ),
  );

  const tier10 = estimateTargetBid(
    makeTarget({ transferValue: 1_000_000, contractExpiryMonths: 10, squadStatus: undefined }),
  );
  assert.ok(tier10.basisNote.includes('expiring in 10m (buyer leverage)'));
  assert.equal(tier10.estimatedAskingLow, 780_000);
  assert.equal(tier10.estimatedAskingHigh, 920_000);

  const tier20 = estimateTargetBid(
    makeTarget({ transferValue: 1_000_000, contractExpiryMonths: 20, squadStatus: undefined }),
  );
  assert.ok(tier20.basisNote.includes('20m contract'));
  assert.equal(tier20.estimatedAskingLow, 950_000);

  const tier30 = estimateTargetBid(
    makeTarget({ transferValue: 1_000_000, contractExpiryMonths: 30, squadStatus: undefined }),
  );
  assert.ok(tier30.basisNote.includes('30m contract'));
  assert.equal(tier30.estimatedAskingLow, 1_100_000);
  assert.equal(tier30.estimatedAskingHigh, 1_200_000);

  const tier48 = estimateTargetBid(
    makeTarget({ transferValue: 1_000_000, contractExpiryMonths: 48, squadStatus: undefined }),
  );
  assert.ok(tier48.basisNote.includes('long 48m contract'));
  assert.equal(tier48.estimatedAskingLow, 1_200_000);
  assert.equal(tier48.estimatedAskingHigh, 1_400_000);
});

test('R587: estimateTargetBid handles free agents, pre-contracts, England U24 tribunal, capped valuations, and release-clause sorting/capping', () => {
  // Free agent
  const freeAgent = estimateTargetBid(makeTarget({ isFreeAgent: true }), { currencySymbol: '€' });
  assert.equal(freeAgent.estimatedAskingLow, 0);
  assert.equal(freeAgent.askingRangeLabel, '€0 Free');
  assert.match(freeAgent.basisNote, /Unattached free agent/);
  assert.equal(freeAgent.u24TribunalWarning, null);

  // Pre-contract via contractExpiryMonths === 0 with valid expires date (effectiveExpiryMonths = 1) + ENG alias
  const engPreContract = estimateTargetBid(
    makeTarget({
      name: 'Oliver Grant',
      age: 20,
      contractExpiryMonths: 0,
      expires: '30/06/2027',
      clubCountry: 'ENG',
    }),
    { currencySymbol: '£', managedClubCountry: 'England' },
  );
  assert.equal(engPreContract.askingRangeLabel, '£0 Pre-Contract (1m left)');
  assert.ok(engPreContract.u24TribunalWarning?.includes('England U24 Tribunal Warning'));
  assert.match(engPreContract.basisNote, /England U24 compensation/);

  // Non-England pre-contract
  const foreignPreContract = estimateTargetBid(
    makeTarget({
      age: 22,
      contractExpiryMonths: 5,
      clubCountry: 'France',
    }),
    { currencySymbol: '€' },
  );
  assert.equal(foreignPreContract.askingRangeLabel, '€0 Pre-Contract (5m left)');
  assert.equal(foreignPreContract.u24TribunalWarning, null);
  assert.match(foreignPreContract.basisNote, /eligible for pre-contract approach/);

  // Capped valuation with club name and without club name
  const cappedNamed = estimateTargetBid(
    makeTarget({ transferValueState: 'capped', currentClub: 'Real Madrid' }),
  );
  assert.equal(cappedNamed.askingRangeLabel, 'Not For Sale');
  assert.match(cappedNamed.basisNote, /Real Madrid valuation is capped/);

  const cappedUnnamed = estimateTargetBid(
    makeTarget({ transferValueState: 'capped', currentClub: '' }),
  );
  assert.match(cappedUnnamed.basisNote, /Selling club valuation is capped/);

  // Missing transferValue and no release clauses
  const unavailable = estimateTargetBid(
    makeTarget({ transferValue: 0, contractDetails: undefined }),
  );
  assert.equal(unavailable.askingRangeLabel, null);
  assert.match(unavailable.basisNote, /Deterministic estimate unavailable/);

  // Multiple release clauses: filters out non-matching and <=0, sorts ascending, caps estLow/estHigh/openingBid/walkAwayCap
  const clauseCapped = estimateTargetBid(
    makeTarget({
      transferValue: 25_000_000,
      contractExpiryMonths: 48,
      squadStatus: 'Star Player',
      contractDetails: {
        promisedPlayingTime: 'Star Player',
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
        releaseClauses: [
          { type: 'Sell-On Fee', amount: 1_000_000 },
          { type: 'Minimum Fee Release Clause', amount: 0 },
          { type: 'Minimum Fee Release Clause', amount: 18_000_000 },
          { type: 'Relegation Release Clause', amount: 12_000_000 },
        ],
      },
    }),
    { currencySymbol: '£' },
  );
  assert.equal(clauseCapped.estimatedAskingLow, 12_000_000);
  assert.equal(clauseCapped.estimatedAskingHigh, 12_000_000);
  assert.equal(clauseCapped.walkAwayCap, 12_000_000);
  assert.equal(clauseCapped.askingRangeLabel, 'Est. £12.00M');
  assert.match(clauseCapped.basisNote, /capped by £12\.00M release clause/);

  // Release clause used as fallback baseVal when transferValue is missing
  const clauseOnlyBase = estimateTargetBid(
    makeTarget({
      transferValue: undefined,
      contractExpiryMonths: 24,
      squadStatus: undefined,
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
        releaseClauses: [{ type: 'Minimum Fee Release Clause', amount: 2_000_000 }],
      },
    }),
  );
  assert.equal(clauseOnlyBase.estimatedAskingLow, 1_900_000);
  assert.equal(clauseOnlyBase.estimatedAskingHigh, 2_000_000);
  assert.equal(clauseOnlyBase.walkAwayCap, 2_000_000);
});

test('R587: evaluateSigningWillingness covers all willingness override rules and reason formatting branches', () => {
  // Missing managedClubReputation -> Unknown
  assert.equal(evaluateSigningWillingness(makeTarget(), null).verdict, 'Unknown');
  assert.equal(evaluateSigningWillingness(makeTarget(), 0).verdict, 'Unknown');

  // repDelta >= 1500 overridden to Possible when Surplus/Fringe and playerGap < 1500
  const surplusStepDown = evaluateSigningWillingness(
    makeTarget({
      clubReputation: 8800, // +1800 clubGap
      playerReputation: 7900, // +900 playerGap (< 1500, diff >= 300 from clubGap)
      squadStatus: 'Surplus to Requirements',
    }),
    7000,
  );
  assert.equal(surplusStepDown.verdict, 'Possible');
  assert.equal(surplusStepDown.repDelta, 1800);
  assert.ok(surplusStepDown.reasons.some((r) => r.includes('Selling club rep is +1,800')));
  assert.ok(surplusStepDown.reasons.some((r) => r.includes('Player rep is +900')));

  // repDelta >= 1500 remains Unlikely when playerGap >= 1500 even if Fringe
  const highPlayerRepFringe = evaluateSigningWillingness(
    makeTarget({
      clubReputation: 8800,
      playerReputation: 8600, // +1600 playerGap (>= 1500)
      squadStatus: 'Fringe Player',
    }),
    7000,
  );
  assert.equal(highPlayerRepFringe.verdict, 'Unlikely');
  assert.ok(highPlayerRepFringe.reasons[0].includes('Decisive step-down'));

  // 500 <= repDelta < 1500: Key starter with clubGap >= 1000 and NOT expiring soon -> Unlikely
  const keyStarterBigClub = evaluateSigningWillingness(
    makeTarget({
      clubReputation: 8100, // +1100
      playerReputation: 7900, // +900 (diff < 300 so playerGap reason omitted)
      squadStatus: 'First-Choice',
      contractExpiryMonths: 24,
    }),
    7000,
  );
  assert.equal(keyStarterBigClub.verdict, 'Unlikely');
  assert.ok(keyStarterBigClub.reasons[0].includes('Key starter at a notably bigger club'));
  assert.equal(
    keyStarterBigClub.reasons.some((r) => r.startsWith('Player rep')),
    false,
  );

  // Same key starter but expiring within 6m -> Possible + expiring reason
  const keyStarterExpiring = evaluateSigningWillingness(
    makeTarget({
      clubReputation: 8100,
      playerReputation: 7900,
      squadStatus: 'Important Player',
      contractExpiryMonths: 4,
    }),
    7000,
  );
  assert.equal(keyStarterExpiring.verdict, 'Possible');
  assert.ok(keyStarterExpiring.reasons.some((r) => r.includes('Contract expiring in 4m')));

  // Free agent with 500 <= playerGap < 900 -> Likely
  const freeAgentStepUp = evaluateSigningWillingness(
    makeTarget({
      isFreeAgent: true,
      clubReputation: 9000, // ignored for free agent
      playerReputation: 7700, // +700
      squadStatus: undefined,
    }),
    7000,
  );
  assert.equal(freeAgentStepUp.verdict, 'Likely');
  assert.equal(freeAgentStepUp.repDelta, 700);
  assert.ok(freeAgentStepUp.reasons.some((r) => r.includes('Unattached free agent')));

  // Free agent with 900 <= playerGap < 1500 -> Possible
  const freeAgentMidGap = evaluateSigningWillingness(
    makeTarget({
      isFreeAgent: true,
      playerReputation: 8200, // +1200
    }),
    7000,
  );
  assert.equal(freeAgentMidGap.verdict, 'Possible');

  // Club-only rep (playerReputation missing) and lower club rep -> Likely with matching stature reason
  const clubOnly = evaluateSigningWillingness(
    makeTarget({
      clubReputation: 6500,
      playerReputation: undefined,
      squadStatus: 'Backup',
    }),
    7000,
  );
  assert.equal(clubOnly.verdict, 'Likely');
  assert.equal(clubOnly.repDelta, -500);
  assert.ok(clubOnly.reasons.some((r) => r.includes('matches or exceeds selling club stature')));

  // Lower player rep than club rep -> fits within pull reason
  const lowPlayerRep = evaluateSigningWillingness(
    makeTarget({
      clubReputation: 7000,
      playerReputation: 6400,
    }),
    7000,
  );
  assert.equal(lowPlayerRep.verdict, 'Likely');
  assert.ok(lowPlayerRep.reasons.some((r) => r.includes("fits within your club's pull")));
});

test('R587: attachBidRealismToShortlistAudit formats loan_option, pre_contract U24 tribunal, cash_fee Clause preservation, and empty summaries', () => {
  const squad = makeComponentSquad();
  const debtAudit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: -2_000_000,
    wageBudgetWeekly: 500_000,
    wagePayrollWeekly: 450_000,
  });

  // Empty shortlist returns the exact same summary object
  const emptyBase = evaluateInGameShortlist({
    shortlistTargets: [],
    squadPlayers: squad,
    audit: debtAudit,
  });
  const emptyResult = attachBidRealismToShortlistAudit(emptyBase, { audit: debtAudit });
  assert.equal(emptyResult, emptyBase);

  // Build base summary with real targets, then verify loan_option, Clause prefix, pre_contract U24, and cash_fee
  const richAudit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: 60_000_000,
    transferBudgetRemaining: 30_000_000,
    wageBudgetWeekly: 1_500_000,
    wagePayrollWeekly: 1_000_000,
  });

  const loanTarget = makeTarget({
    uid: 9201,
    name: 'Loan Enquiry Target',
    transferValue: 5_000_000,
    contractExpiryMonths: 24,
  });
  const preContractEngU24 = makeTarget({
    uid: 9202,
    name: 'Young English PreContract',
    age: 21,
    contractExpiryMonths: 1,
    expires: '30/06/2027',
    clubCountry: 'England',
    transferValue: 4_000_000,
  });
  const clauseCashTarget = makeTarget({
    uid: 9203,
    name: 'Clause Cash Target',
    transferValue: 10_000, // small enough for openingBid < 25k -> no leverage tips
    contractExpiryMonths: 24,
  });

  const baseSummary = evaluateInGameShortlist({
    shortlistTargets: [loanTarget, preContractEngU24, clauseCashTarget],
    squadPlayers: squad,
    audit: richAudit,
    transferBudgetRemaining: 30_000_000,
  });

  // Customize routes on synthetic copies to deterministically hit loan_option, pre_contract, and Clause cash_fee
  const patchedItems: ShortlistTargetAdvice[] = baseSummary.items.map((item) => {
    const plainBudget = {
      ...item.budget,
      feeLabel: item.budget.feeLabel,
      budgetSummary: item.budget.budgetSummary,
      whenViableNote: item.budget.whenViableNote,
    };
    if (item.target.uid === 9201) {
      return {
        ...item,
        budget: { ...plainBudget, dealRoute: 'loan_option', passesBudgetGate: false },
        dealStructureAdvice: 'Keep original blocked advice',
      };
    }
    if (item.target.uid === 9202) {
      return {
        ...item,
        budget: { ...plainBudget, dealRoute: 'pre_contract', passesBudgetGate: true },
      };
    }
    return {
      ...item,
      budget: {
        ...plainBudget,
        dealRoute: 'cash_fee',
        feeLabel: 'Clause £10k',
        passesBudgetGate: true,
      },
    };
  });

  const syntheticSummary: ShortlistAuditSummary = {
    ...baseSummary,
    items: patchedItems,
    loanViableTargets: [patchedItems[0]],
    directUpgrades: [patchedItems[1]],
    gapFillersNow: [patchedItems[2]],
  };

  const enriched = attachBidRealismToShortlistAudit(syntheticSummary, {
    audit: debtAudit,
    transferBudgetRemaining: null,
    managedClubReputation: 7200,
    managedClubCountry: 'England',
  });

  const enrichedLoan = enriched.items.find((i) => i.target.uid === 9201);
  assert.ok(enrichedLoan);
  assert.match(enrichedLoan.budget.feeLabel, /^Loan Enquiry · 1-Yr Cover \(Est\./);
  assert.equal(enrichedLoan.dealStructureAdvice, 'Keep original blocked advice');
  assert.equal(enriched.loanViableTargets[0], enrichedLoan);

  const enrichedPre = enriched.items.find((i) => i.target.uid === 9202);
  assert.ok(enrichedPre);
  assert.match(enrichedPre.dealStructureAdvice, /England U24 Tribunal Warning/);
  assert.equal(enriched.directUpgrades[0], enrichedPre);

  const enrichedClause = enriched.items.find((i) => i.target.uid === 9203);
  assert.ok(enrichedClause);
  assert.equal(enrichedClause.budget.feeLabel, 'Clause £10k');
  assert.match(enrichedClause.dealStructureAdvice, /^Est\. opening bid .* walk-away cap .*\./);
  assert.equal(enrichedClause.dealStructureAdvice.includes('instalment'), false);

  // Also test attachBidRealismToShortlistAudit when transferBudgetRemaining is omitted and club is not in debt
  const fullEvalBase = evaluateInGameShortlist({
    shortlistTargets: [loanTarget],
    squadPlayers: squad,
    audit: richAudit,
    managedClubReputation: 7400,
  });
  const fullEval = attachBidRealismToShortlistAudit(fullEvalBase, {
    audit: richAudit,
    managedClubReputation: 7400,
  });
  assert.equal(fullEval.items.length, 1);
  assert.ok(fullEval.items[0].bidEstimate);
  assert.equal(fullEval.items[0].willingness?.verdict, 'Likely');
});

test('R615: estimateTargetBid returns unavailable estimate for Infinity transferValue, unset transferValueState, and non-finite release clauses', () => {
  const infBid = estimateTargetBid(
    makeTarget({
      transferValue: Number.POSITIVE_INFINITY,
      contractDetails: undefined,
    }),
  );
  assert.equal(infBid.estimatedAskingLow, null);
  assert.equal(infBid.estimatedAskingHigh, null);
  assert.equal(infBid.openingBid, null);
  assert.equal(infBid.walkAwayCap, null);
  assert.equal(infBid.askingRangeLabel, null);
  assert.match(infBid.basisNote, /Deterministic estimate unavailable/);

  const unsetBid = estimateTargetBid(
    makeTarget({
      transferValue: 5_000_000,
      transferValueState: 'unset',
      contractDetails: undefined,
    }),
  );
  assert.equal(unsetBid.estimatedAskingLow, null);
  assert.equal(unsetBid.estimatedAskingHigh, null);
  assert.equal(unsetBid.askingRangeLabel, null);
  assert.match(unsetBid.basisNote, /Deterministic estimate unavailable/);

  const nonFiniteClauseBid = estimateTargetBid(
    makeTarget({
      transferValue: undefined,
      transferValueState: 'unset',
      contractDetails: {
        promisedPlayingTime: 'Regular Starter',
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
        releaseClauses: [{ type: 'Minimum Fee Release Clause', amount: Number.POSITIVE_INFINITY }],
      },
    }),
  );
  assert.equal(nonFiniteClauseBid.estimatedAskingLow, null);
  assert.equal(nonFiniteClauseBid.askingRangeLabel, null);
  assert.match(nonFiniteClauseBid.basisNote, /Deterministic estimate unavailable/);
});

test('R671: attachBidRealismToShortlistAudit caches summaries and per-item enrichments with full context invalidation', () => {
  const squad = makeComponentSquad();
  const audit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: 50_000_000,
    transferBudgetRemaining: 20_000_000,
    wageBudgetWeekly: 1_500_000,
    wagePayrollWeekly: 1_000_000,
  });

  const targetA = makeTarget({
    uid: 9801,
    name: 'Realism Target Alpha',
    transferValue: 4_000_000,
    contractExpiryMonths: 24,
  });
  const targetB = makeTarget({
    uid: 9802,
    name: 'Realism Target Beta',
    transferValue: 6_000_000,
    contractExpiryMonths: 18,
  });

  const baseSummary = evaluateInGameShortlist({
    shortlistTargets: [targetA, targetB],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 20_000_000,
  });

  const baseOpts = {
    audit,
    transferBudgetRemaining: 20_000_000,
    managedClubReputation: 7500,
    managedClubCountry: 'England',
    gameDateIso: '2026-08-01',
  };

  // 1. Identical summary + context returns exact same enriched ShortlistAuditSummary reference
  const enriched1 = attachBidRealismToShortlistAudit(baseSummary, baseOpts);
  const enriched2 = attachBidRealismToShortlistAudit(baseSummary, { ...baseOpts });
  assert.equal(enriched2, enriched1, 'Repeated identical call must hit summary WeakMap cache');

  // 2. Single-target quote edit recomputes only edited targetA while reusing enriched targetB reference
  const editedTargetA = { ...targetA, transferValue: 2_500_000 };
  const editedBaseSummary = evaluateInGameShortlist({
    shortlistTargets: [editedTargetA, targetB],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 20_000_000,
  });
  const enrichedAfterEdit = attachBidRealismToShortlistAudit(editedBaseSummary, baseOpts);
  const itemA1 = enriched1.items.find((i) => i.target.uid === 9801);
  const itemB1 = enriched1.items.find((i) => i.target.uid === 9802);
  const itemA2 = enrichedAfterEdit.items.find((i) => i.target.uid === 9801);
  const itemB2 = enrichedAfterEdit.items.find((i) => i.target.uid === 9802);
  assert.ok(itemA1 && itemB1 && itemA2 && itemB2);
  assert.equal(itemB2, itemB1, 'Unedited targetB must reuse exact enriched ShortlistTargetAdvice');
  assert.notEqual(itemA2, itemA1, 'Edited targetA must recompute bid realism');

  // 3. Context changes (budget, reputation, country, gameDateIso) invalidate cache
  const diffBudget = attachBidRealismToShortlistAudit(baseSummary, {
    ...baseOpts,
    transferBudgetRemaining: 1_000_000,
  });
  assert.notEqual(diffBudget, enriched1);

  const diffRep = attachBidRealismToShortlistAudit(baseSummary, {
    ...baseOpts,
    managedClubReputation: 5000,
  });
  assert.notEqual(diffRep, enriched1);

  const diffCountry = attachBidRealismToShortlistAudit(baseSummary, {
    ...baseOpts,
    managedClubCountry: 'Spain',
  });
  assert.notEqual(diffCountry, enriched1);

  const diffDate = attachBidRealismToShortlistAudit(baseSummary, {
    ...baseOpts,
    gameDateIso: '2027-01-15',
  });
  assert.notEqual(diffDate, enriched1);
});

test('R706: estimateTargetBid and attachBidRealismToShortlistAudit enforce England domestic tribunal and 1-month pre-contract rules', () => {
  // Scenario 6: Spanish club evaluating 21yo at English club with 4m left -> pre-contract, u24TribunalWarning: null
  const u24EngTarget4m = makeTarget({
    uid: 9901,
    name: 'Liam Brooks',
    age: 21,
    contractExpiryMonths: 4,
    expires: '30/06/2027',
    clubCountry: 'England',
    transferValue: 2_000_000,
  });
  const spanishBuyerBid = estimateTargetBid(u24EngTarget4m, {
    currencySymbol: '€',
    managedClubCountry: 'Spain',
  });
  assert.equal(spanishBuyerBid.askingRangeLabel, '€0 Pre-Contract (4m left)');
  assert.equal(spanishBuyerBid.u24TribunalWarning, null);

  // Missing managedClubCountry fallback: no England tribunal warning when buyer country is unknown
  const unknownBuyerBid = estimateTargetBid(u24EngTarget4m, { currencySymbol: '£' });
  assert.equal(unknownBuyerBid.u24TribunalWarning, null);

  // Scenario 7: English club evaluating 25yo at English club with 5m left -> NOT a free pre-contract
  const eng25Target5m = makeTarget({
    uid: 9902,
    name: 'Jack Turner',
    age: 25,
    contractExpiryMonths: 5,
    expires: '30/06/2027',
    clubCountry: 'England',
    transferValue: 3_000_000,
  });
  const engDomestic5m = estimateTargetBid(eng25Target5m, {
    currencySymbol: '£',
    managedClubCountry: 'England',
  });
  assert.notEqual(engDomestic5m.estimatedAskingLow, 0);
  assert.equal(engDomestic5m.askingRangeLabel?.includes('Pre-Contract'), false);
  assert.equal(engDomestic5m.u24TribunalWarning, null);

  // Scenario 8: English club evaluating 25yo at English club with 1m left -> free pre-contract
  const eng25Target1m = makeTarget({
    ...eng25Target5m,
    uid: 9903,
    contractExpiryMonths: 1,
  });
  const engDomestic1m = estimateTargetBid(eng25Target1m, {
    currencySymbol: '£',
    managedClubCountry: 'England',
  });
  assert.equal(engDomestic1m.estimatedAskingLow, 0);
  assert.equal(engDomestic1m.askingRangeLabel, '£0 Pre-Contract (1m left)');
  assert.match(engDomestic1m.basisNote, /within 1 month/i);
  assert.equal(engDomestic1m.u24TribunalWarning, null);

  // English club evaluating U24 at English club with 1m left -> free pre-contract + England U24 tribunal warning
  const engU24Target1m = makeTarget({
    ...u24EngTarget4m,
    uid: 9904,
    contractExpiryMonths: 1,
  });
  const engU24Domestic1m = estimateTargetBid(engU24Target1m, {
    currencySymbol: '£',
    managedClubCountry: 'England',
  });
  assert.equal(engU24Domestic1m.askingRangeLabel, '£0 Pre-Contract (1m left)');
  assert.ok(engU24Domestic1m.u24TribunalWarning?.includes('England U24 Tribunal Warning'));

  // Non-English domestic 5m deal keeps 6-month pre-contract window
  const spainDomestic5m = estimateTargetBid(
    makeTarget({
      uid: 9905,
      age: 25,
      contractExpiryMonths: 5,
      clubCountry: 'Spain',
      transferValue: 3_000_000,
    }),
    { currencySymbol: '€', managedClubCountry: 'Spain' },
  );
  assert.equal(spainDomestic5m.estimatedAskingLow, 0);
  assert.equal(spainDomestic5m.askingRangeLabel, '€0 Pre-Contract (5m left)');

  // Scenario 9: evaluateInGameShortlist + attachBidRealismToShortlistAudit forward managedClubCountry and gameDateIso
  const squad = makeComponentSquad();
  const audit = buildSquadTransferAudit(squad, '2026-08-15', {
    balanceNum: 10_000_000,
    wageBudgetWeekly: 500_000,
    wagePayrollWeekly: 300_000,
    transferBudgetRemaining: 5_000_000,
  });
  const foreignU18EngClub = makeTarget({
    uid: 9906,
    name: 'Hugo Silva',
    age: 16,
    birthDate: '2010-01-10',
    nationality: 'England',
    clubCountry: 'France',
    contractExpiryMonths: 24,
  });
  const baseEval = evaluateInGameShortlist({
    shortlistTargets: [eng25Target5m, eng25Target1m, foreignU18EngClub],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 5_000_000,
    managedClubReputation: 7000,
    managedClubCountry: 'England',
    gameDateIso: '2026-08-15',
  });
  const viaWrapper = attachBidRealismToShortlistAudit(baseEval, {
    audit,
    transferBudgetRemaining: 5_000_000,
    managedClubReputation: 7000,
    managedClubCountry: 'England',
    gameDateIso: '2026-08-15',
  });
  const item5m = viaWrapper.items.find((i) => i.target.uid === 9902);
  const item1m = viaWrapper.items.find((i) => i.target.uid === 9903);
  const itemU18 = viaWrapper.items.find((i) => i.target.uid === 9906);
  assert.ok(item5m && item1m && itemU18);
  assert.notEqual(item5m.budget.dealRoute, 'pre_contract');
  assert.notEqual(item5m.bidEstimate?.estimatedAskingLow, 0);
  assert.equal(item1m.budget.dealRoute, 'pre_contract');
  assert.equal(item1m.bidEstimate?.estimatedAskingLow, 0);
  assert.match(itemU18.bidEstimate?.fifaMinorWarning ?? '', /FIFA Art\. 19.*2028-01-10/);
});

test('R825/R873: attachBidRealismToShortlistAudit uses shared prototype getters, memoizes references, preserves base items, and serializes via toJSON', () => {
  const squad = makeComponentSquad();
  const audit = buildSquadTransferAudit(squad, '2026-08-15', {
    balanceNum: 10_000_000,
    wageBudgetWeekly: 500_000,
    wagePayrollWeekly: 300_000,
    transferBudgetRemaining: 5_000_000,
  });
  const t1 = makeTarget({ uid: 82511, name: 'Lazy Realism A', transferValue: 1_200_000 });
  const t2 = makeTarget({
    uid: 82512,
    name: 'Lazy Realism B',
    isLoanCandidate: true,
    transferValue: 2_000_000,
  });
  const t3 = makeTarget({
    uid: 82513,
    name: 'Free Agent C',
    isFreeAgent: true,
    transferValue: 0,
  });
  const baseEval = evaluateInGameShortlist({
    shortlistTargets: [t1, t2, t3],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 5_000_000,
    managedClubReputation: 7000,
  });
  const enriched = attachBidRealismToShortlistAudit(baseEval, {
    audit,
    transferBudgetRemaining: 5_000_000,
    managedClubReputation: 7000,
  });

  const item = enriched.items.find((i) => i.target.uid === 82511)!;
  const loanItem = enriched.items.find((i) => i.target.uid === 82512)!;
  const freeItem = enriched.items.find((i) => i.target.uid === 82513)!;
  const baseItem = baseEval.items.find((i) => i.target.uid === 82511)!;
  assert.ok(item && loanItem && freeItem && baseItem);

  // Shared prototype getters across enriched instances (no per-item defineProperty cloning)
  const proto = Object.getPrototypeOf(item) as object;
  assert.equal(Object.getPrototypeOf(loanItem), proto);
  assert.equal(Object.getPrototypeOf(freeItem), proto);
  for (const key of [
    'bidEstimate',
    'willingness',
    'loanRealism',
    'budget',
    'dealStructureAdvice',
  ] as const) {
    assert.equal(Object.getOwnPropertyDescriptor(item, key), undefined);
    assert.equal(typeof Object.getOwnPropertyDescriptor(proto, key)?.get, 'function');
  }

  // Base lazy narrative getter remains intact on its shared prototype and unmutated
  const baseProto = Object.getPrototypeOf(baseItem) as object;
  assert.equal(Object.getOwnPropertyDescriptor(baseItem, 'headline'), undefined);
  assert.equal(typeof Object.getOwnPropertyDescriptor(baseProto, 'headline')?.get, 'function');
  assert.equal(baseItem.bidEstimate, undefined);

  // Accessing properties returns stable cached values
  const bid1 = item.bidEstimate;
  const bid2 = item.bidEstimate;
  assert.ok(bid1);
  assert.equal(bid1, bid2, 'Repeated access to lazy bidEstimate must return cached reference');
  assert.equal(item.willingness, item.willingness);
  assert.equal(item.budget, item.budget);
  assert.equal(item.dealStructureAdvice, item.dealStructureAdvice);
  assert.equal(typeof item.headline, 'string');
  assert.equal(freeItem.loanRealism, undefined);

  // JSON serialization emits all plain ShortlistTargetAdvice fields via prototype toJSON()
  const serialized = JSON.parse(JSON.stringify(item)) as ShortlistTargetAdvice;
  assert.equal(serialized.target.uid, 82511);
  assert.deepEqual(serialized.bidEstimate, bid1);
  assert.equal(serialized.headline, item.headline);
  assert.equal(serialized.dealStructureAdvice, item.dealStructureAdvice);
  const freeSerialized = JSON.parse(JSON.stringify(freeItem)) as Record<string, unknown>;
  assert.equal('loanRealism' in freeSerialized, false);
});

test('R873: attachBidRealismToShortlistAuditAsync matches sync output, honors cache/empty fast paths, yields across macrotasks, and cancels on AbortSignal', async () => {
  const squad = makeComponentSquad();
  const audit = buildSquadTransferAudit(squad, '2026-08-15', {
    balanceNum: 20_000_000,
    wageBudgetWeekly: 500_000,
    wagePayrollWeekly: 300_000,
    transferBudgetRemaining: 10_000_000,
  });
  const opts = {
    audit,
    transferBudgetRemaining: 10_000_000,
    managedClubReputation: 7000,
    managedClubCountry: 'England',
    gameDateIso: '2026-08-15',
  };

  // Pre-aborted signal returns null immediately
  const preAborted = new AbortController();
  preAborted.abort();
  const smallEval = evaluateInGameShortlist({
    shortlistTargets: [makeTarget({ uid: 87301, name: 'Async Small A' })],
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 10_000_000,
  });
  assert.equal(
    await attachBidRealismToShortlistAuditAsync(smallEval, opts, { signal: preAborted.signal }),
    null,
  );

  // Empty summary returns immediately
  const emptyEval = evaluateInGameShortlist({
    shortlistTargets: [],
    squadPlayers: squad,
    audit,
  });
  assert.equal(await attachBidRealismToShortlistAuditAsync(emptyEval, opts), emptyEval);

  // Small shortlist uses sync fast path and caches summary
  const smallAsync = await attachBidRealismToShortlistAuditAsync(smallEval, opts);
  const smallSync = attachBidRealismToShortlistAudit(smallEval, opts);
  assert.equal(smallAsync, smallSync);

  // Large shortlist (> 500 items) executes async loop and matches sync output
  const largeTargets = Array.from({ length: 620 }, (_, i) =>
    makeTarget({
      uid: 873_100 + i,
      name: `Async Target ${i}`,
      transferValue: 500_000 + (i % 20) * 100_000,
      isLoanCandidate: i % 5 === 0,
    }),
  );
  const largeBase = evaluateInGameShortlist({
    shortlistTargets: largeTargets,
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 10_000_000,
    managedClubCountry: 'England',
    gameDateIso: '2026-08-15',
  });
  const largeAsync = await attachBidRealismToShortlistAuditAsync(largeBase, opts, {
    sliceBudgetMs: 4,
  });
  assert.ok(largeAsync);
  assert.equal(largeAsync.items.length, largeTargets.length);
  const largeSyncCached = attachBidRealismToShortlistAudit(largeBase, opts);
  assert.equal(largeAsync, largeSyncCached);
});

test('R908: patchBidRealismTargetInShortlistAudit matches full sweep across tier transitions, incumbent updates, and loan viability changes', () => {
  const squad = makeComponentSquad();
  const audit = buildSquadTransferAudit(squad, '2026-08-01', {
    balanceNum: 5_000_000,
    transferBudgetRemaining: 2_000_000,
    wageBudgetWeekly: 500_000,
    wagePayrollWeekly: 350_000,
  });

  const targetA = makeTarget({
    uid: 908_101,
    name: 'Blocked Striker',
    primaryPosition: 'STC',
    transferValue: 15_000_000,
    currentWagePw: 5_000,
    contractExpiryMonths: 24,
  });
  const targetB = makeTarget({
    uid: 908_102,
    name: 'Affordable Midfielder',
    primaryPosition: 'MC',
    transferValue: 500_000,
    currentWagePw: 3_000,
    contractExpiryMonths: 18,
  });
  const targetC = makeTarget({
    uid: 908_103,
    name: 'Loan Defender',
    primaryPosition: 'DC',
    isLoanCandidate: true,
    transferValue: 10_000_000,
    currentWagePw: 4_000,
    contractExpiryMonths: 24,
  });

  const evalOpts = {
    squadPlayers: squad,
    audit,
    transferBudgetRemaining: 2_000_000,
    managedClubCountry: 'England',
    gameDateIso: '2026-08-01',
  };
  const bidOpts = {
    audit,
    transferBudgetRemaining: 2_000_000,
    managedClubReputation: 7000,
    managedClubCountry: 'England',
    gameDateIso: '2026-08-01',
  };

  const initialTargets = [targetA, targetB, targetC];
  const initialSummary = attachBidRealismToShortlistAudit(
    evaluateInGameShortlist({ ...evalOpts, shortlistTargets: initialTargets }),
    bidOpts,
  );

  // Edit 1: targetA becomes affordable (fee drops from 15M to 400K) -> tier & actionableCount change
  const editedTargetA: RecruitmentTarget = { ...targetA, transferValue: 400_000 };
  const nextTargets1 = [editedTargetA, targetB, targetC];
  const prevItemA = initialSummary.items.find((i) => i.target.uid === targetA.uid)!;
  const nextBaseA = evaluateSingleShortlistTarget(editedTargetA, evalOpts);
  const patched1 = patchBidRealismTargetInShortlistAudit(
    initialSummary,
    prevItemA,
    nextBaseA,
    bidOpts,
    nextTargets1,
  );
  const full1 = attachBidRealismToShortlistAudit(
    evaluateInGameShortlist({ ...evalOpts, shortlistTargets: nextTargets1 }),
    bidOpts,
  );

  const summarize = (s: ShortlistAuditSummary) => ({
    items: s.items.map((i) => ({
      uid: i.target.uid,
      tier: i.tier,
      score: i.priorityScore,
      fee: i.budget.feeLabel,
      bid: i.bidEstimate?.askingRangeLabel ?? null,
    })),
    directUpgrades: s.directUpgrades.map((i) => i.target.uid),
    gapFillersNow: s.gapFillersNow.map((i) => i.target.uid),
    cheaperBackups: s.cheaperBackups.map((i) => i.target.uid),
    futureSuccessors: s.futureSuccessors.map((i) => i.target.uid),
    budgetBlocked: s.budgetBlocked.map((i) => i.target.uid),
    belowLevel: s.belowLevel.map((i) => i.target.uid),
    actionableCount: s.actionableCount,
    bySquadPlayerId: Object.fromEntries(
      Object.entries(s.bySquadPlayerId).map(([k, v]) => [k, v.map((i) => i.target.uid)]),
    ),
    byBucketCode: Object.fromEntries(
      Object.entries(s.byBucketCode).map(([k, v]) => [k, v.map((i) => i.target.uid)]),
    ),
    loanViableTargets: s.loanViableTargets.map((i) => i.target.uid),
  });

  assert.deepEqual(summarize(patched1), summarize(full1));
  // Unedited targetB keeps its exact object reference
  assert.equal(
    patched1.items.find((i) => i.target.uid === targetB.uid),
    initialSummary.items.find((i) => i.target.uid === targetB.uid),
  );

  // Edit 2: targetC flips from loan candidate to permanent cash deal -> loanViableTargets updates
  const editedTargetC: RecruitmentTarget = {
    ...targetC,
    isLoanCandidate: false,
    transferValue: 600_000,
  };
  const nextTargets2 = [editedTargetA, targetB, editedTargetC];
  const prevItemC = patched1.items.find((i) => i.target.uid === targetC.uid)!;
  const nextBaseC = evaluateSingleShortlistTarget(editedTargetC, evalOpts);
  const patched2 = patchBidRealismTargetInShortlistAudit(
    patched1,
    prevItemC,
    nextBaseC,
    bidOpts,
    nextTargets2,
  );
  const full2 = attachBidRealismToShortlistAudit(
    evaluateInGameShortlist({ ...evalOpts, shortlistTargets: nextTargets2 }),
    bidOpts,
  );
  assert.deepEqual(summarize(patched2), summarize(full2));
});
