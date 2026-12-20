/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, test } from 'node:test';
import type {
  CompetitionRegistrationRules,
  DivisionFixture,
  LeagueTableRow,
  UpcomingFixtureRecord,
} from '../types/fmSave';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import {
  buildSeasonTrajectory,
  computeFixtureLambdas,
  computeNextMatchPoissonOdds,
  computePoissonOutcome,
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

  test('simulateLeagueProjections is deterministic across repeated 4,000-run executions and meets <150ms budget', () => {
    const { standing } = make20ClubLeague();
    const t0 = performance.now();
    const run1 = simulateLeagueProjections({
      leagueStanding: standing,
      clubName: 'Arsenal',
      clubUid: 1002,
      nextOpponentName: 'Aston Villa',
      saveDate: '2027-01-20',
      iterations: 4000,
    });
    const elapsedMs = performance.now() - t0;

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
    const isCoverageRun =
      Boolean(process.env.NODE_V8_COVERAGE) ||
      process.execArgv.some((arg) => arg.includes('coverage'));
    const budgetMs = isCoverageRun ? 500 : 150;
    assert.ok(
      elapsedMs < budgetMs,
      `Expected 4,000-run simulation under ${budgetMs}ms, took ${elapsedMs.toFixed(1)}ms`,
    );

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
});
