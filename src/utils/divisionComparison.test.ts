/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { PlayerRecord } from '../types/fm27';
import type { CompetitionRegistrationRules, DivisionBenchmarks } from '../types/fmSave';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import { isValidClubUid, normalizeClubUid } from './clubKey';
import {
  buildDivisionComparison,
  buildLeagueReportAnalystPrompt,
  buildRivalClubAnalystPrompt,
  findDivisionClubSummary,
  normalizeStandingRows,
  resolveStandingsZone,
  selectCohortPlayers,
} from './divisionComparison';

function makePlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 1,
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 0,
    xG: 0,
    xGPer90: 0,
    assists: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 0,
    hdrPct: 50,
    intPer90: 1,
    tckPct: 70,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2028',
    nation: 'ENG',
    wagePw: 10_000,
    status: 'Starter',
    squadUnit: 'First Team',
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      reflexes: 14,
      handling: 13,
      positioning: 13,
      decisions: 13,
      tackling: 14,
      jumpingReach: 14,
      pace: 14,
      acceleration: 14,
      passing: 14,
      stamina: 14,
      finishing: 14,
    },
    ...overrides,
  };
}

const SAMPLE_BENCHMARKS: DivisionBenchmarks = {
  competitionName: 'Premier Division',
  scope: 'division',
  clubCount: 16,
  byPositionGroup: {
    GK: {
      sampleSize: 42,
      medianWeeklyWage: 14_200,
      medianAttributes: { reflexes: 13.8, handling: 13.5, decisions: 13.0 },
    },
    DEF: {
      sampleSize: 138,
      medianWeeklyWage: 16_000,
      medianAttributes: { tackling: 13.9, jumpingReach: 13.6, pace: 13.8, passing: 12.2 },
    },
    MID: {
      sampleSize: 156,
      medianWeeklyWage: 18_500,
      medianAttributes: { passing: 13.7, stamina: 14.1, decisions: 13.4, tackling: 12.0 },
    },
    FWD: {
      sampleSize: 94,
      medianWeeklyWage: 20_500,
      medianAttributes: { finishing: 13.6, pace: 14.2, acceleration: 14.0, decisions: 13.0 },
    },
  },
};

test('R374: selectCohortPlayers separates First Team from Youth/U18 players and builds Starting XI', () => {
  const players: PlayerRecord[] = [
    makePlayer({ id: 'gk1', name: 'Keeper One', position: 'GK', status: 'Starter', minutes: 1080 }),
    makePlayer({
      id: 'gk2',
      name: 'Keeper Backup',
      position: 'GK',
      status: 'Rotation',
      minutes: 90,
    }),
    makePlayer({ id: 'def1', name: 'Def One', position: 'DC', status: 'Starter', minutes: 1050 }),
    makePlayer({ id: 'def2', name: 'Def Two', position: 'DL', status: 'Starter', minutes: 990 }),
    makePlayer({
      id: 'res1',
      name: 'Reserve Striker',
      position: 'ST',
      status: 'Rotation',
      squadUnit: 'Reserves',
      minutes: 45,
    }),
    makePlayer({
      id: 'youth1',
      name: 'Academy Kid',
      position: 'MC',
      status: 'Youth',
      squadUnit: 'U18',
      minutes: 0,
    }),
  ];

  const firstTeam = selectCohortPlayers(players, 'firstTeam');
  assert.equal(firstTeam.length, 4);
  assert.ok(!firstTeam.some((p) => p.id === 'res1'));
  assert.ok(!firstTeam.some((p) => p.id === 'youth1'));

  const xiFromSlots = selectCohortPlayers(players, 'startingXI', ['gk1', 'def1']);
  assert.deepEqual(
    xiFromSlots.map((p) => p.id),
    ['gk1', 'def1'],
  );
});

test('R374: buildDivisionComparison computes GK/DEF/MID/FWD averages, wages, deltas, and sample sizes', () => {
  const players: PlayerRecord[] = [
    makePlayer({
      id: 'gk1',
      name: 'First GK',
      position: 'GK',
      wagePw: 18_000,
      attributes: { reflexes: 16, handling: 15, decisions: 14 },
    }),
    makePlayer({
      id: 'gk2',
      name: 'Second GK',
      position: 'GK',
      status: 'Rotation',
      wagePw: 15_000,
      attributes: { reflexes: 14, handling: 13, decisions: 12 },
    }),
    makePlayer({
      id: 'def1',
      name: 'Center Back',
      position: 'DC',
      wagePw: 19_000,
      attributes: { tackling: 15, jumpingReach: 15, pace: 13, passing: 12 },
    }),
    makePlayer({
      id: 'mid1',
      name: 'Playmaker',
      position: 'MC',
      wagePw: 22_000,
      attributes: { passing: 16, stamina: 15, decisions: 15, tackling: 11 },
    }),
    makePlayer({
      id: 'fwd1',
      name: 'Striker',
      position: 'ST',
      wagePw: 24_000,
      attributes: { finishing: 15, pace: 15, acceleration: 13, decisions: 14 },
    }),
  ];

  const firstTeamReport = buildDivisionComparison(players, SAMPLE_BENCHMARKS, 'firstTeam');
  assert.ok(firstTeamReport);
  assert.equal(firstTeamReport.competitionName, 'Premier Division');
  assert.equal(firstTeamReport.scope, 'firstTeam');
  assert.equal(firstTeamReport.groups.length, 4);

  const gk = firstTeamReport.groups[0];
  assert.equal(gk.group, 'GK');
  assert.equal(gk.clubSampleSize, 2);
  assert.equal(gk.divisionSampleSize, 42);
  assert.equal(gk.clubMedianWeeklyWage, 16_500);
  assert.equal(gk.divisionMedianWeeklyWage, 14_200);
  assert.equal(gk.wageDelta, 2_300);

  const reflexes = gk.attributes.find((a) => a.key === 'reflexes');
  assert.ok(reflexes);
  assert.equal(reflexes.clubAvg, 15.0);
  assert.equal(reflexes.divisionMedian, 13.8);
  assert.equal(reflexes.delta, 1.2);

  const def = firstTeamReport.groups[1];
  const defPace = def.attributes.find((a) => a.key === 'pace');
  assert.ok(defPace);
  assert.equal(defPace.delta, -0.8);

  const xiReport = buildDivisionComparison(players, SAMPLE_BENCHMARKS, 'startingXI', {
    startingXiIds: ['gk1', 'def1', 'mid1', 'fwd1'],
  });
  assert.ok(xiReport);
  assert.equal(xiReport.groups[0].clubSampleSize, 1);
  assert.equal(xiReport.groups[0].clubMedianWeeklyWage, 18_000);
  assert.equal(xiReport.groups[0].attributes[0].clubAvg, 16.0);

  assert.equal(buildDivisionComparison(players, null, 'firstTeam'), null);
});

test('R374: resolveStandingsZone and normalizeStandingRows handle full rows, top5 fallback, and competitionRules', () => {
  const rules: CompetitionRegistrationRules = {
    competitionName: 'Premier Division',
    maxSquadSize: 25,
    minHomegrownClub: 4,
    minHomegrownNation: 8,
    maxForeignPlayers: null,
    u21Exempt: true,
    matchdaySubsLimit: 5,
    promotionPlaces: 2,
    playoffPlaces: 4,
    relegationPlaces: 3,
  };

  assert.equal(resolveStandingsZone(1, 16, rules), 'promotion');
  assert.equal(resolveStandingsZone(2, 16, rules), 'promotion');
  assert.equal(resolveStandingsZone(3, 16, rules), 'playoff');
  assert.equal(resolveStandingsZone(6, 16, rules), 'playoff');
  assert.equal(resolveStandingsZone(7, 16, rules), 'none');
  assert.equal(resolveStandingsZone(14, 16, rules), 'relegation');
  assert.equal(resolveStandingsZone(16, 16, rules), 'relegation');
  assert.equal(resolveStandingsZone(1, 16, null), 'none');

  const standingWithRows: DecodedFmSavePayload['leagueStanding'] = {
    competitionName: 'Premier Division',
    position: 3,
    totalTeams: 16,
    played: 12,
    won: 8,
    drawn: 1,
    lost: 3,
    goalsFor: 23,
    goalsAgainst: 12,
    goalDiff: 11,
    points: 25,
    homeSplit: { played: 6, won: 5, drawn: 1, lost: 0, goalsFor: 14, goalsAgainst: 4, points: 16 },
    awaySplit: { played: 6, won: 3, drawn: 0, lost: 3, goalsFor: 9, goalsAgainst: 8, points: 9 },
    nextOpponentStanding: {
      clubName: 'Westvale Athletic',
      position: 5,
      points: 22,
      played: 12,
      goalDiff: 7,
    },
    top5: [],
    rows: [
      {
        position: 1,
        clubUid: 101,
        clubName: 'Albion Rovers',
        played: 12,
        won: 9,
        drawn: 2,
        lost: 1,
        goalsFor: 26,
        goalsAgainst: 10,
        goalDifference: 16,
        points: 29,
        form: ['W', 'W', 'D', 'W', 'W'],
      },
      {
        position: 3,
        clubUid: 103,
        clubName: 'FC Northbridge',
        played: 12,
        won: 8,
        drawn: 1,
        lost: 3,
        goalsFor: 23,
        goalsAgainst: 12,
        goalDifference: 11,
        points: 25,
        form: ['W', 'W', 'L', 'W', 'W'],
      },
      {
        position: 5,
        clubUid: 105,
        clubName: 'Westvale Athletic',
        played: 12,
        won: 6,
        drawn: 4,
        lost: 2,
        goalsFor: 19,
        goalsAgainst: 12,
        goalDifference: 7,
        points: 22,
        form: ['W', 'D', 'D', 'W', 'L'],
      },
    ],
  };

  const fullResult = normalizeStandingRows({
    leagueStanding: standingWithRows,
    managedClubName: 'FC Northbridge',
    managedClubUid: 103,
    nextOpponentName: 'Westvale Athletic',
    competitionRules: rules,
  });
  assert.equal(fullResult.isFallbackTop5, false);
  assert.equal(fullResult.rows.length, 3);
  assert.equal(fullResult.rows[0].zone, 'promotion');
  assert.equal(fullResult.rows[1].isManagedClub, true);
  assert.equal(fullResult.rows[1].zone, 'playoff');
  assert.equal(fullResult.rows[2].isNextOpponent, true);
  assert.equal(Number(fullResult.rows[1].ppg.toFixed(2)), 2.08);

  const fallbackResult = normalizeStandingRows({
    leagueStanding: {
      ...standingWithRows,
      rows: undefined,
      top5: [
        { pos: 1, club: 'Albion Rovers', played: 12, pts: 29, gd: 16 },
        { pos: 3, club: 'FC Northbridge', played: 12, pts: 25, gd: 11 },
      ],
    },
    managedClubName: 'FC Northbridge',
    competitionRules: rules,
  });
  assert.equal(fallbackResult.isFallbackTop5, true);
  assert.equal(fallbackResult.rows.length, 2);
  assert.equal(fallbackResult.rows[1].isManagedClub, true);
  assert.equal(fallbackResult.rows[1].won, null);
});

test('R374: buildLeagueReportAnalystPrompt summarizes standing, splits, and gaps without raw CA/PA', () => {
  const players = [
    makePlayer({
      id: 'def1',
      name: 'Center Back',
      position: 'DC',
      wagePw: 18_000,
      attributes: { tackling: 14, jumpingReach: 14, pace: 12, passing: 12 },
    }),
  ];
  const report = buildDivisionComparison(players, SAMPLE_BENCHMARKS, 'firstTeam');
  const prompt = buildLeagueReportAnalystPrompt({
    clubName: 'FC Northbridge',
    report,
    leagueStanding: {
      competitionName: 'Premier Division',
      position: 3,
      totalTeams: 16,
      played: 12,
      won: 8,
      drawn: 1,
      lost: 3,
      goalsFor: 23,
      goalsAgainst: 12,
      goalDiff: 11,
      points: 25,
      homeSplit: {
        played: 6,
        won: 5,
        drawn: 1,
        lost: 0,
        goalsFor: 14,
        goalsAgainst: 4,
        points: 16,
      },
      awaySplit: { played: 6, won: 3, drawn: 0, lost: 3, goalsFor: 9, goalsAgainst: 8, points: 9 },
      nextOpponentStanding: null,
      top5: [],
    },
  });

  assert.match(prompt, /FC Northbridge/);
  assert.match(prompt, /#3 of 16/);
  assert.match(prompt, /Home 6GP 5W-1D-0L/);
  assert.match(prompt, /Pace 12\.0 vs 13\.8 \(-1\.8\)/);
  assert.doesNotMatch(prompt, /\b(?:current_ability|potential_ability|rawCA|rawPA)\b/i);
});

test('R374: divisionComparison.ts and LeagueReportPanel.tsx enforce Zero Raw CA/PA strictly', () => {
  const helperSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/utils/divisionComparison.ts'),
    'utf8',
  );
  const panelSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/LeagueReportPanel.tsx'),
    'utf8',
  );
  const forbidden =
    /\b(?:current_ability|potential_ability|currentAbility|potentialAbility|rawCa|rawPa)\b/i;
  assert.doesNotMatch(helperSrc, forbidden);
  assert.doesNotMatch(panelSrc, forbidden);
});

test('R406: normalizeStandingRows treats numeric clubUid as authoritative and uses exact normalized name matching', () => {
  const baseStanding: DecodedFmSavePayload['leagueStanding'] = {
    competitionName: 'National League',
    position: 2,
    totalTeams: 24,
    played: 10,
    won: 6,
    drawn: 2,
    lost: 2,
    goalsFor: 18,
    goalsAgainst: 10,
    goalDiff: 8,
    points: 20,
    homeSplit: { played: 5, won: 4, drawn: 1, lost: 0, goalsFor: 11, goalsAgainst: 3, points: 13 },
    awaySplit: { played: 5, won: 2, drawn: 1, lost: 2, goalsFor: 7, goalsAgainst: 7, points: 7 },
    nextOpponentStanding: null,
    top5: [],
    rows: [
      {
        position: 1,
        clubUid: 200,
        clubName: 'Colchester',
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
        clubUid: 100,
        clubName: 'Chester',
        played: 10,
        won: 6,
        drawn: 2,
        lost: 2,
        goalsFor: 18,
        goalsAgainst: 10,
        goalDifference: 8,
        points: 20,
        form: ['W', 'D', 'W', 'L', 'W'],
      },
      {
        position: 3,
        clubUid: 300,
        clubName: 'Manchester United',
        played: 10,
        won: 5,
        drawn: 3,
        lost: 2,
        goalsFor: 15,
        goalsAgainst: 11,
        goalDifference: 4,
        points: 18,
        form: ['D', 'W', 'W', 'D', 'L'],
      },
      {
        position: 4,
        clubUid: 400,
        clubName: 'Chester',
        played: 10,
        won: 5,
        drawn: 2,
        lost: 3,
        goalsFor: 14,
        goalsAgainst: 12,
        goalDifference: 2,
        points: 17,
        form: ['L', 'W', 'D', 'W', 'L'],
      },
    ],
  };

  // With numeric UIDs: only clubUid 100 is managed, even though row 4 shares the exact name "Chester"
  const withUids = normalizeStandingRows({
    leagueStanding: baseStanding,
    managedClubName: 'Chester',
    managedClubUid: 100,
  });
  assert.deepEqual(
    withUids.rows.filter((r) => r.isManagedClub).map((r) => r.clubUid),
    [100],
  );

  // In top5 name-only fallback mode: exact normalized equality matches only Chester, not Colchester or Manchester United
  const top5Fallback = normalizeStandingRows({
    leagueStanding: {
      ...baseStanding,
      rows: undefined,
      top5: [
        { pos: 1, club: 'Colchester', played: 10, pts: 23, gd: 12 },
        { pos: 2, club: 'Chester', played: 10, pts: 20, gd: 8 },
        { pos: 3, club: 'Manchester United', played: 10, pts: 18, gd: 4 },
      ],
    },
    managedClubName: '  chester ',
  });
  assert.equal(top5Fallback.isFallbackTop5, true);
  assert.deepEqual(
    top5Fallback.rows.filter((r) => r.isManagedClub).map((r) => r.clubName),
    ['Chester'],
  );
});

test('R406: selectCohortPlayers and buildDivisionComparison exclude onTrial players from cohorts and averages', () => {
  const permanentForward = makePlayer({
    id: 'fwd-perm',
    name: 'Permanent Striker',
    position: 'ST',
    wagePw: 20_000,
    attributes: { finishing: 15, pace: 15, acceleration: 15, decisions: 14 },
  });
  const trialistOne = makePlayer({
    id: 'fwd-trial-1',
    name: 'Trialist One',
    position: 'ST',
    onTrial: true,
    wagePw: 0,
    attributes: { finishing: 5, pace: 5, acceleration: 5, decisions: 5 },
  });
  const trialistTwo = makePlayer({
    id: 'fwd-trial-2',
    name: 'Trialist Two',
    position: 'ST',
    onTrial: true,
    wagePw: 0,
    attributes: { finishing: 5, pace: 5, acceleration: 5, decisions: 5 },
  });

  const baselineReport = buildDivisionComparison(
    [permanentForward],
    SAMPLE_BENCHMARKS,
    'firstTeam',
  );
  const withTrialistsReport = buildDivisionComparison(
    [permanentForward, trialistOne, trialistTwo],
    SAMPLE_BENCHMARKS,
    'firstTeam',
  );

  assert.ok(baselineReport && withTrialistsReport);
  assert.equal(withTrialistsReport.cohortSize, 1);
  assert.equal(withTrialistsReport.cohortSize, baselineReport.cohortSize);

  const baselineFwd = baselineReport.groups.find((g) => g.group === 'FWD');
  const withTrialistsFwd = withTrialistsReport.groups.find((g) => g.group === 'FWD');
  assert.ok(baselineFwd && withTrialistsFwd);
  assert.equal(withTrialistsFwd.clubSampleSize, 1);
  assert.deepEqual(withTrialistsFwd.attributes, baselineFwd.attributes);

  // Starting XI explicit slots also ignore trialists
  const xiCohort = selectCohortPlayers([permanentForward, trialistOne], 'startingXI', [
    'fwd-perm',
    'fwd-trial-1',
  ]);
  assert.deepEqual(
    xiCohort.map((p) => p.id),
    ['fwd-perm'],
  );
});

test('R524: normalizeStandingRows joins clubSummaries financial metrics and buildRivalClubAnalystPrompt avoids CA/PA', () => {
  const benchmarksWithClubs: DivisionBenchmarks = {
    ...SAMPLE_BENCHMARKS,
    clubSummaries: [
      {
        clubUid: 101,
        clubName: 'Albion Rovers',
        reputation: 7450,
        squadValue: 18_500_000,
        weeklyWageBill: 145_000,
        avgAge: 24.8,
        playerCount: 25,
        roster: [
          {
            uid: 901,
            name: 'Callum Ward',
            position: 'ST',
            positionGroup: 'FWD',
            age: 23,
            wagePw: 18_000,
            contractEnd: '2029-06-30',
            marketValue: 3_200_000,
            abilityStars: 4.0,
            keyAttributes: [
              { key: 'finishing', label: 'Finishing', value: 16 },
              { key: 'pace', label: 'Pace', value: 15 },
              { key: 'composure', label: 'Composure', value: 14 },
            ],
          },
        ],
      },
    ],
  };

  const { rows } = normalizeStandingRows({
    leagueStanding: {
      competitionName: 'Premier Division',
      position: 2,
      totalTeams: 2,
      played: 10,
      won: 6,
      drawn: 2,
      lost: 2,
      goalsFor: 18,
      goalsAgainst: 10,
      goalDiff: 8,
      points: 20,
      nextOpponentStanding: null,
      top5: [],
      rows: [
        {
          position: 1,
          clubUid: 101,
          clubName: 'Albion Rovers',
          played: 10,
          won: 8,
          drawn: 1,
          lost: 1,
          goalsFor: 22,
          goalsAgainst: 7,
          goalDifference: 15,
          points: 25,
          form: ['W', 'W', 'D', 'W', 'W'],
        },
        {
          position: 2,
          clubUid: 102,
          clubName: 'FC Northbridge',
          played: 10,
          won: 6,
          drawn: 2,
          lost: 2,
          goalsFor: 18,
          goalsAgainst: 10,
          goalDifference: 8,
          points: 20,
          form: ['W', 'D', 'L', 'W', 'W'],
        },
      ],
    },
    divisionBenchmarks: benchmarksWithClubs,
    managedClubName: 'FC Northbridge',
    managedClubUid: 102,
  });

  assert.equal(rows[0].reputation, 7450);
  assert.equal(rows[0].squadValue, 18_500_000);
  assert.equal(rows[0].weeklyWageBill, 145_000);
  assert.equal(rows[0].avgAge, 24.8);
  assert.equal(rows[0].hasRivalDrilldown, true);
  assert.equal(rows[1].hasRivalDrilldown, false);

  const summary = findDivisionClubSummary(rows[0], benchmarksWithClubs);
  assert.ok(summary);
  assert.equal(summary.clubName, 'Albion Rovers');

  const prompt = buildRivalClubAnalystPrompt({
    managedClubName: 'FC Northbridge',
    rival: summary,
    standing: rows[0],
    currencySymbol: '£',
  });
  assert.match(prompt, /Albion Rovers/);
  assert.match(prompt, /Callum Ward/);
  assert.doesNotMatch(prompt, /\b(CA|PA)\b/);

  const drawerSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/RivalSquadDrawer.tsx'),
    'utf8',
  );
  assert.doesNotMatch(drawerSrc, /\bcurrent_ability\b|\bpotential_ability\b/);
});

test('R859: normalizeClubUid, findDivisionClubSummary, and normalizeStandingRows guard against clubUid 0 and null', () => {
  assert.equal(isValidClubUid(101), true);
  assert.equal(normalizeClubUid(101), 101);
  for (const bad of [0, -1, 1.5, Number.NaN, Infinity, -Infinity, null, undefined]) {
    assert.equal(isValidClubUid(bad), false);
    assert.equal(normalizeClubUid(bad), null);
  }

  const benchmarks: DivisionBenchmarks = {
    competitionName: 'First Division',
    scope: 'division',
    clubCount: 2,
    byPositionGroup: {} as DivisionBenchmarks['byPositionGroup'],
    clubSummaries: [
      {
        clubUid: 0,
        clubName: 'Alpha FC',
        reputation: 7000,
        squadValue: 10_000_000,
        weeklyWageBill: 90_000,
        avgAge: 25.1,
        playerCount: 25,
        roster: [],
      },
      {
        clubUid: 0,
        clubName: 'Beta United',
        reputation: 4500,
        squadValue: 3_000_000,
        weeklyWageBill: 25_000,
        avgAge: 22.8,
        playerCount: 24,
        roster: [],
      },
    ],
  };

  const betaSummary = findDivisionClubSummary({ clubUid: 0, clubName: 'Beta United' }, benchmarks);
  assert.ok(betaSummary);
  assert.equal(betaSummary.clubName, 'Beta United');
  assert.equal(betaSummary.reputation, 4500);

  const betaNullSummary = findDivisionClubSummary(
    { clubUid: null, clubName: 'Beta United' },
    benchmarks,
  );
  assert.ok(betaNullSummary);
  assert.equal(betaNullSummary.clubName, 'Beta United');

  const leagueStanding = {
    competitionName: 'First Division',
    position: 2,
    totalTeams: 2,
    played: 10,
    won: 5,
    drawn: 2,
    lost: 3,
    goalsFor: 12,
    goalsAgainst: 11,
    goalDiff: 1,
    points: 17,
    form: [],
    top5: [],
    nextOpponentStanding: null,
    rows: [
      {
        position: 1,
        clubUid: 0,
        clubName: 'Alpha FC',
        played: 10,
        won: 6,
        drawn: 2,
        lost: 2,
        goalsFor: 16,
        goalsAgainst: 10,
        goalDifference: 6,
        points: 20,
        form: [],
      },
      {
        position: 2,
        clubUid: 0,
        clubName: 'Beta United',
        played: 10,
        won: 5,
        drawn: 2,
        lost: 3,
        goalsFor: 12,
        goalsAgainst: 11,
        goalDifference: 1,
        points: 17,
        form: [],
      },
    ],
  };

  // managedClubUid === 0 must fall back to managedClubName instead of highlighting every clubUid 0 row
  const withZeroManagedUid = normalizeStandingRows({
    leagueStanding,
    divisionBenchmarks: benchmarks,
    managedClubName: 'Beta United',
    managedClubUid: 0,
  });
  assert.equal(withZeroManagedUid.rows[0].isManagedClub, false);
  assert.equal(withZeroManagedUid.rows[1].isManagedClub, true);
  assert.equal(withZeroManagedUid.rows[0].reputation, 7000);
  assert.equal(withZeroManagedUid.rows[1].reputation, 4500);

  // Positive managedClubUid with row.clubUid === 0 must also fall back to managedClubName
  const withPositiveManagedUid = normalizeStandingRows({
    leagueStanding,
    divisionBenchmarks: benchmarks,
    managedClubName: 'Beta United',
    managedClubUid: 777,
  });
  assert.equal(withPositiveManagedUid.rows[0].isManagedClub, false);
  assert.equal(withPositiveManagedUid.rows[1].isManagedClub, true);
});

test('selectCohortPlayers excludes loaned-out players and youth lacking squadUnit from firstTeam and startingXI, with fallback only when zero first-team players exist', () => {
  const seniorDef = makePlayer({
    id: 'def-senior',
    name: 'Senior Defender',
    position: 'DC',
    wagePw: 18_000,
    squadUnit: 'First Team',
  });
  const seniorFwd = makePlayer({
    id: 'fwd-senior',
    name: 'Senior Striker',
    position: 'ST',
    wagePw: 22_000,
    squadUnit: 'First Team',
  });
  const loanedOutFlag: PlayerRecord & { isLoanedOut?: boolean } = {
    ...makePlayer({
      id: 'fwd-loaned-out',
      name: 'Loaned Out Striker',
      position: 'ST',
      wagePw: 15_000,
      squadUnit: 'First Team',
      onLoan: true,
    }),
    isLoanedOut: true,
  };
  const loanedOutInferred = makePlayer({
    id: 'mid-loaned-out',
    name: 'Loaned Out Midfielder',
    position: 'MC',
    wagePw: 12_000,
    squadUnit: 'First Team',
    onLoan: true,
    ownerTeamType: 0,
    teamType: 1,
  });
  const youthWithoutUnit = makePlayer({
    id: 'def-youth-no-unit',
    name: 'Youth Defender No Unit',
    position: 'DC',
    status: 'Youth',
    wagePw: 500,
    squadUnit: undefined,
    teamType: undefined,
    ownerTeamType: undefined,
  });
  const u18ByTeamType = makePlayer({
    id: 'mid-u18-teamtype',
    name: 'U18 Midfielder',
    position: 'MC',
    status: 'Rotation',
    wagePw: 400,
    squadUnit: undefined,
    teamType: 12,
  });

  const allPlayers = [
    seniorDef,
    seniorFwd,
    loanedOutFlag,
    loanedOutInferred,
    youthWithoutUnit,
    u18ByTeamType,
  ];

  const firstTeam = selectCohortPlayers(allPlayers, 'firstTeam');
  assert.deepEqual(
    firstTeam.map((p) => p.id),
    ['def-senior', 'fwd-senior'],
  );

  // Explicit startingXiIds must also exclude loaned-out and youth/reserve players
  const startingXi = selectCohortPlayers(allPlayers, 'startingXI', [
    'def-senior',
    'fwd-loaned-out',
    'mid-loaned-out',
    'def-youth-no-unit',
    'mid-u18-teamtype',
  ]);
  assert.deepEqual(
    startingXi.map((p) => p.id),
    ['def-senior'],
  );

  // Fallback to active non-loaned-out pool only when zero players classify as first team
  const youthOnlyPool = selectCohortPlayers(
    [loanedOutFlag, youthWithoutUnit, u18ByTeamType],
    'firstTeam',
  );
  assert.deepEqual(
    youthOnlyPool.map((p) => p.id),
    ['def-youth-no-unit', 'mid-u18-teamtype'],
  );
});

test('buildDivisionComparison computes clubMedianWeeklyWage from resolveClubWeeklyWageShare for incoming loans and ignores unknown wages', () => {
  const permanentStriker = makePlayer({
    id: 'fwd-perm',
    name: 'Permanent Striker',
    position: 'ST',
    wagePw: 20_000,
    squadUnit: 'First Team',
  });
  const zeroCostLoanStriker = makePlayer({
    id: 'fwd-loan-zero',
    name: 'Zero Cost Loan Striker',
    position: 'ST',
    onLoan: true,
    wagePw: 105_000,
    loanDetails: {
      parentClub: 'Giant FC',
      parentClubUid: 901,
      loanStart: '2026-07-01',
      loanEnd: '2027-06-30',
      loanMonthsLeft: 10,
      parentWagePw: 105_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
    squadUnit: 'First Team',
  });
  const partialLoanMid = makePlayer({
    id: 'mid-loan-partial',
    name: 'Partial Loan Midfielder',
    position: 'MC',
    onLoan: true,
    wagePw: 80_000,
    loanDetails: {
      parentClub: 'Giant FC',
      parentClubUid: 901,
      loanStart: '2026-07-01',
      loanEnd: '2027-06-30',
      loanMonthsLeft: 10,
      parentWagePw: 80_000,
      borrowerWagePw: 6_000,
      wageSharePct: 7.5,
    },
    squadUnit: 'First Team',
  });
  const unknownWageDef = makePlayer({
    id: 'def-unknown-wage',
    name: 'Unknown Wage Defender',
    position: 'DC',
    wagePw: 0,
    squadUnit: 'First Team',
  });
  const youthDefLeaker = makePlayer({
    id: 'def-youth-leak',
    name: 'Youth Defender',
    position: 'DC',
    status: 'Youth',
    wagePw: 500,
    squadUnit: undefined,
  });

  const report = buildDivisionComparison(
    [permanentStriker, zeroCostLoanStriker, partialLoanMid, unknownWageDef, youthDefLeaker],
    SAMPLE_BENCHMARKS,
    'firstTeam',
  );
  assert.ok(report);

  // FWD: permanent (20_000) + zero-cost incoming loan (0) -> median = 10_000 (not 62_500 / 105_000)
  const fwd = report.groups.find((g) => g.group === 'FWD');
  assert.ok(fwd);
  assert.equal(fwd.clubSampleSize, 2);
  assert.equal(fwd.clubMedianWeeklyWage, 10_000);
  assert.equal(fwd.wageDelta, 10_000 - 20_500);

  // MID: incoming loan with borrowerWagePw 6_000 -> median = 6_000 (not 80_000)
  const mid = report.groups.find((g) => g.group === 'MID');
  assert.ok(mid);
  assert.equal(mid.clubSampleSize, 1);
  assert.equal(mid.clubMedianWeeklyWage, 6_000);

  // DEF: youth defender excluded; permanent defender with wagePw 0 has unknown wage -> null median
  const def = report.groups.find((g) => g.group === 'DEF');
  assert.ok(def);
  assert.equal(def.clubSampleSize, 1);
  assert.equal(def.clubMedianWeeklyWage, null);
  assert.equal(def.wageDelta, null);
});

test('selectCohortPlayers handles empty pool, Set startingXiIds, and >11 ranking with GK inclusion', () => {
  assert.deepEqual(selectCohortPlayers([], 'firstTeam'), []);

  // 12 outfield players + 1 GK ranked last by minutes/status -> GK must be promoted into top 11
  const outfield = Array.from({ length: 12 }, (_, idx) =>
    makePlayer({
      id: `out-${idx}`,
      name: `Outfield ${String.fromCharCode(65 + idx)}`,
      position: 'MC',
      status: idx < 6 ? 'Starter' : 'Rotation',
      minutes: idx < 6 ? 900 : 500,
      ability: idx % 2 === 0 ? 4.0 : 3.5,
    }),
  );
  const lateGk = makePlayer({
    id: 'gk-late',
    name: 'Late Keeper',
    position: 'GK',
    status: 'Rotation',
    minutes: 90,
    ability: 3.0,
  });

  const xiWithGk = selectCohortPlayers([...outfield, lateGk], 'startingXI');
  assert.equal(xiWithGk.length, 11);
  assert.equal(xiWithGk[0].id, 'gk-late');

  // When no GK exists at all in a >11 squad, returns top 11 ranked outfielders
  const xiNoGk = selectCohortPlayers(outfield, 'startingXI');
  assert.equal(xiNoGk.length, 11);

  // Explicit Set startingXiIds with non-matching IDs falls through to ranking; matching Set returns slice
  const xiFromSet = selectCohortPlayers(
    [...outfield, lateGk],
    'startingXI',
    new Set(['gk-late', 'out-0']),
  );
  assert.deepEqual(
    xiFromSet.map((p) => p.id),
    ['out-0', 'gk-late'],
  );
  const xiUnmatchedSet = selectCohortPlayers(
    [outfield[0], lateGk],
    'startingXI',
    new Set(['missing-id']),
  );
  assert.equal(xiUnmatchedSet.length, 2);
});

test('buildDivisionComparison handles extra benchmark attributes, missing group data, and prompt fallbacks', () => {
  const sparseBenchmarks: DivisionBenchmarks = {
    competitionName: 'Regional League',
    scope: 'division',
    clubCount: 12,
    byPositionGroup: {
      GK: {
        sampleSize: 10,
        medianWeeklyWage: 0,
        medianAttributes: {
          reflexes: 12.0,
          bravery: 11.5,
          unknownAttr: 14.0,
          outOfRange: 99,
        } as Record<string, number>,
      },
      DEF: {
        sampleSize: 0,
        medianWeeklyWage: 0,
        medianAttributes: { tackling: 12.5 },
      },
      MID: {
        sampleSize: 20,
        medianWeeklyWage: 5_000,
        medianAttributes: { passing: 13.0 },
      },
      FWD: {
        sampleSize: 15,
        medianWeeklyWage: 6_000,
        medianAttributes: { finishing: 13.5 },
      },
    },
  };

  const gkWithNoAttrs = makePlayer({
    id: 'gk-empty',
    name: 'Empty Attr GK',
    position: 'GK',
    attributes: {},
  });
  const report = buildDivisionComparison([gkWithNoAttrs], sparseBenchmarks, 'startingXI', {
    maxAttributesPerGroup: 4,
  });
  assert.ok(report);
  const gk = report.groups.find((g) => g.group === 'GK');
  assert.ok(gk);
  assert.equal(gk.divisionMedianWeeklyWage, null);
  assert.equal(gk.wageDelta, null);
  assert.deepEqual(
    gk.attributes.map((a) => a.key),
    ['reflexes', 'bravery'],
  );
  assert.equal(gk.attributes[0].clubAvg, null);
  assert.equal(gk.attributes[0].delta, null);

  assert.deepEqual(normalizeStandingRows({ leagueStanding: null }), {
    rows: [],
    isFallbackTop5: false,
    totalTeams: 0,
  });
  assert.deepEqual(
    normalizeStandingRows({
      leagueStanding: {
        competitionName: 'Regional League',
        position: 1,
        totalTeams: 12,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDiff: 0,
        points: 0,
        nextOpponentStanding: null,
        top5: [],
      },
    }),
    { rows: [], isFallbackTop5: false, totalTeams: 12 },
  );

  const promptWithoutStanding = buildLeagueReportAnalystPrompt({
    clubName: 'Test FC',
    report,
    leagueStanding: null,
  });
  assert.match(promptWithoutStanding, /Review Test FC's squad benchmarks against Regional League/);

  const rivalPromptMinimal = buildRivalClubAnalystPrompt({
    managedClubName: 'Test FC',
    rival: {
      clubUid: 42,
      clubName: 'Minimal Rival',
      playerCount: 0,
      reputation: null,
      squadValue: null,
      weeklyWageBill: null,
      avgAge: null,
      roster: [],
    },
  });
  assert.match(rivalPromptMinimal, /Scout division rival Minimal Rival for Test FC/);
});
