import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildProjectedWageRoomSummary,
  formatProjectedWageRoomForAnalyst,
} from './projectedWageRoom';

test('R146/R397: expiring <=12m permanent and incoming-loan wages move projected wage room and monthly net UP while excluding trialists', () => {
  const summary = buildProjectedWageRoomSummary({
    saveDate: '15/09/2027',
    wagePayrollWeekly: 10000,
    wageBudgetWeekly: 9500, // currently -£500/wk over cap
    balance: 150000,
    monthlyNet: -10000,
    players: [
      {
        id: '1',
        name: 'Expiring Senior A',
        wagePw: 1200,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: false,
      },
      {
        id: '2',
        name: 'Expiring Senior B',
        wagePw: 600,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: false,
      },
      {
        id: '3',
        name: 'Expiring Youth Unknown Wage',
        wagePw: 0,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: false,
      },
      {
        id: '4',
        name: 'Trialist Expiring',
        wagePw: 900,
        expires: '30/06/2028',
        onTrial: true,
        onLoan: false,
      },
      {
        id: '5',
        name: 'Loaned In Expiring',
        wagePw: 800,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: true,
      },
      {
        id: '6',
        name: 'Long Contract',
        wagePw: 2000,
        expires: '30/06/2030',
        onTrial: false,
        onLoan: false,
      },
    ],
  });

  assert.equal(summary.available, true);
  assert.equal(summary.currentWageRoomWeekly, -500);
  assert.equal(summary.currentWageRoomLabel, '-£500/wk over cap');
  assert.equal(summary.expiringCount, 4);
  assert.equal(summary.expiringKnownWageCount, 3);
  assert.equal(summary.expiringMissingWageCount, 1);
  assert.equal(summary.expiringReliefWeekly, 2600);
  assert.equal(summary.expiringReliefLabel, '+£2.60K/wk');
  assert.equal(summary.projectedWageRoomWeekly, 2100);
  assert.equal(summary.projectedWageRoomLabel, '+£2.10K/wk under cap');
  assert.equal(summary.topExpiringEarners[0].name, 'Expiring Senior A');
  assert.equal(summary.topExpiringEarners[1].name, 'Loaned In Expiring');
  assert.equal(summary.topExpiringEarners[2].name, 'Expiring Senior B');
  assert.ok(summary.projectedMonthlyNetAfterLabel, 'Monthly net after saving should be projected');

  const analystLine = formatProjectedWageRoomForAnalyst(summary);
  assert.ok(analystLine);
  assert.match(analystLine, /Current -£500\/wk over cap/);
  assert.match(analystLine, /\+£2\.10K\/wk under cap/);
  assert.match(analystLine, /unbanked relief/);
  assert.match(analystLine, /Do not spend unbanked wage relief/);
  assert.doesNotMatch(analystLine, /\b(CA|PA)\b/);
});

test('R397: projected wage room uses borrowerWagePw for partial and zero-cost incoming loans and honors loanMonthsLeft', () => {
  const summary = buildProjectedWageRoomSummary({
    saveDate: '15/09/2027',
    wagePayrollWeekly: 20000,
    wageBudgetWeekly: 25000,
    players: [
      {
        id: 'loan-full-fallback',
        name: 'Fallback Loan Striker',
        wagePw: 8000,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: true,
        loanDetails: {
          parentClub: 'Parent A',
          parentClubUid: 1,
          loanStart: '2027-08-01',
          loanEnd: '2028-02-15',
          loanMonthsLeft: 5,
          parentWagePw: 8000,
          borrowerWagePw: null,
          wageSharePct: null,
        },
      },
      {
        id: 'loan-partial',
        name: 'Partial Split Winger',
        wagePw: 6000,
        expires: '30/06/2030', // parent contract far out, but loanMonthsLeft is 6
        onTrial: false,
        onLoan: true,
        loanDetails: {
          parentClub: 'Parent B',
          parentClubUid: 2,
          loanStart: '2027-08-01',
          loanEnd: '2028-03-15',
          loanMonthsLeft: 6,
          parentWagePw: 6000,
          borrowerWagePw: 2400,
          wageSharePct: 40,
        },
      },
      {
        id: 'loan-zero',
        name: 'Zero Cost Keeper',
        wagePw: 5000,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: true,
        loanDetails: {
          parentClub: 'Parent C',
          parentClubUid: 3,
          loanStart: '2027-08-01',
          loanEnd: '2028-02-15',
          loanMonthsLeft: 5,
          parentWagePw: 5000,
          borrowerWagePw: 0,
          wageSharePct: 0,
        },
      },
      {
        id: 'loan-long',
        name: 'Two-Year Loan Midfielder',
        wagePw: 4000,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: true,
        loanDetails: {
          parentClub: 'Parent D',
          parentClubUid: 4,
          loanStart: '2027-08-01',
          loanEnd: '2029-06-30',
          loanMonthsLeft: 18,
          parentWagePw: 4000,
          borrowerWagePw: 2000,
          wageSharePct: 50,
        },
      },
    ],
  });

  assert.equal(summary.expiringCount, 3);
  assert.equal(summary.expiringKnownWageCount, 3);
  assert.equal(summary.expiringMissingWageCount, 0);
  assert.equal(summary.expiringReliefWeekly, 10400); // 8000 + 2400 + 0
  assert.equal(summary.topExpiringEarners.length, 2);
  assert.equal(summary.topExpiringEarners[0].name, 'Fallback Loan Striker');
  assert.equal(summary.topExpiringEarners[0].wagePw, 8000);
  assert.equal(summary.topExpiringEarners[1].name, 'Partial Split Winger');
  assert.equal(summary.topExpiringEarners[1].wagePw, 2400);
});

test('R146: missing wage budget or payroll refuses to invent a wage room', () => {
  const summary = buildProjectedWageRoomSummary({
    saveDate: '15/09/2027',
    wagePayrollWeekly: null,
    wageBudgetWeekly: null,
    players: [
      {
        id: '1',
        name: 'Expiring Player',
        wagePw: 500,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: false,
      },
    ],
  });

  assert.equal(summary.available, false);
  assert.equal(summary.currentWageRoomLabel, '--');
  assert.equal(summary.projectedWageRoomLabel, '--');
  assert.equal(formatProjectedWageRoomForAnalyst(summary), null);
});

test('R146: HubFinancesPanel, RecruitmentHeader, and tacticalAnalystContext share projectedWageRoom selector', () => {
  for (const rel of [
    'src/components/analyst/HubFinancesPanel.tsx',
    'src/components/recruitment/RecruitmentHeader.tsx',
    'src/utils/tacticalAnalystContextAsync.ts',
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.match(
      src,
      /buildProjectedWageRoomSummary/,
      `${rel} must use buildProjectedWageRoomSummary`,
    );
  }
});

test('R524: agreed incoming transfers and loans deduct from projected wage room and surface in analyst summary', () => {
  const summary = buildProjectedWageRoomSummary({
    saveDate: '15/09/2027',
    wagePayrollWeekly: 10_000,
    wageBudgetWeekly: 12_000, // currently +£2,000/wk under cap
    balance: 200_000,
    monthlyNet: -5_000,
    players: [
      {
        id: '1',
        name: 'Expiring Senior',
        wagePw: 1_500,
        expires: '30/06/2028',
        onTrial: false,
        onLoan: false,
      },
    ],
    agreedDeals: [
      {
        playerUid: 501,
        playerName: 'Jonas Lindholm',
        position: 'ST',
        age: 22,
        fromClub: 'Aarhus GF',
        dealType: 'transfer',
        transferDate: '2028-07-01',
        weeklyWage: 2_500,
        transferFee: 750_000,
      },
      {
        playerUid: 502,
        playerName: 'Marco Bellini',
        position: 'DC',
        age: 20,
        fromClub: 'Bologna',
        dealType: 'loan',
        transferDate: '2028-01-01',
        weeklyWage: 1_200,
      },
    ],
  });

  assert.equal(summary.available, true);
  assert.equal(summary.currentWageRoomWeekly, 2_000);
  assert.equal(summary.expiringReliefWeekly, 1_500);
  assert.equal(summary.agreedIncomingCount, 2);
  assert.equal(summary.agreedIncomingWeekly, 3_700);
  assert.equal(summary.agreedIncomingLabel, '-£3.70K/wk');
  // +2,000 + 1,500 expiring - 3,700 agreed incoming = -200 over cap
  assert.equal(summary.projectedWageRoomWeekly, -200);
  assert.equal(summary.projectedWageRoomLabel, '-£200/wk over cap');
  assert.match(summary.unbankedNote, /2 decoded agreed incoming deal/);

  const analystLine = formatProjectedWageRoomForAnalyst(summary);
  assert.ok(analystLine);
  assert.match(analystLine, /Agreed Incoming 2 \(-£3\.70K\/wk committed/);
  assert.match(analystLine, /-£200\/wk over cap/);
  assert.doesNotMatch(analystLine, /\b(CA|PA)\b/);
});

test('R764: agreed incoming transferFee sums into agreedIncomingTransferFees and reduces projected balance via transferFeeOut', () => {
  const withoutFee = buildProjectedWageRoomSummary({
    saveDate: '15/09/2027',
    wagePayrollWeekly: 10_000,
    wageBudgetWeekly: 15_000,
    balance: 2_000_000,
    monthlyNet: 0,
    players: [],
    agreedDeals: [
      {
        playerUid: 601,
        playerName: 'Free Arrival',
        position: 'MC',
        age: 23,
        fromClub: 'Club A',
        dealType: 'transfer',
        transferDate: '2028-01-01',
        weeklyWage: 1_000,
        transferFee: 0,
      },
    ],
  });

  const withFee = buildProjectedWageRoomSummary({
    saveDate: '15/09/2027',
    wagePayrollWeekly: 10_000,
    wageBudgetWeekly: 15_000,
    balance: 2_000_000,
    monthlyNet: 0,
    players: [],
    agreedDeals: [
      {
        playerUid: 601,
        playerName: 'Paid Arrival',
        position: 'MC',
        age: 23,
        fromClub: 'Club A',
        dealType: 'transfer',
        transferDate: '2028-01-01',
        weeklyWage: 1_000,
        transferFee: 750_000,
      },
    ],
  });

  assert.equal(withFee.agreedIncomingTransferFees, 750_000);
  assert.equal(withFee.agreedIncomingTransferFeesLabel, '-£750K');
  assert.equal(withoutFee.projectedBalanceAfterAgreedFees, 2_000_000);
  assert.equal(withFee.projectedBalanceAfterAgreedFees, 1_250_000);
});

test('R781: buildProjectedWageRoomSummary excludes already-arrived agreedDeals by UID or normalized name while ignoring trialists', () => {
  const summary = buildProjectedWageRoomSummary({
    saveDate: '15/09/2027',
    wagePayrollWeekly: 70_000,
    wageBudgetWeekly: 100_000, // £30k/wk headroom
    balance: 5_000_000,
    monthlyNet: 0,
    players: [
      {
        id: '101',
        uid: 9001,
        name: 'Arrived By UID',
        wagePw: 12_000,
        expires: '30/06/2030',
        onTrial: false,
        onLoan: false,
      },
      {
        id: '102',
        name: 'Arrived   By Name',
        wagePw: 8_000,
        expires: '30/06/2030',
        onTrial: false,
        onLoan: false,
      },
      {
        id: '103',
        uid: 9003,
        name: 'Trialist Signing',
        wagePw: 0,
        expires: '30/09/2027',
        onTrial: true,
        onLoan: false,
      },
    ],
    agreedDeals: [
      {
        playerUid: 9001,
        playerName: 'Different Display Name',
        dealType: 'transfer',
        weeklyWage: 12_000,
        transferFee: 1_500_000,
        transferDate: '2027-07-01',
      },
      {
        playerUid: null,
        playerName: '  arrived by name ',
        dealType: 'transfer',
        weeklyWage: 8_000,
        transferFee: 500_000,
        transferDate: '2027-07-01',
      },
      {
        playerUid: 9003,
        playerName: 'Trialist Signing',
        dealType: 'transfer',
        weeklyWage: 5_000,
        transferFee: 250_000,
        transferDate: '2028-01-01',
      },
    ],
  });

  // Arrived UID (9001) and arrived normalized name are skipped; trialist (9003) does NOT suppress his agreed deal
  assert.equal(summary.agreedIncomingCount, 1);
  assert.equal(summary.agreedIncomingWeekly, 5_000);
  assert.equal(summary.agreedIncomingTransferFees, 250_000);
  assert.equal(summary.projectedWageRoomWeekly, 25_000);
  assert.equal(summary.agreedIncomingDeals[0]?.playerName, 'Trialist Signing');

  // Exact reproduction scenario: single already-arrived £12k/wk, £1.5M player leaves £30k/wk headroom untouched
  const arrivedOnly = buildProjectedWageRoomSummary({
    saveDate: '15/09/2027',
    wagePayrollWeekly: 70_000,
    wageBudgetWeekly: 100_000,
    balance: 5_000_000,
    monthlyNet: 0,
    players: [
      {
        id: '101',
        uid: 9001,
        name: 'Arrived Star',
        wagePw: 12_000,
        expires: '30/06/2030',
        onTrial: false,
        onLoan: false,
      },
    ],
    agreedDeals: [
      {
        playerUid: 9001,
        playerName: 'Arrived Star',
        dealType: 'transfer',
        weeklyWage: 12_000,
        transferFee: 1_500_000,
        transferDate: '2027-07-01',
      },
    ],
  });
  assert.equal(arrivedOnly.agreedIncomingCount, 0);
  assert.equal(arrivedOnly.agreedIncomingWeekly, 0);
  assert.equal(arrivedOnly.agreedIncomingTransferFees, 0);
  assert.equal(arrivedOnly.projectedWageRoomWeekly, 30_000);
});
