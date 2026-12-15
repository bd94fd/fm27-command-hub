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
