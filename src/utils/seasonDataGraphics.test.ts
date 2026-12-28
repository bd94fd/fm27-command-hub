/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isCanonicalChartHex } from '../design/chartTokens';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { LeagueTableRow } from '../types/fmSave';
import { buildSeasonRecapHtml, buildSeasonRecapMarkdown } from './chronicleExport';
import { buildSeasonDataGraphics } from './seasonDataGraphics';
import {
  renderAttackDefenceScatterSvgString,
  renderGoalMarginStripSvgString,
  renderManagerFingerprintRadarSvgString,
  renderMonthlyPointsSvgString,
  renderRollingPpgWaveSvgString,
} from './seasonDataGraphicsSvg';
import { buildSeasonRecapReport, enrichSeasonRecapForExport } from './seasonRecapAwards';

function makeMatch(id: number, overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: `m-${id}`,
    eventNumber: id,
    date: `0${Math.min(9, id)}/10/2026`,
    opponent: `Opponent ${id}`,
    competition: 'Premier League',
    venue: id % 2 === 0 ? 'A' : 'H',
    score: '2-1',
    result: 'W',
    xGFor: 1.8,
    xGAgainst: 0.9,
    possession: 56,
    shotsFor: '14 (6)',
    shotsAgainst: '8 (3)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 84,
    goalTimeline: '',
    potm: 'Jamie Tartt',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

function makeLeagueRows(): LeagueTableRow[] {
  return [
    {
      position: 1,
      clubUid: 1,
      clubName: 'AFC Richmond',
      played: 10,
      won: 7,
      drawn: 2,
      lost: 1,
      goalsFor: 21,
      goalsAgainst: 8,
      goalDifference: 13,
      points: 23,
      form: ['W', 'W', 'D', 'W', 'W'],
    },
    {
      position: 2,
      clubUid: 2,
      clubName: 'Arsenal',
      played: 10,
      won: 6,
      drawn: 3,
      lost: 1,
      goalsFor: 19,
      goalsAgainst: 9,
      goalDifference: 10,
      points: 21,
      form: ['W', 'D', 'W', 'W', 'D'],
    },
    {
      position: 3,
      clubUid: 3,
      clubName: 'West Ham',
      played: 10,
      won: 4,
      drawn: 3,
      lost: 3,
      goalsFor: 13,
      goalsAgainst: 12,
      goalDifference: 1,
      points: 15,
      form: ['L', 'W', 'D', 'W', 'L'],
    },
    {
      position: 4,
      clubUid: 4,
      clubName: 'Luton',
      played: 10,
      won: 2,
      drawn: 2,
      lost: 6,
      goalsFor: 8,
      goalsAgainst: 19,
      goalDifference: -11,
      points: 8,
      form: ['L', 'L', 'D', 'L', 'W'],
    },
  ];
}

function makeEightSeasonMatches(): MatchLogEntry[] {
  return [
    makeMatch(1, { date: '15/08/2026', score: '3-0', result: 'W', opponent: 'Luton' }),
    makeMatch(2, { date: '22/08/2026', score: '1-1', result: 'D', opponent: 'West Ham' }),
    makeMatch(3, { date: '12/09/2026', score: '0-2', result: 'L', opponent: 'Arsenal' }),
    makeMatch(4, { date: '19/09/2026', score: '2-1', result: 'W', opponent: 'Everton' }),
    makeMatch(5, { date: '26/09/2026', score: '4-1', result: 'W', opponent: 'Fulham' }),
    makeMatch(6, { date: '03/10/2026', score: '2-0', result: 'W', opponent: 'Brentford' }),
    makeMatch(7, { date: '17/10/2026', score: '1-0', result: 'W', opponent: 'Wolves' }),
    makeMatch(8, { date: '24/10/2026', score: '2-2', result: 'D', opponent: 'Chelsea' }),
    // Friendly & prior-season matches must be ignored
    makeMatch(99, {
      date: '20/07/2026',
      competition: 'Club Friendly',
      score: '5-0',
      result: 'W',
      opponent: 'Friendly XI',
    }),
    makeMatch(100, {
      date: '10/05/2025',
      competition: 'Premier League',
      score: '0-4',
      result: 'L',
      opponent: 'Old Season FC',
    }),
  ];
}

function assertAllSvgHexCanonical(svg: string): void {
  const hexes = svg.match(/#[0-9a-fA-F]{3,6}\b/g) ?? [];
  for (const hex of hexes) {
    assert.equal(isCanonicalChartHex(hex), true, `non-canonical hex ${hex} found in SVG`);
  }
}

describe('buildSeasonDataGraphics', () => {
  test('computes goal margins, monthly points, 6-match rolling PPG, and GF vs GA scatter', () => {
    const graphics = buildSeasonDataGraphics({
      clubName: 'AFC Richmond',
      saveDate: '30/10/2026',
      matches: makeEightSeasonMatches(),
      leagueRows: makeLeagueRows(),
    });

    assert.equal(graphics.competitiveCount, 8);
    assert.equal(graphics.goalMargins.length, 8);
    assert.equal(graphics.maxAbsMargin, 3);
    assert.equal(graphics.goalMargins[0].margin, 3);
    assert.equal(graphics.goalMargins[2].margin, -2);

    assert.equal(graphics.monthlyPoints.length, 3);
    assert.equal(graphics.monthlyPoints[0].monthKey, '2026-08');
    assert.equal(graphics.monthlyPoints[0].points, 4);
    assert.equal(graphics.monthlyPoints[1].monthKey, '2026-09');
    assert.equal(graphics.monthlyPoints[1].points, 6);
    assert.equal(graphics.monthlyPoints[2].monthKey, '2026-10');
    assert.equal(graphics.monthlyPoints[2].points, 7);

    // 8 matches => 3 rolling 6-match windows (M6, M7, M8)
    assert.equal(graphics.rollingPpg.length, 3);
    assert.equal(graphics.rollingPpg[0].matchNumber, 6);
    assert.equal(graphics.rollingPpg[0].windowPoints, 13);
    assert.ok(graphics.rollingPeakPpg !== null && graphics.rollingPeakPpg >= 2.0);
    assert.ok(graphics.leagueAvgPpg !== null);
    assert.equal(graphics.leagueLeaderPpg, 2.3);
    assert.equal(graphics.leagueLeaderName, 'AFC Richmond');

    assert.equal(graphics.attackDefenceScatter.length, 4);
    const managed = graphics.attackDefenceScatter.find((c) => c.isManagedClub);
    assert.ok(managed);
    assert.equal(managed.clubName, 'AFC Richmond');
    assert.ok(graphics.medianGoalsFor !== null);
    assert.ok(graphics.medianGoalsAgainst !== null);
  });

  test('returns clean fallbacks when fewer than 6 matches or no league rows exist', () => {
    const graphics = buildSeasonDataGraphics({
      clubName: 'AFC Richmond',
      saveDate: '30/08/2026',
      matches: makeEightSeasonMatches().slice(0, 3),
      leagueRows: null,
    });

    assert.equal(graphics.goalMargins.length, 3);
    assert.equal(graphics.rollingPpg.length, 0);
    assert.equal(graphics.rollingPeakPpg, null);
    assert.equal(graphics.attackDefenceScatter.length, 0);
    assert.equal(graphics.leagueAvgPpg, null);
    assert.equal(graphics.leagueLeaderPpg, null);
  });
});

describe('seasonDataGraphicsSvg renderers & chronicleExport integration', () => {
  test('all 5 pure SVG renderers produce canonical palette SVGs and handle empty datasets', () => {
    const graphics = buildSeasonDataGraphics({
      clubName: 'AFC <Richmond>',
      saveDate: '30/10/2026',
      matches: makeEightSeasonMatches(),
      leagueRows: makeLeagueRows(),
    });

    const svgs = [
      renderGoalMarginStripSvgString(graphics),
      renderMonthlyPointsSvgString(graphics),
      renderRollingPpgWaveSvgString(graphics),
      renderAttackDefenceScatterSvgString(graphics),
      renderManagerFingerprintRadarSvgString({
        archetype: 'Academy Architect',
        summary: 'Builds around U21 talent.',
        axes: [
          {
            id: 'youth_recruitment',
            label: 'Youth Recruitment',
            shortLabel: 'Youth Rec',
            value: 82,
          },
          { id: 'signing_hit_rate', label: 'Signing Hit Rate', shortLabel: 'Hit Rate', value: 74 },
          { id: 'squad_growth', label: 'Squad Growth', shortLabel: 'Growth', value: 78 },
          {
            id: 'u21_minutes_share',
            label: 'U21 Minutes Share',
            shortLabel: 'U21 Mins',
            value: 65,
          },
          { id: 'core_retention', label: 'Core Retention', shortLabel: 'Retention', value: 80 },
          {
            id: 'veteran_minutes_share',
            label: 'Veteran Minutes Share',
            shortLabel: 'Vet Mins',
            value: 30,
          },
        ],
      }),
    ];

    for (const svg of svgs) {
      assert.match(svg, /<svg\b/);
      assert.match(svg, /<\/svg>/);
      assertAllSvgHexCanonical(svg);
      assert.doesNotMatch(svg, /<Richmond>/);
    }

    // Empty fallbacks still produce valid HTML/SVG markup without throwing
    const emptyGraphics = buildSeasonDataGraphics({
      clubName: 'Empty FC',
      saveDate: '30/10/2026',
      matches: [],
      leagueRows: null,
    });
    assert.match(renderGoalMarginStripSvgString(emptyGraphics), /chart-card/);
    assert.match(renderMonthlyPointsSvgString(emptyGraphics), /chart-card/);
    assert.match(renderRollingPpgWaveSvgString(emptyGraphics), /chart-card/);
    assert.match(renderAttackDefenceScatterSvgString(emptyGraphics), /chart-card/);
  });

  test('buildSeasonRecapHtml and buildSeasonRecapMarkdown embed Manager Report Card and Data Graphics with Demo Mode & XSS protection', async () => {
    const players: PlayerRecord[] = [
      {
        id: 'p-1',
        uid: 1,
        number: 9,
        name: 'Jamie <script>alert(1)</script> Tartt',
        age: 23,
        position: 'ST (C)',
        ability: 4,
        potential: 4.5,
        wagePw: 18000,
        expires: '30/06/2029',
        nation: 'England',
        personality: 'Driven',
        status: 'Starter',
        rating: 7.45,
        apps: '10',
        minutes: 890,
        goals: 9,
        assists: 4,
        xG: 7.2,
        xGPer90: 0.72,
        xA: 3.1,
        xAPer90: 0.31,
        drbPer90: 2.1,
        prPassesPer90: 3.4,
        hdrPct: 48,
        intPer90: 0.4,
        tckPct: 60,
        attributes: {},
        ipRole: 'Advanced Forward',
        oopRole: 'Pressing Forward',
        notes: '',
      },
    ];

    const recapInput = {
      clubName: 'AFC <Richmond>',
      saveDate: '30/10/2026',
      players,
      matches: makeEightSeasonMatches(),
      isFastSync: false,
      leagueStanding: {
        competitionName: 'Premier League',
        position: 1,
        totalTeams: 20,
        played: 10,
        points: 23,
        goalDiff: 13,
        rows: makeLeagueRows(),
      },
      finances: {
        balance: 32_000_000,
        wagePayrollWeekly: 120_000,
        wageBudgetWeekly: 180_000,
      },
      governance: { boardConfidence: { available: true, grade: 'A', summary: 'Delighted' } },
    };
    const report = await enrichSeasonRecapForExport(buildSeasonRecapReport(recapInput), recapInput);

    const html = buildSeasonRecapHtml(report, { isDemoMode: true });
    assert.match(html, /Demo Mode/i);
    assert.match(html, /Manager Report Card/);
    assert.match(html, /Style Fingerprint/);
    assert.match(html, /Season Data Graphics/);
    assert.match(html, /<svg\b/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(html, /AFC <Richmond>/);

    const md = buildSeasonRecapMarkdown(report, { isDemoMode: true });
    assert.match(md, /## Manager Report Card/);
    assert.match(md, /### Manager Style Fingerprint/);
    assert.match(md, /## Season Data Graphics/);
    assert.match(md, /\| Month \| Played \| W-D-L \| Points \| PPG \|/);
    assert.match(md, /6-Match Rolling PPG Range/);
  });

  test('R859: excludes non-finite league points, deduplicates zero/null/duplicate scatter IDs, and guards NaN in SVG & Markdown renderers', async () => {
    const rows = makeLeagueRows();
    const malformedRows: LeagueTableRow[] = [
      { ...rows[0], clubUid: 0, clubName: 'Zero Alpha', points: 20 },
      { ...rows[1], clubUid: 0, clubName: 'Zero Beta', points: 15 },
      { ...rows[2], clubUid: null, clubName: 'Null Gamma', points: 12 },
      { ...rows[3], clubUid: 55, clubName: 'Dup One', points: 18 },
      { ...rows[3], clubUid: 55, clubName: 'Dup Two', points: 10 },
      { ...rows[0], clubUid: 99, clubName: 'NaN Points FC', points: Number.NaN },
      { ...rows[1], clubUid: 100, clubName: 'Inf Points FC', points: Infinity },
    ];

    const graphics = buildSeasonDataGraphics({
      clubName: 'Zero Alpha',
      saveDate: '30/10/2026',
      matches: makeEightSeasonMatches(),
      leagueRows: malformedRows,
    });

    assert.equal(graphics.attackDefenceScatter.length, 5);
    assert.ok(graphics.leagueAvgPpg !== null && Number.isFinite(graphics.leagueAvgPpg));
    assert.ok(graphics.leagueLeaderPpg !== null && Number.isFinite(graphics.leagueLeaderPpg));
    const scatterIds = graphics.attackDefenceScatter.map((c) => c.id);
    assert.deepEqual(scatterIds, ['row-0', 'row-1', 'row-2', 'club-55', 'row-4']);
    assert.equal(new Set(scatterIds).size, scatterIds.length);

    // When all rows have non-finite points, league benchmarks fall back to null
    const allBad = buildSeasonDataGraphics({
      clubName: 'NaN Points FC',
      saveDate: '30/10/2026',
      matches: makeEightSeasonMatches(),
      leagueRows: [{ ...rows[0], points: Number.NaN }],
    });
    assert.equal(allBad.leagueAvgPpg, null);
    assert.equal(allBad.leagueLeaderPpg, null);
    assert.equal(allBad.attackDefenceScatter.length, 0);

    // Direct SVG renderer call with corrupted NaN benchmarks emits zero NaN strings
    const corruptedGraphics = {
      ...graphics,
      leagueAvgPpg: Number.NaN,
      leagueLeaderPpg: Number.NaN,
      rollingPeakPpg: Number.NaN,
    };
    const svg = renderRollingPpgWaveSvgString(corruptedGraphics);
    assert.doesNotMatch(svg, /\bNaN\b/);
    assert.doesNotMatch(svg, /League avg/);

    // Direct Markdown export with NaN leagueAvgPpg and finite leagueLeaderPpg formats cleanly without NaN
    const partialNanInput = {
      clubName: 'AFC Richmond',
      saveDate: '30/10/2026',
      players: [],
      matches: makeEightSeasonMatches(),
      tacticFormation: '4-3-3 DM Wide',
      isFastSync: false,
      leagueStanding: {
        competitionName: 'Premier League',
        position: 1,
        totalTeams: 4,
        played: 10,
        points: 23,
        goalDiff: 13,
        rows,
      },
    };
    const reportWithPartialNaN = await enrichSeasonRecapForExport(
      buildSeasonRecapReport(partialNanInput),
      partialNanInput,
    );
    assert.ok(reportWithPartialNaN.dataGraphics);
    const mutatedReport = {
      ...reportWithPartialNaN,
      dataGraphics: {
        ...reportWithPartialNaN.dataGraphics,
        leagueAvgPpg: Number.NaN,
        leagueLeaderPpg: 2.4,
      },
    };
    const mdLeaderOnly = buildSeasonRecapMarkdown(mutatedReport);
    assert.doesNotMatch(mdLeaderOnly, /\bNaN\b/);
    assert.match(mdLeaderOnly, /\(Leader: 2\.40 PPG\)/);
    assert.doesNotMatch(mdLeaderOnly, /\(, Leader:/);
  });
});
