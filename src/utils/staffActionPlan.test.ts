import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { StaffAttributes, StaffRecord } from '../types/fm27';
import { buildStaffActionPlan } from './staffActionPlan';

const BASE_ATTRS: StaffAttributes = {
  attacking: 10,
  defending: 10,
  fitness: 10,
  goalkeeping: 5,
  mental: 10,
  possession: 10,
  set_pieces: 10,
  tactical: 10,
  technical: 10,
  working_with_youngsters: 10,
  adaptability: 10,
  authority: 10,
  determination: 10,
  judging_player_ability: 10,
  judging_player_potential: 10,
  judging_staff_ability: 10,
  man_management: 10,
  motivating: 10,
  negotiating: 10,
  physiotherapy: 5,
  sports_science: 5,
  tactical_knowledge: 10,
  analysing_data: 10,
};

function makeStaff(
  id: string,
  name: string,
  role: string,
  overrides: Partial<StaffRecord> = {},
  attrOverrides: Partial<StaffAttributes> = {},
): StaffRecord {
  return {
    id,
    name,
    role,
    age: 40,
    nation: 'BEL',
    club: 'KVV Zelzate',
    wagePw: 400,
    expires: '30/06/2029',
    secondaryJob: null,
    jobRatings: null,
    attributes: { ...BASE_ATTRS, ...attrOverrides },
    ...overrides,
  };
}

test('buildStaffActionPlan flags missing non-board roles, overloaded coaches, weak units, renewals, and payroll watch', () => {
  const staff: StaffRecord[] = [
    // Single strong coach forced to lead multiple pitch units + expiring soon
    makeStaff(
      'c1',
      'Jan Coach',
      'Assistant Manager',
      { wagePw: 650, expires: '30/06/2028' },
      {
        attacking: 18,
        defending: 18,
        tactical: 18,
        technical: 18,
        possession: 18,
        mental: 17,
        determination: 17,
        motivating: 17,
        man_management: 17,
      },
    ),
    // Low-rated, high-paid expiring scout -> should land in letExpireOrUpgrade AND payrollWatch
    makeStaff(
      's1',
      'Weak Scout',
      'Scout',
      { wagePw: 900, expires: '30/06/2028' },
      {
        judging_player_ability: 4,
        judging_player_potential: 4,
        adaptability: 4,
        determination: 4,
        analysing_data: 3,
        tactical_knowledge: 3,
      },
    ),
    // Board member -> must never be flagged in payrollWatch or renewals
    makeStaff('b1', 'Club Chair', 'Chairperson', {
      wagePw: 2000,
      expires: '30/06/2028',
    }),
  ];

  const plan = buildStaffActionPlan(staff, '15/02/2028', 'KVV Zelzate');

  assert.ok(plan.missingRoles.length > 0, 'missing non-board roles must be reported');
  assert.ok(
    plan.missingRoles.every((r) => r.department !== 'Board'),
    'Board roles must never be flagged as missing gaps',
  );
  assert.ok(
    plan.overloadedCoaches.some((c) => c.name === 'Jan Coach' && c.units >= 3),
    'single coach carrying 3+ pitch units must be flagged as overloaded',
  );
  assert.ok(plan.overloadedCoachNames.has('Jan Coach'));
  assert.ok(plan.weakestUnits.length > 0, 'weak units under 2.5 stars must be listed');
  assert.equal(plan.priorityRenewals.length, 1);
  assert.equal(plan.priorityRenewals[0].member.name, 'Jan Coach');
  assert.equal(plan.letExpireOrUpgrade.length, 1);
  assert.equal(plan.letExpireOrUpgrade[0].member.name, 'Weak Scout');
  assert.equal(plan.payrollWatch.length, 1);
  assert.equal(plan.payrollWatch[0].member.name, 'Weak Scout');
  assert.ok(plan.headlineVerdict.includes('Backroom priorities:'));
  assert.ok(plan.analystPrompt.includes('KVV Zelzate'));
  assert.ok(plan.analystPrompt.includes('Jan Coach'));
  assert.ok(plan.analystPrompt.includes('Weak Scout'));
});

test('buildStaffActionPlan handles empty staff safely with zero fake data', () => {
  const plan = buildStaffActionPlan([], '15/02/2028', '--');
  assert.equal(plan.overloadedCoaches.length, 0);
  assert.equal(plan.priorityRenewals.length, 0);
  assert.equal(plan.letExpireOrUpgrade.length, 0);
  assert.equal(plan.payrollWatch.length, 0);
  assert.ok(plan.analystPrompt.includes('our club'));
});

test('R91 regression guard: StaffDirectory integrates StaffActionPlanPanel and Analyst handoff', () => {
  const root = process.cwd();
  const dir = fs.readFileSync(path.join(root, 'src/components/StaffDirectory.tsx'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/components/shell/AppMainContent.tsx'), 'utf8');

  assert.match(dir, /StaffActionPlanPanel/);
  assert.match(dir, /buildStaffActionPlan/);
  assert.match(dir, /onAskAnalyst/);
  assert.match(main, /onAskAnalyst=\{onAskAnalystPrompt\}/);
});

test('R887: buildStaffActionPlan sorts multi-item buckets across overloadedCoaches, priorityRenewals, letExpireOrUpgrade, and payrollWatch', () => {
  const staff: StaffRecord[] = [
    // Two overloaded coaches leading distinct coaching groups so both land in overloadedCoaches
    makeStaff(
      'c-outfield',
      'Zara Outfield',
      'Coach',
      { wagePw: 600, expires: '01/05/2028' },
      {
        attacking: 18,
        defending: 18,
        tactical: 18,
        technical: 18,
        possession: 18,
        mental: 17,
        determination: 17,
        motivating: 17,
        man_management: 17,
        goalkeeping: 1,
        fitness: 1,
      },
    ),
    makeStaff(
      'c-gk-fit',
      'Alex Specialist',
      'Goalkeeping Coach',
      { wagePw: 550, expires: '15/03/2028' },
      {
        goalkeeping: 19,
        fitness: 19,
        tactical: 18,
        technical: 18,
        mental: 18,
        determination: 18,
        motivating: 18,
        man_management: 18,
        attacking: 1,
        defending: 1,
        possession: 1,
      },
    ),
    // Extra strong expiring scout to test priorityRenewals sorting (stars desc, then daysRemaining asc)
    makeStaff(
      'r-renew-1',
      'Chief Scout High',
      'Chief Scout',
      { wagePw: 700, expires: '30/06/2028' },
      {
        judging_player_ability: 18,
        judging_player_potential: 18,
        adaptability: 17,
        determination: 17,
        tactical_knowledge: 17,
        analysing_data: 17,
      },
    ),
    makeStaff(
      'r-renew-2',
      'Scout Earlier Expiry',
      'Scout',
      { wagePw: 500, expires: '01/04/2028' },
      {
        judging_player_ability: 18,
        judging_player_potential: 18,
        adaptability: 17,
        determination: 17,
        tactical_knowledge: 17,
        analysing_data: 17,
      },
    ),
    // Multiple low-rated expiring staff with different wages for letExpireOrUpgrade and payrollWatch sorting
    makeStaff(
      'w-low-1',
      'Low Paid Scout',
      'Scout',
      { wagePw: 300, expires: '30/06/2028' },
      {
        judging_player_ability: 4,
        judging_player_potential: 4,
        adaptability: 4,
        determination: 4,
        analysing_data: 4,
        tactical_knowledge: 4,
      },
    ),
    makeStaff(
      'w-high-1',
      'Expensive Weak Scout',
      'Scout',
      { wagePw: 1200, expires: '30/06/2028' },
      {
        judging_player_ability: 4,
        judging_player_potential: 4,
        adaptability: 4,
        determination: 4,
        analysing_data: 4,
        tactical_knowledge: 4,
      },
    ),
    makeStaff(
      'w-tie-a',
      'Tie Wage Worse Scout',
      'Scout',
      { wagePw: 900, expires: '30/06/2028' },
      {
        judging_player_ability: 2,
        judging_player_potential: 2,
        adaptability: 2,
        determination: 2,
        analysing_data: 2,
        tactical_knowledge: 2,
      },
    ),
    makeStaff(
      'w-tie-b',
      'Tie Wage Slightly Better Scout',
      'Scout',
      { wagePw: 900, expires: '30/06/2028' },
      {
        judging_player_ability: 6,
        judging_player_potential: 6,
        adaptability: 6,
        determination: 6,
        analysing_data: 6,
        tactical_knowledge: 6,
      },
    ),
  ];

  const plan = buildStaffActionPlan(staff, '15/02/2028', 'KVV Zelzate');

  // overloadedCoaches sorted by units desc, then name asc
  assert.ok(plan.overloadedCoaches.length >= 2);
  for (let i = 1; i < plan.overloadedCoaches.length; i++) {
    const prev = plan.overloadedCoaches[i - 1];
    const curr = plan.overloadedCoaches[i];
    assert.ok(
      prev.units > curr.units ||
        (prev.units === curr.units && prev.name.localeCompare(curr.name) <= 0),
    );
  }

  // priorityRenewals sorted by stars desc, then daysRemaining asc
  assert.ok(plan.priorityRenewals.length >= 3);
  for (let i = 1; i < plan.priorityRenewals.length; i++) {
    const prev = plan.priorityRenewals[i - 1];
    const curr = plan.priorityRenewals[i];
    assert.ok(
      (prev.stars ?? 0) > (curr.stars ?? 0) ||
        ((prev.stars ?? 0) === (curr.stars ?? 0) &&
          (prev.daysRemaining ?? 999) <= (curr.daysRemaining ?? 999)),
    );
  }

  // letExpireOrUpgrade sorted by wagePw desc
  assert.equal(plan.letExpireOrUpgrade.length, 4);
  assert.equal(plan.letExpireOrUpgrade[0].member.name, 'Expensive Weak Scout');
  assert.equal(plan.letExpireOrUpgrade[3].member.name, 'Low Paid Scout');

  // payrollWatch sorted by wagePw desc, then stars asc, capped at top 3
  assert.equal(plan.payrollWatch.length, 3);
  assert.equal(plan.payrollWatch[0].member.name, 'Expensive Weak Scout');
  assert.equal(plan.payrollWatch[1].member.name, 'Tie Wage Worse Scout');
  assert.equal(plan.payrollWatch[2].member.name, 'Tie Wage Slightly Better Scout');
});
