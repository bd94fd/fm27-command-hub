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

  test('R919: preserves baseline H2H tie order and negative points deductions when overrides are empty', () => {
    const h2hAndDeductedRows: LeagueTableRow[] = [
      makeRow(1, 401, 'Real Madrid', 78, 65, 33, 38), // GD +32, ahead on H2H
      makeRow(2, 402, 'Barcelona', 78, 79, 38, 38), // GD +41, 2nd on H2H
      makeRow(3, 403, 'Luton', -2, 22, 48, 38),
      makeRow(4, 404, 'Derby', -6, 20, 50, 38),
    ];

    const realMadridBaseline = recalculateTurningPointsStandings({
      rows: h2hAndDeductedRows,
      managedClubUid: 401,
      matches: [],
      overrides: {},
    });
    assert.equal(realMadridBaseline.summary.activeFlipCount, 0);
    assert.equal(realMadridBaseline.summary.simulatedPosition, 1);
    assert.equal(realMadridBaseline.summary.positionDelta, 0);
    assert.equal(realMadridBaseline.summary.pointsDelta, 0);
    assert.deepEqual(
      realMadridBaseline.rows.map((r) => ({
        club: r.clubName,
        pts: r.points,
        ptsDelta: r.pointsDelta,
        pos: r.simulatedPosition,
        posDelta: r.positionDelta,
      })),
      [
        { club: 'Real Madrid', pts: 78, ptsDelta: 0, pos: 1, posDelta: 0 },
        { club: 'Barcelona', pts: 78, ptsDelta: 0, pos: 2, posDelta: 0 },
        { club: 'Luton', pts: -2, ptsDelta: 0, pos: 3, posDelta: 0 },
        { club: 'Derby', pts: -6, ptsDelta: 0, pos: 4, posDelta: 0 },
      ],
    );

    // Flipping a loss to a win for Derby (-6 pts) adds +3 without clamping to 0
    const derbyFlip = recalculateTurningPointsStandings({
      rows: h2hAndDeductedRows,
      managedClubUid: 404,
      matches: [
        {
          id: 'derby-loss',
          opponentClubUid: 403,
          goalsFor: 0,
          goalsAgainst: 1,
          actualOutcome: 'L',
        },
      ],
      overrides: { 'derby-loss': 'W' },
    });
    assert.equal(derbyFlip.summary.actualPoints, -6);
    assert.equal(derbyFlip.summary.simulatedPoints, -3);
    assert.equal(derbyFlip.summary.pointsDelta, 3);
    assert.equal(derbyFlip.summary.simulatedPosition, 3);
    assert.equal(derbyFlip.summary.positionDelta, 1);

    const lutonAfter = derbyFlip.rows.find((r) => r.clubUid === 403);
    assert.ok(lutonAfter);
    assert.equal(lutonAfter.points, -5);
    assert.equal(lutonAfter.pointsDelta, -3);
    assert.equal(lutonAfter.simulatedPosition, 4);

    // Untouched 78-pt H2H tier retains original actualPosition order (Real Madrid 1st, Barcelona 2nd)
    assert.equal(derbyFlip.rows[0].clubName, 'Real Madrid');
    assert.equal(derbyFlip.rows[0].simulatedPosition, 1);
    assert.equal(derbyFlip.rows[0].positionDelta, 0);
    assert.equal(derbyFlip.rows[1].clubName, 'Barcelona');
    assert.equal(derbyFlip.rows[1].simulatedPosition, 2);
    assert.equal(derbyFlip.rows[1].positionDelta, 0);
  });

  test('R919: maintains strict weak ordering when a flipped club joins a 3-club tie tier', () => {
    const threeWayRows: LeagueTableRow[] = [
      makeRow(1, 501, 'Club H2H First', 50, 40, 30, 30), // GD +10, GF 40
      makeRow(2, 502, 'Club GD Leader', 50, 52, 32, 30), // GD +20, GF 52
      makeRow(3, 503, 'Club Challenger', 47, 46, 30, 30), // GD +16, GF 46
      makeRow(4, 504, 'Club Opponent', 44, 30, 40, 30), // GD -10, GF 30
    ];

    const match = {
      id: 'challenger-flip',
      opponentClubUid: 504,
      goalsFor: 0,
      goalsAgainst: 1,
      actualOutcome: 'L' as const,
    };

    // Flipping Challenger L (0-1) -> W (1-0) brings it to 50 pts, GD +18, GF 47
    // Now the 50-pt tier has an affected club -> ordered cleanly by GD, GF, actualPosition
    const forward = recalculateTurningPointsStandings({
      rows: threeWayRows,
      managedClubUid: 503,
      matches: [match],
      overrides: { 'challenger-flip': 'W' },
    });
    const reversedInput = recalculateTurningPointsStandings({
      rows: [...threeWayRows].reverse(),
      managedClubUid: 503,
      matches: [match],
      overrides: { 'challenger-flip': 'W' },
    });

    assert.deepEqual(
      forward.rows.map((r) => r.clubName),
      ['Club GD Leader', 'Club Challenger', 'Club H2H First', 'Club Opponent'],
    );
    assert.deepEqual(
      reversedInput.rows.map((r) => r.clubName),
      forward.rows.map((r) => r.clubName),
    );
  });

  test('R919: buildSeasonTurningPoints avoids phantom rankSwing inflation for deducted clubs and untouched H2H ties', () => {
    const rows: LeagueTableRow[] = [
      makeRow(1, 601, 'Real Madrid', 78, 65, 33, 38), // GD +32 (H2H 1st)
      makeRow(2, 602, 'Barcelona', 78, 79, 38, 38), // GD +41 (H2H 2nd)
      makeRow(3, 603, 'Midtable FC', 30, 35, 35, 38),
      makeRow(4, 604, 'Luton', 1, 22, 48, 38),
      makeRow(5, 605, 'Derby', -6, 20, 50, 38),
    ];

    const report = buildSeasonTurningPoints({
      clubName: 'Derby',
      leagueStanding: {
        competitionName: 'Championship',
        position: 5,
        totalTeams: rows.length,
        played: 38,
        points: -6,
        goalDiff: -30,
        rows,
        fixtures: [
          // Loss to Midtable FC (30 pts): flipping L->W moves Derby -6 -> -3, still 5th (rankSwing 0)
          makeFixture(603, 605, 1, 0, '2027-04-01'),
          // Loss to Real Madrid: flipping L->W moves Derby -6 -> -3, still 5th (rankSwing 0)
          makeFixture(601, 605, 2, 0, '2027-03-10'),
        ],
      },
    });

    assert.equal(report.available, true);
    assert.equal(report.baselineStandings?.summary.simulatedPoints, -6);
    assert.equal(report.baselineStandings?.summary.simulatedPosition, 5);
    assert.equal(report.baselineStandings?.summary.positionDelta, 0);
    assert.equal(report.baselineStandings?.rows[0].clubName, 'Real Madrid');
    assert.equal(report.baselineStandings?.rows[1].clubName, 'Barcelona');
    for (const tp of report.turningPoints) {
      assert.equal(
        tp.maxRankSwing,
        0,
        `Expected 0 rankSwing for Derby (-6 -> -3 still behind Luton at 1 pt), got ${tp.maxRankSwing}`,
      );
    }
  });

  test('R919: rejects negative goal sentinel fixtures while preserving 0-0 draws', () => {
    const negativeOnly = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding: {
        competitionName: 'Premier League',
        position: 2,
        totalTeams: SAMPLE_ROWS.length,
        played: 38,
        points: 78,
        goalDiff: 36,
        rows: SAMPLE_ROWS,
        fixtures: [
          makeFixture(101, 100, -1, -1, '2027-03-14', true),
          makeFixture(100, 102, -1, 2, '2027-03-21', true),
          makeFixture(100, 103, 2, -1, '2027-03-28', true),
        ],
      },
    });
    assert.equal(negativeOnly.available, false);
    assert.equal(negativeOnly.unavailableReason, 'no_played_matches');
    assert.equal(negativeOnly.playedLeagueMatchesCount, 0);

    const withZeroZero = buildSeasonTurningPoints({
      clubName: 'FC Tactical',
      leagueStanding: {
        competitionName: 'Premier League',
        position: 2,
        totalTeams: SAMPLE_ROWS.length,
        played: 38,
        points: 78,
        goalDiff: 36,
        rows: SAMPLE_ROWS,
        fixtures: [
          makeFixture(101, 100, -1, -1, '2027-03-14', true),
          makeFixture(100, 102, 0, 0, '2027-03-21', true),
        ],
      },
    });
    assert.equal(withZeroZero.available, true);
    assert.equal(withZeroZero.playedLeagueMatchesCount, 1);
    assert.equal(withZeroZero.turningPoints[0].scoreline, '0-0');
    assert.equal(withZeroZero.turningPoints[0].actualOutcome, 'D');
  });
});
