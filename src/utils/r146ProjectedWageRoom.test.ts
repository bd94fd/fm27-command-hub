import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildProjectedWageRoomSummary,
  formatProjectedWageRoomForAnalyst,
} from './projectedWageRoom';

test('R146: expiring <=12m player wages move projected wage room and monthly net UP while excluding trialists & loans', () => {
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
        name: 'Loaned Out Expiring',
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
  assert.equal(summary.expiringCount, 3);
  assert.equal(summary.expiringKnownWageCount, 2);
  assert.equal(summary.expiringMissingWageCount, 1);
  assert.equal(summary.expiringReliefWeekly, 1800);
  assert.equal(summary.expiringReliefLabel, '+£1,800/wk');
  assert.equal(summary.projectedWageRoomWeekly, 1300);
  assert.equal(summary.projectedWageRoomLabel, '+£1,300/wk under cap');
  assert.equal(summary.topExpiringEarners[0].name, 'Expiring Senior A');
  assert.equal(summary.topExpiringEarners[1].name, 'Expiring Senior B');
  assert.ok(summary.projectedMonthlyNetAfterLabel, 'Monthly net after saving should be projected');

  const analystLine = formatProjectedWageRoomForAnalyst(summary);
  assert.ok(analystLine);
  assert.match(analystLine, /Current -£500\/wk over cap/);
  assert.match(analystLine, /\+£1,300\/wk under cap/);
  assert.match(analystLine, /unbanked relief/);
  assert.match(analystLine, /Do not spend unbanked wage relief/);
  assert.doesNotMatch(analystLine, /\b(CA|PA)\b/);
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
    'src/utils/tacticalAnalystContext.ts',
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.match(
      src,
      /buildProjectedWageRoomSummary/,
      `${rel} must use buildProjectedWageRoomSummary`,
    );
  }
});
