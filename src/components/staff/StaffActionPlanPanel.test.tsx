/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { StaffRecord } from '../../types/fm27';
import type { StaffActionPlan } from '../../utils/staffActionPlan';
import { StaffActionPlanPanel } from './StaffActionPlanPanel';

function makeStaff(id: string, name: string, role: string): StaffRecord {
  return {
    id,
    name,
    role,
    club: 'KVV Zelzate',
    department: 'Coaching',
    age: 42,
    wagePw: 1800,
    expires: '30/06/2027',
    nation: 'Belgium',
    attributes: {},
  } as StaffRecord;
}

function makePlan(overrides: Partial<StaffActionPlan> = {}): StaffActionPlan {
  const renewCoach = makeStaff('s1', 'Jan De Vries', 'First Team Coach');
  const upgradeCoach = makeStaff('s2', 'Pieter Claes', 'Goalkeeping Coach');
  const payrollCoach = makeStaff('s3', 'Dirk Maes', 'Fitness Coach');

  return {
    totalActionCount: 6,
    headlineVerdict: 'Two key roles are vacant and one coach is overloaded.',
    analystPrompt: 'Audit backroom coaching gaps and renewal priorities.',
    missingRoles: [
      { role: 'Set Piece Coach', department: 'Coaching' },
      { role: 'Chief Scout', department: 'Recruitment' },
    ],
    overloadedCoaches: [{ name: 'Jan De Vries', role: 'First Team Coach', units: 4 }],
    weakestUnits: [{ key: 'defending_tactical', label: 'Defending Tactical', stars: 2.5 }],
    priorityRenewals: [{ member: renewCoach, stars: 4.0, daysLeft: 120 }],
    letExpireOrUpgrade: [{ member: upgradeCoach, stars: 2.0, daysLeft: 90 }],
    payrollWatch: [{ member: payrollCoach, wagePw: 3500, stars: 2.0 }],
    ...overrides,
  } as StaffActionPlan;
}

describe('StaffActionPlanPanel expand, collapse, and action callbacks', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('expands all action cards and invokes analyst, missing-role, unit-upgrade, matrix, and staff callbacks', () => {
    const plan = makePlan();
    const selectedStaff: string[] = [];
    let matrixOpened = 0;
    const missingRoleCalls: Array<[string, string]> = [];
    const unitUpgradeCalls: Array<[string, string]> = [];
    const analystPrompts: string[] = [];

    render(
      <StaffActionPlanPanel
        plan={plan}
        onSelectStaff={(m) => selectedStaff.push(m.id)}
        onOpenMatrix={() => {
          matrixOpened += 1;
        }}
        onFindMissingRole={(role, dept) => missingRoleCalls.push([role, dept])}
        onFindUnitUpgrade={(key, label) => unitUpgradeCalls.push([key, label])}
        onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        leadingSummary={<div>Inline summary strip</div>}
      />,
    );

    assert.ok(screen.getByText('Inline summary strip'));
    assert.ok(screen.getByText('6'));

    // Ask Analyst works while collapsed
    fireEvent.click(screen.getByRole('button', { name: /Ask Analyst/i }));
    assert.deepEqual(analystPrompts, [plan.analystPrompt]);

    // Expand details
    const toggleBtn = screen.getByRole('button', { name: 'Show action plan details' });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(toggleBtn);
    assert.equal(
      screen
        .getByRole('button', { name: 'Hide action plan details' })
        .getAttribute('aria-expanded'),
      'true',
    );
    assert.ok(screen.getByText(plan.headlineVerdict));

    // Click Missing Role button
    fireEvent.click(
      screen.getByRole('button', { name: 'Find hire targets for Set Piece Coach (Coaching)' }),
    );
    assert.deepEqual(missingRoleCalls, [['Set Piece Coach', 'Coaching']]);

    // Click Open Matrix and Weakest Unit button
    fireEvent.click(screen.getByRole('button', { name: 'Open Matrix' }));
    assert.equal(matrixOpened, 1);
    fireEvent.click(
      screen.getByRole('button', { name: 'Find hire targets to upgrade Defending Tactical' }),
    );
    assert.deepEqual(unitUpgradeCalls, [['defending_tactical', 'Defending Tactical']]);

    // Click Renew, Upgrade, and Payroll Watch staff buttons
    fireEvent.click(screen.getByRole('button', { name: /Jan De Vries/ }));
    fireEvent.click(screen.getByRole('button', { name: /Pieter Claes/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dirk Maes/ }));
    assert.deepEqual(selectedStaff, ['s1', 's2', 's3']);

    // Collapse details
    fireEvent.click(screen.getByRole('button', { name: 'Hide action plan details' }));
    assert.equal(screen.queryByText(plan.headlineVerdict), null);
  });

  test('renders static badges when optional hire callbacks are omitted and hides toggle when plan is empty', () => {
    const { rerender } = render(
      <StaffActionPlanPanel plan={makePlan()} onSelectStaff={() => {}} onOpenMatrix={() => {}} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Show action plan details' }));
    assert.ok(screen.getByText('Set Piece Coach'));
    assert.equal(
      screen.queryByRole('button', { name: 'Find hire targets for Set Piece Coach (Coaching)' }),
      null,
    );

    rerender(
      <StaffActionPlanPanel
        plan={makePlan({
          totalActionCount: 0,
          missingRoles: [],
          overloadedCoaches: [],
          weakestUnits: [],
          priorityRenewals: [],
          letExpireOrUpgrade: [],
          payrollWatch: [],
        })}
        onSelectStaff={() => {}}
        onOpenMatrix={() => {}}
      />,
    );
    assert.equal(screen.queryByRole('button', { name: /action plan details/i }), null);
  });
});
