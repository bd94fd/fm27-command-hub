/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChronicleExportFilename,
  buildSaveChronicleHtml,
  buildSaveChronicleMarkdown,
  buildSeasonRecapHtml,
  buildSeasonRecapMarkdown,
  escapeHtml,
} from './chronicleExport.ts';
import type { SeasonRecapReport } from './seasonRecapAwards.ts';
import type { EnrichedChronicleChapter } from './saveChronicle.ts';

function makeRecapReport(overrides: Partial<SeasonRecapReport> = {}): SeasonRecapReport {
  return {
    clubName: 'KVV Zelzate',
    saveDate: '15/05/2028',
    hasData: true,
    record: {
      played: 30,
      wins: 18,
      draws: 6,
      losses: 6,
      goalsFor: 58,
      goalsAgainst: 31,
      cleanSheets: 11,
      ppg: 2.0,
    },
    leagueLine: '2nd in Challenger Pro League (60 pts)',
    financeLine: '£1.2M balance · 18m runway',
    headline: 'Promotion push backed by high-pressing consistency.',
    awards: [
      {
        id: 'pots',
        title: 'Player of the Season',
        winnerName: 'Sam Peeters',
        position: 'STC',
        statHighlight: '22G · 7A · 7.42 AvR',
        rationale: 'Carried the attack in every six-pointer.',
        playerId: 'p1',
      },
      {
        id: 'biggest_win',
        title: 'Biggest Win',
        winnerName: '4-0 vs RWDM',
        position: null,
        statHighlight: '3.1 xG · Clean Sheet',
        rationale: 'Dominated territory from kick-off.',
        playerId: null,
      },
    ],
    ...overrides,
  };
}

function makeChapter(overrides: Partial<EnrichedChronicleChapter> = {}): EnrichedChronicleChapter {
  return {
    chapter: {
      id: 'ch-1',
      clubScope: 'kvv_zelzate',
      title: 'The Autumn Surge',
      kicker: 'Chapter 1',
      pullQuote: 'We pressed high and never looked back.',
      body: 'First paragraph line one.\nFirst paragraph line two.\n\nSecond paragraph summary.',
      startDate: '01/08/2027',
      endDate: '31/12/2027',
      sortOrder: 0,
      createdAt: '2027-12-31T10:00:00.000Z',
      updatedAt: '2027-12-31T10:00:00.000Z',
    },
    dateRangeLabel: '01/08/2027 – 31/12/2027',
    snapshotCount: 3,
    latestSnapshotDate: '31/12/2027',
    leagueFinish: { position: 2, points: 41 },
    leaguePositionSwing: { from: 7, to: 2, delta: 5 },
    record: {
      played: 18,
      wins: 12,
      draws: 3,
      losses: 3,
      goalsFor: 36,
      goalsAgainst: 17,
      cleanSheets: 7,
      ppg: 2.17,
    },
    biggestWin: {
      opponent: 'RWDM',
      score: '4-0',
      venue: 'H',
      competition: 'Challenger Pro League',
      date: '14/10/2027',
      margin: 4,
    },
    longestUnbeatenRun: 9,
    arrivals: [
      { name: 'Lucas Janssens', position: 'AMR', abilityStars: '3.5★', marketValueLabel: '£450K' },
      { name: 'Niels De Vos', position: 'DM', abilityStars: '3.0★', marketValueLabel: null },
    ],
    departures: [
      { name: 'Tom Vermeer', position: 'DC', abilityStars: '2.5★', marketValueLabel: '£120K' },
    ],
    balanceChange: {
      from: 200_000,
      to: 550_000,
      delta: 350_000,
      formattedDelta: '+£350K',
    },
    milestones: [
      { id: 'm1', label: 'Climbed +5 places', tone: 'emerald' },
      { id: 'm2', label: '9-match unbeaten run', tone: 'sky' },
      { id: 'm3', label: 'Tight wage cap', tone: 'amber' },
      { id: 'm4', label: 'Cup exit in R4', tone: 'rose' },
      { id: 'm5', label: 'Neutral note', tone: 'slate' },
    ],
    ...overrides,
  };
}

test('R411: escapeHtml escapes all five HTML metacharacters and handles empty/nullish inputs', () => {
  assert.equal(
    escapeHtml(`<script>alert("x" & 'y')</script>`),
    '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;',
  );
  assert.equal(escapeHtml(''), '');
  assert.equal(escapeHtml(undefined as unknown as string), '');
});

test('R411: buildChronicleExportFilename normalizes slugs and falls back for blank inputs', () => {
  assert.equal(
    buildChronicleExportFilename('KVV Zelzate!!', '15/05/2028', 'season-recap', 'html'),
    'fm27-kvv-zelzate-15-05-2028-season-recap.html',
  );
  assert.equal(
    buildChronicleExportFilename('   ---   ', '***', 'save-chronicle', 'md'),
    'fm27-club-save-save-chronicle.md',
  );
});

test('R411: buildSeasonRecapHtml and buildSeasonRecapMarkdown cover full data, empty records, null ppg, optional lines, and escaping', () => {
  const fullReport = makeRecapReport({
    clubName: 'Brighton & <Hove>',
    headline: `Big "win" & 'grit'`,
  });

  const html = buildSeasonRecapHtml(fullReport);
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('Brighton &amp; &lt;Hove&gt;'));
  assert.ok(html.includes('Big &quot;win&quot; &amp; &#39;grit&#39;'));
  assert.ok(html.includes('18-6-6'));
  assert.ok(html.includes('2.00'));
  assert.ok(html.includes('58:31'));
  assert.ok(html.includes('Sam Peeters (STC)'));
  assert.ok(html.includes('4-0 vs RWDM</div>'));
  assert.ok(html.includes('2nd in Challenger Pro League'));
  assert.ok(html.includes('£1.2M balance'));

  const md = buildSeasonRecapMarkdown(fullReport);
  assert.ok(md.includes('# Brighton & <Hove> — Season Recap & Awards'));
  assert.ok(md.includes('- **League Standing:** 2nd in Challenger Pro League (60 pts)'));
  assert.ok(md.includes('- **Finances:** £1.2M balance · 18m runway'));
  assert.ok(md.includes('| 30 | 18-6-6 | 2.00 | 58:31 | 11 |'));
  assert.ok(md.includes('### Player of the Season: Sam Peeters (STC)'));
  assert.ok(md.includes('### Biggest Win: 4-0 vs RWDM\n'));

  // Empty record (played === 0), no optional lines, no awards
  const emptyReport = makeRecapReport({
    record: {
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      cleanSheets: 0,
      ppg: null,
    },
    leagueLine: null,
    financeLine: null,
    awards: [],
  });

  const emptyHtml = buildSeasonRecapHtml(emptyReport);
  assert.equal(emptyHtml.includes('<div class="kpis">'), false);
  assert.ok(emptyHtml.includes('No season awards recorded yet.'));

  const emptyMd = buildSeasonRecapMarkdown(emptyReport);
  assert.equal(emptyMd.includes('## Competitive Record'), false);
  assert.equal(emptyMd.includes('**League Standing:**'), false);
  assert.equal(emptyMd.includes('**Finances:**'), false);
  assert.ok(emptyMd.includes('_No season awards recorded yet._'));

  // Played > 0 with null PPG renders '--'
  const nullPpgReport = makeRecapReport({
    record: { ...fullReport.record, ppg: null },
  });
  assert.ok(buildSeasonRecapHtml(nullPpgReport).includes('<div class="kpi-value">--</div>'));
  assert.ok(buildSeasonRecapMarkdown(nullPpgReport).includes('| 30 | 18-6-6 | -- | 58:31 | 11 |'));
});

test('R411: buildSaveChronicleHtml and buildSaveChronicleMarkdown cover empty chapters, recap banner, paragraphs, badge tones, and transfer panels', () => {
  // 1. Empty chapters + no recap
  const emptyHtml = buildSaveChronicleHtml({
    clubName: 'KVV Zelzate',
    saveDate: '01/08/2027',
    chapters: [],
    recap: null,
  });
  assert.ok(emptyHtml.includes('0 Chapters'));
  assert.ok(emptyHtml.includes('No chronicle chapters written yet.'));
  assert.equal(emptyHtml.includes('Current Season Snapshot'), false);

  const emptyMd = buildSaveChronicleMarkdown({
    clubName: 'KVV Zelzate',
    saveDate: '01/08/2027',
    chapters: [],
    recap: makeRecapReport({ hasData: false }),
  });
  assert.ok(emptyMd.includes('- **Chapters:** 0'));
  assert.ok(emptyMd.includes('_No chronicle chapters written yet._'));
  assert.equal(emptyMd.includes('## Season Snapshot'), false);

  // 2. Single rich chapter with recap banner (played > 0, null ppg), multi-paragraph body, all badge tones, and >6 arrivals
  const sevenArrivals = Array.from({ length: 7 }, (_, idx) => ({
    name: `Arrival <${idx + 1}>`,
    position: 'MC',
    abilityStars: '3.5★',
    marketValueLabel: idx === 0 ? '£500K' : null,
  }));
  const richChapter = makeChapter({
    arrivals: sevenArrivals,
    departures: [],
  });
  const recapWithNullPpg = makeRecapReport({
    record: { ...makeRecapReport().record, ppg: null },
  });

  const singleHtml = buildSaveChronicleHtml({
    clubName: 'KVV <Zelzate>',
    saveDate: '31/12/2027',
    chapters: [richChapter],
    recap: recapWithNullPpg,
  });
  assert.ok(singleHtml.includes('1 Chapter</div>'));
  assert.ok(singleHtml.includes('Current Season Snapshot'));
  assert.ok(
    singleHtml.includes(
      '<p>First paragraph line one.<br />First paragraph line two.</p><p>Second paragraph summary.</p>',
    ),
  );
  assert.ok(singleHtml.includes('class="badge badge-emerald"'));
  assert.ok(singleHtml.includes('class="badge badge-sky"'));
  assert.ok(singleHtml.includes('class="badge badge-amber"'));
  assert.ok(singleHtml.includes('class="badge badge-rose"'));
  assert.ok(singleHtml.includes('<span class="badge">Neutral note</span>'));
  assert.ok(singleHtml.includes('Arrival &lt;1&gt; (MC, £500K)'));
  assert.ok(singleHtml.includes('Arrival &lt;6&gt; (MC)'));
  assert.equal(singleHtml.includes('Arrival &lt;7&gt;'), false, 'arrivals panel must cap at 6');
  assert.ok(singleHtml.includes('<div class="meta">None recorded</div>'));

  const singleMd = buildSaveChronicleMarkdown({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: [richChapter],
    recap: recapWithNullPpg,
  });
  assert.ok(singleMd.includes('## Season Snapshot'));
  assert.ok(singleMd.includes('> "We pressed high and never looked back."'));
  assert.ok(singleMd.includes('### Auto-Enriched Milestones'));
  assert.ok(singleMd.includes('- **League Finish:** #2 (41 pts)'));
  assert.ok(singleMd.includes('- **Record:** 12W-3D-3L (36:17, 7 clean sheets)'));
  assert.ok(singleMd.includes('- Arrival <1> (MC, £500K) — 3.5★'));
  assert.equal(singleMd.includes('Arrival <7>'), false);
  assert.equal(singleMd.includes('### Key Departures'), false);

  // 3. Minimal chapter: blank title/kicker/pullQuote/body, no milestones, leagueFinish without points, 0 played, departures only
  const minimalChapter = makeChapter({
    chapter: {
      ...makeChapter().chapter,
      title: '',
      kicker: '',
      pullQuote: '   ',
      body: '   ',
    },
    leagueFinish: { position: 5, points: null },
    record: {
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      cleanSheets: 0,
      ppg: null,
    },
    milestones: [],
    arrivals: [],
    departures: [
      { name: 'Outgoing Veteran', position: 'GK', abilityStars: '2.0★', marketValueLabel: null },
    ],
  });

  // Also test chapter with null leagueFinish and neither arrivals nor departures
  const bareChapter = makeChapter({
    leagueFinish: null,
    arrivals: [],
    departures: [],
    milestones: [],
  });

  const multiHtml = buildSaveChronicleHtml({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: [minimalChapter, bareChapter],
    recap: makeRecapReport({
      record: { ...makeRecapReport().record, played: 0 },
    }),
  });
  assert.ok(multiHtml.includes('2 Chapters</div>'));
  assert.ok(multiHtml.includes('Chapter · 01/08/2027 – 31/12/2027'));
  assert.ok(multiHtml.includes('<h2>Untitled Chapter</h2>'));
  assert.ok(multiHtml.includes('#5</div>'));
  assert.ok(multiHtml.includes('Outgoing Veteran (GK)'));
  assert.ok(
    multiHtml.includes('<div class="kpi-label">League Finish</div><div class="kpi-value">--</div>'),
  );

  const multiMd = buildSaveChronicleMarkdown({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: [minimalChapter, bareChapter],
    recap: null,
  });
  assert.ok(multiMd.includes('## Untitled Chapter'));
  assert.ok(multiMd.includes('_01/08/2027 – 31/12/2027_'));
  assert.ok(multiMd.includes('- **League Finish:** #5\n'));
  assert.ok(multiMd.includes('### Key Departures'));
  assert.ok(multiMd.includes('- Outgoing Veteran (GK) — 2.0★'));
});

test('R738: enriched Chronicle Markdown and HTML exports omit trialist names and £300.00M capped sentinels', async () => {
  const { enrichChronicleChapters } = await import('./saveChronicle');
  const { createSaveHistoryPoint } = await import('../services/saveCache');

  const earlySnap = {
    ...createSaveHistoryPoint({
      saveName: 'zelzate_early.fm',
      inGameDate: '01/08/2027',
      clubName: 'KVV Zelzate',
      players: [],
    }),
    capturedAt: '2027-08-01T10:00:00Z',
    players: [
      {
        uid: 1,
        name: 'Core Starter',
        position: 'MC',
        age: 24,
        ability: 3.5,
        potential: 3.5,
        wagePw: 1200,
        expires: '30/06/2029',
        status: 'Starter',
        apps: 10,
        goals: 2,
        assists: 2,
        rating: 7.1,
        marketValue: 1_000_000,
        marketValueState: 'ok' as const,
      },
      {
        uid: 2,
        name: 'Temp Trialist Out',
        position: 'ST (C)',
        age: 19,
        ability: 2.5,
        potential: 3.0,
        wagePw: 0,
        expires: '15/08/2027',
        status: 'Rotation',
        apps: 0,
        goals: 0,
        assists: 0,
        rating: 0,
        onTrial: true,
        marketValue: 500_000,
        marketValueState: 'ok' as const,
      },
    ],
  };

  const lateSnap = {
    ...createSaveHistoryPoint({
      saveName: 'zelzate_late.fm',
      inGameDate: '31/12/2027',
      clubName: 'KVV Zelzate',
      players: [],
    }),
    capturedAt: '2027-12-31T10:00:00Z',
    players: [
      {
        uid: 1,
        name: 'Core Starter',
        position: 'MC',
        age: 24,
        ability: 3.5,
        potential: 3.5,
        wagePw: 1200,
        expires: '30/06/2029',
        status: 'Starter',
        apps: 20,
        goals: 4,
        assists: 4,
        rating: 7.2,
        marketValue: 1_000_000,
        marketValueState: 'ok' as const,
      },
      {
        uid: 3,
        name: 'Temp Trialist In',
        position: 'D (R)',
        age: 20,
        ability: 2.5,
        potential: 3.0,
        wagePw: 0,
        expires: '15/01/2028',
        status: 'Rotation',
        apps: 0,
        goals: 0,
        assists: 0,
        rating: 0,
        onTrial: true,
        marketValue: 600_000,
        marketValueState: 'ok' as const,
      },
      {
        uid: 4,
        name: 'Academy Wonderkid',
        position: 'AM (C)',
        age: 18,
        ability: 3.0,
        potential: 4.5,
        wagePw: 400,
        expires: '30/06/2030',
        status: 'Youth',
        apps: 5,
        goals: 1,
        assists: 2,
        rating: 7.0,
        marketValue: 300_000_000,
        marketValueState: 'capped' as const,
      },
    ],
  };

  const enriched = enrichChronicleChapters({
    clubName: 'KVV Zelzate',
    chapters: [
      {
        id: 'ch-export-r738',
        clubScope: 'kvv zelzate',
        title: 'Winter Chapter',
        kicker: '2027/28',
        pullQuote: '',
        body: '',
        startDate: '01/08/2027',
        endDate: '31/12/2027',
        sortOrder: 0,
        createdAt: '2027-08-01T00:00:00Z',
        updatedAt: '2027-12-31T00:00:00Z',
      },
    ],
    snapshots: [earlySnap, lateSnap],
    matches: [],
    currencySymbol: '£',
  });

  const md = buildSaveChronicleMarkdown({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: enriched,
    recap: null,
  });
  const html = buildSaveChronicleHtml({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: enriched,
    recap: null,
  });

  for (const output of [md, html]) {
    assert.equal(output.includes('Temp Trialist In'), false);
    assert.equal(output.includes('Temp Trialist Out'), false);
    assert.equal(output.includes('£300.00M'), false);
    assert.ok(output.includes('Academy Wonderkid'));
  }
});

test('R757: buildChronicleExportFilename emits fm27-demo- prefix only when isDemoMode is true', () => {
  assert.equal(
    buildChronicleExportFilename('KVV Zelzate', '15/05/2028', 'season-recap', 'html', true),
    'fm27-demo-kvv-zelzate-15-05-2028-season-recap.html',
  );
  assert.equal(
    buildChronicleExportFilename('KVV Zelzate', '15/05/2028', 'save-chronicle', 'md', true),
    'fm27-demo-kvv-zelzate-15-05-2028-save-chronicle.md',
  );
  assert.equal(
    buildChronicleExportFilename('KVV Zelzate', '15/05/2028', 'season-recap', 'html', false),
    'fm27-kvv-zelzate-15-05-2028-season-recap.html',
  );
});

test('R757: Season Recap HTML and Markdown include Demo Mode banners/disclaimers when isDemoMode is true (including zero awards) and omit them for real saves', () => {
  const report = makeRecapReport();
  const realHtml = buildSeasonRecapHtml(report);
  const realMd = buildSeasonRecapMarkdown(report);
  assert.equal(realHtml.includes('DEMO SAMPLE CLUB'), false);
  assert.equal(realHtml.includes('<div class="demo-notice">'), false);
  assert.equal(realHtml.includes('Demo Mode sample club data'), false);
  assert.equal(realMd.includes('Demo Mode'), false);

  const demoHtml = buildSeasonRecapHtml(report, { isDemoMode: true });
  assert.ok(demoHtml.includes('FM27 Command Hub · DEMO SAMPLE CLUB · Season Recap &amp; Awards'));
  assert.ok(
    demoHtml.includes(
      '<div class="demo-notice">Demo Mode · Sample club data (not from a personal FM27 save file)</div>',
    ),
  );
  assert.ok(
    demoHtml.includes(
      '<footer>Generated offline by FM27 Command Hub · Demo Mode sample club data (not from a personal FM27 save file). Visible match stats, ratings, and star ratings only.</footer>',
    ),
  );

  const zeroAwardDemoReport = makeRecapReport({ awards: [] });
  const demoMd = buildSeasonRecapMarkdown(zeroAwardDemoReport, { isDemoMode: true });
  assert.ok(
    demoMd.includes('> **Demo Mode:** Sample club data (not from a personal FM27 save file).'),
  );
  assert.ok(demoMd.includes('_No season awards recorded yet._'));
  assert.ok(
    demoMd.endsWith('_Demo Mode sample club data (not from a personal FM27 save file)._\n'),
  );
});

test('R757: Save Chronicle HTML and Markdown include Demo Mode banners/disclaimers when isDemoMode is true (including zero chapters) and omit them for real saves', () => {
  const chapter = makeChapter();
  const recap = makeRecapReport();

  const realHtml = buildSaveChronicleHtml({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: [chapter],
    recap,
  });
  const realMd = buildSaveChronicleMarkdown({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: [chapter],
    recap,
  });
  assert.equal(realHtml.includes('DEMO SAMPLE CLUB'), false);
  assert.equal(realHtml.includes('<div class="demo-notice">'), false);
  assert.equal(realHtml.includes('Demo Mode sample club data'), false);
  assert.equal(realMd.includes('Demo Mode'), false);

  const demoHtml = buildSaveChronicleHtml({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: [],
    recap,
    isDemoMode: true,
  });
  assert.ok(demoHtml.includes('FM27 Command Hub · DEMO SAMPLE CLUB · Save Chronicle'));
  assert.ok(
    demoHtml.includes(
      '<div class="demo-notice">Demo Mode · Sample club data (not from a personal FM27 save file)</div>',
    ),
  );
  assert.ok(
    demoHtml.includes(
      '<footer>Generated offline by FM27 Command Hub · Demo Mode sample club data (not from a personal FM27 save file). Visible match stats, star ratings, transfers, and finances only.</footer>',
    ),
  );

  const emptyDemoMd = buildSaveChronicleMarkdown({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: [],
    recap,
    isDemoMode: true,
  });
  assert.ok(
    emptyDemoMd.includes('> **Demo Mode:** Sample club data (not from a personal FM27 save file).'),
  );
  assert.ok(emptyDemoMd.includes('_No chronicle chapters written yet._'));
  assert.ok(
    emptyDemoMd.endsWith('_Demo Mode sample club data (not from a personal FM27 save file)._\n'),
  );

  const richDemoMd = buildSaveChronicleMarkdown({
    clubName: 'KVV Zelzate',
    saveDate: '31/12/2027',
    chapters: [chapter],
    recap,
    isDemoMode: true,
  });
  assert.ok(
    richDemoMd.includes('> **Demo Mode:** Sample club data (not from a personal FM27 save file).'),
  );
  assert.ok(
    richDemoMd.endsWith('_Demo Mode sample club data (not from a personal FM27 save file)._\n'),
  );
});

test('R767: Season Recap HTML and Markdown export formation comparison, full squad grades, and loaned-out players with strict escaping and zero raw CA/PA', () => {
  const report = makeRecapReport({
    formationComparison: {
      activeFormation: '4-3-3 DM Wide',
      optimalFormation: '4-2-3-1 DM AM Wide',
      activeLineup: {
        formation: '4-3-3 DM Wide',
        slots: [],
        hasNewArrivals: false,
        newArrivalCount: 0,
        totalScore: 824,
      },
      optimalLineup: {
        formation: '4-2-3-1 DM AM Wide',
        slots: [],
        hasNewArrivals: false,
        newArrivalCount: 0,
        totalScore: 842,
      },
      rankings: [
        {
          formation: '4-2-3-1 DM AM Wide',
          lineup: {
            formation: '4-2-3-1 DM AM Wide',
            slots: [],
            hasNewArrivals: false,
            newArrivalCount: 0,
            totalScore: 842,
          },
          totalScore: 842,
          deltaVsActive: 18,
          isOptimal: true,
          isActiveTactic: false,
        },
        {
          formation: '4-3-3 DM Wide',
          lineup: {
            formation: '4-3-3 DM Wide',
            slots: [],
            hasNewArrivals: false,
            newArrivalCount: 0,
            totalScore: 824,
          },
          totalScore: 824,
          deltaVsActive: 0,
          isOptimal: false,
          isActiveTactic: true,
        },
      ],
    },
    squadGrades: [
      {
        id: 'p1',
        uid: 1,
        name: 'Jamie <script>Tartt</script>',
        position: 'ST',
        positionGroup: 'FWD',
        age: 24,
        score: 92,
        grade: 'S',
        rating: 7.48,
        minutes: 3120,
        appearances: '36',
        goals: 24,
        assists: 9,
        xG: 19.2,
        abilityStars: 4.5,
        potentialStars: 4.5,
        onLoan: false,
        rationale: 'Elite 7.48 avg rating across 3,120 mins; clinical 24G / 9A.',
      },
    ],
    loanedOutGrades: [
      {
        uid: 901,
        name: 'Moe Bumbercatch',
        position: 'CM',
        positionGroup: 'MID',
        age: 20,
        loanClub: 'Watford & <Co>',
        loanEnd: '30/06/2027',
        loanMonthsLeft: 1,
        score: 82,
        grade: 'A',
        rating: 7.14,
        appearances: '28',
        minutes: 2200,
        goals: 5,
        assists: 7,
        abilityStars: 3.5,
        potentialStars: 4.5,
        rationale: 'Strong 7.14 avg rating over 2,200 mins at Watford & <Co>.',
      },
    ],
  });

  const html = buildSeasonRecapHtml(report);
  assert.ok(html.includes('Best XI Formation Comparison'));
  assert.ok(html.includes('4-2-3-1 DM AM Wide'));
  assert.ok(html.includes('842 pts'));
  assert.ok(html.includes('+18 pts'));
  assert.ok(html.includes('Full Squad Grades (1)'));
  assert.ok(html.includes('Jamie &lt;script&gt;Tartt&lt;/script&gt;'));
  assert.equal(html.includes('<script>Tartt'), false, 'HTML export must escape player names');
  assert.ok(html.includes('Loaned-Out Players (1)'));
  assert.ok(html.includes('Watford &amp; &lt;Co&gt;'));
  const withoutXmlns = html.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
  assert.ok(!/https?:\/\//i.test(withoutXmlns), 'HTML export must have zero external requests');
  assert.ok(!/\bCA\s*[:=]|\bPA\s*[:=]/i.test(html), 'HTML export must contain zero raw CA/PA');

  const md = buildSeasonRecapMarkdown(report);
  assert.ok(md.includes('## Best XI Formation Comparison'));
  assert.ok(md.includes('| #1 | 4-2-3-1 DM AM Wide | 842 pts | +18 pts | Optimal |'));
  assert.ok(md.includes('## Squad Grades (1)'));
  assert.ok(md.includes('## Loaned-Out Players (1)'));
  assert.ok(md.includes('Moe Bumbercatch'));
  assert.ok(!/\bCA\s*[:=]|\bPA\s*[:=]/i.test(md), 'Markdown export must contain zero raw CA/PA');
});

test('R806: buildSeasonRecapHtml and buildSeasonRecapMarkdown share identical Best XI resolution for default and explicit selectedFormation', () => {
  const bestXiActive = {
    formation: '4-3-3 DM Wide',
    slots: [
      {
        slotId: 'ST',
        label: 'ST',
        x: 50,
        y: 18,
        playerId: 'p-1',
        uid: 1,
        name: 'Active Striker',
        shortName: 'Striker',
        position: 'ST (C)',
        rating: 7.3,
        minutes: 2100,
        goals: 16,
        assists: 4,
        ability: 4.0,
        isNewArrival: false,
      },
    ],
    hasNewArrivals: false,
    newArrivalCount: 0,
    totalScore: 810,
  };
  const altLineup = {
    formation: '3-5-2',
    slots: [
      {
        slotId: 'ST',
        label: 'ST',
        x: 50,
        y: 18,
        playerId: 'p-2',
        uid: 2,
        name: 'Wingback Formation Striker',
        shortName: 'Wingback',
        position: 'ST (C)',
        rating: 7.55,
        minutes: 2400,
        goals: 21,
        assists: 6,
        ability: 4.5,
        isNewArrival: false,
      },
    ],
    hasNewArrivals: false,
    newArrivalCount: 0,
    totalScore: 845,
  };

  const report = makeRecapReport({
    bestXi: bestXiActive,
    formationComparison: {
      activeFormation: '4-3-3 DM Wide',
      activeLineup: bestXiActive,
      optimalFormation: '3-5-2',
      optimalLineup: altLineup,
      rankings: [
        {
          formation: '3-5-2',
          lineup: altLineup,
          totalScore: 845,
          deltaVsActive: 35,
          isOptimal: true,
          isActiveTactic: false,
        },
        {
          formation: '4-3-3 DM Wide',
          lineup: bestXiActive,
          totalScore: 810,
          deltaVsActive: 0,
          isOptimal: false,
          isActiveTactic: true,
        },
      ],
    },
  });

  // 1. Default (no selectedFormation): both HTML and Markdown use report.bestXi (4-3-3 DM Wide)
  const defaultHtml = buildSeasonRecapHtml(report);
  const defaultMd = buildSeasonRecapMarkdown(report);
  assert.ok(defaultHtml.includes('Season Best XI (4-3-3 DM Wide)'));
  assert.ok(defaultHtml.includes('Striker'));
  assert.ok(defaultMd.includes('## Season Best XI (4-3-3 DM Wide)'));
  assert.ok(defaultMd.includes('Active Striker'));

  // 2. Explicit selectedFormation: both HTML and Markdown switch to 3-5-2
  const selectedHtml = buildSeasonRecapHtml(report, { selectedFormation: '3-5-2' });
  const selectedMd = buildSeasonRecapMarkdown(report, { selectedFormation: '3-5-2' });
  assert.ok(selectedHtml.includes('Season Best XI (3-5-2)'));
  assert.ok(selectedHtml.includes('Wingback'));
  assert.ok(selectedMd.includes('## Season Best XI (3-5-2)'));
  assert.ok(selectedMd.includes('Wingback Formation Striker'));

  // 3. Unknown selectedFormation falls back to report.bestXi cleanly in both formats
  const fallbackHtml = buildSeasonRecapHtml(report, { selectedFormation: '9-0-1 Unknown' });
  const fallbackMd = buildSeasonRecapMarkdown(report, { selectedFormation: '9-0-1 Unknown' });
  assert.ok(fallbackHtml.includes('Season Best XI (4-3-3 DM Wide)'));
  assert.ok(fallbackMd.includes('## Season Best XI (4-3-3 DM Wide)'));
});

test('R833: Season Recap HTML and Markdown include Opponent Conquest & Nemesis summary when matches exist (with escaping) and omit it when empty', () => {
  const withNemesis = makeRecapReport({
    conquestSummary: {
      totalMatches: 12,
      totalOpponents: 8,
      beatenCount: 6,
      unbeatenCount: 2,
      awayConqueredCount: 4,
      longestUnbeatenStreak: 7,
      longestWinlessStreak: 2,
      nemesis: {
        normalizedKey: 'club <nxt> & co',
        opponent: 'Club <NXT> & Co',
        played: 2,
        wins: 0,
        draws: 1,
        losses: 1,
        goalsFor: 1,
        goalsAgainst: 3,
        goalDiff: -2,
        points: 1,
        ppg: 0.5,
        status: 'unbeaten',
        homePlayed: 1,
        homeWins: 0,
        homeConquered: false,
        awayPlayed: 1,
        awayWins: 0,
        awayConquered: false,
        lastFacedDate: '2028-04-12',
      },
      rows: [],
    },
  });

  const html = buildSeasonRecapHtml(withNemesis);
  assert.ok(html.includes('Opponent Conquest &amp; Nemesis'));
  assert.ok(html.includes('6 / 8'));
  assert.ok(html.includes('Away Grounds Conquered'));
  assert.ok(html.includes('Club &lt;NXT&gt; &amp; Co (0W-1D-1L)'));
  assert.equal(html.includes('Club <NXT>'), false, 'HTML export must escape Nemesis name');
  assert.ok(html.includes('7 unbeaten · 2 winless'));

  const md = buildSeasonRecapMarkdown(withNemesis);
  assert.ok(md.includes('## Opponent Conquest & Nemesis'));
  assert.ok(md.includes('- **Clubs Beaten:** 6 / 8'));
  assert.ok(md.includes('- **Away Grounds Conquered:** 4'));
  assert.ok(md.includes('- **Current Nemesis:** Club <NXT> & Co (0W-1D-1L)'));
  assert.ok(md.includes('- **Streaks:** 7 unbeaten · 2 winless'));

  // Without Nemesis -> shows None
  const noNemesis = makeRecapReport({
    conquestSummary: {
      ...withNemesis.conquestSummary!,
      nemesis: null,
    },
  });
  assert.ok(
    buildSeasonRecapHtml(noNemesis).includes(
      '<div class="kpi-label">Current Nemesis</div><div class="kpi-value">None</div>',
    ),
  );
  assert.ok(buildSeasonRecapMarkdown(noNemesis).includes('- **Current Nemesis:** None'));

  // Null or zero-match conquestSummary -> omitted cleanly
  const noConquest = makeRecapReport({ conquestSummary: null });
  assert.equal(buildSeasonRecapHtml(noConquest).includes('Opponent Conquest'), false);
  assert.equal(buildSeasonRecapMarkdown(noConquest).includes('Opponent Conquest'), false);

  const zeroMatchConquest = makeRecapReport({
    conquestSummary: {
      ...withNemesis.conquestSummary!,
      totalMatches: 0,
    },
  });
  assert.equal(buildSeasonRecapHtml(zeroMatchConquest).includes('Opponent Conquest'), false);
  assert.equal(buildSeasonRecapMarkdown(zeroMatchConquest).includes('Opponent Conquest'), false);
});

test('R834: HTML and Markdown exports format Manager Style Fingerprint axes as /100, render Markdown Attack vs Defence summary without monthlyPoints, and emit Fast Sync notices', () => {
  const fullReport = makeRecapReport({
    statsPending: false,
    managerReportCard: {
      statsPending: false,
      overallScore: 81,
      overallGrade: 'A',
      availableSubjectCount: 6,
      totalSubjectCount: 6,
      strongest: {
        id: 'youth_pathway',
        label: 'Youth Pathway',
        weight: 0.16,
        available: true,
        score: 88,
        grade: 'S',
        rationale: '28% U21 minutes share across 4 youth players (7.12 avg rating).',
      },
      weakest: null,
      subjects: [
        {
          id: 'youth_pathway',
          label: 'Youth Pathway',
          weight: 0.16,
          available: true,
          score: 88,
          grade: 'S',
          rationale: '28% U21 minutes share across 4 youth players (7.12 avg rating).',
        },
      ],
      fingerprint: {
        archetype: 'Academy Architect',
        summary: 'Develops U21 talent while growing long-term squad value.',
        axes: [
          {
            id: 'youth_recruitment',
            label: 'Youth Recruitment',
            shortLabel: 'Youth Rec.',
            value: 74,
          },
          { id: 'signing_hit_rate', label: 'Signing Hit Rate', shortLabel: 'Hit Rate', value: 82 },
          { id: 'squad_growth', label: 'Squad Growth', shortLabel: 'Growth', value: 69 },
          {
            id: 'u21_minutes_share',
            label: 'U21 Minutes Share',
            shortLabel: 'U21 Mins',
            value: 91,
          },
          { id: 'core_retention', label: 'Core Retention', shortLabel: 'Retention', value: 78 },
          {
            id: 'veteran_minutes_share',
            label: 'Veteran Minutes Share',
            shortLabel: 'Vet. Mins',
            value: 34,
          },
        ],
      },
    },
    dataGraphics: {
      clubName: 'KVV Zelzate',
      competitiveCount: 0,
      goalMargins: [],
      maxAbsMargin: 0,
      monthlyPoints: [],
      rollingPpg: [],
      rollingWindowSize: 6,
      rollingPeakPpg: null,
      rollingLowPpg: null,
      leagueAvgPpg: null,
      leagueLeaderPpg: null,
      leagueLeaderName: null,
      attackDefenceScatter: [
        {
          id: 'c1',
          clubName: 'KVV Zelzate',
          clubUid: 1,
          position: 2,
          played: 30,
          goalsFor: 58,
          goalsAgainst: 31,
          points: 60,
          isManagedClub: true,
        },
        {
          id: 'c2',
          clubName: 'RWDM',
          clubUid: 2,
          position: 1,
          played: 30,
          goalsFor: 64,
          goalsAgainst: 27,
          points: 66,
          isManagedClub: false,
        },
      ],
      medianGoalsFor: 61,
      medianGoalsAgainst: 29,
    },
  });

  const fullHtml = buildSeasonRecapHtml(fullReport);
  assert.equal(fullHtml.includes('class="fast-sync-notice"'), false);
  for (const axis of fullReport.managerReportCard!.fingerprint.axes) {
    assert.ok(
      fullHtml.includes(`<span>${axis.label}</span><span class="num">${axis.value}/100</span>`),
      `HTML must render ${axis.label} as ${axis.value}/100`,
    );
    assert.equal(
      fullHtml.includes(`<span>${axis.label}</span><span class="num">${axis.value}%</span>`),
      false,
      `HTML must not append % to ${axis.label}`,
    );
  }
  // True percentage in Youth Pathway rationale stays intact
  assert.ok(fullHtml.includes('28% U21 minutes share'));

  const fullMd = buildSeasonRecapMarkdown(fullReport);
  assert.equal(fullMd.includes('> **Fast Sync:**'), false);
  for (const axis of fullReport.managerReportCard!.fingerprint.axes) {
    assert.ok(fullMd.includes(`| ${axis.label} | ${axis.value}/100 |`));
    assert.equal(fullMd.includes(`| ${axis.label} | ${axis.value}% |`), false);
  }
  // Markdown Data Graphics renders even when monthlyPoints is empty because attackDefenceScatter has data
  assert.ok(fullMd.includes('## Season Data Graphics Summary'));
  assert.ok(fullMd.includes('### League Attack vs Defence (GF vs GA)'));
  assert.ok(fullMd.includes('- **Clubs Compared:** 2'));
  assert.ok(fullMd.includes('- **League Median:** 61 GF / 29 GA'));
  assert.ok(fullMd.includes('- **KVV Zelzate:** #2 (58 GF / 31 GA, 60 pts)'));

  // Fast Sync report renders disclaimers in Season Recap and Save Chronicle HTML & Markdown without blocking export
  const fastReport = makeRecapReport({
    statsPending: true,
    record: {
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      cleanSheets: 0,
      ppg: null,
    },
    headline:
      "Fast Sync loaded KVV Zelzate's squad — run a Full Sync to unlock match records, club awards, and player season grades.",
    awards: [],
    squadGrades: [],
    loanedOutGrades: [],
    managerReportCard: {
      statsPending: true,
      overallScore: null,
      overallGrade: null,
      availableSubjectCount: 1,
      totalSubjectCount: 6,
      strongest: null,
      weakest: null,
      subjects: [
        {
          id: 'loanees',
          label: 'Loanees',
          weight: 0.12,
          available: false,
          score: null,
          grade: null,
          rationale: 'Loanee match records and ratings await a Full Sync.',
        },
      ],
      fingerprint: {
        archetype: 'Balanced Builder',
        summary: 'Style fingerprint awaits match minutes and ratings from a Full Sync.',
        statsPending: true,
        axes: [
          {
            id: 'youth_recruitment',
            label: 'Youth Recruitment',
            shortLabel: 'Youth Rec.',
            value: 66,
          },
          {
            id: 'signing_hit_rate',
            label: 'Signing Hit Rate',
            shortLabel: 'Hit Rate',
            value: 0,
            pending: true,
          },
        ],
      },
    },
  });

  const fastHtml = buildSeasonRecapHtml(fastReport);
  assert.ok(fastHtml.includes('class="fast-sync-notice"'));
  assert.equal(fastHtml.includes('0W-0D-0L competitive record across 0 matches'), false);
  assert.equal(
    fastHtml.includes('<svg class="radar-svg"'),
    false,
    'Fast Sync HTML must omit collapsed radar SVG',
  );
  assert.ok(fastHtml.includes('<span>Signing Hit Rate</span><span class="num">Pending</span>'));
  assert.ok(fastHtml.includes('<span>Youth Recruitment</span><span class="num">66/100</span>'));

  const fastMd = buildSeasonRecapMarkdown(fastReport);
  assert.ok(fastMd.includes('> **Fast Sync:**'));
  assert.equal(fastMd.includes('0W-0D-0L competitive record across 0 matches'), false);
  assert.ok(fastMd.includes('| Signing Hit Rate | Pending |'));
  assert.ok(fastMd.includes('| Youth Recruitment | 66/100 |'));

  const fastChronicleHtml = buildSaveChronicleHtml({
    clubName: 'KVV Zelzate',
    saveDate: '15/05/2028',
    chapters: [makeChapter()],
    recap: fastReport,
  });
  assert.ok(fastChronicleHtml.includes('class="fast-sync-notice"'));

  const fastChronicleMd = buildSaveChronicleMarkdown({
    clubName: 'KVV Zelzate',
    saveDate: '15/05/2028',
    chapters: [makeChapter()],
    recap: fastReport,
  });
  assert.ok(fastChronicleMd.includes('> **Fast Sync:**'));
});

test('R883: Save Chronicle HTML and Markdown exports in All Clubs mode include Road to Here and group chapters by club spell', () => {
  const wrexhamChapter = makeChapter({
    chapter: {
      ...makeChapter().chapter,
      id: 'ch-wrx',
      clubScope: 'wrexham afc',
      title: 'Title Run at the Racecourse',
      kicker: '2025/26',
    },
    clubName: 'Wrexham AFC',
    divisionName: 'National League',
  });
  const coventryChapter = makeChapter({
    chapter: {
      ...makeChapter().chapter,
      id: 'ch-cov',
      clubScope: 'coventry city',
      title: 'First Winter in the Championship',
      kicker: '2028/29',
    },
    clubName: 'Coventry City',
    divisionName: 'Championship',
  });
  const careerSpells = [
    {
      id: 'wrexham afc::0',
      clubName: 'Wrexham AFC',
      clubScope: 'wrexham afc',
      spellIndex: 0,
      divisionName: 'National League',
      divisions: ['National League'],
      divisionSpanLabel: 'National League',
      startDate: '01/08/2025',
      endDate: '15/05/2026',
      seasonSpanLabel: '2025/26',
      snapshotCount: 2,
      finalLeaguePosition: 1,
      finalPoints: 98,
      balanceChange: null,
      milestones: [
        { id: 'title', kind: 'title' as const, label: 'Title Finish', tone: 'emerald' as const },
      ],
      isCurrent: false,
    },
    {
      id: 'coventry city::1',
      clubName: 'Coventry City',
      clubScope: 'coventry city',
      spellIndex: 1,
      divisionName: 'Championship',
      divisions: ['Championship'],
      divisionSpanLabel: 'Championship',
      startDate: '10/01/2029',
      endDate: '10/01/2029',
      seasonSpanLabel: '2028/29',
      snapshotCount: 1,
      finalLeaguePosition: 7,
      finalPoints: 42,
      balanceChange: null,
      milestones: [
        {
          id: 'club_move',
          kind: 'club_move' as const,
          label: 'Club Move',
          tone: 'amber' as const,
        },
      ],
      isCurrent: true,
    },
  ];

  const html = buildSaveChronicleHtml({
    clubName: 'Coventry City',
    saveDate: '10/01/2029',
    chapters: [wrexhamChapter, coventryChapter],
    scope: 'all',
    careerSpells,
  });
  assert.ok(html.includes('All-Clubs Save Chronicle'));
  assert.ok(html.includes('Road to Here · 2 Club Spells'));
  assert.ok(html.includes('Wrexham AFC'));
  assert.ok(html.includes('National League'));
  assert.ok(html.includes('Title Finish'));
  assert.ok(html.includes('Title Run at the Racecourse'));
  assert.ok(html.includes('First Winter in the Championship'));
  assert.ok(html.includes('2 Chapters · 2 Clubs'));
  assert.ok(
    html.indexOf('Title Run at the Racecourse') < html.indexOf('First Winter in the Championship'),
  );

  const md = buildSaveChronicleMarkdown({
    clubName: 'Coventry City',
    saveDate: '10/01/2029',
    chapters: [wrexhamChapter, coventryChapter],
    scope: 'all',
    careerSpells,
  });
  assert.ok(md.includes('# Coventry City — All-Clubs Save Chronicle'));
  assert.ok(md.includes('## Road to Here'));
  assert.ok(
    md.includes('| Wrexham AFC | National League | 2025/26 | 1st (98 pts) | Title Finish |'),
  );
  assert.ok(md.includes('## Wrexham AFC (National League)'));
  assert.ok(md.includes('### Title Run at the Racecourse'));
  assert.ok(md.includes('## Coventry City (Championship)'));
  assert.ok(md.includes('### First Winter in the Championship'));
});

test('R949: buildSeasonRecapHtml and buildSeasonRecapMarkdown include escaped Match of the Season spotlight when pinned and omit when unpinned', () => {
  const pinnedReport = makeRecapReport({
    matchOfTheSeason: {
      matchId: 'm-cup-final',
      opponent: 'Arsenal <FC> & Co',
      score: '3 - 2',
      result: 'W',
      venue: 'A',
      competition: 'FA Cup Final',
      date: '2027-05-16',
      xGFor: 2.41,
      xGAgainst: 1.88,
      wentToExtraTime: true,
      managerNote: 'Switched to 4-2-3-1 <script>alert(1)</script> & stole it late.',
    },
  });

  const html = buildSeasonRecapHtml(pinnedReport);
  assert.ok(html.includes('Match of the Season · Pinned from Match Log'));
  assert.ok(html.includes('3 - 2 vs Arsenal &lt;FC&gt; &amp; Co (A) AET'));
  assert.ok(html.includes('FA Cup Final · 2027-05-16 · 2.41 xG vs 1.88 xGA'));
  assert.ok(
    html.includes('Switched to 4-2-3-1 &lt;script&gt;alert(1)&lt;/script&gt; &amp; stole it late.'),
  );
  assert.equal(html.includes('<script>alert(1)</script>'), false);

  const md = buildSeasonRecapMarkdown(pinnedReport);
  assert.ok(md.includes('## Match of the Season'));
  assert.ok(md.includes('- **Fixture:** 3 - 2 vs Arsenal <FC> & Co (A) AET'));
  assert.ok(md.includes('- **Context:** FA Cup Final · 2027-05-16 · 2.41 xG vs 1.88 xGA'));
  assert.ok(md.includes('> "Switched to 4-2-3-1 <script>alert(1)</script> & stole it late."'));

  // Omitted cleanly when unpinned
  const unpinnedReport = makeRecapReport({ matchOfTheSeason: null });
  assert.equal(buildSeasonRecapHtml(unpinnedReport).includes('Match of the Season'), false);
  assert.equal(buildSeasonRecapMarkdown(unpinnedReport).includes('## Match of the Season'), false);
});
