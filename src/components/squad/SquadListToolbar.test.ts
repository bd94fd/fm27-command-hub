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

test('R250/R747: SquadListToolbar uses role="group" with aria-pressed for presets, clamped mobile sort wrapper + min-w-0 select, and renders optional summarySlot', () => {
  const html = renderToolbar({
    activeColumnCount: 7,
    summarySlot: React.createElement('div', { 'data-testid': 'summary-slot' }, '20 players'),
  });

  assert.match(html, /role="group" aria-label="Squad view presets"/);
  assert.doesNotMatch(html, /role="tablist"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /min-w-\[min\(100%,12\.75rem\)\] max-w-full/);
  assert.match(html, /<select aria-label="Sort squad players"[^>]*class="[^"]*\bmin-w-0\b/);
  assert.doesNotMatch(html, /\bmin-w-40\b/);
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

test('R744: SquadListToolbar removes lg:flex-nowrap, enforces Search/Sort desktop min-widths, and uses translucent emerald active unit chips', () => {
  const twoUnitHtml = renderToolbar({
    firstTeamCount: 22,
    youthReservesCount: 5,
    players: [makePlayer({ id: 'p1', uid: 101, teamType: 0 })],
    squadUnitFilter: 'FIRST_TEAM',
    onExportCsv: () => {},
    filteredCount: 22,
  });

  // Row 1 omits lg:flex-nowrap so narrow desktop viewports wrap safely
  assert.doesNotMatch(twoUnitHtml, /\blg:flex-nowrap\b/);

  // Search wrapper raises desktop min-width floor from 160px to 200px
  assert.match(twoUnitHtml, /sm:min-w-\[200px\] lg:max-w-\[240px\]/);
  assert.doesNotMatch(twoUnitHtml, /sm:min-w-\[160px\]/);

  // Sort wrapper and <select> enforce desktop width floors while clamping mobile width to 100%
  assert.match(
    twoUnitHtml,
    /inline-flex items-center flex-1 sm:flex-initial shrink-0 min-w-\[min\(100%,12\.75rem\)\] max-w-full sm:min-w-\[200px\]/,
  );
  assert.match(
    twoUnitHtml,
    /<select aria-label="Sort squad players"[^>]*class="[^"]*\bmin-w-0\b[^"]*sm:min-w-\[168px\]/,
  );
  assert.doesNotMatch(
    twoUnitHtml,
    /<select aria-label="Sort squad players"[^>]*class="[^"]*\bsm:min-w-0\b/,
  );

  // Two-unit save (3 pills: First Team, Youth, All) keeps desktop unit strip inline on Row 1
  const unitGroupIdx = twoUnitHtml.indexOf('aria-label="Squad unit filter"');
  const sortSelectIdx = twoUnitHtml.indexOf('aria-label="Sort squad players"');
  assert.ok(unitGroupIdx !== -1 && sortSelectIdx !== -1);
  assert.ok(
    unitGroupIdx < sortSelectIdx,
    'Two-unit saves (<= 3 pills) must keep desktop Squad unit filter inline before Sort on Row 1',
  );
  assert.match(
    twoUnitHtml,
    /role="group" aria-label="Squad unit filter" class="hidden desktop-shell:inline-flex items-center gap-0\.5 flex-wrap shrink-0"/,
  );
  assert.doesNotMatch(
    twoUnitHtml,
    /role="group" aria-label="Squad unit filter" class="hidden desktop-shell:flex items-center gap-1\.5 flex-wrap"/,
  );

  // Active unit chip uses R647 translucent emerald classes instead of solid emerald fills
  const unitGroupMatch = twoUnitHtml.match(
    /<div role="group" aria-label="Squad unit filter"[^>]*>[\s\S]*?<\/div>/,
  );
  assert.ok(unitGroupMatch, 'Expected Squad unit filter group markup');
  assert.match(
    unitGroupMatch[0],
    /aria-pressed="true"[^>]*bg-emerald-600\/15 dark:bg-emerald-600\/20 border-emerald-500\/60 text-emerald-800 dark:text-emerald-300/,
  );
  assert.doesNotMatch(unitGroupMatch[0], /\bbg-emerald-700\b/);
  assert.doesNotMatch(unitGroupMatch[0], /\bdark:bg-emerald-500\b/);
});

test('R744: SquadListToolbar moves six-unit desktop chips to a dedicated wrapping rail between Row 1 and view presets', () => {
  const sixUnitPlayers: PlayerRecord[] = [
    makePlayer({ id: 'p1', uid: 101, teamType: 0 }), // First Team
    makePlayer({ id: 'p2', uid: 102, teamType: 3 }), // B-Team / II
    makePlayer({ id: 'p3', uid: 103, teamType: 1 }), // Reserves
    makePlayer({ id: 'p4', uid: 104, teamType: 10 }), // U21
    makePlayer({ id: 'p5', uid: 105, teamType: 12 }), // U18
    makePlayer({ id: 'p6', uid: 106, teamType: 0, ownerTeamType: 10, onLoan: true }), // Loaned Out
  ];

  const multiUnitHtml = renderToolbar({
    firstTeamCount: 1,
    youthReservesCount: 5,
    players: sixUnitPlayers,
    squadUnitFilter: 'FIRST_TEAM',
    onExportCsv: () => {},
    filteredCount: 1,
  });

  // Dedicated desktop rail renders outside Row 1 (after Export CSV) and before Squad view presets
  assert.match(
    multiUnitHtml,
    /role="group" aria-label="Squad unit filter" class="hidden desktop-shell:flex items-center gap-1\.5 flex-wrap"/,
  );
  assert.doesNotMatch(
    multiUnitHtml,
    /role="group" aria-label="Squad unit filter" class="hidden desktop-shell:inline-flex/,
  );

  const exportCsvIdx = multiUnitHtml.indexOf('Export CSV');
  const unitGroupIdx = multiUnitHtml.indexOf('aria-label="Squad unit filter"');
  const presetsGroupIdx = multiUnitHtml.indexOf('aria-label="Squad view presets"');
  assert.ok(exportCsvIdx !== -1 && unitGroupIdx !== -1 && presetsGroupIdx !== -1);
  assert.ok(
    exportCsvIdx < unitGroupIdx && unitGroupIdx < presetsGroupIdx,
    'Multi-unit saves (> 3 pills) must place the desktop Squad unit filter rail between Row 1 and view presets',
  );

  // Compact-shell mobile <select> remains inside Row 1 before Sort
  const mobileUnitSelectIdx = multiUnitHtml.indexOf('aria-label="Filter squad unit"');
  const sortSelectIdx = multiUnitHtml.indexOf('aria-label="Sort squad players"');
  assert.ok(mobileUnitSelectIdx !== -1 && mobileUnitSelectIdx < sortSelectIdx);
  assert.match(multiUnitHtml, /Loaned Out \(1\)/);
  assert.match(multiUnitHtml, /All \(6\)/);
});

test('R747: SquadListToolbar Row 1 wraps on mobile with clamped search min-width and preserves sort direction button floor', () => {
  const html = renderToolbar({
    onExportCsv: () => {},
    filteredCount: 14,
  });

  assert.match(html, /class="flex flex-wrap items-center gap-2 min-w-0 sm:contents"/);
  assert.match(
    html,
    /class="relative flex-1 min-w-\[min\(100%,10rem\)\] sm:min-w-\[200px\] lg:max-w-\[240px\]"/,
  );
  assert.match(
    html,
    /<button type="button" aria-label="Sort descending"[^>]*class="[^"]*\bmin-h-11 min-w-11\b[^"]*\bshrink-0\b/,
  );
});
