/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import type { ClubGovernanceState, DivisionBenchmarks, LeagueTableRow } from '../types/fmSave';
import {
  buildManagerReportCard,
  mapScoreToSeasonGrade,
  type ManagerReportCardInput,
} from './managerReportCard';

function makePlayer(uid: number, overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: `p-${uid}`,
    uid,
    number: uid,
    name: `Player ${uid}`,
    age: 24,
    position: 'M (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 8000,
    expires: '30/06/2029',
    nation: 'England',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.1,
    apps: '28',
    minutes: 2200,
    goals: 4,
    assists: 4,
    xG: 3.1,
    xGPer90: 0.12,
    xA: 3.4,
    xAPer90: 0.14,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 55,
    intPer90: 1.2,
    tckPct: 70,
    attributes: {},
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    ...overrides,
  };
}

function makeLeagueRows(): LeagueTableRow[] {
  return [
    {
      position: 1,
      clubUid: 100,
      clubName: 'AFC Richmond',
      played: 30,
      won: 21,
      drawn: 6,
      lost: 3,
      goalsFor: 62,
      goalsAgainst: 24,
      goalDifference: 38,
      points: 69,
      form: ['W', 'W', 'D', 'W', 'W'],
    },
    {
      position: 2,
      clubUid: 101,
      clubName: 'Manchester City',
      played: 30,
      won: 20,
      drawn: 5,
      lost: 5,
      goalsFor: 60,
      goalsAgainst: 28,
      goalDifference: 32,
      points: 65,
      form: ['W', 'W', 'W', 'D', 'W'],
    },
    {
      position: 10,
      clubUid: 102,
      clubName: 'Midtable FC',
      played: 30,
      won: 11,
      drawn: 9,
      lost: 10,
      goalsFor: 38,
      goalsAgainst: 39,
      goalDifference: -1,
      points: 42,
      form: ['D', 'W', 'L', 'D', 'W'],
    },
    {
      position: 20,
      clubUid: 103,
      clubName: 'Bottom United',
      played: 30,
      won: 4,
      drawn: 7,
      lost: 19,
      goalsFor: 22,
      goalsAgainst: 58,
      goalDifference: -36,
      points: 19,
      form: ['L', 'L', 'D', 'L', 'L'],
    },
  ];
}

function makeRichInput(overrides: Partial<ManagerReportCardInput> = {}): ManagerReportCardInput {
  const players: PlayerRecord[] = [
    makePlayer(1, {
      name: 'Wonderkid A',
      age: 19,
      minutes: 2100,
      rating: 7.35,
      wagePw: 4000,
      potential: 4.5,
      ability: 3.5,
    }),
    makePlayer(2, {
      name: 'Wonderkid B',
      age: 20,
      minutes: 1950,
      rating: 7.25,
      wagePw: 5000,
      potential: 4.5,
      ability: 3.5,
    }),
    makePlayer(3, {
      name: 'Prime Core 1',
      age: 25,
      minutes: 2600,
      rating: 7.4,
      wagePw: 18000,
      ability: 4.0,
    }),
    makePlayer(4, {
      name: 'Prime Core 2',
      age: 26,
      minutes: 2400,
      rating: 7.2,
      wagePw: 16000,
      ability: 4.0,
    }),
    makePlayer(5, {
      name: 'Prime Core 3',
      age: 24,
      minutes: 2150,
      rating: 7.15,
      wagePw: 12000,
      ability: 3.5,
    }),
    makePlayer(6, { name: 'Rotation 1', age: 23, minutes: 1500, rating: 7.05, wagePw: 9000 }),
    makePlayer(7, { name: 'Rotation 2', age: 22, minutes: 1400, rating: 7.0, wagePw: 7000 }),
    makePlayer(8, { name: 'Rotation 3', age: 27, minutes: 1350, rating: 6.95, wagePw: 11000 }),
    makePlayer(9, { name: 'Rotation 4', age: 28, minutes: 1200, rating: 7.02, wagePw: 10000 }),
    makePlayer(10, {
      name: 'Rotation 5',
      age: 21,
      minutes: 1100,
      rating: 7.12,
      wagePw: 5500,
      potential: 4.0,
    }),
    makePlayer(11, { name: 'Rotation 6', age: 25, minutes: 1050, rating: 6.9, wagePw: 8500 }),
    makePlayer(12, {
      name: 'Veteran Captain',
      age: 32,
      minutes: 1600,
      rating: 7.18,
      wagePw: 20000,
    }),
    makePlayer(13, { name: 'Bench Depth 1', age: 24, minutes: 950, rating: 6.88, wagePw: 6500 }),
    makePlayer(14, { name: 'Bench Depth 2', age: 26, minutes: 900, rating: 6.92, wagePw: 7000 }),
  ];

  const governance: Partial<ClubGovernanceState> = {
    boardConfidence: { available: true, grade: 'A', summary: 'Delighted' },
    supporterConfidence: { available: true, grade: 'A-', summary: 'Very pleased' },
  };

  const divisionBenchmarks: DivisionBenchmarks = {
    competitionName: 'Premier League',
    scope: 'division',
    clubCount: 20,
    byPositionGroup: {
      GK: { sampleSize: 20, medianWeeklyWage: 25_000, medianAttributes: {} },
      DEF: { sampleSize: 80, medianWeeklyWage: 32_000, medianAttributes: {} },
      MID: { sampleSize: 80, medianWeeklyWage: 36_000, medianAttributes: {} },
      FWD: { sampleSize: 60, medianWeeklyWage: 40_000, medianAttributes: {} },
    },
    clubSummaries: [
      {
        clubUid: 100,
        clubName: 'AFC Richmond',
        reputation: 7200,
        squadValue: 180_000_000,
        weeklyWageBill: 145_000,
        avgAge: 24.5,
        playerCount: 24,
        roster: [],
      },
      {
        clubUid: 101,
        clubName: 'Manchester City',
        reputation: 9200,
        squadValue: 650_000_000,
        weeklyWageBill: 320_000,
        avgAge: 26.2,
        playerCount: 26,
        roster: [],
      },
      {
        clubUid: 102,
        clubName: 'Midtable FC',
        reputation: 7000,
        squadValue: 200_000_000,
        weeklyWageBill: 180_000,
        avgAge: 26.0,
        playerCount: 25,
        roster: [],
      },
    ],
  };

  return {
    clubName: 'AFC Richmond',
    players,
    record: { played: 30, wins: 21, draws: 6, losses: 3, ppg: 2.3 },
    leagueStanding: {
      competitionName: 'Premier League',
      position: 1,
      totalTeams: 20,
      played: 30,
      points: 69,
      goalDiff: 38,
      rows: makeLeagueRows(),
    },
    finances: {
      balance: 48_000_000,
      wagePayrollWeekly: 145_000,
      wageBudgetWeekly: 220_000,
      transferBudgetRemaining: 25_000_000,
    },
    governance,
    divisionBenchmarks,
    loanedOutGrades: [
      { score: 84, rating: 7.25, minutes: 2100 },
      { score: 76, rating: 7.05, minutes: 1650 },
    ],
    currencySymbol: '£',
    ...overrides,
  };
}

describe('mapScoreToSeasonGrade', () => {
  test('maps boundary scores to S/A/B/C/D/F and clamps out-of-range values', () => {
    assert.equal(mapScoreToSeasonGrade(120), 'S');
    assert.equal(mapScoreToSeasonGrade(88), 'S');
    assert.equal(mapScoreToSeasonGrade(87), 'A');
    assert.equal(mapScoreToSeasonGrade(78), 'A');
    assert.equal(mapScoreToSeasonGrade(68), 'B');
    assert.equal(mapScoreToSeasonGrade(56), 'C');
    assert.equal(mapScoreToSeasonGrade(44), 'D');
    assert.equal(mapScoreToSeasonGrade(43), 'F');
    assert.equal(mapScoreToSeasonGrade(-15), 'F');
  });
});

describe('buildManagerReportCard', () => {
  test('computes all 6 subjects, overall score/grade, strongest/weakest, and 6-axis fingerprint', () => {
    const card = buildManagerReportCard(makeRichInput());

    assert.equal(card.totalSubjectCount, 6);
    assert.equal(card.availableSubjectCount, 6);
    assert.equal(card.subjects.length, 6);
    assert.ok(card.overallScore !== null && card.overallScore >= 75 && card.overallScore <= 100);
    assert.ok(card.overallGrade === 'S' || card.overallGrade === 'A' || card.overallGrade === 'B');
    assert.ok(card.strongest !== null);
    assert.ok(card.weakest !== null);
    assert.ok((card.strongest.score ?? 0) >= (card.weakest.score ?? 0));

    const weightSum = card.subjects.reduce((acc, s) => acc + s.weight, 0);
    assert.ok(Math.abs(weightSum - 1) < 0.001, `expected weights to sum to 1, got ${weightSum}`);

    for (const subject of card.subjects) {
      assert.equal(subject.available, true);
      assert.ok(subject.score !== null && subject.score >= 0 && subject.score <= 100);
      assert.ok(subject.grade !== null);
      assert.ok(subject.rationale.length > 10);
      // Strictly read-only guardrail: no raw CA/PA values in output copy
      assert.doesNotMatch(subject.rationale, /\bCA\b|\bPA\b/i);
    }

    assert.equal(card.fingerprint.axes.length, 6);
    for (const axis of card.fingerprint.axes) {
      assert.ok(axis.value >= 0 && axis.value <= 100);
    }
    assert.ok(card.fingerprint.summary.length > 10);
  });

  test('falls back cleanly to N/A and redistributes weights when optional inputs are missing', () => {
    const card = buildManagerReportCard(
      makeRichInput({
        finances: null,
        bankBalance: null,
        runwayLabel: null,
        governance: null,
        divisionBenchmarks: null,
        loanedOutGrades: [],
      }),
    );

    const loanees = card.subjects.find((s) => s.id === 'loanees');
    const finances = card.subjects.find((s) => s.id === 'finances_and_wages');
    assert.ok(loanees);
    assert.ok(finances);
    assert.equal(loanees.available, false);
    assert.equal(loanees.score, null);
    assert.equal(loanees.grade, null);
    assert.equal(finances.available, false);
    assert.equal(finances.score, null);
    assert.equal(finances.grade, null);

    assert.equal(card.availableSubjectCount, 4);
    assert.ok(card.overallScore !== null && Number.isFinite(card.overallScore));
    assert.ok(card.overallGrade !== null);
  });

  test('handles empty squad and zero matches gracefully without NaN or throwing', () => {
    const card = buildManagerReportCard({
      clubName: 'Empty FC',
      players: [],
      record: { played: 0, wins: 0, draws: 0, losses: 0, ppg: null },
      leagueStanding: null,
      finances: null,
      governance: null,
      divisionBenchmarks: null,
      loanedOutGrades: [],
    });

    assert.equal(card.availableSubjectCount, 0);
    assert.equal(card.overallScore, null);
    assert.equal(card.overallGrade, null);
    assert.equal(card.strongest, null);
    assert.equal(card.weakest, null);
    assert.equal(card.fingerprint.axes.length, 6);
    for (const axis of card.fingerprint.axes) {
      assert.ok(Number.isFinite(axis.value));
    }
  });

  test('classifies Academy Architect and Win-Now Tactician archetypes distinctly', () => {
    const academySquad = Array.from({ length: 12 }, (_, idx) =>
      makePlayer(idx + 1, {
        age: idx < 8 ? 19 : 23,
        minutes: idx < 8 ? 2400 : 1200,
        rating: 7.3,
        potential: 4.5,
        ability: 3.5,
        wagePw: 4000,
      }),
    );
    const academyCard = buildManagerReportCard(makeRichInput({ players: academySquad }));
    assert.equal(academyCard.fingerprint.archetype, 'Academy Architect');

    const veteranSquad = Array.from({ length: 12 }, (_, idx) =>
      makePlayer(idx + 1, {
        age: idx < 8 ? 31 : 27,
        minutes: idx < 8 ? 2700 : 900,
        rating: 7.25,
        potential: 3.5,
        ability: 4.0,
        wagePw: 45000,
      }),
    );
    const winNowCard = buildManagerReportCard(makeRichInput({ players: veteranSquad }));
    assert.equal(winNowCard.fingerprint.archetype, 'Win-Now Tactician');
  });

  test('scores weak finances and poor league position lower than strong campaigns', () => {
    const strongCard = buildManagerReportCard(makeRichInput());
    const weakCard = buildManagerReportCard(
      makeRichInput({
        record: { played: 30, wins: 4, draws: 7, losses: 19, ppg: 0.63 },
        leagueStanding: {
          competitionName: 'Premier League',
          position: 20,
          totalTeams: 20,
          played: 30,
          points: 19,
          goalDiff: -36,
          rows: makeLeagueRows(),
        },
        finances: {
          balance: -15_000_000,
          wagePayrollWeekly: 260_000,
          wageBudgetWeekly: 200_000,
        },
        governance: {
          boardConfidence: { available: true, grade: 'E', summary: 'Disappointed' },
          supporterConfidence: { available: true, grade: 'F', summary: 'Furious' },
        },
        loanedOutGrades: [{ score: 42, rating: 6.3, minutes: 180 }],
      }),
    );

    assert.ok((strongCard.overallScore ?? 0) > (weakCard.overallScore ?? 0) + 20);
  });

  test('R817: marks results_vs_expectation unavailable on 0-played pre-season standings without board score', () => {
    const card = buildManagerReportCard(
      makeRichInput({
        record: { played: 0, wins: 0, draws: 0, losses: 0, ppg: null },
        leagueStanding: {
          competitionName: 'Premier League',
          position: 1,
          totalTeams: 20,
          played: 0,
          points: 0,
          goalDiff: 0,
          rows: makeLeagueRows().map((r) => ({ ...r, played: 0, points: 0 })),
        },
        governance: null,
      }),
    );

    const results = card.subjects.find((s) => s.id === 'results_vs_expectation');
    assert.ok(results);
    assert.equal(results.available, false);
    assert.equal(results.score, null);
    assert.equal(results.grade, null);
  });

  test('R817: marks finances_and_wages unavailable when payroll, balance, and recognized runway state are absent', () => {
    const card = buildManagerReportCard(
      makeRichInput({
        finances: {
          balance: null,
          wagePayrollWeekly: null,
          wageBudgetWeekly: 200_000,
        },
        bankBalance: null,
        runwayLabel: '--',
      }),
    );

    const finances = card.subjects.find((s) => s.id === 'finances_and_wages');
    assert.ok(finances);
    assert.equal(finances.available, false);
    assert.equal(finances.score, null);
    assert.equal(finances.grade, null);
  });

  test('R817: guards ability === 0, NaN minutes, and undecoded contracts in style fingerprint', () => {
    const players: PlayerRecord[] = [
      makePlayer(1, {
        age: 19,
        ability: 0,
        potential: 4.5,
        minutes: 1200,
        expires: '30/06/2030',
        contractExpiryMonths: 0,
      }),
      makePlayer(2, {
        age: 20,
        ability: 0,
        potential: 4.0,
        minutes: Number.NaN,
        expires: '--',
        contractExpiryMonths: 0,
      }),
      makePlayer(3, {
        age: 29,
        ability: 3.5,
        potential: 3.5,
        minutes: 1200,
        expires: '30/06/2030',
      }),
      makePlayer(4, {
        age: 26,
        ability: 3.0,
        potential: 3.5,
        minutes: 1000,
        expires: '--',
        contractExpiryMonths: undefined,
      }),
    ];

    const card = buildManagerReportCard(
      makeRichInput({
        saveDate: '15 Sep 2027',
        players,
      }),
    );

    const byId = Object.fromEntries(card.fingerprint.axes.map((a) => [a.id, a.value]));
    // Zero-ability players are excluded from withStars, so squad_growth is computed only from valid stars (3.5/3.5 & 3.0/3.5 -> avg headroom 0.25 -> 45), not pinned to 100
    assert.equal(byId.squad_growth, 45);
    // NaN minutes on player 2 does not zero out u21_minutes_share (1200 / 3400 * 270 = 95)
    assert.ok(byId.u21_minutes_share > 90);
    // Players 1 and 3 have decoded 30/06/2030 (> 18m from 15 Sep 2027), while players 2 and 4 have undecoded '--' contracts and are excluded -> 100% retention
    assert.equal(byId.core_retention, 100);
  });

  test('R834: gates overall grade, loanee copy, and match-dependent fingerprint axes under Fast Sync while preserving Full Sync zero-loan copy', () => {
    const zeroStatSquad = Array.from({ length: 14 }, (_, idx) =>
      makePlayer(idx + 1, {
        age: idx < 5 ? 20 : 27,
        minutes: 0,
        rating: null,
        goals: 0,
        assists: 0,
      }),
    );

    const fastWithLoanees = buildManagerReportCard(
      makeRichInput({
        players: zeroStatSquad,
        record: { played: 0, wins: 0, draws: 0, losses: 0, ppg: null },
        leagueStanding: null,
        governance: null,
        loanedOutGrades: [],
        rawLoaneeCount: 3,
        isFastSync: true,
      }),
    );

    assert.equal(fastWithLoanees.statsPending, true);
    assert.equal(fastWithLoanees.overallScore, null);
    assert.equal(fastWithLoanees.overallGrade, null);
    assert.equal(fastWithLoanees.strongest, null);
    assert.equal(fastWithLoanees.weakest, null);
    assert.equal(fastWithLoanees.fingerprint.statsPending, true);

    const loaneesSubject = fastWithLoanees.subjects.find((s) => s.id === 'loanees');
    assert.ok(loaneesSubject);
    assert.equal(loaneesSubject.available, false);
    assert.doesNotMatch(loaneesSubject.rationale, /No club-owned players currently out on loan\./i);
    assert.match(loaneesSubject.rationale, /3 loaned-out players detected.*Full Sync/i);

    const pendingAxisIds = fastWithLoanees.fingerprint.axes
      .filter((a) => a.pending)
      .map((a) => a.id);
    assert.deepEqual(pendingAxisIds, [
      'signing_hit_rate',
      'u21_minutes_share',
      'veteran_minutes_share',
    ]);

    const fastZeroLoanees = buildManagerReportCard(
      makeRichInput({
        players: zeroStatSquad,
        record: { played: 0, wins: 0, draws: 0, losses: 0, ppg: null },
        leagueStanding: null,
        governance: null,
        loanedOutGrades: [],
        rawLoaneeCount: 0,
        isFastSync: true,
      }),
    );
    const fastZeroLoaneesSubject = fastZeroLoanees.subjects.find((s) => s.id === 'loanees');
    assert.ok(fastZeroLoaneesSubject);
    assert.match(fastZeroLoaneesSubject.rationale, /await a Full Sync/i);
    assert.doesNotMatch(
      fastZeroLoaneesSubject.rationale,
      /No club-owned players currently out on loan\./i,
    );

    // Full Sync with genuinely zero loanees keeps the exact legacy no-loan rationale
    const fullZeroLoanees = buildManagerReportCard(
      makeRichInput({
        loanedOutGrades: [],
        rawLoaneeCount: 0,
        isFastSync: false,
      }),
    );
    assert.equal(fullZeroLoanees.statsPending, false);
    const fullLoaneesSubject = fullZeroLoanees.subjects.find((s) => s.id === 'loanees');
    assert.equal(fullLoaneesSubject?.rationale, 'No club-owned players currently out on loan.');
  });
});
