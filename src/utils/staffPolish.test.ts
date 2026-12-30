import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaffDirectory } from '../components/StaffDirectory';
import { CompactListToolbar } from '../components/CompactListToolbar';
import { MobileSubTabBar } from '../components/mobile/MobileSubTabBar';
import { StaffActionPlanPanel } from '../components/staff/StaffActionPlanPanel';
import { StaffOrgChartView } from '../components/staff/StaffOrgChartView';
import { buildStaffActionPlan } from './staffActionPlan';
import { filterUsableSponsorshipDeals, isUsableSponsorshipDeal } from './clubFinances';
import { StaffAttributes, StaffRecord } from '../types/fm27';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

const attributes: StaffAttributes = {
  attacking: 17,
  defending: 11,
  fitness: 9,
  goalkeeping: 4,
  mental: 14,
  possession: 15,
  set_pieces: 12,
  tactical: 16,
  technical: 16,
  working_with_youngsters: 15,
  adaptability: 12,
  authority: 15,
  determination: 16,
  judging_player_ability: 14,
  judging_player_potential: 14,
  judging_staff_ability: 12,
  man_management: 15,
  motivating: 16,
  negotiating: 10,
  physiotherapy: 3,
  sports_science: 5,
  tactical_knowledge: 16,
  analysing_data: 14,
};

const makeStaff = (overrides: Partial<StaffRecord>): StaffRecord => ({
  id: 'staff-1',
  name: 'Alex Coach',
  role: 'Assistant Manager',
  age: 41,
  nation: 'BEL',
  club: 'KVV Zelzate',
  wagePw: 450,
  expires: '30/06/2031',
  attributes,
  secondaryJob: null,
  jobRatings: null,
  ...overrides,
});

test('generic "Staff · Club" vacancy placeholders are filtered out', () => {
  const html = renderToStaticMarkup(
    React.createElement(StaffDirectory, {
      staff: [makeStaff({})],
      jobVacancies: [
        { role: 'Staff', club: 'Club' },
        { role: '', club: '' },
        { role: '--', club: '--' },
      ],
      onSelectStaff: () => {},
    }),
  );
  assert.ok(
    !html.includes('Open Market Vacancies'),
    'generic placeholders must not render a vacancy box',
  );
});

test('real vacancies still render with their decoded role and club', () => {
  const html = renderToStaticMarkup(
    React.createElement(StaffDirectory, {
      staff: [makeStaff({})],
      jobVacancies: [
        { role: 'Staff', club: 'Club' },
        { role: 'Head of Youth Development', club: 'Anderlecht' },
      ],
      onSelectStaff: () => {},
    }),
  );
  assert.ok(html.includes('Open Market Vacancies (1)'));
  assert.ok(html.includes('Head of Youth Development · Anderlecht'));
  assert.ok(!html.includes('Staff · Club'));
});

test('board/executive staff render a BOARD label and Board filter', () => {
  const html = renderToStaticMarkup(
    React.createElement(StaffDirectory, {
      staff: [
        makeStaff({ id: 'board-1', name: 'Elite Chair', role: 'Chairperson' }),
        makeStaff({ id: 'coach-1' }),
      ],
      onSelectStaff: () => {},
    }),
  );
  assert.ok(html.includes('Board (1)'), 'Board filter pill is missing');
  assert.ok(
    html.includes('uppercase tracking-wider text-slate-400">board<'),
    'Board department pill is missing',
  );
});

test('sponsorship filter drops placeholders but keeps amount-only and expiry-only rows', () => {
  assert.equal(isUsableSponsorshipDeal({ annualValue: null, expires: '--' }), false);
  assert.equal(isUsableSponsorshipDeal({ annualValue: null, expires: '' }), false);
  assert.equal(isUsableSponsorshipDeal({ annualValue: null, expires: 'Unknown' }), false);
  assert.equal(isUsableSponsorshipDeal({ annualValue: 1_500_000, expires: '--' }), true);
  assert.equal(isUsableSponsorshipDeal({ annualValue: null, expires: '30/06/2028' }), true);
  assert.equal(
    isUsableSponsorshipDeal({
      annual_value: 227_145,
      end: '2030-05-23',
      dates_reordered: false,
    } as never),
    true,
    'fmsave snake_case sponsorship rows must not be filtered out',
  );

  const filtered = filterUsableSponsorshipDeals([
    { name: 'Kit Deal', annualValue: 1_500_000, expires: '30/06/2028' },
    { name: 'Placeholder', annualValue: null, expires: '--' },
    { name: 'Expiry only', annualValue: null, expires: '30/06/2029' },
    { name: 'Amount only', annualValue: 250_000, expires: null },
    {
      annual_value: 227_145,
      end: '2030-05-23',
      dates_reordered: false,
    } as never,
  ]);
  assert.equal(filtered?.length, 4);
  assert.deepEqual(
    filtered?.map((deal) => deal.name),
    ['Kit Deal', 'Expiry only', 'Amount only', 'Sponsorship 5'],
  );
  assert.equal(filtered?.[3].annualValue, 227_145);
  assert.equal(filtered?.[3].expires, '2030-05-23');
  assert.equal(filterUsableSponsorshipDeals(null), null);
  assert.equal(filterUsableSponsorshipDeals(undefined), null);
});

test('matrix is a single-column grid on narrow mobile, two-column at sm, and no longer ellipsizes unit or lead text', () => {
  const src = readSrc('src/components/StaffDirectory.tsx');
  assert.match(src, /grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2/);
  assert.doesNotMatch(src, /text-xs font-bold text-white truncate/);
  assert.match(src, /text-xs text-slate-300 break-words/);
  assert.doesNotMatch(src, /text-\[10px\] text-slate-400 truncate/);
  assert.match(src, /Board \/\s+Executive staff are\s+excluded/);
});

test('matrix header explains the absolute star scale and overload rule', () => {
  const src = readSrc('src/components/StaffDirectory.tsx');
  assert.match(src, /absolute global scale, not a league-relative one/);
  assert.match(src, /best assigned\s+coach sets each unit's stars/);
  assert.match(src, /3\+ pitch units is overloaded and hurts/);
  assert.match(src, /Overloaded: \$\{overloadedLeads\[0\]\.name\}/);
});

test('Hub finances uses filtered sponsorships and the compact empty note', () => {
  const panel =
    readSrc('src/components/AutoSyncWorkspace.tsx') +
    readSrc('src/components/analyst/HubFinancesPanel.tsx');
  // The panel and the share/export report share one builder, so they cannot disagree.
  assert.match(panel, /buildFinancesPanelFromSave\(/);
  assert.match(panel, /No decoded sponsorship amounts in this save/);
  const builder = readSrc('src/utils/clubFinances.ts');
  assert.match(builder, /filterUsableSponsorshipDeals\(decoded\?\.sponsorships\)/);
});

test('R252: StaffActionPlanPanel starts collapsed on all viewports while keeping summary bar and emerald accents', () => {
  const staff = [makeStaff({ id: 'coach-1', role: 'Assistant Manager' })];
  const plan = buildStaffActionPlan(staff, '15/02/2028');
  const html = renderToStaticMarkup(
    React.createElement(StaffActionPlanPanel, {
      plan,
      onSelectStaff: () => {},
      onOpenMatrix: () => {},
      onAskAnalyst: () => {},
    }),
  );

  assert.match(html, /Backroom Action Plan/);
  assert.match(html, /Ask Analyst/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-label="Show action plan details"/);
  assert.doesNotMatch(
    html,
    /Missing Roles to Hire/,
    'Expanded action plan cards must stay hidden by default',
  );
  assert.doesNotMatch(
    html,
    /Training Bottlenecks/,
    'Expanded training bottleneck cards must stay hidden by default',
  );

  const panelSrc = readSrc('src/components/staff/StaffActionPlanPanel.tsx');
  assert.match(panelSrc, /useState\(false\)/);
  assert.doesNotMatch(panelSrc, /window\.innerWidth >= 768/);
  assert.doesNotMatch(panelSrc, /focus-visible:ring-sky-500/);
  assert.match(panelSrc, /text-emerald-300/);
});

test('R252/R523: StaffDirectory unifies emerald accents, uses scrollable 5-tab sub-tabs, and wraps filter chips while CompactListToolbar preserves scroll default', () => {
  const html = renderToStaticMarkup(
    React.createElement(StaffDirectory, {
      staff: [
        makeStaff({ id: 'coach-1', name: 'Alex Coach', role: 'Assistant Manager' }),
        makeStaff({ id: 'board-1', name: 'Elite Chair', role: 'Chairperson' }),
      ],
      onSelectStaff: () => {},
    }),
  );

  assert.match(html, /Job Market/, 'Staff sub-tabs must include Job Market');
  assert.match(html, /Hire Targets/, 'Staff sub-tabs must include Hire Targets');
  assert.match(html, /bg-emerald-500\/20/, 'Active All filter pill must use emerald styling');
  assert.doesNotMatch(
    html,
    /bg-sky-500\/20/,
    'StaffDirectory filter pills must not render sky-blue active styling',
  );
  assert.match(
    html,
    /role="group" aria-label="Filter staff by department or expiring status" class="flex flex-wrap gap-1\.5"/,
    'StaffDirectory filter chips must wrap cleanly on mobile',
  );

  const staffSrc = readSrc('src/components/StaffDirectory.tsx');
  assert.match(staffSrc, /layout="scroll"/);
  assert.match(staffSrc, /accent="emerald"/);
  assert.match(staffSrc, /chipLayout="wrap"/);
  assert.match(staffSrc, /activeTone: id === 'expiring' \? 'amber' : 'emerald'/);
  assert.doesNotMatch(staffSrc, /focus-visible:ring-sky-500/);
  assert.doesNotMatch(staffSrc, /bg-sky-500\/15/);

  const defaultToolbarHtml = renderToStaticMarkup(
    React.createElement(CompactListToolbar, {
      search: '',
      onSearchChange: () => {},
      searchPlaceholder: 'Filter…',
      searchAriaLabel: 'Filter',
      sortBy: 'name',
      sortDir: 'asc',
      sortOptions: [{ id: 'name', label: 'Name', defaultDir: 'asc' }],
      sortAriaLabel: 'Sort',
      onSortChange: () => {},
      onToggleSortDir: () => {},
      chips: [{ id: 'all', label: 'All' }],
      activeChip: 'all',
      onChipChange: () => {},
      chipsAriaLabel: 'Filter chips',
    }),
  );
  assert.match(
    defaultToolbarHtml,
    /flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap gap-1\.5/,
    'CompactListToolbar must default to chipLayout="scroll" for other screens',
  );
});

test('R321: MobileSubTabBar sets title on every tab button and renders responsive shortLabel with full accessible name', () => {
  const html = renderToStaticMarkup(
    React.createElement(MobileSubTabBar, {
      idPrefix: 'staff-views',
      layout: 'grid3',
      ariaLabel: 'Staff view',
      activeId: 'directory',
      onChange: () => {},
      items: [
        { id: 'directory', label: 'Directory' },
        { id: 'matrix', label: 'Training & Dept Matrix', shortLabel: 'Matrix' },
        { id: 'chart', label: 'Org Chart', fullLabel: 'Department Org Chart' },
      ],
    }),
  );

  assert.match(html, /title="Directory"/);
  assert.match(html, /title="Training &amp; Dept Matrix"/);
  assert.match(html, /aria-label="Training &amp; Dept Matrix"/);
  assert.match(
    html,
    /class="whitespace-normal break-words sm:hidden" aria-hidden="true">Matrix<\/span>/,
  );
  assert.match(
    html,
    /class="whitespace-normal break-words hidden sm:inline">Training &amp; Dept Matrix<\/span>/,
  );
  assert.match(html, /title="Department Org Chart"/);
});

test('R321: StaffOrgChartView removes duplicate People and Weekly wage cards and shows inline coverage strip', () => {
  const html = renderToStaticMarkup(
    React.createElement(StaffOrgChartView, {
      staff: [
        makeStaff({ id: 'c1', name: 'Alex Coach', role: 'Assistant Manager', wagePw: 1200 }),
        makeStaff({ id: 's1', name: 'Sam Scout', role: 'Chief Scout', wagePw: 900 }),
      ],
      saveDate: '15/02/2028',
      onSelectStaff: () => {},
    }),
  );

  assert.match(html, /Heads in place/);
  assert.match(html, /Coverage gaps/);
  assert.doesNotMatch(html, />People</);
  assert.doesNotMatch(html, />Weekly wage</);
});

test('R321: StaffDirectory places heading and tabs in one header strip and renders inline summary metrics inside views', () => {
  const html = renderToStaticMarkup(
    React.createElement(StaffDirectory, {
      staff: [
        makeStaff({ id: 'c1', name: 'Alex Coach', role: 'Assistant Manager', wagePw: 1200 }),
        makeStaff({ id: 's1', name: 'Sam Scout', role: 'Chief Scout', wagePw: 900 }),
      ],
      saveDate: '15/02/2028',
      clubName: 'Arsenal',
      onSelectStaff: () => {},
      onAskAnalyst: () => {},
    }),
  );

  assert.match(html, /title="Training &amp; Dept Matrix"/);
  assert.match(html, /Expiring ≤190d/);
  assert.match(html, /Avg Rating/);
  assert.ok(
    html.indexOf('role="tablist"') < html.indexOf('aria-label="Backroom Staff Action Plan"'),
    'Staff view tablist must precede Backroom Action Plan in document order',
  );
});
