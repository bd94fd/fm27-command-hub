/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type {
  CompetitionRegistrationRules,
  DivisionFixture,
  LeagueTableRow,
} from '../types/fmSave';
import type { SeasonRecapLeagueSnapshot } from './seasonRecapAwards';
import { buildSeasonTurningPoints, recalculateTurningPointsStandings } from './seasonTurningPoints';

function makeRow(
  position: number,
  clubUid: number,
  clubName: string,
  pts: number,
  gf: number,
  ga: number,
  played = 38,
): LeagueTableRow {
  const won = Math.floor(pts / 3);
  const drawn = pts - won * 3;
  const lost = Math.max(0, played - won - drawn);
  return {
    position,
    clubUid,
    clubName,
    played,
    won,
    drawn,
    lost,
    goalsFor: gf,
    goalsAgainst: ga,
    goalDifference: gf - ga,
    points: pts,
    form: ['W', 'D', 'W', 'L', 'W'],
  };
}

function makeFixture(
  homeClubUid: number,
  awayClubUid: number,
  homeGoals: number | null,
  awayGoals: number | null,
  dateIso: string | null,
  played = true,
): DivisionFixture {
  return {
    homeClubUid,
    awayClubUid,
    homeGoals,
    awayGoals,
    dateIso,
    played,
  };
}

const SAMPLE_ROWS: LeagueTableRow[] = [
  makeRow(1, 101, 'Arsenal', 80, 74, 35),
  makeRow(2, 100, 'FC Tactical', 78, 70, 34),
  makeRow(3, 102, 'Man City', 74, 68, 37),
  makeRow(4, 103, 'Liverpool', 71, 64, 36),
  makeRow(5, 104, 'Chelsea', 66, 58, 39),
  makeRow(6, 105, 'Aston Villa', 63, 55, 41),
  makeRow(7, 106, 'Newcastle', 54, 49, 44),
  makeRow(8, 107, 'Southampton', 30, 32, 66),
];

const SAMPLE_RULES: CompetitionRegistrationRules = {
  competitionName: 'Premier League',
  maxSquadSize: 25,
  minHomegrownClub: null,
  minHomegrownNation: 8,
  maxForeignPlayers: null,
  u21Exempt: true,
  matchdaySubsLimit: 5,
  promotionPlaces: 1,
  playoffPlaces: 3,
  relegationPlaces: 1,
};

describe('seasonTurningPoints', () => {
  test('deterministically ranks top 3 turning points prioritizing rank swing, six-pointers, and tight margins', () => {
    const fixtures: DivisionFixture[] = [
      // Six-pointer loss away to 1st-place Arsenal (1-2): flipping to Win yields +1 rank, 6-pt swing, zone change
      makeFixture(101, 100, 2, 1, '2027-03-14'),
      // Tight draw at home vs 4th-place Liverpool (1-1)
      makeFixture(100, 103, 1, 1, '2027-02-02'),
      // Six-pointer loss away to 3rd-place Man City (0-1)
      makeFixture(102, 100, 1, 0, '2027-04-19'),
      // Blowout win vs bottom-placed Southampton (4-0) — lower priority than close six-pointers
      makeFixture(100, 107, 4, 0, '2027-01-10'),
      // Unplayed fixture — must be ignored
      makeFixture(100, 106, null, null, '2027-05-25', false),
      // Unrelated fixture between two other clubs — must be ignored
      makeFixture(101, 102, 1, 1, '2027-03-20'),
    ];

    const leagueStanding: SeasonRecapLeagueSnapshot = {
      competitionName: 'Premier League',
      position: 2,
      totalTeams: SAMPLE_ROWS.length,
      played: 38,
      points: 78,
      goalDiff: 36,
      rows: SAMPLE_ROWS,
      fixtures,
    };

    const reportA = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding,
      competitionRules: SAMPLE_RULES,
    });
    const reportB = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding,
      competitionRules: SAMPLE_RULES,
    });

    assert.equal(reportA.available, true);
    assert.equal(reportA.unavailableReason, null);
    assert.equal(reportA.playedLeagueMatchesCount, 4);
    assert.equal(reportA.turningPoints.length, 3);

    // Deterministic across repeated runs
    assert.deepEqual(
      reportA.turningPoints.map((m) => m.id),
      reportB.turningPoints.map((m) => m.id),
    );

    // #1 must be Arsenal (A) 1-2 Loss because flipping it swings 1st <-> 2nd and changes zone
    assert.equal(reportA.turningPoints[0].rank, 1);
    assert.equal(reportA.turningPoints[0].opponentName, 'Arsenal');
    assert.equal(reportA.turningPoints[0].venue, 'A');
    assert.equal(reportA.turningPoints[0].scoreline, '1-2');
    assert.equal(reportA.turningPoints[0].actualOutcome, 'L');
    assert.equal(reportA.turningPoints[0].bestFlipOutcome, 'W');
    assert.equal(reportA.turningPoints[0].maxRankSwing, 1);
    assert.equal(reportA.turningPoints[0].maxPointsSwing, 6);
    assert.equal(reportA.turningPoints[0].isSixPointer, true);
    assert.match(reportA.turningPoints[0].impactNote, /Direct title rival \(#1\) · 6-pt swing/);

    // Blowout vs Southampton should not outrank the 3 rival fixtures
    assert.equal(
      reportA.turningPoints.some((m) => m.opponentName === 'Southampton'),
      false,
    );
  });

  test('six-pointer flip adjusts BOTH managed club and opponent points, GD, rank, and zone', () => {
    const fixtures: DivisionFixture[] = [makeFixture(101, 100, 2, 1, '2027-03-14')];
    const leagueStanding: SeasonRecapLeagueSnapshot = {
      competitionName: 'Premier League',
      position: 2,
      totalTeams: SAMPLE_ROWS.length,
      played: 38,
      points: 78,
      goalDiff: 36,
      rows: SAMPLE_ROWS,
      fixtures,
    };

    const report = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding,
      competitionRules: SAMPLE_RULES,
    });
    assert.equal(report.available, true);
    const arsenalMatch = report.turningPoints[0];

    const simulated = recalculateTurningPointsStandings({
      rows: SAMPLE_ROWS,
      managedClubUid: 100,
      matches: report.turningPoints,
      overrides: { [arsenalMatch.id]: 'W' },
      competitionRules: SAMPLE_RULES,
      totalTeams: SAMPLE_ROWS.length,
    });

    // Managed club: 78 -> 81 pts (+3), +36 -> +38 GD (+2), 2nd -> 1st (+1 place), playoff -> promotion
    assert.equal(simulated.summary.actualPosition, 2);
    assert.equal(simulated.summary.simulatedPosition, 1);
    assert.equal(simulated.summary.positionDelta, 1);
    assert.equal(simulated.summary.simulatedPoints, 81);
    assert.equal(simulated.summary.pointsDelta, 3);
    assert.equal(simulated.summary.simulatedGoalDiff, 38);
    assert.equal(simulated.summary.goalDiffDelta, 2);
    assert.equal(simulated.summary.actualZone, 'playoff');
    assert.equal(simulated.summary.simulatedZone, 'promotion');
    assert.equal(simulated.summary.zoneChanged, true);
    assert.equal(simulated.summary.activeFlipCount, 1);

    // Opponent (Arsenal): 80 -> 77 pts (-3), +39 -> +37 GD (-2), 1st -> 2nd (-1 place)
    const arsenalRow = simulated.rows.find((r) => r.clubUid === 101);
    assert.ok(arsenalRow);
    assert.equal(arsenalRow.simulatedPosition, 2);
    assert.equal(arsenalRow.positionDelta, -1);
    assert.equal(arsenalRow.points, 77);
    assert.equal(arsenalRow.pointsDelta, -3);
    assert.equal(arsenalRow.goalDifference, 37);
    assert.equal(arsenalRow.goalDiffDelta, -2);
    assert.equal(arsenalRow.isAffectedOpponent, true);
    assert.equal(arsenalRow.actualZone, 'promotion');
    assert.equal(arsenalRow.simulatedZone, 'playoff');
    assert.equal(arsenalRow.zoneChanged, true);

    // Neighbor window is Top 6
    assert.equal(simulated.neighborRows.length, 6);
    assert.equal(simulated.neighborWindowLabel, 'Top 6');
  });

  test('sorts ties strictly by points, goal difference, and goals scored', () => {
    const tieRows: LeagueTableRow[] = [
      makeRow(1, 201, 'Club Alpha', 50, 40, 30), // GD +10, GF 40
      makeRow(2, 202, 'Club Beta', 49, 45, 36), // GD +9, GF 45
      makeRow(3, 203, 'Club Gamma', 48, 50, 41), // GD +9, GF 50
    ];

    // Club Beta drew 1-1 with Club Gamma -> flip to Beta Win (+2 pts -> 51? Wait: let's test exact points tie!)
    // Actually: Club Beta lost 0-1 to Club Gamma -> flip to Draw: Beta +1 pt (50 pts, GD +10, GF 46), Gamma -2 pts (46 pts)
    const match = {
      id: 'm-tie',
      opponentClubUid: 203,
      goalsFor: 0,
      goalsAgainst: 1,
      actualOutcome: 'L' as const,
    };

    const sim = recalculateTurningPointsStandings({
      rows: tieRows,
      managedClubUid: 202,
      matches: [match],
      overrides: { 'm-tie': 'D' },
    });

    // Club Beta now has 50 pts, GD +10, GF 46 vs Club Alpha 50 pts, GD +10, GF 40 -> Beta takes 1st on GF!
    assert.equal(sim.rows[0].clubName, 'Club Beta');
    assert.equal(sim.rows[0].points, 50);
    assert.equal(sim.rows[0].goalDifference, 10);
    assert.equal(sim.rows[0].goalsFor, 46);
    assert.equal(sim.rows[1].clubName, 'Club Alpha');
    assert.equal(sim.rows[2].clubName, 'Club Gamma');
    assert.equal(sim.rows[2].points, 46);
  });

  test('applies combined multi-match flips cumulatively across multiple matches including same opponent', () => {
    const fixtures: DivisionFixture[] = [
      makeFixture(101, 100, 2, 1, '2027-03-14'), // Loss vs Arsenal
      makeFixture(100, 103, 1, 1, '2027-02-02'), // Draw vs Liverpool
      makeFixture(102, 100, 1, 0, '2027-04-19'), // Loss vs Man City
    ];
    const leagueStanding: SeasonRecapLeagueSnapshot = {
      competitionName: 'Premier League',
      position: 2,
      totalTeams: SAMPLE_ROWS.length,
      played: 38,
      points: 78,
      goalDiff: 36,
      rows: SAMPLE_ROWS,
      fixtures,
    };

    const report = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding,
      competitionRules: SAMPLE_RULES,
    });
    assert.equal(report.turningPoints.length, 3);

    const overrides: Record<string, 'W' | 'D' | 'L'> = {};
    for (const tp of report.turningPoints) {
      overrides[tp.id] = 'W';
    }

    const sim = recalculateTurningPointsStandings({
      rows: SAMPLE_ROWS,
      managedClubUid: 100,
      matches: report.turningPoints,
      overrides,
      competitionRules: SAMPLE_RULES,
    });

    // +3 (Arsenal L->W) +2 (Liverpool D->W) +3 (Man City L->W) = +8 pts -> 86 pts
    assert.equal(sim.summary.activeFlipCount, 3);
    assert.equal(sim.summary.simulatedPoints, 86);
    assert.equal(sim.summary.pointsDelta, 8);
    assert.equal(sim.summary.simulatedPosition, 1);

    // All three opponents lose points
    assert.equal(sim.rows.find((r) => r.clubUid === 101)?.points, 77); // -3
    assert.equal(sim.rows.find((r) => r.clubUid === 103)?.points, 70); // -1
    assert.equal(sim.rows.find((r) => r.clubUid === 102)?.points, 71); // -3

    // Clearing overrides restores exact baseline
    const reset = recalculateTurningPointsStandings({
      rows: SAMPLE_ROWS,
      managedClubUid: 100,
      matches: report.turningPoints,
      overrides: {},
      competitionRules: SAMPLE_RULES,
    });
    assert.equal(reset.summary.activeFlipCount, 0);
    assert.equal(reset.summary.simulatedPosition, 2);
    assert.equal(reset.summary.simulatedPoints, 78);
    assert.equal(reset.summary.positionDelta, 0);
  });

  test('handles Fast Sync, missing fixtures, missing standings, and zero played matches gracefully', () => {
    const fastSync = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding: {
        competitionName: 'Premier League',
        position: 2,
        totalTeams: SAMPLE_ROWS.length,
        played: 38,
        points: 78,
        goalDiff: 36,
        rows: SAMPLE_ROWS,
        fixtures: [makeFixture(101, 100, 2, 1, '2027-03-14')],
      },
      isFastSync: true,
    });
    assert.equal(fastSync.available, false);
    assert.equal(fastSync.unavailableReason, 'fast_sync');

    const noFixtures = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding: {
        competitionName: 'Premier League',
        position: 2,
        totalTeams: SAMPLE_ROWS.length,
        played: 38,
        points: 78,
        goalDiff: 36,
        rows: SAMPLE_ROWS,
      },
    });
    assert.equal(noFixtures.available, false);
    assert.equal(noFixtures.unavailableReason, 'no_fixtures');

    const noStandings = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding: null,
    });
    assert.equal(noStandings.available, false);
    assert.equal(noStandings.unavailableReason, 'no_standings');

    const noPlayed = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding: {
        competitionName: 'Premier League',
        position: 2,
        totalTeams: SAMPLE_ROWS.length,
        played: 0,
        points: 0,
        goalDiff: 0,
        rows: SAMPLE_ROWS,
        fixtures: [makeFixture(101, 100, null, null, '2027-08-14', false)],
      },
    });
    assert.equal(noPlayed.available, false);
    assert.equal(noPlayed.unavailableReason, 'no_played_matches');
  });

  test('slices Bottom 6 and mid-table Neighbor Standings windows correctly', () => {
    const fixtures: DivisionFixture[] = [makeFixture(107, 106, 0, 1, '2027-04-01')];
    const bottomReport = buildSeasonTurningPoints({
      clubName: 'Southampton',
      leagueStanding: {
        competitionName: 'Premier League',
        position: 8,
        totalTeams: SAMPLE_ROWS.length,
        played: 38,
        points: 30,
        goalDiff: -34,
        rows: SAMPLE_ROWS,
        fixtures,
      },
      competitionRules: SAMPLE_RULES,
    });

    assert.equal(bottomReport.available, true);
    assert.equal(bottomReport.baselineStandings?.neighborWindowLabel, 'Bottom 6');
    assert.equal(bottomReport.baselineStandings?.neighborRows.length, 6);
    assert.equal(bottomReport.baselineStandings?.summary.actualZone, 'relegation');

    // Mid-table club (position 5 out of 8) -> Pos 3–8 or Pos 3–8
    const midRows: LeagueTableRow[] = Array.from({ length: 12 }, (_, idx) =>
      makeRow(idx + 1, 300 + idx, `Club ${idx + 1}`, 60 - idx * 3, 40 - idx, 30 + idx),
    );
    const midSim = recalculateTurningPointsStandings({
      rows: midRows,
      managedClubUid: 305, // 6th out of 12
      matches: [],
      overrides: {},
    });
    assert.equal(midSim.neighborWindowLabel, 'Pos 4\u20139');
    assert.equal(midSim.neighborRows.length, 6);
  });
});
