import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MatchLogEntry } from '../types/fm27.ts';
import { MatchSplitsBreakdown } from './MatchSplitsBreakdown.tsx';
import { MatchLogCard } from './MatchLogCard.tsx';
import { MatchLogArchive } from './MatchLogArchive.tsx';
import { MatchdayXgPulseRibbon } from './charts/WageValueAndPulseCharts.tsx';
import { RollingXgTrendChart } from './charts/RollingXgTrendChart.tsx';
import { MatchXgMomentumChart } from './charts/MatchXgMomentumChart.tsx';
import {
  buildFormationSplits,
  buildVenueSplits,
  UNTAGGED_FORMATION,
} from '../utils/matchScopeHelpers.ts';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: 'm-1',
    eventNumber: 1,
    date: '15/09/2026',
    competition: 'Challenger Pro League',
    opponent: 'RWDM',
    venue: 'H',
    result: 'W',
    score: '2 - 1',
    formation: '4-3-3 DM Wide',
    xGFor: 2.14,
    xGAgainst: 0.85,
    possession: 58,
    shotsFor: '16',
    shotsAgainst: '7',
    cccFor: 2,
    cccAgainst: 0,
    passCompletion: 87,
    goalTimeline: '12m, 64m',
    potm: 'Test Player',
    defensiveWatchpoints: '—',
    tacticalAudit: 'Controlled win',
    source: 'FM_SAVE',
    ...overrides,
  };
}

test('R220: MatchSplitsBreakdown renders Home vs Away and Formation Performance rows with active aria-pressed state', () => {
  const matches = [
    makeMatch({ id: 'm1', venue: 'H', formation: '4-3-3 DM Wide', result: 'W', score: '2 - 1' }),
    makeMatch({
      id: 'm2',
      venue: 'A',
      formation: '4-2-3-1',
      result: 'D',
      score: '1 - 1',
      xGFor: 1.2,
      xGAgainst: 1.1,
    }),
    makeMatch({
      id: 'm3',
      venue: 'A',
      formation: undefined,
      result: 'L',
      score: '0 - 1',
      xGFor: null,
      xGAgainst: null,
    }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(MatchSplitsBreakdown, {
      venueSplits: buildVenueSplits(matches),
      formationSplits: buildFormationSplits(matches),
      activeVenueFilter: 'H',
      activeFormationFilter: UNTAGGED_FORMATION,
      onToggleVenueFilter: () => {},
      onToggleFormationFilter: () => {},
    }),
  );

  assert.match(html, /Home vs Away Split/);
  assert.match(html, /Formation Performance/);
  assert.match(html, /Click row to filter/);
  assert.match(html, /4-3-3 DM Wide/);
  assert.match(html, /4-2-3-1/);
  assert.match(html, /Untagged/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /min-h-\[44px\] desktop-shell:min-h-\[36px\]/);

  // R251: aligned grid tracks, explicit column headers, semantic surface & heading tokens
  for (const header of [
    'Venue',
    'Formation',
    'GP',
    'W-D-L',
    'GF:GA',
    'Win %',
    'PPG',
    'xG',
    'xGD',
  ]) {
    assert.ok(html.includes(`>${header}<`), `expected column header ${header}`);
  }
  assert.match(html, /surface-elevated border rounded-xl overflow-hidden/);
  assert.match(html, /heading-card/);
  assert.doesNotMatch(html, /text-micro/);
  assert.doesNotMatch(html, /flex-wrap/);
  assert.match(html, /title="4-3-3 DM Wide"/);
  assert.match(html, /title="Untagged"/);
});

test('R220: MatchLogCard renders formation badge plus Edit and Delete controls alongside Post-Match Debrief', () => {
  const html = renderToStaticMarkup(
    React.createElement(MatchLogCard, {
      match: makeMatch(),
      seasonLabel: '2026/27',
      compBucket: 'league',
      isDebriefOpen: false,
      onToggleDebrief: () => {},
      debrief: null,
      hasAiDebrief: false,
      isLoadingAi: false,
      onRequestAiDebrief: () => {},
      onUpdateMatch: () => {},
      onDeleteMatch: () => {},
      formationSuggestions: ['4-3-3 DM Wide', '4-2-3-1'],
    }),
  );

  assert.match(html, /4-3-3 DM Wide/);
  assert.match(html, />Edit</);
  assert.match(html, />Delete</);
  assert.match(html, /Post-Match Debrief/);
});

test('R220: MatchLogArchive renders Venue and Formation filter pills and breakdown panel below KPI strip', () => {
  const matches = [
    makeMatch({ id: 'm1', venue: 'H', formation: '4-3-3 DM Wide' }),
    makeMatch({
      id: 'm2',
      opponent: 'Lommel SK',
      venue: 'A',
      formation: undefined,
      result: 'D',
      score: '1 - 1',
    }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(MatchLogArchive, {
      matches,
      clubName: 'KVV Zelzate',
      saveDate: '20/09/2026',
      onUpdateMatch: () => {},
      onDeleteMatch: () => {},
    }),
  );

  // R872: MatchSplitsBreakdown stays unmounted until Match Analytics is expanded
  assert.doesNotMatch(html, /data-purpose="match-splits-breakdown"/);
  assert.match(html, /data-purpose="venue-filter"/);
  assert.match(html, /data-purpose="formation-filter"/);
  assert.match(html, /Untagged/);
});

test('R220: App.tsx wires handleUpdateMatch with feedback.success and handleDeleteMatch with 10s feedback.undo', () => {
  const app = read('src/CommandHubApp.tsx');
  const mainContent = read('src/components/shell/AppMainContent.tsx');

  assert.match(
    app,
    /const handleUpdateMatch = (?:useCallback\(\s*)?\(updatedMatch: MatchLogEntry\)/,
  );
  assert.match(app, /feedback\.success\(`Updated match vs \$\{updatedMatch\.opponent\}`\)/);
  assert.match(app, /const handleDeleteMatch = (?:useCallback\(\s*)?\(matchId: string\)/);
  assert.match(app, /feedback\.undo\(`Deleted match vs \$\{removed\.opponent\}`/);
  assert.match(app, /restoreMatchAtIndex\(prev, removed, index\)/);
  assert.match(app, /onUpdateMatch=\{handleUpdateMatch\}/);
  assert.match(app, /onDeleteMatch=\{handleDeleteMatch\}/);

  assert.match(mainContent, /onUpdateMatch=\{onUpdateMatch\}/);
  assert.match(mainContent, /onDeleteMatch=\{onDeleteMatch\}/);
});

test('R240: MatchdayXgPulseRibbon and RollingXgTrendChart render scopeLabel and support includeFriendlies', () => {
  const friendlyMatches = [
    makeMatch({
      id: 'f1',
      competition: 'Friendly',
      opponent: 'Preseason Alpha',
      xGFor: 1.8,
      xGAgainst: 0.7,
    }),
    makeMatch({
      id: 'f2',
      competition: 'Friendly',
      opponent: 'Preseason Beta',
      xGFor: 2.1,
      xGAgainst: 0.6,
    }),
    makeMatch({
      id: 'f3',
      competition: 'Friendly',
      opponent: 'Preseason Gamma',
      xGFor: 2.4,
      xGAgainst: 0.5,
    }),
  ];
  const scopeLabel = '2026/27 · Friendlies Only · Home · 4-3-3 DM Wide (3 GP)';

  // Default excludes friendlies
  const defaultPulseHtml = renderToStaticMarkup(
    React.createElement(MatchdayXgPulseRibbon, { matches: friendlyMatches }),
  );
  assert.equal(defaultPulseHtml, '');

  // Opt-in renders friendlies with scopeLabel pill and subtitle
  const scopedPulseHtml = renderToStaticMarkup(
    React.createElement(MatchdayXgPulseRibbon, {
      matches: friendlyMatches,
      includeFriendlies: true,
      scopeLabel,
    }),
  );
  assert.match(scopedPulseHtml, /2026\/27 · Friendlies Only · Home · 4-3-3 DM Wide \(3 GP\)/);
  assert.match(
    scopedPulseHtml,
    /Last 3 fixtures in 2026\/27 · Friendlies Only · Home · 4-3-3 DM Wide \(3 GP\) — select a bar/,
  );
  assert.match(scopedPulseHtml, /Preseason Gamma/);

  // RollingXgTrendChart renders scopeLabel in subtitle and SVG aria-label
  const scopedTrendHtml = renderToStaticMarkup(
    React.createElement(RollingXgTrendChart, {
      matches: friendlyMatches,
      includeFriendlies: true,
      scopeLabel,
    }),
  );
  assert.match(
    scopedTrendHtml,
    /2026\/27 · Friendlies Only · Home · 4-3-3 DM Wide \(3 GP\) · green diagonal bands = xG control, red crosshatch = under pressure/,
  );
  assert.match(
    scopedTrendHtml,
    /aria-label="Rolling 5-match xG For versus xG Against trendline for 2026\/27 · Friendlies Only · Home · 4-3-3 DM Wide \(3 GP\)"/,
  );

  // RollingXgTrendChart insufficient-data panel reflects scopeLabel and omits competitive wording
  const emptyScope = '2026/27 · Friendlies Only · Away (1 GP)';
  const emptyTrendHtml = renderToStaticMarkup(
    React.createElement(RollingXgTrendChart, {
      matches: friendlyMatches.slice(0, 1),
      includeFriendlies: true,
      scopeLabel: emptyScope,
    }),
  );
  assert.match(emptyTrendHtml, /Waiting for more xG data in 2026\/27 · Friendlies Only · Away/);
  assert.doesNotMatch(emptyTrendHtml, /competitive matches/i);
});

test('R240: MatchXgMomentumChart syncs controlledVenue and controlledFormation while preserving full competition tab counts', () => {
  const matches = [
    makeMatch({
      id: 'c1',
      date: '10/09/2026',
      competition: 'Croky Cup',
      opponent: 'OH Leuven',
      venue: 'H',
      formation: '4-3-3 DM Wide',
      score: '2 - 0',
      xGFor: 1.95,
      xGAgainst: 0.85,
    }),
    makeMatch({
      id: 'c2',
      date: '18/09/2026',
      competition: 'Croky Cup',
      opponent: 'Genk',
      venue: 'H',
      formation: '4-3-3 DM Wide',
      score: '3 - 1',
      xGFor: 2.6,
      xGAgainst: 1.05,
    }),
    makeMatch({
      id: 'c3',
      date: '25/09/2026',
      competition: 'Croky Cup',
      opponent: 'Standard',
      venue: 'A',
      formation: '4-2-3-1',
      score: '0 - 1',
      result: 'L',
      xGFor: 0.9,
      xGAgainst: 1.5,
    }),
    makeMatch({
      id: 'l1',
      date: '02/10/2026',
      competition: 'Challenger Pro League',
      opponent: 'Lommel SK',
      venue: 'H',
      formation: '4-3-3 DM Wide',
      score: '2 - 1',
      xGFor: 2.1,
      xGAgainst: 0.7,
    }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(MatchXgMomentumChart, {
      matches,
      saveDate: '05/10/2026',
      controlledSeason: '2026/27',
      controlledScope: 'cup',
      controlledVenue: 'H',
      controlledFormation: '4-3-3 DM Wide',
      hideRankedListToggle: true,
    }),
  );

  // Header shows active venue and formation badges and totals reflect only the 2 Home 4-3-3 DM Wide cup matches
  assert.match(html, />Home</);
  assert.match(html, />4-3-3 DM Wide</);
  assert.match(html, /2 matches · 3\.00 PPG/);
  // Competition tab counts stay derived from full season matches (Cup: 3, League: 1)
  assert.match(html, /Cup <span[^>]*>\(3\)<\/span>/);
  assert.match(html, /League <span[^>]*>\(1\)<\/span>/);

  // Empty state reflects active venue and formation when < 2 matches qualify
  const emptyHtml = renderToStaticMarkup(
    React.createElement(MatchXgMomentumChart, {
      matches,
      saveDate: '05/10/2026',
      controlledSeason: '2026/27',
      controlledScope: 'cup',
      controlledVenue: 'A',
      controlledFormation: '4-2-3-1',
      hideRankedListToggle: true,
    }),
  );
  assert.match(emptyHtml, /1 currently available in 2026\/27 · cup · Away · 4-2-3-1/);
});

test('R240: MatchLogArchive wires filteredMatches, includeFriendlies, scopeLabel, controlledVenue, and controlledFormation to all three xG charts', () => {
  const archive = read('src/components/MatchLogArchive.tsx');

  assert.match(
    archive,
    /<MatchdayXgPulseRibbon[\s\S]*?matches=\{filteredMatches\}[\s\S]*?includeFriendlies=\{activeCompFilter === 'friendly' \|\| activeCompFilter === 'all'\}[\s\S]*?scopeLabel=\{activeScopeLabel\}/,
  );
  assert.match(
    archive,
    /<RollingXgTrendChart[\s\S]*?matches=\{filteredMatches\}[\s\S]*?includeFriendlies=\{activeCompFilter === 'friendly' \|\| activeCompFilter === 'all'\}[\s\S]*?scopeLabel=\{activeScopeLabel\}/,
  );
  assert.match(
    archive,
    /<MatchXgMomentumChart[\s\S]*?controlledVenue=\{venueFilter\}[\s\S]*?controlledFormation=\{effectiveFormationFilter\}/,
  );
});

test('R488: MatchLogArchive does not mount RollingXgTrendChart when matches is empty', () => {
  const archive = read('src/components/MatchLogArchive.tsx');
  assert.match(archive, /const shouldMountTrends =\s*matches\.length === 0\s*\?\s*false/);
});
