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
import {
  CHART_SERIES_ENCODINGS,
  DominancePatternDefs,
  getSeriesEncoding,
  SeriesLegendSwatch,
  SeriesMarker,
} from './chartSeriesEncoding.tsx';
import { ResponsiveChartFrame } from './ResponsiveChartFrame.tsx';
import { MatchXgMomentumChart } from './MatchXgMomentumChart.tsx';
import { RollingXgTrendChart } from './RollingXgTrendChart.tsx';
import {
  computePizzaChartGeometry,
  OutputPercentilePizzaChart,
  readRootFontScale,
} from './OutputPercentilePizzaChart.tsx';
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

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((offset) => {
    const channel = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test('R932: OutputPercentilePizzaChart renders high-contrast stacked outer spoke labels without in-wedge dark text', () => {
  const lowPlayer = makePlayer({
    id: 'p-low',
    name: 'Low Output Mid',
    xGPer90: 0.01,
    xAPer90: 0.01,
    prPassesPer90: 0.5,
    drbPer90: 0.1,
    intPer90: 0.1,
    tckPct: 10,
    hdrPct: 10,
  });
  const squad = [
    lowPlayer,
    makePlayer({
      id: 'p-hi-1',
      name: 'High One',
      xGPer90: 0.45,
      xAPer90: 0.35,
      prPassesPer90: 8.2,
      drbPer90: 3.8,
      intPer90: 2.5,
      tckPct: 82,
      hdrPct: 78,
    }),
    makePlayer({
      id: 'p-hi-2',
      name: 'High Two',
      xGPer90: 0.35,
      xAPer90: 0.28,
      prPassesPer90: 6.4,
      drbPer90: 2.9,
      intPer90: 1.9,
      tckPct: 72,
      hdrPct: 68,
    }),
    makePlayer({
      id: 'p-hi-3',
      name: 'High Three',
      xGPer90: 0.25,
      xAPer90: 0.2,
      prPassesPer90: 5.1,
      drbPer90: 2.1,
      intPer90: 1.4,
      tckPct: 64,
      hdrPct: 58,
    }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(OutputPercentilePizzaChart, { player: lowPlayer, squadPlayers: squad }),
  );
  assert.doesNotMatch(html, /fill-slate-950/);
  assert.match(html, /fill="#6ee7b7"[^>]*>\d+p<\/text>/);
  assert.match(html, /fill="#7dd3fc"[^>]*>\d+p<\/text>/);
  assert.match(html, /fill="#fcd34d"[^>]*>\d+p<\/text>/);

  for (const labelFill of ['#6ee7b7', '#7dd3fc', '#fcd34d', '#e2e8f0']) {
    assert.ok(
      contrastRatio(labelFill, '#070b14') >= 4.5,
      `Expected ${labelFill} on #070b14 to meet WCAG AA >= 4.5:1`,
    );
    assert.ok(
      contrastRatio(labelFill, '#0f172a') >= 4.5,
      `Expected ${labelFill} on #0f172a to meet WCAG AA >= 4.5:1`,
    );
  }

  for (const width of [280, 340, 380]) {
    const cx = width / 2;
    const cy = width / 2;
    const maxR = Math.min(width * 0.24, width * 0.25);
    const sliceCount = 7;
    const sliceAngle = (Math.PI * 2) / sliceCount;
    for (let idx = 0; idx < sliceCount; idx += 1) {
      const startAngle = idx * sliceAngle - Math.PI / 2 + 0.03;
      const endAngle = (idx + 1) * sliceAngle - Math.PI / 2 - 0.03;
      const midAngle = (startAngle + endAngle) / 2;
      const layout = computeRadialSpokeLabelLayout({
        cx,
        cy,
        radius: maxR,
        angle: midAngle,
        offsetX: 12,
        offsetY: 36,
        lineGap: 16,
        stacked: true,
      });
      assert.ok(layout.labelY >= 12, `labelY ${layout.labelY} clips top at width ${width}`);
      assert.ok(
        layout.valueY <= width - 12,
        `valueY ${layout.valueY} clips bottom at width ${width}`,
      );
      assert.ok(layout.valueY - layout.labelY >= 16, 'stacked rows must maintain >= 16px gap');
    }
  }
});

test('R932: src/index.css defines high-contrast slider track tokens and forced-colors rules', () => {
  const indexCss = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');
  assert.match(indexCss, /--slider-track-bg:\s*#64748b;/);
  assert.match(indexCss, /--slider-track-border:\s*#94a3b8;/);
  assert.match(
    indexCss,
    /\.role-weight-slider::-webkit-slider-runnable-track\s*\{[\s\S]*?background:\s*var\(--slider-track-bg\);/,
  );
  assert.match(
    indexCss,
    /\.role-weight-slider::-moz-range-track\s*\{[\s\S]*?background:\s*var\(--slider-track-bg\);/,
  );
  assert.match(
    indexCss,
    /\.role-weight-slider::-webkit-slider-thumb\s*\{[\s\S]*?border:\s*2px solid rgb\(15 23 42\);/,
  );
  assert.match(
    indexCss,
    /@media \(forced-colors: active\)\s*\{[\s\S]*?\.role-weight-slider::-webkit-slider-runnable-track[\s\S]*?CanvasText[\s\S]*?Highlight/,
  );
  assert.ok(
    contrastRatio('#64748b', '#0f172a') >= 3.0,
    'Expected slider track #64748b on #0f172a to meet WCAG 1.4.11 >= 3.0:1',
  );
});

test('R932: chartSeriesEncoding exports presets, markers, aria-hidden swatches, and unique useId patterns', () => {
  assert.equal(CHART_SERIES_ENCODINGS.length, 3);
  assert.equal(getSeriesEncoding(0).shape, 'circle');
  assert.equal(getSeriesEncoding(0).strokeDasharray, undefined);
  assert.equal(getSeriesEncoding(1).shape, 'diamond');
  assert.equal(getSeriesEncoding(1).strokeDasharray, '5 4');
  assert.equal(getSeriesEncoding(2).shape, 'triangle');
  assert.equal(getSeriesEncoding(2).strokeDasharray, '2 3');
  assert.equal(getSeriesEncoding(3).shape, 'circle');
  assert.equal(getSeriesEncoding(-1).shape, 'circle');

  const markerHtml = renderToStaticMarkup(
    React.createElement(
      'svg',
      null,
      React.createElement(SeriesMarker, { shape: 'circle', cx: 10, cy: 10, r: 3, fill: '#10b981' }),
      React.createElement(SeriesMarker, {
        shape: 'diamond',
        cx: 20,
        cy: 10,
        r: 3,
        fill: '#38bdf8',
      }),
      React.createElement(SeriesMarker, {
        shape: 'triangle',
        cx: 30,
        cy: 10,
        r: 3,
        fill: '#f59e0b',
      }),
    ),
  );
  assert.match(markerHtml, /<circle[^>]*data-marker-shape="circle"/);
  assert.match(markerHtml, /<polygon[^>]*data-marker-shape="diamond"/);
  assert.match(markerHtml, /<polygon[^>]*data-marker-shape="triangle"/);

  const swatchHtml = renderToStaticMarkup(
    React.createElement(SeriesLegendSwatch, {
      seriesIndex: 1,
      color: '#38bdf8',
      stroke: '#082f49',
    }),
  );
  assert.match(swatchHtml, /aria-hidden="true"/);
  assert.match(swatchHtml, /stroke-dasharray="5 4"/);
  assert.match(swatchHtml, /data-marker-shape="diamond"/);

  const dualPatternsHtml = renderToStaticMarkup(
    React.createElement(
      'div',
      null,
      React.createElement('svg', null, React.createElement(DominancePatternDefs, null)),
      React.createElement('svg', null, React.createElement(DominancePatternDefs, null)),
    ),
  );
  const patternIds = [...dualPatternsHtml.matchAll(/<pattern id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(patternIds.length, 4);
  assert.equal(new Set(patternIds).size, 4, 'Expected collision-free useId() SVG pattern IDs');
});

test('R932: RollingXgTrendChart, MultiPlayerComparisonChart, and AttributeRadarChart encode series without color alone', () => {
  const matches = [
    makeMatch({ id: 'm-1', eventNumber: 1, date: '2026-10-01', xGFor: 2.1, xGAgainst: 0.7 }),
    makeMatch({ id: 'm-2', eventNumber: 2, date: '2026-10-05', xGFor: 1.9, xGAgainst: 0.9 }),
    makeMatch({ id: 'm-3', eventNumber: 3, date: '2026-10-09', xGFor: 0.6, xGAgainst: 2.2 }),
    makeMatch({ id: 'm-4', eventNumber: 4, date: '2026-10-13', xGFor: 0.5, xGAgainst: 2.4 }),
    makeMatch({ id: 'm-5', eventNumber: 5, date: '2026-10-17', xGFor: 0.4, xGAgainst: 2.3 }),
    makeMatch({ id: 'm-6', eventNumber: 6, date: '2026-10-21', xGFor: 2.3, xGAgainst: 0.8 }),
  ];
  const rollingHtml = renderToStaticMarkup(React.createElement(RollingXgTrendChart, { matches }));
  assert.match(rollingHtml, /green diagonal bands = xG control, red crosshatch = under pressure/);
  assert.match(rollingHtml, /fill="url\(#dominance-positive-[^"]+\)"/);
  assert.match(rollingHtml, /fill="url\(#dominance-negative-[^"]+\)"/);
  assert.match(rollingHtml, /<path[^>]*stroke="#f43f5e"[^>]*stroke-dasharray="5 4"/);
  assert.match(rollingHtml, /data-marker-shape="circle"/);
  assert.match(rollingHtml, /data-marker-shape="diamond"/);
  assert.match(rollingHtml, /aria-hidden="true"[^>]*data-series-swatch="circle"/);
  assert.match(rollingHtml, /aria-hidden="true"[^>]*data-series-swatch="diamond"/);

  const p1 = makePlayer({ id: 'cmp-1', name: 'Liam Carter' });
  const p2 = makePlayer({ id: 'cmp-2', name: 'Noah Brooks', position: 'M (C)' });
  const p3 = makePlayer({ id: 'cmp-3', name: 'Eli Grant', position: 'M (C)' });

  const oneDataset = buildMultiPlayerComparison([p1], [p1, p2, p3]);
  const oneHtml = renderToStaticMarkup(
    React.createElement(MultiPlayerComparisonChart, { dataset: oneDataset }),
  );
  assert.match(oneHtml, /data-marker-shape="circle"/);
  assert.doesNotMatch(oneHtml, /data-marker-shape="diamond"/);

  const twoDataset = buildMultiPlayerComparison([p1, p2], [p1, p2, p3]);
  const twoHtml = renderToStaticMarkup(
    React.createElement(MultiPlayerComparisonChart, { dataset: twoDataset }),
  );
  assert.match(twoHtml, /stroke-dasharray="5 4"/);
  assert.match(twoHtml, /data-marker-shape="diamond"/);
  assert.doesNotMatch(twoHtml, /data-marker-shape="triangle"/);

  const threeDataset = buildMultiPlayerComparison([p1, p2, p3], [p1, p2, p3]);
  const threeHtml = renderToStaticMarkup(
    React.createElement(MultiPlayerComparisonChart, { dataset: threeDataset }),
  );
  assert.match(threeHtml, /stroke-dasharray="5 4"/);
  assert.match(threeHtml, /stroke-dasharray="2 3"/);
  assert.match(threeHtml, /data-marker-shape="circle"/);
  assert.match(threeHtml, /data-marker-shape="diamond"/);
  assert.match(threeHtml, /data-marker-shape="triangle"/);
  assert.match(threeHtml, /aria-hidden="true"[^>]*data-series-swatch="triangle"/);

  const radarCompareHtml = renderToStaticMarkup(
    React.createElement(AttributeRadarChart, { player: p1, comparePlayer: p2 }),
  );
  assert.match(radarCompareHtml, /stroke="#38bdf8"[^>]*stroke-dasharray="5 4"/);
  assert.match(radarCompareHtml, /data-marker-shape="circle"/);
  assert.match(radarCompareHtml, /data-marker-shape="diamond"/);
  assert.match(radarCompareHtml, /aria-hidden="true"[^>]*data-series-swatch="circle"/);
  assert.match(radarCompareHtml, /aria-hidden="true"[^>]*data-series-swatch="diamond"/);
});

test('R979: computeRadialSpokeLabelLayout clamps x to viewBoxWidth and OutputPercentilePizzaChart scales cleanly at 262px/276px and 200% root font scale', () => {
  // SSR fallback returns 1 when window/document are absent
  assert.equal(readRootFontScale(), 1);

  // viewBoxWidth clamping keeps extreme right/left spoke coordinates inside frame
  const rightClamped = computeRadialSpokeLabelLayout({
    cx: 131,
    cy: 131,
    radius: 120,
    angle: 0,
    offsetX: 20,
    lineGap: 20,
    stacked: true,
    viewBoxWidth: 262,
    edgePadding: 6,
  });
  assert.equal(rightClamped.x, 256);
  assert.equal(rightClamped.textAnchor, 'start');
  assert.equal(rightClamped.valueY - rightClamped.labelY, 20);

  const leftClamped = computeRadialSpokeLabelLayout({
    cx: 131,
    cy: 131,
    radius: 120,
    angle: Math.PI,
    offsetX: 20,
    lineGap: 22,
    stacked: true,
    viewBoxWidth: 262,
    edgePadding: 6,
  });
  assert.equal(leftClamped.x, 6);
  assert.equal(leftClamped.textAnchor, 'end');
  assert.equal(leftClamped.valueY - leftClamped.labelY, 22);

  // Geometry at 262px (320x568) and 276px (390x844 @ 200% zoom) with 4-digit minutes
  for (const width of [220, 262, 276, 380]) {
    const geom = computePizzaChartGeometry(width, 2, 8, 3420);
    assert.ok(geom.labelFontPx >= 12, `labelFontPx must stay >= 12 at width ${width}`);
    assert.ok(
      geom.lineGap >= Math.ceil(geom.labelFontPx * 1.35),
      `lineGap must clear stacked font at width ${width}`,
    );
    assert.ok(geom.centerR >= 22, `centerR must keep >= 22 floor at width ${width}`);
    assert.ok(geom.centerFontPx >= 12, `centerFontPx must stay >= 12 at width ${width}`);
    assert.ok(
      geom.centerR * 2 >= '3420m'.length * geom.centerFontPx * 0.62,
      `center circle diameter must fit 4-digit minutes at width ${width}`,
    );

    const sliceCount = 10;
    const sliceAngle = (Math.PI * 2) / sliceCount;
    for (let idx = 0; idx < sliceCount; idx += 1) {
      const midAngle = (idx + 0.5) * sliceAngle - Math.PI / 2;
      const layout = computeRadialSpokeLabelLayout({
        cx: geom.cx,
        cy: geom.cy,
        radius: geom.maxR,
        angle: midAngle,
        offsetX: geom.offsetX,
        offsetY: geom.offsetY,
        lineGap: geom.lineGap,
        stacked: true,
        viewBoxWidth: width,
      });
      assert.ok(layout.x >= 4 && layout.x <= width - 4, `x=${layout.x} out of bounds at ${width}`);
      assert.ok(layout.labelY >= geom.labelFontPx / 2, `labelY clips top at ${width}`);
      assert.ok(
        layout.valueY <= geom.height - geom.labelFontPx / 2,
        `valueY clips bottom at ${width}`,
      );
    }
  }

  // SSR render includes inline font-size styling and 4-digit minutes inside center badge
  const saliba = makePlayer({
    id: 'p-saliba',
    name: 'William Saliba',
    position: 'D (C)',
    minutes: 1245,
    xGPer90: 0.08,
    xAPer90: 0.04,
    prPassesPer90: 6.2,
    drbPer90: 0.5,
    intPer90: 2.1,
    tckPct: 81,
    hdrPct: 74,
  });
  const cohort = [
    saliba,
    makePlayer({ id: 'p-cb-2', name: 'Gabriel', position: 'D (C)', minutes: 1400, intPer90: 1.8 }),
    makePlayer({ id: 'p-cb-3', name: 'Timber', position: 'D (C)', minutes: 1100, intPer90: 1.5 }),
  ];
  const html = renderToStaticMarkup(
    React.createElement(OutputPercentilePizzaChart, {
      player: saliba,
      squadPlayers: cohort,
      size: 240,
    }),
  );
  assert.match(html, /font-size:12px/);
  assert.match(html, />1245m<\/text>/);
  assert.match(html, /<circle[^>]*r="2[5-9]"/);
});
