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
import { makeComponentStaff } from '../../test/componentFixtures';
import type { StaffRecord } from '../../types/fm27';
import { StaffOrgChartView } from './StaffOrgChartView';

function buildOrgStaffRoster(): StaffRecord[] {
  const members: StaffRecord[] = [
    makeComponentStaff({
      id: 'board-1',
      name: 'Dirk Van Damme',
      role: 'Director of Football',
      age: 52,
      wagePw: 2500,
      expires: '30/06/2028',
    }),
    makeComponentStaff({
      id: 'coach-head',
      name: 'Wouter De Smet',
      role: 'Assistant Manager',
      age: 44,
      wagePw: 1800,
      expires: '15/09/2026',
      secondaryJob: 'Set Piece Coach',
    }),
    makeComponentStaff({
      id: 'coach-exp-now',
      name: 'Pieter Expired',
      role: 'Coach',
      age: 41,
      wagePw: 0,
      expires: '01/08/2026',
      attributes: {},
    }),
    makeComponentStaff({
      id: 'coach-nodate',
      name: 'Stijn NoDate',
      role: 'Goalkeeping Coach',
      age: 39,
      wagePw: 900,
      expires: '',
    }),
  ];

  for (let i = 1; i <= 6; i += 1) {
    members.push(
      makeComponentStaff({
        id: `coach-extra-${i}`,
        name: `Extra Coach ${i}`,
        role: i === 1 ? 'Fitness Coach' : 'Coach',
        age: 32 + i,
        wagePw: 700 + i * 50,
        expires: '30/06/2028',
      }),
    );
  }

  return members;
}

describe('R723 StaffOrgChartView interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('selects staff via PersonButton, expands/collapses long departments, and renders risk/unpriced branches', () => {
    const staff = buildOrgStaffRoster();
    const selected: StaffRecord[] = [];

    render(
      <StaffOrgChartView
        staff={staff}
        saveDate="15/08/2026"
        onSelectStaff={(member) => selected.push(member)}
      />,
    );

    assert.ok(screen.getByText('Heads in place'));
    assert.ok(screen.getByText('Coverage gaps'));
    assert.ok(screen.getAllByText(/wage did not decode|wages did not decode/i).length >= 1);
    assert.ok(screen.getByText(/2nd: Set Piece Coach/));
    assert.ok(screen.getAllByText(/No head of department in this save\./i).length >= 1);
    assert.ok(screen.getAllByText(/Nobody in this department/i).length >= 1);

    // Click department lead button
    const leadBtn = screen.getByText('Wouter De Smet').closest('button');
    assert.ok(leadBtn);
    fireEvent.click(leadBtn);
    assert.equal(selected.length, 1);
    assert.equal(selected[0]!.id, 'coach-head');

    // Expand long coaching department (> 6 members); Pieter Expired (0 stars) is initially hidden
    assert.equal(Boolean(screen.queryByText('Pieter Expired')), false);
    const expandBtn = screen.getByText(/Show \d+ more in/i).closest('button');
    assert.ok(expandBtn);
    assert.equal(expandBtn.getAttribute('aria-expanded'), 'false');
    fireEvent.click(expandBtn);
    assert.equal(expandBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByText('Show fewer'));

    // Click the newly revealed member button
    const revealedBtn = screen.getByText('Pieter Expired').closest('button');
    assert.ok(revealedBtn);
    fireEvent.click(revealedBtn);
    assert.equal(selected.length, 2);
    assert.equal(selected[1]!.id, 'coach-exp-now');

    // Collapse back
    const collapseBtn = screen.getByText('Show fewer').closest('button');
    assert.ok(collapseBtn);
    fireEvent.click(collapseBtn);
    assert.equal(Boolean(screen.queryByText('Pieter Expired')), false);
  });

  test('renders interactive missing-role buttons when onFindMissingRole is provided and passive badges when omitted', () => {
    const staff = buildOrgStaffRoster();

    // Without onFindMissingRole: passive badges (no "Find hire targets for ..." buttons)
    const passiveView = render(
      <StaffOrgChartView staff={staff} saveDate="15/08/2026" onSelectStaff={() => {}} />,
    );
    assert.equal(
      passiveView.container.querySelectorAll('button[aria-label^="Find hire targets for"]').length,
      0,
    );
    passiveView.unmount();

    // With onFindMissingRole: interactive buttons invoke handler with (role, departmentLabel)
    const calls: Array<{ role: string; department: string }> = [];
    const interactiveView = render(
      <StaffOrgChartView
        staff={staff}
        saveDate="15/08/2026"
        onSelectStaff={() => {}}
        onFindMissingRole={(role, department) => calls.push({ role, department })}
      />,
    );
    const missingRoleBtns = interactiveView.container.querySelectorAll<HTMLButtonElement>(
      'button[aria-label^="Find hire targets for"]',
    );
    assert.ok(missingRoleBtns.length > 0, 'expected interactive missing-role buttons');
    fireEvent.click(missingRoleBtns[0]!);
    assert.equal(calls.length, 1);
    assert.ok(calls[0]!.role.length > 0);
    assert.ok(calls[0]!.department.length > 0);
  });
});
