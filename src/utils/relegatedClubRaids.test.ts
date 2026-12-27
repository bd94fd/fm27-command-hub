/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { SaveHistoryPoint } from '../services/saveCache';
import type { DivisionBenchmarks } from '../types/fmSave';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import {
  buildRelegatedClubRaidAnalystPrompt,
  detectRelegatedClubRaids,
} from './relegatedClubRaids';
import { buildCompactDivisionClubs } from './saveHistoryPoint';

type SnapshotStub = Pick<SaveHistoryPoint, 'divisionName' | 'divisionClubs'>;

test('R524: detectRelegatedClubRaids flags clubs that dropped out of the same division and ignores promoted clubs', () => {
  const baseline: SnapshotStub = {
    divisionName: 'Premier Division',
    divisionClubs: [
      { clubUid: 101, clubName: 'Albion Rovers', position: 1, reputation: 7200 },
      { clubUid: 102, clubName: 'FC Northbridge', position: 4, reputation: 6800 },
      {
        clubUid: 103,
        clubName: 'Thornton United',
        position: 15,
        reputation: 5900,
        weeklyWageBill: 82_000,
        roster: [
          {
            uid: 901,
            name: 'Liam Carter',
            position: 'ST',
            positionGroup: 'FWD',
            age: 22,
            wagePw: 4200,
            contractEnd: '2029-06-30',
            marketValue: 600_000,
            abilityStars: 3.5,
            keyAttributes: [
              { key: 'finishing', label: 'Finishing', value: 15 },
              { key: 'pace', label: 'Pace', value: 16 },
            ],
          },
        ],
      },
      { clubUid: 104, clubName: 'Millbrook FC', position: 16, reputation: 5400 },
    ],
  };

  const current: SnapshotStub = {
    divisionName: 'Premier Division',
    divisionClubs: [
      // Albion Rovers left from 1st -> promoted, NOT relegated
      { clubUid: 102, clubName: 'FC Northbridge', position: 2, reputation: 6900 },
      { clubUid: 201, clubName: 'Newcomer Athletic', position: 10, reputation: 5200 },
    ],
  };

  const report = detectRelegatedClubRaids(baseline, current);

  assert.equal(report.available, true);
  assert.equal(report.sameDivision, true);
  assert.equal(report.relegatedClubs.length, 2);
  assert.deepEqual(
    report.relegatedClubs.map((c) => c.clubName),
    ['Millbrook FC', 'Thornton United'],
  );
  const thornton = report.relegatedClubs.find((c) => c.clubName === 'Thornton United');
  assert.ok(thornton);
  assert.equal(thornton.targets.length, 1);
  assert.equal(thornton.targets[0].name, 'Liam Carter');
  assert.equal(report.totalTargets, 1);

  const prompt = buildRelegatedClubRaidAnalystPrompt({
    managedClubName: 'FC Northbridge',
    club: thornton,
    divisionName: 'Premier Division',
    currencySymbol: '£',
  });
  assert.match(prompt, /Thornton United/);
  assert.match(prompt, /Liam Carter/);
  assert.doesNotMatch(prompt, /\b(CA|PA)\b/);
});

test('R524: detectRelegatedClubRaids falls back gracefully for legacy snapshots without divisionClubs or different divisions', () => {
  const legacyBaseline: SnapshotStub = {};
  const legacyCurrent: SnapshotStub = {};

  const legacyReport = detectRelegatedClubRaids(legacyBaseline, legacyCurrent);
  assert.equal(legacyReport.available, false);
  assert.ok(legacyReport.unavailableReason);
  assert.equal(legacyReport.relegatedClubs.length, 0);

  const promotedClubBaseline: SnapshotStub = {
    divisionName: 'Division Two',
    divisionClubs: [{ clubUid: 1, clubName: 'Club A', position: 1 }],
  };
  const promotedClubCurrent: SnapshotStub = {
    divisionName: 'Division One',
    divisionClubs: [{ clubUid: 1, clubName: 'Club A', position: 10 }],
  };
  const diffDivReport = detectRelegatedClubRaids(promotedClubBaseline, promotedClubCurrent);
  assert.equal(diffDivReport.available, false);
  assert.equal(diffDivReport.sameDivision, false);
  assert.match(diffDivReport.unavailableReason ?? '', /different divisions/i);

  const noDropBaseline: SnapshotStub = {
    divisionName: 'Premier Division',
    divisionClubs: [
      { clubUid: 1, clubName: 'Club A', position: 1 },
      { clubUid: 2, clubName: 'Club B', position: 16 },
    ],
  };
  const noDropCurrent: SnapshotStub = {
    divisionName: 'Premier Division',
    divisionClubs: [
      { clubUid: 1, clubName: 'Club A', position: 2 },
      { clubUid: 2, clubName: 'Club B', position: 15 },
    ],
  };
  const noDropReport = detectRelegatedClubRaids(noDropBaseline, noDropCurrent);
  assert.equal(noDropReport.available, true);
  assert.equal(noDropReport.relegatedClubs.length, 0);
});

test('R524: buildCompactDivisionClubs persists compact division club rosters from standings and clubSummaries', () => {
  const emptyGroup = { sampleSize: 0, medianWeeklyWage: 0, medianAttributes: {} };
  const benchmarks: DivisionBenchmarks = {
    competitionName: 'Premier Division',
    scope: 'division',
    clubCount: 2,
    byPositionGroup: {
      GK: emptyGroup,
      DEF: emptyGroup,
      MID: emptyGroup,
      FWD: emptyGroup,
    },
    clubSummaries: [
      {
        clubUid: 101,
        clubName: 'Albion Rovers',
        reputation: 7200,
        squadValue: 12_000_000,
        weeklyWageBill: 90_000,
        avgAge: 24.5,
        playerCount: 24,
        roster: [
          {
            uid: 801,
            name: 'Callum Ward',
            position: 'ST',
            positionGroup: 'FWD',
            age: 23,
            wagePw: 12_000,
            contractEnd: '2029-06-30',
            abilityStars: 4.0,
            keyAttributes: [{ key: 'finishing', label: 'Finishing', value: 16 }],
          },
        ],
      },
    ],
  };

  const decoded = {
    meta: { clubName: 'Albion Rovers', saveDate: '2028-05-01' },
    players: [],
    matches: [],
    leagueStanding: {
      competitionName: 'Premier Division',
      position: 1,
      totalTeams: 2,
      played: 10,
      won: 7,
      drawn: 2,
      lost: 1,
      goalsFor: 20,
      goalsAgainst: 8,
      goalDiff: 12,
      points: 23,
      nextOpponentStanding: null,
      top5: [],
      rows: [
        {
          position: 1,
          clubUid: 101,
          clubName: 'Albion Rovers',
          played: 10,
          won: 7,
          drawn: 2,
          lost: 1,
          goalsFor: 20,
          goalsAgainst: 8,
          goalDifference: 12,
          points: 23,
          form: ['W', 'W', 'D', 'W', 'W'],
        },
        {
          position: 2,
          clubUid: 102,
          clubName: 'Millbrook FC',
          played: 10,
          won: 2,
          drawn: 2,
          lost: 6,
          goalsFor: 7,
          goalsAgainst: 18,
          goalDifference: -11,
          points: 8,
          form: ['L', 'L', 'D', 'L', 'L'],
        },
      ],
    },
    divisionBenchmarks: benchmarks,
  } as unknown as DecodedFmSavePayload;

  const compact = buildCompactDivisionClubs(decoded);
  assert.equal(compact.length, 2);
  assert.equal(compact[0].reputation, 7200);
  assert.equal(compact[0].weeklyWageBill, 90_000);
  assert.equal(compact[0].roster?.length, 1);
  assert.equal(compact[1].clubName, 'Millbrook FC');
});

test('R587: detectRelegatedClubRaids applies top-3 promotion cutoff for >=8-club divisions, name fallbacks, and multi-player roster sorting', () => {
  const baseline: SnapshotStub = {
    divisionName: 'Championship',
    divisionClubs: [
      { clubUid: 1, clubName: 'First Place FC', position: 1, reputation: 7000 },
      { clubUid: 2, clubName: 'Second Place FC', position: 2, reputation: 6900 },
      { clubUid: 3, clubName: 'Playoff Winners', position: 3, reputation: 6800 },
      { clubUid: 4, clubName: 'Fourth Dropouts', position: 4, reputation: 6500 },
      { clubUid: 5, clubName: 'Staying By Name', position: 5, reputation: 6400 },
      { clubUid: null, clubName: 'Staying Null UID', position: 6, reputation: 6300 },
      { clubUid: 7, clubName: '   ', position: 7, reputation: 6100 },
      {
        clubUid: 8,
        clubName: 'Sorted Roster FC',
        position: 20,
        reputation: 5600,
        weeklyWageBill: 55_000,
        roster: [
          {
            uid: 1,
            name: 'Zack Alpha',
            position: 'CM',
            positionGroup: 'MID',
            age: 24,
            wagePw: 5_000,
            contractEnd: '2028-06-30',
            abilityStars: 3.0,
            keyAttributes: [],
          },
          {
            uid: 2,
            name: 'Adam Beta',
            position: 'ST',
            positionGroup: 'FWD',
            age: 22,
            wagePw: 5_000,
            contractEnd: '2028-06-30',
            abilityStars: 3.0,
            keyAttributes: [],
          },
          {
            uid: 3,
            name: 'Higher Wage Mid',
            position: 'DM',
            positionGroup: 'MID',
            age: 26,
            wagePw: 8_000,
            contractEnd: '2028-06-30',
            abilityStars: 3.0,
            keyAttributes: [],
          },
          {
            uid: 4,
            name: 'Star Forward',
            position: 'ST',
            positionGroup: 'FWD',
            age: 23,
            wagePw: 4_000,
            contractEnd: '2028-06-30',
            abilityStars: 4.5,
            keyAttributes: [],
          },
          {
            uid: 5,
            name: 'Unrated Youth',
            position: 'LB',
            positionGroup: 'DEF',
            age: 19,
            wagePw: undefined as unknown as number,
            contractEnd: '',
            keyAttributes: [],
          },
        ],
      },
      { clubUid: 9, clubName: 'Tie Rep High', position: 18, reputation: 5900 },
      { clubUid: 10, clubName: 'Tie Rep Low B', position: 18, reputation: 5500 },
      { clubUid: 11, clubName: 'Tie Rep Low A', position: 18, reputation: 5500 },
    ],
  };

  const current: SnapshotStub = {
    divisionName: 'Championship',
    divisionClubs: [
      // Different UID but matching normalized name keeps Staying By Name in division
      { clubUid: 999, clubName: '  staying by name ', position: 8, reputation: 6400 },
      // Null UID matched via normalized club name
      { clubUid: null, clubName: 'STAYING NULL UID', position: 9, reputation: 6300 },
      { clubUid: 300, clubName: 'Promoted In FC', position: 12, reputation: 5200 },
    ],
  };

  const report = detectRelegatedClubRaids(baseline, current);

  assert.equal(report.available, true);
  assert.equal(report.sameDivision, true);
  // Top-3 (positions 1, 2, 3) excluded by >= 8 club cutoff; 5 & 6 retained via name fallback
  assert.deepEqual(
    report.relegatedClubs.map((c) => c.clubName),
    [
      'Sorted Roster FC',
      'Tie Rep High',
      'Tie Rep Low A',
      'Tie Rep Low B',
      '   ',
      'Fourth Dropouts',
    ],
  );

  const sortedClub = report.relegatedClubs[0];
  assert.equal(sortedClub.clubName, 'Sorted Roster FC');
  assert.deepEqual(
    sortedClub.targets.map((t) => t.name),
    ['Star Forward', 'Higher Wage Mid', 'Adam Beta', 'Zack Alpha', 'Unrated Youth'],
  );
  assert.equal(report.totalTargets, 5);
});

test('R587: buildRelegatedClubRaidAnalystPrompt handles optional divisionName, missing position, empty targets, missing player fields, and 6-target cap', () => {
  const emptyPrompt = buildRelegatedClubRaidAnalystPrompt({
    managedClubName: 'FC Northbridge',
    club: {
      clubUid: null,
      clubName: 'Bare Club',
      previousPosition: null,
      reputation: null,
      weeklyWageBill: null,
      targets: [],
    },
  });
  assert.match(emptyPrompt, /newly relegated Bare Club for FC Northbridge\./);
  assert.doesNotMatch(emptyPrompt, /from /);
  assert.doesNotMatch(emptyPrompt, /finished #/);
  assert.doesNotMatch(emptyPrompt, /Visible roster candidates/);

  const sevenTargets = Array.from({ length: 7 }, (_, i) => ({
    uid: 500 + i,
    name: `Target ${i + 1}`,
    position: 'CM',
    positionGroup: 'MID' as const,
    age: i === 0 ? 0 : 21 + i,
    wagePw: i === 0 ? 0 : 1_500 * (i + 1),
    contractEnd: i === 0 ? '' : '2028-06-30',
    abilityStars: 3.5,
    keyAttributes: [],
  }));

  const fullPrompt = buildRelegatedClubRaidAnalystPrompt({
    managedClubName: 'FC Northbridge',
    club: {
      clubUid: 42,
      clubName: 'Seven Target FC',
      previousPosition: 18,
      reputation: 5400,
      weeklyWageBill: 45_000,
      targets: sevenTargets,
    },
    divisionName: 'League One',
    currencySymbol: '€',
  });
  assert.match(fullPrompt, /from League One \(finished #18\)/);
  assert.match(fullPrompt, /Target 1 \(CM, wage --\)/);
  assert.match(fullPrompt, /Target 6 \(CM, 26y, €9\.00K\/wk, exp 2028-06-30\)/);
  assert.doesNotMatch(fullPrompt, /Target 7/);
});

test('R615: detectRelegatedClubRaids excludes 6th-place playoff winners in >=12-club leagues and skips position: null clubs', () => {
  const baselineClubs = Array.from({ length: 14 }, (_, idx) => ({
    clubUid: 100 + idx,
    clubName:
      idx === 5 ? 'Playoff Winners FC' : idx === 13 ? 'Bottom Relegated FC' : `Club ${idx + 1}`,
    position: idx + 1,
    reputation: 6000 - idx * 100,
  }));
  baselineClubs.push({
    clubUid: 999,
    clubName: 'Unknown Position FC',
    position: null as unknown as number,
    reputation: 5000,
  });

  const baseline: SnapshotStub = {
    divisionName: 'Championship',
    divisionClubs: baselineClubs,
  };
  const current: SnapshotStub = {
    divisionName: 'Championship',
    // Keep clubs 1..5 and 7..13; drop 6th-place Playoff Winners FC, 14th-place Bottom Relegated FC, and Unknown Position FC
    divisionClubs: baselineClubs.filter(
      (c) => c.clubUid !== 105 && c.clubUid !== 113 && c.clubUid !== 999,
    ),
  };

  const report = detectRelegatedClubRaids(baseline, current);
  assert.equal(report.available, true);
  assert.deepEqual(
    report.relegatedClubs.map((c) => c.clubName),
    ['Bottom Relegated FC'],
  );
});

test('R859: detectRelegatedClubRaids detects a relegated clubUid 0 club even when a remaining club has clubUid 0', () => {
  const baseline: SnapshotStub = {
    divisionName: 'Division Two',
    divisionClubs: [
      { clubUid: 0, clubName: 'Remaining Zero FC', position: 5, reputation: 4500 },
      { clubUid: 102, clubName: 'Midtable Club', position: 6, reputation: 4400 },
      { clubUid: 0, clubName: 'Relegated Zero FC', position: 15, reputation: 3900 },
      { clubUid: null, clubName: 'Relegated Null FC', position: 16, reputation: 3800 },
    ],
  };
  const current: SnapshotStub = {
    divisionName: 'Division Two',
    divisionClubs: [
      { clubUid: 0, clubName: 'Remaining Zero FC', position: 4, reputation: 4600 },
      { clubUid: 102, clubName: 'Midtable Club', position: 5, reputation: 4500 },
    ],
  };

  const report = detectRelegatedClubRaids(baseline, current);
  assert.equal(report.available, true);
  assert.deepEqual(
    report.relegatedClubs.map((c) => c.clubName),
    ['Relegated Null FC', 'Relegated Zero FC'],
  );
});
