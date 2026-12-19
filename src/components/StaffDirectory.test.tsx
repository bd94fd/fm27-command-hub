/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import type { StaffRecord } from '../types/fm27';
import { EMPTY_STATES, PARTIAL_IMPORT_EMPTY_STATES } from '../utils/emptyStateCopy';
import { AppErrorBoundary } from './AppErrorBoundary';
import { StaffDirectory } from './StaffDirectory';

function makeStaff(overrides: Partial<StaffRecord> & { id: string; name: string }): StaffRecord {
  return {
    role: 'Coach',
    age: 40,
    nation: 'ENG',
    club: 'FC Northbridge',
    wagePw: 1200,
    expires: '30/06/2028',
    attributes: {
      attacking: 13,
      defending: 12,
      fitness: 12,
      goalkeeping: 7,
      mental: 13,
      possession: 12,
      set_pieces: 11,
      tactical: 13,
      technical: 13,
      working_with_youngsters: 12,
      adaptability: 11,
      authority: 12,
      determination: 13,
      judging_player_ability: 12,
      judging_player_potential: 12,
      judging_staff_ability: 11,
      man_management: 13,
      motivating: 13,
      negotiating: 10,
      physiotherapy: 8,
      sports_science: 9,
      tactical_knowledge: 13,
      analysing_data: 10,
    },
    ...overrides,
  };
}

const SAMPLE_STAFF: StaffRecord[] = [
  makeStaff({
    id: 'staff-1',
    name: 'Graham Bell',
    role: 'Assistant Manager',
    wagePw: 2400,
    expires: '30/06/2027',
  }),
  makeStaff({
    id: 'staff-2',
    name: 'Elena Costa',
    role: 'Chief Scout',
    wagePw: 1800,
    expires: '30/06/2029',
  }),
];

describe('StaffDirectory hook stability and state transition tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('R477: transitions cleanly from empty staff to loaded staff and back to empty without Rules of Hooks errors', () => {
    const { rerender } = render(
      <AppErrorBoundary scopeLabel="Staff Directory" headingLevel={1}>
        <StaffDirectory staff={[]} clubName="--" saveDate="14/03/2027" onSelectStaff={() => {}} />
      </AppErrorBoundary>,
    );

    assert.equal(screen.queryByRole('alert'), null);
    assert.ok(screen.getByText(EMPTY_STATES.staff.title));
    assert.equal(screen.queryByText('Total Staff'), null);
    assert.equal(screen.queryByText('Weekly Staff Payroll'), null);
    assert.equal(screen.queryByText('Expiring Soon'), null);
    assert.equal(screen.queryByText('Avg Staff Rating'), null);
    assert.ok(harness.window.document.querySelector('[data-view-shell="workspace"]'));

    // Loading a save on the Staff tab must not throw a React hook-count error
    rerender(
      <AppErrorBoundary scopeLabel="Staff Directory" headingLevel={1}>
        <StaffDirectory
          staff={SAMPLE_STAFF}
          clubName="FC Northbridge"
          saveDate="14/03/2027"
          onSelectStaff={() => {}}
        />
      </AppErrorBoundary>,
    );

    assert.equal(screen.queryByRole('alert'), null);
    assert.ok(screen.getByText('Graham Bell'));
    assert.ok(screen.getByText('Elena Costa'));
    assert.equal(screen.queryByText(EMPTY_STATES.staff.title), null);

    // Clearing the save back to an empty staff array must also render cleanly
    rerender(
      <AppErrorBoundary scopeLabel="Staff Directory" headingLevel={1}>
        <StaffDirectory staff={[]} clubName="--" saveDate="14/03/2027" onSelectStaff={() => {}} />
      </AppErrorBoundary>,
    );

    assert.equal(screen.queryByRole('alert'), null);
    assert.ok(screen.getByText(EMPTY_STATES.staff.title));
  });

  test('R477: handles undefined saveDate and squad_view partial importCoverage across empty-to-loaded transitions', () => {
    const { rerender } = render(
      <AppErrorBoundary scopeLabel="Staff Directory" headingLevel={1}>
        <StaffDirectory
          staff={[]}
          importCoverage="squad_view"
          clubName="FC Northbridge"
          saveDate={undefined}
          onSelectStaff={() => {}}
        />
      </AppErrorBoundary>,
    );

    assert.equal(screen.queryByRole('alert'), null);
    assert.ok(screen.getByText(PARTIAL_IMPORT_EMPTY_STATES.staff.title));

    rerender(
      <AppErrorBoundary scopeLabel="Staff Directory" headingLevel={1}>
        <StaffDirectory
          staff={SAMPLE_STAFF}
          importCoverage="full_save"
          clubName="FC Northbridge"
          saveDate={undefined}
          onSelectStaff={() => {}}
        />
      </AppErrorBoundary>,
    );

    assert.equal(screen.queryByRole('alert'), null);
    assert.ok(screen.getByText('Graham Bell'));
    assert.ok(screen.getByText('Elena Costa'));
  });

  test('R538: applies tabular-nums to Dept Role Rating table cells', () => {
    render(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );

    const table = harness.window.document.querySelector('table');
    assert.ok(table, 'Expected staff directory desktop table');
    const firstRowCells = table.querySelectorAll('tbody tr:first-child td');
    assert.ok(firstRowCells.length >= 4);
    assert.match(firstRowCells[3].className, /\btabular-nums\b/);
  });
});
