import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  buildCompactEdgeChips,
  computeAttributeHighlight,
  computeMultiAttributeLeader,
  extractPositionGroups,
  groupPlayersForComparePicker,
  sharesPositionGroup,
} from './headToHeadViewHelpers';
import { buildHeadToHeadComparison } from './headToHeadComparison';
import { buildTargetVsStarterComparison } from './recruitmentHelpers';
import { HeadToHeadPanel } from '../components/HeadToHeadPanel';
import { SquadCompareView } from '../components/squad/SquadCompareView';
import { QuickCompareSheet } from '../components/mobile/QuickCompareSheet';

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  return {
    number: 9,
    position: 'ST (C)',
    apps: '14 (1)',
    minutes: 1200,
    rating: 7.25,
    goals: 9,
    xG: 7.4,
    xGPer90: 0.56,
    assists: 3,
    xA: 2.1,
    xAPer90: 0.16,
    drbPer90: 1.8,
    prPassesPer90: 3.1,
    hdrPct: 48,
    intPer90: 0.4,
    tckPct: 68,
    personality: 'Resolute',
    age: 23,
    ability: 3.5,
    potential: 4.0,
    expires: '2028-06-30',
    nation: 'BEL',
    wagePw: 850,
    status: 'Starter',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 12,
      determination: 15,
      passing: 12,
      finishing: 14,
      tackling: 7,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 15,
      composure: 13,
      dribbling: 13,
      technique: 13,
    },
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9901,
    name: 'Lukas De Vries',
    currentClub: 'KSC Lokeren',
    primaryPosition: 'ST (C)',
    age: 22,
    nationality: 'BEL',
    personality: 'Driven',
    currentWagePw: 700,
    isFreeAgent: false,
    contractExpiryMonths: 14,
    demandedWageEur: 700,
    attributes: {
      pace: 16,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 13,
      determination: 16,
      passing: 12,
      finishing: 15,
      tackling: 8,
      firstTouch: 14,
      decisions: 14,
      workRate: 15,
      offTheBall: 15,
    },
    ...overrides,
  };
}

test('R137: groupPlayersForComparePicker puts same-position teammates first and supports search', () => {
  const st1 = makePlayer({ id: 'st1', name: 'Bram Peeters', position: 'ST (C)', ability: 4.0 });
  const st2 = makePlayer({ id: 'st2', name: 'Kobe Maes', position: 'ST (C)', ability: 3.0 });
  const gk1 = makePlayer({ id: 'gk1', name: 'Jules Vermeer', position: 'GK', ability: 4.5 });
  const cb1 = makePlayer({ id: 'cb1', name: 'Niels Janssens', position: 'D (C)', ability: 3.5 });

  assert.equal(sharesPositionGroup('ST (C)', 'ST (C)'), true);
  assert.equal(sharesPositionGroup('ST (C)', 'GK'), false);
  assert.equal(extractPositionGroups('').size, 0);

  const grouped = groupPlayersForComparePicker([cb1, st2, gk1, st1], 'ST (C)', 'st1');
  assert.deepEqual(
    grouped.samePosition.map((p) => p.id),
    ['st2'],
  );
  assert.deepEqual(
    grouped.others.map((p) => p.id),
    ['gk1', 'cb1'],
  );

  const searched = groupPlayersForComparePicker(
    [cb1, st2, gk1, st1],
    'ST (C)',
    undefined,
    'vermeer',
  );
  assert.equal(searched.samePosition.length, 0);
  assert.deepEqual(
    searched.others.map((p) => p.id),
    ['gk1'],
  );
});

test('R137: buildCompactEdgeChips formats surname winners and Even ties cleanly', () => {
  const chips = buildCompactEdgeChips([
    { category: 'Role Fit', winner: 'left', winnerName: 'Bram Peeters', detail: 'Better IP fit' },
    {
      category: 'Wage Value',
      winner: 'right',
      winnerName: 'Virgil van Dijk',
      detail: 'Lower weekly wage',
    },
    { category: 'Output', winner: 'even', winnerName: 'Even', detail: 'Matched per-90 output' },
  ]);

  assert.deepEqual(
    chips.map((c) => c.shortLabel),
    ['Role Fit: Peeters', 'Wage Value: van Dijk', 'Output: Even'],
  );
  assert.equal(chips[0].winner, 'left');
  assert.equal(chips[1].winner, 'right');
  assert.equal(chips[2].winner, 'even');
});

test('R137: computeAttributeHighlight flags meaningful >= 2 gaps only', () => {
  assert.equal(computeAttributeHighlight(15, 13), 'left');
  assert.equal(computeAttributeHighlight(12, 15), 'right');
  assert.equal(computeAttributeHighlight(14, 13), 'even');
  assert.equal(computeAttributeHighlight(0, 14), 'even');
});

test('computeMultiAttributeLeader highlights only clear >= 2 leaders across 2-3 players', () => {
  // Two-player parity
  assert.equal(computeMultiAttributeLeader([15, 13]), 0);
  assert.equal(computeMultiAttributeLeader([12, 15]), 1);
  assert.equal(computeMultiAttributeLeader([14, 13]), null);
  assert.equal(computeMultiAttributeLeader([0, 14]), null);

  // Three-player clear leaders (including Player C winning)
  assert.equal(computeMultiAttributeLeader([17, 14, 12]), 0);
  assert.equal(computeMultiAttributeLeader([12, 17, 15]), 1);
  assert.equal(computeMultiAttributeLeader([12, 14, 17]), 2);

  // Ties at the top or 1-point runner-up gaps return null
  assert.equal(computeMultiAttributeLeader([16, 16, 12]), null);
  assert.equal(computeMultiAttributeLeader([12, 16, 16]), null);
  assert.equal(computeMultiAttributeLeader([16, 15, 10]), null);
  assert.equal(computeMultiAttributeLeader([11, 15, 16]), null);

  // Missing (0) values are ignored when at least 2 known values remain
  assert.equal(computeMultiAttributeLeader([0, 15, 12]), 1);
  assert.equal(computeMultiAttributeLeader([15, 0, 12]), 0);
  assert.equal(computeMultiAttributeLeader([12, 0, 15]), 2);
  assert.equal(computeMultiAttributeLeader([0, 14, 13]), null);

  // Fewer than 2 known values returns null
  assert.equal(computeMultiAttributeLeader([0, 0, 18]), null);
  assert.equal(computeMultiAttributeLeader([18, 0, 0]), null);
  assert.equal(computeMultiAttributeLeader([0, 0, 0]), null);
});

test('R137: SquadCompareView renders sticky VS header (zero duplicate boxes) and 3-tab switcher', () => {
  const p1 = makePlayer({
    id: 'p1',
    name: 'Bram Peeters',
    position: 'ST (C)',
    ability: 4.0,
    wagePw: 850,
  });
  const p2 = makePlayer({
    id: 'p2',
    name: 'Kobe Maes',
    position: 'ST (C)',
    ability: 3.5,
    wagePw: 620,
  });
  const p3 = makePlayer({
    id: 'p3',
    name: 'Niels Janssens',
    position: 'D (C)',
    ability: 3.0,
    wagePw: 450,
  });

  const html = renderToStaticMarkup(
    React.createElement(SquadCompareView, {
      players: [p1, p2, p3],
      onAskAnalyst: () => undefined,
    }),
  );

  // Sticky VS header shows both players & wages, with tappable switcher buttons (not native <select>)
  assert.match(html, /Bram Peeters/);
  assert.match(html, /Kobe Maes/);
  assert.match(html, /£850\/wk/);
  assert.match(html, /£620\/wk/);
  assert.doesNotMatch(html, /<select/);

  // 3 streamlined top-level tabs: Head-to-Head, Charts, Attributes
  assert.match(html, />Head-to-Head</);
  assert.match(html, />Charts</);
  assert.match(html, />Attributes</);

  // Scannable verdict & Edge Chips inside HeadToHeadPanel
  assert.match(html, /Who Has the Edge/);
  assert.match(html, /Ask Analyst Who Should Start/);

  // Zero duplicate 2-player snapshot cards when hideSnapshotCards is active
  const occurrences = (html.match(/Bram Peeters/g) || []).length;
  assert.ok(
    occurrences <= 3,
    `Expected compact non-duplicated header, got ${occurrences} occurrences`,
  );
});

test('R137: HeadToHeadPanel supports hideSnapshotCards and uses readable text (no text-3xs)', () => {
  const p1 = makePlayer({ id: 'p1', name: 'Bram Peeters', position: 'ST (C)' });
  const p2 = makePlayer({ id: 'p2', name: 'Kobe Maes', position: 'ST (C)', wagePw: 620 });
  const model = buildHeadToHeadComparison(p1, p2);

  const hiddenHtml = renderToStaticMarkup(
    React.createElement(HeadToHeadPanel, { model, hideSnapshotCards: true }),
  );
  assert.doesNotMatch(hiddenHtml, /text-3xs/);
  assert.match(hiddenHtml, /Who Has the Edge/);
  assert.match(hiddenHtml, /Visible Role Profile/);
});

test('R137: QuickCompareSheet renders both Squad VS Squad and Shortlist Target modes cleanly', () => {
  const starter = makePlayer({ id: 's1', name: 'Bram Peeters', position: 'ST (C)', wagePw: 850 });
  const backup = makePlayer({ id: 's2', name: 'Kobe Maes', position: 'ST (C)', wagePw: 620 });
  const target = makeTarget({ name: 'Lukas De Vries', currentWagePw: 700 });
  const comparison = buildTargetVsStarterComparison(target, starter);

  const squadHtml = renderToStaticMarkup(
    React.createElement(QuickCompareSheet, {
      isOpen: true,
      onClose: () => undefined,
      mode: 'squad',
      leftPlayer: starter,
      rightPlayer: backup,
      onAskAnalyst: () => undefined,
    }),
  );
  assert.match(squadHtml, /Bram Peeters/);
  assert.match(squadHtml, /Kobe Maes/);
  assert.match(squadHtml, /Ask Analyst/);

  const targetHtml = renderToStaticMarkup(
    React.createElement(QuickCompareSheet, {
      isOpen: true,
      onClose: () => undefined,
      mode: 'shortlist',
      activeComparison: { target, starter, comparison },
      shortlistAdvice: null,
      trackedTargets: [],
      onOpenTargetCard: () => undefined,
      onToggleTrack: () => undefined,
      onAskAnalyst: () => undefined,
    }),
  );
  assert.match(targetHtml, /Lukas De Vries/);
  assert.match(targetHtml, /Bram Peeters/);
  assert.match(targetHtml, /1-Tap Compare vs Current Senior Starter/);
  assert.match(targetHtml, /Current Starter/);
  assert.match(targetHtml, /Compare Lukas De Vries against current senior starter/);
  assert.match(targetHtml, /\bz-50\b/);
  assert.match(targetHtml, /-£150\/wk/);
  assert.match(targetHtml, /Open Full Card/);
  assert.match(targetHtml, /\+ Track/);

  // Closed and null-player guard branches + positive age/wage delta branches
  assert.equal(
    renderToStaticMarkup(
      React.createElement(QuickCompareSheet, {
        isOpen: false,
        onClose: () => undefined,
        mode: 'squad',
        leftPlayer: starter,
        rightPlayer: backup,
      }),
    ),
    '',
  );
  assert.equal(
    renderToStaticMarkup(
      React.createElement(QuickCompareSheet, {
        isOpen: true,
        onClose: () => undefined,
        mode: 'squad',
        leftPlayer: null,
        rightPlayer: backup,
      }),
    ),
    '',
  );
  const olderTarget = makeTarget({
    name: 'Jeroen Vos',
    age: 29,
    demandedWageEur: 0,
    currentWagePw: 1200,
  });
  const olderComparison = buildTargetVsStarterComparison(olderTarget, starter);
  const olderHtml = renderToStaticMarkup(
    React.createElement(QuickCompareSheet, {
      isOpen: true,
      onClose: () => undefined,
      mode: 'shortlist',
      activeComparison: { target: olderTarget, starter, comparison: olderComparison },
      trackedTargets: [olderTarget],
      onToggleTrack: () => undefined,
    }),
  );
  assert.match(olderHtml, /Jeroen Vos/);
  assert.match(olderHtml, /\+£350\/wk/);
});

test('R250: SquadCompareView sticky VS header aligns to desktop-shell:top-16 instead of md:top-16', () => {
  const starter = makePlayer({ id: 's1', name: 'Bram Peeters', position: 'ST (C)' });
  const backup = makePlayer({ id: 's2', name: 'Kobe Maes', position: 'ST (C)' });
  const html = renderToStaticMarkup(
    React.createElement(SquadCompareView, {
      players: [starter, backup],
    }),
  );

  assert.match(html, /desktop-shell:top-16/);
  assert.doesNotMatch(html, /\bmd:top-16\b/);
});
