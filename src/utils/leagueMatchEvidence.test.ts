/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DivisionFixture, LeagueTableRow } from '../types/fmSave';
import { MISSING_VALUE } from './displayValue';
import {
  buildClubMatchEvidence,
  filterClubMatchEvidence,
  isPlayedDivisionFixture,
} from './leagueMatchEvidence';
import { isValidPlayedFixture } from './playedFixtureGuard';

const SAMPLE_ROWS: Pick<LeagueTableRow, 'clubUid' | 'clubName'>[] = [
  { clubUid: 101, clubName: 'Liverpool' },
  { clubUid: 102, clubName: 'Newcastle United' },
  { clubUid: 103, clubName: 'Chelsea' },
  { clubUid: 104, clubName: 'Brentford' },
  { clubUid: 105, clubName: 'West Ham' },
  { clubUid: 106, clubName: 'Nottingham Forest' },
];

const SAMPLE_FIXTURES: DivisionFixture[] = [
  // Played loss away (1-2 at Liverpool)
  {
    homeClubUid: 101,
    awayClubUid: 102,
    homeGoals: 2,
    awayGoals: 1,
    dateIso: '2026-12-14',
    played: true,
  },
  // Played draw at home (2-2 vs Chelsea)
  {
    homeClubUid: 102,
    awayClubUid: 103,
    homeGoals: 2,
    awayGoals: 2,
    dateIso: '2026-12-07',
    played: true,
  },
  // Played loss at home with 0 goals scored (0-2 vs West Ham)
  {
    homeClubUid: 102,
    awayClubUid: 105,
    homeGoals: 0,
    awayGoals: 2,
    dateIso: '2026-11-25',
    played: true,
  },
  // Played win away with clean sheet (0-3 at Nottingham Forest)
  {
    homeClubUid: 106,
    awayClubUid: 102,
    homeGoals: 0,
    awayGoals: 3,
    dateIso: '2026-11-10',
    played: true,
  },
  // Unplayed future fixture (must be excluded)
  {
    homeClubUid: 102,
    awayClubUid: 104,
    homeGoals: null,
    awayGoals: null,
    dateIso: '2026-12-26',
    played: false,
  },
  // Fixture between two other clubs (must be excluded for 102)
  {
    homeClubUid: 101,
    awayClubUid: 103,
    homeGoals: 1,
    awayGoals: 0,
    dateIso: '2026-11-30',
    played: true,
  },
];

describe('leagueMatchEvidence', () => {
  test('isPlayedDivisionFixture rejects unplayed, null-score, and self-match fixtures', () => {
    assert.equal(isPlayedDivisionFixture(SAMPLE_FIXTURES[0]), true);
    assert.equal(isPlayedDivisionFixture(SAMPLE_FIXTURES[4]), false);
    assert.equal(
      isPlayedDivisionFixture({
        homeClubUid: 102,
        awayClubUid: 102,
        homeGoals: 1,
        awayGoals: 1,
        dateIso: '2026-10-01',
        played: true,
      }),
      false,
    );
    assert.equal(
      isPlayedDivisionFixture({
        homeClubUid: 102,
        awayClubUid: 103,
        homeGoals: Number.NaN,
        awayGoals: 1,
        dateIso: '2026-10-01',
        played: true,
      }),
      false,
    );
  });

  test('filters W, D, L, GF, GA, and all modes accurately with reverse-chronological sort', () => {
    const summary = buildClubMatchEvidence({
      clubUid: 102,
      fixtures: SAMPLE_FIXTURES,
      rows: SAMPLE_ROWS,
    });

    assert.equal(summary.allMatches.length, 4);
    assert.deepEqual(summary.matchCounts, {
      all: 4,
      won: 1,
      drawn: 1,
      lost: 2,
      goalsFor: 3,
      goalsAgainst: 3,
    });
    assert.equal(summary.totalGoalsFor, 6);
    assert.equal(summary.totalGoalsAgainst, 6);

    // Reverse chronological order
    assert.deepEqual(
      summary.allMatches.map((m) => m.opponentName),
      ['Liverpool', 'Chelsea', 'West Ham', 'Nottingham Forest'],
    );
    assert.deepEqual(
      summary.allMatches.map((m) => m.venue),
      ['A', 'H', 'H', 'A'],
    );
    assert.deepEqual(
      summary.allMatches.map((m) => m.scoreline),
      ['2\u20131', '2\u20132', '0\u20132', '0\u20133'],
    );
    assert.deepEqual(
      summary.allMatches.map((m) => m.dateLabel),
      ['14 Dec', '07 Dec', '25 Nov', '10 Nov'],
    );

    assert.deepEqual(
      filterClubMatchEvidence(summary.allMatches, 'won').map((m) => m.opponentName),
      ['Nottingham Forest'],
    );
    assert.deepEqual(
      filterClubMatchEvidence(summary.allMatches, 'drawn').map((m) => m.opponentName),
      ['Chelsea'],
    );
    assert.deepEqual(
      filterClubMatchEvidence(summary.allMatches, 'lost').map((m) => m.opponentName),
      ['Liverpool', 'West Ham'],
    );
    // GF excludes 0-2 loss vs West Ham
    assert.deepEqual(
      filterClubMatchEvidence(summary.allMatches, 'goalsFor').map((m) => m.opponentName),
      ['Liverpool', 'Chelsea', 'Nottingham Forest'],
    );
    // GA excludes 0-3 clean-sheet win at Nottingham Forest
    assert.deepEqual(
      filterClubMatchEvidence(summary.allMatches, 'goalsAgainst').map((m) => m.opponentName),
      ['Liverpool', 'Chelsea', 'West Ham'],
    );
    assert.equal(filterClubMatchEvidence(summary.allMatches, 'all').length, 4);
  });

  test('handles missing dateIso, unknown opponent UIDs, multi-year dates, and unsigned 32-bit UIDs', () => {
    const highUid = 2_500_000_001;
    const unknownOpponentUid = 2_500_000_999;
    const fixtures: DivisionFixture[] = [
      {
        homeClubUid: highUid,
        awayClubUid: unknownOpponentUid,
        homeGoals: 1,
        awayGoals: 0,
        dateIso: null,
        played: true,
      },
      {
        homeClubUid: 101,
        awayClubUid: highUid,
        homeGoals: 1,
        awayGoals: 1,
        dateIso: '2027-01-09',
        played: true,
      },
      {
        homeClubUid: highUid,
        awayClubUid: 103,
        homeGoals: 2,
        awayGoals: 1,
        dateIso: '2026-12-20',
        played: true,
      },
    ];

    const summary = buildClubMatchEvidence({
      clubUid: highUid,
      fixtures,
      rows: [...SAMPLE_ROWS, { clubUid: highUid, clubName: 'High UID Athletic' }],
    });

    assert.equal(summary.allMatches.length, 3);
    // Dated matches come first in reverse-chronological order with year suffix; undated last
    assert.equal(summary.allMatches[0].dateLabel, "09 Jan '27");
    assert.equal(summary.allMatches[1].dateLabel, "20 Dec '26");
    assert.equal(summary.allMatches[2].dateIso, null);
    assert.equal(summary.allMatches[2].dateLabel, MISSING_VALUE);
    assert.equal(summary.allMatches[2].opponentName, `Club #${unknownOpponentUid}`);
  });

  test('returns empty summary when fixtures are missing or club has no played fixtures', () => {
    const empty = buildClubMatchEvidence({
      clubUid: 102,
      fixtures: null,
      rows: SAMPLE_ROWS,
    });
    assert.equal(empty.allMatches.length, 0);
    assert.equal(empty.totalGoalsFor, 0);
    assert.equal(empty.totalGoalsAgainst, 0);

    const noMatches = buildClubMatchEvidence({
      clubUid: 999,
      fixtures: SAMPLE_FIXTURES,
      rows: SAMPLE_ROWS,
    });
    assert.equal(noMatches.allMatches.length, 0);
    assert.equal(noMatches.matchCounts.all, 0);
  });

  test('R919: rejects negative goal sentinel fixtures while preserving 0-0 and shutouts', () => {
    const negativeFixtures: DivisionFixture[] = [
      {
        homeClubUid: 101,
        awayClubUid: 102,
        homeGoals: -1,
        awayGoals: -1,
        dateIso: '2026-12-10',
        played: true,
      },
      {
        homeClubUid: 102,
        awayClubUid: 103,
        homeGoals: -1,
        awayGoals: 0,
        dateIso: '2026-12-03',
        played: true,
      },
      {
        homeClubUid: 102,
        awayClubUid: 104,
        homeGoals: 2,
        awayGoals: -1,
        dateIso: '2026-11-29',
        played: true,
      },
    ];

    for (const fx of negativeFixtures) {
      assert.equal(isValidPlayedFixture(fx), false);
      assert.equal(isPlayedDivisionFixture(fx), false);
    }

    const zeroZeroFixture: DivisionFixture = {
      homeClubUid: 101,
      awayClubUid: 102,
      homeGoals: 0,
      awayGoals: 0,
      dateIso: '2026-11-20',
      played: true,
    };
    assert.equal(isValidPlayedFixture(zeroZeroFixture), true);
    assert.equal(isPlayedDivisionFixture(zeroZeroFixture), true);

    const negSummary = buildClubMatchEvidence({
      clubUid: 102,
      fixtures: negativeFixtures,
      rows: SAMPLE_ROWS,
    });
    assert.equal(negSummary.allMatches.length, 0);
    assert.equal(negSummary.matchCounts.all, 0);
    assert.equal(negSummary.totalGoalsFor, 0);
    assert.equal(negSummary.totalGoalsAgainst, 0);

    const mixedSummary = buildClubMatchEvidence({
      clubUid: 102,
      fixtures: [...negativeFixtures, zeroZeroFixture],
      rows: SAMPLE_ROWS,
    });
    assert.equal(mixedSummary.allMatches.length, 1);
    assert.equal(mixedSummary.allMatches[0].scoreline, '0\u20130');
    assert.equal(mixedSummary.allMatches[0].result, 'D');
    assert.equal(mixedSummary.totalGoalsFor, 0);
    assert.equal(mixedSummary.totalGoalsAgainst, 0);
  });
});
