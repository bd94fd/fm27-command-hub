import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaffDirectory } from '../components/StaffDirectory';
import { NAV_TABS } from './navigationUrl';
import {
  EMPTY_STATE_ACTION,
  EMPTY_STATE_ACTION_HINT,
  EMPTY_STATES,
  PARTIAL_IMPORT_EMPTY_STATES,
  resolveImportCoverage,
  type EmptyStateId,
} from './emptyStateCopy';

const readSrc = (relPath: string) => fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

const entries = Object.entries(EMPTY_STATES) as [EmptyStateId, { title: string; detail: string }][];

test('every tab that can be empty has copy, and each one is short enough to read', () => {
  assert.equal(entries.length, 7);
  for (const [id, copy] of entries) {
    assert.ok(copy.title.length > 0 && copy.title.length <= 45, id);
    assert.ok(copy.detail.length > 40 && copy.detail.length <= 190, `${id} ${copy.detail.length}`);
    assert.match(copy.title, /^No /, `${id} should say what is missing`);
  }
});

test('each empty state says what will appear, and that nothing is invented', () => {
  for (const [id, copy] of entries) {
    assert.match(copy.detail, /Import your save/, id);
  }
  const all = entries.map(([, copy]) => copy.detail).join(' ');
  assert.match(all, /Nothing is invented/);
});

test('the empty states speak the same language as the first-run screen', () => {
  const all = [
    ...entries.flatMap(([, copy]) => [copy.title, copy.detail]),
    EMPTY_STATE_ACTION,
    EMPTY_STATE_ACTION_HINT,
  ].join(' ');
  for (const jargon of [
    'IP/OOP',
    'Club DNA',
    'Playbook v2.0',
    'Periodisation',
    'matrix',
    'JR + Hdr',
    'Inswinging',
    'Rest-Defense',
  ]) {
    assert.ok(!new RegExp(jargon.replace(/[/+-]/g, '\\$&'), 'i').test(all), jargon);
  }
  assert.doesNotMatch(all, /`/);
  assert.doesNotMatch(all, /<strong>/);
});

test('the empty state offers one honest action that leads to the import screen', () => {
  assert.equal(EMPTY_STATE_ACTION, 'Open Hub to import');
  assert.equal(EMPTY_STATE_ACTION_HINT, 'Choose Import .fm Save or Squad View in the Hub.');
});

test('R239: resolveImportCoverage distinguishes none, squad_view, and full_save and partial empty states avoid backticks', () => {
  assert.equal(resolveImportCoverage({ hasHydratedFmSave: false, playerCount: 0 }), 'none');
  assert.equal(resolveImportCoverage({ hasHydratedFmSave: false, playerCount: 24 }), 'squad_view');
  assert.equal(resolveImportCoverage({ hasHydratedFmSave: true, playerCount: 24 }), 'full_save');
  assert.equal(resolveImportCoverage({ hasHydratedFmSave: true, playerCount: 0 }), 'full_save');

  for (const [key, copy] of Object.entries(PARTIAL_IMPORT_EMPTY_STATES)) {
    assert.match(copy.title, /Squad view loaded/i, key);
    assert.match(copy.detail, /full \.fm save/i, key);
    assert.doesNotMatch(`${copy.title} ${copy.detail}`, /`/, key);
  }

  const workspace = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.doesNotMatch(workspace, /Import a `\.fm` save file/);
  const matchesArchive = readSrc('src/components/MatchLogArchive.tsx');
  assert.match(matchesArchive, /PARTIAL_IMPORT_EMPTY_STATES\.matches/);
  const matchPrep = readSrc('src/components/MatchPrepCard.tsx');
  assert.match(matchPrep, /PARTIAL_IMPORT_EMPTY_STATES\.matchPrep/);
  const staff = readSrc('src/components/StaffDirectory.tsx');
  assert.match(staff, /PARTIAL_IMPORT_EMPTY_STATES\.staff/);
});

test('R391: resolveImportCoverage ignores Demo Mode and StaffDirectory hides Try Sample Club when Demo Mode is active', () => {
  assert.equal(
    resolveImportCoverage({ hasHydratedFmSave: false, playerCount: 22, isDemoMode: true }),
    'none',
  );
  assert.equal(
    resolveImportCoverage({ hasHydratedFmSave: false, playerCount: 22, isDemoMode: false }),
    'squad_view',
  );
  assert.equal(
    resolveImportCoverage({ hasHydratedFmSave: true, playerCount: 22, isDemoMode: true }),
    'full_save',
  );

  const demoEmptyStaffHtml = renderToStaticMarkup(
    React.createElement(StaffDirectory, {
      staff: [],
      importCoverage: resolveImportCoverage({
        hasHydratedFmSave: false,
        playerCount: 22,
        isDemoMode: true,
      }),
      clubName: 'FC Northbridge',
      onSelectStaff: () => {},
      onRequestImport: () => {},
      onTrySampleClub: undefined,
    }),
  );
  assert.match(demoEmptyStaffHtml, /FC Northbridge · Backroom Staff/);
  assert.match(demoEmptyStaffHtml, /No staff loaded yet/);
  assert.doesNotMatch(demoEmptyStaffHtml, /Squad view loaded/);
  assert.doesNotMatch(demoEmptyStaffHtml, /Try Sample Club/);

  const appMainContent = readSrc('src/components/shell/AppMainContent.tsx');
  assert.match(appMainContent, /resolveImportCoverage\(\{[\s\S]*?isDemoMode/);
  assert.match(appMainContent, /isDemoMode \? undefined : onTrySampleClub/);
  const autoSyncWorkspace = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.match(
    autoSyncWorkspace,
    /onTrySampleClub=\{hasLoadedSave \? undefined : onTrySampleClub\}/,
  );
});

test('every tab renders the shared panel instead of its own wording', () => {
  const components: [string, RegExp][] = [
    ['src/components/SquadAnalyticsTable.tsx', /EMPTY_STATES\.squad/],
    ['src/components/TacticalWarRoom.tsx', /EMPTY_STATES\.tactics/],
    ['src/components/SetPiecesAndTraining.tsx', /EMPTY_STATES\.setpieces/],
    ['src/components/RecruitmentWorkspace.tsx', /EMPTY_STATES\.recruitment/],
    ['src/components/MatchLogArchive.tsx', /EMPTY_STATES\.matches/],
    ['src/components/MatchPrepCard.tsx', /EMPTY_STATES\.matchPrep/],
    ['src/components/StaffDirectory.tsx', /EMPTY_STATES\.staff/],
  ];
  for (const [file, pattern] of components) {
    const src = readSrc(file);
    assert.match(src, pattern, file);
    assert.match(src, /EmptyStatePanel/, file);
    assert.match(src, /onRequestImport/, file);
    assert.doesNotMatch(
      src,
      /Awaiting \.fm Save —/,
      `${file} still has an old empty-state heading`,
    );
  }
});

test('the tabs reach the Hub Analyst panel through the shared navigation, not a hardcoded link', () => {
  const app = readSrc('src/components/shell/AppMainContent.tsx');
  assert.match(
    app,
    /const handleRequestImport = useCallback\(\(\) => onSelectTab\('sync', 'analyst'\), \[onSelectTab\]\)/,
  );
  const hubPasses = app.match(/onRequestImport=\{handleRequestImport\}/g) ?? [];
  assert.equal(hubPasses.length, 5, 'squad, tactics, recruitment, staff, matches');
  const tactics = readSrc('src/components/TacticalWarRoom.tsx');
  assert.match(tactics, /onRequestImport=\{onRequestImport\}/);
  const navTabs = NAV_TABS.join(' ');
  assert.match(navTabs, /sync/);
});
