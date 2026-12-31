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
  overrides: Partial<PlayerRecord & { isLoanedOut?: boolean }> & {
    id: string;
    name: string;
    position: string;
  },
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

    // Sorted earliest return date first: Timber (2027-01-11), Saka (2027-01-18), then unparseable/missing sorted by name
    assert.equal(report.activeInjuries[0].playerName, 'Jurrien Timber');
    assert.equal(report.activeInjuries[0].expectedReturnLabel, '2027-01-11');
    assert.equal(report.activeInjuries[0].matchesMissed, 0);
    assert.equal(report.activeInjuries[0].returnFixture?.label, 'vs Everton (A)');

    assert.equal(report.activeInjuries[1].playerName, 'Bukayo Saka');
    assert.equal(report.activeInjuries[1].expectedReturnLabel, '2027-01-18');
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
    assert.equal(reportFull.activeSuspensions[0].missesNextMatch, true);
  });

  test('R921: evaluates missesNextMatch per ban competition scope for matched and unmatched rows', () => {
    const plBan: ActiveSuspensionRecord = {
      playerUid: 401,
      playerName: 'Martin Odegaard',
      matchesRemaining: 1,
      competitionName: 'Premier League',
      scope: 'league',
      reason: 'Yellow Card Accumulation',
    };
    const uclBan: ActiveSuspensionRecord = {
      playerUid: 401,
      playerName: 'Martin Odegaard',
      matchesRemaining: 2,
      competitionName: 'UEFA Champions League',
      scope: 'continental',
      reason: 'Straight Red',
    };
    const odegaard = makePlayer({
      id: 'p-odegaard',
      uid: 401,
      name: 'Martin Odegaard',
      position: 'AM',
      activeSuspensions: [plBan, uclBan],
    });
    const unmatchedCupBan: ActiveSuspensionRecord = {
      playerUid: 997,
      playerName: 'Youth Keeper',
      matchesRemaining: 1,
      competitionName: 'FA Cup',
      scope: 'cup',
      reason: 'Red Card',
    };

    const report = buildSquadMedicalFitnessReport({
      players: [odegaard],
      activeSuspensions: [plBan, uclBan, unmatchedCupBan],
      upcomingFixtures: FIXTURES, // Next match is Premier League
      scope: 'full_pool',
    });

    const plRow = report.activeSuspensions.find((s) => s.competitionName === 'Premier League');
    const uclRow = report.activeSuspensions.find(
      (s) => s.competitionName === 'UEFA Champions League',
    );
    const cupRow = report.activeSuspensions.find((s) => s.competitionName === 'FA Cup');
    assert.ok(plRow);
    assert.ok(uclRow);
    assert.ok(cupRow);
    assert.equal(plRow.missesNextMatch, true);
    assert.equal(uclRow.missesNextMatch, false);
    assert.equal(cupRow.missesNextMatch, false);
  });

  test('R921: enforces strict UID-first matching without homonym fallback while preserving name-only matching when UID is absent', () => {
    const firstTeamSilva = makePlayer({
      id: 'p-silva-1',
      uid: 1001,
      name: 'João Silva',
      position: 'CM',
      status: 'Starter',
    });
    const namelessMatchTarget = makePlayer({
      id: 'p-costa',
      uid: 1002,
      name: 'Diogo Costa',
      position: 'GK',
      status: 'Starter',
    });

    const report = buildSquadMedicalFitnessReport({
      players: [firstTeamSilva, namelessMatchTarget],
      activeInjuries: [
        {
          playerUid: 2002,
          playerName: 'João Silva',
          typeName: 'ACL Tear',
          date: '05/01/2027',
          expectedReturn: '2027-06-01',
          severity: 'Major',
          cause: 'Match',
          kind: 'injury',
        },
        {
          playerUid: null as unknown as number,
          playerName: 'Diogo Costa',
          typeName: 'Finger Sprain',
          date: '05/01/2027',
          expectedReturn: '2027-01-18',
          severity: 'Minor',
          cause: 'Training',
          kind: 'injury',
        },
      ],
      activeSuspensions: [
        {
          playerUid: 2002,
          playerName: 'João Silva',
          matchesRemaining: 2,
          competitionName: 'Premier League',
          scope: 'league',
          reason: 'Straight Red',
        },
        {
          playerUid: 0,
          playerName: 'Diogo Costa',
          matchesRemaining: 1,
          competitionName: 'Premier League',
          scope: 'league',
          reason: 'Yellow Card Accumulation',
        },
      ],
      upcomingFixtures: FIXTURES,
      scope: 'first_team',
    });

    // Different positive UID (2002) must NOT attach to João Silva (1001)
    assert.equal(
      report.activeInjuries.some((i) => i.player?.id === 'p-silva-1'),
      false,
    );
    assert.equal(
      report.activeSuspensions.some((s) => s.player?.id === 'p-silva-1'),
      false,
    );

    // Absent/non-positive UID still matches by normalized name
    assert.equal(
      report.activeInjuries.some(
        (i) => i.player?.id === 'p-costa' && i.typeName === 'Finger Sprain',
      ),
      true,
    );
    assert.equal(
      report.activeSuspensions.some((s) => s.player?.id === 'p-costa'),
      true,
    );
  });

  test('R921: excludes undecoded physicals and sharpness-only flags from injuryProneStarters while preserving real durability/injury-prone risks', () => {
    const undecodedStarter = makePlayer({
      id: 'p-undecoded',
      uid: 501,
      name: 'Undecoded Starter',
      position: 'CM',
      status: 'Starter',
      sharpness: 55,
      attributes: { stamina: 0, naturalFitness: 0 },
    });
    const sharpnessOnlyStarter = makePlayer({
      id: 'p-sharp-only',
      uid: 502,
      name: 'Sharpness Only Starter',
      position: 'RW',
      status: 'Starter',
      sharpness: 30,
      attributes: { stamina: 12, naturalFitness: 11 },
    });
    const lowStaminaStarter = makePlayer({
      id: 'p-low-sta',
      uid: 503,
      name: 'Low Stamina Starter',
      position: 'LB',
      status: 'Starter',
      sharpness: 88,
      attributes: { stamina: 10, naturalFitness: 14 },
    });
    const lowNatFitStarter = makePlayer({
      id: 'p-low-nf',
      uid: 504,
      name: 'Low NatFit Starter',
      position: 'CB',
      status: 'Starter',
      sharpness: 88,
      attributes: { stamina: 14, naturalFitness: 9 },
    });
    const undecodedInjuryProne = makePlayer({
      id: 'p-prone-undecoded',
      uid: 505,
      name: 'Injury Prone Undecoded',
      position: 'ST',
      status: 'Starter',
      sharpness: 80,
      scoutBadges: ['Injury-Prone'],
      attributes: { stamina: 0, naturalFitness: 0 },
    });

    const report = buildSquadMedicalFitnessReport({
      players: [
        undecodedStarter,
        sharpnessOnlyStarter,
        lowStaminaStarter,
        lowNatFitStarter,
        undecodedInjuryProne,
      ],
      scope: 'first_team',
    });

    const riskNames = report.injuryProneStarters.map((i) => i.player.name);
    assert.equal(riskNames.includes('Undecoded Starter'), false);
    assert.equal(riskNames.includes('Sharpness Only Starter'), false);
    assert.equal(riskNames.includes('Low Stamina Starter'), true);
    assert.equal(riskNames.includes('Low NatFit Starter'), true);
    assert.equal(riskNames.includes('Injury Prone Undecoded'), true);

    // Undecoded and sharpness-only starters still appear in lowSharpness
    const lowSharpNames = report.lowSharpness.map((i) => i.player.name);
    assert.equal(lowSharpNames.includes('Undecoded Starter'), true);
    assert.equal(lowSharpNames.includes('Sharpness Only Starter'), true);
  });

  test('R921: excludes loaned-out players from full_pool counts, injuries, and suspensions while keeping incoming loans', () => {
    const activeStarter = makePlayer({
      id: 'p-active',
      uid: 601,
      name: 'Active Starter',
      position: 'CM',
    });
    const incomingLoan = makePlayer({
      id: 'p-loan-in',
      uid: 602,
      name: 'Incoming Loan',
      position: 'LW',
      onLoan: true,
      isLoanedOut: false,
      status: 'Injured',
    });
    const loanedOutPlayer = makePlayer({
      id: 'p-loan-out',
      uid: 603,
      name: 'Loaned Out Striker',
      position: 'ST',
      isLoanedOut: true,
      status: 'Injured',
      condition: 70,
      sharpness: 50,
    });

    const report = buildSquadMedicalFitnessReport({
      players: [activeStarter, incomingLoan, loanedOutPlayer],
      activeInjuries: [
        {
          playerUid: 602,
          playerName: 'Incoming Loan',
          typeName: 'Groin Strain',
          date: '05/01/2027',
          expectedReturn: '2027-01-18',
          severity: 'Minor',
          cause: 'Match',
          kind: 'injury',
        },
        {
          playerUid: 603,
          playerName: 'Loaned Out Striker',
          typeName: 'Ankle Sprain',
          date: '05/01/2027',
          expectedReturn: '2027-01-22',
          severity: 'Moderate',
          cause: 'Match',
          kind: 'injury',
        },
      ],
      activeSuspensions: [
        {
          playerUid: 603,
          playerName: 'Loaned Out Striker',
          matchesRemaining: 2,
          competitionName: 'Premier League',
          scope: 'league',
          reason: 'Straight Red',
        },
      ],
      upcomingFixtures: FIXTURES,
      scope: 'full_pool',
    });

    assert.equal(report.fullPoolCount, 2);
    assert.equal(report.scopedPlayerCount, 2);
    assert.equal(report.firstTeamCount, 2);
    assert.deepEqual(
      report.activeInjuries.map((i) => i.playerName),
      ['Incoming Loan'],
    );
    assert.equal(report.activeSuspensions.length, 0);
    assert.equal(
      report.lowCondition.some((i) => i.player.id === 'p-loan-out'),
      false,
    );
    assert.equal(
      report.lowSharpness.some((i) => i.player.id === 'p-loan-out'),
      false,
    );
  });
});
