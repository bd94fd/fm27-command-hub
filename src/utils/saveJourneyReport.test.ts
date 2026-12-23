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
