/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import type { ActiveSuspensionRecord, UpcomingFixtureRecord } from '../types/fmSave';
import {
  buildSquadMedicalFitnessReport,
  normalizeFitnessPercent,
  type DecodedActiveInjury,
} from './squadMedicalFitness';

function makePlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 1,
    apps: '15',
    minutes: 1200,
    rating: 7.1,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.14,
    assists: 2,
    xA: 1.6,
    xAPer90: 0.12,
    drbPer90: 1.2,
    prPassesPer90: 4.5,
    hdrPct: 55,
    intPer90: 1.1,
    tckPct: 72,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    condition: 96,
    sharpness: 88,
    expires: '2029',
    nation: 'ENG',
    wagePw: 40_000,
    status: 'Starter',
    squadUnit: 'First Team',
    teamType: 0,
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      naturalFitness: 14,
      passing: 14,
      decisions: 14,
    },
    ...overrides,
  };
}

const FIXTURES: UpcomingFixtureRecord[] = [
  {
    dateIso: '2027-01-11',
    dateDmy: '11/01/2027',
    competition: 'Premier League',
    opponent: 'Everton',
    venue: 'A',
  },
  {
    dateIso: '2027-01-15',
    dateDmy: '15/01/2027',
    competition: 'FA Cup',
    opponent: 'Leeds',
    venue: 'H',
  },
  {
    dateIso: '2027-01-18',
    dateDmy: '18/01/2027',
    competition: 'Premier League',
    opponent: 'Brighton',
    venue: 'H',
  },
  {
    dateIso: '2027-01-22',
    dateDmy: '22/01/2027',
    competition: 'Premier League',
    opponent: 'Wolves',
    venue: 'H',
  },
];

describe('normalizeFitnessPercent', () => {
  test('ignores 0 sentinels, nulls, undefined, NaN, and out-of-range values', () => {
    assert.equal(normalizeFitnessPercent(0), null);
    assert.equal(normalizeFitnessPercent(-5), null);
    assert.equal(normalizeFitnessPercent(105), null);
    assert.equal(normalizeFitnessPercent(null), null);
    assert.equal(normalizeFitnessPercent(undefined), null);
    assert.equal(normalizeFitnessPercent(Number.NaN), null);
    assert.equal(normalizeFitnessPercent(82.4), 82);
    assert.equal(normalizeFitnessPercent(100), 100);
  });
});

describe('buildSquadMedicalFitnessReport', () => {
  test('maps active injuries to return fixtures and matches missed, handling ISO, DMY, and missing dates', () => {
    const saka = makePlayer({
      id: 'p-saka',
      uid: 101,
      name: 'Bukayo Saka',
      position: 'RW',
      status: 'Injured',
      condition: 68,
      sharpness: 50,
    });
    const timber = makePlayer({
      id: 'p-timber',
      uid: 102,
      name: 'Jurrien Timber',
      position: 'RB',
      status: 'Injured',
    });
    const jesus = makePlayer({
      id: 'p-jesus',
      uid: 103,
      name: 'Gabriel Jesus',
      position: 'ST',
      status: 'Injured',
    });
    const mystery = makePlayer({
      id: 'p-mystery',
      uid: 104,
      name: 'Ben White',
      position: 'RB',
      status: 'Injured',
    });

    const activeInjuries: DecodedActiveInjury[] = [
      {
        playerUid: 101,
        playerName: 'Bukayo Saka',
        typeName: 'Hamstring Strain',
        date: '05/01/2027',
        expectedReturn: '2027-01-18',
        severity: 'Moderate',
        cause: 'Match',
        kind: 'injury',
      },
      // Duplicate entry should be deduplicated
      {
        playerUid: 101,
        playerName: 'Bukayo Saka',
        typeName: 'Hamstring Strain',
        date: '05/01/2027',
        expectedReturn: '2027-01-18',
        severity: 'Moderate',
        cause: 'Match',
        kind: 'injury',
      },
      {
        playerUid: 102,
        playerName: 'Jurrien Timber',
        typeName: 'Ankle Sprain',
        date: '04/01/2027',
        expectedReturn: '11/01/2027',
        severity: 'Minor',
        cause: 'Training',
        kind: 'injury',
      },
      {
        playerUid: 103,
        playerName: 'Gabriel Jesus',
        typeName: 'Knee Bruise',
        date: '02/01/2027',
        expectedReturn: '2 weeks',
        severity: 'Minor',
        cause: null,
        kind: 'injury',
      },
    ];

    const report = buildSquadMedicalFitnessReport({
      players: [saka, timber, jesus, mystery],
      activeInjuries,
      upcomingFixtures: FIXTURES,
      scope: 'first_team',
    });

    assert.equal(report.activeInjuries.length, 4);

    // Sorted earliest return date first: Timber (11 Jan), Saka (18 Jan), then unparseable/missing sorted by name
    assert.equal(report.activeInjuries[0].playerName, 'Jurrien Timber');
    assert.equal(report.activeInjuries[0].expectedReturnLabel, '11 Jan');
    assert.equal(report.activeInjuries[0].matchesMissed, 0);
    assert.equal(report.activeInjuries[0].returnFixture?.label, 'vs Everton (A)');

    assert.equal(report.activeInjuries[1].playerName, 'Bukayo Saka');
    assert.equal(report.activeInjuries[1].expectedReturnLabel, '18 Jan');
    assert.equal(report.activeInjuries[1].matchesMissed, 2);
    assert.equal(report.activeInjuries[1].returnFixture?.label, 'vs Brighton (H)');
    assert.equal(report.activeInjuries[1].cause, 'Match');

    // Non-calendar return string preserved without crashing or inventing fixtures
    const jesusItem = report.activeInjuries.find((i) => i.playerName === 'Gabriel Jesus');
    assert.ok(jesusItem);
    assert.equal(jesusItem.expectedReturnLabel, '2 weeks');
    assert.equal(jesusItem.matchesMissed, null);
    assert.equal(jesusItem.returnFixture, null);

    // Fallback for status === 'Injured' player without a decoded activeInjuries entry
    const whiteItem = report.activeInjuries.find((i) => i.playerName === 'Ben White');
    assert.ok(whiteItem);
    assert.equal(whiteItem.typeName, 'Injured');
    assert.equal(whiteItem.expectedReturnLabel, null);

    // Injured players are excluded from Low Condition and Low Sharpness
    assert.equal(report.lowCondition.length, 0);
    assert.equal(report.lowSharpness.length, 0);
  });

  test('deduplicates active suspensions across save-level and player records', () => {
    const ban: ActiveSuspensionRecord = {
      playerUid: 201,
      playerName: 'Declan Rice',
      matchesRemaining: 1,
      competitionName: 'Premier League',
      scope: 'league',
      reason: 'Yellow Card Accumulation',
    };
    const rice = makePlayer({
      id: 'p-rice',
      uid: 201,
      name: 'Declan Rice',
      position: 'DM',
      activeSuspensions: [ban],
    });
    const cupBan: ActiveSuspensionRecord = {
      playerUid: 202,
      playerName: 'William Saliba',
      matchesRemaining: 2,
      competitionName: 'FA Cup',
      scope: 'cup',
      reason: 'Straight Red',
    };
    const saliba = makePlayer({
      id: 'p-saliba',
      uid: 202,
      name: 'William Saliba',
      position: 'CB',
      activeSuspensions: [cupBan],
    });

    const report = buildSquadMedicalFitnessReport({
      players: [rice, saliba],
      activeSuspensions: [ban],
      upcomingFixtures: FIXTURES,
      scope: 'first_team',
    });

    assert.equal(report.activeSuspensions.length, 2);
    // Sorted by matchesRemaining desc
    assert.equal(report.activeSuspensions[0].playerName, 'William Saliba');
    assert.equal(report.activeSuspensions[0].matchesRemaining, 2);
    assert.equal(report.activeSuspensions[0].scope, 'cup');
    assert.equal(report.activeSuspensions[0].missesNextMatch, false);

    assert.equal(report.activeSuspensions[1].playerName, 'Declan Rice');
    assert.equal(report.activeSuspensions[1].matchesRemaining, 1);
    assert.equal(report.activeSuspensions[1].competitionName, 'Premier League');
    assert.equal(report.activeSuspensions[1].reason, 'Yellow Card Accumulation');
    assert.equal(report.activeSuspensions[1].missesNextMatch, true);
  });

  test('flags injury-prone starters, low condition (< 90%), and low sharpness (< 70%) while ignoring 0 sentinels', () => {
    const tomiyasu = makePlayer({
      id: 'p-tomiyasu',
      uid: 301,
      name: 'Takehiro Tomiyasu',
      position: 'RB',
      status: 'Starter',
      scoutBadges: ['Injury-Prone'],
      condition: 87,
      sharpness: 85,
    });
    const partey = makePlayer({
      id: 'p-partey',
      uid: 302,
      name: 'Thomas Partey',
      position: 'DM',
      status: 'Rotation',
      attributes: { stamina: 9, naturalFitness: 8 },
      condition: 82,
      sharpness: 61,
    });
    const trossard = makePlayer({
      id: 'p-trossard',
      uid: 303,
      name: 'Leandro Trossard',
      position: 'LW',
      status: 'Rotation',
      condition: 94,
      sharpness: 54,
    });
    const sentinelPlayer = makePlayer({
      id: 'p-sentinel',
      uid: 304,
      name: 'David Raya',
      position: 'GK',
      status: 'Starter',
      condition: 0,
      sharpness: 0,
    });
    const youthReserve = makePlayer({
      id: 'p-youth',
      uid: 305,
      name: 'Ethan Nwaneri',
      position: 'AM',
      status: 'Youth',
      squadUnit: 'U21',
      teamType: 10,
      scoutBadges: ['Injury-Prone'],
      condition: 75,
      sharpness: 48,
    });

    const firstTeamReport = buildSquadMedicalFitnessReport({
      players: [tomiyasu, partey, trossard, sentinelPlayer, youthReserve],
      scope: 'first_team',
    });

    assert.equal(firstTeamReport.firstTeamCount, 4);
    assert.equal(firstTeamReport.fullPoolCount, 5);
    assert.equal(firstTeamReport.scopedPlayerCount, 4);

    // Injury-prone starters: Tomiyasu (badge) first, then Partey (low durability)
    assert.deepEqual(
      firstTeamReport.injuryProneStarters.map((i) => i.player.name),
      ['Takehiro Tomiyasu', 'Thomas Partey'],
    );
    assert.equal(firstTeamReport.injuryProneStarters[0].riskBadge, 'Injury-Prone');
    assert.equal(firstTeamReport.injuryProneStarters[1].riskBadge, 'Load Risk');

    // Low condition (< 90%), sorted lowest first; 0 sentinel excluded; U21 excluded in first_team scope
    assert.deepEqual(
      firstTeamReport.lowCondition.map((i) => [i.player.name, i.condition]),
      [
        ['Thomas Partey', 82],
        ['Takehiro Tomiyasu', 87],
      ],
    );

    // Low sharpness (< 70%), sorted lowest first; 0 sentinel excluded
    assert.deepEqual(
      firstTeamReport.lowSharpness.map((i) => [i.player.name, i.sharpness]),
      [
        ['Leandro Trossard', 54],
        ['Thomas Partey', 61],
      ],
    );

    // Switching to full_pool includes U21 player in condition & sharpness (not injury-prone starters since status is Youth)
    const fullPoolReport = buildSquadMedicalFitnessReport({
      players: [tomiyasu, partey, trossard, sentinelPlayer, youthReserve],
      scope: 'full_pool',
    });
    assert.equal(fullPoolReport.scopedPlayerCount, 5);
    assert.equal(fullPoolReport.lowCondition[0].player.name, 'Ethan Nwaneri');
    assert.equal(fullPoolReport.lowCondition[0].condition, 75);
    assert.equal(fullPoolReport.lowSharpness[0].player.name, 'Ethan Nwaneri');
    assert.equal(fullPoolReport.lowSharpness[0].sharpness, 48);
  });

  test('handles injuries and suspensions for unmatched players only in full_pool scope', () => {
    const reportFirst = buildSquadMedicalFitnessReport({
      players: [],
      activeInjuries: [
        {
          playerUid: 999,
          playerName: 'Trialist Forward',
          typeName: 'Calf Strain',
          date: null,
          expectedReturn: '2027-02-01',
          severity: 'Minor',
          cause: null,
          kind: 'injury',
        },
      ],
      activeSuspensions: [
        {
          playerUid: 998,
          playerName: 'Reserve Defender',
          matchesRemaining: 1,
          competitionName: 'U21 League',
          scope: 'league',
          reason: 'Red Card',
        },
      ],
      upcomingFixtures: FIXTURES,
      scope: 'first_team',
    });

    assert.equal(reportFirst.activeInjuries.length, 0);
    assert.equal(reportFirst.activeSuspensions.length, 0);

    const reportFull = buildSquadMedicalFitnessReport({
      players: [],
      activeInjuries: [
        {
          playerUid: 999,
          playerName: 'Trialist Forward',
          typeName: 'Calf Strain',
          date: null,
          expectedReturn: '2027-02-01',
          severity: 'Minor',
          cause: null,
          kind: 'injury',
        },
      ],
      activeSuspensions: [
        {
          playerUid: 998,
          playerName: 'Reserve Defender',
          matchesRemaining: 1,
          competitionName: 'U21 League',
          scope: 'league',
          reason: 'Red Card',
        },
      ],
      upcomingFixtures: FIXTURES,
      scope: 'full_pool',
    });

    assert.equal(reportFull.activeInjuries.length, 1);
    assert.equal(reportFull.activeInjuries[0].matchesMissed, 4);
    assert.equal(reportFull.activeInjuries[0].returnFixture, null);
    assert.equal(reportFull.activeSuspensions.length, 1);
  });
});
