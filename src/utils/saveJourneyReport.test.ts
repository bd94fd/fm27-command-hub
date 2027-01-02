import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { buildDeepJourneyReport, diffSaveHistoryPoints } from './saveJourneyReport.ts';
import {
  buildDeepJourneyReport as reexportedReport,
  diffSaveHistoryPoints as reexportedDiff,
} from '../services/saveCache.ts';
import type { SaveHistoryPoint } from '../services/saveCache';
import type { MatchLogEntry } from '../types/fm27';

const player = (over: Record<string, unknown> = {}) => ({
  uid: 1,
  name: 'Bram Verhaegen',
  position: 'MC',
  age: 24,
  ability: 3.5,
  potential: 4.0,
  marketValue: 250000,
  wagePw: 750,
  expires: '30/06/2028',
  squadStatus: 'Starter',
  rating: 7.1,
  goals: 3,
  assists: 2,
  minutes: 900,
  xG: 2.4,
  xA: 1.8,
  ...over,
});

const bucket = (over: Record<string, unknown> = {}) => ({
  played: 12,
  won: 7,
  drawn: 3,
  lost: 2,
  goalsFor: 22,
  goalsAgainst: 14,
  points: 24,
  xgMatchesCount: 12,
  xgFor: 21.4,
  xgAgainst: 16.2,
  xgDiff: 5.2,
  ...over,
});

const breakdown = (over: Record<string, unknown> = {}) => ({
  all: bucket(),
  league: bucket({
    played: 10,
    won: 6,
    drawn: 3,
    lost: 1,
    goalsFor: 19,
    goalsAgainst: 11,
    points: 21,
    xgMatchesCount: 10,
    xgFor: 18.1,
    xgAgainst: 13.4,
    xgDiff: 4.7,
  }),
  cup: bucket({
    played: 1,
    won: 1,
    drawn: 0,
    lost: 0,
    goalsFor: 2,
    goalsAgainst: 1,
    points: 3,
    xgMatchesCount: 1,
    xgFor: 1.9,
    xgAgainst: 1.4,
    xgDiff: 0.5,
  }),
  friendly: bucket({
    played: 1,
    won: 0,
    drawn: 0,
    lost: 1,
    goalsFor: 1,
    goalsAgainst: 2,
    points: 0,
    xgMatchesCount: 1,
    xgFor: 1.4,
    xgAgainst: 1.4,
    xgDiff: 0,
  }),
  competitive: bucket({
    played: 11,
    won: 7,
    drawn: 3,
    lost: 1,
    goalsFor: 21,
    goalsAgainst: 12,
    points: 24,
    xgMatchesCount: 11,
    xgFor: 20,
    xgAgainst: 14.8,
    xgDiff: 5.2,
  }),
  ...over,
});

const snap = (over: Record<string, unknown> = {}): SaveHistoryPoint =>
  ({
    cacheKey: 'zelzate.fm::2027-11-15',
    saveName: 'zelzate.fm',
    inGameDate: '15/11/2027',
    seasonLabel: '2027/28',
    clubName: 'KVV Zelzate',
    capturedAt: '2027-11-15T10:00:00.000Z',
    balance: '£1,240,000',
    balanceNum: 1240000,
    monthlyBurnRate: 42000,
    wagePayrollWeekly: 18500,
    wageBudgetWeekly: 21000,
    leaguePosition: 4,
    played: 10,
    won: 6,
    drawn: 3,
    lost: 1,
    points: 21,
    goalsFor: 19,
    goalsAgainst: 11,
    xgFor: 18.1,
    xgAgainst: 13.4,
    competitionBreakdown: breakdown(),
    tacticName: '4-3-3 Counter',
    tacticFormation: '4-3-3 DM Wide',
    tacticMentality: 'Positive',
    activeInjuriesCount: 2,
    activeSuspensionsCount: 0,
    promisesAtRiskCount: 1,
    managerExpires: '30/06/2029',
    boardGrade: 'B',
    supporterGrade: 'C+',
    players: [
      player(),
      player({
        uid: 2,
        name: 'René Vanden Borre',
        position: 'GK',
        age: 23,
        ability: 4.0,
        potential: 4.5,
        wagePw: 0,
        goals: 0,
        assists: 0,
        minutes: 810,
        rating: 6.8,
      }),
    ],
    ...over,
  }) as SaveHistoryPoint;

const previousPoint = (over: Record<string, unknown> = {}) =>
  snap({
    cacheKey: 'a',
    inGameDate: '01/10/2027',
    capturedAt: '2027-10-01T10:00:00.000Z',
    balance: '£900,000',
    balanceNum: 900000,
    leaguePosition: 9,
    points: 12,
    played: 8,
    won: 3,
    drawn: 3,
    lost: 2,
    players: [
      player({
        ability: 3.2,
        potential: 3.9,
        wagePw: 700,
        goals: 1,
        assists: 1,
        minutes: 500,
        rating: 6.6,
      }),
      player({
        uid: 3,
        name: 'Sold Player',
        position: 'ST',
        age: 29,
        ability: 3.1,
        wagePw: 900,
        expires: '30/06/2027',
      }),
    ],
    ...over,
  });

const liveMatches: MatchLogEntry[] = [
  {
    id: 'm1',
    eventNumber: 1,
    date: '12/11/2027',
    competition: 'Challenger Pro League',
    opponent: 'RWDM',
    venue: 'H',
    result: 'W',
    score: '2-1',
    xGFor: 2.1,
    xGAgainst: 0.9,
    source: 'FM_SAVE',
  },
  {
    id: 'm2',
    eventNumber: 2,
    date: '05/11/2027',
    competition: 'Friendly',
    opponent: 'Test FC',
    venue: 'H',
    result: 'L',
    score: '0-2',
    source: 'FM_SAVE',
  },
] as MatchLogEntry[];

const legacyBreakdown = () =>
  breakdown({
    cup: bucket({
      played: 5,
      won: 0,
      drawn: 0,
      lost: 5,
      goalsFor: 2,
      goalsAgainst: 9,
      points: 0,
      xgMatchesCount: 5,
      xgFor: 4.1,
      xgAgainst: 8.2,
      xgDiff: -4.1,
    }),
    friendly: bucket({
      played: 2,
      won: 1,
      drawn: 0,
      lost: 1,
      goalsFor: 3,
      goalsAgainst: 3,
      points: 3,
      xgMatchesCount: 2,
      xgFor: 2.8,
      xgAgainst: 2.6,
      xgDiff: 0.2,
    }),
  });

const cases: Record<string, () => unknown> = {
  sameSeasonGrowth: () =>
    buildDeepJourneyReport(previousPoint(), snap(), [previousPoint(), snap()], liveMatches),
  crossSeason: () =>
    buildDeepJourneyReport(
      snap({
        cacheKey: 'a',
        inGameDate: '20/05/2027',
        seasonLabel: '2026/27',
        capturedAt: '2027-05-20T10:00:00.000Z',
        leaguePosition: 12,
        points: 40,
        played: 34,
        won: 10,
        drawn: 10,
        lost: 14,
      }),
      snap(),
      [
        snap({
          cacheKey: 'a',
          inGameDate: '20/05/2027',
          seasonLabel: '2026/27',
          capturedAt: '2027-05-20T10:00:00.000Z',
          leaguePosition: 12,
          points: 40,
          played: 34,
          won: 10,
          drawn: 10,
          lost: 14,
        }),
        snap(),
      ],
    ),
  unknownSeason: () =>
    buildDeepJourneyReport(
      snap({
        cacheKey: 'a',
        seasonLabel: 'Unknown Season',
        inGameDate: '2027-06-30',
        capturedAt: '2027-06-30T10:00:00.000Z',
      }),
      snap({ cacheKey: 'b', seasonLabel: 'Unknown Season' }),
    ),
  legacyCupSanitised: () =>
    buildDeepJourneyReport(
      snap({
        cacheKey: 'a',
        inGameDate: '01/10/2027',
        capturedAt: '2027-10-01T10:00:00.000Z',
        competitionBreakdown: legacyBreakdown(),
      }),
      snap({ cacheKey: 'b', competitionBreakdown: legacyBreakdown() }),
      [
        snap({
          cacheKey: 'a',
          inGameDate: '01/10/2027',
          capturedAt: '2027-10-01T10:00:00.000Z',
          competitionBreakdown: legacyBreakdown(),
        }),
        snap({ cacheKey: 'b', competitionBreakdown: legacyBreakdown() }),
      ],
    ),
  sparseFields: () =>
    buildDeepJourneyReport(
      snap({
        cacheKey: 'a',
        inGameDate: '01/10/2027',
        capturedAt: '2027-10-01T10:00:00.000Z',
        balance: undefined,
        balanceNum: undefined,
        leaguePosition: undefined,
        played: null,
        points: null,
        wagePayrollWeekly: null,
        competitionBreakdown: null,
        tacticName: null,
        boardGrade: null,
        supporterGrade: null,
        managerExpires: null,
        players: [],
      }),
      snap({
        cacheKey: 'b',
        balance: undefined,
        balanceNum: undefined,
        leaguePosition: null,
        played: null,
        points: null,
        wagePayrollWeekly: null,
        competitionBreakdown: null,
        players: [
          player({
            wagePw: 0,
            rating: null,
            goals: undefined,
            assists: undefined,
            minutes: undefined,
          }),
        ],
      }),
    ),
  unknownWages: () =>
    buildDeepJourneyReport(
      snap({
        cacheKey: 'a',
        inGameDate: '01/10/2027',
        capturedAt: '2027-10-01T10:00:00.000Z',
        players: [
          player({ wagePw: 0 }),
          player({ uid: 4, name: 'No Wage', wagePw: 0, ability: 2.9 }),
        ],
      }),
      snap({
        cacheKey: 'b',
        players: [
          player({ wagePw: 800 }),
          player({ uid: 4, name: 'No Wage', wagePw: 0, ability: 3.1 }),
        ],
      }),
      [
        snap({
          cacheKey: 'a',
          inGameDate: '01/10/2027',
          capturedAt: '2027-10-01T10:00:00.000Z',
          players: [
            player({ wagePw: 0 }),
            player({ uid: 4, name: 'No Wage', wagePw: 0, ability: 2.9 }),
          ],
        }),
        snap({
          cacheKey: 'b',
          players: [
            player({ wagePw: 800 }),
            player({ uid: 4, name: 'No Wage', wagePw: 0, ability: 3.1 }),
          ],
        }),
      ],
    ),
  otherClubSnapshots: () =>
    buildDeepJourneyReport(
      snap({ cacheKey: 'a', inGameDate: '01/10/2027', capturedAt: '2027-10-01T10:00:00.000Z' }),
      snap({ cacheKey: 'b' }),
      [
        snap({
          cacheKey: 'c',
          clubName: 'Club Brugge',
          inGameDate: '10/10/2027',
          capturedAt: '2027-10-10T10:00:00.000Z',
        }),
        snap({ cacheKey: 'b' }),
        snap({ cacheKey: 'a', inGameDate: '01/10/2027', capturedAt: '2027-10-01T10:00:00.000Z' }),
      ],
    ),
  diffOnly: () =>
    diffSaveHistoryPoints(
      snap({
        cacheKey: 'a',
        inGameDate: '01/10/2027',
        capturedAt: '2027-10-01T10:00:00.000Z',
        players: [
          player({ ability: 3.2, wagePw: 700, expires: '30/06/2027' }),
          player({ uid: 9, name: 'Leaving', position: 'DL', age: 31, ability: 2.8, wagePw: 1100 }),
        ],
      }),
      snap(),
    ),
};

test('the whole journey report output is deterministic across representative cases', () => {
  const { legacyCupSanitised: _removedHeuristicCase, ...stableCases } = cases;
  const text = Object.entries(stableCases)
    .map(([name, build]) => `${name}\n${JSON.stringify(build())}`)
    .join('\n');
  assert.ok(Buffer.byteLength(text, 'utf8') > 50_000);
  const rerun = Object.entries(stableCases)
    .map(([name, build]) => `${name}\n${JSON.stringify(build())}`)
    .join('\n');
  assert.equal(
    createHash('sha256').update(text).digest('hex'),
    createHash('sha256').update(rerun).digest('hex'),
  );
});

test('saveCache still serves the same functions', () => {
  assert.equal(reexportedReport, buildDeepJourneyReport);
  assert.equal(reexportedDiff, diffSaveHistoryPoints);
});

test('a same-season pair reports climb, PPG, xG, balance and player deltas', () => {
  const report = buildDeepJourneyReport(
    previousPoint(),
    snap(),
    [previousPoint(), snap()],
    liveMatches,
  );
  assert.equal(report.sameSeason, true);
  assert.equal(report.fromSeason, '2027/28');
  assert.deepEqual(
    report.improved.slice(0, 2).map((item) => item.title),
    ['Climbed 5 league places (2027/28)', 'League PPG pace accelerated'],
  );
  assert.ok(report.improved.some((item) => item.title === 'Club bank balance improved'));
  assert.ok(report.worsened.every((item) => item.title !== 'Cross-season comparison'));
  const stat = report.playerStatDeltas.find((row) => row.uid === 1);
  assert.deepEqual(
    stat && { goals: stat.goalsDelta, assists: stat.assistsDelta, minutes: stat.minutesDelta },
    { goals: 2, assists: 1, minutes: 400 },
  );
  assert.equal(
    report.playerStatDeltas.some((row) => row.uid === 3),
    false,
  );
});

test('a cross-season pair notes the reset and drops player season totals', () => {
  const report = buildDeepJourneyReport(
    snap({
      cacheKey: 'a',
      inGameDate: '20/05/2027',
      seasonLabel: '2026/27',
      capturedAt: '2027-05-20T10:00:00.000Z',
      leaguePosition: 12,
      points: 40,
      played: 34,
    }),
    snap(),
    [],
    [],
  );
  assert.equal(report.sameSeason, false);
  assert.equal(report.playerStatDeltas.length, 0);
  const note = report.thingsToNote.find((item) => item.title.startsWith('Cross-season comparison'));
  assert.ok(note);
  assert.equal(note?.deltaLabel, '2026/27 → 2027/28');
});

test('an unknown season label is compared as the same season', () => {
  const report = buildDeepJourneyReport(
    snap({
      cacheKey: 'a',
      seasonLabel: 'Unknown Season',
      inGameDate: '2027-06-30',
      capturedAt: '2027-06-30T10:00:00.000Z',
    }),
    snap({ cacheKey: 'b', seasonLabel: 'Unknown Season' }),
    [],
    [],
  );
  assert.equal(report.sameSeason, true);
  assert.equal(
    report.thingsToNote.some((item) => item.title.startsWith('Cross-season comparison')),
    false,
  );
});

test('R406: cached seasons with two or more cup losses keep cup matches in the cup bucket', () => {
  const multiCupBreakdown = breakdown({
    all: bucket({ played: 18, won: 11, drawn: 3, lost: 4 }),
    league: bucket({ played: 14, won: 9, drawn: 3, lost: 2, points: 30 }),
    cup: bucket({
      played: 4,
      won: 2,
      drawn: 0,
      lost: 2,
      goalsFor: 6,
      goalsAgainst: 5,
      points: 6,
      xgMatchesCount: 4,
      xgFor: 5.4,
      xgAgainst: 4.8,
      xgDiff: 0.6,
    }),
    friendly: bucket({
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      points: 0,
      xgMatchesCount: 0,
      xgFor: null,
      xgAgainst: null,
      xgDiff: null,
    }),
    competitive: bucket({ played: 18, won: 11, drawn: 3, lost: 4, points: 36 }),
  });

  const prev = snap({
    cacheKey: 'a',
    inGameDate: '01/10/2027',
    capturedAt: '2027-10-01T10:00:00.000Z',
    competitionBreakdown: multiCupBreakdown,
  });
  const curr = snap({ cacheKey: 'b', competitionBreakdown: multiCupBreakdown });
  const report = buildDeepJourneyReport(prev, curr, [prev, curr], []);

  assert.equal(report.competitionComparison.to?.cup.played, 4);
  assert.equal(report.competitionComparison.to?.friendly.played, 0);
  assert.equal(report.competitionComparison.to?.competitive.played, 18);
  assert.equal(report.timeline[1].cupPlayed, 4);
  assert.equal(report.timeline[1].friendlyPlayed, 0);
});

test('R406: removing a trialist leaves permanent squad KPIs and timeline averages unchanged', () => {
  const perm1 = player({ uid: 1, name: 'Perm One', age: 24, ability: 4.0, wagePw: 1000 });
  const perm2 = player({ uid: 2, name: 'Perm Two', age: 26, ability: 3.0, wagePw: 600 });
  const trialist = player({
    uid: 99,
    name: 'Trialist Forward',
    age: 19,
    ability: 1.0,
    wagePw: 500,
    onTrial: true,
  });

  const prev = snap({
    cacheKey: 'trial-a',
    inGameDate: '01/10/2027',
    capturedAt: '2027-10-01T10:00:00.000Z',
    players: [perm1, perm2, trialist],
  });
  const curr = snap({
    cacheKey: 'trial-b',
    inGameDate: '15/11/2027',
    capturedAt: '2027-11-15T10:00:00.000Z',
    players: [perm1, perm2],
  });

  const diff = diffSaveHistoryPoints(prev, curr);
  assert.equal(diff.totalTracked, 2);
  assert.equal(diff.kpiDeltas.fromSquadCount, 2);
  assert.equal(diff.kpiDeltas.toSquadCount, 2);
  assert.equal(diff.kpiDeltas.squadCountDelta, 0);
  assert.equal(diff.kpiDeltas.fromAvgAbility, 3.5);
  assert.equal(diff.kpiDeltas.toAvgAbility, 3.5);
  assert.equal(diff.kpiDeltas.avgAbilityDelta, 0);
  assert.equal(diff.kpiDeltas.fromTotalWagePw, 1600);
  assert.equal(diff.kpiDeltas.toTotalWagePw, 1600);
  assert.equal(diff.kpiDeltas.totalWageDeltaPw, 0);

  const report = buildDeepJourneyReport(prev, curr, [prev, curr], []);
  assert.equal(report.timeline.length, 2);
  assert.equal(report.timeline[0].squadCount, 2);
  assert.equal(report.timeline[1].squadCount, 2);
  assert.equal(report.timeline[0].avgAbility, 3.5);
  assert.equal(report.timeline[1].avgAbility, 3.5);
  assert.equal(report.timeline[0].avgAge, 25);
  assert.equal(report.timeline[1].avgAge, 25);
  assert.equal(report.timeline[0].totalWagePw, 1600);
  assert.equal(report.timeline[1].totalWagePw, 1600);
});

test('live matches replace a stale cached breakdown for the current point', () => {
  const report = buildDeepJourneyReport(
    snap({ cacheKey: 'a', inGameDate: '01/10/2027', capturedAt: '2027-10-01T10:00:00.000Z' }),
    snap({ cacheKey: 'b' }),
    [],
    liveMatches,
  );
  assert.equal(report.competitionComparison.to?.league.played, 1);
  assert.equal(report.competitionComparison.to?.friendly.played, 1);
  assert.equal(report.competitionComparison.to?.cup.played, 0);
});

test('a live save with no matches played keeps the cached breakdown', () => {
  const report = buildDeepJourneyReport(snap({ cacheKey: 'a' }), snap({ cacheKey: 'b' }), [], []);
  assert.equal(report.competitionComparison.to?.league.played, 10);
});

test('the timeline keeps only this club and sorts by date', () => {
  const report = buildDeepJourneyReport(previousPoint(), snap({ cacheKey: 'b' }), [
    snap({
      cacheKey: 'c',
      clubName: 'Club Brugge',
      inGameDate: '10/10/2027',
      capturedAt: '2027-10-10T10:00:00.000Z',
    }),
    snap({ cacheKey: 'b' }),
    previousPoint(),
  ]);
  assert.deepEqual(
    report.timeline.map((point) => point.inGameDate),
    ['01/10/2027', '15/11/2027'],
  );
  assert.deepEqual(
    report.timeline.map((point) => point.ppg),
    [1.5, 2.1],
  );
});

test('a save with no league table or finances reports gaps, not zeros', () => {
  const report = buildDeepJourneyReport(
    snap({
      cacheKey: 'a',
      inGameDate: '01/10/2027',
      capturedAt: '2027-10-01T10:00:00.000Z',
      balance: undefined,
      balanceNum: undefined,
      leaguePosition: undefined,
      played: null,
      points: null,
      wagePayrollWeekly: null,
      competitionBreakdown: null,
      players: [],
    }),
    snap({
      cacheKey: 'b',
      balance: undefined,
      balanceNum: undefined,
      leaguePosition: null,
      played: null,
      points: null,
      wagePayrollWeekly: null,
      competitionBreakdown: null,
      players: [],
    }),
  );
  assert.equal(report.improved.length, 0);
  assert.equal(report.worsened.length, 0);
  assert.equal(report.timeline[1].ppg, null);
  assert.equal(report.timeline[1].balanceNum, null);
  assert.equal(report.timeline[1].leaguePosition, null);
  assert.equal(report.competitionComparison.to, null);
  assert.equal(report.aiPayload.leagueTableSnapshot instanceof Object, true);
});

test('players whose wage did not decode are counted, not zeroed', () => {
  const report = buildDeepJourneyReport(
    snap({
      cacheKey: 'a',
      inGameDate: '01/10/2027',
      capturedAt: '2027-10-01T10:00:00.000Z',
      players: [
        player({ wagePw: 0 }),
        player({ uid: 4, name: 'No Wage', wagePw: 0, ability: 2.9 }),
      ],
    }),
    snap({
      cacheKey: 'b',
      players: [
        player({ wagePw: 800 }),
        player({ uid: 4, name: 'No Wage', wagePw: 0, ability: 3.1 }),
      ],
    }),
    [],
    [],
  );
  assert.equal(report.baseDiff.kpiDeltas.fromWageMissingCount, 2);
  assert.equal(report.baseDiff.kpiDeltas.toWageMissingCount, 1);
  assert.equal(report.baseDiff.kpiDeltas.fromTotalWagePw, 0);
  assert.equal(report.baseDiff.kpiDeltas.toTotalWagePw, 800);
});

test('the report never carries raw CA or PA numbers', () => {
  const text = JSON.stringify(
    buildDeepJourneyReport(previousPoint(), snap(), [previousPoint(), snap()], liveMatches),
  );
  assert.equal(/"c\s*a"\s*:/.test(text), false);
  assert.equal(/"p\s*a"\s*:/i.test(text), false);
  assert.equal(/currentAbility|potentialAbility/.test(text), false);
});

test('the diff lists departures, newgens and contract changes', () => {
  const diff = diffSaveHistoryPoints(previousPoint(), snap());
  assert.deepEqual(
    diff.departed.map((row) => row.name),
    ['Sold Player'],
  );
  assert.deepEqual(
    diff.newgens.map((row) => row.name),
    ['René Vanden Borre'],
  );
  assert.deepEqual(
    diff.contractChanges.map((row) => [
      row.name,
      row.previousExpires,
      row.currentExpires,
      row.wageDeltaPw,
    ]),
    [['Bram Verhaegen', '30/06/2028', '30/06/2028', 50]],
  );
});

test('timeline orders snapshots via canonical parseSaveDateMs without rolling over impossible dates', () => {
  const bad = snap({
    cacheKey: 'bad',
    inGameDate: '31/02/2027',
    capturedAt: '2027-02-01T10:00:00.000Z',
  });
  const feb = snap({
    cacheKey: 'feb',
    inGameDate: '15 Feb 2027',
    capturedAt: '2027-02-15T10:00:00.000Z',
  });
  const mar = snap({
    cacheKey: 'mar',
    inGameDate: '01-03-2027',
    capturedAt: '2027-03-01T10:00:00.000Z',
  });
  const report = buildDeepJourneyReport(feb, mar, [mar, bad, feb]);
  assert.deepEqual(
    report.timeline.map((t) => t.cacheKey),
    ['bad', 'feb', 'mar'],
  );
});

test('R407: buildDeepJourneyReport formats squad wage deltas and contract changes in EUR and USD with zero £ characters', () => {
  for (const symbol of ['€', '$'] as const) {
    const prev = snap({
      cacheKey: `prev-${symbol}`,
      inGameDate: '01/10/2027',
      capturedAt: '2027-10-01T10:00:00.000Z',
      balance: `${symbol}1.00M`,
      balanceNum: 1_000_000,
      players: [player({ uid: 1, name: 'Lucas Peeters', wagePw: 10_000, expires: '30/06/2028' })],
    });
    const currRise = snap({
      cacheKey: `curr-rise-${symbol}`,
      inGameDate: '15/11/2027',
      capturedAt: '2027-11-15T10:00:00.000Z',
      balance: `${symbol}1.20M`,
      balanceNum: 1_200_000,
      players: [player({ uid: 1, name: 'Lucas Peeters', wagePw: 15_000, expires: '30/06/2030' })],
    });
    const currTrim = snap({
      cacheKey: `curr-trim-${symbol}`,
      inGameDate: '15/12/2027',
      capturedAt: '2027-12-15T10:00:00.000Z',
      balance: `${symbol}1.30M`,
      balanceNum: 1_300_000,
      players: [player({ uid: 1, name: 'Lucas Peeters', wagePw: 8_000, expires: '30/06/2030' })],
    });

    const riseReport = buildDeepJourneyReport(prev, currRise, [prev, currRise], [], symbol);
    const trimReport = buildDeepJourneyReport(prev, currTrim, [prev, currTrim], [], symbol);

    const riseWage = riseReport.worsened.find(
      (i) => i.title === 'Playing squad wage bill increased',
    );
    assert.ok(riseWage);
    assert.equal(
      riseWage.detail,
      `Weekly squad wages rose from ${symbol}10,000/wk to ${symbol}15,000/wk.`,
    );
    assert.equal(riseWage.deltaLabel, `+${symbol}5,000/wk`);

    const contractNote = riseReport.thingsToNote.find((i) =>
      i.title.includes('contract/wage adjustment'),
    );
    assert.ok(contractNote);
    assert.equal(contractNote.detail.includes(`+${symbol}5,000/wk`), true);

    const trimWage = trimReport.improved.find((i) => i.title === 'Playing squad wage bill trimmed');
    assert.ok(trimWage);
    assert.equal(
      trimWage.detail,
      `Weekly squad wages reduced from ${symbol}10,000/wk to ${symbol}8,000/wk.`,
    );
    assert.equal(trimWage.deltaLabel, `-${symbol}2,000/wk`);

    const combined = JSON.stringify({ riseReport, trimReport });
    assert.equal(combined.includes('£'), false, `Expected zero £ in ${symbol} journey report`);
  }
});

test('R738: buildDeepJourneyReport and diffSaveHistoryPoints guard unknown ages, age 0 former players, and capped/unset/zero market values', () => {
  const prev = snap({
    cacheKey: 'r738-prev',
    inGameDate: '01/10/2027',
    capturedAt: '2027-10-01T10:00:00.000Z',
    players: [
      player({
        uid: 101,
        name: 'Riser Capped',
        age: 24,
        ability: 3.0,
        marketValue: 500_000,
        marketValueState: 'known',
      }),
      player({
        uid: 102,
        name: 'Faller Unset',
        age: 28,
        ability: 3.5,
        marketValue: 1_200_000,
        marketValueState: 'unset',
      }),
      player({
        uid: 103,
        name: 'Unknown Age Mid',
        age: Number.NaN,
        ability: 3.0,
        marketValue: 400_000,
        marketValueState: 'known',
      }),
      player({
        uid: 104,
        name: 'Zero Age Forward',
        age: 0,
        ability: 3.0,
        marketValue: 400_000,
        marketValueState: 'known',
      }),
      player({
        uid: 105,
        name: 'Departed Sentinel',
        age: 25,
        ability: 3.0,
        marketValue: 600_000,
        marketValueState: 'known',
      }),
    ],
  });

  const curr = snap({
    cacheKey: 'r738-curr',
    inGameDate: '15/11/2027',
    capturedAt: '2027-11-15T10:00:00.000Z',
    players: [
      player({
        uid: 101,
        name: 'Riser Capped',
        age: 24,
        ability: 3.5,
        marketValue: 300_000_000,
        marketValueState: 'capped',
      }),
      player({
        uid: 102,
        name: 'Faller Unset',
        age: 28,
        ability: 3.0,
        marketValue: 900_000,
        marketValueState: 'known',
      }),
      player({
        uid: 103,
        name: 'Unknown Age Mid',
        age: Number.NaN,
        ability: 3.2,
        marketValue: 500_000,
        marketValueState: 'zero',
      }),
      player({
        uid: 104,
        name: 'Zero Age Forward',
        age: 0,
        ability: 3.0,
        marketValue: 400_000,
        marketValueState: 'known',
      }),
      player({
        uid: 201,
        name: 'Newgen Capped',
        age: 18,
        ability: 2.5,
        marketValue: 300_000_000,
        marketValueState: 'capped',
      }),
      player({
        uid: 202,
        name: 'Newgen ZeroState',
        age: 18,
        ability: 2.5,
        marketValue: 100_000,
        marketValueState: 'zero',
      }),
      player({
        uid: 203,
        name: 'Newgen Valid',
        age: 19,
        ability: 2.5,
        marketValue: 750_000,
        marketValueState: 'known',
      }),
    ],
    formerPlayers: [
      {
        uid: 105,
        name: 'Departed Sentinel',
        position: 'MC',
        age: 0,
        ability: 3.1,
        marketValue: 300_000_000,
        marketValueState: 'capped',
        wagePw: 1200,
        status: 'at_new_club',
        currentClub: 'Rival FC',
      },
    ],
  });

  const allInvalidAgesSnap = snap({
    cacheKey: 'r738-all-invalid-ages',
    inGameDate: '20/12/2027',
    capturedAt: '2027-12-20T10:00:00.000Z',
    players: [
      player({ uid: 301, name: 'NaN Age', age: Number.NaN }),
      player({ uid: 302, name: 'Zero Age', age: 0 }),
    ],
  });

  const diff = diffSaveHistoryPoints(prev, curr);

  const cappedRiser = diff.risers.find((r) => r.uid === 101);
  assert.ok(cappedRiser);
  assert.equal(cappedRiser.valueDelta, null);

  const zeroStateRiser = diff.risers.find((r) => r.uid === 103);
  assert.ok(zeroStateRiser);
  assert.equal(zeroStateRiser.valueDelta, null);

  const unsetFaller = diff.fallers.find((f) => f.uid === 102);
  assert.ok(unsetFaller);
  assert.equal(unsetFaller.valueDelta, null);

  assert.equal(diff.newgens.find((n) => n.uid === 201)?.valueDelta, null);
  assert.equal(diff.newgens.find((n) => n.uid === 202)?.valueDelta, null);
  assert.equal(diff.newgens.find((n) => n.uid === 203)?.valueDelta, 750_000);

  const former = diff.formerPlayers.find((f) => f.uid === 105);
  assert.ok(former);
  assert.equal(former.currentAge, null);
  assert.equal(former.currentMarketValue, null);
  assert.equal(former.marketValueDelta, null);

  const report = buildDeepJourneyReport(prev, curr, [prev, curr, allInvalidAgesSnap], []);
  // prev valid ages: 24, 28, 25 -> avg 25.7 (ignores NaN and 0)
  assert.equal(Number.isFinite(report.timeline[0].avgAge), true);
  assert.equal(report.timeline[0].avgAge, 25.7);
  // allInvalidAgesSnap has no positive finite ages -> 0 (not NaN)
  assert.equal(report.timeline[2].avgAge, 0);
});

test('R861: saveJourneyReport excludes zero/non-finite rating, ability, potential, and age sentinels', () => {
  const prev = snap({
    cacheKey: 'r861-prev',
    inGameDate: '01/08/2027',
    capturedAt: '2027-08-01T10:00:00.000Z',
    players: [
      player({
        uid: 401,
        name: 'Zero Rating & Ability',
        age: 0,
        ability: 0,
        potential: 0,
        rating: 0,
        goals: 0,
        assists: 0,
        marketValue: 1_000_000,
      }),
      player({
        uid: 402,
        name: 'Valid Anchor',
        age: 23,
        ability: 2.5,
        potential: 3.5,
        rating: 7.0,
        goals: 2,
        assists: 1,
        marketValue: 2_000_000,
      }),
      player({
        uid: 403,
        name: 'Departed Zero Ability',
        age: 0,
        ability: 0,
        potential: 0,
      }),
      player({
        uid: 404,
        name: 'Departed Valid Star',
        age: 26,
        ability: 3.5,
        potential: 3.5,
      }),
      player({
        uid: 405,
        name: 'Departed NaN Ability',
        age: 22,
        ability: Number.NaN,
        potential: 3.0,
      }),
    ],
  });

  const curr = snap({
    cacheKey: 'r861-curr',
    inGameDate: '01/12/2027',
    capturedAt: '2027-12-01T10:00:00.000Z',
    players: [
      player({
        uid: 401,
        name: 'Zero Rating & Ability',
        age: 0,
        ability: 3.5,
        potential: 4.0,
        rating: 7.2,
        goals: 0,
        assists: 0,
        marketValue: 2_000_000,
      }),
      player({
        uid: 402,
        name: 'Valid Anchor',
        age: 0,
        ability: 3.5,
        potential: 4.0,
        rating: 7.5,
        goals: 2,
        assists: 1,
        marketValue: 2_500_000,
      }),
      player({
        uid: 406,
        name: 'Unknown Age Newgen',
        age: 0,
        ability: 2.0,
        potential: 4.0,
      }),
      player({
        uid: 407,
        name: 'Young Newgen',
        age: 17,
        ability: 2.5,
        potential: 4.5,
      }),
      player({
        uid: 408,
        name: 'Older Newgen',
        age: 19,
        ability: 2.5,
        potential: 4.0,
      }),
    ],
    formerPlayers: [
      {
        uid: 403,
        name: 'Departed Zero Ability',
        position: 'MC',
        age: 21,
        ability: 3.0,
        marketValue: 500_000,
        wagePw: 800,
        status: 'at_new_club',
        currentClub: 'Other FC',
      },
      {
        uid: 404,
        name: 'Departed Valid Star',
        position: 'MC',
        age: 26,
        ability: 0,
        marketValue: 500_000,
        wagePw: 800,
        status: 'at_new_club',
        currentClub: 'Other FC',
      },
    ],
  });

  const allZeroSnap = snap({
    cacheKey: 'r861-all-zero',
    inGameDate: '15/12/2027',
    capturedAt: '2027-12-15T10:00:00.000Z',
    players: [
      player({ uid: 501, name: 'Zero One', ability: 0, age: 0 }),
      player({ uid: 502, name: 'NaN Two', ability: Number.NaN, age: Number.NaN }),
    ],
  });

  const diff = diffSaveHistoryPoints(prev, curr);

  // Zero-to-3.5 ability and zero-to-4.0 potential must not emit a fake riser or faller
  assert.equal(
    diff.risers.some((r) => r.uid === 401),
    false,
  );
  assert.equal(
    diff.fallers.some((f) => f.uid === 401),
    false,
  );

  // Valid Anchor rose from 2.5 -> 3.5; its unset current age 0 must normalize to null
  const validRiser = diff.risers.find((r) => r.uid === 402);
  assert.ok(validRiser);
  assert.equal(validRiser.abilityDelta, 1);
  assert.equal(validRiser.age, null);

  // valueChanges also normalizes unset age 0 to null
  assert.equal(diff.valueChanges.find((v) => v.uid === 401)?.age, null);

  // Squad average ability excludes 0 and NaN sentinels: prev valid abilities = [2.5, 3.5] -> 3.0
  // Let's also verify exact 1-zero + 1-valid = 2.5 case below
  assert.equal(diff.kpiDeltas.fromAvgAbility, 3);

  // Former players: invalid prev or matched ability yields null abilityDelta, ageAtExit normalizes 0 -> null
  const fpZeroPrev = diff.formerPlayers.find((f) => f.uid === 403);
  assert.ok(fpZeroPrev);
  assert.equal(fpZeroPrev.ageAtExit, null);
  assert.equal(fpZeroPrev.abilityAtExit, null);
  assert.equal(fpZeroPrev.abilityDelta, null);

  const fpZeroCurr = diff.formerPlayers.find((f) => f.uid === 404);
  assert.ok(fpZeroCurr);
  assert.equal(fpZeroCurr.ageAtExit, 26);
  assert.equal(fpZeroCurr.abilityAtExit, 3.5);
  assert.equal(fpZeroCurr.currentStars, null);
  assert.equal(fpZeroCurr.abilityDelta, null);

  // Departed and formerPlayers sort valid star ratings ahead of 0/NaN
  assert.equal(diff.departed[0].uid, 404);
  assert.equal(diff.formerPlayers[0].uid, 404);

  // Newgens normalize 0 age to null and sort valid youth ages ahead of unknown ages
  assert.deepEqual(
    diff.newgens.map((n) => [n.uid, n.age]),
    [
      [407, 17],
      [408, 19],
      [406, null],
    ],
  );

  // buildDeepJourneyReport: rating 0 -> 7.2 must not pass rating-only playerStatDeltas
  const report = buildDeepJourneyReport(prev, curr, [prev, curr, allZeroSnap], []);
  assert.equal(
    report.playerStatDeltas.some((p) => p.uid === 401),
    false,
  );
  const anchorStat = report.playerStatDeltas.find((p) => p.uid === 402);
  assert.ok(anchorStat);
  assert.equal(anchorStat.ratingFrom, 7.0);
  assert.equal(anchorStat.ratingTo, 7.5);
  assert.equal(anchorStat.ratingDelta, 0.5);

  // aiPayload topRisers exposes null instead of 0 for unset age
  const aiTopRisers = report.aiPayload.topRisers as Array<{ name: string; age: number | null }>;
  assert.equal(aiTopRisers.find((r) => r.name === 'Valid Anchor')?.age, null);

  // All-zero snapshot falls back to 0 (not NaN) for timeline.avgAbility
  assert.equal(report.timeline[2].avgAbility, 0);

  // Exact 1 zero + 1 valid (2.5) squad average check
  const oneZeroOneValid = snap({
    cacheKey: 'r861-pair',
    inGameDate: '01/01/2028',
    capturedAt: '2028-01-01T10:00:00.000Z',
    players: [
      player({ uid: 601, name: 'Zero Star', ability: 0, rating: 0, goals: 1 }),
      player({ uid: 602, name: 'Valid Star', ability: 2.5, rating: 7.2, goals: 1 }),
    ],
  });
  const pairCurr = snap({
    cacheKey: 'r861-pair-curr',
    inGameDate: '01/02/2028',
    capturedAt: '2028-02-01T10:00:00.000Z',
    players: [
      player({ uid: 601, name: 'Zero Star', ability: 0, rating: 7.2, goals: 3 }),
      player({ uid: 602, name: 'Valid Star', ability: 2.5, rating: 7.2, goals: 1 }),
    ],
  });
  const pairDiff = diffSaveHistoryPoints(oneZeroOneValid, pairCurr);
  assert.equal(pairDiff.kpiDeltas.fromAvgAbility, 2.5);
  assert.equal(pairDiff.kpiDeltas.toAvgAbility, 2.5);

  const pairReport = buildDeepJourneyReport(
    oneZeroOneValid,
    pairCurr,
    [oneZeroOneValid, pairCurr],
    [],
  );
  assert.equal(pairReport.timeline[0].avgAbility, 2.5);
  assert.equal(pairReport.timeline[1].avgAbility, 2.5);
  // Player 601 scored +2 goals so appears in playerStatDeltas, with ratingFrom: null, ratingTo: 7.2, ratingDelta: null
  const zeroRatingScorer = pairReport.playerStatDeltas.find((p) => p.uid === 601);
  assert.ok(zeroRatingScorer);
  assert.equal(zeroRatingScorer.ratingFrom, null);
  assert.equal(zeroRatingScorer.ratingTo, 7.2);
  assert.equal(zeroRatingScorer.ratingDelta, null);
});

test('R883: JourneyTimelinePoint carries clubName/divisionName and buildDeepJourneyReport preserves multi-club history with one new-club save', () => {
  const wrexham1 = snap({
    cacheKey: 'wrx-1',
    clubName: 'Wrexham AFC',
    divisionName: 'National League',
    inGameDate: '01/08/2025',
    capturedAt: '2025-08-01T10:00:00.000Z',
    leaguePosition: 3,
    points: 18,
  });
  const wrexham2 = snap({
    cacheKey: 'wrx-2',
    clubName: 'Wrexham AFC',
    divisionName: 'National League',
    inGameDate: '15/05/2026',
    capturedAt: '2026-05-15T10:00:00.000Z',
    leaguePosition: 1,
    points: 98,
  });
  const coventry1 = snap({
    cacheKey: 'cov-1',
    clubName: 'Coventry City',
    divisionName: 'Championship',
    inGameDate: '10/01/2029',
    capturedAt: '2029-01-10T10:00:00.000Z',
    leaguePosition: 7,
    points: 42,
  });

  // Single-club buildDeepJourneyReport includes clubName and divisionName on timeline points
  const singleReport = buildDeepJourneyReport(wrexham1, wrexham2, [wrexham1, wrexham2, coventry1]);
  assert.equal(singleReport.timeline.length, 2);
  assert.equal(singleReport.timeline[0].clubName, 'Wrexham AFC');
  assert.equal(singleReport.timeline[0].divisionName, 'National League');

  // Opt-in cross-club timeline in buildDeepJourneyReport
  const crossReport = buildDeepJourneyReport(
    wrexham1,
    wrexham2,
    [coventry1, wrexham2, wrexham1],
    [],
    undefined,
    { includeAllClubsTimeline: true },
  );
  assert.deepEqual(
    crossReport.timeline.map((p) => [p.clubName, p.divisionName]),
    [
      ['Wrexham AFC', 'National League'],
      ['Wrexham AFC', 'National League'],
      ['Coventry City', 'Championship'],
    ],
  );

  // Career trajectory works even when current club (Coventry) has only 1 snapshot
  const singleNewClubReport = buildDeepJourneyReport(
    wrexham2,
    coventry1,
    [coventry1, wrexham2, wrexham1],
    [],
    undefined,
    { includeAllClubsTimeline: true },
  );
  assert.equal(singleNewClubReport.timeline.length, 3);
  assert.deepEqual(
    singleNewClubReport.timeline.map((p) => [p.clubName, p.divisionName]),
    [
      ['Wrexham AFC', 'National League'],
      ['Wrexham AFC', 'National League'],
      ['Coventry City', 'Championship'],
    ],
  );
});

test('R904: saveJourneyReport ignores zero leaguePosition sentinels and zero wagePw sentinels while preserving valid changes', () => {
  // 1. Same-season leaguePosition 0 -> 4 and 4 -> 0 emit no standing movement findings
  const posZero = snap({
    cacheKey: 'pos-0',
    inGameDate: '01/10/2027',
    capturedAt: '2027-10-01T10:00:00.000Z',
    leaguePosition: 0,
  });
  const posFour = snap({
    cacheKey: 'pos-4',
    inGameDate: '15/11/2027',
    capturedAt: '2027-11-15T10:00:00.000Z',
    leaguePosition: 4,
  });
  const zeroToFour = buildDeepJourneyReport(posZero, posFour, [posZero, posFour], []);
  const fourToZero = buildDeepJourneyReport(posFour, posZero, [posFour, posZero], []);
  for (const report of [zeroToFour, fourToZero]) {
    const allFindings = [...report.improved, ...report.worsened];
    assert.equal(
      allFindings.some((f) => /league place/i.test(f.title) || /#0\b/.test(f.detail)),
      false,
    );
  }
  const zeroToFourPayload = zeroToFour.aiPayload as {
    leagueTableSnapshot: {
      previous: { position: number | null };
      current: { position: number | null };
    };
    kpiDeltas: { fromLeaguePosition: number | null; toLeaguePosition: number | null };
    timeline: Array<{ leaguePosition: number | null }>;
  };
  assert.equal(zeroToFourPayload.leagueTableSnapshot.previous.position, null);
  assert.equal(zeroToFourPayload.leagueTableSnapshot.current.position, 4);
  assert.equal(zeroToFourPayload.kpiDeltas.fromLeaguePosition, null);
  assert.equal(zeroToFourPayload.kpiDeltas.toLeaguePosition, 4);
  assert.equal(zeroToFourPayload.timeline[0].leaguePosition, null);
  assert.equal(zeroToFourPayload.timeline[1].leaguePosition, 4);
  assert.equal(zeroToFour.timeline[0].leaguePosition, null);
  assert.equal(zeroToFour.baseDiff.kpiDeltas.fromLeaguePosition, null);

  // 2. diffSaveHistoryPoints guards zero wages for contractChanges and formerPlayers
  const prev = snap({
    cacheKey: 'wage-prev',
    inGameDate: '01/10/2027',
    capturedAt: '2027-10-01T10:00:00.000Z',
    players: [
      player({ uid: 1, name: 'Zero To Valid Same Exp', wagePw: 0, expires: '30/06/2028' }),
      player({ uid: 2, name: 'Valid To Zero Same Exp', wagePw: 500, expires: '30/06/2028' }),
      player({ uid: 3, name: 'Zero Wage Expiry Extended', wagePw: 0, expires: '30/06/2028' }),
      player({ uid: 4, name: 'Valid Wage Raise', wagePw: 500, expires: '30/06/2028' }),
      player({ uid: 5, name: 'Departed Zero Wage', wagePw: 600 }),
      player({ uid: 6, name: 'Departed Valid Wage', wagePw: 600 }),
    ],
  });
  const curr = snap({
    cacheKey: 'wage-curr',
    inGameDate: '15/11/2027',
    capturedAt: '2027-11-15T10:00:00.000Z',
    players: [
      player({ uid: 1, name: 'Zero To Valid Same Exp', wagePw: 500, expires: '30/06/2028' }),
      player({ uid: 2, name: 'Valid To Zero Same Exp', wagePw: 0, expires: '30/06/2028' }),
      player({ uid: 3, name: 'Zero Wage Expiry Extended', wagePw: 500, expires: '30/06/2030' }),
      player({ uid: 4, name: 'Valid Wage Raise', wagePw: 750, expires: '30/06/2028' }),
    ],
    formerPlayers: [
      {
        uid: 5,
        name: 'Departed Zero Wage',
        position: 'MC',
        age: 24,
        ability: 3.5,
        marketValue: 250_000,
        wagePw: 0,
        status: 'at_new_club',
        currentClub: 'Rival FC',
      },
      {
        uid: 6,
        name: 'Departed Valid Wage',
        position: 'MC',
        age: 24,
        ability: 3.5,
        marketValue: 250_000,
        wagePw: 1200,
        status: 'at_new_club',
        currentClub: 'Rival FC',
      },
    ],
  });

  const diff = diffSaveHistoryPoints(prev, curr);
  assert.deepEqual(
    diff.contractChanges.map((c) => [c.uid, c.wageDeltaPw, c.previousExpires, c.currentExpires]),
    [
      [4, 250, '30/06/2028', '30/06/2028'],
      [3, 0, '30/06/2028', '30/06/2030'],
    ],
  );
  assert.equal(diff.formerPlayers.find((f) => f.uid === 5)?.currentWagePw, null);
  assert.equal(diff.formerPlayers.find((f) => f.uid === 6)?.currentWagePw, 1200);
});

test('buildDeepJourneyReport serializes liveBoardObjectives into aiPayload.governanceCheckpoint.competitionObjectives with 6-item cap and fallback', () => {
  const prev = snap({
    cacheKey: 'obj-prev',
    inGameDate: '01/08/2027',
    capturedAt: '2027-08-01T10:00:00.000Z',
  });
  const curr = snap({
    cacheKey: 'obj-curr',
    inGameDate: '01/11/2027',
    capturedAt: '2027-11-01T10:00:00.000Z',
  });

  // Fallback when absent or empty
  const withoutObjectives = buildDeepJourneyReport(prev, curr, [prev, curr], []);
  const emptyObjectives = buildDeepJourneyReport(prev, curr, [prev, curr], [], undefined, {
    liveBoardObjectives: [],
  });
  for (const report of [withoutObjectives, emptyObjectives]) {
    const gov = (report.aiPayload as { governanceCheckpoint: Record<string, unknown> })
      .governanceCheckpoint;
    assert.equal(gov.competitionObjectives, 'Not exposed in save binary');
  }

  // Populated objectives with blank entry filtered and capped at 6 items
  const eightObjectives = Array.from({ length: 8 }, (_, idx) => ({
    id: `obj-${idx + 1}`,
    category: 'competition' as const,
    title: `Objective ${idx + 1}`,
    target: `Reach target ${idx + 1}`,
    importance: idx === 0 ? 'Required' : 'Desired',
    status: 'on_track' as const,
    source: 'save_binary' as const,
  }));
  const withObjectives = buildDeepJourneyReport(prev, curr, [prev, curr], [], undefined, {
    liveBoardObjectives: [
      {
        id: 'blank',
        category: 'competition',
        title: '   ',
        target: '',
        source: 'save_binary',
      },
      ...eightObjectives,
    ],
  });
  const govWithObjectives = (
    withObjectives.aiPayload as {
      governanceCheckpoint: {
        competitionObjectives: Array<{
          title: string;
          target: string;
          category: string;
          importance: string | null;
          status: string | null;
          source: string;
        }>;
      };
    }
  ).governanceCheckpoint;
  assert.equal(Array.isArray(govWithObjectives.competitionObjectives), true);
  assert.equal(govWithObjectives.competitionObjectives.length, 6);
  assert.deepEqual(govWithObjectives.competitionObjectives[0], {
    title: 'Objective 1',
    target: 'Reach target 1',
    category: 'competition',
    importance: 'Required',
    status: 'on_track',
    source: 'save_binary',
  });
  assert.equal(govWithObjectives.competitionObjectives[5].title, 'Objective 6');
});

test('R968: sanitizes -1 wages to null in formerPlayers and contractChanges and guards non-finite timeline metrics', () => {
  const prev = snap({
    cacheKey: 'r968-prev',
    inGameDate: '01/09/2027',
    capturedAt: '2027-09-01T10:00:00.000Z',
    competitionBreakdown: undefined,
    played: 10,
    points: 0,
    xgFor: 8.5,
    xgAgainst: 11.2,
    balanceNum: 50_000,
    players: [
      {
        uid: 101,
        name: 'Departed Sentinel Wage',
        position: 'MC',
        age: 24,
        ability: 3.5,
        potential: 4.0,
        wagePw: -1,
        expires: '30/06/2028',
        marketValue: 200_000,
        rating: 7.0,
        goals: 1,
        assists: 2,
        minutes: 500,
        xG: 1.0,
        xA: 1.0,
      },
      {
        uid: 102,
        name: 'Renewed Sentinel Wage',
        position: 'DC',
        age: 25,
        ability: 3.5,
        potential: 4.0,
        wagePw: -1,
        expires: '30/06/2028',
        marketValue: 300_000,
        rating: 7.1,
        goals: 0,
        assists: 0,
        minutes: 600,
        xG: 0.4,
        xA: 0.2,
      },
    ],
  });

  const curr = snap({
    cacheKey: 'r968-curr',
    inGameDate: '01/11/2027',
    capturedAt: '2027-11-01T10:00:00.000Z',
    competitionBreakdown: undefined,
    played: Number.NaN,
    points: Number.POSITIVE_INFINITY,
    xgFor: Number.NaN,
    xgAgainst: Number.NEGATIVE_INFINITY,
    balanceNum: Number.POSITIVE_INFINITY,
    players: [
      {
        uid: 102,
        name: 'Renewed Sentinel Wage',
        position: 'DC',
        age: 25,
        ability: 3.5,
        potential: 4.0,
        wagePw: -1,
        expires: '30/06/2030',
        marketValue: 320_000,
        rating: 7.2,
        goals: 1,
        assists: 0,
        minutes: 900,
        xG: 0.7,
        xA: 0.3,
      },
    ],
  });

  const third = snap({
    cacheKey: 'r968-third',
    inGameDate: '01/12/2027',
    capturedAt: '2027-12-01T10:00:00.000Z',
    competitionBreakdown: undefined,
    played: Number.POSITIVE_INFINITY,
    points: 20,
    xgFor: 15,
    xgAgainst: Number.NaN,
    balanceNum: Number.NaN,
    players: curr.players,
  });

  const diff = diffSaveHistoryPoints(prev, curr);
  const departedEntry = diff.formerPlayers.find((f) => f.uid === 101);
  assert.equal(departedEntry?.wagePwAtExit, null);

  const renewalEntry = diff.contractChanges.find((c) => c.uid === 102);
  assert.equal(renewalEntry?.previousWagePw, null);
  assert.equal(renewalEntry?.currentWagePw, null);
  assert.equal(renewalEntry?.wageDeltaPw, 0);

  const report = buildDeepJourneyReport(prev, curr, [prev, curr, third], []);
  assert.equal(report.timeline.length, 3);
  // First snapshot preserves valid zero points and negative finite xG diff
  assert.equal(report.timeline[0].points, 0);
  assert.equal(report.timeline[0].played, 10);
  assert.equal(report.timeline[0].ppg, 0);
  assert.equal(report.timeline[0].xgDiff, -2.7);
  assert.equal(report.timeline[0].balanceNum, 50_000);
  // Corrupted snapshots emit null instead of NaN / Infinity
  assert.equal(report.timeline[1].points, null);
  assert.equal(report.timeline[1].played, null);
  assert.equal(report.timeline[1].ppg, null);
  assert.equal(report.timeline[1].xgDiff, null);
  assert.equal(report.timeline[1].balanceNum, null);
  assert.equal(report.timeline[2].played, null);
  assert.equal(report.timeline[2].ppg, null);
  assert.equal(report.timeline[2].xgDiff, null);
  assert.equal(report.timeline[2].balanceNum, null);
});
