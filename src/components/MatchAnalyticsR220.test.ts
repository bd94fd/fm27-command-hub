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

  assert.match(html, /data-purpose="match-splits-breakdown"/);
  assert.match(html, /data-purpose="venue-filter"/);
  assert.match(html, /data-purpose="formation-filter"/);
  assert.match(html, /Untagged/);
});

test('R220: App.tsx wires handleUpdateMatch with feedback.success and handleDeleteMatch with 10s feedback.undo', () => {
  const app = read('src/App.tsx');
  const mainContent = read('src/components/shell/AppMainContent.tsx');

  assert.match(app, /const handleUpdateMatch = \(updatedMatch: MatchLogEntry\)/);
  assert.match(app, /feedback\.success\(`Updated match vs \$\{updatedMatch\.opponent\}`\)/);
  assert.match(app, /const handleDeleteMatch = \(matchId: string\)/);
  assert.match(app, /feedback\.undo\(`Deleted match vs \$\{removed\.opponent\}`/);
  assert.match(app, /restoreMatchAtIndex\(prev, removed, index\)/);
  assert.match(app, /onUpdateMatch=\{handleUpdateMatch\}/);
  assert.match(app, /onDeleteMatch=\{handleDeleteMatch\}/);

  assert.match(mainContent, /onUpdateMatch=\{onUpdateMatch\}/);
  assert.match(mainContent, /onDeleteMatch=\{onDeleteMatch\}/);
});
