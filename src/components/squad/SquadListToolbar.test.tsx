/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import type { PlayerRecord } from '../../types/fm27';
import type {
  SquadSortKey,
  SquadUnitFilter,
  SquadViewPresetId,
} from '../../utils/squadViewHelpers';
import type { ListDisplayMode } from './squadTableConfig';
import { SquadListToolbar } from './SquadListToolbar';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 9,
    name: 'Alex Morgan',
    age: 24,
    position: 'ST (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 25000,
    expires: '30/06/2029',
    nation: 'England',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.2,
    apps: '20',
    minutes: 1700,
    goals: 11,
    assists: 4,
    xG: 9.5,
    xGPer90: 0.5,
    xA: 3.2,
    xAPer90: 0.17,
    drbPer90: 1.8,
    prPassesPer90: 2.4,
    hdrPct: 55,
    intPer90: 0.4,
    tckPct: 60,
    attributes: {},
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

describe('SquadListToolbar interactive controls', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('exercises search, clear search, display mode, sort, direction, drawers, CSV export, and presets', () => {
    let searchValue = 'Alex';
    let displayMode: ListDisplayMode = 'table';
    let manuallySet = false;
    let sortBy: SquadSortKey = 'position';
    let sortDir: 'asc' | 'desc' = 'asc';
    let filtersOpen = false;
    let columnsOpen = false;
    let presetId: SquadViewPresetId = 'overview';
    let unitFilter: SquadUnitFilter = 'FIRST_TEAM';
    let exportCalls = 0;

    const { rerender } = render(
      <SquadListToolbar
        youthReservesCount={4}
        firstTeamCount={18}
        players={[makePlayer()]}
        squadUnitFilter={unitFilter}
        setSquadUnitFilter={(next) => {
          unitFilter = typeof next === 'function' ? next(unitFilter) : next;
        }}
        activePresetId={presetId}
        setActivePresetId={(next) => {
          presetId = typeof next === 'function' ? next(presetId) : next;
        }}
        search={searchValue}
        setSearch={(next) => {
          searchValue = typeof next === 'function' ? next(searchValue) : next;
        }}
        sortBy={sortBy}
        sortDir={sortDir}
        setSortDir={(next) => {
          sortDir = typeof next === 'function' ? next(sortDir) : next;
        }}
        handleSortSelect={(nextKey) => {
          sortBy = nextKey;
        }}
        filtersOpen={filtersOpen}
        setFiltersOpen={(next) => {
          filtersOpen = typeof next === 'function' ? next(filtersOpen) : next;
        }}
        columnsOpen={columnsOpen}
        setColumnsOpen={(next) => {
          columnsOpen = typeof next === 'function' ? next(columnsOpen) : next;
        }}
        activeSecondaryFilterCount={2}
        hasCustomColumnsForPreset
        displayMode={displayMode}
        setDisplayMode={(next) => {
          displayMode = typeof next === 'function' ? next(displayMode) : next;
        }}
        setDisplayManuallySet={(next) => {
          manuallySet = typeof next === 'function' ? next(manuallySet) : next;
        }}
        onExportCsv={() => {
          exportCalls += 1;
        }}
        filteredCount={18}
        activeColumnCount={8}
        summarySlot={<span data-testid="toolbar-summary">18 players</span>}
      />,
    );

    // Search input + Clear search button
    const searchInput = screen.getByRole('textbox', { name: 'Search squad players' });
    fireEvent.change(searchInput, { target: { value: 'Striker' } });
    assert.equal(searchValue, 'Striker');

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    assert.equal(searchValue, '');

    // Display mode toggles (cards & table)
    fireEvent.click(screen.getByRole('button', { name: 'Compact card view' }));
    assert.equal(displayMode, 'cards');
    assert.equal(manuallySet, true);

    manuallySet = false;
    fireEvent.click(screen.getByRole('button', { name: 'Table view' }));
    assert.equal(displayMode, 'table');
    assert.equal(manuallySet, true);

    // Desktop inline unit chips + compact mobile unit select
    const unitGroup = screen.getByRole('group', { name: 'Squad unit filter' });
    fireEvent.click(within(unitGroup).getByRole('button', { name: 'Youth (4)' }));
    assert.equal(unitFilter, 'YOUTH_RESERVES');

    fireEvent.change(screen.getByRole('combobox', { name: 'Filter squad unit' }), {
      target: { value: 'ALL' },
    });
    assert.equal(unitFilter, 'ALL');

    // Sort select + direction flip
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort squad players' }), {
      target: { value: 'age' },
    });
    assert.equal(sortBy, 'age');

    fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }));
    assert.equal(sortDir, 'desc');

    // Filters & Columns mutual exclusion
    fireEvent.click(screen.getByRole('button', { name: 'Filters (2 active)' }));
    assert.equal(filtersOpen, true);
    assert.equal(columnsOpen, false);

    fireEvent.click(
      screen.getByRole('button', { name: 'Choose table columns (custom columns active)' }),
    );
    assert.equal(columnsOpen, true);
    assert.equal(filtersOpen, false);

    // Export CSV
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV (18 filtered squad rows)' }));
    assert.equal(exportCalls, 1);

    // Preset strip click
    const presetGroup = screen.getByRole('group', { name: 'Squad view presets' });
    const presetButtons = within(presetGroup).getAllByRole('button');
    assert.ok(presetButtons.length >= 2);
    fireEvent.click(presetButtons[1]!);
    assert.notEqual(presetId, 'overview');

    // Rerender in cards mode with desc sort & no active filters to exercise inactive/desc branches
    rerender(
      <SquadListToolbar
        youthReservesCount={0}
        firstTeamCount={18}
        players={[makePlayer()]}
        squadUnitFilter="FIRST_TEAM"
        setSquadUnitFilter={() => {}}
        activePresetId="overview"
        setActivePresetId={() => {}}
        search=""
        setSearch={() => {}}
        sortBy="age"
        sortDir="desc"
        setSortDir={(next) => {
          sortDir = typeof next === 'function' ? next(sortDir) : next;
        }}
        handleSortSelect={() => {}}
        filtersOpen={false}
        setFiltersOpen={() => {}}
        columnsOpen={false}
        setColumnsOpen={() => {}}
        activeSecondaryFilterCount={0}
        hasCustomColumnsForPreset={false}
        displayMode="cards"
        setDisplayMode={() => {}}
        setDisplayManuallySet={() => {}}
        onExportCsv={() => {
          exportCalls += 1;
        }}
        filteredCount={0}
      />,
    );

    assert.equal(screen.queryByRole('button', { name: 'Clear search' }), null);
    assert.equal(screen.queryByRole('group', { name: 'Squad unit filter' }), null);
    fireEvent.click(screen.getByRole('button', { name: 'Sort ascending' }));
    assert.equal(sortDir, 'asc');
    const disabledExport = screen.getByRole('button', {
      name: 'Export CSV (0 filtered squad rows)',
    }) as HTMLButtonElement;
    assert.equal(disabledExport.disabled, true);
  });

  test('renders dedicated desktop unit rail with amber Loaned Out tone when more than 3 dynamic units exist', () => {
    let selectedUnit: SquadUnitFilter = 'FIRST_TEAM';
    const players: PlayerRecord[] = [
      makePlayer({ id: 'p1', uid: 1, teamType: 0 }),
      makePlayer({ id: 'p2', uid: 2, teamType: 3 }),
      makePlayer({ id: 'p3', uid: 3, teamType: 1 }),
      makePlayer({ id: 'p4', uid: 4, teamType: 10 }),
      makePlayer({ id: 'p5', uid: 5, teamType: 0, ownerTeamType: 10, onLoan: true }),
    ];

    render(
      <SquadListToolbar
        youthReservesCount={2}
        firstTeamCount={2}
        players={players}
        squadUnitFilter={selectedUnit}
        setSquadUnitFilter={(next) => {
          selectedUnit = typeof next === 'function' ? next(selectedUnit) : next;
        }}
        activePresetId="overview"
        setActivePresetId={() => {}}
        search=""
        setSearch={() => {}}
        sortBy="position"
        sortDir="asc"
        setSortDir={() => {}}
        handleSortSelect={() => {}}
        filtersOpen={false}
        setFiltersOpen={() => {}}
        columnsOpen={false}
        setColumnsOpen={() => {}}
        activeSecondaryFilterCount={0}
        hasCustomColumnsForPreset={false}
        displayMode="table"
        setDisplayMode={() => {}}
        setDisplayManuallySet={() => {}}
      />,
    );

    const unitGroup = screen.getByRole('group', { name: 'Squad unit filter' });
    const buttons = within(unitGroup).getAllByRole('button');
    assert.ok(buttons.length > 3, `Expected >3 dynamic unit chips, got ${buttons.length}`);
    const loanedChip = buttons.find((b) => /Loaned Out/i.test(b.textContent ?? ''));
    assert.ok(loanedChip, 'Expected amber Loaned Out chip in dedicated rail');
    fireEvent.click(loanedChip);
    assert.equal(selectedUnit, 'LOANED_OUT');
  });
});
