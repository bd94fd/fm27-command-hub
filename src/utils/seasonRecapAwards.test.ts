import assert from 'node:assert/strict';
import test from 'node:test';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { DecodedLoanedOutPlayer } from '../types/fmSave';
import {
  buildSeasonRecapPrompt,
  buildSeasonRecapReport,
  classifySeasonPositionGroup,
  enrichSeasonRecapForExport,
  formatSeasonRecapForAnalyst,
  mapScoreToSeasonGrade,
} from './seasonRecapAwards.ts';

let nextMatchId = 0;
let nextPlayerId = 0;

function mkMatch(overrides: Partial<MatchLogEntry> = {}): MatchLogEntry {
  return {
    id: `m-${++nextMatchId}`,
    eventNumber: 1,
    date: '2026-10-04',
    competition: 'Eerste Nationale VV',
    opponent: 'KFC Dessel Sport',
    venue: 'H',
    result: 'W',
    score: '3-0',
    xGFor: 2.1,
    xGAgainst: 0.45,
    possession: 56,
    shotsFor: '15 (7)',
    shotsAgainst: '6 (1)',
    cccFor: 3,
    cccAgainst: 0,
    passCompletion: 84,
    goalTimeline: '',
    potm: 'Star Striker',
    defensiveWatchpoints: '',
    tacticalAudit: '',
    ...overrides,
  };
}

function mkPlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: `p-${++nextPlayerId}`,
    number: 9,
    name: 'Test Player',
    position: 'STC',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    wagePw: 400,
    expires: '2028-06-30',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.2,
    apps: '10',
    minutes: 850,
    goals: 5,
    assists: 2,
    xG: 3.2,
    xGPer90: 0.34,
    xA: 1.5,
    xAPer90: 0.16,
    drbPer90: 1.4,
    prPassesPer90: 3.0,
    hdrPct: 55,
    intPer90: 0.8,
    tckPct: 70,
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 12,
      determination: 14,
      passing: 12,
      finishing: 14,
      tackling: 10,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 14,
    },
    ipRole: 'Poacher',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

test('buildSeasonRecapReport computes competitive-only record, all 6 awards, and Analyst/prompt formatters', () => {
  const matches: MatchLogEntry[] = [
    mkMatch({ competition: 'Friendly', result: 'W', score: '8-0', opponent: 'Amateur XI' }),
    mkMatch({ result: 'W', score: '4-0', venue: 'A', opponent: 'KVK Tienen' }),
    mkMatch({ result: 'D', score: '1-1', opponent: 'RAEC Mons' }),
    mkMatch({ result: 'L', score: '0-2', opponent: 'KSC Lokeren' }),
  ];

  const players: PlayerRecord[] = [
    mkPlayer({
      id: 'p1',
      name: 'Star Striker',
      position: 'STC',
      age: 25,
      rating: 7.45,
      goals: 11,
      xG: 7.5,
      wagePw: 1200,
    }),
    mkPlayer({
      id: 'p2',
      name: 'Wonderkid CM',
      position: 'MC',
      age: 19,
      rating: 7.3,
      goals: 3,
      xG: 2.0,
      wagePw: 180,
      potential: 4.5,
    }),
    mkPlayer({
      id: 'p3',
      name: 'Quiet Sub',
      position: 'DC',
      age: 28,
      rating: 6.5,
      minutes: 45,
      goals: 0,
      xG: 0,
      wagePw: 300,
    }),
  ];

  const report = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players,
    matches,
    leagueStanding: {
      competitionName: 'Eerste Nationale VV',
      position: 3,
      played: 12,
      points: 24,
      goalDiff: 9,
    },
    bankBalance: 250000,
    runwayLabel: 'Runway: Stable',
  });

  assert.equal(report.hasData, true);
  assert.equal(report.record.played, 3); // Friendly excluded
  assert.equal(report.record.wins, 1);
  assert.equal(report.record.draws, 1);
  assert.equal(report.record.losses, 1);
  assert.equal(report.record.cleanSheets, 1);
  assert.equal(report.awards.length, 6);

  assert.equal(report.awards.find((a) => a.id === 'pots')?.winnerName, 'Star Striker');
  assert.equal(report.awards.find((a) => a.id === 'ypots')?.winnerName, 'Wonderkid CM');
  assert.equal(report.awards.find((a) => a.id === 'top_scorer')?.winnerName, 'Star Striker');
  assert.equal(report.awards.find((a) => a.id === 'clinical')?.winnerName, 'Star Striker');
  assert.equal(report.awards.find((a) => a.id === 'best_value')?.winnerName, 'Wonderkid CM');
  assert.match(
    report.awards.find((a) => a.id === 'biggest_win')?.winnerName ?? '',
    /4-0 vs KVK Tienen/,
  );

  const analystText = formatSeasonRecapForAnalyst(report);
  assert.match(analystText, /SEASON RECAP & AWARDS/);
  assert.match(analystText, /Star Striker \(STC\)/);
  assert.match(analystText, /Wonderkid CM \(MC\)/);

  const prompt = buildSeasonRecapPrompt(report);
  assert.match(prompt, /magazine-style FM27 Season Review for KVV Zelzate/);
});

test('buildSeasonRecapReport returns clean empty state when no competitive matches or stats exist', () => {
  const empty = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '--',
    players: [],
    matches: [],
  });
  assert.equal(empty.hasData, false);
  assert.equal(empty.awards.length, 0);
  assert.match(formatSeasonRecapForAnalyst(empty), /No competitive matches logged yet/);
});

test('R332: buildSeasonRecapReport handles statement result matches with undefined xGFor and xGAgainst without throwing', () => {
  const matchWithoutXg = mkMatch({
    result: 'W',
    score: '3-0',
    opponent: 'KVK Tienen',
  }) as unknown as Record<string, unknown>;
  delete matchWithoutXg.xGFor;
  delete matchWithoutXg.xGAgainst;

  const report = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '15/10/2026',
    players: [mkPlayer()],
    matches: [matchWithoutXg as unknown as MatchLogEntry],
  });

  const biggestWin = report.awards.find((a) => a.id === 'biggest_win');
  assert.ok(biggestWin);
  assert.equal(biggestWin.rationale, 'Largest competitive winning margin of the campaign.');
});

test('R548: buildSeasonRecapReport breaks equal-margin biggestWin ties by preferring away wins and higher goalsFor', () => {
  const awayBeatsHome = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [],
    matches: [
      mkMatch({ id: 'h-3-0', opponent: 'Home Rival', venue: 'H', result: 'W', score: '3-0' }),
      mkMatch({ id: 'a-3-0', opponent: 'Away Rival', venue: 'A', result: 'W', score: '3-0' }),
    ],
  });
  const awayAward = awayBeatsHome.awards.find((a) => a.id === 'biggest_win');
  assert.ok(awayAward);
  assert.equal(awayAward.winnerName, '3-0 vs Away Rival (A)');

  // R968: With preferAwayWinOnMarginTie enabled, away venue strictly outranks higher goalsFor
  // on equal margin regardless of input order; higher goalsFor breaks ties within the same venue rank.
  const awayBeatsHigherHomeGoals = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [],
    matches: [
      mkMatch({ id: 'a-3-0', opponent: 'Away Rival', venue: 'A', result: 'W', score: '3-0' }),
      mkMatch({ id: 'h-4-1', opponent: 'GoalFest FC', venue: 'H', result: 'W', score: '4-1' }),
    ],
  });
  const awayOverHomeAward = awayBeatsHigherHomeGoals.awards.find((a) => a.id === 'biggest_win');
  assert.ok(awayOverHomeAward);
  assert.equal(awayOverHomeAward.winnerName, '3-0 vs Away Rival (A)');

  const higherAwayGoalsWins = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [],
    matches: [
      mkMatch({ id: 'a-3-0', opponent: 'Away Rival', venue: 'A', result: 'W', score: '3-0' }),
      mkMatch({ id: 'a-4-1', opponent: 'GoalFest Away', venue: 'A', result: 'W', score: '4-1' }),
    ],
  });
  const goalsAward = higherAwayGoalsWins.awards.find((a) => a.id === 'biggest_win');
  assert.ok(goalsAward);
  assert.equal(goalsAward.winnerName, '4-1 vs GoalFest Away (A)');
});

test('R560: buildSeasonRecapReport excludes trialists from all five player awards while keeping incoming loans eligible', () => {
  const trialist = mkPlayer({
    id: 'trial-star',
    name: 'Trialist Wonderkid',
    position: 'ST (C)',
    age: 19,
    minutes: 900,
    rating: 8.5,
    goals: 25,
    xG: 8.0,
    assists: 10,
    wagePw: 100,
    onTrial: true,
  });
  const loanee = mkPlayer({
    id: 'loan-star',
    name: 'Incoming Loanee',
    position: 'AM (C)',
    age: 20,
    minutes: 600,
    rating: 7.45,
    goals: 9,
    xG: 5.5,
    assists: 6,
    wagePw: 400,
    onLoan: true,
  });
  const permanent = mkPlayer({
    id: 'perm-1',
    name: 'Club Midfielder',
    position: 'M (C)',
    age: 26,
    minutes: 800,
    rating: 7.2,
    goals: 4,
    xG: 3.8,
    assists: 5,
    wagePw: 500,
  });

  const report = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-05-15',
    players: [trialist, loanee, permanent],
    matches: [
      mkMatch({ id: 'm1', result: 'W', score: '2-0' }),
      mkMatch({ id: 'm2', result: 'W', score: '3-1' }),
    ],
  });

  const playerAwardIds = ['pots', 'ypots', 'top_scorer', 'clinical', 'best_value'] as const;
  for (const awardId of playerAwardIds) {
    const award = report.awards.find((a) => a.id === awardId);
    assert.ok(award, `Expected ${awardId} award to be present for active club players`);
    assert.notEqual(award.playerId, 'trial-star', `Trialist must never win ${awardId}`);
    assert.equal(
      award.playerId,
      'loan-star',
      `Incoming loanee should remain eligible for ${awardId}`,
    );
  }
});

test('R614: buildSeasonRecapReport scopes competitive record and biggest win to the active season derived from saveDate', () => {
  const matches: MatchLogEntry[] = [
    mkMatch({
      id: 'prev-season',
      date: '2026-03-14', // 2025/26 season
      competition: 'Eerste Nationale VV',
      opponent: 'Previous Season Rival',
      result: 'W',
      score: '6-0',
    }),
    mkMatch({
      id: 'curr-season',
      date: '2026-10-18', // 2026/27 season
      competition: 'Eerste Nationale VV',
      opponent: 'Current Season Rival',
      result: 'W',
      score: '2-0',
    }),
  ];
  const originalIds = matches.map((m) => m.id);

  const scoped = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20', // 2026/27 season
    players: [mkPlayer()],
    matches,
  });

  assert.equal(scoped.record.played, 1);
  assert.equal(scoped.record.wins, 1);
  assert.equal(scoped.record.goalsFor, 2);
  assert.match(
    scoped.awards.find((a) => a.id === 'biggest_win')?.winnerName ?? '',
    /2-0 vs Current Season Rival/,
  );
  assert.deepEqual(
    matches.map((m) => m.id),
    originalIds,
  );

  // Unparseable saveDate falls back to all competitive matches
  const fallback = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '--',
    players: [mkPlayer()],
    matches,
  });
  assert.equal(fallback.record.played, 2);
});

test('R659: buildSeasonRecapReport scores and formats Best Wage Value using club weekly wage share including zero-cost loans', () => {
  const matches = [mkMatch({ result: 'W', score: '2-0' })];
  const partialLoanee = mkPlayer({
    id: 'loan-value',
    name: 'Value Loanee',
    age: 23,
    rating: 7.4,
    minutes: 600,
    wagePw: 50_000,
    onLoan: true,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 101,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 7,
      parentWagePw: 50_000,
      borrowerWagePw: 2_000,
      wageSharePct: 4,
    },
  });
  const permanent = mkPlayer({
    id: 'perm-mid',
    name: 'Permanent Mid',
    age: 26,
    rating: 6.9,
    minutes: 600,
    wagePw: 5_000,
  });

  const report = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [partialLoanee, permanent],
    matches,
    currencySymbol: '£',
  });

  const bestValue = report.awards.find((a) => a.id === 'best_value');
  assert.ok(bestValue);
  assert.equal(bestValue.winnerName, 'Value Loanee');
  assert.match(bestValue.statHighlight, /£2\.00K\/wk/);
  assert.match(bestValue.rationale, /£2\.00K\/wk/);
  assert.doesNotMatch(bestValue.statHighlight, /50/);

  const zeroCostLoanee = mkPlayer({
    id: 'loan-free',
    name: 'Zero Cost Loanee',
    age: 22,
    rating: 7.3,
    minutes: 500,
    wagePw: 40_000,
    onLoan: true,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 101,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 7,
      parentWagePw: 40_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
  });
  const zeroReport = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [zeroCostLoanee, permanent],
    matches,
    currencySymbol: '£',
  });
  const zeroBestValue = zeroReport.awards.find((a) => a.id === 'best_value');
  assert.ok(zeroBestValue);
  assert.equal(zeroBestValue.winnerName, 'Zero Cost Loanee');
  assert.match(zeroBestValue.statHighlight, /£0\/wk/);
  assert.match(zeroBestValue.rationale, /£0\/wk/);
});

test('R659: buildSeasonRecapReport excludes NaN, null, 0, and negative ages from ypots and never outputs nully', () => {
  const matches = [mkMatch({ result: 'W', score: '2-0' })];
  const invalidAgePlayers: PlayerRecord[] = [
    mkPlayer({ id: 'age-null', name: 'Null Age', age: null as unknown as number, rating: 8.2 }),
    mkPlayer({ id: 'age-nan', name: 'NaN Age', age: Number.NaN, rating: 8.1 }),
    mkPlayer({ id: 'age-zero', name: 'Zero Age', age: 0, rating: 8.0 }),
    mkPlayer({ id: 'age-neg', name: 'Negative Age', age: -5, rating: 7.9 }),
  ];

  const noValidYouth = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: invalidAgePlayers,
    matches,
  });
  assert.equal(
    noValidYouth.awards.find((a) => a.id === 'ypots'),
    undefined,
  );

  const validU21 = mkPlayer({ id: 'u21-real', name: 'Real U21', age: 20, rating: 7.15 });
  const withValidYouth = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [...invalidAgePlayers, validU21],
    matches,
  });
  const ypots = withValidYouth.awards.find((a) => a.id === 'ypots');
  assert.ok(ypots);
  assert.equal(ypots.winnerName, 'Real U21');
  assert.equal(ypots.statHighlight, '20y · 7.15 avg');
  assert.doesNotMatch(ypots.statHighlight, /nully/);
});

test('R767: deterministic 0-100 S-F grading, edge cases (low mins, missing ratings, zero loanees), and strict loan separation', () => {
  // Deterministic S-F thresholds
  assert.equal(mapScoreToSeasonGrade(105), 'S');
  assert.equal(mapScoreToSeasonGrade(88), 'S');
  assert.equal(mapScoreToSeasonGrade(80), 'A');
  assert.equal(mapScoreToSeasonGrade(70), 'B');
  assert.equal(mapScoreToSeasonGrade(58), 'C');
  assert.equal(mapScoreToSeasonGrade(45), 'D');
  assert.equal(mapScoreToSeasonGrade(30), 'F');
  assert.equal(mapScoreToSeasonGrade(-10), 'F');

  // Position group classification
  assert.equal(classifySeasonPositionGroup('GK'), 'GK');
  assert.equal(classifySeasonPositionGroup('D (C)'), 'DEF');
  assert.equal(classifySeasonPositionGroup('DM, M (C)'), 'MID');
  assert.equal(classifySeasonPositionGroup('ST (C)'), 'FWD');
  assert.equal(classifySeasonPositionGroup(''), 'MID');
  assert.equal(classifySeasonPositionGroup('DC, ST (C)'), 'DEF');
  assert.equal(classifySeasonPositionGroup('WBR, M (R)'), 'DEF');
  assert.equal(classifySeasonPositionGroup('WBL, M (L)'), 'DEF');
  assert.equal(classifySeasonPositionGroup('ST (C), D (C)'), 'FWD');
  assert.equal(classifySeasonPositionGroup('D/WB (R), M (R)'), 'DEF');
  assert.equal(classifySeasonPositionGroup('DC; ST (C)'), 'DEF');
  assert.equal(classifySeasonPositionGroup('--'), 'MID');

  const squad: PlayerRecord[] = [
    mkPlayer({
      id: 'p-star',
      uid: 1,
      name: 'Jamie Tartt',
      position: 'ST (C)',
      rating: 7.55,
      minutes: 3100,
      goals: 24,
      assists: 9,
      xG: 18.0,
      ability: 4.5,
    }),
    mkPlayer({
      id: 'p-cameo',
      uid: 2,
      name: 'Cameo Sub',
      position: 'AM (L)',
      rating: 7.5,
      minutes: 35,
      goals: 0,
      assists: 0,
      xG: 0,
      ability: 2.5,
    }),
    mkPlayer({
      id: 'p-unrated',
      uid: 3,
      name: 'Unrated Reserve',
      position: 'D (C)',
      rating: null,
      minutes: 0,
      goals: 0,
      assists: 0,
      xG: 0,
      ability: 2.0,
    }),
    mkPlayer({
      id: 'p-unrated-played',
      uid: 4,
      name: 'Unrated Regular',
      position: 'GK',
      rating: null,
      minutes: 900,
      goals: 0,
      assists: 0,
      xG: 0,
      ability: 3.0,
    }),
    mkPlayer({
      id: 'p-trial',
      uid: 5,
      name: 'Trialist Ignored',
      position: 'ST (C)',
      rating: 8.5,
      minutes: 1500,
      goals: 20,
      onTrial: true,
    }),
  ];

  const loansOut: DecodedLoanedOutPlayer[] = [
    {
      uid: 901,
      name: 'Moe Bumbercatch',
      position: 'M (C)',
      primaryPosition: 'CM',
      age: 20,
      abilityStars: 3.5,
      potentialStars: 4.5,
      loanClub: 'Watford',
      loanClubUid: 55,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 1,
      parentContractEnd: '30/06/2029',
      parentContractMonthsLeft: 25,
      parentWagePw: 5000,
      borrowerWagePw: 5000,
      wageSharePct: 100,
      apps: '28 (3)',
      minutes: 2450,
      rating: 7.42,
      goals: 7,
      assists: 9,
    },
    {
      uid: 902,
      name: 'Unused Loanee',
      position: 'D (R)',
      age: 19,
      abilityStars: 2.0,
      potentialStars: 3.5,
      loanClub: 'Salford City',
      loanClubUid: 56,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 1,
      parentContractEnd: '30/06/2028',
      parentContractMonthsLeft: 13,
      parentWagePw: 1200,
      borrowerWagePw: 600,
      wageSharePct: 50,
      apps: '0',
      minutes: 0,
      rating: null,
      goals: 0,
      assists: 0,
    },
  ];

  const report = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'AFC Richmond',
    saveDate: '2027-05-24',
    players: squad,
    matches: [mkMatch({ result: 'W', score: '3-0' })],
    loansOut,
  });

  const grades = report.squadGrades ?? [];
  const loanees = report.loanedOutGrades ?? [];
  assert.equal(grades.length, 4, 'trialists must be excluded from squad grades');
  assert.equal(loanees.length, 2);

  // Every score strictly 0-100, deterministic grade, zero raw CA/PA
  for (const p of [...grades, ...loanees]) {
    assert.ok(p.score >= 0 && p.score <= 100, `score out of bounds: ${p.score}`);
    assert.equal(p.grade, mapScoreToSeasonGrade(p.score));
    assert.ok(p.rationale.length > 0);
    assert.ok(!/\bCA\b|\bPA\b/.test(p.rationale), 'rationale must contain zero raw CA/PA');
  }

  // Star starter outscores 35-minute cameo despite similar avg rating
  const star = grades.find((g) => g.id === 'p-star');
  const cameo = grades.find((g) => g.id === 'p-cameo');
  const unrated = grades.find((g) => g.id === 'p-unrated');
  assert.ok(star && cameo && unrated);
  assert.equal(star.grade, 'S');
  assert.ok(star.score > cameo.score + 15, 'low minutes must dampen cameo rating');
  assert.ok(unrated.score <= 52, 'unrated unused player should not receive high grade');

  // Strict loan separation: loaned-out players never appear in active squadGrades or active awards
  assert.ok(grades.every((g) => g.name !== 'Moe Bumbercatch'));
  assert.ok(report.awards.every((a) => a.winnerName !== 'Moe Bumbercatch'));

  // Analyst & prompt summaries include squad grades and loaned-out performers
  const analystText = formatSeasonRecapForAnalyst(report);
  assert.match(analystText, /SQUAD GRADES \(4 players/);
  assert.match(analystText, /LOANED-OUT PERFORMERS \(2\): Moe Bumbercatch/);
  assert.ok(!/\bCA\s*[:=]|\bPA\s*[:=]/i.test(analystText));

  const prompt = buildSeasonRecapPrompt(report);
  assert.match(prompt, /Top Graded Squad Players \(4 total\): Jamie Tartt/);
  assert.match(prompt, /Loaned-Out Standout \(2 away\): Moe Bumbercatch at Watford/);

  // Zero loanees handled cleanly
  const noLoansReport = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'AFC Richmond',
    saveDate: '2027-05-24',
    players: squad,
    matches: [mkMatch({ result: 'W', score: '2-0' })],
    loansOut: [],
  });
  assert.deepEqual(noLoansReport.loanedOutGrades, []);
  assert.doesNotMatch(formatSeasonRecapForAnalyst(noLoansReport), /LOANED-OUT PERFORMERS/);
});

test('R791: buildSeasonRecapReport caches by players/matches references, invalidates on scalar/optional input changes, and preserves parity with includeDetailedGrades: false', () => {
  const players: PlayerRecord[] = [
    mkPlayer({ id: 'p1', uid: 101, name: 'Keeper One', position: 'GK', rating: 7.1, minutes: 900 }),
    mkPlayer({
      id: 'p2',
      uid: 102,
      name: 'Star Forward',
      position: 'STC',
      age: 20,
      rating: 7.45,
      minutes: 900,
      goals: 10,
      xG: 6.5,
      wagePw: 300,
    }),
  ];
  const matches: MatchLogEntry[] = [
    mkMatch({ result: 'W', score: '3-0', opponent: 'Rival FC' }),
    mkMatch({ result: 'D', score: '1-1', opponent: 'Town FC' }),
  ];
  const loansOut: DecodedLoanedOutPlayer[] = [
    {
      uid: 901,
      name: 'Loan Star',
      age: 19,
      position: 'MC',
      primaryPosition: 'MC',
      loanClub: 'Watford',
      loanClubUid: 55,
      loanStart: '01/07/2026',
      loanEnd: '2027-05-31',
      loanMonthsLeft: 4,
      parentContractEnd: '30/06/2029',
      parentContractMonthsLeft: 25,
      parentWagePw: 2000,
      borrowerWagePw: 1500,
      wageSharePct: 75,
      apps: '12',
      minutes: 960,
      goals: 2,
      assists: 4,
      rating: 7.15,
      abilityStars: 3.0,
      potentialStars: 4.5,
    },
  ];
  const baseInput = {
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players,
    matches,
    loansOut,
    leagueStanding: {
      competitionName: 'Eerste Nationale VV',
      position: 2,
      played: 20,
      points: 44,
      goalDiff: 18,
    },
    bankBalance: 500_000,
    runwayLabel: 'Runway: Stable',
    tacticFormation: '4-3-3 DM Wide',
    currencySymbol: '£' as const,
  };

  // Same array references + equivalent inputs hit WeakMap cache and return identical reference
  const fullA = buildSeasonRecapReport(baseInput);
  const fullB = buildSeasonRecapReport({
    ...baseInput,
    leagueStanding: { ...baseInput.leagueStanding },
  });
  assert.strictEqual(fullA, fullB, 'Expected WeakMap cache hit for matching inputs');

  // Scalar or optional input changes invalidate cache cleanly
  assert.notStrictEqual(fullA, buildSeasonRecapReport({ ...baseInput, clubName: 'Ajax' }));
  assert.notStrictEqual(fullA, buildSeasonRecapReport({ ...baseInput, saveDate: '2027-04-01' }));
  assert.notStrictEqual(fullA, buildSeasonRecapReport({ ...baseInput, bankBalance: 600_000 }));
  assert.notStrictEqual(
    fullA,
    buildSeasonRecapReport({ ...baseInput, runwayLabel: 'Runway: Watch' }),
  );
  assert.notStrictEqual(
    fullA,
    buildSeasonRecapReport({ ...baseInput, tacticFormation: '4-2-3-1 Wide' }),
  );
  assert.notStrictEqual(fullA, buildSeasonRecapReport({ ...baseInput, currencySymbol: '€' }));
  assert.notStrictEqual(fullA, buildSeasonRecapReport({ ...baseInput, loansOut: [...loansOut] }));
  assert.notStrictEqual(
    fullA,
    buildSeasonRecapReport({
      ...baseInput,
      leagueStanding: { ...baseInput.leagueStanding, points: 47 },
    }),
  );
  assert.notStrictEqual(fullA, buildSeasonRecapReport({ ...baseInput, players: [...players] }));
  assert.notStrictEqual(fullA, buildSeasonRecapReport({ ...baseInput, matches: [...matches] }));

  // Lightweight mode skips Best XI & squad/loan grading while keeping record, headline, awards, and hasData identical
  const lightA = buildSeasonRecapReport({ ...baseInput, includeDetailedGrades: false });
  const lightB = buildSeasonRecapReport({ ...baseInput, includeDetailedGrades: false });
  assert.strictEqual(lightA, lightB, 'Expected WeakMap cache hit for lightweight mode');
  assert.notStrictEqual(fullA, lightA);

  assert.equal(lightA.bestXi, null);
  assert.equal(lightA.formationComparison, null);
  assert.deepEqual(lightA.squadGrades, []);
  assert.deepEqual(lightA.loanedOutGrades, []);
  assert.equal(lightA.hasData, fullA.hasData);
  assert.deepEqual(lightA.record, fullA.record);
  assert.equal(lightA.headline, fullA.headline);
  assert.equal(lightA.leagueLine, fullA.leagueLine);
  assert.equal(lightA.financeLine, fullA.financeLine);
  assert.deepEqual(lightA.awards, fullA.awards);

  // hasData parity edge cases with 0 matches: active players only, loansOut only, and empty
  const activeOnlyFull = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players: [mkPlayer({ id: 'p-only', minutes: 0, rating: null, goals: 0 })],
    matches: [],
  });
  const activeOnlyLight = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players: [mkPlayer({ id: 'p-only', minutes: 0, rating: null, goals: 0 })],
    matches: [],
    includeDetailedGrades: false,
  });
  assert.equal(activeOnlyLight.hasData, true);
  assert.equal(activeOnlyLight.hasData, activeOnlyFull.hasData);

  const loansOnlyFull = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players: [],
    matches: [],
    loansOut,
  });
  const loansOnlyLight = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players: [],
    matches: [],
    loansOut,
    includeDetailedGrades: false,
  });
  assert.equal(loansOnlyLight.hasData, true);
  assert.equal(loansOnlyLight.hasData, loansOnlyFull.hasData);

  const emptyLight = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players: [],
    matches: [],
    loansOut: [],
    includeDetailedGrades: false,
  });
  assert.equal(emptyLight.hasData, false);
});

test('R806: buildSeasonRecapReport guards Fast Sync zero-stat squads/loanees, sets statsPending, updates headline/analyst/prompt, and invalidates cache', () => {
  const zeroSquad = [
    mkPlayer({
      id: 'z1',
      uid: 101,
      name: 'Zero Starter',
      minutes: 0,
      rating: null,
      goals: 0,
      assists: 0,
    }),
    mkPlayer({ id: 'z2', uid: 102, name: 'Zero Sub', minutes: 0, rating: 0, goals: 0, assists: 0 }),
  ];
  const zeroLoans: DecodedLoanedOutPlayer[] = [
    {
      uid: 901,
      name: 'Zero Loanee',
      position: 'MC',
      primaryPosition: 'CM',
      age: 19,
      abilityStars: 2.5,
      potentialStars: 4.0,
      loanClub: 'Lierse',
      loanClubUid: 55,
      loanStart: '01/07/2026',
      loanEnd: '30/06/2027',
      loanMonthsLeft: 6,
      parentContractEnd: '30/06/2029',
      parentContractMonthsLeft: 30,
      parentWagePw: 500,
      borrowerWagePw: 500,
      wageSharePct: 100,
      apps: '0',
      minutes: 0,
      rating: null,
      goals: 0,
      assists: 0,
    },
  ];

  const fastReport = buildSeasonRecapReport({
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players: zeroSquad,
    matches: [],
    loansOut: zeroLoans,
    isFastSync: true,
  });

  assert.equal(fastReport.statsPending, true);
  assert.equal(fastReport.squadGrades?.length, 0);
  assert.equal(fastReport.loanedOutGrades?.length, 0);
  assert.equal(fastReport.awards.length, 0);
  assert.match(fastReport.headline, /Fast Sync loaded/i);
  assert.doesNotMatch(fastReport.headline, /0W-0D-0L across 0 matches/);

  const analystCtx = formatSeasonRecapForAnalyst(fastReport);
  assert.match(analystCtx, /SEASON STATS PENDING \(Fast Sync\)/i);
  const prompt = buildSeasonRecapPrompt(fastReport);
  assert.match(prompt, /Fast Sync/i);

  // Cache must separate isFastSync: true vs false for identical player/match refs
  const fullPreseason = buildSeasonRecapReport({
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players: zeroSquad,
    matches: [],
    loansOut: zeroLoans,
    isFastSync: false,
  });
  assert.notStrictEqual(fastReport, fullPreseason);
  assert.equal(fullPreseason.statsPending, false);
  assert.equal(fullPreseason.squadGrades?.length, 2);
  assert.equal(fullPreseason.loanedOutGrades?.length, 1);
  assert.match(fullPreseason.headline, /0W-0D-0L competitive record across 0 matches/);
});

test('R806: buildSeasonRecapReport maps currencySymbol to pound, euro, dollar, or neutral wording in best_value rationale', () => {
  const players = [
    mkPlayer({ id: 'val-1', name: 'Bargain Mid', minutes: 900, rating: 7.4, wagePw: 1000 }),
  ];
  const matches = [mkMatch({ result: 'W', score: '2-0' })];

  const gbp = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players,
    matches,
    currencySymbol: '£',
  });
  assert.match(gbp.awards.find((a) => a.id === 'best_value')?.rationale ?? '', /per pound/);

  const eur = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players,
    matches,
    currencySymbol: '€',
  });
  assert.match(eur.awards.find((a) => a.id === 'best_value')?.rationale ?? '', /per euro/);
  assert.doesNotMatch(eur.awards.find((a) => a.id === 'best_value')?.rationale ?? '', /per pound/);

  const usd = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players,
    matches,
    currencySymbol: '$',
  });
  assert.match(usd.awards.find((a) => a.id === 'best_value')?.rationale ?? '', /per dollar/);

  const unknown = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-10',
    players,
    matches,
    currencySymbol: '¥' as unknown as '£',
  });
  assert.match(
    unknown.awards.find((a) => a.id === 'best_value')?.rationale ?? '',
    /high return on payroll/,
  );
});

test('R833: buildSeasonRecapReport attaches conquestSummary from active-season competitive matches and includes it in Analyst/prompt formatters', () => {
  const matches: MatchLogEntry[] = [
    mkMatch({
      id: 'prev-1',
      date: '2026-03-14', // previous 2025/26 season -> excluded
      opponent: 'Old Season FC',
      venue: 'A',
      result: 'W',
      score: '3-0',
    }),
    mkMatch({
      id: 'fr-1',
      date: '2026-07-20',
      competition: 'Club Friendly', // friendly -> excluded
      opponent: 'Friendly XI',
      venue: 'A',
      result: 'W',
      score: '5-0',
    }),
    mkMatch({
      id: 'c-1',
      date: '2026-08-10',
      opponent: 'KVK Tienen',
      venue: 'A',
      result: 'W',
      score: '2-0',
    }),
    mkMatch({
      id: 'c-2',
      date: '2026-08-17',
      opponent: 'Club NXT',
      venue: 'H',
      result: 'L',
      score: '0-2',
    }),
    mkMatch({
      id: 'c-3',
      date: '2026-08-24',
      opponent: 'Club NXT',
      venue: 'A',
      result: 'D',
      score: '1-1',
    }),
  ];

  const report = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [mkPlayer()],
    matches,
  });

  assert.ok(report.conquestSummary);
  assert.equal(report.conquestSummary.totalMatches, 3);
  assert.equal(report.conquestSummary.totalOpponents, 2);
  assert.equal(report.conquestSummary.beatenCount, 1);
  assert.equal(report.conquestSummary.awayConqueredCount, 1);
  assert.equal(report.conquestSummary.nemesis?.opponent, 'Club NXT');
  assert.equal(report.conquestSummary.longestUnbeatenStreak, 1);
  assert.equal(report.conquestSummary.longestWinlessStreak, 2);

  const analystText = formatSeasonRecapForAnalyst(report);
  assert.match(
    analystText,
    /OPPONENT CONQUEST & NEMESIS: 1\/2 clubs beaten, 1 away grounds conquered, Current Nemesis: Club NXT \(0W-1D-1L, 2 meetings\), Streaks: 1 unbeaten \/ 2 winless\./,
  );

  const promptText = buildSeasonRecapPrompt(report);
  assert.match(
    promptText,
    /Opponent Conquest & Nemesis: 1\/2 clubs beaten, 1 away grounds conquered, Current Nemesis: Club NXT \(0W-1D-1L, 2 meetings\), Streaks: 1 unbeaten \/ 2 winless\./,
  );

  // Without an active Nemesis -> outputs Current Nemesis: None
  const noNemesisReport = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [mkPlayer()],
    matches: [matches[2]],
  });
  assert.equal(noNemesisReport.conquestSummary?.nemesis, null);
  assert.match(formatSeasonRecapForAnalyst(noNemesisReport), /Current Nemesis: None/);
  assert.match(buildSeasonRecapPrompt(noNemesisReport), /Current Nemesis: None/);

  // Fast Sync / zero competitive matches -> conquestSummary is null and omitted from Analyst/prompt
  const fastSyncReport = buildSeasonRecapReport({
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [mkPlayer({ minutes: 0, rating: null, goals: 0, assists: 0 })],
    matches: [],
    isFastSync: true,
  });
  assert.equal(fastSyncReport.conquestSummary, null);
  assert.doesNotMatch(formatSeasonRecapForAnalyst(fastSyncReport), /OPPONENT CONQUEST/i);
  assert.doesNotMatch(buildSeasonRecapPrompt(fastSyncReport), /Opponent Conquest/i);
});

test('R834: buildSeasonRecapReport defers managerReportCard/dataGraphics off overview and enrichSeasonRecapForExport forwards isFastSync and rawLoaneeCount', async () => {
  const input = {
    clubName: 'KVV Zelzate',
    saveDate: '2026-11-20',
    players: [mkPlayer({ minutes: 0, rating: null, goals: 0, assists: 0 })],
    matches: [],
    loansOut: [
      {
        uid: 901,
        name: 'Loanee One',
        position: 'CM',
        primaryPosition: 'CM',
        age: 20,
        loanClub: 'Westerlo',
        loanClubUid: 55,
        loanStart: '01/07/2026',
        loanEnd: '2027-05-31',
        loanMonthsLeft: 6,
        parentContractEnd: '30/06/2029',
        parentContractMonthsLeft: 31,
        parentWagePw: 2000,
        borrowerWagePw: 1500,
        wageSharePct: 75,
        minutes: 0,
        rating: null,
        apps: '0',
        goals: 0,
        assists: 0,
        abilityStars: 3.0,
        potentialStars: 4.0,
      },
    ],
    bankBalance: 750_000,
    isFastSync: true,
  };
  const baseReport = buildSeasonRecapReport(input);

  assert.equal(baseReport.statsPending, true);
  assert.equal(baseReport.squadGrades?.length, 0);
  assert.equal(baseReport.loanedOutGrades?.length, 0);
  assert.equal(baseReport.managerReportCard, null);
  assert.equal(baseReport.dataGraphics, null);

  const report = await enrichSeasonRecapForExport(baseReport, input);
  assert.ok(report.managerReportCard);
  assert.equal(report.managerReportCard.statsPending, true);
  assert.equal(report.managerReportCard.overallScore, null);
  assert.equal(report.managerReportCard.overallGrade, null);
  const loaneesSubject = report.managerReportCard.subjects.find((s) => s.id === 'loanees');
  assert.ok(loaneesSubject);
  assert.match(loaneesSubject.rationale, /1 loaned-out player detected.*Full Sync/i);
  assert.doesNotMatch(loaneesSubject.rationale, /No club-owned players currently out on loan/i);

  // Calling enrichSeasonRecapForExport on an already-enriched report is a no-op.
  const sameReport = await enrichSeasonRecapForExport(report, input);
  assert.strictEqual(sameReport, report);

  // Calling enrichSeasonRecapForExport when includeDetailedGrades is false skips enrichment.
  const lightReport = buildSeasonRecapReport({ ...input, includeDetailedGrades: false });
  const unenrichedLight = await enrichSeasonRecapForExport(lightReport, {
    ...input,
    includeDetailedGrades: false,
  });
  assert.strictEqual(unenrichedLight, lightReport);
});

test('buildSeasonRecapReport excludes loaned-out players from club awards, Best XI, and squadGrades while keeping loanedOutGrades', () => {
  const loanedOutInPlayers = {
    ...mkPlayer({
      id: 'loaned-out-star',
      uid: 9901,
      name: 'Loaned Out Phenomenon',
      position: 'ST (C)',
      age: 19,
      minutes: 1_400,
      rating: 8.4,
      goals: 24,
      xG: 12.0,
      assists: 9,
      wagePw: 1_000,
      ability: 4.5,
      potential: 5.0,
      onLoan: true,
      loanDetails: {
        parentClub: null,
        parentClubUid: null,
        loanStart: '2026-07-01',
        loanEnd: '2027-06-30',
        loanMonthsLeft: 4,
        parentWagePw: 1_000,
        borrowerWagePw: 900,
        wageSharePct: 90,
      },
    }),
    isLoanedOut: true,
  } as PlayerRecord;

  const loanedOutInferred = mkPlayer({
    id: 'loaned-out-inferred',
    uid: 9902,
    name: 'Loaned Out Defender',
    position: 'DC',
    age: 20,
    minutes: 1_300,
    rating: 8.1,
    goals: 5,
    xG: 1.5,
    assists: 4,
    wagePw: 600,
    ability: 4.0,
    onLoan: true,
    ownerTeamType: 0,
    teamType: 1,
  });

  const activePositions = [
    ['gk', 'GK', 27],
    ['dl', 'DL', 25],
    ['dc1', 'DC', 26],
    ['dc2', 'DC', 24],
    ['dr', 'DR', 23],
    ['dm', 'DM', 25],
    ['mc1', 'MC', 20],
    ['mc2', 'MC', 24],
    ['aml', 'AML', 22],
    ['amr', 'AMR', 23],
    ['st', 'STC', 25],
  ] as const;

  const activeSquad: PlayerRecord[] = activePositions.map(([id, position, age], idx) =>
    mkPlayer({
      id,
      uid: 1000 + idx,
      name: `Active ${id.toUpperCase()}`,
      position,
      age,
      minutes: 1_000,
      rating: id === 'st' ? 7.4 : id === 'mc1' ? 7.25 : 7.0,
      goals: id === 'st' ? 10 : id === 'mc1' ? 4 : 1,
      xG: id === 'st' ? 6.5 : 1.0,
      assists: 3,
      wagePw: id === 'mc1' ? 250 : 900,
      ability: 3.5,
      potential: 4.0,
    }),
  );

  const loansOut: DecodedLoanedOutPlayer[] = [
    {
      uid: 9901,
      name: 'Loaned Out Phenomenon',
      position: 'ST (C)',
      primaryPosition: 'ST',
      age: 19,
      loanClub: 'KV Mechelen',
      loanClubUid: 77,
      loanStart: '01/07/2026',
      loanEnd: '2027-06-30',
      loanMonthsLeft: 4,
      parentContractEnd: '30/06/2029',
      parentContractMonthsLeft: 28,
      parentWagePw: 1_000,
      borrowerWagePw: 900,
      wageSharePct: 90,
      minutes: 1_400,
      rating: 8.4,
      apps: '18',
      goals: 24,
      assists: 9,
      abilityStars: 4.5,
      potentialStars: 5.0,
    },
  ];

  const report = buildSeasonRecapReport({
    isFastSync: false,
    clubName: 'KVV Zelzate',
    saveDate: '2027-03-15',
    players: [loanedOutInPlayers, loanedOutInferred, ...activeSquad],
    matches: [
      mkMatch({ id: 'm1', date: '2026-10-04', result: 'W', score: '3-0' }),
      mkMatch({ id: 'm2', date: '2026-10-18', result: 'W', score: '2-1' }),
    ],
    loansOut,
  });

  const excludedIds = new Set(['loaned-out-star', 'loaned-out-inferred']);
  const excludedUids = new Set([9901, 9902]);

  // 1. Club player awards exclude loaned-out players
  for (const awardId of ['pots', 'ypots', 'top_scorer', 'clinical', 'best_value'] as const) {
    const award = report.awards.find((a) => a.id === awardId);
    assert.ok(award, `Expected ${awardId} award`);
    assert.ok(
      !excludedIds.has(award.playerId ?? ''),
      `Loaned-out player must never win ${awardId}`,
    );
  }
  assert.equal(report.awards.find((a) => a.id === 'pots')?.playerId, 'st');
  assert.equal(report.awards.find((a) => a.id === 'ypots')?.playerId, 'mc1');
  assert.equal(report.awards.find((a) => a.id === 'top_scorer')?.playerId, 'st');
  assert.equal(report.awards.find((a) => a.id === 'clinical')?.playerId, 'st');
  assert.equal(report.awards.find((a) => a.id === 'best_value')?.playerId, 'mc1');

  // 2. Best XI excludes loaned-out players
  assert.ok(report.bestXi);
  assert.equal(report.bestXi.slots.length, 11);
  assert.ok(
    report.bestXi.slots.every((slot) => !excludedUids.has(slot.uid)),
    'Loaned-out player must not enter Best XI',
  );

  // 3. squadGrades excludes loaned-out players (no double-counting)
  assert.ok(report.squadGrades);
  assert.equal(report.squadGrades.length, activeSquad.length);
  assert.ok(report.squadGrades.every((g) => !excludedIds.has(g.id)));

  // 4. loanedOutGrades still includes the loaned-out player
  assert.ok(report.loanedOutGrades);
  assert.equal(report.loanedOutGrades.length, 1);
  assert.equal(report.loanedOutGrades[0].uid, 9901);
  assert.equal(report.loanedOutGrades[0].name, 'Loaned Out Phenomenon');
});

test('R949: buildSeasonRecapReport populates matchOfTheSeason from active-season pinned match and preserves biggest_win fallback', () => {
  const squad = [mkPlayer({ id: 'p1', name: 'Kaoru Mitoma', rating: 7.48, minutes: 1200 })];
  const prevSeasonPinned = mkMatch({
    id: 'm-prev-season',
    date: '15/05/2026',
    competition: 'Premier League',
    opponent: 'Fulham',
    venue: 'H',
    result: 'W',
    score: '5 - 0',
    isMatchOfTheSeason: true,
    managerNote: 'Old season pin should not bleed into 2026/27.',
  });
  const bigWinMatch = mkMatch({
    id: 'm-big-win',
    date: '14/02/2027',
    competition: 'Premier League',
    opponent: 'Newcastle United',
    venue: 'H',
    result: 'W',
    score: '4 - 0',
    xGFor: 3.1,
    xGAgainst: 0.4,
  });
  const cupFinalPinned = mkMatch({
    id: 'm-cup-final',
    date: '16/05/2027',
    competition: 'FA Cup Final',
    opponent: 'Arsenal',
    venue: 'A',
    result: 'W',
    score: '3 - 2',
    wentToExtraTime: true,
    xGFor: 2.41,
    xGAgainst: 1.88,
    isMatchOfTheSeason: true,
    managerNote: '  Switched to 4-2-3-1 at 65m\nand stole the winner.  ',
  });

  // With active-season pinned match
  const pinnedReport = buildSeasonRecapReport({
    clubName: 'Brighton',
    saveDate: '2027-05-24',
    players: squad,
    matches: [prevSeasonPinned, bigWinMatch, cupFinalPinned],
    isFastSync: false,
  });
  assert.ok(pinnedReport.matchOfTheSeason);
  assert.equal(pinnedReport.matchOfTheSeason.matchId, 'm-cup-final');
  assert.equal(pinnedReport.matchOfTheSeason.opponent, 'Arsenal');
  assert.equal(pinnedReport.matchOfTheSeason.score, '3 - 2');
  assert.equal(pinnedReport.matchOfTheSeason.venue, 'A');
  assert.equal(pinnedReport.matchOfTheSeason.competition, 'FA Cup Final');
  assert.equal(pinnedReport.matchOfTheSeason.wentToExtraTime, true);
  assert.equal(pinnedReport.matchOfTheSeason.xGFor, 2.41);
  assert.equal(pinnedReport.matchOfTheSeason.xGAgainst, 1.88);
  assert.equal(
    pinnedReport.matchOfTheSeason.managerNote,
    'Switched to 4-2-3-1 at 65m and stole the winner.',
  );
  // Statement Result (biggest_win) remains intact alongside matchOfTheSeason
  assert.equal(
    pinnedReport.awards.find((a) => a.id === 'biggest_win')?.winnerName,
    '4 - 0 vs Newcastle United (H)',
  );

  // Without active-season pin -> matchOfTheSeason is null, biggest_win stays intact
  const unpinnedReport = buildSeasonRecapReport({
    clubName: 'Brighton',
    saveDate: '2027-05-24',
    players: squad,
    matches: [prevSeasonPinned, bigWinMatch],
    isFastSync: false,
  });
  assert.equal(unpinnedReport.matchOfTheSeason, null);
  assert.equal(
    unpinnedReport.awards.find((a) => a.id === 'biggest_win')?.winnerName,
    '4 - 0 vs Newcastle United (H)',
  );
});
