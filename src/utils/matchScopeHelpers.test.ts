import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry } from '../types/fm27.ts';
import {
  aggregateCompetitiveMatchRecord,
  buildBucketRecord,
  buildFormationSplits,
  buildVenueSplits,
  classifyMatchCompetitionBucket,
  classifyMatchEntryBucket,
  deriveFootballSeasonLabel,
  extractMatchFormations,
  extractMatchSeasons,
  filterMatchesForActiveSeason,
  findRematchMemoryMatches,
  formatAnalystMatchOutcomeSuffix,
  formatBucketCompactSummary,
  formatCompactMatchStatsSummary,
  formatCompetitionBucketTag,
  formatLeagueHomeAwaySplit,
  formatMatchScoreBadgeLabel,
  getCupOutcomeNote,
  isKnockoutCupDraw,
  isPreSeasonCalendarWindow,
  matchesEntryCompetitionFilter,
  matchesFormationFilter,
  matchesVenueFilter,
  normalizeMatchFormation,
  normalizeOpponentName,
  parseScoreGoals,
  parseScorePair,
  removeMatchFromList,
  restoreMatchAtIndex,
  sortMatchesChronologically,
  summarizeMatchesByScope,
  UNTAGGED_FORMATION,
  updateMatchInList,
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
    false,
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
    makeMatch({
      id: '1',
      date: '10/07/2027',
      competition: 'Friendly',
      score: '5-0',
      result: 'W',
      xGFor: 3.5,
      xGAgainst: 0.2,
    }),
    makeMatch({
      id: '2',
      date: '18/08/2027',
      competition: 'Challenger Pro League',
      score: '2-1',
      result: 'W',
      xGFor: 1.8,
      xGAgainst: 0.9,
    }),
    makeMatch({
      id: '3',
      date: '04/09/2027',
      competition: 'Croky Cup',
      score: '1-1',
      result: 'D',
      xGFor: 1.1,
      xGAgainst: 1.0,
    }),
    makeMatch({
      id: '4',
      date: '10/05/2027',
      competition: 'Challenger Pro League',
      score: '0-2',
      result: 'L',
      xGFor: 0.6,
      xGAgainst: 2.1,
    }),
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

  assert.match(
    getCupOutcomeNote(cupDrawAet) || '',
    /extra time \(AET\).*Penalty shootout winner not exported/i,
  );
  assert.match(
    getCupOutcomeNote(cupDraw90) || '',
    /Cup tie level.*penalty shootout outcome not exported/i,
  );
  assert.equal(getCupOutcomeNote(cupWinAet), 'Decided after extra time (AET)');
  assert.equal(getCupOutcomeNote(uclDraw), null);
  assert.equal(getCupOutcomeNote(leagueDraw), null);

  assert.match(
    formatAnalystMatchOutcomeSuffix(cupDrawAet),
    /AET; penalty shootout winner not exported/,
  );
  assert.match(
    formatAnalystMatchOutcomeSuffix(cupDraw90),
    /cup tie level; extra time\/penalties not exported/,
  );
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
  assert.equal(formatCompactMatchStatsSummary(fullMatch), '54% poss, 14-8 sh, 3-1 CCC, 84% pass');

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
      { played: 7, won: 3, drawn: 2, lost: 2, goalsFor: 9, goalsAgainst: 8, points: 11 },
    ),
    'Home 5W-1D-1L (16pts, 14-6) | Away 3W-2D-2L (11pts, 9-8)',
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
  assert.deepEqual(tr.sessionHighlights, [
    'Build-Up Play (×2)',
    'Chance Creation',
    'General Outfield',
  ]);
  assert.match(tr.analystLine, /Current week \(06\/09\/2027\): Tactical Focus - Balanced/);
  assert.equal(buildDecodedTrainingSummary(null), null);
});

test('R199: WeakMap cup index preserves exact parity across domestic cups, pre-season generic cups, group-stage cups, and unknown dates', () => {
  const mixedMatches: MatchLogEntry[] = [
    // 1 loss per season in Croky Cup -> stays cup in both seasons
    makeMatch({ id: 'ck1', date: '10/10/2026', competition: 'Croky Cup', result: 'L' }),
    makeMatch({ id: 'ck2', date: '10/10/2027', competition: 'Croky Cup', result: 'L' }),
    // 2 losses in same season in named FA Cup -> stays cup (only generic Domestic Cup / Cup reclassifies)
    makeMatch({ id: 'fa1', date: '12/11/2027', competition: 'FA Cup', result: 'L' }),
    makeMatch({ id: 'fa2', date: '20/11/2027', competition: 'FA Cup', result: 'L' }),
    // 3+ generic Domestic Cup matches all inside pre-season window (DMY + ISO) -> friendly
    makeMatch({ id: 'ps1', date: '15/06/2027', competition: 'Domestic Cup', result: 'W' }),
    makeMatch({ id: 'ps2', date: '2027-07-12', competition: 'Domestic Cup', result: 'W' }),
    makeMatch({ id: 'ps3', date: '18/08/2027', competition: 'Domestic Cup', result: 'D' }),
    // Generic Cup with 3 matches where 1 falls outside pre-season window -> stays cup
    makeMatch({ id: 'gc1', date: '10/07/2027', competition: 'Cup', result: 'W' }),
    makeMatch({ id: 'gc2', date: '20/07/2027', competition: 'Cup', result: 'W' }),
    makeMatch({ id: 'gc3', date: '25/08/2027', competition: 'Cup', result: 'W' }),
    // Named cup with 3 pre-season wins -> stays cup (not generic "Domestic Cup"/"Cup")
    makeMatch({ id: 'nc1', date: '10/07/2027', competition: 'Super Cup', result: 'W' }),
    makeMatch({ id: 'nc2', date: '17/07/2027', competition: 'Super Cup', result: 'W' }),
    makeMatch({ id: 'nc3', date: '24/07/2027', competition: 'Super Cup', result: 'W' }),
    // Group-stage cup with 2+ losses -> stays cup
    makeMatch({ id: 'gs1', date: '17/09/2027', competition: 'UEFA Champions League', result: 'L' }),
    makeMatch({ id: 'gs2', date: '01/10/2027', competition: 'UEFA Champions League', result: 'L' }),
    // Unknown dates: 2 losses in named League Cup -> stays cup
    makeMatch({ id: 'ud1', date: 'invalid', competition: 'League Cup', result: 'L' }),
    makeMatch({ id: 'ud2', date: '', competition: 'League Cup', result: 'L' }),
    // Unknown dates: 3 generic Cup wins -> stays cup (isPreSeasonCalendarWindow is false)
    makeMatch({ id: 'ug1', date: 'bad-date', competition: 'Cup', result: 'W' }),
    makeMatch({ id: 'ug2', date: 'bad-date', competition: 'Cup', result: 'W' }),
    makeMatch({ id: 'ug3', date: 'bad-date', competition: 'Cup', result: 'W' }),
    // Regular league match
    makeMatch({ id: 'lg1', date: '22/08/2027', competition: 'Challenger Pro League', result: 'W' }),
  ];

  // Note: ps1 (15/06/2027) is in 2026/27, while ps2/ps3 are in 2027/28, so add a 3rd 2027/28 pre-season match
  const preSeason2027 = [
    makeMatch({ id: 'p1', date: '2027-07-05', competition: 'Domestic Cup', result: 'W' }),
    makeMatch({ id: 'p2', date: '19/07/2027', competition: 'Domestic Cup', result: 'D' }),
    makeMatch({ id: 'p3', date: '18/08/2027', competition: 'Domestic Cup', result: 'W' }),
  ];

  assert.equal(classifyMatchEntryBucket(mixedMatches[0], mixedMatches), 'cup');
  assert.equal(classifyMatchEntryBucket(mixedMatches[1], mixedMatches), 'cup');
  assert.equal(classifyMatchEntryBucket(mixedMatches[2], mixedMatches), 'cup');
  assert.equal(classifyMatchEntryBucket(mixedMatches[3], mixedMatches), 'cup');
  // ps1 is alone in 2026/27 and ps2/ps3 are only 2 matches in 2027/28 -> stays cup
  assert.equal(classifyMatchEntryBucket(mixedMatches[4], mixedMatches), 'cup');
  assert.equal(classifyMatchEntryBucket(mixedMatches[5], mixedMatches), 'cup');
  // 3 generic Domestic Cup matches in same season all in pre-season window -> friendly
  assert.equal(classifyMatchEntryBucket(preSeason2027[0], preSeason2027), 'friendly');
  assert.equal(matchesEntryCompetitionFilter(preSeason2027[0], 'friendly', preSeason2027), true);
  assert.equal(
    matchesEntryCompetitionFilter(preSeason2027[0], 'competitive', preSeason2027),
    false,
  );
  // Generic Cup with 1 match outside pre-season -> cup
  assert.equal(classifyMatchEntryBucket(mixedMatches[7], mixedMatches), 'cup');
  // Named Super Cup in pre-season -> cup
  assert.equal(classifyMatchEntryBucket(mixedMatches[10], mixedMatches), 'cup');
  // Group-stage UCL with 2 losses -> cup
  assert.equal(classifyMatchEntryBucket(mixedMatches[13], mixedMatches), 'cup');
  // Unknown dates: 2 losses in named League Cup -> stays cup; 3 generic Cup wins -> cup
  assert.equal(classifyMatchEntryBucket(mixedMatches[15], mixedMatches), 'cup');
  assert.equal(classifyMatchEntryBucket(mixedMatches[17], mixedMatches), 'cup');
  // Match not present in contextMatches -> falls back to base bucket ('cup')
  const absentCup = makeMatch({
    id: 'abs1',
    date: '12/12/2027',
    competition: 'Belgian Cup',
    result: 'W',
  });
  assert.equal(classifyMatchEntryBucket(absentCup, mixedMatches), 'cup');

  const summary = summarizeMatchesByScope(preSeason2027, '2027/28');
  assert.equal(summary.friendly.played, 3);
  assert.equal(summary.cup.played, 0);
  assert.equal(summary.competitive.played, 0);
});

test('R199: WeakMap cup index invalidates and rebuilds when contextMatches.length changes', () => {
  const mutableContext: MatchLogEntry[] = [
    makeMatch({ id: 'm1', date: '10/10/2027', competition: 'Domestic Cup', result: 'W' }),
    makeMatch({ id: 'm2', date: '24/10/2027', competition: 'Domestic Cup', result: 'L' }),
  ];

  // Initial pass caches index at length 2 (1 loss -> cup)
  assert.equal(classifyMatchEntryBucket(mutableContext[0], mutableContext), 'cup');

  // Mutating length by pushing a 2nd loss must invalidate the cached index
  mutableContext.push(
    makeMatch({ id: 'm3', date: '07/11/2027', competition: 'Domestic Cup', result: 'L' }),
  );
  assert.equal(classifyMatchEntryBucket(mutableContext[0], mutableContext), 'friendly');

  // Mutating length back down by popping the 2nd loss must rebuild again
  mutableContext.pop();
  assert.equal(classifyMatchEntryBucket(mutableContext[0], mutableContext), 'cup');
});

test('R199: WeakMap cup index scales linearly over 1,200 matches without quadratic rescanning', () => {
  const totalMatches = 1200;
  const matchesPerSeason = 60;
  let nonCupDateReads = 0;
  let groupStageDateReads = 0;
  let domesticCupDateReads = 0;

  const dataset: MatchLogEntry[] = [];
  for (let i = 0; i < totalMatches; i += 1) {
    const seasonIdx = Math.floor(i / matchesPerSeason);
    const slot = i % matchesPerSeason;
    const startYear = 2026 + seasonIdx;
    let rawDate: string;
    let competition: string;
    let result: 'W' | 'D' | 'L';
    let category: 'nonCup' | 'groupStage' | 'domesticCup';

    if (slot < 4) {
      rawDate = `${String(10 + slot * 4).padStart(2, '0')}/07/${startYear}`;
      competition = 'Domestic Cup';
      result = slot % 2 === 0 ? 'W' : 'D';
      category = 'domesticCup';
    } else if (slot < 10) {
      const month = 9 + (slot - 4);
      const yr = month <= 12 ? startYear : startYear + 1;
      const m = month <= 12 ? month : month - 12;
      rawDate = `15/${String(m).padStart(2, '0')}/${yr}`;
      competition = 'Croky Cup';
      result = slot === 9 ? 'L' : 'W';
      category = 'domesticCup';
    } else if (slot < 18) {
      const month = 9 + Math.floor((slot - 10) / 2);
      const yr = month <= 12 ? startYear : startYear + 1;
      const m = month <= 12 ? month : month - 12;
      rawDate = `${slot % 2 === 0 ? '05' : '22'}/${String(m).padStart(2, '0')}/${yr}`;
      competition = 'UEFA Champions League';
      result = slot % 3 === 0 ? 'L' : 'W';
      category = 'groupStage';
    } else {
      const month = 8 + Math.floor((slot - 18) / 5);
      const yr = month <= 12 ? startYear : startYear + 1;
      const m = month <= 12 ? month : month - 12;
      const day = 3 + ((slot - 18) % 5) * 5;
      rawDate = `${String(day).padStart(2, '0')}/${String(m).padStart(2, '0')}/${yr}`;
      competition = 'Challenger Pro League';
      result = slot % 5 === 0 ? 'L' : 'W';
      category = 'nonCup';
    }

    const entry = makeMatch({
      id: `scale-${i}`,
      eventNumber: i + 1,
      date: rawDate,
      competition,
      result,
    });
    Object.defineProperty(entry, 'date', {
      enumerable: true,
      get() {
        if (category === 'nonCup') nonCupDateReads += 1;
        else if (category === 'groupStage') groupStageDateReads += 1;
        else domesticCupDateReads += 1;
        return rawDate;
      },
    });
    dataset.push(entry);
  }

  // Run 6 full classification passes over 1,200 matches (20 seasons)
  const summary = summarizeMatchesByScope(dataset, 'ALL');
  assert.equal(summary.friendly.played, 20 * 4);
  assert.equal(summary.cup.played, 20 * (6 + 8));
  assert.equal(summary.league.played, 20 * 42);

  for (let pass = 0; pass < 5; pass += 1) {
    let cupCount = 0;
    for (const m of dataset) {
      if (classifyMatchEntryBucket(m, dataset) === 'cup') cupCount += 1;
    }
    assert.equal(cupCount, 20 * 14);
  }

  // Non-cup and group-stage entries never trigger date parsing during indexing or classification
  assert.equal(nonCupDateReads, 0);
  assert.equal(groupStageDateReads, 0);
  // Domestic cup entries (200 total):
  // - Index build: 1 read for season + 1 read for pre-season window on generic cups (80) = 280
  // - 6 classification passes: 6 * 200 = 1,200
  // Total = 1,480 reads vs >1,400,000 reads under O(C * N) scanning
  assert.ok(
    domesticCupDateReads <= 2000,
    `expected linear date reads (<= 2000), got ${domesticCupDateReads}`,
  );
});

test('R220: buildVenueSplits computes Home and Away records, Win%, PPG, goals, and per-match/total xG', () => {
  const matches: MatchLogEntry[] = [
    makeMatch({
      id: 'h1',
      venue: 'H',
      result: 'W',
      score: '2 - 1',
      xGFor: 2.1,
      xGAgainst: 0.9,
    }),
    makeMatch({
      id: 'h2',
      venue: 'H',
      result: 'D',
      score: '1 - 1',
      xGFor: 1.5,
      xGAgainst: 1.1,
    }),
    makeMatch({
      id: 'a1',
      venue: 'A',
      result: 'L',
      score: '0 - 2',
      xGFor: null,
      xGAgainst: null,
    }),
  ];

  const [home, away] = buildVenueSplits(matches);
  assert.equal(home.venue, 'H');
  assert.equal(home.label, 'Home');
  assert.equal(home.played, 2);
  assert.equal(home.won, 1);
  assert.equal(home.drawn, 1);
  assert.equal(home.lost, 0);
  assert.equal(home.winPct, 50);
  assert.equal(home.ppg, 2);
  assert.equal(home.goalsFor, 3);
  assert.equal(home.goalsAgainst, 2);
  assert.equal(home.xgFor, 3.6);
  assert.equal(home.xgAgainst, 2);
  assert.equal(home.xgDiff, 1.6);
  assert.equal(home.xgForPerMatch, 1.8);
  assert.equal(home.xgAgainstPerMatch, 1);
  assert.equal(home.xgDiffPerMatch, 0.8);

  assert.equal(away.venue, 'A');
  assert.equal(away.label, 'Away');
  assert.equal(away.played, 1);
  assert.equal(away.lost, 1);
  assert.equal(away.winPct, 0);
  assert.equal(away.ppg, 0);
  assert.equal(away.xgMatchesCount, 0);
  assert.equal(away.xgFor, null);
  assert.equal(away.xgAgainst, null);
  assert.equal(away.xgDiff, null);
  assert.equal(away.xgForPerMatch, null);
  assert.equal(away.xgAgainstPerMatch, null);
  assert.equal(away.xgDiffPerMatch, null);
});

test('R220: buildFormationSplits groups tagged formations and Untagged without inventing defaults', () => {
  const matches: MatchLogEntry[] = [
    makeMatch({
      id: 'f1',
      formation: '4-3-3 DM Wide',
      result: 'W',
      score: '3-0',
      xGFor: 2.2,
      xGAgainst: 0.6,
    }),
    makeMatch({
      id: 'f2',
      formation: ' 4-3-3 DM Wide ',
      result: 'W',
      score: '2-1',
      xGFor: 1.8,
      xGAgainst: 1.0,
    }),
    makeMatch({
      id: 'f3',
      formation: '4-2-3-1',
      result: 'D',
      score: '1-1',
      xGFor: 1.1,
      xGAgainst: 1.1,
    }),
    makeMatch({
      id: 'f4',
      formation: '3-5-2',
      result: 'W',
      score: '2-0',
      xGFor: 1.9,
      xGAgainst: 0.7,
    }),
    makeMatch({
      id: 'f5',
      formation: '4-4-2',
      result: 'D',
      score: '0-0',
      xGFor: 0.5,
      xGAgainst: 0.5,
    }),
    makeMatch({
      id: 'u1',
      formation: undefined,
      result: 'L',
      score: '0-1',
      xGFor: null,
      xGAgainst: null,
    }),
    makeMatch({
      id: 'u2',
      formation: '   ',
      result: 'D',
      score: '1-1',
      xGFor: null,
      xGAgainst: null,
    }),
  ];

  const splits = buildFormationSplits(matches);
  assert.deepEqual(
    splits.map((s) => s.formation),
    ['4-3-3 DM Wide', '3-5-2', '4-2-3-1', '4-4-2', UNTAGGED_FORMATION],
  );
  assert.equal(splits[0].played, 2);
  assert.equal(splits[0].winPct, 100);
  assert.equal(splits[0].ppg, 3);
  assert.equal(splits[0].xgDiffPerMatch, 1.2);

  const untagged = splits[splits.length - 1];
  assert.equal(untagged.isUntagged, true);
  assert.equal(untagged.played, 2);
  assert.equal(untagged.winPct, 0);
  assert.equal(untagged.ppg, 0.5);
  assert.equal(untagged.xgDiffPerMatch, null);

  const extracted = extractMatchFormations(matches);
  assert.deepEqual(extracted.formations, ['4-3-3 DM Wide', '3-5-2', '4-2-3-1', '4-4-2']);
  assert.equal(extracted.hasUntagged, true);
});

test('R220: normalizeMatchFormation, venue/formation filters, and list update/delete/undo helpers behave accurately', () => {
  assert.equal(normalizeMatchFormation('  4-3-3 DM Wide  '), '4-3-3 DM Wide');
  assert.equal(normalizeMatchFormation(''), undefined);
  assert.equal(normalizeMatchFormation('Untagged'), undefined);
  assert.equal(normalizeMatchFormation(null), undefined);

  const m1 = makeMatch({ id: 'm1', opponent: 'RWDM', venue: 'H', formation: '4-3-3 DM Wide' });
  const m2 = makeMatch({ id: 'm2', opponent: 'Lommel SK', venue: 'A', formation: undefined });
  const m3 = makeMatch({ id: 'm3', opponent: 'Beerschot', venue: 'H', formation: '4-2-3-1' });

  assert.equal(matchesVenueFilter(m1, 'all'), true);
  assert.equal(matchesVenueFilter(m1, 'H'), true);
  assert.equal(matchesVenueFilter(m1, 'A'), false);

  assert.equal(matchesFormationFilter(m1, 'all'), true);
  assert.equal(matchesFormationFilter(m1, '4-3-3 DM Wide'), true);
  assert.equal(matchesFormationFilter(m1, UNTAGGED_FORMATION), false);
  assert.equal(matchesFormationFilter(m2, UNTAGGED_FORMATION), true);
  assert.equal(matchesFormationFilter(m2, '4-3-3 DM Wide'), false);

  const list = [m1, m2, m3];
  const updatedList = updateMatchInList(list, { ...m2, score: '2 - 2', formation: '4-2-3-1' });
  assert.equal(updatedList[1].score, '2 - 2');
  assert.equal(updatedList[1].formation, '4-2-3-1');

  const missingRemove = removeMatchFromList(list, 'missing-id');
  assert.equal(missingRemove.removed, null);
  assert.equal(missingRemove.index, -1);
  assert.equal(missingRemove.next.length, 3);

  const removedResult = removeMatchFromList(list, 'm2');
  assert.equal(removedResult.index, 1);
  assert.equal(removedResult.removed?.id, 'm2');
  assert.deepEqual(
    removedResult.next.map((m) => m.id),
    ['m1', 'm3'],
  );

  const restored = restoreMatchAtIndex(
    removedResult.next,
    removedResult.removed!,
    removedResult.index,
  );
  assert.deepEqual(
    restored.map((m) => m.id),
    ['m1', 'm2', 'm3'],
  );
  // Restoring an already-present entry is idempotent
  assert.deepEqual(
    restoreMatchAtIndex(restored, removedResult.removed!, removedResult.index).map((m) => m.id),
    ['m1', 'm2', 'm3'],
  );
});

test('R256: parseScoreGoals handles ASCII hyphen, Unicode dashes/minus, colon, AET, and penalty suffixes', () => {
  assert.deepEqual(parseScoreGoals('2-1 AET'), [2, 1]);
  assert.deepEqual(parseScoreGoals('2-2 (4-3p)'), [2, 2]);
  assert.deepEqual(parseScoreGoals('3\u20132'), [3, 2]);
  assert.deepEqual(parseScoreGoals('4\u20141'), [4, 1]);
  assert.deepEqual(parseScoreGoals('1\u22120'), [1, 0]);
  assert.deepEqual(parseScoreGoals('3:1'), [3, 1]);
  assert.deepEqual(parseScoreGoals('unreadable'), [0, 0]);
  assert.deepEqual(parseScoreGoals(null), [0, 0]);
});

test('R256: classifyMatchEntryBucket keeps two-legged named play-off losses in cup/competitive while preserving legacy generic cup reclassification', () => {
  const playoffLosses = [
    makeMatch({ id: 'po1', date: '14/05/2027', competition: 'Championship Play-Off', result: 'L' }),
    makeMatch({ id: 'po2', date: '18/05/2027', competition: 'Championship Play-Off', result: 'L' }),
  ];
  assert.equal(classifyMatchEntryBucket(playoffLosses[0], playoffLosses), 'cup');
  assert.equal(classifyMatchEntryBucket(playoffLosses[1], playoffLosses), 'cup');
  assert.equal(matchesEntryCompetitionFilter(playoffLosses[0], 'competitive', playoffLosses), true);
  assert.equal(matchesEntryCompetitionFilter(playoffLosses[0], 'cup', playoffLosses), true);

  const legacyCupLosses = [
    makeMatch({ id: 'lc1', date: '12/07/2027', competition: 'Cup', result: 'L' }),
    makeMatch({ id: 'lc2', date: '19/07/2027', competition: 'Cup', result: 'L' }),
  ];
  assert.equal(classifyMatchEntryBucket(legacyCupLosses[0], legacyCupLosses), 'friendly');
  assert.equal(
    matchesEntryCompetitionFilter(legacyCupLosses[0], 'competitive', legacyCupLosses),
    false,
  );
});

test('R256: buildBucketRecord excludes NaN and non-finite xG values without poisoning totals', () => {
  const mixed = buildBucketRecord([
    makeMatch({ id: 'ok', score: '2-1', result: 'W', xGFor: 1.8, xGAgainst: 0.7 }),
    makeMatch({ id: 'nan-for', score: '1-1', result: 'D', xGFor: Number.NaN, xGAgainst: 1.1 }),
    makeMatch({
      id: 'inf-against',
      score: '0-1',
      result: 'L',
      xGFor: 0.9,
      xGAgainst: Number.POSITIVE_INFINITY,
    }),
  ]);
  assert.equal(mixed.played, 3);
  assert.equal(mixed.xgMatchesCount, 1);
  assert.equal(mixed.xgFor, 1.8);
  assert.equal(mixed.xgAgainst, 0.7);
  assert.equal(mixed.xgDiff, 1.1);

  const allNonFinite = buildBucketRecord([
    makeMatch({ id: 'nan-only', score: '1-0', result: 'W', xGFor: Number.NaN, xGAgainst: 0.5 }),
  ]);
  assert.equal(allNonFinite.xgMatchesCount, 0);
  assert.equal(allNonFinite.xgFor, null);
  assert.equal(allNonFinite.xgAgainst, null);
  assert.equal(allNonFinite.xgDiff, null);
});

test('R396: deriveFootballSeasonLabel and isPreSeasonCalendarWindow parse D Mon YYYY dates and reject bare years', () => {
  assert.equal(deriveFootballSeasonLabel('5 Nov 2026'), '2026/27');
  assert.equal(deriveFootballSeasonLabel('15 Jul 2026'), '2026/27');
  assert.equal(deriveFootballSeasonLabel('30 Jun 2026'), '2025/26');
  assert.equal(deriveFootballSeasonLabel('1 Jul 2026'), '2026/27');
  assert.equal(deriveFootballSeasonLabel('2026'), 'Unknown Season');

  assert.equal(isPreSeasonCalendarWindow('15 Jul 2026'), true);
  assert.equal(isPreSeasonCalendarWindow('15 Jun 2026'), true);
  assert.equal(isPreSeasonCalendarWindow('14 Jun 2026'), false);
  assert.equal(isPreSeasonCalendarWindow('18 Aug 2026'), true);
  assert.equal(isPreSeasonCalendarWindow('19 Aug 2026'), false);
  assert.equal(isPreSeasonCalendarWindow('5 Nov 2026'), false);
  assert.equal(isPreSeasonCalendarWindow('2026'), false);

  const textDatePreSeasonCup = [
    makeMatch({ id: 'tp1', date: '15 Jul 2026', competition: 'Domestic Cup', result: 'W' }),
    makeMatch({ id: 'tp2', date: '22 Jul 2026', competition: 'Domestic Cup', result: 'D' }),
    makeMatch({ id: 'tp3', date: '5 Aug 2026', competition: 'Domestic Cup', result: 'W' }),
  ];
  assert.equal(classifyMatchEntryBucket(textDatePreSeasonCup[0], textDatePreSeasonCup), 'friendly');
});

test('R396: sortMatchesChronologically orders mixed FM dates stably without mutation', () => {
  const input: MatchLogEntry[] = [
    makeMatch({ id: 'nov', eventNumber: 5, date: '5 Nov 2026' }),
    makeMatch({ id: 'oct-b', eventNumber: 3, date: '15/10/2026' }),
    makeMatch({ id: 'oct-a', eventNumber: 2, date: '2026-10-15' }),
    makeMatch({ id: 'same-1', eventNumber: 4, date: '22 Oct 2026' }),
    makeMatch({ id: 'same-2', eventNumber: 4, date: '22 Oct 2026' }),
    makeMatch({ id: 'undated', eventNumber: 1, date: '2026' }),
  ];
  const originalOrder = input.map((m) => m.id);

  const sorted = sortMatchesChronologically(input);
  assert.deepEqual(
    sorted.map((m) => m.id),
    ['undated', 'oct-a', 'oct-b', 'same-1', 'same-2', 'nov'],
  );
  // Original array is never mutated
  assert.deepEqual(
    input.map((m) => m.id),
    originalOrder,
  );
});

test('R548: parseScorePair parses valid score separators and returns null for unparseable scores', () => {
  assert.deepEqual(parseScorePair('3-1'), [3, 1]);
  assert.deepEqual(parseScorePair('2 – 0'), [2, 0]);
  assert.deepEqual(parseScorePair('4—2'), [4, 2]);
  assert.deepEqual(parseScorePair('1−0'), [1, 0]);
  assert.deepEqual(parseScorePair('5:2'), [5, 2]);
  assert.equal(parseScorePair(''), null);
  assert.equal(parseScorePair(null), null);
  assert.equal(parseScorePair(undefined), null);
  assert.equal(parseScorePair('TBD'), null);
  assert.equal(parseScorePair('--'), null);
});

test('R548: aggregateCompetitiveMatchRecord ignores unparseable scores, tracks clean sheets and unbeaten runs, and supports both biggestWin tie-break modes', () => {
  const empty = aggregateCompetitiveMatchRecord([]);
  assert.equal(empty.played, 0);
  assert.equal(empty.ppg, null);
  assert.equal(empty.cleanSheets, 0);
  assert.equal(empty.longestUnbeatenRun, 0);
  assert.equal(empty.biggestWin, null);

  const matches: MatchLogEntry[] = [
    makeMatch({ id: 'm1', opponent: 'Home Tied', venue: 'H', result: 'W', score: '3-0' }),
    makeMatch({ id: 'm2', opponent: 'Away Tied', venue: 'A', result: 'W', score: '3-0' }),
    makeMatch({ id: 'm3', opponent: 'Malformed Win', venue: 'A', result: 'W', score: 'TBD' }),
    makeMatch({ id: 'm4', opponent: 'Draw FC', venue: 'H', result: 'D', score: '0-0' }),
    makeMatch({ id: 'm5', opponent: 'Loss Utd', venue: 'A', result: 'L', score: '1-2' }),
    makeMatch({ id: 'm6', opponent: 'High Scoring Home', venue: 'H', result: 'W', score: '4-1' }),
  ];

  // Default mode (preferAwayWinOnMarginTie: false): 4-1 beats 3-0 on higher goalsFor; 3-0 away does not beat 3-0 home
  const defaultAgg = aggregateCompetitiveMatchRecord(matches);
  assert.equal(defaultAgg.played, 6);
  assert.equal(defaultAgg.wins, 4);
  assert.equal(defaultAgg.draws, 1);
  assert.equal(defaultAgg.losses, 1);
  assert.equal(defaultAgg.goalsFor, 11);
  assert.equal(defaultAgg.goalsAgainst, 3);
  // Malformed score ('TBD') is NOT counted as a clean sheet (3-0, 3-0, 0-0 -> 3 clean sheets)
  assert.equal(defaultAgg.cleanSheets, 3);
  assert.equal(defaultAgg.longestUnbeatenRun, 4);
  assert.equal(defaultAgg.ppg, 2.17);
  assert.equal(defaultAgg.biggestWin?.match.id, 'm6');
  assert.equal(defaultAgg.biggestWin?.margin, 3);
  assert.equal(defaultAgg.biggestWin?.goalsFor, 4);

  // Equal margin + equal goalsFor: home vs away under both modes
  const equalScoreMatches: MatchLogEntry[] = [
    makeMatch({ id: 'home-3-0', opponent: 'Home Rival', venue: 'H', result: 'W', score: '3-0' }),
    makeMatch({ id: 'away-3-0', opponent: 'Away Rival', venue: 'A', result: 'W', score: '3-0' }),
  ];
  const keepHome = aggregateCompetitiveMatchRecord(equalScoreMatches, {
    preferAwayWinOnMarginTie: false,
  });
  assert.equal(keepHome.biggestWin?.match.id, 'home-3-0');

  const preferAway = aggregateCompetitiveMatchRecord(equalScoreMatches, {
    preferAwayWinOnMarginTie: true,
  });
  assert.equal(preferAway.biggestWin?.match.id, 'away-3-0');
  assert.equal(preferAway.biggestWin?.margin, 3);
  assert.equal(preferAway.biggestWin?.goalsFor, 3);

  // R968: When preferAwayWinOnMarginTie is true, away venue strictly outranks higher goalsFor
  // on equal margin regardless of input order (total-order comparator).
  const home52 = makeMatch({
    id: 'home-5-2',
    date: '2026-10-10',
    opponent: 'Home GoalFest',
    venue: 'H',
    result: 'W',
    score: '5-2',
  });
  const away30 = makeMatch({
    id: 'away-3-0',
    date: '2026-10-05',
    opponent: 'Away Rival',
    venue: 'A',
    result: 'W',
    score: '3-0',
  });
  const neutral41 = makeMatch({
    id: 'neutral-4-1',
    date: '2026-10-12',
    opponent: 'Neutral Cup',
    venue: 'N' as unknown as MatchLogEntry['venue'],
    result: 'W',
    score: '4-1',
  });

  const awayBeatsHomeForward = aggregateCompetitiveMatchRecord([home52, away30], {
    preferAwayWinOnMarginTie: true,
  });
  const awayBeatsHomeReverse = aggregateCompetitiveMatchRecord([away30, home52], {
    preferAwayWinOnMarginTie: true,
  });
  assert.equal(awayBeatsHomeForward.biggestWin?.match.id, 'away-3-0');
  assert.equal(awayBeatsHomeReverse.biggestWin?.match.id, 'away-3-0');

  // Neutral venue shares non-away rank: away beats neutral, while neutral 4-1 beats home 3-0 by goalsFor
  assert.equal(
    aggregateCompetitiveMatchRecord([neutral41, away30], { preferAwayWinOnMarginTie: true })
      .biggestWin?.match.id,
    'away-3-0',
  );
  assert.equal(
    aggregateCompetitiveMatchRecord([away30, neutral41], { preferAwayWinOnMarginTie: true })
      .biggestWin?.match.id,
    'away-3-0',
  );
  const home30 = makeMatch({
    id: 'home-3-0-n',
    date: '2026-10-14',
    opponent: 'Home Clean',
    venue: 'H',
    result: 'W',
    score: '3-0',
  });
  assert.equal(
    aggregateCompetitiveMatchRecord([home30, neutral41], { preferAwayWinOnMarginTie: true })
      .biggestWin?.match.id,
    'neutral-4-1',
  );
  assert.equal(
    aggregateCompetitiveMatchRecord([neutral41, home30], { preferAwayWinOnMarginTie: true })
      .biggestWin?.match.id,
    'neutral-4-1',
  );

  // Default mode (preferAwayWinOnMarginTie: false) skips venue and picks higher goalsFor in any order
  assert.equal(
    aggregateCompetitiveMatchRecord([home52, away30], { preferAwayWinOnMarginTie: false })
      .biggestWin?.match.id,
    'home-5-2',
  );
  assert.equal(
    aggregateCompetitiveMatchRecord([away30, home52], { preferAwayWinOnMarginTie: false })
      .biggestWin?.match.id,
    'home-5-2',
  );

  // Exact ties (same margin, venue, goalsFor) break deterministically by date then id in any order
  const tieA = makeMatch({
    id: 'tie-a',
    date: '2026-10-01',
    opponent: 'Tie A',
    venue: 'A',
    result: 'W',
    score: '3-0',
  });
  const tieB = makeMatch({
    id: 'tie-b',
    date: '2026-10-01',
    opponent: 'Tie B',
    venue: 'A',
    result: 'W',
    score: '3-0',
  });
  assert.equal(
    aggregateCompetitiveMatchRecord([tieA, tieB], { preferAwayWinOnMarginTie: true }).biggestWin
      ?.match.id,
    'tie-b',
  );
  assert.equal(
    aggregateCompetitiveMatchRecord([tieB, tieA], { preferAwayWinOnMarginTie: true }).biggestWin
      ?.match.id,
    'tie-b',
  );
});

test('R614: filterMatchesForActiveSeason scopes matches to saveDate season without mutating input and falls back on unparseable saveDate', () => {
  const matches: MatchLogEntry[] = [
    makeMatch({ id: 'm-2526', date: '2026-04-12', opponent: 'Last Season FC' }),
    makeMatch({ id: 'm-2627', date: '2026-10-18', opponent: 'This Season FC' }),
    makeMatch({ id: 'm-bad', date: 'not-a-date', opponent: 'Undated FC' }),
  ];
  const originalIds = matches.map((m) => m.id);

  const active = filterMatchesForActiveSeason(matches, '2026-11-20');
  assert.deepEqual(
    active.map((m) => m.id),
    ['m-2627'],
  );

  const fallback = filterMatchesForActiveSeason(matches, '--');
  assert.deepEqual(
    fallback.map((m) => m.id),
    originalIds,
  );
  assert.notEqual(fallback, matches);
  assert.deepEqual(
    matches.map((m) => m.id),
    originalIds,
  );
});

test('R949: updateMatchInList enforces single-pick-per-season Match of the Season semantics without disturbing other seasons', () => {
  const prevSeasonPin = makeMatch({
    id: 'm-2526-pin',
    date: '15/05/2026',
    opponent: 'Chelsea',
    isMatchOfTheSeason: true,
  });
  const currentSeasonPinA = makeMatch({
    id: 'm-2627-a',
    date: '10/10/2026',
    opponent: 'Arsenal',
    isMatchOfTheSeason: true,
  });
  const currentSeasonMatchB = makeMatch({
    id: 'm-2627-b',
    date: '16/05/2027',
    opponent: 'Liverpool',
  });

  const list = [prevSeasonPin, currentSeasonPinA, currentSeasonMatchB];

  // Pinning a second match in 2026/27 clears the earlier 2026/27 pin but preserves 2025/26 pin
  const repinned = updateMatchInList(list, {
    ...currentSeasonMatchB,
    isMatchOfTheSeason: true,
  });
  assert.equal(repinned[0].isMatchOfTheSeason, true);
  assert.equal(repinned[1].isMatchOfTheSeason, undefined);
  assert.equal(Object.hasOwn(repinned[1], 'isMatchOfTheSeason'), false);
  assert.equal(repinned[2].isMatchOfTheSeason, true);

  // Unpinning removes the pin cleanly without touching other seasons
  const { isMatchOfTheSeason: _removed, ...unpinnedMatchB } = repinned[2];
  const afterUnpin = updateMatchInList(repinned, unpinnedMatchB);
  assert.equal(afterUnpin[0].isMatchOfTheSeason, true);
  assert.equal(afterUnpin[1].isMatchOfTheSeason, undefined);
  assert.equal(afterUnpin[2].isMatchOfTheSeason, undefined);
});

test('R949: normalizeOpponentName and findRematchMemoryMatches handle diacritics, punctuation, date cutoffs, blank notes, and newest-first order', () => {
  assert.equal(normalizeOpponentName('Atlético Madrid'), 'atletico madrid');
  assert.equal(normalizeOpponentName('  St. Pauli / FC  '), 'st pauli fc');
  assert.equal(normalizeOpponentName(null), '');

  const matches: MatchLogEntry[] = [
    makeMatch({
      id: 'old-note',
      eventNumber: 2,
      date: '12/09/2026',
      opponent: 'Atletico-Madrid',
      venue: 'A',
      result: 'L',
      score: '0 - 2',
      managerNote: 'Their wide overload punished our high RB.',
    }),
    makeMatch({
      id: 'blank-note',
      eventNumber: 5,
      date: '20/11/2026',
      opponent: 'Atlético Madrid',
      venue: 'H',
      result: 'D',
      score: '1 - 1',
      managerNote: '   \n\t  ',
    }),
    makeMatch({
      id: 'latest-prior-note',
      eventNumber: 9,
      date: '14/02/2027',
      opponent: 'ATLÉTICO MADRID',
      venue: 'H',
      result: 'W',
      score: '2 - 1',
      managerNote: 'Inverted FB neutralized their left winger.',
    }),
    makeMatch({
      id: 'same-day-fixture',
      eventNumber: 12,
      date: '10/04/2027',
      opponent: 'Atlético Madrid',
      venue: 'A',
      result: 'W',
      score: '3 - 0',
      managerNote: 'Should be excluded because date equals upcoming date.',
    }),
    makeMatch({
      id: 'future-fixture',
      eventNumber: 15,
      date: '24/04/2027',
      opponent: 'Atlético Madrid',
      venue: 'H',
      result: 'W',
      score: '1 - 0',
      managerNote: 'Should be excluded because date is after upcoming date.',
    }),
    makeMatch({
      id: 'other-opponent',
      eventNumber: 10,
      date: '01/03/2027',
      opponent: 'Real Madrid',
      venue: 'H',
      result: 'W',
      score: '2 - 0',
      managerNote: 'Unrelated opponent note.',
    }),
  ];

  const found = findRematchMemoryMatches(matches, 'Atlético Madrid', '2027-04-10');
  assert.deepEqual(
    found.map((m) => m.id),
    ['latest-prior-note', 'old-note'],
  );

  assert.deepEqual(findRematchMemoryMatches(matches, '', '2027-04-10'), []);
  assert.deepEqual(findRematchMemoryMatches([], 'Atlético Madrid', '2027-04-10'), []);
});
