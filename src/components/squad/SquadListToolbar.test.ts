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

test('R250: SquadListToolbar uses role="group" with aria-pressed for presets, min-w-40 mobile sort select, and renders optional summarySlot', () => {
  const html = renderToolbar({
    activeColumnCount: 7,
    summarySlot: React.createElement('div', { 'data-testid': 'summary-slot' }, '20 players'),
  });

  assert.match(html, /role="group" aria-label="Squad view presets"/);
  assert.doesNotMatch(html, /role="tablist"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /min-w-40/);
  assert.match(html, /data-testid="summary-slot"/);
  assert.match(html, /\(7\)/);
});

test('R250: squadBadges roles cell exposes full dual-phase role in title attribute and widens desktop cap to lg:max-w-72', async () => {
  const { renderColumnValue } = await import('./squadBadges');
  const { buildEnrichedSquadRows } = await import('../../utils/squadViewHelpers');
  const [row] = buildEnrichedSquadRows([
    makePlayer({
      ipRole: 'Inside Forward',
      oopRole: 'Tracking Winger',
    }),
  ]);
  const html = renderToStaticMarkup(
    React.createElement('div', null, renderColumnValue(row, 'roles')),
  );
  assert.match(html, /title="Inside Forward \/ Tracking Winger"/);
  assert.match(html, /lg:max-w-72/);
});

test('R650: SquadListToolbar Columns button exposes non-color Custom cue, aria-hidden decorations, and custom-state aria-label', () => {
  const defaultHtml = renderToolbar({ hasCustomColumnsForPreset: false });
  assert.match(defaultHtml, /aria-label="Choose table columns"/);
  assert.doesNotMatch(defaultHtml, />Custom<\/span>/);
  assert.match(defaultHtml, /<svg[^>]*aria-hidden="true"[^>]*>/);

  const customHtml = renderToolbar({ hasCustomColumnsForPreset: true });
  assert.match(customHtml, /aria-label="Choose table columns \(custom columns active\)"/);
  assert.match(customHtml, /aria-hidden="true" class="w-1\.5 h-1\.5 rounded-full/);
  assert.match(customHtml, />Custom<\/span>/);
});
