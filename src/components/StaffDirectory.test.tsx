/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { activateAndAssertFocusPreserved } from '../test/focusPreservation';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import type { StaffRecord } from '../types/fm27';
import { EMPTY_STATES, PARTIAL_IMPORT_EMPTY_STATES } from '../utils/emptyStateCopy';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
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
    resetLazyModuleFaults();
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

  test('R542: windows desktop StaffDirectory rows in DataTable with Show More / Show All, resets on search/filter/sort, and preserves table semantics', () => {
    const largeStaff: StaffRecord[] = Array.from({ length: 60 }, (_, idx) =>
      makeStaff({
        id: `staff-large-${idx + 1}`,
        name: `Backroom Staff ${String(idx + 1).padStart(2, '0')}`,
        role: idx % 2 === 0 ? 'Coach' : 'Scout',
        wagePw: 1000 + idx * 50,
      }),
    );

    render(
      <StaffDirectory
        staff={largeStaff}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );

    const region = harness.window.document.querySelector('[data-scrollable-table-region="true"]');
    assert.ok(region, 'Expected ScrollableTableRegion wrapper around desktop StaffDirectory table');
    const table = region.querySelector('table');
    assert.ok(table, 'Expected semantic <table> inside ScrollableTableRegion');
    const caption = table.querySelector('caption.sr-only');
    assert.ok(caption, 'Expected sr-only caption inside StaffDirectory table');
    const headers = Array.from(table.querySelectorAll('thead th'));
    assert.ok(headers.length >= 6);
    for (const th of headers) {
      assert.equal(th.getAttribute('scope'), 'col');
    }

    // Initially renders bounded first page (25 rows)
    assert.equal(table.querySelectorAll('tbody tr').length, 25);
    assert.ok(screen.getByText('Showing 25 of 60 staff'));

    // Click Show 25 more -> 50 rows
    fireEvent.click(screen.getByRole('button', { name: 'Show 25 more' }));
    assert.equal(table.querySelectorAll('tbody tr').length, 50);
    assert.ok(screen.getByText('Showing 50 of 60 staff'));

    // Click Show 10 more -> all 60 rows
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    assert.equal(table.querySelectorAll('tbody tr').length, 60);
    assert.equal(screen.queryByText(/Showing \d+ of 60 staff/) === null, true);

    // Changing sort resets desktop window back to 25
    fireEvent.change(screen.getByLabelText('Sort staff directory'), {
      target: { value: 'wage' },
    });
    assert.equal(table.querySelectorAll('tbody tr').length, 25);

    // Clicking Show all (60) reveals all 60 rows
    fireEvent.click(screen.getByRole('button', { name: 'Show all (60)' }));
    assert.equal(table.querySelectorAll('tbody tr').length, 60);

    // Changing department filter resets window back to 25 (30 coaches -> shows 25 of 30)
    fireEvent.click(screen.getByRole('button', { name: /Coaching \(30\)/i }));
    assert.equal(table.querySelectorAll('tbody tr').length, 25);
    assert.ok(screen.getByText('Showing 25 of 30 staff'));

    // Changing search resets window cleanly
    fireEvent.change(screen.getByLabelText('Filter staff name or role'), {
      target: { value: 'Backroom Staff 01' },
    });
    assert.equal(table.querySelectorAll('tbody tr').length, 1);
  });

  test('R671: syncs externalViewRequest across Staff views and notifies onViewChange on sub-tab click', () => {
    const viewChanges: string[] = [];
    const { rerender } = render(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
        externalViewRequest={{ view: 'chart', requestId: 1 }}
        onViewChange={(view) => viewChanges.push(view)}
      />,
    );

    const chartTab = screen.getByRole('tab', { name: /Org Chart/i });
    assert.equal(chartTab.getAttribute('aria-selected'), 'true');

    const matrixTab = screen.getByRole('tab', { name: /Training & Dept Matrix/i });
    fireEvent.click(matrixTab);
    assert.equal(matrixTab.getAttribute('aria-selected'), 'true');
    assert.deepEqual(viewChanges, ['matrix']);

    rerender(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
        externalViewRequest={{ view: 'targets', requestId: 2 }}
        onViewChange={(view) => viewChanges.push(view)}
      />,
    );
    const targetsTab = screen.getByRole('tab', { name: /Hire Targets/i });
    assert.equal(targetsTab.getAttribute('aria-selected'), 'true');
  });

  test('R695: remounting StaffDirectory with a new key resets search, department filter, and sort state', () => {
    const { rerender } = render(
      <StaffDirectory
        key={0}
        staff={SAMPLE_STAFF}
        clubName="Club Alpha"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );

    const searchInput = screen.getByLabelText('Filter staff name or role') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'Elena' } });
    assert.equal(searchInput.value, 'Elena');
    assert.equal(screen.queryByText('Graham Bell'), null);
    assert.ok(screen.getByText('Elena Costa'));

    const sortSelect = screen.getByLabelText('Sort staff directory') as HTMLSelectElement;
    fireEvent.change(sortSelect, { target: { value: 'wage' } });
    assert.equal(sortSelect.value, 'wage');

    // Remount with incremented key (matching AppMainContent key={snapshotResetNonce})
    rerender(
      <StaffDirectory
        key={1}
        staff={SAMPLE_STAFF}
        clubName="Club Beta"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );

    const resetSearch = screen.getByLabelText('Filter staff name or role') as HTMLInputElement;
    const resetSort = screen.getByLabelText('Sort staff directory') as HTMLSelectElement;
    assert.equal(resetSearch.value, '');
    assert.notEqual(resetSort.value, 'wage');
    assert.ok(screen.getByText('Graham Bell'));
    assert.ok(screen.getByText('Elena Costa'));
  });

  test('R696: renders FilteredEmptyState with removable active badges and Reset Filters in StaffDirectory', () => {
    render(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );

    fireEvent.change(screen.getByLabelText('Filter staff name or role'), {
      target: { value: 'NoSuchCoach' },
    });

    assert.ok(screen.getByTestId('filtered-empty-state'));
    assert.ok(screen.getByRole('button', { name: /Remove Search: "NoSuchCoach" filter/i }));

    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }));
    assert.equal(screen.queryByTestId('filtered-empty-state'), null);
    assert.ok(screen.getByText('Graham Bell'));
  });

  test('R713: emits staff_view_changed once per switch and on externalViewRequest mount/update under React StrictMode', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r713_staff_strictmode_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      // 1. Default mount stays silent; manual switch fires once under StrictMode; repeat click is a no-op
      const first = render(
        <StrictMode>
          <StaffDirectory
            staff={SAMPLE_STAFF}
            clubName="FC Northbridge"
            saveDate="14/03/2027"
            onSelectStaff={() => {}}
          />
        </StrictMode>,
      );
      assert.equal(captured.length, 0);

      fireEvent.click(screen.getByRole('tab', { name: /Org Chart/i }));
      fireEvent.click(screen.getByRole('tab', { name: /Org Chart/i }));
      assert.deepEqual(captured, [
        { event: 'staff_view_changed', properties: { app_version: '1.0.0', view: 'chart' } },
      ]);
      first.unmount();

      // 2. Explicit externalViewRequest mount and subsequent update each emit once under StrictMode
      const { rerender } = render(
        <StrictMode>
          <StaffDirectory
            staff={SAMPLE_STAFF}
            clubName="FC Northbridge"
            saveDate="14/03/2027"
            onSelectStaff={() => {}}
            externalViewRequest={{ view: 'matrix', requestId: 1 }}
          />
        </StrictMode>,
      );
      assert.deepEqual(captured, [
        { event: 'staff_view_changed', properties: { app_version: '1.0.0', view: 'chart' } },
        { event: 'staff_view_changed', properties: { app_version: '1.0.0', view: 'matrix' } },
      ]);

      rerender(
        <StrictMode>
          <StaffDirectory
            staff={SAMPLE_STAFF}
            clubName="FC Northbridge"
            saveDate="14/03/2027"
            onSelectStaff={() => {}}
            externalViewRequest={{ view: 'targets', requestId: 2 }}
          />
        </StrictMode>,
      );
      assert.deepEqual(captured, [
        { event: 'staff_view_changed', properties: { app_version: '1.0.0', view: 'chart' } },
        { event: 'staff_view_changed', properties: { app_version: '1.0.0', view: 'matrix' } },
        { event: 'staff_view_changed', properties: { app_version: '1.0.0', view: 'targets' } },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  for (const subview of [
    { key: 'JobMarketPanel', view: 'jobs' as const, scopeLabel: 'Career Job Market' },
    { key: 'HireTargetsPanel', view: 'targets' as const, scopeLabel: 'Hire Targets' },
  ]) {
    test(`R888: ${subview.key} chunk rejection triggers ${subview.scopeLabel} LazyBoundary and recovers on Reload View`, async () => {
      const origError = console.error;
      console.error = () => {};
      try {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: subview.key,
          error: new Error(`Simulated ${subview.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        render(
          <StaffDirectory
            staff={SAMPLE_STAFF}
            clubName="FC Northbridge"
            saveDate="14/03/2027"
            onSelectStaff={() => {}}
            externalViewRequest={{ view: subview.view, requestId: 1 }}
          />,
        );

        const fallbackPattern = new RegExp(
          `${subview.scopeLabel} encountered an unexpected data issue`,
          'i',
        );
        await waitFor(() => {
          assert.ok(screen.getByText(fallbackPattern));
        });

        clearFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(() => {
          assert.equal(screen.queryByText(fallbackPattern), null);
          assert.equal(screen.queryByRole('button', { name: 'Reload View' }), null);
        });
      } finally {
        console.error = origError;
        resetLazyModuleFaults();
      }
    });
  }

  test('syncs Open Market Vacancies Show/Hide, shows +N more beyond 12, and switches to Job Market', async () => {
    const vacancies = Array.from({ length: 15 }, (_, idx) => ({
      role: 'Manager',
      club: `Club ${idx + 1}`,
      verifiedOpenManager: true,
    }));
    const viewChanges: string[] = [];

    render(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        jobVacancies={vacancies}
        onSelectStaff={() => {}}
        onViewChange={(view) => viewChanges.push(view)}
      />,
    );

    const summaryText = screen.getByText(/Open Market Vacancies \(15\)/);
    const summaryEl = summaryText.closest('summary');
    assert.ok(summaryEl, 'expected summary element');
    assert.match(summaryEl.textContent || '', /Show/);

    fireEvent.click(summaryEl);
    assert.match(summaryEl.textContent || '', /Hide/);
    assert.ok(screen.getByText('+3 more'));

    fireEvent.click(screen.getByRole('button', { name: 'Open Job Market' }));
    assert.equal(viewChanges.at(-1), 'jobs');
  });

  test('Org Chart missing roles and Training Matrix lead/upgrade actions wire to Hire Targets and StaffDetailModal', async () => {
    const selected: StaffRecord[] = [];
    const viewChanges: string[] = [];

    render(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={(member) => selected.push(member)}
        onViewChange={(view) => viewChanges.push(view)}
      />,
    );

    // Switch to Matrix -> click lead name to open StaffDetailModal, then click Find Upgrade -> switches to targets
    fireEvent.click(screen.getByRole('tab', { name: /Training & Dept Matrix/i }));
    const leadButtons = screen.getAllByRole('button', { name: SAMPLE_STAFF[0]!.name });
    assert.ok(leadButtons.length > 0, 'expected clickable matrix lead button');
    fireEvent.click(leadButtons[0]!);
    assert.equal(selected.length, 1);
    assert.equal(selected[0]!.id, SAMPLE_STAFF[0]!.id);

    const upgradeBtns = screen.getAllByRole('button', { name: /^Find Upgrade for /i });
    assert.ok(upgradeBtns.length > 0, 'expected matrix Find Upgrade buttons');
    fireEvent.click(upgradeBtns[0]!);
    assert.equal(viewChanges.at(-1), 'targets');

    // Switch to Org Chart -> click a missing role button -> switches to targets
    fireEvent.click(screen.getByRole('tab', { name: /Org Chart/i }));
    const missingBtns = screen.getAllByRole('button', { name: /^Find hire targets for/i });
    assert.ok(missingBtns.length > 0, 'expected interactive missing-role buttons in Org Chart');
    fireEvent.click(missingBtns[0]!);
    assert.equal(viewChanges.at(-1), 'targets');
  });

  test('emits privacy-safe staff_audit_action_clicked across Action Plan, Training Matrix, Org Chart, and Directory Vacancies', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_staff_audit_actions_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      const vacancies = [
        {
          role: 'Manager',
          club: 'Secret Rival Club',
          verifiedOpenManager: true,
        },
      ];
      // Single coach with weak attributes guarantees Action Plan missing roles, overloaded/matrix CTA, and weakest unit CTA
      const thinStaff: StaffRecord[] = [
        makeStaff({
          id: 'staff-thin-1',
          name: 'Secret Coach Name',
          role: 'Coach',
          attributes: {
            attacking: 8,
            defending: 8,
            fitness: 8,
            goalkeeping: 5,
            mental: 8,
            possession: 8,
            set_pieces: 8,
            tactical: 8,
            technical: 8,
            working_with_youngsters: 8,
            adaptability: 8,
            authority: 8,
            determination: 8,
            judging_player_ability: 8,
            judging_player_potential: 8,
            judging_staff_ability: 8,
            man_management: 8,
            motivating: 8,
            negotiating: 8,
            physiotherapy: 6,
            sports_science: 6,
            tactical_knowledge: 8,
            analysing_data: 6,
          },
        }),
      ];

      render(
        <StaffDirectory
          staff={thinStaff}
          clubName="Secret Managed Club"
          saveDate="14/03/2027"
          jobVacancies={vacancies}
          onSelectStaff={() => {}}
        />,
      );

      // 1. Directory Open Job Market button
      const summaryEl = screen.getByText(/Open Market Vacancies \(1\)/).closest('summary');
      assert.ok(summaryEl);
      fireEvent.click(summaryEl);
      fireEvent.click(screen.getByRole('button', { name: 'Open Job Market' }));

      // Return to directory to interact with Action Plan
      fireEvent.click(screen.getByRole('tab', { name: /^Directory$/i }));

      // 2. Action Plan: expand details, then trigger Open Matrix, Find Missing Role, Find Unit Upgrade
      const expandActionPlanBtns = screen.getAllByRole('button', {
        name: 'Show action plan details',
      });
      assert.ok(expandActionPlanBtns.length > 0, 'Expected Action Plan expand button');
      fireEvent.click(expandActionPlanBtns[0]!);

      const openMatrixBtns = screen.getAllByRole('button', { name: 'Open Matrix' });
      assert.ok(openMatrixBtns.length > 0, 'Expected Action Plan Open Matrix button');
      fireEvent.click(openMatrixBtns[0]!);

      fireEvent.click(screen.getByRole('tab', { name: /^Directory$/i }));
      const actionPlanMissingBtns = screen.getAllByRole('button', {
        name: /^Find hire targets for /i,
      });
      assert.ok(actionPlanMissingBtns.length > 0, 'Expected Action Plan missing-role CTA');
      fireEvent.click(actionPlanMissingBtns[0]!);

      // Return to directory for Action Plan weakest-unit upgrade CTA
      fireEvent.click(screen.getByRole('tab', { name: /^Directory$/i }));
      const actionPlanUpgradeBtns = screen.getAllByRole('button', {
        name: /^Find hire targets to upgrade /i,
      });
      assert.ok(actionPlanUpgradeBtns.length > 0, 'Expected Action Plan weakest-unit CTA');
      fireEvent.click(actionPlanUpgradeBtns[0]!);

      // 3. Training Matrix: Find Upgrade
      fireEvent.click(screen.getByRole('tab', { name: /Training & Dept Matrix/i }));
      const matrixUpgradeBtns = screen.getAllByRole('button', { name: /^Find Upgrade for /i });
      assert.ok(matrixUpgradeBtns.length > 0);
      fireEvent.click(matrixUpgradeBtns[0]!);

      // 4. Org Chart: Find Missing Role
      fireEvent.click(screen.getByRole('tab', { name: /Org Chart/i }));
      const orgPanel = screen.getByRole('tabpanel');
      const orgMissingBtns = Array.from(
        orgPanel.querySelectorAll('button[aria-label^="Find hire targets for"]'),
      );
      assert.ok(orgMissingBtns.length > 0);
      fireEvent.click(orgMissingBtns[0] as HTMLElement);

      const auditEvents = captured
        .filter((e) => e.event === 'staff_audit_action_clicked')
        .map((e) => e.properties);

      assert.ok(
        auditEvents.some(
          (p) =>
            p?.surface === 'directory_vacancies' &&
            p?.action === 'open_job_market' &&
            p?.target_view === 'jobs',
        ),
        'Expected directory_vacancies open_job_market event',
      );
      assert.ok(
        auditEvents.some(
          (p) =>
            p?.surface === 'action_plan' &&
            p?.action === 'open_matrix' &&
            p?.target_view === 'matrix',
        ),
        'Expected action_plan open_matrix event',
      );
      assert.ok(
        auditEvents.some(
          (p) =>
            p?.surface === 'action_plan' &&
            p?.action === 'find_missing_role' &&
            p?.target_view === 'targets',
        ),
        'Expected action_plan find_missing_role event',
      );
      assert.ok(
        auditEvents.some(
          (p) =>
            p?.surface === 'action_plan' &&
            p?.action === 'find_unit_upgrade' &&
            p?.target_view === 'targets',
        ),
        'Expected action_plan find_unit_upgrade event',
      );
      assert.ok(
        auditEvents.some(
          (p) =>
            p?.surface === 'training_matrix' &&
            p?.action === 'find_unit_upgrade' &&
            p?.target_view === 'targets',
        ),
        'Expected training_matrix find_unit_upgrade event',
      );
      assert.ok(
        auditEvents.some(
          (p) =>
            p?.surface === 'org_chart' &&
            p?.action === 'find_missing_role' &&
            p?.target_view === 'targets',
        ),
        'Expected org_chart find_missing_role event',
      );

      // Privacy check: zero staff/club/role strings in captured payloads
      const serialized = JSON.stringify(captured);
      assert.equal(serialized.includes('Secret Coach Name'), false);
      assert.equal(serialized.includes('Secret Managed Club'), false);
      assert.equal(serialized.includes('Secret Rival Club'), false);
    } finally {
      resetTelemetryStateForTests();
    }
  });

  test('applies mobile reflow classes to Open Market Vacancies summary and Training & Department Matrix cards', () => {
    const vacancies = [
      {
        role: 'Manager',
        club: 'Borussia Monchengladbach',
        verifiedOpenManager: true,
      },
    ];

    render(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        jobVacancies={vacancies}
        onSelectStaff={() => {}}
      />,
    );

    // 1. Open Market Vacancies <summary> wraps cleanly on mobile
    const summaryEl = screen.getByText(/Open Market Vacancies \(1\)/).closest('summary');
    assert.ok(summaryEl, 'expected Open Market Vacancies summary');
    assert.match(summaryEl.className, /\bflex-wrap\b/);
    assert.match(summaryEl.className, /\bmin-w-0\b/);

    const labelSpan = summaryEl.firstElementChild;
    assert.ok(labelSpan, 'expected summary label span');
    assert.match(labelSpan.className, /\bflex-wrap\b/);
    assert.match(labelSpan.className, /\bmin-w-0\b/);
    assert.match(labelSpan.className, /\bflex-1\b/);

    const toggleSpan = screen.getByText('Show');
    assert.match(toggleSpan.className, /\bshrink-0\b/);

    // 2. Training & Department Matrix uses single-column mobile grid and wraps card controls
    fireEvent.click(screen.getByRole('tab', { name: /Training & Dept Matrix/i }));

    const leadButtons = screen.getAllByRole('button', { name: SAMPLE_STAFF[0]!.name });
    assert.ok(leadButtons.length > 0, 'expected matrix lead button');
    const leadBtn = leadButtons[0]!;
    assert.match(leadBtn.className, /\bmin-h-11\b/);
    assert.match(leadBtn.className, /\bdesktop-shell:min-h-9\b/);
    assert.match(leadBtn.className, /\bmax-w-full\b/);
    assert.match(leadBtn.className, /\bwhitespace-normal\b/);
    assert.match(leadBtn.className, /\bbreak-words\b/);

    const card = leadBtn.closest('div.rounded-xl');
    assert.ok(card, 'expected matrix unit card');
    const matrixGrid = card.parentElement;
    assert.ok(matrixGrid, 'expected matrix grid container');
    assert.match(matrixGrid.className, /\bgrid-cols-1\b/);
    assert.match(matrixGrid.className, /\bsm:grid-cols-2\b/);
    assert.match(matrixGrid.className, /\blg:grid-cols-3\b/);
    assert.match(matrixGrid.className, /\bxl:grid-cols-4\b/);

    // Matrix card header row wraps with min-w-0
    const cardHeader = card.querySelector('div.flex.flex-wrap.items-start.justify-between');
    assert.ok(cardHeader, 'expected wrapping matrix card header row');
    assert.match(cardHeader.className, /\bmin-w-0\b/);

    // Workload StatusBadge omits shrink-0 so long workload labels can wrap
    const workloadBadge = Array.from(card.querySelectorAll('span.inline-flex')).find((el) =>
      /(Light|Average|Heavy \/ Overloaded)/.test((el as HTMLElement).textContent || ''),
    ) as HTMLElement | undefined;
    assert.ok(workloadBadge, 'expected workload StatusBadge in matrix card');
    assert.doesNotMatch(workloadBadge.className, /\bshrink-0\b/);
    assert.match(workloadBadge.className, /\bwhitespace-normal\b/);

    // Find Upgrade button wraps cleanly and preserves touch target floor
    const upgradeBtns = screen.getAllByRole('button', { name: /^Find Upgrade for /i });
    assert.ok(upgradeBtns.length > 0, 'expected Find Upgrade button');
    const upgradeBtn = upgradeBtns[0]!;
    assert.match(upgradeBtn.className, /\bmin-h-11\b/);
    assert.match(upgradeBtn.className, /\bdesktop-shell:min-h-9\b/);
    assert.match(upgradeBtn.className, /\bflex-wrap\b/);
    assert.match(upgradeBtn.className, /\bmin-w-0\b/);
    assert.match(upgradeBtn.className, /\btext-center\b/);
  });

  test('WCAG 2.2 SC 2.4.3: FilteredEmptyState controls and mobile/desktop pagination preserve keyboard focus', () => {
    const makeLargeStaff = (count: number): StaffRecord[] =>
      Array.from({ length: count }, (_, idx) =>
        makeStaff({
          id: `focus-staff-${idx + 1}`,
          name: `Staff Member ${String(idx + 1).padStart(2, '0')}`,
          role: 'Coach',
          wagePw: 1000 + idx * 50,
          expires: '30/06/2029',
        }),
      );

    // 1. FilteredEmptyState badge removal and Reset filters move focus to search input
    const emptyFilterRender = render(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );
    const searchInput = screen.getByLabelText('Filter staff name or role') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-match' } });

    const removeSearchBadge = screen.getByRole('button', {
      name: /Remove Search: "zzzz-no-match"/i,
    });
    activateAndAssertFocusPreserved(removeSearchBadge, {
      label: 'FilteredEmptyState search badge removal',
      expectTarget: (active) => active === searchInput,
      expectedDescription: 'StaffDirectory search input',
    });

    fireEvent.click(screen.getByRole('button', { name: /^Medical/i }));
    const removeDeptBadge = screen.getByRole('button', { name: /Remove Filter: Medical/i });
    activateAndAssertFocusPreserved(removeDeptBadge, {
      label: 'FilteredEmptyState department filter badge removal',
      expectTarget: (active) => active === searchInput,
      expectedDescription: 'StaffDirectory search input',
    });

    fireEvent.change(searchInput, { target: { value: 'zzzz-no-match' } });
    const resetFiltersBtn = screen.getByRole('button', { name: /Reset filters/i });
    activateAndAssertFocusPreserved(resetFiltersBtn, {
      label: 'FilteredEmptyState Reset filters',
      expectTarget: (active) => active === searchInput,
      expectedDescription: 'StaffDirectory search input',
    });
    emptyFilterRender.unmount();

    // 2. Desktop pagination: Show more (final page) and Show All focus first newly revealed row
    const desktop30Render = render(
      <StaffDirectory
        staff={makeLargeStaff(30)}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );
    const getDesktopRows = () =>
      Array.from(screen.getByRole('table').querySelectorAll('tbody tr')) as HTMLTableRowElement[];

    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show 5 more' }), {
      label: 'desktop final Show more in StaffDirectory',
      expectTarget: (active) => active === getDesktopRows()[25],
      expectedDescription: 'first newly revealed desktop staff row (row 26)',
    });
    assert.equal(screen.queryByRole('button', { name: /Show .* more/i }), null);
    desktop30Render.unmount();

    const desktop60Render = render(
      <StaffDirectory
        staff={makeLargeStaff(60)}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show all (60)' }), {
      label: 'desktop Show all in StaffDirectory',
      expectTarget: (active) => active === getDesktopRows()[25],
      expectedDescription: 'first newly revealed desktop staff row (row 26)',
    });
    assert.equal(screen.queryByRole('button', { name: /Show all/i }), null);
    desktop60Render.unmount();

    // 3. Mobile pagination: Show more (final page) and Show all focus first newly revealed mobile card button
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });
    harness.window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof harness.window.matchMedia;

    const mobile12Render = render(
      <StaffDirectory
        staff={makeLargeStaff(12)}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );
    const getMobileStaffCardButtons = () =>
      Array.from(harness.window.document.querySelectorAll('button')).filter((btn) =>
        /Staff Member \d+/.test(btn.textContent ?? ''),
      );

    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show 4 more' }), {
      label: 'mobile final Show more in StaffDirectory',
      expectTarget: (active) => active === getMobileStaffCardButtons()[8],
      expectedDescription: 'first newly revealed mobile staff card button (card 9)',
    });
    assert.equal(screen.queryByRole('button', { name: /Show .* more/i }), null);
    mobile12Render.unmount();

    render(
      <StaffDirectory
        staff={makeLargeStaff(20)}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        onSelectStaff={() => {}}
      />,
    );
    activateAndAssertFocusPreserved(screen.getByRole('button', { name: 'Show all (20)' }), {
      label: 'mobile Show all in StaffDirectory',
      expectTarget: (active) => active === getMobileStaffCardButtons()[8],
      expectedDescription: 'first newly revealed mobile staff card button (card 9)',
    });
    assert.equal(screen.queryByRole('button', { name: /Show all/i }), null);
  });

  test('R976: forwards isDemoMode to HireTargetsPanel and JobMarketPanel with Import .fm Save CTAs', async () => {
    let importClicks = 0;
    let fullSyncClicks = 0;
    render(
      <StaffDirectory
        staff={SAMPLE_STAFF}
        clubName="FC Northbridge"
        saveDate="14/03/2027"
        isDemoMode={true}
        jobVacancies={[]}
        staffMarket={[]}
        onSelectStaff={() => {}}
        onRequestImport={() => {
          importClicks += 1;
        }}
        onRequestFullSync={() => {
          fullSyncClicks += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Hire Targets/i }));
    await screen.findByTestId('hire-targets-demo-notice', undefined, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Import .fm Save' }));
    assert.equal(importClicks, 1);
    assert.equal(fullSyncClicks, 0);

    fireEvent.click(screen.getByRole('tab', { name: /Job Market/i }));
    await screen.findByTestId('job-market-demo-notice', undefined, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Import .fm Save' }));
    assert.equal(importClicks, 2);
    assert.equal(fullSyncClicks, 0);
  });
});
