import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry } from '../types/fm27.ts';
import {
  classifyMatchCompetitionBucket,
  classifyMatchEntryBucket,
  deriveFootballSeasonLabel,
  extractMatchSeasons,
  formatAnalystMatchOutcomeSuffix,
  formatBucketCompactSummary,
  formatCompactMatchStatsSummary,
  formatCompetitionBucketTag,
  formatLeagueHomeAwaySplit,
  formatMatchScoreBadgeLabel,
  formatSignedCurrency,
  getCupOutcomeNote,
  isKnockoutCupDraw,
  matchesEntryCompetitionFilter,
  parseScoreGoals,
  summarizeMatchesByScope,
} from './matchScopeHelpers.ts';
import { buildDecodedTrainingSummary } from './trainingPlanner.ts';

function makeMatch(overrides: Partial<MatchLogEntry>): MatchLogEntry {
  return {
    id: 'm1',
    eventNumber: 1,
    date: '15/09/2027',
    opponent: 'Club Brugge',
    venue: 'H',
    competition: 'Challenger Pro League',
    score: '2-1',
    result: 'W',
    xGFor: 1.85,
    xGAgainst: 0.9,
    possession: 52,
    shotsFor: '14 (6)',
    shotsAgainst: '8 (3)',
    cccFor: 2,
    cccAgainst: 1,
    passCompletion: 84,
    goalTimeline: '',
    potm: 'Test Player',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

test('deriveFootballSeasonLabel handles European July 1 boundary for DMY and ISO dates', () => {
  assert.equal(deriveFootballSeasonLabel('11/08/2027'), '2027/28');
  assert.equal(deriveFootballSeasonLabel('30/06/2027'), '2026/27');
  assert.equal(deriveFootballSeasonLabel('2027-07-01'), '2027/28');
  assert.equal(deriveFootballSeasonLabel('2027-05-15'), '2026/27');
  assert.equal(deriveFootballSeasonLabel('invalid'), 'Unknown Season');
});

test('classifyMatchCompetitionBucket separates league, cup, and friendly/non-competitive matches strictly', () => {
  assert.equal(classifyMatchCompetitionBucket('Challenger Pro League'), 'league');
  assert.equal(classifyMatchCompetitionBucket('Croky Cup'), 'cup');
  assert.equal(classifyMatchCompetitionBucket('UEFA Champions League'), 'cup');
  assert.equal(classifyMatchCompetitionBucket('Club Friendly'), 'friendly');
  assert.equal(classifyMatchCompetitionBucket('Oefenwedstrijd'), 'friendly');
  assert.equal(classifyMatchCompetitionBucket('U21 Reserve League'), 'friendly');
  assert.equal(classifyMatchCompetitionBucket('League / Cup'), 'friendly');
  assert.equal(classifyMatchCompetitionBucket('Unclassified Match'), 'friendly');
  assert.equal(classifyMatchCompetitionBucket(''), 'friendly');
});

test('classifyMatchEntryBucket reclassifies impossible multi-loss single-elim domestic cups as friendlies while preserving group-stage cups', () => {
  const suspiciousCup = [
    makeMatch({ id: 'c1', date: '12/07/2027', competition: 'Domestic Cup', result: 'L' }),
    makeMatch({ id: 'c2', date: '19/07/2027', competition: 'Domestic Cup', result: 'L' }),
    makeMatch({ id: 'c3', date: '26/07/2027', competition: 'Domestic Cup', result: 'W' }),
  ];
  assert.equal(classifyMatchEntryBucket(suspiciousCup[0], suspiciousCup), 'friendly');
  assert.equal(
    matchesEntryCompetitionFilter(suspiciousCup[0], 'competitive', suspiciousCup),
    false
  );

  // Champions League league phase allows 2+ losses and must remain cup
  const ucl = [
    makeMatch({ id: 'u1', date: '17/09/2027', competition: 'Champions League', result: 'L' }),
    makeMatch({ id: 'u2', date: '01/10/2027', competition: 'Champions League', result: 'L' }),
  ];
  assert.equal(classifyMatchEntryBucket(ucl[0], ucl), 'cup');
});

test('summarizeMatchesByScope and extractMatchSeasons keep seasons and friendlies strictly isolated', () => {
  const matches: MatchLogEntry[] = [
    makeMatch({ id: '1', date: '10/07/2027', competition: 'Friendly', score: '5-0', result: 'W', xGFor: 3.5, xGAgainst: 0.2 }),
    makeMatch({ id: '2', date: '18/08/2027', competition: 'Challenger Pro League', score: '2-1', result: 'W', xGFor: 1.8, xGAgainst: 0.9 }),
    makeMatch({ id: '3', date: '04/09/2027', competition: 'Croky Cup', score: '1-1', result: 'D', xGFor: 1.1, xGAgainst: 1.0 }),
    makeMatch({ id: '4', date: '10/05/2027', competition: 'Challenger Pro League', score: '0-2', result: 'L', xGFor: 0.6, xGAgainst: 2.1 }),
  ];

  const { seasons, currentSeason } = extractMatchSeasons(matches, '15/09/2027');
  assert.deepEqual(seasons, ['2027/28', '2026/27']);
  assert.equal(currentSeason, '2027/28');

  const scope = summarizeMatchesByScope(matches, '2027/28');
  assert.equal(scope.league.played, 1);
  assert.equal(scope.cup.played, 1);
  assert.equal(scope.friendly.played, 1);
  assert.equal(scope.competitive.played, 2);
  assert.equal(scope.competitive.points, 4);
  assert.equal(scope.competitive.xgFor, 2.9);
  assert.equal(scope.competitive.xgAgainst, 1.9);
  assert.equal(scope.competitive.xgDiff, 1.0);

  assert.equal(formatCompetitionBucketTag('league'), 'LGE');
  assert.equal(formatCompetitionBucketTag('cup'), 'CUP');
  assert.equal(formatCompetitionBucketTag('friendly'), 'FRD');
  assert.deepEqual(parseScoreGoals('3-2'), [3, 2]);
  assert.equal(formatSignedCurrency(-103), '-£103');
  assert.equal(formatSignedCurrency(0), '£0');
  assert.match(formatBucketCompactSummary(scope.competitive), /2 GP \(1W-1D-0L, 3:2\)/);
});

test('R96: cup AET badge, knockout-draw shootout note, and Analyst suffix stay in parity', () => {
  const cupDrawAet = makeMatch({
    competition: 'Croky Cup',
    result: 'D',
    score: '1 - 1',
    wentToExtraTime: true,
  });
  const cupDraw90 = makeMatch({
    competition: 'FA Cup',
    result: 'D',
    score: '0 - 0',
  });
  const cupWinAet = makeMatch({
    competition: 'Croky Cup',
    result: 'W',
    score: '2 - 1',
    wentToExtraTime: true,
  });
  const uclDraw = makeMatch({
    competition: 'UEFA Champions League',
    result: 'D',
    score: '1 - 1',
  });
  const leagueDraw = makeMatch({
    competition: 'Challenger Pro League',
    result: 'D',
    score: '1 - 1',
  });

  assert.equal(isKnockoutCupDraw(cupDrawAet), true);
  assert.equal(isKnockoutCupDraw(cupDraw90), true);
  assert.equal(isKnockoutCupDraw(cupWinAet), false);
  assert.equal(isKnockoutCupDraw(uclDraw), false);
  assert.equal(isKnockoutCupDraw(leagueDraw), false);

  assert.equal(formatMatchScoreBadgeLabel(cupDrawAet), 'D 1 - 1 AET');
  assert.equal(formatMatchScoreBadgeLabel(cupDraw90), 'D 0 - 0');
  assert.equal(formatMatchScoreBadgeLabel(cupWinAet), 'W 2 - 1 AET');

  assert.match(getCupOutcomeNote(cupDrawAet) || '', /extra time \(AET\).*Penalty shootout winner not exported/i);
  assert.match(getCupOutcomeNote(cupDraw90) || '', /Cup tie level.*penalty shootout outcome not exported/i);
  assert.equal(getCupOutcomeNote(cupWinAet), 'Decided after extra time (AET)');
  assert.equal(getCupOutcomeNote(uclDraw), null);
  assert.equal(getCupOutcomeNote(leagueDraw), null);

  assert.match(formatAnalystMatchOutcomeSuffix(cupDrawAet), /AET; penalty shootout winner not exported/);
  assert.match(formatAnalystMatchOutcomeSuffix(cupDraw90), /cup tie level; extra time\/penalties not exported/);
  assert.equal(formatAnalystMatchOutcomeSuffix(cupWinAet), ' (AET)');
  assert.equal(formatAnalystMatchOutcomeSuffix(uclDraw), '');
  assert.equal(formatAnalystMatchOutcomeSuffix(leagueDraw), '');
});

test('R103 shared selectors format match details, home/away splits, and decoded training without invented zeros', () => {
  const fullMatch = makeMatch({
    possession: 54.4,
    shotsFor: '14',
    shotsAgainst: '8',
    cccFor: 3,
    cccAgainst: 1,
    passCompletion: 84.2,
  });
  assert.equal(
    formatCompactMatchStatsSummary(fullMatch),
    '54% poss, 14-8 sh, 3-1 CCC, 84% pass'
  );

  const sparseMatch = makeMatch({
    possession: null,
    shotsFor: '—',
    shotsAgainst: '—',
    cccFor: null,
    cccAgainst: null,
    passCompletion: null,
  });
  assert.equal(formatCompactMatchStatsSummary(sparseMatch), '');

  assert.equal(
    formatLeagueHomeAwaySplit(
      { played: 7, won: 5, drawn: 1, lost: 1, goalsFor: 14, goalsAgainst: 6, points: 16 },
      { played: 7, won: 3, drawn: 2, lost: 2, goalsFor: 9, goalsAgainst: 8, points: 11 }
    ),
    'Home 5W-1D-1L (16pts, 14-6) | Away 3W-2D-2L (11pts, 9-8)'
  );
  assert.equal(formatLeagueHomeAwaySplit(null, null), null);

  const tr = buildDecodedTrainingSummary({
    totalWeeks: 98,
    calendar: [
      {
        startDate: '2027-09-06',
        startDateDmy: '06/09/2027',
        scheduleName: 'Tactical Focus - Balanced',
        days: [
          { sessions: ['Individual Focus / Unassigned', 'Build-Up Play', 'Chance Creation'] },
          { sessions: ['Build-Up Play', 'Rest', 'General Outfield'] },
        ],
      },
    ],
  });
  assert.ok(tr);
  assert.equal(tr.activeScheduleName, 'Tactical Focus - Balanced');
  assert.equal(tr.activeWeekLabel, '06/09/2027');
  assert.deepEqual(tr.sessionHighlights, ['Build-Up Play (×2)', 'Chance Creation', 'General Outfield']);
  assert.match(tr.analystLine, /Current week \(06\/09\/2027\): Tactical Focus - Balanced/);
  assert.equal(buildDecodedTrainingSummary(null), null);
});


