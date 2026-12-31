/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R764: Unit & cross-surface parity tests for the Post-Deal Budget Ledger.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPostDealBudgetLedger,
  formatPostDealBudgetLedgerForAnalyst,
  parseActiveTransferOfferCommitment,
  selectPriorCutoffSnapshot,
} from './postDealBudgetLedger';
import { buildFinancesPanelFromSave } from './clubFinances';
import { buildLiveTacticalAnalystContext } from './tacticalAnalystContext';
import { detectRawCaPaTokens } from './caPaPrivacy';
import { attachBidRealismToShortlistAudit } from './shortlistBidRealism';
import { evaluateInGameShortlist } from './shortlistAdviceEngine';
import { buildSquadTransferAudit } from './transferAudit';
import type { SaveHistoryPoint } from '../services/saveCache';
import { makeComponentSquad } from '../test/componentFixtures';
import type { PlayerRecord } from '../types/fm27';
import type { DecodedFmSavePayload, HydratedSaveState } from './fmSaveHydrator';
import type {
  ActiveTransferOffer,
  AgreedIncomingDeal,
  MonthlyFinance,
  RecruitmentTarget,
} from '../types/fmSave';

const BASE_TEST_PLAYER: PlayerRecord = makeComponentSquad()[0];

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  const { id, name, ...rest } = overrides;
  return {
    ...BASE_TEST_PLAYER,
    age: rest.age ?? 23,
    position: rest.position ?? 'MC',
    wagePw: rest.wagePw ?? 10_000,
    expires: rest.expires ?? '30/06/2029',
    onLoan: rest.onLoan ?? false,
    onTrial: rest.onTrial ?? false,
    attributes: rest.attributes ?? {},
    ...rest,
    id,
    uid: rest.uid ?? Number(id),
    name,
  };
}

function makeSnapshot(overrides: Partial<SaveHistoryPoint> = {}): SaveHistoryPoint {
  return {
    cacheKey: overrides.cacheKey ?? 'snap-1',
    saveName: overrides.saveName ?? 'arsenal-save.fm',
    clubName: overrides.clubName ?? 'Arsenal',
    inGameDate: overrides.inGameDate ?? '01/08/2027',
    capturedAt: overrides.capturedAt ?? '2027-08-01T12:00:00Z',
    leaguePosition: overrides.leaguePosition ?? 2,
    points: overrides.points ?? 0,
    balanceNum: overrides.balanceNum ?? 45_000_000,
    wagePayrollWeekly: overrides.wagePayrollWeekly ?? 1_200_000,
    transferBudgetRemaining: overrides.transferBudgetRemaining ?? 14_500_000,
    activeInjuriesCount: overrides.activeInjuriesCount ?? 0,
    activeSuspensionsCount: overrides.activeSuspensionsCount ?? 0,
    promisesAtRiskCount: overrides.promisesAtRiskCount ?? 0,
    players: overrides.players ?? [
      {
        uid: 100,
        name: 'Existing Midfielder',
        position: 'MC',
        age: 24,
        ability: 3.5,
        potential: 3.5,
        marketValue: 5_000_000,
        wagePw: 12_000,
      },
      {
        uid: 101,
        name: 'Sold Striker',
        position: 'ST',
        age: 26,
        ability: 3.5,
        potential: 3.5,
        marketValue: 8_000_000,
        wagePw: 25_000,
      },
    ],
    ...overrides,
  };
}

test('R764: selectPriorCutoffSnapshot picks the closest prior snapshot for the same club near the monthly cutoff', () => {
  const monthly: MonthlyFinance[] = [
    {
      month: '2027-07-31',
      balance: 45_000_000,
      wageSpend: 4_800_000,
      netCashflow: 1_000_000,
    },
  ];
  const snapshots: SaveHistoryPoint[] = [
    makeSnapshot({ cacheKey: 'other-club', clubName: 'Chelsea', inGameDate: '31/07/2027' }),
    makeSnapshot({ cacheKey: 'too-old', clubName: 'Arsenal', inGameDate: '15/06/2027' }),
    makeSnapshot({ cacheKey: 'closest-cutoff', clubName: 'Arsenal', inGameDate: '30/07/2027' }),
    makeSnapshot({ cacheKey: 'same-day', clubName: 'Arsenal', inGameDate: '15/08/2027' }),
  ];

  const match = selectPriorCutoffSnapshot({
    priorSnapshots: snapshots,
    clubName: 'Arsenal',
    saveDate: '15/08/2027',
    monthlyFinances: monthly,
  });
  assert.ok(match);
  assert.equal(match.cacheKey, 'closest-cutoff');
});

test('R764: parseActiveTransferOfferCommitment parses permanent fees, installments, add-ons, loans, and outgoing offers', () => {
  const emptySquadByUid = new Map<number, PlayerRecord>();
  const emptySquadByName = new Map<string, PlayerRecord>();
  const emptyShortlistByUid = new Map<number, RecruitmentTarget>();
  const emptyShortlistByName = new Map<string, RecruitmentTarget>();

  const permanentBid: ActiveTransferOffer = {
    id: 1,
    direction: 'incoming',
    playerUid: 901,
    playerName: 'D. Silva',
    otherClubName: 'FC Porto',
    fee: 4_500_000,
    installmentsTotal: 1_500_000,
    appearanceFeesTotal: 600_000,
    status: 'Pending',
    isLoan: false,
  };
  const parsedPermanent = parseActiveTransferOfferCommitment({
    offer: permanentBid,
    currencySymbol: '£',
    squadByUid: emptySquadByUid,
    squadByName: emptySquadByName,
    shortlistByUid: emptyShortlistByUid,
    shortlistByName: emptyShortlistByName,
  });
  assert.ok(parsedPermanent);
  assert.equal(parsedPermanent.stage, 'pending_bid');
  assert.equal(parsedPermanent.transferFeeDelta, -6_600_000);
  assert.equal(parsedPermanent.upfrontFee, 4_500_000);
  assert.equal(parsedPermanent.installmentsTotal, 1_500_000);
  assert.equal(parsedPermanent.appearanceFeesTotal, 600_000);

  const loanBid: ActiveTransferOffer = {
    id: 2,
    direction: 'incoming',
    playerUid: 902,
    playerName: 'L. Romero',
    otherClubName: 'Lazio',
    fee: 0,
    isLoan: true,
    playingMonthlyFee: 25_000,
    playingWagePercent: 50,
    status: 'Awaiting Response',
  };
  const targetRomero: RecruitmentTarget = {
    uid: 902,
    name: 'L. Romero',
    age: 20,
    nationality: 'ARG',
    primaryPosition: 'AMR',
    currentClub: 'Lazio',
    currentWagePw: 20_000,
    demandedWageEur: 20_000,
    transferValue: 5_000_000,
    isFreeAgent: false,
    contractExpiryMonths: 24,
    attributes: {},
  };
  const parsedLoan = parseActiveTransferOfferCommitment({
    offer: loanBid,
    currencySymbol: '£',
    squadByUid: emptySquadByUid,
    squadByName: emptySquadByName,
    shortlistByUid: new Map([[902, targetRomero]]),
    shortlistByName: new Map([['l. romero', targetRomero]]),
  });
  assert.ok(parsedLoan);
  assert.equal(parsedLoan.stage, 'pending_bid');
  // 25_000/mo * 10 months default loan = -250_000
  assert.equal(parsedLoan.transferFeeDelta, -250_000);
  // 50% of £20,000/wk = +£10,000/wk payroll added
  assert.equal(parsedLoan.weeklyWageDelta, 10_000);
  assert.equal(parsedLoan.loanWageSharePercent, 50);

  const rejectedBid: ActiveTransferOffer = {
    id: 3,
    direction: 'incoming',
    playerUid: 903,
    playerName: 'Rejected Player',
    fee: 2_000_000,
    status: 'Rejected',
  };
  assert.equal(
    parseActiveTransferOfferCommitment({
      offer: rejectedBid,
      currencySymbol: '£',
      squadByUid: emptySquadByUid,
      squadByName: emptySquadByName,
      shortlistByUid: emptyShortlistByUid,
      shortlistByName: emptyShortlistByName,
    }),
    null,
  );

  const existingMid = makePlayer({
    id: '100',
    uid: 100,
    name: 'Existing Midfielder',
    wagePw: 12_000,
  });
  const outgoingOffer: ActiveTransferOffer = {
    id: 4,
    direction: 'outgoing',
    playerUid: 100,
    playerName: 'Existing Midfielder',
    otherClubName: 'Everton',
    fee: 5_000_000,
    status: 'Pending',
  };
  const parsedOutgoing = parseActiveTransferOfferCommitment({
    offer: outgoingOffer,
    currencySymbol: '£',
    squadByUid: new Map([[100, existingMid]]),
    squadByName: new Map([['existing midfielder', existingMid]]),
    shortlistByUid: emptyShortlistByUid,
    shortlistByName: emptyShortlistByName,
  });
  assert.ok(parsedOutgoing);
  assert.equal(parsedOutgoing.stage, 'outgoing_offer');
  assert.equal(parsedOutgoing.transferFeeDelta, 5_000_000);
  // Outgoing frees payroll -> negative weeklyWageDelta
  assert.equal(parsedOutgoing.weeklyWageDelta, -12_000);
});

test('R764: buildPostDealBudgetLedger computes 3-stage reconciliation, diffs prior snapshot without double-counting, and keeps outgoing offers unbanked', () => {
  const players: PlayerRecord[] = [
    makePlayer({ id: '100', uid: 100, name: 'Existing Midfielder', wagePw: 12_000 }),
    makePlayer({ id: '200', uid: 200, name: 'Post-Cutoff Arrival', wagePw: 18_000 }),
  ];
  const agreedDeals: AgreedIncomingDeal[] = [
    // Already arrived in players -> must NOT be double-counted!
    {
      playerUid: 200,
      playerName: 'Post-Cutoff Arrival',
      position: 'MC',
      age: 23,
      fromClub: 'Ajax',
      dealType: 'transfer',
      transferDate: '2027-08-05',
      weeklyWage: 18_000,
      transferFee: 3_000_000,
    },
    // Future agreed incoming deal -> MUST deduct from Stage 2!
    {
      playerUid: 300,
      playerName: 'Future Agreed Winger',
      position: 'AML',
      age: 21,
      fromClub: 'PSV',
      dealType: 'transfer',
      transferDate: '2028-01-01',
      weeklyWage: 20_000,
      transferFee: 3_300_000,
    },
  ];
  const activeTransferOffers: ActiveTransferOffer[] = [
    // Pending bid for already-agreed player -> must NOT be double-counted!
    {
      id: 10,
      direction: 'incoming',
      playerUid: 300,
      playerName: 'Future Agreed Winger',
      fee: 3_300_000,
      status: 'Accepted',
    },
    // Live pending incoming bid -> MUST deduct from Stage 3!
    {
      id: 11,
      direction: 'incoming',
      playerUid: 400,
      playerName: 'Pending Striker',
      otherClubName: 'Benfica',
      fee: 4_500_000,
      installmentsTotal: 1_500_000,
      appearanceFeesTotal: 600_000,
      status: 'Pending',
    },
    // Outgoing offer -> displayed & tracked, never banked early into spendable budget!
    {
      id: 12,
      direction: 'outgoing',
      playerUid: 100,
      playerName: 'Existing Midfielder',
      otherClubName: 'West Ham',
      fee: 5_000_000,
      status: 'Pending',
    },
  ];
  const priorSnapshots: SaveHistoryPoint[] = [
    makeSnapshot({
      cacheKey: 'prior-jul',
      clubName: 'Arsenal',
      inGameDate: '31/07/2027',
      wagePayrollWeekly: 1_200_000,
      transferBudgetRemaining: 14_500_000,
      players: [
        {
          uid: 100,
          name: 'Existing Midfielder',
          position: 'MC',
          age: 24,
          ability: 3.5,
          potential: 3.5,
          marketValue: 5_000_000,
          wagePw: 12_000,
        },
        {
          uid: 101,
          name: 'Sold Striker',
          position: 'ST',
          age: 26,
          ability: 3.5,
          potential: 3.5,
          marketValue: 8_000_000,
          wagePw: 25_000,
        },
      ],
    }),
  ];
  const monthlyFinances: MonthlyFinance[] = [
    {
      month: '2027-07-31',
      balance: 45_000_000,
      wageSpend: 4_800_000,
      netCashflow: 2_000_000,
    },
  ];

  const ledger = buildPostDealBudgetLedger({
    transferBudgetRemaining: 14_500_000,
    wagePayrollWeekly: 1_200_000, // Unchanged vs prior snapshot -> post-cutoff wage delta applies
    wageBudgetWeekly: 1_242_000, // +£42,000/wk baseline wage room
    monthlyFinances,
    players,
    agreedDeals,
    activeTransferOffers,
    priorSnapshots,
    clubName: 'Arsenal',
    saveDate: '15/08/2027',
    currencySymbol: '£',
  });

  assert.equal(ledger.available, true);
  assert.equal(ledger.hasPriorSnapshot, true);
  assert.equal(ledger.priorSnapshotDate, '2027-07-31');
  assert.equal(ledger.monthlyCutoffLabel, '2027-07-31');
  assert.equal(ledger.reconciliationNote, 'Reconciled against 2027-07-31 snapshot');

  // Stage 1: Monthly Record
  assert.equal(ledger.monthlyRecord.transferBudget, 14_500_000);
  assert.equal(ledger.monthlyRecord.wageRoomWeekly, 42_000);

  // Post-cutoff squad diff: +18k arrival, -25k departure => net +7k wage room
  assert.equal(ledger.postCutoffArrivalCount, 1);
  assert.equal(ledger.postCutoffDepartureCount, 1);

  // Stage 2: After Settled & Agreed
  // Transfer budget: 14.5M - 3.3M (Future Agreed Winger only; Post-Cutoff Arrival not double-counted) = 11.2M
  assert.equal(ledger.afterSettledAndAgreed.transferBudget, 11_200_000);
  // Wage room: 42k + 7k (post-cutoff net departure relief) - 20k (Future Agreed Winger) = 29k
  assert.equal(ledger.afterSettledAndAgreed.wageRoomWeekly, 29_000);

  // Stage 3: If Pending Bids Complete
  // Transfer budget: 11.2M - 6.6M (4.5M + 1.5M + 0.6M) = 4.6M (outgoing 5M NOT banked early)
  assert.equal(ledger.ifPendingBidsComplete.transferBudget, 4_600_000);
  assert.equal(ledger.pendingOutgoingFeesIn, 5_000_000);
  assert.equal(ledger.pendingOutgoingWeeklyWageRelief, 12_000);

  // Verify itemized commitments include all 4 stages cleanly
  const stages = new Set(ledger.commitments.map((c) => c.stage));
  assert.ok(stages.has('post_cutoff'));
  assert.ok(stages.has('agreed_incoming'));
  assert.ok(stages.has('pending_bid'));
  assert.ok(stages.has('outgoing_offer'));

  // Zero raw CA/PA tokens in analyst summary
  const analystLine = formatPostDealBudgetLedgerForAnalyst(ledger);
  assert.ok(analystLine);
  assert.doesNotMatch(analystLine, /\b(CA|PA)\b/);
  assert.match(analystLine, /Monthly Record/i);
  assert.match(analystLine, /After Settled & Agreed/i);
  assert.match(analystLine, /If Pending Bids Complete/i);
});

test('R764: buildPostDealBudgetLedger degrades cleanly with a brief note when no prior snapshot exists and respects currency', () => {
  const ledger = buildPostDealBudgetLedger({
    transferBudgetRemaining: 2_000_000,
    wagePayrollWeekly: 40_000,
    wageBudgetWeekly: 50_000,
    players: [makePlayer({ id: '1', name: 'Captain', wagePw: 10_000 })],
    agreedDeals: [],
    activeTransferOffers: [],
    priorSnapshots: [],
    clubName: 'KVV Zelzate',
    saveDate: '15/08/2027',
    currencySymbol: '€',
  });

  assert.equal(ledger.available, true);
  assert.equal(ledger.hasPriorSnapshot, false);
  assert.match(ledger.reconciliationNote, /No prior snapshot/i);
  assert.match(ledger.monthlyRecord.transferBudgetLabel, /^€/);
  assert.doesNotMatch(ledger.monthlyRecord.transferBudgetLabel, /£/);
});

test('R764: cross-surface parity — HubFinancesPanel, RecruitmentHeader, and tacticalAnalystContext quote identical reconciled figures', () => {
  const players: PlayerRecord[] = [
    makePlayer({ id: '10', uid: 10, name: 'Starter GK', position: 'GK', wagePw: 5_000 }),
    makePlayer({ id: '11', uid: 11, name: 'Starter ST', position: 'ST', wagePw: 10_000 }),
  ];
  const agreedDeals: AgreedIncomingDeal[] = [
    {
      playerUid: 701,
      playerName: 'Agreed Signing',
      position: 'MC',
      age: 22,
      fromClub: 'Gent',
      dealType: 'transfer',
      transferDate: '2028-01-01',
      weeklyWage: 5_000,
      transferFee: 1_200_000,
    },
  ];
  const activeTransferOffers: ActiveTransferOffer[] = [
    {
      id: 21,
      direction: 'incoming',
      playerUid: 702,
      playerName: 'Pending Target',
      otherClubName: 'Genk',
      fee: 1_500_000,
      status: 'Pending',
    },
  ];
  const decodedPayload = {
    meta: {
      clubName: 'KVV Zelzate',
      managerName: 'Coach Test',
      gameDateDmy: '15/08/2027',
      currencySymbol: '€',
    },
    finances: {
      balance: 8_000_000,
      transferBudgetRemaining: 3_000_000,
      wagePayrollWeekly: 25_000,
      wageBudgetWeekly: 40_000,
    },
    monthlyFinances: [],
    sponsorships: [],
    debtItems: [],
    agreedDeals,
    activeTransferOffers,
    recruitmentTargets: [],
    squad: [],
    matches: [],
    staff: [],
  } as unknown as DecodedFmSavePayload;

  const hydratedSave = {
    decodedPayload,
    agreedDeals,
    balanceLabel: '€8.0M',
    wageComplianceLabel: '€25,000/wk / €40,000/wk',
    updatedSquad: players,
    updatedMatches: [],
  } as unknown as HydratedSaveState;

  // 1. Club Finances panel path
  const financesPanel = buildFinancesPanelFromSave({
    hydratedSave,
    players,
    priorSnapshots: [],
    currencySymbol: '€',
    clubName: 'KVV Zelzate',
    saveDate: '15/08/2027',
  });
  assert.ok(financesPanel.postDealBudgetLedger);

  // 2. Recruitment header / workspace path
  const recruitmentLedger = buildPostDealBudgetLedger({
    transferBudgetRemaining: decodedPayload.finances?.transferBudgetRemaining ?? null,
    wagePayrollWeekly: decodedPayload.finances?.wagePayrollWeekly ?? null,
    wageBudgetWeekly: decodedPayload.finances?.wageBudgetWeekly ?? null,
    monthlyFinances: decodedPayload.monthlyFinances ?? null,
    players,
    agreedDeals,
    activeTransferOffers,
    priorSnapshots: [],
    clubName: 'KVV Zelzate',
    saveDate: '15/08/2027',
    currencySymbol: '€',
  });

  assert.equal(
    financesPanel.postDealBudgetLedger.afterSettledAndAgreed.transferBudget,
    recruitmentLedger.afterSettledAndAgreed.transferBudget,
  );
  assert.equal(
    financesPanel.postDealBudgetLedger.ifPendingBidsComplete.transferBudget,
    recruitmentLedger.ifPendingBidsComplete.transferBudget,
  );
  assert.equal(
    financesPanel.postDealBudgetLedger.afterSettledAndAgreed.wageRoomWeekly,
    recruitmentLedger.afterSettledAndAgreed.wageRoomWeekly,
  );

  // 3. AI Tactical Analyst context path
  const analystContext = buildLiveTacticalAnalystContext({
    clubName: 'KVV Zelzate',
    managerName: 'Coach Test',
    saveDate: '15/08/2027',
    nextFixture: 'vs Antwerp',
    leagueStandingSub: '1st',
    wageSpend: '€25,000/wk',
    balance: '€8.0M',
    players,
    matches: [],
    hydratedFmSave: hydratedSave,
    priorSnapshots: [],
  });

  // Stage 2: 3.0M - 1.2M = 1.8M; Stage 3: 1.8M - 1.5M = 300K
  assert.equal(recruitmentLedger.afterSettledAndAgreed.transferBudget, 1_800_000);
  assert.equal(recruitmentLedger.ifPendingBidsComplete.transferBudget, 300_000);
  assert.ok(
    analystContext.includes(recruitmentLedger.afterSettledAndAgreed.transferBudgetLabel),
    `Expected analyst context to contain Stage 2 budget ${recruitmentLedger.afterSettledAndAgreed.transferBudgetLabel}`,
  );
  assert.ok(
    analystContext.includes(recruitmentLedger.ifPendingBidsComplete.transferBudgetLabel),
    `Expected analyst context to contain Stage 3 budget ${recruitmentLedger.ifPendingBidsComplete.transferBudgetLabel}`,
  );
  assert.deepEqual(detectRawCaPaTokens(analystContext), []);
});

test('R764: shortlistBidRealism and shortlistAdviceEngine gate on pendingBidsTransferBudgetRemaining and invalidate caches', () => {
  const target: RecruitmentTarget = {
    uid: 9501,
    name: 'Cash-Gated Forward',
    age: 22,
    nationality: 'ENG',
    primaryPosition: 'ST',
    currentClub: 'Bristol City',
    currentWagePw: 5_000,
    demandedWageEur: 6_000,
    transferValue: 2_000_000,
    isFreeAgent: false,
    contractExpiryMonths: 24,
    attributes: { finishing: 14, pace: 15, acceleration: 15, offTheBall: 14, composure: 13 },
  };

  // Shortlist advice engine + bid realism thread pendingBidsTransferBudgetRemaining & invalidate caches
  const squad = [
    makePlayer({ id: '1', uid: 1, name: 'ST One', position: 'ST', wagePw: 8_000 }),
    makePlayer({ id: '2', uid: 2, name: 'MC One', position: 'MC', wagePw: 8_000 }),
  ];
  const audit = buildSquadTransferAudit(squad, '15/08/2027', {
    balanceNum: 5_000_000,
    wagePayrollWeekly: 16_000,
    wageBudgetWeekly: 40_000,
    transferBudgetRemaining: 4_000_000,
  });

  const evalNoPending = attachBidRealismToShortlistAudit(
    evaluateInGameShortlist({
      shortlistTargets: [target],
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 4_000_000,
      pendingBidsTransferBudgetRemaining: null,
    }),
    {
      audit,
      transferBudgetRemaining: 4_000_000,
      pendingBidsTransferBudgetRemaining: null,
    },
  );
  const evalWithPending = attachBidRealismToShortlistAudit(
    evaluateInGameShortlist({
      shortlistTargets: [target],
      squadPlayers: squad,
      audit,
      transferBudgetRemaining: 4_000_000,
      pendingBidsTransferBudgetRemaining: 300_000,
    }),
    {
      audit,
      transferBudgetRemaining: 4_000_000,
      pendingBidsTransferBudgetRemaining: 300_000,
    },
  );
  assert.ok(!evalNoPending.items[0].budget.pendingBidsExhaustBudget);
  assert.ok(!evalNoPending.items[0].budget.pendingBidsWarning);
  assert.equal(evalWithPending.items[0].budget.pendingBidsExhaustBudget, true);
  assert.match(evalWithPending.items[0].budget.pendingBidsWarning ?? '', /open bids/i);
  assert.equal(evalNoPending.items[0].bidEstimate?.sellOnTip, null);
  assert.ok(evalWithPending.items[0].bidEstimate?.sellOnTip);
});

test('R764: handles loan variants, add-on-only fees, outgoing wage shares, payroll deduplication, and unavailable analyst formatting', () => {
  const squadPlayer = makePlayer({
    id: '100',
    uid: 100,
    name: 'Existing Midfielder',
    wagePw: 20_000,
  });
  const squadByUid = new Map<number, PlayerRecord>([[100, squadPlayer]]);
  const squadByName = new Map<string, PlayerRecord>([['existing midfielder', squadPlayer]]);
  const currentWageOnlyTarget: RecruitmentTarget = {
    uid: 950,
    name: 'Wage Fallback Target',
    age: 22,
    nationality: 'ESP',
    primaryPosition: 'MC',
    currentClub: 'Sevilla',
    currentWagePw: 15_000,
    demandedWageEur: 0,
    transferValue: 4_000_000,
    isFreeAgent: false,
    contractExpiryMonths: 24,
    attributes: {},
  };
  const shortlistByUid = new Map<number, RecruitmentTarget>([[950, currentWageOnlyTarget]]);
  const shortlistByName = new Map<string, RecruitmentTarget>([
    ['wage fallback target', currentWageOnlyTarget],
  ]);

  // Loan with upfront fee only + currentWagePw fallback + 0% playing wage share
  const upfrontLoan = parseActiveTransferOfferCommitment({
    offer: {
      id: 21,
      direction: 'incoming',
      playerUid: 950,
      playerName: 'Wage Fallback Target',
      fee: 500_000,
      isLoan: true,
      playingWagePercent: 0,
      status: 'Pending',
    },
    currencySymbol: '£',
    squadByUid,
    squadByName,
    shortlistByUid,
    shortlistByName,
  });
  assert.ok(upfrontLoan);
  assert.match(upfrontLoan.transferFeeLabel, /loan/i);
  assert.equal(upfrontLoan.weeklyWageLabel, '0% wage share');

  // Free loan using unusedWagePercent and no shortlist match
  const freeLoan = parseActiveTransferOfferCommitment({
    offer: {
      id: 22,
      direction: 'incoming',
      playerUid: 951,
      playerName: 'Unknown Loanee',
      fee: 0,
      isLoan: true,
      unusedWagePercent: 60,
      status: 'Pending',
    },
    currencySymbol: '£',
    squadByUid,
    squadByName,
    shortlistByUid,
    shortlistByName,
  });
  assert.ok(freeLoan);
  assert.equal(freeLoan.transferFeeLabel, '£0 loan');
  assert.equal(freeLoan.weeklyWageLabel, '60% wage share');

  // Permanent offer with add-ons only & free permanent offer
  const addOnsOnly = parseActiveTransferOfferCommitment({
    offer: {
      id: 23,
      direction: 'incoming',
      playerUid: 950,
      playerName: 'Wage Fallback Target',
      fee: 0,
      installmentsTotal: 1_200_000,
      status: 'Pending',
    },
    currencySymbol: '£',
    squadByUid,
    squadByName,
    shortlistByUid,
    shortlistByName,
  });
  assert.ok(addOnsOnly);
  assert.match(addOnsOnly.transferFeeLabel, /add-ons/i);
  assert.equal(addOnsOnly.weeklyWageDelta, 15_000);

  const freePerm = parseActiveTransferOfferCommitment({
    offer: {
      id: 24,
      direction: 'incoming',
      playerUid: 952,
      playerName: 'Free Bosman',
      fee: 0,
      status: 'Pending',
    },
    currencySymbol: '£',
    squadByUid,
    squadByName,
    shortlistByUid,
    shortlistByName,
  });
  assert.ok(freePerm);
  assert.equal(freePerm.transferFeeLabel, '£0');

  // Outgoing loans: 50% share, 0% share, and unknown player
  const outgoingLoanHalf = parseActiveTransferOfferCommitment({
    offer: {
      id: 25,
      direction: 'outgoing',
      playerUid: 100,
      playerName: 'Existing Midfielder',
      fee: 0,
      isLoan: true,
      playingWagePercent: 50,
      status: 'Pending',
    },
    currencySymbol: '£',
    squadByUid,
    squadByName,
    shortlistByUid,
    shortlistByName,
  });
  assert.ok(outgoingLoanHalf);
  assert.equal(outgoingLoanHalf.weeklyWageDelta, -10_000);

  const outgoingLoanZero = parseActiveTransferOfferCommitment({
    offer: {
      id: 26,
      direction: 'outgoing',
      playerUid: 100,
      playerName: 'Existing Midfielder',
      fee: 0,
      isLoan: true,
      playingWagePercent: 0,
      status: 'Pending',
    },
    currencySymbol: '£',
    squadByUid,
    squadByName,
    shortlistByUid,
    shortlistByName,
  });
  assert.ok(outgoingLoanZero);
  assert.equal(outgoingLoanZero.weeklyWageLabel, '0% wage share');

  const outgoingLoanUnknown = parseActiveTransferOfferCommitment({
    offer: {
      id: 27,
      direction: 'outgoing',
      playerUid: 999,
      playerName: 'Youth Reserve',
      fee: 0,
      isLoan: true,
      playingWagePercent: 80,
      status: 'Pending',
    },
    currencySymbol: '£',
    squadByUid,
    squadByName,
    shortlistByUid,
    shortlistByName,
  });
  assert.ok(outgoingLoanUnknown);
  assert.equal(outgoingLoanUnknown.weeklyWageLabel, '80% wage share');

  // Payroll reflection deduplication (positive & negative) + shortlist wage accumulation
  const ledgerPositiveReflection = buildPostDealBudgetLedger({
    clubName: 'Arsenal',
    saveDate: '15/08/2027',
    currencySymbol: '£',
    transferBudgetRemaining: 2_000_000,
    wagePayrollWeekly: 1_210_000,
    wageBudgetWeekly: 1_300_000,
    players: [
      squadPlayer,
      makePlayer({ id: '101', uid: 101, name: 'Sold Striker', wagePw: 25_000 }),
      makePlayer({ id: '205', uid: 205, name: 'New Winger', wagePw: 30_000 }),
    ],
    shortlistTargets: [currentWageOnlyTarget],
    activeTransferOffers: [
      {
        id: 30,
        direction: 'incoming',
        playerUid: 950,
        playerName: 'Wage Fallback Target',
        fee: 2_500_000,
        status: 'Pending',
      },
    ],
    monthlyFinances: [
      { month: '2027-07-31', balance: 45_000_000, wageSpend: 4_800_000, netCashflow: 0 },
    ],
    priorSnapshots: [
      makeSnapshot({
        inGameDate: '31/07/2027',
        wagePayrollWeekly: 1_200_000,
      }),
    ],
  });
  assert.equal(ledgerPositiveReflection.pendingIncomingWeeklyWageDelta, 15_000);
  assert.equal(ledgerPositiveReflection.pendingBidsExhaustBudget, true);
  // Raw post-cutoff arrival +30k, observed payroll delta +10k => unreflected +20k
  assert.equal(ledgerPositiveReflection.committedWeeklyWageDelta, 20_000);
  const analystExhaustLine = formatPostDealBudgetLedgerForAnalyst(ledgerPositiveReflection);
  assert.ok(analystExhaustLine);
  assert.match(analystExhaustLine, /If Pending Bids Complete -£500K/);

  // Negative payroll reflection deduplication (departure already partly reflected)
  const ledgerNegativeReflection = buildPostDealBudgetLedger({
    clubName: 'Arsenal',
    saveDate: '15/08/2027',
    currencySymbol: '£',
    transferBudgetRemaining: 2_000_000,
    wagePayrollWeekly: 1_190_000,
    wageBudgetWeekly: 1_300_000,
    players: [squadPlayer],
    monthlyFinances: [
      { month: '2027-07-31', balance: 45_000_000, wageSpend: 4_800_000, netCashflow: 0 },
    ],
    priorSnapshots: [
      makeSnapshot({
        inGameDate: '31/07/2027',
        wagePayrollWeekly: 1_200_000,
      }),
    ],
  });
  // Sold Striker (-25k), observed delta (-10k) => unreflected -15k
  assert.equal(ledgerNegativeReflection.committedWeeklyWageDelta, -15_000);

  // Unavailable ledger, wage-only ledger with no commitments, & null formatting
  const emptyLedger = buildPostDealBudgetLedger({
    transferBudgetRemaining: null,
    wagePayrollWeekly: null,
    wageBudgetWeekly: null,
    players: [],
  });
  assert.equal(emptyLedger.available, false);
  assert.equal(formatPostDealBudgetLedgerForAnalyst(emptyLedger), null);
  assert.equal(formatPostDealBudgetLedgerForAnalyst(null), null);

  const wageOnlyNoCommitments = buildPostDealBudgetLedger({
    transferBudgetRemaining: null,
    wagePayrollWeekly: 100_000,
    wageBudgetWeekly: 200_000,
    players: [],
  });
  assert.equal(wageOnlyNoCommitments.available, true);
  assert.equal(formatPostDealBudgetLedgerForAnalyst(wageOnlyNoCommitments), null);
});

test('R781: buildPostDealBudgetLedger deduplicates competing incoming and outgoing transfer bids per player while keeping all offers visible with statusNote annotations', () => {
  const striker = makePlayer({
    id: '501',
    uid: 501,
    name: 'Star Striker',
    wagePw: 10_000,
  });
  const trialist = makePlayer({
    id: '502',
    uid: 502,
    name: 'Trialist Prospect',
    wagePw: 0,
    onTrial: true,
  });

  const shortlistTargets: RecruitmentTarget[] = [
    {
      uid: 801,
      name: 'Target Midfielder',
      age: 22,
      nationality: 'ESP',
      primaryPosition: 'MC',
      currentClub: 'Valencia',
      currentWagePw: 5_000,
      demandedWageEur: 14_000,
      transferValue: 3_000_000,
      isFreeAgent: false,
      contractExpiryMonths: 24,
      attributes: {},
    },
  ];

  const ledger = buildPostDealBudgetLedger({
    clubName: 'Arsenal',
    saveDate: '15/08/2027',
    currencySymbol: '£',
    transferBudgetRemaining: 10_000_000,
    wagePayrollWeekly: 100_000,
    wageBudgetWeekly: 150_000,
    players: [striker, trialist],
    shortlistTargets,
    agreedDeals: [
      // Trialist in squad must NOT suppress his agreed incoming deal
      {
        playerUid: 502,
        playerName: 'Trialist Prospect',
        dealType: 'transfer',
        weeklyWage: 3_000,
        transferFee: 200_000,
        transferDate: '2028-01-01',
      },
    ],
    activeTransferOffers: [
      // Three competing outgoing bids (£4M, £5M, £6M) for one £10k/wk striker
      {
        id: 11,
        direction: 'outgoing',
        playerUid: 501,
        playerName: 'Star Striker',
        otherClubName: 'Club A',
        fee: 4_000_000,
        status: 'Pending',
      },
      {
        id: 12,
        direction: 'outgoing',
        playerUid: 501,
        playerName: 'Star Striker',
        otherClubName: 'Club B',
        fee: 6_000_000,
        status: 'Pending',
      },
      {
        id: 13,
        direction: 'outgoing',
        playerUid: 501,
        playerName: 'Star Striker',
        otherClubName: 'Club C',
        fee: 5_000_000,
        status: 'Pending',
      },
      // Two competing incoming bids (£2M and £3M) for one target (matched by UID)
      {
        id: 21,
        direction: 'incoming',
        playerUid: 801,
        playerName: 'Target Midfielder',
        otherClubName: 'Valencia',
        fee: 2_000_000,
        status: 'Pending',
      },
      {
        id: 22,
        direction: 'incoming',
        playerUid: 801,
        playerName: 'Target Midfielder',
        otherClubName: 'Valencia',
        fee: 3_000_000,
        status: 'Pending',
      },
      // Two competing incoming bids without UID (grouped by normalized name)
      {
        id: 23,
        direction: 'incoming',
        playerUid: null,
        playerName: '  Young  Winger ',
        otherClubName: 'Ajax',
        fee: 1_000_000,
        status: 'Pending',
      },
      {
        id: 24,
        direction: 'incoming',
        playerUid: null,
        playerName: 'young winger',
        otherClubName: 'Ajax',
        fee: 1_500_000,
        status: '',
      },
    ],
  });

  // Trialist's agreed deal is preserved
  assert.equal(ledger.agreedIncomingCount, 1);
  assert.equal(ledger.committedTransferFeesOut, 200_000);

  // Outgoing striker: 3 offers visible, highest single bid (£6M) and single wage relief (£10k/wk) counted
  assert.equal(ledger.pendingOutgoingOfferCount, 3);
  assert.equal(ledger.pendingOutgoingFeesIn, 6_000_000);
  assert.equal(ledger.pendingOutgoingWeeklyWageRelief, 10_000);

  const outgoingRows = ledger.commitments.filter((c) => c.stage === 'outgoing_offer');
  assert.equal(outgoingRows.length, 3);
  assert.match(outgoingRows[0].statusNote ?? '', /Competing bid \(highest bid counted\)/);
  assert.doesNotMatch(outgoingRows[1].statusNote ?? '', /Competing bid/);
  assert.match(outgoingRows[2].statusNote ?? '', /Competing bid \(highest bid counted\)/);

  // Incoming bids: £3M (Target Midfielder) + £1.5M (Young Winger) = £4.5M (not £7.5M);
  // Target Midfielder wage counted once using demandedWageEur (14_000), not 28_000
  assert.equal(ledger.pendingIncomingBidCount, 4);
  assert.equal(ledger.pendingIncomingFeesOut, 4_500_000);
  assert.equal(ledger.pendingIncomingWeeklyWageDelta, 14_000);

  const incomingRows = ledger.commitments.filter((c) => c.stage === 'pending_bid');
  assert.equal(incomingRows.length, 4);
  assert.match(incomingRows[0].statusNote ?? '', /Competing bid \(highest cost counted\)/);
  assert.doesNotMatch(incomingRows[1].statusNote ?? '', /Competing bid/);
  assert.match(incomingRows[2].statusNote ?? '', /Competing bid \(highest cost counted\)/);
  assert.equal(incomingRows[3].statusNote, null);
});

test('R816: enforces positive UID checks across prior snapshot diffs, shortlist wage lookups, and commitment rows', () => {
  const existingZeroUid = makePlayer({
    id: 'p-existing-0',
    uid: 0,
    name: 'Existing Zero',
    wagePw: 1_000,
  });
  const arrivalZeroUid = makePlayer({
    id: 'p-arrival-0',
    uid: 0,
    name: 'Post-Cutoff Zero Arrival',
    wagePw: 2_000,
  });
  const arrivalNegUid = makePlayer({
    id: 'p-arrival-neg',
    uid: -7,
    name: 'Negative UID Arrival',
    wagePw: 500,
  });

  const priorSnapshot = makeSnapshot({
    inGameDate: '01/08/2027',
    wagePayrollWeekly: 1_000,
    players: [
      {
        uid: 0,
        name: 'Existing Zero',
        position: 'MC',
        age: 24,
        ability: 3.0,
        potential: 3.0,
        marketValue: 200_000,
        wagePw: 1_000,
      },
      {
        uid: 0,
        name: 'Departed Zero',
        position: 'ST',
        age: 26,
        ability: 3.0,
        potential: 3.0,
        marketValue: 200_000,
        wagePw: 1_200,
      },
    ],
  });

  const shortlistTargets: RecruitmentTarget[] = [
    {
      uid: 0,
      name: 'Unrelated Shortlist Zero',
      age: 23,
      nationality: 'BEL',
      primaryPosition: 'ST',
      currentClub: 'Other Club',
      currentWagePw: 4_500,
      demandedWageEur: 4_500,
      transferValue: 500_000,
      isFreeAgent: false,
      contractExpiryMonths: 24,
      attributes: {},
    },
    {
      uid: 0,
      name: 'Target Zero Offer',
      age: 21,
      nationality: 'BEL',
      primaryPosition: 'MC',
      currentClub: 'Target Club',
      currentWagePw: 800,
      demandedWageEur: 800,
      transferValue: 100_000,
      isFreeAgent: false,
      contractExpiryMonths: 24,
      attributes: {},
    },
  ];

  const agreedDeals: AgreedIncomingDeal[] = [
    {
      playerUid: 0,
      playerName: 'Agreed Zero Deal',
      fromClub: 'Club X',
      dealType: 'transfer',
      transferFee: 50_000,
      weeklyWage: 900,
      transferDate: '2028-01-01',
    },
    {
      playerUid: -3,
      playerName: 'Agreed Negative Deal',
      fromClub: 'Club Y',
      dealType: 'transfer',
      transferFee: 25_000,
      weeklyWage: 600,
      transferDate: '2028-01-01',
    },
  ];

  const activeTransferOffers: ActiveTransferOffer[] = [
    {
      id: 101,
      direction: 'incoming',
      playerUid: 0,
      playerName: 'Target Zero Offer',
      otherClubName: 'Target Club',
      fee: 100_000,
      status: 'Pending',
    },
    {
      id: 102,
      direction: 'outgoing',
      playerUid: 0,
      playerName: 'Existing Zero',
      otherClubName: 'Buyer FC',
      fee: 150_000,
      status: 'Pending',
    },
  ];

  const ledger = buildPostDealBudgetLedger({
    clubName: 'Arsenal',
    saveDate: '15/08/2027',
    currencySymbol: '£',
    transferBudgetRemaining: 1_000_000,
    wagePayrollWeekly: 1_000,
    wageBudgetWeekly: 5_000,
    players: [existingZeroUid, arrivalZeroUid, arrivalNegUid],
    priorSnapshots: [priorSnapshot],
    shortlistTargets,
    agreedDeals,
    activeTransferOffers,
  });

  // Post-cutoff arrivals (uid: 0 and uid: -7) are NOT masked by uid: 0 prior player
  assert.equal(ledger.postCutoffArrivalCount, 2);
  // Post-cutoff departure (uid: 0) is NOT masked by uid: 0 current players
  assert.equal(ledger.postCutoffDepartureCount, 1);
  // Raw post-cutoff wage delta: +2000 + 500 - 1200 = +1300; agreed deals: +900 + 600 = +1500 -> +2800
  assert.equal(ledger.committedWeeklyWageDelta, 2_800);

  // Incoming offer with playerUid: 0 falls back to shortlistByName (800), NOT colliding on uid: 0 (4500)
  assert.equal(ledger.pendingIncomingWeeklyWageDelta, 800);
  // Outgoing offer with playerUid: 0 falls back to squadByName (1000)
  assert.equal(ledger.pendingOutgoingWeeklyWageRelief, 1_000);

  // Every commitment row for 0 / negative UIDs emits playerUid: null and has unique fallback IDs
  assert.ok(ledger.commitments.length >= 7);
  const ids = new Set<string>();
  for (const row of ledger.commitments) {
    assert.equal(row.playerUid, null, `Expected playerUid: null for ${row.playerName}`);
    assert.equal(ids.has(row.id), false, `Expected unique commitment id, duplicate: ${row.id}`);
    ids.add(row.id);
  }
});
