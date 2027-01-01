/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { measureWithGuardrail } from '../testUtils/timingGuardrail';
import type {
  CompetitionRegistrationRules,
  DivisionFixture,
  LeagueTableRow,
  UpcomingFixtureRecord,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import {
  buildLeagueEloSeries,
  buildSeasonTrajectory,
  buildStandingsRaceFrames,
  computeFixtureLambdas,
  computeNextMatchPoissonOdds,
  computePoissonOutcome,
  ELO_BASE_RATING,
  ELO_HOME_ADVANTAGE,
  ELO_K_FACTOR,
  ELO_MIN_MATCHES,
  fitGoalModel,
  formatOrdinal,
  resolveProjectionZoneConfig,
  simulateLeagueProjections,
} from './leagueProjections';

function make20ClubLeague(): {
  rows: LeagueTableRow[];
  fixtures: DivisionFixture[];
  standing: NonNullable<DecodedFmSavePayload['leagueStanding']>;
} {
  const clubNames = [
    'Liverpool',
    'Arsenal',
    'Man City',
    'Chelsea',
    'Aston Villa',
    'Newcastle',
    'Nottm Forest',
    'Bournemouth',
    'Brighton',
    'Fulham',
    'Brentford',
    'Tottenham',
    'Man Utd',
    'West Ham',
    'Crystal Palace',
    'Everton',
    'Wolves',
    'Ipswich',
    'Leicester',
    'Southampton',
  ];

  const clubCount = clubNames.length;
  const uids = clubNames.map((_, i) => 1001 + i);
  const fixtures: DivisionFixture[] = [];

  // Build deterministic double round-robin (380 fixtures total):
  // First half (190 fixtures) + 30 second-half fixtures played (220 played, 160 remaining)
  const pts = new Int32Array(clubCount);
  const won = new Int32Array(clubCount);
  const drawn = new Int32Array(clubCount);
  const lost = new Int32Array(clubCount);
  const gf = new Int32Array(clubCount);
  const ga = new Int32Array(clubCount);
  const played = new Int32Array(clubCount);

  let dayOffset = 0;
  for (let round = 0; round < 2; round += 1) {
    for (let i = 0; i < clubCount; i += 1) {
      for (let j = i + 1; j < clubCount; j += 1) {
        const h = round === 0 ? i : j;
        const a = round === 0 ? j : i;
        const isPlayed = round === 0 || (i < 6 && j < 12);
        const dt = new Date(Date.UTC(2026, 7, 15 + Math.floor(dayOffset / 10) * 7));
        const dateIso = dt.toISOString().slice(0, 10);
        dayOffset += 1;

        if (isPlayed) {
          // Stronger (lower index) teams score more and concede fewer
          const hGoals = Math.max(0, Math.min(4, Math.round(2.4 - h * 0.09 + a * 0.05)));
          const aGoals = Math.max(0, Math.min(3, Math.round(1.6 - a * 0.07 + h * 0.04)));
          fixtures.push({
            homeClubUid: uids[h],
            awayClubUid: uids[a],
            homeGoals: hGoals,
            awayGoals: aGoals,
            dateIso,
            played: true,
          });
          played[h] += 1;
          played[a] += 1;
          gf[h] += hGoals;
          ga[h] += aGoals;
          gf[a] += aGoals;
          ga[a] += hGoals;
          if (hGoals > aGoals) {
            won[h] += 1;
            lost[a] += 1;
            pts[h] += 3;
          } else if (hGoals < aGoals) {
            won[a] += 1;
            lost[h] += 1;
            pts[a] += 3;
          } else {
            drawn[h] += 1;
            drawn[a] += 1;
            pts[h] += 1;
            pts[a] += 1;
          }
        } else {
          fixtures.push({
            homeClubUid: uids[h],
            awayClubUid: uids[a],
            homeGoals: null,
            awayGoals: null,
            dateIso,
            played: false,
          });
        }
      }
    }
  }

  const rows: LeagueTableRow[] = clubNames
    .map((clubName, idx) => ({
      position: 0,
      clubUid: uids[idx],
      clubName,
      played: played[idx],
      won: won[idx],
      drawn: drawn[idx],
      lost: lost[idx],
      goalsFor: gf[idx],
      goalsAgainst: ga[idx],
      goalDifference: gf[idx] - ga[idx],
      points: pts[idx],
      form: ['W', 'W', 'D', 'W', 'L'],
    }))
    .sort(
      (a, b) =>
        b.points - a.points || b.goalDifference - a.goalDifference || b.goalsFor - a.goalsFor,
    )
    .map((row, idx) => ({ ...row, position: idx + 1 }));

  const arsenal = rows.find((r) => r.clubName === 'Arsenal') ?? rows[1];
  const villa = rows.find((r) => r.clubName === 'Aston Villa') ?? rows[4];

  const standing: NonNullable<DecodedFmSavePayload['leagueStanding']> = {
    competitionId: 11,
    competitionName: 'Premier League',
    position: arsenal.position,
    totalTeams: clubCount,
    played: arsenal.played,
    won: arsenal.won,
    drawn: arsenal.drawn,
    lost: arsenal.lost,
    goalsFor: arsenal.goalsFor,
    goalsAgainst: arsenal.goalsAgainst,
    goalDiff: arsenal.goalDifference,
    points: arsenal.points,
    homeSplit: { played: 11, won: 8, drawn: 2, lost: 1, goalsFor: 24, goalsAgainst: 8, points: 26 },
    awaySplit: {
      played: 11,
      won: 6,
      drawn: 3,
      lost: 2,
      goalsFor: 18,
      goalsAgainst: 11,
      points: 21,
    },
    nextOpponentStanding: {
      clubName: villa.clubName,
      position: villa.position,
      points: villa.points,
      played: villa.played,
      goalDiff: villa.goalDifference,
    },
    top5: rows.slice(0, 5).map((r) => ({
      pos: r.position,
      club: r.clubName,
      played: r.played,
      pts: r.points,
      gd: r.goalDifference,
    })),
    rows,
    fixtures,
  };

  return { rows, fixtures, standing };
}

describe('R603 Poisson Goal Model, Monte Carlo Projections & Season Trajectory', () => {
  test('formatOrdinal formats English ordinals including teens correctly', () => {
    assert.equal(formatOrdinal(1), '1st');
    assert.equal(formatOrdinal(2), '2nd');
    assert.equal(formatOrdinal(3), '3rd');
    assert.equal(formatOrdinal(4), '4th');
    assert.equal(formatOrdinal(11), '11th');
    assert.equal(formatOrdinal(12), '12th');
    assert.equal(formatOrdinal(13), '13th');
    assert.equal(formatOrdinal(21), '21st');
  });

  test('Poisson probability conservation: W + D + L always sum to 100% with 2dp xG and ordered top 3 scorelines', () => {
    const cases = [
      { homeLambda: 2.15, awayLambda: 0.95, isManagedHome: true },
      { homeLambda: 0.72, awayLambda: 1.88, isManagedHome: false },
      { homeLambda: 1.35, awayLambda: 1.35, isManagedHome: true },
      { homeLambda: 0.2, awayLambda: 3.9, isManagedHome: true },
    ];
    for (const c of cases) {
      const odds = computePoissonOutcome({
        ...c,
        managedClubName: 'Arsenal',
        opponentName: 'Aston Villa',
        competitionName: 'Premier League',
        source: 'fixtures',
      });
      assert.equal(odds.winPct + odds.drawPct + odds.lossPct, 100);
      assert.ok(odds.winPct >= 0 && odds.drawPct >= 0 && odds.lossPct >= 0);
      assert.equal(odds.topScorelines.length, 3);
      assert.ok(odds.topScorelines[0].probability >= odds.topScorelines[1].probability);
      assert.ok(odds.topScorelines[1].probability >= odds.topScorelines[2].probability);
      assert.equal(odds.homeXg, Number(c.homeLambda.toFixed(2)));
      assert.equal(odds.awayXg, Number(c.awayLambda.toFixed(2)));
    }
  });

  test('fitGoalModel uses fixtures when present and degrades gracefully to table averages when absent', () => {
    const { rows, fixtures } = make20ClubLeague();

    const fixtureModel = fitGoalModel(rows, fixtures);
    assert.equal(fixtureModel.source, 'fixtures');
    assert.equal(fixtureModel.clubs.size, 20);
    const { homeLambda, awayLambda } = computeFixtureLambdas(fixtureModel, 1002, 1020);
    assert.ok(
      homeLambda > awayLambda,
      'Strong home club should have higher lambda than bottom club',
    );

    const fallbackModel = fitGoalModel(rows, null);
    assert.equal(fallbackModel.source, 'table_fallback');
    assert.equal(fallbackModel.clubs.size, 20);
    const fb = computeFixtureLambdas(fallbackModel, 1002, 1020);
    assert.ok(fb.homeLambda > fb.awayLambda);
  });

  test('computeNextMatchPoissonOdds computes domestic odds and ignores non-domestic cups', () => {
    const { standing } = make20ClubLeague();
    const leagueFixture: UpcomingFixtureRecord = {
      dateIso: '2027-01-24',
      dateDmy: '24/01/2027',
      competitionId: 11,
      competition: 'Premier League',
      opponent: 'Aston Villa',
      venue: 'H',
    };

    const odds = computeNextMatchPoissonOdds({
      leagueStanding: standing,
      upcomingFixtures: [leagueFixture],
      clubName: 'Arsenal',
      clubUid: 1002,
    });
    assert.ok(odds);
    assert.equal(odds.source, 'fixtures');
    assert.equal(odds.winPct + odds.drawPct + odds.lossPct, 100);
    assert.equal(odds.isHome, true);
    assert.equal(odds.topScorelines.length, 3);

    // Legacy / Fast Sync snapshot without fixtures still computes table_fallback odds
    const fastStanding = { ...standing, fixtures: undefined };
    const fallbackOdds = computeNextMatchPoissonOdds({
      leagueStanding: fastStanding,
      upcomingFixtures: [leagueFixture],
      clubName: 'Arsenal',
      clubUid: 1002,
    });
    assert.ok(fallbackOdds);
    assert.equal(fallbackOdds.source, 'table_fallback');
    assert.equal(fallbackOdds.winPct + fallbackOdds.drawPct + fallbackOdds.lossPct, 100);

    // Different competition ID (FA Cup) returns null
    const cupOdds = computeNextMatchPoissonOdds({
      leagueStanding: standing,
      upcomingFixtures: [{ ...leagueFixture, competitionId: 99, competition: 'FA Cup' }],
      clubName: 'Arsenal',
      clubUid: 1002,
    });
    assert.equal(cupOdds, null);
  });

  test('simulateLeagueProjections is deterministic across repeated 4,000-run executions within CI-safe guardrail', () => {
    const { standing } = make20ClubLeague();
    const { result: run1 } = measureWithGuardrail({
      label: '4,000-run league projection simulation',
      run: () =>
        simulateLeagueProjections({
          leagueStanding: standing,
          clubName: 'Arsenal',
          clubUid: 1002,
          nextOpponentName: 'Aston Villa',
          saveDate: '2027-01-20',
          iterations: 4000,
        }),
    });

    const run2 = simulateLeagueProjections({
      leagueStanding: standing,
      clubName: 'Arsenal',
      clubUid: 1002,
      nextOpponentName: 'Aston Villa',
      saveDate: '2027-01-20',
      iterations: 4000,
    });

    assert.equal(run1.hasFullSchedule, true);
    assert.equal(run1.iterations, 4000);
    assert.equal(run1.rows.length, 20);
    assert.deepEqual(run1.rows, run2.rows, 'Seeded Monte Carlo results must be deterministic');

    // Managed club & next opponent flags
    assert.equal(run1.rows.filter((r) => r.isManagedClub).length, 1);
    assert.equal(run1.rows.filter((r) => r.isNextOpponent).length, 1);

    // Title odds sum roughly to ~100% (within rounding tolerance across 20 clubs)
    const titleSum = run1.rows.reduce((acc, r) => acc + r.titlePct, 0);
    assert.ok(titleSum >= 95 && titleSum <= 105, `Unexpected titlePct sum: ${titleSum}`);

    // Finish bands are valid (1 <= p10 <= p90 <= 20)
    for (const r of run1.rows) {
      assert.ok(r.p10Position >= 1 && r.p10Position <= r.p90Position && r.p90Position <= 20);
      assert.ok(r.projectedPoints >= r.currentPoints);
    }
  });

  test('simulateLeagueProjections aligns zone probabilities to competitionRules and handles tiebreakers', () => {
    const rules: CompetitionRegistrationRules = {
      competitionName: 'Championship',
      maxSquadSize: 25,
      minHomegrownClub: 0,
      minHomegrownNation: 8,
      maxForeignPlayers: null,
      u21Exempt: true,
      matchdaySubsLimit: 5,
      promotionPlaces: 2,
      playoffPlaces: 4,
      relegationPlaces: 3,
    };

    const zoneCfg = resolveProjectionZoneConfig(24, rules);
    assert.equal(zoneCfg.topZoneLabel, 'Promo %');
    assert.equal(zoneCfg.topZonePlaces, 2);
    assert.equal(zoneCfg.hasPlayoffs, true);
    assert.equal(zoneCfg.playoffStart, 3);
    assert.equal(zoneCfg.playoffEnd, 6);
    assert.equal(zoneCfg.relegationStart, 22);

    // Tiebreaker test: 0 remaining fixtures, identical points, sorted by GD then GF
    const tiedRows: LeagueTableRow[] = [
      {
        position: 1,
        clubUid: 201,
        clubName: 'Club Alpha',
        played: 2,
        won: 1,
        drawn: 0,
        lost: 1,
        goalsFor: 4,
        goalsAgainst: 2,
        goalDifference: 2,
        points: 3,
        form: ['W', 'L'],
      },
      {
        position: 2,
        clubUid: 202,
        clubName: 'Club Beta',
        played: 2,
        won: 1,
        drawn: 0,
        lost: 1,
        goalsFor: 2,
        goalsAgainst: 4,
        goalDifference: -2,
        points: 3,
        form: ['L', 'W'],
      },
    ];
    const completedStanding: NonNullable<DecodedFmSavePayload['leagueStanding']> = {
      competitionId: 22,
      competitionName: 'Mini League',
      position: 1,
      totalTeams: 2,
      played: 2,
      won: 1,
      drawn: 0,
      lost: 1,
      goalsFor: 4,
      goalsAgainst: 2,
      goalDiff: 2,
      points: 3,
      nextOpponentStanding: null,
      top5: [],
      rows: tiedRows,
      fixtures: [
        {
          homeClubUid: 201,
          awayClubUid: 202,
          homeGoals: 4,
          awayGoals: 0,
          dateIso: '2026-08-15',
          played: true,
        },
        {
          homeClubUid: 202,
          awayClubUid: 201,
          homeGoals: 2,
          awayGoals: 0,
          dateIso: '2026-08-22',
          played: true,
        },
      ],
    };

    const proj = simulateLeagueProjections({
      leagueStanding: completedStanding,
      competitionRules: rules,
      saveDate: '2026-09-01',
      iterations: 200,
    });
    assert.equal(proj.hasFullSchedule, true);
    assert.equal(proj.rows[0].clubName, 'Club Alpha');
    assert.equal(proj.rows[0].titlePct, 100);
    assert.equal(proj.rows[1].titlePct, 0);
  });

  test('simulateLeagueProjections and buildSeasonTrajectory degrade gracefully when fixtures are missing', () => {
    const { standing } = make20ClubLeague();
    const legacyStanding = { ...standing, fixtures: undefined };

    const proj = simulateLeagueProjections({ leagueStanding: legacyStanding });
    assert.equal(proj.hasFullSchedule, false);
    assert.equal(proj.rows.length, 0);

    const traj = buildSeasonTrajectory({ leagueStanding: legacyStanding });
    assert.equal(traj.hasFullSchedule, false);
    assert.equal(traj.series.length, 0);
  });

  test('buildSeasonTrajectory computes monotonic cumulative points and valid matchday positions', () => {
    const { standing } = make20ClubLeague();
    const proj = simulateLeagueProjections({
      leagueStanding: standing,
      clubName: 'Arsenal',
      clubUid: 1002,
      nextOpponentName: 'Aston Villa',
      saveDate: '2027-01-20',
      iterations: 500,
    });

    const traj = buildSeasonTrajectory({
      leagueStanding: standing,
      clubName: 'Arsenal',
      clubUid: 1002,
      nextOpponentName: 'Aston Villa',
      projection: proj,
    });

    assert.equal(traj.hasFullSchedule, true);
    assert.ok(traj.currentMatchday >= 19);
    assert.equal(traj.totalMatchdays, 38);
    assert.ok(traj.series.length >= 2 && traj.series.length <= 6);

    const arsenalSeries = traj.series.find((s) => s.isManagedClub);
    assert.ok(arsenalSeries, 'Managed club must be included in trajectory series');
    assert.ok(arsenalSeries.projectedPoints !== null);
    for (let i = 1; i < arsenalSeries.points.length; i += 1) {
      assert.ok(
        arsenalSeries.points[i].points >= arsenalSeries.points[i - 1].points,
        'Cumulative points must be non-decreasing',
      );
      assert.ok(
        arsenalSeries.points[i].position >= 1 && arsenalSeries.points[i].position <= 20,
        'Matchday position must stay within 1..20',
      );
    }
  });

  test('R603 leagueProjections.ts enforces Zero Raw CA/PA strictly', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/utils/leagueProjections.ts'), 'utf8');
    const forbidden =
      /\b(?:current_ability|potential_ability|currentAbility|potentialAbility|rawCa|rawPa)\b/i;
    assert.doesNotMatch(src, forbidden);
  });

  test('R660: preserves unsigned 32-bit clubUid >= 2^31 across simulation, goal model, and trajectory', () => {
    const { rows, fixtures, standing } = make20ClubLeague();
    const highUidBase = 2_200_000_000;
    const uidMap = new Map<number, number>();
    const highRows: LeagueTableRow[] = rows.map((row, idx) => {
      const highUid = highUidBase + idx + 1;
      uidMap.set(row.clubUid!, highUid);
      return { ...row, clubUid: highUid };
    });
    const highFixtures: DivisionFixture[] = fixtures.map((fx) => ({
      ...fx,
      homeClubUid: uidMap.get(fx.homeClubUid) ?? fx.homeClubUid,
      awayClubUid: uidMap.get(fx.awayClubUid) ?? fx.awayClubUid,
    }));
    const highStanding = { ...standing, rows: highRows, fixtures: highFixtures };
    const topClub = highRows[0];
    assert.equal(topClub.clubUid, 2_200_000_001);

    const proj = simulateLeagueProjections({
      leagueStanding: highStanding,
      clubName: topClub.clubName,
      clubUid: topClub.clubUid,
      saveDate: '2027-01-20',
      iterations: 600,
    });
    assert.equal(proj.hasFullSchedule, true);
    const topProj = proj.rows.find((r) => r.clubName === topClub.clubName);
    assert.ok(topProj);
    assert.equal(topProj.clubUid, 2_200_000_001);
    assert.ok(topProj.clubUid > 0, 'Unsigned 32-bit clubUid must never wrap negative');

    // Verify fitted goal model strengths are applied (top club vs bottom club diverge strongly)
    const bottomProj = proj.rows.find((r) => r.clubName === highRows[highRows.length - 1].clubName);
    assert.ok(bottomProj);
    assert.ok(topProj.projectedPoints > bottomProj.projectedPoints + 15);

    const traj = buildSeasonTrajectory({
      leagueStanding: highStanding,
      clubName: topClub.clubName,
      clubUid: topClub.clubUid,
      projection: proj,
    });
    const topSeries = traj.series.find((s) => s.clubUid === 2_200_000_001);
    assert.ok(topSeries, 'High-UID club must appear in trajectory series');
    assert.equal(topSeries.projectedPoints, topProj.projectedPoints);
  });

  test('R660: rejects played-only mid-season snapshots while preserving completed end-of-season schedules', () => {
    const { standing } = make20ClubLeague();
    const playedOnlyFixtures = standing.fixtures!.filter((fx) => fx.played);
    assert.ok(playedOnlyFixtures.length > 0 && playedOnlyFixtures.length < 380);

    const midSeasonProj = simulateLeagueProjections({
      leagueStanding: { ...standing, fixtures: playedOnlyFixtures },
      saveDate: '2027-01-20',
      iterations: 200,
    });
    assert.equal(midSeasonProj.hasFullSchedule, false);
    assert.equal(midSeasonProj.rows.length, 0);

    // Completed 4-team single round-robin (3 fixtures per club) with explicit competitionRules.fixturesPerClub
    const clubs = [301, 302, 303, 304];
    const completedFixtures: DivisionFixture[] = [
      {
        homeClubUid: 301,
        awayClubUid: 302,
        homeGoals: 2,
        awayGoals: 0,
        dateIso: '2026-08-10',
        played: true,
      },
      {
        homeClubUid: 303,
        awayClubUid: 304,
        homeGoals: 1,
        awayGoals: 1,
        dateIso: '2026-08-10',
        played: true,
      },
      {
        homeClubUid: 301,
        awayClubUid: 303,
        homeGoals: 1,
        awayGoals: 0,
        dateIso: '2026-08-17',
        played: true,
      },
      {
        homeClubUid: 302,
        awayClubUid: 304,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2026-08-17',
        played: true,
      },
      {
        homeClubUid: 301,
        awayClubUid: 304,
        homeGoals: 3,
        awayGoals: 0,
        dateIso: '2026-08-24',
        played: true,
      },
      {
        homeClubUid: 302,
        awayClubUid: 303,
        homeGoals: 0,
        awayGoals: 0,
        dateIso: '2026-08-24',
        played: true,
      },
    ];
    const completedRows: LeagueTableRow[] = [
      {
        position: 1,
        clubUid: clubs[0],
        clubName: 'Alpha',
        played: 3,
        won: 3,
        drawn: 0,
        lost: 0,
        goalsFor: 6,
        goalsAgainst: 0,
        goalDifference: 6,
        points: 9,
        form: ['W', 'W', 'W'],
      },
      {
        position: 2,
        clubUid: clubs[1],
        clubName: 'Beta',
        played: 3,
        won: 1,
        drawn: 1,
        lost: 1,
        goalsFor: 2,
        goalsAgainst: 3,
        goalDifference: -1,
        points: 4,
        form: ['L', 'W', 'D'],
      },
      {
        position: 3,
        clubUid: clubs[2],
        clubName: 'Gamma',
        played: 3,
        won: 0,
        drawn: 2,
        lost: 1,
        goalsFor: 1,
        goalsAgainst: 2,
        goalDifference: -1,
        points: 2,
        form: ['D', 'L', 'D'],
      },
      {
        position: 4,
        clubUid: clubs[3],
        clubName: 'Delta',
        played: 3,
        won: 0,
        drawn: 1,
        lost: 2,
        goalsFor: 2,
        goalsAgainst: 6,
        goalDifference: -4,
        points: 1,
        form: ['D', 'L', 'L'],
      },
    ];
    const completedStanding: NonNullable<DecodedFmSavePayload['leagueStanding']> = {
      ...standing,
      totalTeams: 4,
      rows: completedRows,
      fixtures: completedFixtures,
    };
    const customRules: CompetitionRegistrationRules = {
      maxSquadSize: 25,
      minHomegrownClub: 0,
      minHomegrownNation: 0,
      maxForeignPlayers: null,
      u21Exempt: null,
      matchdaySubsLimit: 5,
      fixturesPerClub: 3,
      promotionPlaces: 1,
      playoffPlaces: 0,
      relegationPlaces: 0,
    };
    const completedProj = simulateLeagueProjections({
      leagueStanding: completedStanding,
      competitionRules: customRules,
      saveDate: '2026-09-01',
      iterations: 200,
    });
    assert.equal(completedProj.hasFullSchedule, true);
    assert.equal(completedProj.rows[0].clubName, 'Alpha');
    assert.equal(completedProj.rows[0].titlePct, 100);
  });

  test('R660: preserves explicit relegationPlaces === 0, avoids playoff overlap, and classifies zone by projected rank', () => {
    const closedRules: CompetitionRegistrationRules = {
      competitionName: 'Closed Super League',
      maxSquadSize: 25,
      minHomegrownClub: 0,
      minHomegrownNation: 0,
      maxForeignPlayers: null,
      u21Exempt: null,
      matchdaySubsLimit: 5,
      promotionPlaces: 0,
      playoffPlaces: 4,
      relegationPlaces: 0,
    };

    const zoneCfg = resolveProjectionZoneConfig(20, closedRules);
    assert.equal(zoneCfg.relegationPlaces, 0);
    assert.equal(zoneCfg.relegationStart, 21);
    assert.equal(zoneCfg.topZonePlaces, 4);
    assert.equal(zoneCfg.hasPlayoffs, true);
    assert.equal(zoneCfg.playoffStart, 5);
    assert.equal(zoneCfg.playoffEnd, 8);

    // Construct a 6-team league where Club B is currently 3rd (currentPosition 3, outside top 2)
    // but has games in hand + stronger goal record so it projects 1st (inside top 2).
    const rows: LeagueTableRow[] = [
      {
        position: 1,
        clubUid: 501,
        clubName: 'Early Leader',
        played: 8,
        won: 3,
        drawn: 0,
        lost: 5,
        goalsFor: 6,
        goalsAgainst: 18,
        goalDifference: -12,
        points: 9,
        form: ['L', 'L', 'L', 'L', 'L'],
      },
      {
        position: 2,
        clubUid: 502,
        clubName: 'Second Place',
        played: 8,
        won: 3,
        drawn: 0,
        lost: 5,
        goalsFor: 7,
        goalsAgainst: 15,
        goalDifference: -8,
        points: 9,
        form: ['L', 'L', 'L', 'W', 'L'],
      },
      {
        position: 3,
        clubUid: 503,
        clubName: 'Rising Giant',
        played: 3,
        won: 3,
        drawn: 0,
        lost: 0,
        goalsFor: 15,
        goalsAgainst: 1,
        goalDifference: 14,
        points: 9,
        form: ['W', 'W', 'W'],
      },
      {
        position: 4,
        clubUid: 504,
        clubName: 'Mid Club',
        played: 5,
        won: 2,
        drawn: 1,
        lost: 2,
        goalsFor: 6,
        goalsAgainst: 6,
        goalDifference: 0,
        points: 7,
        form: ['W', 'D', 'L', 'W', 'L'],
      },
      {
        position: 5,
        clubUid: 505,
        clubName: 'Lower Mid',
        played: 5,
        won: 1,
        drawn: 1,
        lost: 3,
        goalsFor: 4,
        goalsAgainst: 8,
        goalDifference: -4,
        points: 4,
        form: ['L', 'D', 'L', 'W', 'L'],
      },
      {
        position: 6,
        clubUid: 506,
        clubName: 'Bottom Club',
        played: 5,
        won: 0,
        drawn: 1,
        lost: 4,
        goalsFor: 2,
        goalsAgainst: 12,
        goalDifference: -10,
        points: 1,
        form: ['L', 'L', 'L', 'D', 'L'],
      },
    ];
    const fixtures: DivisionFixture[] = [
      // Remaining games heavily favor Rising Giant (503) who has 7 games left
      {
        homeClubUid: 503,
        awayClubUid: 501,
        homeGoals: null,
        awayGoals: null,
        dateIso: '2027-02-01',
        played: false,
      },
      {
        homeClubUid: 503,
        awayClubUid: 502,
        homeGoals: null,
        awayGoals: null,
        dateIso: '2027-02-08',
        played: false,
      },
      {
        homeClubUid: 503,
        awayClubUid: 504,
        homeGoals: null,
        awayGoals: null,
        dateIso: '2027-02-15',
        played: false,
      },
      {
        homeClubUid: 503,
        awayClubUid: 505,
        homeGoals: null,
        awayGoals: null,
        dateIso: '2027-02-22',
        played: false,
      },
      {
        homeClubUid: 503,
        awayClubUid: 506,
        homeGoals: null,
        awayGoals: null,
        dateIso: '2027-03-01',
        played: false,
      },
      {
        homeClubUid: 504,
        awayClubUid: 503,
        homeGoals: null,
        awayGoals: null,
        dateIso: '2027-03-08',
        played: false,
      },
      {
        homeClubUid: 506,
        awayClubUid: 503,
        homeGoals: null,
        awayGoals: null,
        dateIso: '2027-03-15',
        played: false,
      },
    ];
    const { standing } = make20ClubLeague();
    const proj = simulateLeagueProjections({
      leagueStanding: { ...standing, totalTeams: 6, rows, fixtures },
      competitionRules: { ...closedRules, playoffPlaces: 2 },
      saveDate: '2027-01-20',
      iterations: 600,
    });
    assert.equal(proj.hasFullSchedule, true);
    assert.equal(proj.zoneConfig.relegationPlaces, 0);
    assert.equal(proj.rows[0].clubName, 'Rising Giant');
    assert.equal(proj.rows[0].currentPosition, 3);
    assert.equal(
      proj.rows[0].zone,
      'promotion',
      'Projected 1st must be classified as promotion even from current 3rd',
    );
    assert.equal(
      proj.rows[2].zone,
      'playoff',
      'Projected 3rd must be classified as playoff (non-overlapping top 2)',
    );
    assert.equal(proj.rows[3].zone, 'playoff', 'Projected 4th must be classified as playoff');
    assert.equal(proj.rows[4].zone, 'none', 'No relegation zone when relegationPlaces === 0');
    assert.equal(proj.rows[5].zone, 'none', 'No relegation zone when relegationPlaces === 0');
    assert.ok(proj.rows.every((r) => r.relegationPct === 0));
  });

  test('R660: computeNextMatchPoissonOdds resolves opponentClubUid and ignores blank clubName rows', () => {
    const { rows, standing } = make20ClubLeague();
    const blankRow: LeagueTableRow = {
      position: 21,
      clubUid: 9999,
      clubName: '   ',
      played: 20,
      won: 0,
      drawn: 0,
      lost: 20,
      goalsFor: 0,
      goalsAgainst: 60,
      goalDifference: -60,
      points: 0,
      form: ['L', 'L', 'L', 'L', 'L'],
    };
    const rowsWithBlank = [blankRow, ...rows];
    const standingWithBlank = { ...standing, rows: rowsWithBlank };
    const villaRow = rows.find((r) => r.clubName === 'Aston Villa')!;

    // Abbreviated opponent name that doesn't match 'Aston Villa' by string, resolved via opponentClubUid
    const oddsByUid = computeNextMatchPoissonOdds({
      leagueStanding: standingWithBlank,
      upcomingFixtures: [
        {
          dateIso: '2027-01-24',
          dateDmy: '24/01/2027',
          competitionId: 11,
          competition: 'Premier League',
          opponent: 'AVL',
          opponentClubUid: villaRow.clubUid,
          venue: 'H',
        },
      ],
      clubName: 'Arsenal',
      clubUid: 1002,
    });
    assert.ok(oddsByUid, 'Must resolve abbreviated opponent via opponentClubUid');
    assert.equal(oddsByUid.opponentName, 'Aston Villa');

    // Unknown opponent with no matching UID must NOT match the blank clubName row
    const unknownOdds = computeNextMatchPoissonOdds({
      leagueStanding: standingWithBlank,
      upcomingFixtures: [
        {
          dateIso: '2027-01-24',
          dateDmy: '24/01/2027',
          competitionId: 11,
          competition: 'Premier League',
          opponent: 'Nonexistent FC',
          opponentClubUid: null,
          venue: 'H',
        },
      ],
      clubName: 'Arsenal',
      clubUid: 1002,
    });
    assert.equal(unknownOdds, null, 'Blank clubName row must never match an unknown opponent');
  });

  test('R660: buildSeasonTrajectory applies official points deductions and derives true totalMatchdays', () => {
    const { rows, fixtures, standing } = make20ClubLeague();
    // Apply a -10 points deduction to Arsenal
    const deductedRows = rows.map((r) =>
      r.clubName === 'Arsenal' ? { ...r, points: r.points - 10 } : r,
    );
    const deductedStanding = { ...standing, rows: deductedRows };
    const arsenalRow = deductedRows.find((r) => r.clubName === 'Arsenal')!;

    const trajWithDeduction = buildSeasonTrajectory({
      leagueStanding: deductedStanding,
      clubName: 'Arsenal',
      clubUid: arsenalRow.clubUid,
      competitionRules: {
        maxSquadSize: 25,
        minHomegrownClub: 0,
        minHomegrownNation: 0,
        maxForeignPlayers: null,
        u21Exempt: null,
        matchdaySubsLimit: 5,
        fixturesPerClub: 34,
      },
    });
    assert.equal(
      trajWithDeduction.totalMatchdays,
      34,
      'Should honor competitionRules.fixturesPerClub',
    );
    const arsenalSeries = trajWithDeduction.series.find((s) => s.clubName === 'Arsenal');
    assert.ok(arsenalSeries);
    const lastPoint = arsenalSeries.points[arsenalSeries.points.length - 1];
    assert.equal(
      lastPoint.points,
      arsenalRow.points,
      'Cumulative points at current matchday must match official deducted row.points',
    );

    // Without competitionRules.fixturesPerClub, derive totalMatchdays from max scheduled fixtures per club
    // Single round-robin 20-club schedule (190 fixtures -> 19 per club, not hardcoded 38)
    const firstHalfOnly = fixtures.slice(0, 190);
    const singleRoundTraj = buildSeasonTrajectory({
      leagueStanding: { ...standing, fixtures: firstHalfOnly },
      clubName: 'Arsenal',
      clubUid: arsenalRow.clubUid,
    });
    assert.equal(
      singleRoundTraj.totalMatchdays,
      19,
      'Should derive totalMatchdays from max scheduled fixtures per club when rules omit fixturesPerClub',
    );
  });

  test('simulateLeagueProjections caches results by fingerprint, invalidates on input changes, and enforces 4-entry LRU bound', () => {
    const { standing, fixtures } = make20ClubLeague();

    const baseParams = {
      leagueStanding: standing,
      clubName: 'Arsenal',
      clubUid: 1001,
      nextOpponentName: 'Aston Villa',
      saveDate: '2027-02-01',
      iterations: 200,
    };

    const resA1 = simulateLeagueProjections(baseParams);
    const resA2 = simulateLeagueProjections({ ...baseParams });
    assert.equal(resA1, resA2, 'Identical inputs should return cached LeagueProjectionResult');

    // Invalidates when clubName / nextOpponentName / competitionRules / played fixture score changes
    const resDiffOpponent = simulateLeagueProjections({
      ...baseParams,
      nextOpponentName: 'Chelsea',
    });
    assert.notEqual(resDiffOpponent, resA1);

    const resDiffRules = simulateLeagueProjections({
      ...baseParams,
      competitionRules: {
        maxSquadSize: 25,
        minHomegrownClub: 0,
        minHomegrownNation: 0,
        maxForeignPlayers: null,
        u21Exempt: null,
        matchdaySubsLimit: 5,
        promotionPlaces: 2,
        playoffPlaces: 4,
        relegationPlaces: 3,
      },
    });
    assert.notEqual(resDiffRules, resA1);

    const modifiedFixtures = fixtures.map((fx, idx) =>
      idx === 0 && fx.played ? { ...fx, homeGoals: (fx.homeGoals ?? 0) + 2 } : fx,
    );
    const resDiffFixture = simulateLeagueProjections({
      ...baseParams,
      leagueStanding: { ...standing, fixtures: modifiedFixtures },
    });
    assert.notEqual(resDiffFixture, resA1);

    // 4-entry LRU eviction check: fill cache with 4 distinct dates (D1, D2, D3, D4)
    const d1 = simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-01' });
    const d2 = simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-02' });
    const d3 = simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-03' });
    const d4 = simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-04' });

    // Touch D1 so D2 becomes the least recently used entry
    assert.equal(simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-01' }), d1);

    // Insert D5 -> evicts D2 while retaining D1, D3, D4, D5
    const d5 = simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-05' });
    assert.equal(simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-01' }), d1);
    assert.equal(simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-03' }), d3);
    assert.equal(simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-04' }), d4);
    assert.equal(simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-05' }), d5);

    const d2Recomputed = simulateLeagueProjections({ ...baseParams, saveDate: '2027-03-02' });
    assert.notEqual(d2Recomputed, d2, 'Oldest LRU entry (D2) should have been evicted');
    assert.deepEqual(
      d2Recomputed,
      d2,
      'Recomputed evicted entry must stay deterministically equal',
    );
  });

  test('R825: simulateLeagueProjectionsAsync matches sync bit-for-bit, WeakMap cache hits via getCachedLeagueProjections, and AbortSignal cancels mid-run', async () => {
    const { simulateLeagueProjectionsAsync, getCachedLeagueProjections } =
      await import('./leagueProjections.ts');
    const { standing } = make20ClubLeague();
    const params = {
      leagueStanding: standing,
      clubName: 'Arsenal',
      saveDate: '2027-04-12',
      iterations: 600,
    };

    // Cold async run with small slice size emits preview and resolves to exact sync parity
    let previewCount = 0;
    let previewRuns = 0;
    const asyncResult = await simulateLeagueProjectionsAsync({
      ...params,
      sliceSize: 200,
      onProgress: (_preview, completed) => {
        previewCount += 1;
        previewRuns = completed;
      },
    });
    assert.ok(asyncResult, 'Expected completed async projection result');
    assert.equal(previewCount, 1, 'Expected one early preview callback before completion');
    assert.equal(previewRuns, 200);

    // WeakMap fast path must now return the exact cached reference
    const cachedRef = getCachedLeagueProjections(params);
    assert.equal(cachedRef, asyncResult, 'WeakMap fast path must return exact cached result');

    // Compare against a fresh sync run with a different date that has identical seed parity
    const syncFresh = simulateLeagueProjections({
      ...params,
      saveDate: '2027-04-13',
    });
    const asyncFresh = await simulateLeagueProjectionsAsync({
      ...params,
      saveDate: '2027-04-13',
      sliceSize: 150,
    });
    assert.deepEqual(
      asyncFresh,
      syncFresh,
      'Async and sync Monte Carlo results must match bit-for-bit',
    );

    // Mid-run AbortSignal cancels cleanly and returns null without polluting WeakMap cache
    const controller = new AbortController();
    const cancelParams = {
      ...params,
      saveDate: '2027-04-19',
      iterations: 1200,
      sliceSize: 200,
    };
    const cancelled = await simulateLeagueProjectionsAsync({
      ...cancelParams,
      signal: controller.signal,
      onProgress: () => {
        controller.abort();
      },
    });
    assert.equal(cancelled, null, 'Aborted async projection must return null');
    assert.equal(
      getCachedLeagueProjections(cancelParams),
      null,
      'Aborted projection must not populate WeakMap cache',
    );
  });

  test('R919: fitGoalModel and buildSeasonTrajectory exclude negative goal sentinels while preserving 0-0 fixtures', () => {
    const { rows, standing } = make20ClubLeague();
    const smallRows = rows.slice(0, 4);
    const negativeFixtures: DivisionFixture[] = [
      {
        homeClubUid: smallRows[0].clubUid!,
        awayClubUid: smallRows[1].clubUid!,
        homeGoals: -1,
        awayGoals: -1,
        dateIso: '2026-08-15',
        played: true,
      },
      {
        homeClubUid: smallRows[2].clubUid!,
        awayClubUid: smallRows[3].clubUid!,
        homeGoals: -1,
        awayGoals: 2,
        dateIso: '2026-08-16',
        played: true,
      },
      {
        homeClubUid: smallRows[0].clubUid!,
        awayClubUid: smallRows[2].clubUid!,
        homeGoals: 1,
        awayGoals: -1,
        dateIso: '2026-08-22',
        played: true,
      },
      {
        homeClubUid: smallRows[1].clubUid!,
        awayClubUid: smallRows[3].clubUid!,
        homeGoals: -2,
        awayGoals: -1,
        dateIso: '2026-08-23',
        played: true,
      },
    ];

    // All 4 fixtures have negative goal sentinels -> fitGoalModel must fall back to table averages
    const negGoalModel = fitGoalModel(smallRows, negativeFixtures);
    assert.equal(negGoalModel.source, 'table_fallback');

    // Trajectory with only negative-score fixtures must produce no played matchdays
    const negTraj = buildSeasonTrajectory({
      leagueStanding: { ...standing, rows: smallRows, fixtures: negativeFixtures },
      clubName: smallRows[0].clubName,
      clubUid: smallRows[0].clubUid,
    });
    assert.equal(negTraj.currentMatchday, 0);
    assert.equal(negTraj.series.length, 0);

    // 4 valid 0-0 fixtures meet minPlayedForFixtureFit (= 4) and are included in both goal model and trajectory
    const zeroZeroFixtures: DivisionFixture[] = [
      {
        homeClubUid: smallRows[0].clubUid!,
        awayClubUid: smallRows[1].clubUid!,
        homeGoals: 0,
        awayGoals: 0,
        dateIso: '2026-08-15',
        played: true,
      },
      {
        homeClubUid: smallRows[2].clubUid!,
        awayClubUid: smallRows[3].clubUid!,
        homeGoals: 0,
        awayGoals: 0,
        dateIso: '2026-08-16',
        played: true,
      },
      {
        homeClubUid: smallRows[0].clubUid!,
        awayClubUid: smallRows[2].clubUid!,
        homeGoals: 0,
        awayGoals: 0,
        dateIso: '2026-08-22',
        played: true,
      },
      {
        homeClubUid: smallRows[1].clubUid!,
        awayClubUid: smallRows[3].clubUid!,
        homeGoals: 0,
        awayGoals: 0,
        dateIso: '2026-08-23',
        played: true,
      },
    ];

    const mixedGoalModel = fitGoalModel(smallRows, [...negativeFixtures, ...zeroZeroFixtures]);
    assert.equal(mixedGoalModel.source, 'fixtures');
    assert.equal(mixedGoalModel.clubs.get(smallRows[0].clubUid!)?.played, 2);

    const mixedTraj = buildSeasonTrajectory({
      leagueStanding: {
        ...standing,
        rows: smallRows,
        fixtures: [...negativeFixtures, ...zeroZeroFixtures],
      },
      clubName: smallRows[0].clubName,
      clubUid: smallRows[0].clubUid,
    });
    assert.equal(mixedTraj.currentMatchday, 2);
    const managedSeries = mixedTraj.series.find((s) => s.clubUid === smallRows[0].clubUid);
    assert.ok(managedSeries);
    assert.equal(managedSeries.points.length, 2);
    assert.equal(managedSeries.points[0].points, 1);
    assert.equal(managedSeries.points[1].points, 2);
  });

  test('simulateLeagueProjections ignores played sentinel fixtures with negative or missing goals', () => {
    const { standing, rows } = make20ClubLeague();
    const smallRows = rows.slice(0, 4).map((r, idx) => ({
      ...r,
      position: idx + 1,
      played: 6,
      points: 10 - idx * 2,
      goalsFor: 8,
      goalsAgainst: 6,
      goalDifference: 2,
    }));

    // Build a full 4-team double round-robin (12 fixtures) where every fixture is flagged
    // played: true but carries negative-goal sentinels (-1) or null goals.
    const sentinelFixtures: DivisionFixture[] = [];
    for (let i = 0; i < smallRows.length; i += 1) {
      for (let j = 0; j < smallRows.length; j += 1) {
        if (i === j) continue;
        sentinelFixtures.push({
          homeClubUid: smallRows[i].clubUid!,
          awayClubUid: smallRows[j].clubUid!,
          homeGoals: (i + j) % 2 === 0 ? -1 : null,
          awayGoals: -1,
          dateIso: '2026-09-01',
          played: true,
        });
      }
    }

    const result = simulateLeagueProjections({
      leagueStanding: {
        ...standing,
        rows: smallRows,
        fixtures: sentinelFixtures,
      },
      clubName: smallRows[0].clubName,
      clubUid: smallRows[0].clubUid,
      saveDate: '2026-09-02',
      iterations: 200,
    });

    assert.equal(result.playedFixturesCount, 0);
    assert.equal(result.remainingFixturesCount, 0);
    assert.equal(result.malformedPlayedFixturesCount, sentinelFixtures.length);
    assert.equal(result.hasFullSchedule, true);

    // A partial schedule containing only malformed played sentinel fixtures must not be treated
    // as a completed season and must not queue played fixtures into remainingFixturesCount.
    const partialSentinel = sentinelFixtures.slice(0, 2);
    const partialResult = simulateLeagueProjections({
      leagueStanding: {
        ...standing,
        rows: smallRows,
        fixtures: partialSentinel,
      },
      clubName: smallRows[0].clubName,
      clubUid: smallRows[0].clubUid,
      saveDate: '2026-09-03',
      iterations: 200,
    });

    assert.equal(partialResult.hasFullSchedule, false);
    assert.equal(partialResult.playedFixturesCount, 0);
    assert.equal(partialResult.remainingFixturesCount, 0);
    assert.equal(partialResult.malformedPlayedFixturesCount, 2);
  });

  test('R950: buildStandingsRaceFrames computes per-matchday ranks, official point deductions, 5-round deltas, and zone cutlines', () => {
    const { standing, rows } = make20ClubLeague();
    const rules: CompetitionRegistrationRules = {
      competitionName: 'Premier Division',
      maxSquadSize: null,
      minHomegrownClub: null,
      minHomegrownNation: null,
      maxForeignPlayers: null,
      u21Exempt: null,
      matchdaySubsLimit: null,
      promotionPlaces: 4,
      playoffPlaces: 2,
      relegationPlaces: 3,
      fixturesPerClub: 38,
    };

    // Apply an official -6 point deduction on the 2nd club in rows
    const deductedUid = rows[1].clubUid!;
    const adjustedRows = rows.map((r) =>
      r.clubUid === deductedUid ? { ...r, points: r.points - 6 } : r,
    );

    const race = buildStandingsRaceFrames({
      leagueStanding: { ...standing, rows: adjustedRows },
      competitionRules: rules,
      clubUid: rows[4].clubUid,
      clubName: rows[4].clubName,
      nextOpponentName: rows[1].clubName,
    });

    assert.equal(race.hasFullSchedule, true);
    assert.equal(race.totalTeams, 20);
    assert.equal(race.totalMatchdays, 38);
    assert.equal(race.frames.length, race.currentMatchday);
    assert.ok(race.frames.length >= 10);
    assert.equal(race.managedClubUid, rows[4].clubUid);
    assert.equal(race.nextOpponentUid, rows[1].clubUid);

    // Cutlines for promotion (4), playoffs (6), relegation (17 -> 18-20)
    assert.deepEqual(
      race.cutlines.map((c) => ({ afterRank: c.afterRank, zone: c.zone })),
      [
        { afterRank: 4, zone: 'promotion' },
        { afterRank: 6, zone: 'playoff' },
        { afterRank: 17, zone: 'relegation' },
      ],
    );

    // Matchday 1 has zero 5-round rank delta for every club
    const md1 = race.frames[0];
    assert.equal(md1.matchday, 1);
    for (const entry of md1.entries) {
      assert.equal(entry.rankDelta5, 0);
    }

    // Final frame points match adjusted leagueStanding.rows (including -6 deduction)
    const finalFrame = race.frames[race.frames.length - 1];
    assert.equal(finalFrame.leaderPoints, finalFrame.entries[0].points);
    const deductedEntry = finalFrame.entries.find((e) => e.clubUid === deductedUid);
    const expectedRow = adjustedRows.find((r) => r.clubUid === deductedUid)!;
    assert.ok(deductedEntry);
    assert.equal(deductedEntry.points, expectedRow.points);

    // Zone classifications match ranks on final frame
    assert.equal(finalFrame.entries[0].zone, 'promotion');
    assert.equal(finalFrame.entries[4].zone, 'playoff');
    assert.equal(finalFrame.entries[10].zone, 'none');
    assert.equal(finalFrame.entries[19].zone, 'relegation');

    // 5-round rank delta on frame index >= 5 equals rank(md - 5) - rank(md)
    const md6 = race.frames[5];
    const md1RankByUid = new Map(md1.entries.map((e) => [e.clubUid, e.rank]));
    for (const entry of md6.entries) {
      assert.equal(entry.rankDelta5, (md1RankByUid.get(entry.clubUid) ?? entry.rank) - entry.rank);
    }

    // Graceful fallback when fixtures are absent
    const emptyRace = buildStandingsRaceFrames({
      leagueStanding: { ...standing, fixtures: [] },
      competitionRules: rules,
    });
    assert.equal(emptyRace.hasFullSchedule, false);
    assert.equal(emptyRace.frames.length, 0);
  });

  test('R950: buildLeagueEloSeries computes deterministic Elo math, home advantage, capped goal margin, and 5-match gating', () => {
    const makeRows = (played: number): LeagueTableRow[] => [
      {
        position: 1,
        clubUid: 101,
        clubName: 'Alpha FC',
        played,
        won: played,
        drawn: 0,
        lost: 0,
        goalsFor: played * 2,
        goalsAgainst: 0,
        goalDifference: played * 2,
        points: played * 3,
        form: [],
      },
      {
        position: 2,
        clubUid: 102,
        clubName: 'Beta United',
        played,
        won: 0,
        drawn: 0,
        lost: played,
        goalsFor: 0,
        goalsAgainst: played * 2,
        goalDifference: -played * 2,
        points: 0,
        form: [],
      },
    ];

    // Single fixture: Alpha (H) beats Beta (A) 5-0 (gd=5 -> margin cap = 3 -> mult = 1.24)
    // vs 4-0 (gd=4 -> margin cap = 3 -> mult = 1.24): both must produce identical Elo delta.
    const expectedHome = 1 / (1 + 10 ** ((0 - ELO_HOME_ADVANTAGE) / 400));
    const expectedDeltaCap = ELO_K_FACTOR * (1 + 0.08 * 3) * (1 - expectedHome);

    const runSingle = (hg: number, ag: number) =>
      buildLeagueEloSeries({
        leagueStanding: {
          competitionName: 'Test League',
          position: 1,
          totalTeams: 2,
          points: 3,
          won: hg > ag ? 1 : 0,
          drawn: hg === ag ? 1 : 0,
          lost: hg < ag ? 1 : 0,
          goalsFor: hg,
          goalsAgainst: ag,
          goalDiff: hg - ag,
          played: 1,
          nextOpponentStanding: null,
          top5: [],
          rows: makeRows(1),
          fixtures: [
            {
              homeClubUid: 101,
              awayClubUid: 102,
              homeGoals: hg,
              awayGoals: ag,
              dateIso: '2026-08-15',
              played: true,
            },
          ],
        },
        clubUid: 101,
        clubName: 'Alpha FC',
        nextOpponentName: 'Beta United',
      });

    const fourNil = runSingle(4, 0);
    const sixNil = runSingle(6, 0);
    const oneNil = runSingle(1, 0);
    const awayOneNil = runSingle(0, 1);

    // Fewer than 5 matches -> hasEnoughMatches is false
    assert.equal(fourNil.hasFullSchedule, true);
    assert.equal(fourNil.hasEnoughMatches, false);
    assert.equal(fourNil.managedPlayedCount, 1);
    assert.equal(fourNil.minMatchesRequired, ELO_MIN_MATCHES);

    // Exact capped goal margin math (|gd|=4 and |gd|=6 identical, strictly > |gd|=1)
    const alpha4 = fourNil.series.find((s) => s.clubUid === 101)!;
    const beta4 = fourNil.series.find((s) => s.clubUid === 102)!;
    const alpha6 = sixNil.series.find((s) => s.clubUid === 101)!;
    const alpha1 = oneNil.series.find((s) => s.clubUid === 101)!;
    const betaAwayWin = awayOneNil.series.find((s) => s.clubUid === 102)!;

    assert.ok(Math.abs(alpha4.points[0].rawRating - (ELO_BASE_RATING + expectedDeltaCap)) < 1e-9);
    assert.ok(Math.abs(beta4.points[0].rawRating - (ELO_BASE_RATING - expectedDeltaCap)) < 1e-9);
    assert.equal(alpha4.points[0].rawRating, alpha6.points[0].rawRating);
    assert.ok(alpha4.points[0].rawRating > alpha1.points[0].rawRating);

    // Home advantage weighting: an away 1-0 win yields a larger Elo gain than a home 1-0 win
    assert.ok(
      betaAwayWin.points[0].rawRating - ELO_BASE_RATING >
        alpha1.points[0].rawRating - ELO_BASE_RATING,
    );

    // 5+ matches unlocks hasEnoughMatches and sorts fixtures chronologically by dateIso
    const fiveFixtures: DivisionFixture[] = [
      {
        homeClubUid: 101,
        awayClubUid: 102,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2026-09-12',
        played: true,
      },
      {
        homeClubUid: 102,
        awayClubUid: 101,
        homeGoals: 1,
        awayGoals: 1,
        dateIso: '2026-08-15',
        played: true,
      },
      {
        homeClubUid: 101,
        awayClubUid: 102,
        homeGoals: 3,
        awayGoals: 0,
        dateIso: '2026-08-22',
        played: true,
      },
      {
        homeClubUid: 102,
        awayClubUid: 101,
        homeGoals: 0,
        awayGoals: 2,
        dateIso: '2026-08-29',
        played: true,
      },
      {
        homeClubUid: 101,
        awayClubUid: 102,
        homeGoals: 1,
        awayGoals: 0,
        dateIso: '2026-09-05',
        played: true,
      },
    ];
    const unlocked = buildLeagueEloSeries({
      leagueStanding: {
        competitionName: 'Test League',
        position: 1,
        totalTeams: 2,
        points: 13,
        won: 4,
        drawn: 1,
        lost: 0,
        goalsFor: 9,
        goalsAgainst: 2,
        goalDiff: 7,
        played: 5,
        nextOpponentStanding: null,
        top5: [],
        rows: makeRows(5),
        fixtures: fiveFixtures,
      },
      clubUid: 101,
      clubName: 'Alpha FC',
      nextOpponentName: 'Beta United',
    });

    assert.equal(unlocked.hasEnoughMatches, true);
    assert.equal(unlocked.managedPlayedCount, 5);
    assert.equal(unlocked.series.length, 2);
    const alphaSeries = unlocked.series.find((s) => s.isManagedClub)!;
    assert.equal(alphaSeries.points.length, 5);
    // Matchday 1 was the 2026-08-15 away 1-1 draw (positive delta for away team due to home advantage)
    assert.ok(alphaSeries.points[0].rawRating > ELO_BASE_RATING);

    // Missing fixtures fallback
    const emptyElo = buildLeagueEloSeries({ leagueStanding: null });
    assert.equal(emptyElo.hasFullSchedule, false);
    assert.equal(emptyElo.hasEnoughMatches, false);
    assert.equal(emptyElo.series.length, 0);
  });

  test('R966: three-bucket fixture partitioning excludes malformed played fixtures from remainingIndices on completed and mid-season schedules', () => {
    const completedRows: LeagueTableRow[] = [
      {
        position: 1,
        clubUid: 101,
        clubName: 'Alpha FC',
        played: 2,
        won: 2,
        drawn: 0,
        lost: 0,
        goalsFor: 4,
        goalsAgainst: 0,
        goalDifference: 4,
        points: 6,
        form: ['W', 'W'],
      },
      {
        position: 2,
        clubUid: 102,
        clubName: 'Beta United',
        played: 2,
        won: 0,
        drawn: 0,
        lost: 2,
        goalsFor: 0,
        goalsAgainst: 4,
        goalDifference: -4,
        points: 0,
        form: ['L', 'L'],
      },
    ];

    const completedWithNegativeSentinel = simulateLeagueProjections({
      leagueStanding: {
        competitionId: 9661,
        competitionName: 'R966 Completed League',
        position: 1,
        totalTeams: 2,
        points: 6,
        won: 2,
        drawn: 0,
        lost: 0,
        goalsFor: 4,
        goalsAgainst: 0,
        goalDiff: 4,
        played: 2,
        nextOpponentStanding: null,
        top5: [],
        rows: completedRows,
        fixtures: [
          {
            homeClubUid: 101,
            awayClubUid: 102,
            homeGoals: 2,
            awayGoals: 0,
            dateIso: '2026-08-15',
            played: true,
          },
          {
            homeClubUid: 102,
            awayClubUid: 101,
            homeGoals: -1,
            awayGoals: -1,
            dateIso: '2026-08-22',
            played: true,
          },
        ],
      },
      clubUid: 101,
      clubName: 'Alpha FC',
      saveDate: '2026-09-01',
      iterations: 200,
    });

    assert.equal(completedWithNegativeSentinel.hasFullSchedule, true);
    assert.equal(completedWithNegativeSentinel.remainingFixturesCount, 0);
    assert.equal(completedWithNegativeSentinel.playedFixturesCount, 1);
    assert.equal(completedWithNegativeSentinel.malformedPlayedFixturesCount, 1);
    const alphaCompleted = completedWithNegativeSentinel.rows.find((r) => r.clubUid === 101)!;
    assert.equal(alphaCompleted.projectedPoints, 6);

    // Mid-season with 1 valid played, 1 malformed played (null goals), and 1 truly unplayed fixture
    const midSeasonRows: LeagueTableRow[] = [
      {
        ...completedRows[0],
        played: 2,
        won: 1,
        drawn: 1,
        points: 4,
        goalsFor: 2,
        goalsAgainst: 1,
        goalDifference: 1,
      },
      {
        ...completedRows[1],
        played: 2,
        won: 0,
        drawn: 1,
        lost: 1,
        points: 1,
        goalsFor: 1,
        goalsAgainst: 2,
        goalDifference: -1,
      },
    ];
    const midSeason = simulateLeagueProjections({
      leagueStanding: {
        competitionId: 9662,
        competitionName: 'R966 Mid-Season League',
        position: 1,
        totalTeams: 2,
        points: 4,
        won: 1,
        drawn: 1,
        lost: 0,
        goalsFor: 2,
        goalsAgainst: 1,
        goalDiff: 1,
        played: 2,
        nextOpponentStanding: null,
        top5: [],
        rows: midSeasonRows,
        fixtures: [
          {
            homeClubUid: 101,
            awayClubUid: 102,
            homeGoals: 1,
            awayGoals: 0,
            dateIso: '2026-08-15',
            played: true,
          },
          {
            homeClubUid: 102,
            awayClubUid: 101,
            homeGoals: null,
            awayGoals: null,
            dateIso: '2026-08-22',
            played: true,
          },
          {
            homeClubUid: 101,
            awayClubUid: 102,
            homeGoals: null,
            awayGoals: null,
            dateIso: '2026-08-29',
            played: false,
          },
        ],
      },
      clubUid: 101,
      clubName: 'Alpha FC',
      saveDate: '2026-08-25',
      iterations: 200,
    });

    assert.equal(midSeason.hasFullSchedule, true);
    assert.equal(midSeason.playedFixturesCount, 1);
    assert.equal(midSeason.malformedPlayedFixturesCount, 1);
    assert.equal(midSeason.remainingFixturesCount, 1);
    const alphaMid = midSeason.rows.find((r) => r.clubUid === 101)!;
    assert.ok(
      alphaMid.projectedPoints >= 4 && alphaMid.projectedPoints <= 7,
      `Expected Alpha projectedPoints within [4, 7] for 1 remaining fixture, got ${alphaMid.projectedPoints}`,
    );
  });
});
