/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildFixtureRunInSummary,
  computeManagedXiOutfieldProfile,
  FIXTURE_CONGESTION_DAYS,
  MAX_FIXTURE_RUN_IN_ITEMS,
} from './fixtureRunIn';
import { hasUpcomingFixtureCongestion } from './tacticalAnalystContext';
import type { LeagueTableRow, UpcomingFixtureRecord } from '../types/fmSave';
import { makeComponentHydratedSave } from '../test/componentFixtures';

const SAMPLE_ROWS: LeagueTableRow[] = [
  {
    position: 1,
    clubUid: 101,
    clubName: 'Liverpool',
    played: 27,
    won: 20,
    drawn: 4,
    lost: 3,
    goalsFor: 62,
    goalsAgainst: 21,
    goalDifference: 41,
    points: 64,
    form: ['W', 'W', 'W', 'D', 'W'],
  },
  {
    position: 2,
    clubUid: 102,
    clubName: 'Arsenal',
    played: 27,
    won: 19,
    drawn: 4,
    lost: 4,
    goalsFor: 58,
    goalsAgainst: 24,
    goalDifference: 34,
    points: 61,
    form: ['W', 'W', 'D', 'W', 'L'],
  },
  {
    position: 11,
    clubUid: 111,
    clubName: 'Fulham',
    played: 27,
    won: 10,
    drawn: 6,
    lost: 11,
    goalsFor: 36,
    goalsAgainst: 39,
    goalDifference: -3,
    points: 36,
    form: ['L', 'W', 'D', 'L', 'W'],
  },
  {
    position: 18,
    clubUid: 118,
    clubName: 'Southampton',
    played: 27,
    won: 5,
    drawn: 7,
    lost: 15,
    goalsFor: 22,
    goalsAgainst: 48,
    goalDifference: -26,
    points: 22,
    form: ['L', 'L', 'D', 'L', 'L'],
  },
];

describe('R448 buildFixtureRunInSummary selector', () => {
  test('caps at 8 fixtures, computes rest-day gaps, <= 4d congestion flags, rank, PPG, and difficulty tiers', () => {
    const fixtures: UpcomingFixtureRecord[] = [
      {
        dateIso: '2027-03-14',
        dateDmy: '14/03/2027',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Arsenal',
        opponentClubUid: 102,
        venue: 'A',
      },
      {
        dateIso: '2027-03-21',
        dateDmy: '21/03/2027',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Fulham',
        opponentClubUid: 111,
        venue: 'H',
      },
      {
        dateIso: '2027-03-24',
        dateDmy: '24/03/2027',
        competitionId: 99,
        competition: 'FA Cup',
        opponent: 'Liverpool',
        opponentClubUid: 101,
        venue: 'A',
      },
      {
        dateIso: '2027-03-28',
        dateDmy: '28/03/2027',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Southampton',
        opponentClubUid: 118,
        venue: 'H',
      },
      {
        dateIso: '2027-04-04',
        dateDmy: '04/04/2027',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Liverpool',
        opponentClubUid: 101,
        venue: 'H',
      },
      {
        dateIso: '2027-04-11',
        dateDmy: '11/04/2027',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Fulham',
        opponentClubUid: 111,
        venue: 'A',
      },
      {
        dateIso: '2027-04-18',
        dateDmy: '18/04/2027',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Southampton',
        opponentClubUid: 118,
        venue: 'A',
      },
      {
        dateIso: '2027-04-25',
        dateDmy: '25/04/2027',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Arsenal',
        opponentClubUid: 102,
        venue: 'H',
      },
      {
        dateIso: '2027-05-02',
        dateDmy: '02/05/2027',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Overflow FC',
        venue: 'H',
      },
    ];

    const summary = buildFixtureRunInSummary(fixtures, {
      competitionId: 11,
      competitionName: 'Premier League',
      totalTeams: 20,
      rows: SAMPLE_ROWS,
    });

    assert.equal(summary.items.length, MAX_FIXTURE_RUN_IN_ITEMS);
    assert.equal(FIXTURE_CONGESTION_DAYS, 4);
    assert.equal(summary.hasCongestion, true);
    assert.equal(summary.congestedCount, 2); // 3d before FA Cup + 4d before Southampton

    // Item 0: Arsenal (Top 4)
    assert.equal(summary.items[0].restDaysFromPrev, null);
    assert.equal(summary.items[0].isCongested, false);
    assert.equal(summary.items[0].opponentRank, 2);
    assert.equal(summary.items[0].opponentPpg, 2.26);
    assert.equal(summary.items[0].difficultyTier, 'Top 4');
    assert.equal(summary.items[0].dateLabel, '14 Mar');
    assert.equal(summary.items[0].competitionShort, 'PL');

    // Item 1: Fulham (Mid-Table, 7d rest)
    assert.equal(summary.items[1].restDaysFromPrev, 7);
    assert.equal(summary.items[1].isCongested, false);
    assert.equal(summary.items[1].difficultyTier, 'Mid-Table');

    // Item 2: Liverpool in FA Cup (Cup/Non-League, 3d rest -> congested)
    assert.equal(summary.items[2].restDaysFromPrev, 3);
    assert.equal(summary.items[2].isCongested, true);
    assert.equal(summary.items[2].difficultyTier, 'Cup/Non-League');
    assert.equal(summary.items[2].opponentRank, 1);

    // Item 3: Southampton (Bottom 4, 4d rest -> congested at exact threshold)
    assert.equal(summary.items[3].restDaysFromPrev, 4);
    assert.equal(summary.items[3].isCongested, true);
    assert.equal(summary.items[3].difficultyTier, 'Bottom 4');

    // Shared congestion parity with tacticalAnalystContext
    assert.equal(hasUpcomingFixtureCongestion(fixtures), summary.hasCongestion);
  });

  test('handles empty, missing, or malformed dates without NaN and returns false congestion', () => {
    const empty = buildFixtureRunInSummary([], null);
    assert.equal(empty.items.length, 0);
    assert.equal(empty.hasCongestion, false);
    assert.equal(empty.averageOpponentPpg, null);

    const malformed = buildFixtureRunInSummary(
      [
        {
          dateIso: 'invalid',
          dateDmy: null,
          opponent: 'Club A',
          competition: 'League',
          venue: 'H',
        },
        {
          dateIso: null,
          dateDmy: '18/03/2027',
          opponent: 'Club B',
          competition: 'League',
          venue: 'A',
        },
        {
          dateIso: null,
          dateDmy: '25/03/2027',
          opponent: 'Club C',
          competition: 'League',
          venue: 'H',
        },
      ],
      null,
    );
    assert.equal(malformed.items[0].restDaysFromPrev, null);
    assert.equal(malformed.items[1].restDaysFromPrev, null);
    assert.equal(malformed.items[2].restDaysFromPrev, 7);
    assert.equal(malformed.hasCongestion, false);
    assert.equal(hasUpcomingFixtureCongestion(malformed.items), false);
  });

  test('computeManagedXiOutfieldProfile averages visible 1-20 outfield attributes and excludes GKs', () => {
    const hydrated = makeComponentHydratedSave();
    const profile = computeManagedXiOutfieldProfile(hydrated.updatedSquad.slice(0, 11));
    assert.ok(profile, 'Expected non-null outfield profile for sample XI');
    assert.ok(profile.sampleSize > 0);
    for (const key of ['pace', 'passing', 'defending', 'aerial', 'physical', 'mental'] as const) {
      const val: number | null = profile[key];
      assert.ok(val !== null && val >= 1 && val <= 20, `Expected ${key} within 1-20`);
    }
  });

  test('R482: parses text and hyphenated fixture dates for congestion and rejects invalid calendar dates without rollover', () => {
    const summary = buildFixtureRunInSummary(
      [
        {
          dateIso: null,
          dateDmy: '14 Mar 2027',
          opponent: 'Arsenal',
          competition: 'Premier League',
          venue: 'H',
        },
        {
          dateIso: null,
          dateDmy: '16-03-2027',
          opponent: 'Fulham',
          competition: 'Premier League',
          venue: 'A',
        },
        {
          dateIso: null,
          dateDmy: '31/02/2027',
          opponent: 'Invalid Date FC',
          competition: 'Premier League',
          venue: 'H',
        },
        {
          dateIso: '2027',
          dateDmy: null,
          opponent: 'Bare Year FC',
          competition: 'Premier League',
          venue: 'A',
        },
      ],
      null,
    );

    assert.equal(summary.items[0].dateLabel, '14 Mar');
    assert.equal(summary.items[1].dateLabel, '16 Mar');
    assert.equal(summary.items[1].restDaysFromPrev, 2);
    assert.equal(summary.items[1].isCongested, true);
    assert.equal(summary.congestedCount, 1);
    assert.equal(summary.hasCongestion, true);

    // Invalid calendar date must not roll over to 03 Mar
    assert.equal(summary.items[2].restDaysFromPrev, null);
    assert.notEqual(summary.items[2].dateLabel, '03 Mar');
    assert.equal(summary.items[2].dateLabel, '31/02/2027');

    // Bare year must not produce a synthetic June 30 date
    assert.equal(summary.items[3].restDaysFromPrev, null);
    assert.equal(summary.items[3].dateLabel, '2027');
  });

  test('R482: computeManagedXiOutfieldProfile returns null for unencoded groups and null overall when all six groups are empty', () => {
    const hydrated = makeComponentHydratedSave();
    const baseOutfield = hydrated.updatedSquad.find(
      (p) => !p.position.toUpperCase().includes('GK'),
    )!;

    const partialSparse = {
      ...baseOutfield,
      attributes: {
        pace: 15,
        acceleration: 13,
      },
    };
    const partialProfile = computeManagedXiOutfieldProfile([partialSparse]);
    assert.ok(partialProfile);
    assert.equal(partialProfile.pace, 14);
    assert.equal(partialProfile.passing, null);
    assert.equal(partialProfile.defending, null);
    assert.equal(partialProfile.aerial, null);
    assert.equal(partialProfile.physical, null);
    assert.equal(partialProfile.mental, null);

    const emptySparse = {
      ...baseOutfield,
      attributes: {},
    };
    assert.equal(computeManagedXiOutfieldProfile([emptySparse]), null);
  });
});
