import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import { resolveComparisonWagePw } from './comparisonPlayerNormalizer';

function makeSquadPlayer(
  overrides: Partial<PlayerRecord> & { isLoanedOut?: boolean } = {},
): PlayerRecord {
  return {
    id: 'p-1',
    number: 9,
    name: 'Squad Player',
    position: 'ST (C)',
    apps: '10',
    minutes: 850,
    rating: 7.2,
    goals: 5,
    xG: 4.0,
    xGPer90: 0.42,
    assists: 2,
    xA: 1.4,
    xAPer90: 0.15,
    drbPer90: 1.2,
    prPassesPer90: 1.5,
    hdrPct: 48,
    intPer90: 0.4,
    tckPct: 55,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2029',
    nation: 'BEL',
    wagePw: 6_000,
    status: 'Starter',
    ipRole: 'Poacher',
    oopRole: 'Centre Forward',
    notes: '',
    attributes: {},
    ...overrides,
  } as PlayerRecord;
}

test('resolveComparisonWagePw resolves club weekly wage share for permanent, trialist, incoming loan, and loaned-out players', () => {
  // Permanent player
  assert.equal(resolveComparisonWagePw(makeSquadPlayer({ wagePw: 5_000 })), 5_000);
  assert.equal(resolveComparisonWagePw(makeSquadPlayer({ wagePw: 0 })), null);

  // Trialist -> null (not on club payroll)
  assert.equal(resolveComparisonWagePw(makeSquadPlayer({ onTrial: true, wagePw: 2_500 })), null);

  // Zero-cost incoming loan -> 0
  assert.equal(
    resolveComparisonWagePw(
      makeSquadPlayer({
        onLoan: true,
        onTrial: false,
        wagePw: 8_000,
        loanDetails: {
          parentClub: 'Parent FC',
          parentClubUid: 10,
          loanStart: '2027-08-01',
          loanEnd: '2028-06-30',
          loanMonthsLeft: 6,
          parentWagePw: 8_000,
          borrowerWagePw: 0,
          wageSharePct: 0,
        },
      }),
    ),
    0,
  );

  // Partial incoming loan -> club's borrowerWagePw
  assert.equal(
    resolveComparisonWagePw(
      makeSquadPlayer({
        onLoan: true,
        onTrial: false,
        wagePw: 8_000,
        loanDetails: {
          parentClub: 'Parent FC',
          parentClubUid: 10,
          loanStart: '2027-08-01',
          loanEnd: '2028-06-30',
          loanMonthsLeft: 6,
          parentWagePw: 8_000,
          borrowerWagePw: 3_200,
          wageSharePct: 40,
        },
      }),
    ),
    3_200,
  );

  // Incoming loan without decoded borrowerWagePw -> falls back to wagePw
  assert.equal(
    resolveComparisonWagePw(
      makeSquadPlayer({
        onLoan: true,
        onTrial: false,
        wagePw: 4_500,
        loanDetails: null,
      }),
    ),
    4_500,
  );

  // Loaned-out player -> retained club wage share (wagePw - borrowerWagePw)
  assert.equal(
    resolveComparisonWagePw(
      makeSquadPlayer({
        onLoan: true,
        isLoanedOut: true,
        wagePw: 10_000,
        loanDetails: {
          parentClub: null,
          parentClubUid: null,
          loanStart: '2027-08-01',
          loanEnd: '2028-06-30',
          loanMonthsLeft: 6,
          parentWagePw: 10_000,
          borrowerWagePw: 7_500,
          wageSharePct: 75,
        },
      }),
    ),
    2_500,
  );

  // Loaned-out player fully covered by borrower -> 0
  assert.equal(
    resolveComparisonWagePw(
      makeSquadPlayer({
        onLoan: true,
        isLoanedOut: true,
        wagePw: 10_000,
        loanDetails: {
          parentClub: null,
          parentClubUid: null,
          loanStart: '2027-08-01',
          loanEnd: '2028-06-30',
          loanMonthsLeft: 6,
          parentWagePw: 10_000,
          borrowerWagePw: 10_000,
          wageSharePct: 100,
        },
      }),
    ),
    0,
  );

  // Loaned-out player with unknown borrowerWagePw -> full wagePw retained
  assert.equal(
    resolveComparisonWagePw(
      makeSquadPlayer({
        onLoan: true,
        isLoanedOut: true,
        wagePw: 6_000,
        loanDetails: null,
      }),
    ),
    6_000,
  );
});

test('resolveComparisonWagePw still delegates RecruitmentTarget inputs to target wage precedence', () => {
  const target: RecruitmentTarget = {
    uid: 501,
    name: 'Scouted Target',
    age: 22,
    nationality: 'BEL',
    primaryPosition: 'CM',
    isFreeAgent: false,
    contractExpiryMonths: 12,
    demandedWageEur: 1_800,
    attributes: {},
  };
  assert.equal(resolveComparisonWagePw(target), 1_800);
});
