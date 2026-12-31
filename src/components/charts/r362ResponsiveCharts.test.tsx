import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MatchLogEntry, PlayerRecord } from '../../types/fm27.ts';
import type { PercentilePizzaSlice } from '../../utils/cardIntelligenceEngine.ts';
import { buildReportCardSvg } from '../../utils/reportExport.ts';
import {
  computeRadialSpokeLabelLayout,
  doesDateRangeSpanYears,
  formatShortChartDate,
} from './chartScaleHelpers.ts';
import { ResponsiveChartFrame } from './ResponsiveChartFrame.tsx';
import { MatchXgMomentumChart } from './MatchXgMomentumChart.tsx';
import { RollingXgTrendChart } from './RollingXgTrendChart.tsx';
import { OutputPercentilePizzaChart } from './OutputPercentilePizzaChart.tsx';
import {
  AttributeRadarChart,
  PercentilePizzaChart,
  PlayerProgressionSparkline,
  RolePercentilePizzaChart,
} from './PlayerRadarAndPizzaCharts.tsx';
import { MultiPlayerComparisonChart } from './MultiPlayerComparisonChart.tsx';
import { SaveSnapshotDiffPanel } from '../SaveSnapshotDiffPanel.tsx';
import { buildMultiPlayerComparison } from '../../utils/playerComparisonEngine.ts';
import type { PlayerProgressionPoint } from '../../utils/progressionDiff.ts';
import { makeComponentSaveHistoryPoints } from '../../test/componentFixtures.ts';

function makeMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: 'm-1',
    eventNumber: 1,
    date: '2026-10-19',
    competition: 'Premier League',
    opponent: 'Arsenal',
    venue: 'H',
    result: 'W',
    score: '2-1',
    xGFor: 2.1,
    xGAgainst: 0.9,
    possession: 56,
    shotsFor: '14 (6)',
    shotsAgainst: '7 (2)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 84,
    goalTimeline: '18, 72',
    potm: 'Test Player',
    defensiveWatchpoints: '--',
    tacticalAudit: 'Controlled win',
    source: 'FM_SAVE',
    ...overrides,
  };
}

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    name: 'Liam Carter',
    number: 8,
    position: 'M (C)',
    apps: '15 (0)',
    minutes: 1350,
    rating: 7.25,
    goals: 4,
    xG: 3.1,
    xGPer90: 0.21,
    assists: 5,
    xA: 4.2,
    xAPer90: 0.28,
    drbPer90: 1.9,
    prPassesPer90: 6.4,
    hdrPct: 54,
    intPer90: 2.3,
    tckPct: 71,
    pressuresPer90: 18.5,
    pressSuccessPct: 38,
    personality: 'Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    wagePw: 12000,
    expires: '30/06/2029',
    contractExpiryMonths: 28,
    nation: 'England',
    status: 'Starter',
    squadUnit: 'First Team',
    attributes: {
      pace: 14,
      acceleration: 15,
      stamina: 16,
      workRate: 15,
      passing: 15,
      firstTouch: 14,
      dribbling: 13,
      tackling: 13,
      decisions: 15,
      vision: 14,
      offTheBall: 13,
      positioning: 13,
      finishing: 11,
      strength: 12,
      jumpingReach: 11,
      marking: 12,
      heading: 10,
      concentration: 14,
      anticipation: 14,
    },
    ...overrides,
  } as unknown as PlayerRecord;
}

test('R362: formatShortChartDate formats ISO and DMY dates into DD MMM and appends year when multi-year', () => {
  assert.equal(formatShortChartDate('2026-10-19'), '19 Oct');
  assert.equal(formatShortChartDate('2026-10-26'), '26 Oct');
  assert.equal(formatShortChartDate('2026-11-01'), '01 Nov');
  assert.equal(formatShortChartDate('2026-11-05'), '05 Nov');
  assert.equal(formatShortChartDate('2026-11-12'), '12 Nov');

  assert.equal(formatShortChartDate('2026-10-19', true), "19 Oct '26");
  assert.equal(formatShortChartDate('2027-01-05', true), "05 Jan '27");

  assert.equal(formatShortChartDate('15/09/2026'), '15 Sep');
  assert.equal(formatShortChartDate('15/09/2026', true), "15 Sep '26");

  // R396: D Mon YYYY text dates parse cleanly while bare years remain rejected
  assert.equal(formatShortChartDate('5 Nov 2026'), '05 Nov');
  assert.equal(formatShortChartDate('5 Nov 2026', true), "05 Nov '26");
  assert.equal(formatShortChartDate('2026'), '2026');

  // Rejects impossible calendar dates without rolling over and falls back gracefully
  assert.equal(formatShortChartDate('2026-02-31'), '2026-02-31');
  assert.equal(formatShortChartDate('MD 1'), 'MD 1');
  assert.equal(formatShortChartDate(''), '');
});

test('R362: doesDateRangeSpanYears detects single-year vs multi-year ranges', () => {
  assert.equal(doesDateRangeSpanYears(['2026-10-19', '2026-11-12']), false);
  assert.equal(doesDateRangeSpanYears(['2026-12-26', '2027-01-02']), true);
  assert.equal(doesDateRangeSpanYears(['15/12/2026', '03/01/2027']), true);
  assert.equal(doesDateRangeSpanYears(['26 Dec 2026', '2 Jan 2027']), true);
  assert.equal(doesDateRangeSpanYears(['5 Oct 2026', '5 Nov 2026']), false);
  assert.equal(doesDateRangeSpanYears([]), false);
});

test('R362: computeRadialSpokeLabelLayout enforces >=15px stacked separation and angle-aware anchors', () => {
  const right = computeRadialSpokeLabelLayout({
    cx: 180,
    cy: 180,
    radius: 90,
    angle: 0,
    lineGap: 10, // should clamp up to 15px floor
  });
  assert.equal(right.textAnchor, 'start');
  assert.ok(right.valueY - right.labelY >= 15, 'stacked rows must be separated by at least 15px');
  assert.equal(right.valueY - right.labelY, 15);

  const left = computeRadialSpokeLabelLayout({
    cx: 180,
    cy: 180,
    radius: 90,
    angle: Math.PI,
  });
  assert.equal(left.textAnchor, 'end');
  assert.equal(left.valueY - left.labelY, 16);

  const top = computeRadialSpokeLabelLayout({
    cx: 180,
    cy: 180,
    radius: 90,
    angle: -Math.PI / 2,
  });
  assert.equal(top.textAnchor, 'middle');
  assert.equal(top.valueY - top.labelY, 16);

  const unstacked = computeRadialSpokeLabelLayout({
    cx: 180,
    cy: 180,
    radius: 90,
    angle: Math.PI / 4,
    stacked: false,
  });
  assert.equal(unstacked.labelY, unstacked.valueY);
});

test('R362: ResponsiveChartFrame supplies deterministic fallback dimensions without ResizeObserver', () => {
  const html = renderToStaticMarkup(
    React.createElement(ResponsiveChartFrame, {
      fallbackWidth: 640,
      minWidth: 280,
      height: (w) => (w >= 600 ? 225 : 185),
      children: ({ width, height }) =>
        React.createElement('svg', { width, height, viewBox: `0 0 ${width} ${height}` }),
    }),
  );
  assert.match(html, /width="640"/);
  assert.match(html, /height="225"/);
  assert.match(html, /viewBox="0 0 640 225"/);
});

test('R362: MatchXgMomentumChart renders distinct short calendar dates without 2026- truncation and edge-aligns rightmost tick', () => {
  const matches: MatchLogEntry[] = [
    makeMatch({ id: 'm5', eventNumber: 5, date: '2026-11-12', opponent: 'Chelsea' }),
    makeMatch({ id: 'm4', eventNumber: 4, date: '2026-11-05', opponent: 'Newcastle' }),
    makeMatch({ id: 'm3', eventNumber: 3, date: '2026-11-01', opponent: 'Villa' }),
    makeMatch({ id: 'm2', eventNumber: 2, date: '2026-10-26', opponent: 'Brighton' }),
    makeMatch({ id: 'm1', eventNumber: 1, date: '2026-10-19', opponent: 'Arsenal' }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(MatchXgMomentumChart, {
      matches,
      saveDate: '2026-11-13',
    }),
  );

  for (const expectedDate of ['19 Oct', '26 Oct', '01 Nov', '05 Nov', '12 Nov']) {
    assert.ok(html.includes(`>${expectedDate}<`), `expected tick label ${expectedDate}`);
  }
  assert.doesNotMatch(html, />2026-</);
  assert.match(html, /text-anchor="end"[^>]*>12 Nov<\/text>/);
  assert.match(html, /width="680" height="225" viewBox="0 0 680 225"/);
});

test('R362: RollingXgTrendChart renders 1:1 SVG dimensions and 12px type-meta axis ticks', () => {
  const matches = Array.from({ length: 6 }, (_, i) =>
    makeMatch({
      id: `m-${i + 1}`,
      eventNumber: i + 1,
      date: `2026-10-${String(10 + i * 3).padStart(2, '0')}`,
      xGFor: 1.8 + i * 0.1,
      xGAgainst: 1.0,
    }),
  );
  const html = renderToStaticMarkup(React.createElement(RollingXgTrendChart, { matches }));
  assert.match(html, /width="640" height="220" viewBox="0 0 640 220"/);
  assert.doesNotMatch(html, /font-size="10"/);
  assert.match(html, /type-meta font-mono tabular-nums/);
});

test('RollingXgTrendChart wraps rolling average readout and right-aligns Previous/Next buttons without shrink-0 overflow', () => {
  const matches = Array.from({ length: 6 }, (_, i) =>
    makeMatch({
      id: `m-wrap-${i + 1}`,
      eventNumber: i + 1,
      date: `2026-10-${String(10 + i * 3).padStart(2, '0')}`,
      opponent: 'Wolverhampton Wanderers',
      xGFor: 1.88,
      xGAgainst: 1.19,
    }),
  );
  const html = renderToStaticMarkup(React.createElement(RollingXgTrendChart, { matches }));

  // Live region preserves aria-live/aria-atomic and uses responsive min-width to wrap nav buttons cleanly on narrow viewports
  assert.match(
    html,
    /<div aria-live="polite" aria-atomic="true" class="[^"]*min-w-\[min\(100%,12rem\)\][^"]*flex-1"/,
  );
  // Rolling average readout omits shrink-0 and caps width so 200% text scale wraps inside the card
  const avgDivMatch = html.match(/<div class="([^"]*)">\d+-gm avg:/);
  assert.ok(avgDivMatch, 'Expected rolling average readout container');
  assert.match(avgDivMatch[1], /\bmin-w-0\b/);
  assert.match(avgDivMatch[1], /\bmax-w-full\b/);
  assert.doesNotMatch(avgDivMatch[1], /\bshrink-0\b/);
  // Previous/Next button group is right-aligned with ml-auto and preserves 44x44px mobile touch targets
  assert.match(
    html,
    /<div role="group" aria-label="Step through rolling xG trend matches" class="flex items-center gap-1 shrink-0 ml-auto"><button type="button" aria-label="Previous match"[^>]*min-h-\[44px\] min-w-\[44px\][^>]*>[\s\S]*?<button type="button" aria-label="Next match"[^>]*min-h-\[44px\] min-w-\[44px\]/,
  );
});

test('R362: Radial charts render 1:1 viewBox, 12px type-meta labels, and AA fill-slate-400 on unrated slices', () => {
  const player = makePlayer();
  const squad = [
    player,
    makePlayer({ id: 'p-2', name: 'Peer Two', xGPer90: 0.15, xAPer90: 0.12 }),
    makePlayer({ id: 'p-3', name: 'Peer Three', xGPer90: 0.35, xAPer90: 0.22 }),
    makePlayer({ id: 'p-4', name: 'Peer Four', xGPer90: 0.08, xAPer90: 0.31 }),
  ];

  const outputHtml = renderToStaticMarkup(
    React.createElement(OutputPercentilePizzaChart, { player, squadPlayers: squad }),
  );
  assert.doesNotMatch(outputHtml, /font-size="10"/);
  assert.match(outputHtml, /width="340" height="340" viewBox="0 0 340 340"/);

  const radarHtml = renderToStaticMarkup(React.createElement(AttributeRadarChart, { player }));
  assert.doesNotMatch(radarHtml, /text-2xs/);
  assert.match(radarHtml, /width="340" height="340" viewBox="0 0 340 340"/);

  const roleHtml = renderToStaticMarkup(
    React.createElement(RolePercentilePizzaChart, { player, squadPlayers: squad }),
  );
  assert.match(roleHtml, /width="370" height="376" viewBox="0 0 370 376"/);

  const slices: PercentilePizzaSlice[] = [
    {
      key: 'pace',
      label: 'Pace',
      shortLabel: 'Pace',
      category: 'physical',
      value: 14,
      percentile: 72,
    },
    {
      key: 'vision',
      label: 'Vision',
      shortLabel: 'Vision',
      category: 'mental',
      value: null,
      percentile: null,
    },
  ];
  const posHtml = renderToStaticMarkup(
    React.createElement(PercentilePizzaChart, { slices, playerName: player.name }),
  );
  assert.match(posHtml, /width="340" height="340" viewBox="0 0 340 340"/);
  assert.doesNotMatch(posHtml, /fill-slate-500/);
  assert.match(posHtml, /fill-slate-400/);
});

test('R362: SVG contrast overrides cover .dark .fill-slate-500 and reportExport SVG uses #94a3b8', () => {
  const indexCss = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
  assert.match(indexCss, /\.dark \.fill-slate-500\s*\{\s*fill:\s*#94a3b8;/);

  const svg = buildReportCardSvg({
    title: 'Squad Summary',
    clubName: 'KVV Zelzate',
    saveDate: '12 Nov 2026',
    headline: [{ label: 'Players', value: '24' }],
    topPlayers: [{ name: 'Liam Carter', position: 'MC', rating: '7.25' }],
    generatedLabel: 'Generated 12 Nov 2026',
    footer: 'Read-only club summary',
  });
  assert.doesNotMatch(svg, /fill="#64748b"/);
  assert.match(svg, /fill="#94a3b8"/);
});

test('R476: SaveSnapshotDiffPanel career trajectory renders 1:1 ResponsiveChartFrame SVG with formatted short dates', () => {
  const [olderBase, newerBase] = makeComponentSaveHistoryPoints();
  const sameYearSnapshots = [
    { ...olderBase, cacheKey: 'snap-1', inGameDate: '2027-06-30' },
    { ...newerBase, cacheKey: 'snap-2', inGameDate: '2027-09-15' },
  ];
  const sameYearHtml = renderToStaticMarkup(
    React.createElement(SaveSnapshotDiffPanel, {
      refreshToken: 'r476-same-year',
      initialSnapshots: sameYearSnapshots,
    }),
  );
  assert.match(sameYearHtml, /width="480" height="110" viewBox="0 0 480 110"/);
  assert.doesNotMatch(sameYearHtml, /class="w-full h-auto"/);
  assert.ok(sameYearHtml.includes('>30 Jun<'), 'expected formatted 30 Jun tick');
  assert.ok(sameYearHtml.includes('>15 Sep<'), 'expected formatted 15 Sep tick');
  assert.doesNotMatch(sameYearHtml, />2027-</);

  const multiYearSnapshots = [
    { ...olderBase, cacheKey: 'snap-y1', inGameDate: '2026-11-15' },
    { ...newerBase, cacheKey: 'snap-y2', inGameDate: '2027-06-30' },
  ];
  const multiYearHtml = renderToStaticMarkup(
    React.createElement(SaveSnapshotDiffPanel, {
      refreshToken: 'r476-multi-year',
      initialSnapshots: multiYearSnapshots,
    }),
  );
  assert.ok(multiYearHtml.includes('>15 Nov &#x27;26<'), "expected multi-year 15 Nov '26 tick");
  assert.ok(multiYearHtml.includes('>30 Jun &#x27;27<'), "expected multi-year 30 Jun '27 tick");
});

test('R476: MultiPlayerComparisonChart radar renders 1:1 ResponsiveChartFrame SVG clamped to maxWidth 300', () => {
  const p1 = makePlayer({ id: 'cmp-1', name: 'Liam Carter' });
  const p2 = makePlayer({ id: 'cmp-2', name: 'Noah Brooks', position: 'M (C)' });
  const dataset = buildMultiPlayerComparison([p1, p2], [p1, p2]);

  const defaultHtml = renderToStaticMarkup(
    React.createElement(MultiPlayerComparisonChart, { dataset }),
  );
  assert.match(defaultHtml, /width="280" height="280" viewBox="0 0 280 280"/);
  assert.doesNotMatch(defaultHtml, /max-w-\[300px\] h-auto/);

  const clampedHtml = renderToStaticMarkup(
    React.createElement(MultiPlayerComparisonChart, { dataset, size: 360 }),
  );
  assert.match(clampedHtml, /width="300" height="300" viewBox="0 0 300 300"/);
});

test('R476: PlayerProgressionSparkline renders 1:1 ResponsiveChartFrame SVG with formatted endpoint and summary dates', () => {
  const points: PlayerProgressionPoint[] = [
    {
      saveDate: '15/10/2026',
      capturedAt: '2026-10-15T10:00:00.000Z',
      age: 21,
      abilityStars: 3.0,
      potentialStars: 4.5,
      avgCoreAttr: 13.2,
      netDeltaFromStart: 0,
    },
    {
      saveDate: '30/06/2027',
      capturedAt: '2027-06-30T10:00:00.000Z',
      age: 22,
      abilityStars: 3.5,
      potentialStars: 4.5,
      avgCoreAttr: 13.8,
      netDeltaFromStart: 6,
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(PlayerProgressionSparkline, {
      points,
      playerName: 'Liam Carter',
    }),
  );
  assert.match(html, /width="360" height="110" viewBox="0 0 360 110"/);
  assert.match(html, /surface-recessed/);
  assert.doesNotMatch(html, /bg-slate-950\/60/);
  assert.ok(html.includes('>15 Oct &#x27;26<'), "expected compact start endpoint 15 Oct '26");
  assert.ok(html.includes('>30 Jun &#x27;27<'), "expected compact latest endpoint 30 Jun '27");
  assert.ok(
    html.includes('>2027-06-30<'),
    'expected normalized ISO date in selected point summary',
  );
});
