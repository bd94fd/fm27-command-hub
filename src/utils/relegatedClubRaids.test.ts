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
