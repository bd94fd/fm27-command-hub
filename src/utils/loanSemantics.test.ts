import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import { buildContractExpiryCentre } from './contractExpiryCentre';
import {
  countExpiringPlayerContracts,
  resolvePlayerContractMonthsLeft,
} from './contractExpiryHelper';
import {
  canRenewPlayerContract,
  isActiveClubPlayer,
  isIncomingLoanPlayer,
  isLoanedOutSquadPlayer,
  resolveClubWeeklyWageShare,
  resolveIncomingLoanMonthsLeft,
} from './loanSemantics';
import { buildMobileClubHomeSummary } from './mobileClubHomeSummary';
import { buildProjectedWageRoomSummary } from './projectedWageRoom';
import { buildThreeTierSquadDepth } from './tacticalPlayAndDepth';
import { buildSquadTransferAudit, classifySquadTier } from './transferAudit';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    number: 9,
    name: 'Test Striker',
    position: 'ST (C)',
    apps: '10',
    minutes: 810,
    rating: 7.2,
    goals: 6,
    xG: 5.1,
    xGPer90: 0.57,
    assists: 2,
    xA: 1.4,
    xAPer90: 0.16,
    drbPer90: 1.2,
    prPassesPer90: 1.5,
    hdrPct: 48,
    intPer90: 0.4,
    tckPct: 55,
    personality: 'Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2029',
    nation: 'ENG',
    wagePw: 6000,
    status: 'Starter',
    teamSlot: 0,
    onLoan: false,
    onTrial: false,
    ipRole: 'Poacher',
    oopRole: 'Centre Forward',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 13,
      determination: 15,
      passing: 12,
      finishing: 14,
      tackling: 7,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 14,
    },
    ...overrides,
  };
}

test('R397: loanSemantics predicates distinguish permanent, incoming loan, and trialist players', () => {
  const permanent = { onLoan: false, onTrial: false, wagePw: 5000 };
  const incomingLoan = {
    onLoan: true,
    onTrial: false,
    wagePw: 8000,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 10,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 5,
      parentWagePw: 8000,
      borrowerWagePw: 3200,
      wageSharePct: 40,
    },
  };
  const zeroCostLoan = {
    onLoan: true,
    onTrial: false,
    wagePw: 8000,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 10,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 5,
      parentWagePw: 8000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
  };
  const fallbackLoan = {
    onLoan: true,
    onTrial: false,
    wagePw: 8000,
    loanDetails: null,
  };
  const trialist = { onLoan: true, onTrial: true, wagePw: 1000 };

  assert.equal(isIncomingLoanPlayer(permanent), false);
  assert.equal(isActiveClubPlayer(permanent), true);
  assert.equal(canRenewPlayerContract(permanent), true);
  assert.equal(resolveClubWeeklyWageShare(permanent), 5000);
  assert.equal(resolveIncomingLoanMonthsLeft(permanent), null);

  assert.equal(isIncomingLoanPlayer(incomingLoan), true);
  assert.equal(isActiveClubPlayer(incomingLoan), true);
  assert.equal(canRenewPlayerContract(incomingLoan), false);
  assert.equal(resolveClubWeeklyWageShare(incomingLoan), 3200);
  assert.equal(resolveIncomingLoanMonthsLeft(incomingLoan), 5);

  assert.equal(resolveClubWeeklyWageShare(zeroCostLoan), 0);
  assert.equal(resolveClubWeeklyWageShare(fallbackLoan), 8000);
  assert.equal(resolveIncomingLoanMonthsLeft(fallbackLoan), null);

  assert.equal(isIncomingLoanPlayer(trialist), false);
  assert.equal(isActiveClubPlayer(trialist), false);
  assert.equal(canRenewPlayerContract(trialist), false);
  assert.equal(resolveClubWeeklyWageShare(trialist), null);
  assert.equal(resolveIncomingLoanMonthsLeft(trialist), null);
});

test('R397 reproduction: 20yo loan-in striker on £8,000/wk with 5m left alongside permanent striker', () => {
  const saveDate = '15/01/2028';
  const permanentStriker = makePlayer({
    id: 'st-perm',
    name: 'Permanent Striker',
    position: 'ST (C)',
    age: 26,
    ability: 3.5,
    potential: 3.5,
    wagePw: 6000,
    expires: '30/06/2030',
    onLoan: false,
  });
  const loanInStriker = makePlayer({
    id: 'st-loan',
    name: 'Borrowed Striker',
    position: 'ST (C)',
    age: 20,
    ability: 3.5,
    potential: 4.5,
    wagePw: 8000,
    expires: '30/06/2028',
    onLoan: true,
    loanDetails: {
      parentClub: 'Premier Parent FC',
      parentClubUid: 42,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 5,
      parentWagePw: 8000,
      borrowerWagePw: null,
      wageSharePct: null,
    },
  });

  const squad = [permanentStriker, loanInStriker];
  assert.equal(classifySquadTier(loanInStriker), 'on_loan');

  // 1. Transfer Audit: ST depth is 2 (Balanced), tagged Loaned In, Hold verdict (no Renew Now / Protect Youth Asset)
  const audit = buildSquadTransferAudit(squad, saveDate, {
    wagePayrollWeekly: 20000,
    wageBudgetWeekly: 22000,
    balanceNum: 500000,
  });
  const stBucket = audit.positionalNeeds.find((b) => b.code === 'ST')!;
  assert.equal(stBucket.currentCount, 2);
  assert.equal(stBucket.status, 'Balanced');
  assert.equal(stBucket.onLoanPlayers.length, 1);

  const loanAdvice = audit.playerAdvice.find((a) => a.player.id === 'st-loan')!;
  assert.equal(loanAdvice.verdict, 'Hold');
  assert.notEqual(loanAdvice.verdict, 'Protect Youth Asset');
  assert.notEqual(loanAdvice.verdict, 'Renew Now');
  assert.notEqual(loanAdvice.verdict, 'Sell / Transfer List');
  assert.notEqual(loanAdvice.verdict, 'Loan Out');
  assert.ok(loanAdvice.tags.includes('Loaned In'));
  assert.ok(!loanAdvice.tags.includes('Out on Loan'));
  assert.match(loanAdvice.headline, /Loaned in from Premier Parent FC/i);
  assert.match(loanAdvice.rationale, /drops ST depth to 1\/2/i);

  // 2. Projected Wage Room: £8,000/wk relief (and £0 when borrowerWagePw is 0)
  const wageRoom = buildProjectedWageRoomSummary({
    players: squad,
    saveDate,
    wagePayrollWeekly: 20000,
    wageBudgetWeekly: 22000,
  });
  assert.equal(wageRoom.expiringCount, 1);
  assert.equal(wageRoom.expiringReliefWeekly, 8000);
  assert.equal(wageRoom.projectedWageRoomWeekly, 10000);

  const zeroCostWageRoom = buildProjectedWageRoomSummary({
    players: [
      permanentStriker,
      {
        ...loanInStriker,
        loanDetails: {
          ...loanInStriker.loanDetails!,
          borrowerWagePw: 0,
          wageSharePct: 0,
        },
      },
    ],
    saveDate,
    wagePayrollWeekly: 20000,
    wageBudgetWeekly: 22000,
  });
  assert.equal(zeroCostWageRoom.expiringCount, 1);
  assert.equal(zeroCostWageRoom.expiringReliefWeekly, 0);
  assert.equal(zeroCostWageRoom.expiringMissingWageCount, 0);

  // 3. Contract Expiry Centre: incoming loan is excluded (never suggestedDecision: 'renew')
  const centre = buildContractExpiryCentre({
    players: audit.playerAdvice,
    staff: [],
    saveDate,
  });
  assert.equal(centre.playerCount, 0);
  assert.equal(centre.rows.length, 0);

  // 4. Three-tier tactical depth: includes active incoming loan striker
  const depth = buildThreeTierSquadDepth(squad);
  const stDepth = depth.rows.find((r) => r.code === 'ST')!;
  assert.equal(stDepth.totalOptions, 2);
  assert.ok(
    stDepth.firstChoice?.name === 'Borrowed Striker' || stDepth.backup?.name === 'Borrowed Striker',
    'Loan-in striker should be included in 3-tier ST depth',
  );
});

test('R397: contractExpiryHelper and mobileClubHomeSummary never mislabel incoming loans as out on loan', () => {
  const saveDate = '15/01/2028';
  const permanentExpiring = makePlayer({
    id: 'perm-exp',
    name: 'Permanent Expiring',
    expires: '30/06/2028',
    onLoan: false,
  });
  const loanInExpiring = makePlayer({
    id: 'loan-exp',
    name: 'Loaned In Expiring',
    expires: '30/06/2030',
    onLoan: true,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 7,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 5,
      parentWagePw: 4000,
      borrowerWagePw: 2000,
      wageSharePct: 50,
    },
  });

  assert.equal(resolvePlayerContractMonthsLeft(loanInExpiring, saveDate), 5);

  const counts = countExpiringPlayerContracts([permanentExpiring, loanInExpiring], saveDate, 12);
  assert.equal(counts.allClubCount, 1);
  assert.equal(counts.seniorCount, 1);
  assert.equal(counts.onLoanCount, 1);

  const home = buildMobileClubHomeSummary({
    hydrated: null,
    players: [permanentExpiring, loanInExpiring],
    matches: [],
    staff: [],
    saveDate,
  });
  const alert = home.alerts.find((a) => a.id === 'contracts');
  assert.ok(alert);
  assert.doesNotMatch(alert.detail, /out on loan/i);
  assert.match(alert.detail, /1 loaned in/i);
});

test('R903: isIncomingLoanPlayer excludes loaned-out players and resolveClubWeeklyWageShare returns retained share', () => {
  const loanedOutPartial = {
    onLoan: true,
    isLoanedOut: true,
    onTrial: false,
    wagePw: 20_000,
    loanDetails: {
      parentClub: null,
      parentClubUid: null,
      loanStart: '2027-08-01',
      loanEnd: '2028-06-30',
      loanMonthsLeft: 6,
      parentWagePw: 20_000,
      borrowerWagePw: 5_000,
      wageSharePct: 25,
    },
  };
  const loanedOutFullCovered = {
    ...loanedOutPartial,
    loanDetails: {
      ...loanedOutPartial.loanDetails,
      borrowerWagePw: 22_000,
      wageSharePct: 100,
    },
  };
  const loanedOutNoDetails = {
    onLoan: true,
    isLoanedOut: true,
    onTrial: false,
    wagePw: 12_000,
    loanDetails: null,
  };
  const loanedOutUnknownWage = {
    onLoan: true,
    isLoanedOut: true,
    onTrial: false,
    wagePw: 0,
    loanDetails: loanedOutPartial.loanDetails,
  };
  const incomingLoan = {
    onLoan: true,
    isLoanedOut: false,
    onTrial: false,
    wagePw: 20_000,
    loanDetails: loanedOutPartial.loanDetails,
  };

  assert.equal(isIncomingLoanPlayer(loanedOutPartial), false);
  assert.equal(resolveClubWeeklyWageShare(loanedOutPartial), 15_000);
  assert.equal(resolveClubWeeklyWageShare(loanedOutFullCovered), 0);
  assert.equal(resolveClubWeeklyWageShare(loanedOutNoDetails), 12_000);
  assert.equal(resolveClubWeeklyWageShare(loanedOutUnknownWage), null);

  assert.equal(isIncomingLoanPlayer(incomingLoan), true);
  assert.equal(resolveClubWeeklyWageShare(incomingLoan), 5_000);
});

test('R966: loaned-out players without explicit isLoanedOut flag delegate to isLoanedOutSquadPlayer', () => {
  const cachedLoanedOutPartial = makePlayer({
    id: 'r966-lo-partial',
    name: 'Cached Loanee Partial',
    onLoan: true,
    onTrial: false,
    teamType: 5,
    ownerTeamType: 0,
    wagePw: 20_000,
    expires: '30/06/2027',
    contractExpiryMonths: 5,
    loanDetails: {
      parentClub: null,
      parentClubUid: null,
      loanStart: '2026-08-01',
      loanEnd: '2027-06-30',
      loanMonthsLeft: 5,
      parentWagePw: 20_000,
      borrowerWagePw: 16_000,
      wageSharePct: 80,
    },
  });
  const cachedLoanedOutFull = makePlayer({
    id: 'r966-lo-full',
    name: 'Cached Loanee Full',
    onLoan: true,
    onTrial: false,
    teamType: 5,
    ownerTeamType: 0,
    wagePw: 20_000,
    loanDetails: {
      parentClub: null,
      parentClubUid: null,
      loanStart: '2026-08-01',
      loanEnd: '2027-06-30',
      loanMonthsLeft: 5,
      parentWagePw: 20_000,
      borrowerWagePw: 20_000,
      wageSharePct: 100,
    },
  });
  const incomingWithParent = makePlayer({
    id: 'r966-in-loan',
    name: 'Incoming Loanee',
    onLoan: true,
    onTrial: false,
    teamType: 0,
    ownerTeamType: 5,
    wagePw: 20_000,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 99,
      loanStart: '2026-08-01',
      loanEnd: '2027-06-30',
      loanMonthsLeft: 5,
      parentWagePw: 20_000,
      borrowerWagePw: 16_000,
      wageSharePct: 80,
    },
  });

  // Cached loaned-out player without explicit isLoanedOut flag
  assert.equal(isLoanedOutSquadPlayer(cachedLoanedOutPartial), true);
  assert.equal(isIncomingLoanPlayer(cachedLoanedOutPartial), false);
  assert.equal(canRenewPlayerContract(cachedLoanedOutPartial), true);
  assert.equal(resolveIncomingLoanMonthsLeft(cachedLoanedOutPartial), null);
  assert.equal(resolveClubWeeklyWageShare(cachedLoanedOutPartial), 4_000);

  // Full borrower wage coverage -> club retains 0
  assert.equal(isLoanedOutSquadPlayer(cachedLoanedOutFull), true);
  assert.equal(isIncomingLoanPlayer(cachedLoanedOutFull), false);
  assert.equal(resolveClubWeeklyWageShare(cachedLoanedOutFull), 0);

  // Incoming loan with parentClub remains an incoming loan
  assert.equal(isLoanedOutSquadPlayer(incomingWithParent), false);
  assert.equal(isIncomingLoanPlayer(incomingWithParent), true);
  assert.equal(canRenewPlayerContract(incomingWithParent), false);
  assert.equal(resolveIncomingLoanMonthsLeft(incomingWithParent), 5);
  assert.equal(resolveClubWeeklyWageShare(incomingWithParent), 16_000);

  // Downstream consumers: Contract Expiry & Transfer Audit
  const expiryCounts = countExpiringPlayerContracts(
    [cachedLoanedOutPartial, incomingWithParent],
    '2027-01-01',
    12,
  );
  assert.equal(expiryCounts.allClubCount, 1);
  assert.equal(expiryCounts.onLoanCount, 1);
  assert.equal(classifySquadTier(cachedLoanedOutPartial), 'loaned_out');
  assert.equal(classifySquadTier(incomingWithParent), 'on_loan');
  const audit = buildSquadTransferAudit(
    [cachedLoanedOutPartial, incomingWithParent],
    '2027-01-01',
    {
      wagePayrollWeekly: 100_000,
      wageBudgetWeekly: 120_000,
      balanceNum: 500_000,
    },
  );
  const loanedOutAdvice = audit.playerAdvice.find((a) => a.player.id === 'r966-lo-partial');
  const incomingAdvice = audit.playerAdvice.find((a) => a.player.id === 'r966-in-loan');
  assert.ok(
    loanedOutAdvice &&
      loanedOutAdvice.squadTier === 'loaned_out' &&
      loanedOutAdvice.verdict === 'Hold' &&
      loanedOutAdvice.tags.includes('Loaned Out') &&
      !loanedOutAdvice.tags.includes('Loaned In'),
  );
  assert.ok(incomingAdvice && incomingAdvice.tags.includes('Loaned In'));
});

test('R983: isLoanedOutSquadPlayer covers explicit flag, non-loans, incoming parent metadata, and teamType mismatch', async () => {
  // Explicit isLoanedOut flag always returns true
  assert.equal(isLoanedOutSquadPlayer({ isLoanedOut: true }), true);
  assert.equal(isLoanedOutSquadPlayer({ isLoanedOut: true, onLoan: false }), true);

  // Non-loan players return false
  assert.equal(isLoanedOutSquadPlayer({}), false);
  assert.equal(isLoanedOutSquadPlayer({ onLoan: false, ownerTeamType: 0, teamType: 5 }), false);

  // Incoming loans with parentClub or parentClubUid return false even when teamType differs
  assert.equal(
    isLoanedOutSquadPlayer({
      onLoan: true,
      ownerTeamType: 0,
      teamType: 5,
      loanDetails: { parentClub: 'Parent FC', parentClubUid: null },
    }),
    false,
  );
  assert.equal(
    isLoanedOutSquadPlayer({
      onLoan: true,
      ownerTeamType: 0,
      teamType: 5,
      loanDetails: { parentClub: null, parentClubUid: 42 },
    }),
    false,
  );
  assert.equal(
    isLoanedOutSquadPlayer({
      onLoan: true,
      ownerTeamType: 0,
      teamType: 5,
      loanDetails: { parentClub: null, parentClubUid: 0 },
    }),
    false,
  );

  // Mismatched numeric ownerTeamType vs teamType without parent metadata returns true
  assert.equal(
    isLoanedOutSquadPlayer({
      onLoan: true,
      ownerTeamType: 0,
      teamType: 5,
      loanDetails: null,
    }),
    true,
  );
  // Matching team types or missing numeric team types return false
  assert.equal(isLoanedOutSquadPlayer({ onLoan: true, ownerTeamType: 0, teamType: 0 }), false);
  assert.equal(isLoanedOutSquadPlayer({ onLoan: true, ownerTeamType: 0, teamType: null }), false);
  assert.equal(isLoanedOutSquadPlayer({ onLoan: true, ownerTeamType: null, teamType: 5 }), false);

  // squadPoolSummary re-exports the exact same canonical predicate
  const { isLoanedOutSquadPlayer: reExported } = await import('./squadPoolSummary');
  assert.equal(reExported, isLoanedOutSquadPlayer);
});
