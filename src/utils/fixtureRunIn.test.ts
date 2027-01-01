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
  formatMatchPrepContextForAnalyst,
  isMatchPrepQuery,
  MAX_FIXTURE_RUN_IN_ITEMS,
} from './fixtureRunIn';
import { hasUpcomingFixtureCongestion } from './tacticalAnalystContext';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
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

  test('R491: formatMatchPrepContextForAnalyst formats opponent scout, 6-group comparison, 8-match run-in, and Fast Sync fallback cleanly', () => {
    assert.equal(formatMatchPrepContextForAnalyst({}), null);

    const hydrated = makeComponentHydratedSave();
    const fixtures: UpcomingFixtureRecord[] = [
      {
        dateIso: '2027-03-14',
        dateDmy: '14/03/2027',
        opponent: 'Liverpool',
        opponentClubUid: 101,
        competition: 'Premier League',
        venue: 'A',
      },
      {
        dateIso: '2027-03-17',
        dateDmy: '17/03/2027',
        opponent: 'Chelsea',
        opponentClubUid: 102,
        competition: 'Premier League',
        venue: 'H',
      },
      {
        dateIso: '2027-03-21',
        dateDmy: '21/03/2027',
        opponent: 'Everton',
        opponentClubUid: 103,
        competition: 'Premier League',
        venue: 'A',
      },
    ];

    const fullResult = formatMatchPrepContextForAnalyst({
      upcomingFixtures: fixtures,
      leagueStanding: { competitionName: 'Premier League', totalTeams: 20, rows: SAMPLE_ROWS },
      nextOpponentScout: {
        clubUid: 101,
        clubName: 'Liverpool',
        last5Results: [
          {
            dateIso: '2027-03-07',
            dateDmy: '07/03/2027',
            competition: 'Premier League',
            opponent: 'Arsenal',
            venue: 'H',
            result: 'W',
            score: '2-1',
          },
          {
            dateIso: '2027-03-01',
            dateDmy: '01/03/2027',
            competition: 'Premier League',
            opponent: 'Fulham',
            venue: 'A',
            result: 'D',
            score: '1-1',
          },
        ],
        absences: [
          {
            playerUid: 901,
            playerName: 'Virgil Sentinel',
            position: 'DC',
            kind: 'injured',
            detail: 'Hamstring',
            expectedReturn: '22/03/2027',
          },
          {
            playerUid: 902,
            playerName: 'Alexis Anchor',
            position: 'DM',
            kind: 'suspended',
            detail: '1m ban',
            expectedReturn: null,
          },
        ],
        outfieldAttributes: {
          pace: 15.2,
          passing: 14.8,
          defending: 14.5,
          aerial: 13.9,
          physical: 14.7,
          mental: 15.1,
          sampleSize: 10,
        },
        source: 'full_sync',
      },
      managedXiPlayers: hydrated.updatedSquad.slice(0, 11),
      isFastSync: false,
    });

    assert.ok(fullResult);
    assert.equal(fullResult.hasOpponentScout, true);
    assert.equal(fullResult.hasRunIn, true);
    assert.ok(fullResult.compactText.length < fullResult.fullText.length);
    assert.match(fullResult.fullText, /Opponent Last 5 \(Liverpool\): WD \(4\/6 pts\)/);
    assert.match(fullResult.fullText, /Virgil Sentinel \[DC, injured\]/);
    assert.match(fullResult.fullText, /Alexis Anchor \[DM, suspended\]/);
    assert.match(fullResult.fullText, /Outfield 6-Group Comparison/);
    assert.match(fullResult.fullText, /Pace .*Passing .*Defending .*Aerial .*Physical .*Mental/);
    assert.match(fullResult.fullText, /Congested \(<=4d rest\): 2/);
    assert.match(fullResult.fullText, /Top-4: 2/);
    assert.match(fullResult.fullText, /Avg Opp PPG:/);

    const fastSyncResult = formatMatchPrepContextForAnalyst({
      upcomingFixtures: fixtures,
      leagueStanding: { competitionName: 'Premier League', totalTeams: 20, rows: SAMPLE_ROWS },
      nextOpponentScout: null,
      managedXiPlayers: hydrated.updatedSquad.slice(0, 11),
      isFastSync: true,
    });
    assert.ok(fastSyncResult);
    assert.equal(fastSyncResult.hasOpponentScout, false);
    assert.match(fastSyncResult.fullText, /Unavailable in Fast Sync mode/);
    assert.ok(fastSyncResult.compactText.length < fastSyncResult.fullText.length);

    assert.equal(isMatchPrepQuery('Prepare for our next opponent and fixture congestion'), true);
    assert.equal(isMatchPrepQuery('Show our 8-match run-in rest days'), true);
    assert.equal(isMatchPrepQuery('Who should we sign on a free transfer?'), false);
    assert.equal(isMatchPrepQuery(''), false);
  });

  test('R501: classifies unranked league fixtures as Unranked without inflating cupOrNonLeagueCount while preserving true cup ties', () => {
    const earlySeasonFixtures: UpcomingFixtureRecord[] = [
      {
        dateIso: '2026-08-15',
        dateDmy: '15/08/2026',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Newly Promoted FC',
        opponentClubUid: 501,
        venue: 'H',
      },
      {
        dateIso: '2026-08-22',
        dateDmy: '22/08/2026',
        competitionId: 11,
        competition: 'Premier League',
        opponent: 'Unmatched Name Utd',
        opponentClubUid: 502,
        venue: 'A',
      },
      {
        dateIso: '2026-08-26',
        dateDmy: '26/08/2026',
        competitionId: 99,
        competition: 'FA Cup',
        opponent: 'Non-League Town',
        opponentClubUid: 999,
        venue: 'H',
      },
    ];

    const earlySummary = buildFixtureRunInSummary(earlySeasonFixtures, {
      competitionId: 11,
      competitionName: 'Premier League',
      totalTeams: 20,
      rows: [],
    });

    assert.equal(earlySummary.items[0].opponentRank, null);
    assert.equal(earlySummary.items[0].difficultyTier, 'Unranked');
    assert.equal(earlySummary.items[1].opponentRank, null);
    assert.equal(earlySummary.items[1].difficultyTier, 'Unranked');
    assert.equal(earlySummary.items[2].opponentRank, null);
    assert.equal(earlySummary.items[2].difficultyTier, 'Cup/Non-League');
    assert.equal(earlySummary.cupOrNonLeagueCount, 1);

    // When leagueStanding is completely null, non-cup fixtures resolve to Unranked (not Cup/Non-League)
    const noStandingSummary = buildFixtureRunInSummary(
      [
        {
          dateIso: '2026-08-15',
          dateDmy: '15/08/2026',
          competition: 'Premier League',
          opponent: 'Arsenal',
          venue: 'H',
        },
        {
          dateIso: '2026-08-22',
          dateDmy: '22/08/2026',
          competition: 'Champions League',
          opponent: 'Real Madrid',
          venue: 'A',
        },
      ],
      null,
    );
    assert.equal(noStandingSummary.items[0].difficultyTier, 'Unranked');
    assert.equal(noStandingSummary.items[1].difficultyTier, 'Cup/Non-League');
    assert.equal(noStandingSummary.cupOrNonLeagueCount, 1);
  });

  test('R501: formatMatchPrepContextForAnalyst handles null and legacy 0.0 opponent outfield attributes cleanly', () => {
    const hydrated = makeComponentHydratedSave();
    const res = formatMatchPrepContextForAnalyst({
      upcomingFixtures: [
        {
          dateIso: '2027-03-14',
          dateDmy: '14/03/2027',
          opponent: 'Liverpool',
          competition: 'Premier League',
          venue: 'A',
        },
      ],
      leagueStanding: null,
      nextOpponentScout: {
        clubUid: 101,
        clubName: 'Liverpool',
        last5Results: [],
        absences: [],
        outfieldAttributes: {
          pace: 15.2,
          passing: null,
          defending: 0,
          aerial: null,
          physical: 14.4,
          mental: null,
          sampleSize: 8,
        },
        source: 'full_sync',
      },
      managedXiPlayers: hydrated.updatedSquad.slice(0, 11),
      isFastSync: false,
    });

    assert.ok(res);
    assert.match(res.fullText, /Pace .* vs 15\.2/);
    assert.match(res.fullText, /Passing .* vs --/);
    assert.match(res.fullText, /Defending .* vs --/);
    assert.doesNotMatch(res.fullText, /vs 0\.0/);
    assert.doesNotMatch(res.compactText, /\/0\.0\b/);
  });

  test('R538: appends YY suffix to run-in dateLabel when fixtures cross calendar years and handles fallbacks', () => {
    const crossYear = buildFixtureRunInSummary([
      {
        dateIso: '2026-12-28',
        dateDmy: '28/12/2026',
        competition: 'Premier League',
        opponent: 'West Ham',
        venue: 'H',
      },
      {
        dateIso: '2027-01-02',
        dateDmy: '02/01/2027',
        competition: 'Premier League',
        opponent: 'Everton',
        venue: 'A',
      },
      {
        dateIso: null,
        dateDmy: null,
        competition: 'FA Cup',
        opponent: 'TBC',
        venue: 'H',
      },
    ]);

    assert.equal(crossYear.items[0].dateLabel, "28 Dec '26");
    assert.equal(crossYear.items[1].dateLabel, "02 Jan '27");
    assert.equal(crossYear.items[2].dateLabel, '--');

    const sameYear = buildFixtureRunInSummary([
      {
        dateIso: '2026-11-22',
        dateDmy: '22/11/2026',
        competition: 'Premier League',
        opponent: 'Nottingham Forest',
        venue: 'H',
      },
      {
        dateIso: '2026-11-25',
        dateDmy: '25/11/2026',
        competition: 'Premier League',
        opponent: 'Liverpool',
        venue: 'A',
      },
    ]);

    assert.equal(sameYear.items[0].dateLabel, '22 Nov');
    assert.equal(sameYear.items[1].dateLabel, '25 Nov');
  });

  test('R550: formatMatchPrepContextForAnalyst normalizes missing scout.absences without throwing', () => {
    const withResults = formatMatchPrepContextForAnalyst({
      upcomingFixtures: [
        {
          dateIso: '2027-03-14',
          dateDmy: '14/03/2027',
          opponent: 'Liverpool',
          competition: 'Premier League',
          venue: 'A',
        },
      ],
      leagueStanding: null,
      nextOpponentScout: {
        clubUid: 101,
        clubName: 'Liverpool',
        last5Results: [
          {
            dateIso: '2027-03-07',
            dateDmy: '07/03/2027',
            competition: 'Premier League',
            opponent: 'Everton',
            venue: 'H',
            result: 'W',
            score: '2-0',
          },
        ],
        absences: undefined as unknown as [],
        outfieldAttributes: null,
        source: 'full_sync',
      },
      managedXiPlayers: null,
      isFastSync: false,
    });
    assert.ok(withResults);
    assert.match(withResults.compactText, /Absences \(0\): None/);
    assert.match(withResults.fullText, /Opponent Absences \(Liverpool\): None reported\./);

    const withoutResults = formatMatchPrepContextForAnalyst({
      upcomingFixtures: [],
      leagueStanding: null,
      nextOpponentScout: {
        clubUid: 102,
        clubName: 'Arsenal',
        last5Results: undefined as unknown as [],
        absences: undefined as unknown as [],
        outfieldAttributes: null,
        source: 'full_sync',
      },
      managedXiPlayers: null,
      isFastSync: false,
    });
    assert.ok(withoutResults);
    assert.match(withoutResults.compactText, /Arsenal: No recent results \| Absences: 0/);
    assert.match(withoutResults.fullText, /Opponent Absences \(Arsenal\): None reported\./);
  });

  test('R550: findMatchingLeagueRow skips empty or whitespace clubName rows so unmatched opponents are not hijacked', () => {
    const rowsWithBlank: LeagueTableRow[] = [
      {
        position: 1,
        clubUid: 999,
        clubName: '',
        played: 20,
        won: 18,
        drawn: 2,
        lost: 0,
        goalsFor: 50,
        goalsAgainst: 10,
        goalDifference: 40,
        points: 56,
        form: ['W', 'W', 'W', 'W', 'W'],
      },
      {
        position: 2,
        clubUid: 998,
        clubName: '   ',
        played: 20,
        won: 16,
        drawn: 2,
        lost: 2,
        goalsFor: 44,
        goalsAgainst: 15,
        goalDifference: 29,
        points: 50,
        form: ['W', 'W', 'D', 'W', 'W'],
      },
      ...SAMPLE_ROWS,
    ];

    const summary = buildFixtureRunInSummary(
      [
        {
          dateIso: '2027-03-14',
          dateDmy: '14/03/2027',
          competitionId: 11,
          competition: 'Premier League',
          opponent: 'Unmatched Wanderers',
          venue: 'H',
        },
        {
          dateIso: '2027-03-21',
          dateDmy: '21/03/2027',
          competitionId: 11,
          competition: 'Premier League',
          opponent: 'Arsenal',
          venue: 'A',
        },
      ],
      {
        competitionId: 11,
        competitionName: 'Premier League',
        totalTeams: 20,
        rows: rowsWithBlank,
      },
    );

    assert.equal(summary.items[0].opponentRank, null);
    assert.equal(summary.items[0].opponentPpg, null);
    assert.equal(summary.items[0].difficultyTier, 'Unranked');
    assert.equal(summary.items[1].opponentRank, 2);
    assert.equal(summary.items[1].difficultyTier, 'Top 4');
  });

  test('R664: computeManagedXiOutfieldProfile skips players with undefined attributes without throwing', () => {
    const partialOnly = [
      {
        id: 'p-missing',
        name: 'Partial Outfielder',
        position: 'M (C)',
        attributes: undefined,
      } as unknown as PlayerRecord,
    ];
    assert.equal(computeManagedXiOutfieldProfile(partialOnly), null);

    const mixed = [
      ...partialOnly,
      {
        id: 'p-valid',
        name: 'Decoded Outfielder',
        position: 'M (C)',
        attributes: {
          pace: 14,
          acceleration: 16,
          passing: 15,
          vision: 15,
          firstTouch: 15,
          technique: 15,
          tackling: 12,
          marking: 12,
          positioning: 12,
          jumpingReach: 10,
          heading: 10,
          bravery: 10,
          stamina: 14,
          strength: 12,
          balance: 14,
          agility: 14,
          naturalFitness: 14,
          decisions: 14,
          anticipation: 14,
          composure: 14,
          concentration: 14,
          workRate: 14,
          teamwork: 14,
        },
      } as unknown as PlayerRecord,
    ];
    const profile = computeManagedXiOutfieldProfile(mixed);
    assert.ok(profile);
    assert.equal(profile.pace, 15);
    assert.equal(profile.passing, 15);
  });

  test('R972: formatMatchPrepContextForAnalyst surfaces sanitized rematch notes older than 5 matches, matches diacritics, excludes future/blank notes, and works in Fast Sync without nextOpponentScout', () => {
    const makeMatch = (overrides: Partial<MatchLogEntry>): MatchLogEntry => ({
      id: 'm-1',
      eventNumber: 1,
      date: '10/08/2026',
      competition: 'League',
      opponent: 'Atlético Madrid',
      venue: 'A',
      score: '1-2',
      result: 'L',
      xGFor: 1.1,
      xGAgainst: 1.8,
      possession: 46,
      shotsFor: '9 (3)',
      shotsAgainst: '12 (5)',
      cccFor: 1,
      cccAgainst: 2,
      passCompletion: 82,
      goalTimeline: '',
      potm: '',
      defensiveWatchpoints: '',
      tacticalAudit: '',
      formation: '4-3-3 DM Wide',
      ...overrides,
    });

    const matches: MatchLogEntry[] = [
      // Oldest matching reverse fixture (> 5 matches ago) with CA/PA token & pipe delimiter
      makeMatch({
        id: 'm-old-1',
        date: '15/08/2026',
        opponent: 'Atlético Madrid',
        venue: 'A',
        score: '1-2',
        managerNote: 'Press their right-back | watch CA: 162 striker on transitions',
      }),
      // Newer matching cup fixture
      makeMatch({
        id: 'm-cup-2',
        date: '12/11/2026',
        opponent: 'Atletico Madrid',
        venue: 'H',
        score: '2-0',
        managerNote: 'Low block worked cleanly against their wing-backs',
      }),
      // Third matching friendly
      makeMatch({
        id: 'm-fr-3',
        date: '20/12/2026',
        opponent: 'ATLETICO MADRID',
        venue: 'H',
        score: '1-1',
        managerNote: 'Switch to double pivot after 60m',
      }),
      // Fourth oldest match (should be capped to 3 newest in fullText)
      makeMatch({
        id: 'm-oldest-4',
        date: '01/05/2026',
        opponent: 'Atlético Madrid',
        venue: 'A',
        score: '0-1',
        managerNote: 'Fourth oldest note should be trimmed',
      }),
      // Blank note (must be excluded)
      makeMatch({
        id: 'm-blank',
        date: '01/01/2027',
        opponent: 'Atlético Madrid',
        venue: 'H',
        score: '0-0',
        managerNote: '   \n\t  ',
      }),
      // Future/same-day fixture (must be excluded via upcomingDate cutoff)
      makeMatch({
        id: 'm-future',
        date: '14/03/2027',
        opponent: 'Atlético Madrid',
        venue: 'H',
        score: '3-0',
        managerNote: 'Future note must not leak into pre-match prep',
      }),
      // Five intervening matches against other clubs
      ...Array.from({ length: 5 }, (_, idx) =>
        makeMatch({
          id: `m-other-${idx}`,
          date: `0${idx + 1}/02/2027`,
          opponent: `Other Club ${idx}`,
          score: '2-1',
          result: 'W',
          managerNote: `Other club note ${idx}`,
        }),
      ),
    ];

    // Fast Sync path: nextOpponentScout is null, opponent resolved from upcomingFixtures
    const result = formatMatchPrepContextForAnalyst({
      upcomingFixtures: [
        {
          dateIso: '2027-03-14',
          dateDmy: '14/03/2027',
          opponent: 'Atletico Madrid',
          competition: 'Champions League',
          venue: 'H',
        },
      ],
      nextOpponentScout: null,
      matches,
      isFastSync: true,
    });

    assert.ok(result);
    assert.match(result.fullText, /Rematch Memory \(3 vs Atletico Madrid\):/);
    assert.match(result.fullText, /Switch to double pivot after 60m/);
    assert.match(result.fullText, /Low block worked cleanly against their wing-backs/);
    assert.match(result.fullText, /Press their right-back \/ watch/);
    assert.equal(result.fullText.includes('CA: 162'), false);
    assert.equal(result.fullText.includes('Future note must not leak'), false);
    assert.equal(result.fullText.includes('Fourth oldest note should be trimmed'), false);
    assert.equal(result.fullText.includes('Other club note'), false);

    // Compact text includes only the single newest note
    assert.match(result.compactText, /Rematch Memory \(Atletico Madrid\): 20\/12\/2026/);
    assert.equal(result.compactText.includes('Low block worked cleanly'), false);
  });
});
