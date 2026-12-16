import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SquadListToolbar } from './SquadListToolbar';
import type { PlayerRecord } from '../../types/fm27';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    name: 'Alex Morgan',
    position: 'ST',
    age: 24,
    nationality: 'ENG',
    club: 'Test FC',
    wage: '£25K/wk',
    value: '£10M',
    contractExpiry: '2029',
    ...overrides,
  } as PlayerRecord;
}

function renderToolbar(
  overrides: Partial<React.ComponentProps<typeof SquadListToolbar>> = {},
): string {
  return renderToStaticMarkup(
    React.createElement(SquadListToolbar, {
      youthReservesCount: 5,
      firstTeamCount: 22,
      players: [makePlayer()],
      squadUnitFilter: 'FIRST_TEAM',
      setSquadUnitFilter: () => {},
      activePresetId: 'overview',
      setActivePresetId: () => {},
      search: '',
      setSearch: () => {},
      sortBy: 'position',
      sortDir: 'asc',
      setSortDir: () => {},
      handleSortSelect: () => {},
      filtersOpen: false,
      setFiltersOpen: () => {},
      columnsOpen: false,
      setColumnsOpen: () => {},
      activeSecondaryFilterCount: 0,
      hasCustomColumnsForPreset: false,
      displayMode: 'table',
      setDisplayMode: () => {},
      setDisplayManuallySet: () => {},
      ...overrides,
    }),
  );
}

test('SquadListToolbar Export CSV button prefixes aria-label with visible text (WCAG 2.5.3)', () => {
  const html = renderToolbar({
    onExportCsv: () => {},
    filteredCount: 18,
  });

  assert.match(html, /aria-label="Export CSV \(18 filtered squad rows\)"/);
  assert.match(html, />Export CSV<\/span>/);
  assert.doesNotMatch(html, /disabled=""[^>]*aria-label="Export CSV \(18 filtered squad rows\)"/);
});

test('SquadListToolbar disables Export CSV button when filteredCount is 0 while keeping valid aria-label', () => {
  const html = renderToolbar({
    onExportCsv: () => {},
    filteredCount: 0,
  });

  assert.match(html, /aria-label="Export CSV \(0 filtered squad rows\)"/);
  assert.match(
    html,
    /<button[^>]*disabled=""[^>]*aria-label="Export CSV \(0 filtered squad rows\)"/,
  );
});

test('SquadListToolbar omits Export CSV button when onExportCsv is undefined', () => {
  const html = renderToolbar({
    onExportCsv: undefined,
    filteredCount: 12,
  });

  assert.doesNotMatch(html, /Export CSV/);
});
