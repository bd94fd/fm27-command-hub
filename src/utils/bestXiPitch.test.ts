/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  compareBestXiFormations,
  escapeBestXiHtml,
  formatBestXiMarkdownTable,
  formatShortPitchName,
  renderBestXiPitchSvgString,
  resolveBestXiFormation,
  selectBestXiLineup,
} from './bestXiPitch';
import { FORMATION_SLOT_COORDS } from './formationCoords';
import {
  buildSaveChronicleHtml,
  buildSaveChronicleMarkdown,
  buildSeasonRecapHtml,
  buildSeasonRecapMarkdown,
} from './chronicleExport';
import { buildSeasonRecapReport } from './seasonRecapAwards';
import type { PlayerRecord } from '../types/fm27';

function makeSquadPlayer(
  uid: number,
  name: string,
  position: string,
  overrides: Partial<PlayerRecord> = {},
): PlayerRecord & { uid: number } {
  return {
    id: `p-${uid}`,
    uid,
    number: uid % 99,
    name,
    age: 24,
    position,
    ability: 3.5,
    potential: 4.0,
    wagePw: 12000,
    expires: '30/06/2029',
    marketValue: 5_000_000,
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    ipRole: 'Ball Playing Defender',
    oopRole: 'Centre-Back',
    condition: 96,
    morale: 'Good',
    apps: '28',
    minutes: 2200,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.06,
    assists: 3,
    xA: 2.0,
    xAPer90: 0.08,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 60,
    intPer90: 1.2,
    tckPct: 70,
    rating: 7.25,
    notes: '',
    attributes: {},
    ...overrides,
  };
}

function makeFullSquad(): Array<PlayerRecord & { uid: number }> {
  return [
    makeSquadPlayer(1, 'Koen Casteels', 'GK', { rating: 7.3, minutes: 2700 }),
    makeSquadPlayer(2, 'Timothy Castagne', 'D (R)', { rating: 7.2, minutes: 2400 }),
    makeSquadPlayer(3, 'Jan Vertonghen', 'D (C)', { rating: 7.4, minutes: 2600 }),
    makeSquadPlayer(4, 'Wout Faes', 'D (C)', { rating: 7.15, minutes: 2500 }),
    makeSquadPlayer(5, 'Maxim De Cuyper', 'D (L)', { rating: 7.35, minutes: 2450 }),
    makeSquadPlayer(6, 'Amadou Onana', 'DM', { rating: 7.3, minutes: 2550 }),
    makeSquadPlayer(7, 'Youri Tielemans', 'M (C)', { rating: 7.5, minutes: 2600 }),
    makeSquadPlayer(8, 'Kevin De Bruyne', 'AM (C)', { rating: 7.8, minutes: 2300 }),
    makeSquadPlayer(9, 'Jeremy Doku', 'AM (R)', { rating: 7.45, minutes: 2200 }),
    makeSquadPlayer(10, 'Leandro Trossard', 'AM (L)', { rating: 7.4, minutes: 2150 }),
    makeSquadPlayer(11, 'Romelu Lukaku', 'ST (C)', { rating: 7.6, minutes: 2400, goals: 22 }),
    makeSquadPlayer(12, 'Trialist Bench', 'ST (C)', { onTrial: true, rating: 8.5, minutes: 3000 }),
  ];
}

describe('bestXiPitch (R716)', () => {
  test('resolveBestXiFormation resolves known formations and falls back to 4-3-3 DM Wide', () => {
    assert.equal(resolveBestXiFormation('4-2-3-1 DM AM Wide'), '4-2-3-1 DM AM Wide');
    assert.equal(resolveBestXiFormation('4-3-3 DM Wide'), '4-3-3 DM Wide');
    assert.equal(resolveBestXiFormation('Unknown-9-9-9'), '4-3-3 DM Wide');
    assert.equal(resolveBestXiFormation(null), '4-3-3 DM Wide');
  });

  test('formatShortPitchName compacts multi-word names safely', () => {
    assert.equal(formatShortPitchName('Kevin De Bruyne'), 'K. De Bruyne');
    assert.equal(formatShortPitchName('Neymar'), 'Neymar');
    assert.equal(formatShortPitchName(''), 'Player');
  });

  test('selectBestXiLineup selects 11 permanent players, excludes trialists, and flags new arrivals', () => {
    const squad = makeFullSquad();
    const lineup = selectBestXiLineup(squad, {
      tacticFormation: '4-3-3 DM Wide',
      arrivalUids: new Set([5, 11]),
    });

    assert.ok(lineup);
    assert.equal(lineup.formation, '4-3-3 DM Wide');
    assert.equal(lineup.slots.length, 11);
    assert.equal(lineup.newArrivalCount, 2);
    assert.ok(
      lineup.slots.every((s) => s.uid !== 12),
      'trialists must be excluded',
    );
    assert.ok(
      lineup.slots.some((s) => s.uid === 11 && s.isNewArrival),
      'arrival UID should be flagged',
    );
    assert.equal(lineup.slots.find((s) => s.label === 'GK')?.uid, 1);
  });

  test('selectBestXiLineup returns null when fewer than 11 eligible players exist', () => {
    const small = [
      makeSquadPlayer(1, 'Solo Keeper', 'GK'),
      makeSquadPlayer(2, 'Solo Striker', 'ST (C)'),
    ];
    const lineup = selectBestXiLineup(small, { tacticFormation: '4-4-2' });
    assert.equal(lineup, null);
  });

  test('renderBestXiPitchSvgString escapes XSS payloads, omits external URLs, and has zero raw CA/PA', () => {
    const squad = makeFullSquad();
    squad[10] = makeSquadPlayer(11, '<script>alert("x")</script>', 'ST (C)', {
      rating: 7.7,
      minutes: 2500,
    });
    const lineup = selectBestXiLineup(squad, {
      tacticFormation: '4-3-3 DM Wide',
      arrivalUids: new Set([11]),
    });
    assert.ok(lineup);

    const svg = renderBestXiPitchSvgString(lineup, { title: 'Season <Best> XI' });
    assert.match(svg, /<svg /);
    assert.ok(!svg.includes('<script>'), 'script tags must be escaped');
    assert.ok(svg.includes('&lt;script&gt;'), 'escaped entity should be present');
    const withoutXmlns = svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '');
    assert.ok(!/https?:\/\//i.test(withoutXmlns), 'inline SVG must make zero external requests');
    assert.ok(!/\bCA\s*[:=]|\bPA\s*[:=]/i.test(svg), 'must contain zero raw CA/PA');
    assert.equal(escapeBestXiHtml('A & B "C" <D>'), 'A &amp; B &quot;C&quot; &lt;D&gt;');
  });

  test('formatBestXiMarkdownTable and chronicleExport embed Best XI SVG and Markdown table', () => {
    const squad = makeFullSquad();
    const recap = buildSeasonRecapReport({
      clubName: 'KVV Zelzate',
      saveDate: '15/05/2027',
      players: squad,
      matches: [],
      tacticFormation: '4-3-3 DM Wide',
      isFastSync: false,
    });
    assert.ok(recap.bestXi);
    assert.equal(recap.bestXi.slots.length, 11);

    const mdTable = formatBestXiMarkdownTable(recap.bestXi).join('\n');
    assert.match(mdTable, /\| Pos \| Player \| Rating \| Mins \| G\/A \|/);
    assert.match(mdTable, /Romelu Lukaku/);

    const recapHtml = buildSeasonRecapHtml(recap);
    assert.match(recapHtml, /<svg /);
    assert.match(recapHtml, /Season Best XI/);

    const recapMd = buildSeasonRecapMarkdown(recap);
    assert.match(recapMd, /## Season Best XI \(4-3-3 DM Wide\)/);
    assert.match(recapMd, /Romelu Lukaku/);

    const chapterHtml = buildSaveChronicleHtml({
      clubName: 'KVV Zelzate',
      saveDate: '15/05/2027',
      recap,
      chapters: [
        {
          chapter: {
            id: 'ch-1',
            clubScope: 'kvv_zelzate',
            title: 'Title Charge',
            kicker: 'Chapter 1',
            pullQuote: 'A historic run.',
            body: 'Body text.',
            startDate: '01/08/2026',
            endDate: '15/05/2027',
            sortOrder: 0,
            createdAt: '2027-05-15T10:00:00Z',
            updatedAt: '2027-05-15T10:00:00Z',
          },
          dateRangeLabel: '01/08/2026 → 15/05/2027',
          snapshotCount: 2,
          latestSnapshotDate: '15/05/2027',
          leagueFinish: { position: 1, points: 78 },
          leaguePositionSwing: { from: 4, to: 1, delta: 3 },
          record: {
            played: 30,
            wins: 24,
            draws: 6,
            losses: 0,
            goalsFor: 68,
            goalsAgainst: 18,
            cleanSheets: 16,
            ppg: 2.6,
          },
          biggestWin: null,
          longestUnbeatenRun: 30,
          arrivals: [],
          departures: [],
          balanceChange: null,
          milestones: [],
          bestXi: recap.bestXi,
        },
      ],
    });
    assert.match(chapterHtml, /Chapter Best XI/);
    assert.match(chapterHtml, /<svg /);

    const chapterMd = buildSaveChronicleMarkdown({
      clubName: 'KVV Zelzate',
      saveDate: '15/05/2027',
      recap,
      chapters: [
        {
          chapter: {
            id: 'ch-1',
            clubScope: 'kvv_zelzate',
            title: 'Title Charge',
            kicker: 'Chapter 1',
            pullQuote: '',
            body: '',
            startDate: '01/08/2026',
            endDate: '15/05/2027',
            sortOrder: 0,
            createdAt: '2027-05-15T10:00:00Z',
            updatedAt: '2027-05-15T10:00:00Z',
          },
          dateRangeLabel: '01/08/2026 → 15/05/2027',
          snapshotCount: 2,
          latestSnapshotDate: '15/05/2027',
          leagueFinish: null,
          leaguePositionSwing: null,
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
          biggestWin: null,
          longestUnbeatenRun: 0,
          arrivals: [],
          departures: [],
          balanceChange: null,
          milestones: [],
          bestXi: recap.bestXi,
        },
      ],
    });
    assert.match(chapterMd, /### Chapter Best XI \(4-3-3 DM Wide\)/);
  });

  test('R767: compareBestXiFormations evaluates all 7 presets, sorts descending, flags optimal/active, and breaks ties deterministically', () => {
    const squad = makeFullSquad();
    const comparison = compareBestXiFormations(squad, { tacticFormation: '4-4-2' });
    assert.ok(comparison);
    assert.equal(comparison.rankings.length, Object.keys(FORMATION_SLOT_COORDS).length);
    assert.equal(comparison.rankings.length, 7);
    assert.equal(comparison.activeFormation, '4-4-2');

    // Descending totalScore order
    for (let i = 1; i < comparison.rankings.length; i += 1) {
      assert.ok(
        comparison.rankings[i - 1].totalScore >= comparison.rankings[i].totalScore,
        'rankings must be sorted by totalScore descending',
      );
    }

    // Optimal and active tactic flags
    assert.equal(comparison.rankings[0].isOptimal, true);
    assert.equal(comparison.rankings[0].formation, comparison.optimalFormation);
    assert.equal(
      comparison.rankings.filter((r) => r.isOptimal).length,
      1,
      'exactly one formation should be flagged optimal',
    );
    const activeRank = comparison.rankings.find((r) => r.isActiveTactic);
    assert.ok(activeRank);
    assert.equal(activeRank.formation, '4-4-2');
    assert.equal(activeRank.deltaVsActive, 0);
    assert.equal(
      comparison.rankings[0].deltaVsActive,
      comparison.rankings[0].totalScore - activeRank.totalScore,
    );

    // Tie-breaking: uniform multi-position squad scores identically across formations -> active tactic wins tie
    const versatileSquad = Array.from({ length: 11 }, (_, idx) =>
      makeSquadPlayer(
        100 + idx,
        idx === 0 ? 'Keeper One' : `Versatile ${idx}`,
        idx === 0 ? 'GK' : 'D/WB/DM/M/AM/ST (RLC)',
        { rating: 7.2, minutes: 2000, goals: 3, assists: 3, ability: 3.5 },
      ),
    );
    const tied = compareBestXiFormations(versatileSquad, { tacticFormation: '3-5-2' });
    assert.ok(tied);
    assert.equal(tied.rankings[0].formation, '3-5-2');
    assert.equal(tied.rankings[0].isOptimal, true);
    assert.equal(tied.rankings[0].isActiveTactic, true);

    // Fewer than 11 eligible players returns null
    assert.equal(compareBestXiFormations(squad.slice(0, 5)), null);
  });

  test('R859: selectBestXiLineup renders 11 distinct players when multiple candidates have uid 0 and ignores arrivalUids 0', () => {
    const baseSquad = makeFullSquad().slice(0, 11);
    const withZeroUids = baseSquad.map((p, idx) => (idx < 4 ? { ...p, uid: 0 } : p));

    const lineup = selectBestXiLineup(withZeroUids, {
      tacticFormation: '4-3-3 DM Wide',
      arrivalUids: new Set([0]),
    });

    assert.ok(lineup, 'should return a valid 11-slot BestXiLineup instead of null');
    assert.equal(lineup.slots.length, 11);
    const uniqueNames = new Set(lineup.slots.map((s) => s.name));
    assert.equal(uniqueNames.size, 11, 'every starter must be distinct');
    const zeroUidStarters = lineup.slots.filter((s) => s.uid === 0);
    assert.equal(zeroUidStarters.length, 4);
    for (const starter of zeroUidStarters) {
      assert.equal(starter.isNewArrival, false, 'uid 0 starter must not match arrivalUids 0');
    }
    assert.equal(lineup.hasNewArrivals, false);
    assert.equal(lineup.newArrivalCount, 0);
  });
});
