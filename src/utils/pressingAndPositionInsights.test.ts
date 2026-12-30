import test from 'node:test';
import assert from 'node:assert/strict';
import type { MatchLogEntry, PlayerRecord } from '../types/fm27';
import type { LastMatchTacticBlueprint } from '../types/fmSave';
import {
  buildSquadPressingLeaderboard,
  formatSquadPressingForAnalyst,
  summarizeRecentMatchPositions,
} from './pressingAndPositionInsights.ts';
import { buildPlayVsInstructionsReport } from './tacticalPlayAndDepth.ts';

function mkPlayer(overrides: Partial<PlayerRecord>): PlayerRecord {
  return {
    id: 'p1',
    number: 9,
    name: 'Test Player',
    position: 'ST',
    apps: '8',
    minutes: 720,
    rating: 7.1,
    goals: 4,
    xG: 3.2,
    xGPer90: 0.4,
    assists: 1,
    xA: 0.9,
    xAPer90: 0.11,
    drbPer90: 1.2,
    prPassesPer90: 2.0,
    hdrPct: 45,
    intPer90: 0.8,
    tckPct: 62,
    personality: 'Balanced',
    age: 23,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2028',
    nation: 'BEL',
    wagePw: 450,
    status: 'Starter',
    ipRole: 'Centre Forward',
    oopRole: 'Centre Forward',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 11,
      determination: 14,
      passing: 12,
      finishing: 12,
      tackling: 10,
      firstTouch: 12,
      decisions: 12,
      workRate: 14,
      offTheBall: 13,
    },
    ...overrides,
  } as PlayerRecord;
}

function mkMatch(id: string): MatchLogEntry {
  return {
    id,
    eventNumber: 1,
    date: '2027-09-20',
    competition: 'Belgian National Division 1',
    opponent: 'KVK Tienen',
    venue: 'H',
    result: 'W',
    score: '2-0',
    xGFor: 1.85,
    xGAgainst: 0.72,
    possession: 56,
    passCompletion: 84,
    shotsFor: '14 (6)',
    shotsAgainst: '7 (2)',
    cccFor: 2,
    cccAgainst: 1,
    goalTimeline: '',
    potm: 'Test Player',
    defensiveWatchpoints: '',
    tacticalAudit: '',
  };
}

function mkHighPressTactic(): LastMatchTacticBlueprint {
  return {
    tacticName: '4-2-3-1 High Press',
    inPossessionFormation: '4-2-3-1',
    outOfPossessionFormation: '4-4-2',
    mentality: 'Positive',
    teamInstructions: {
      mentality: 'Positive',
      passingDirectness: 'Shorter',
      pressingIntensity: 'Much More Often',
      inPossession: ['Play Out of Defence'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['Counter-Press', 'High Press'],
    },
    slots: [],
  } as unknown as LastMatchTacticBlueprint;
}

test('R113/R397: buildSquadPressingLeaderboard ranks outfielders including active incoming loans, excludes GK/trialists/missing, and formats Analyst summary', () => {
  const empty = buildSquadPressingLeaderboard([mkPlayer({ id: 'p0' })]);
  assert.equal(empty.rows.length, 0);
  assert.equal(empty.teamAvgPressuresPer90, null);
  assert.equal(formatSquadPressingForAnalyst(empty), null);

  const players = [
    mkPlayer({
      id: 'gk1',
      name: 'Keeper One',
      position: 'GK',
      pressuresAttempted: 12,
      pressuresCompleted: 10,
      pressuresPer90: 2.0,
      pressureSuccessPct: 83,
    }),
    mkPlayer({
      id: 'trial1',
      name: 'Trialist Mid',
      position: 'CM',
      onTrial: true,
      pressuresAttempted: 80,
      pressuresCompleted: 40,
      pressuresPer90: 14.0,
      pressureSuccessPct: 50,
    }),
    mkPlayer({
      id: 'loan1',
      name: 'Loaned In Presser',
      position: 'CM',
      onLoan: true,
      minutes: 540,
      pressuresAttempted: 72,
      pressuresCompleted: 36,
      pressuresPer90: 12.0,
      pressureSuccessPct: 50,
    }),
    mkPlayer({
      id: 'p1',
      name: 'Quinten Boudry',
      position: 'CM',
      minutes: 720,
      pressuresAttempted: 48,
      pressuresCompleted: 24,
      pressuresPer90: 6.0,
      pressureSuccessPct: 50,
    }),
    mkPlayer({
      id: 'p2',
      name: 'Mbey Epolo',
      position: 'ST',
      minutes: 540,
      pressuresAttempted: 54,
      pressuresCompleted: 30,
      pressuresPer90: 9.0,
      pressureSuccessPct: 56,
    }),
    mkPlayer({
      id: 'p3',
      name: 'Brendan Schoonbaert',
      position: 'DC',
      minutes: 720,
      pressuresAttempted: 24,
      pressuresCompleted: 10,
      pressuresPer90: 3.0,
      pressureSuccessPct: 42,
    }),
  ];

  const board = buildSquadPressingLeaderboard(players);
  assert.equal(board.totalPlayersWithData, 4);
  assert.equal(board.rows[0].name, 'Loaned In Presser');
  assert.equal(board.rows[1].name, 'Mbey Epolo');
  assert.equal(board.rows[2].name, 'Quinten Boudry');
  assert.equal(board.rows[3].name, 'Brendan Schoonbaert');
  assert.equal(board.teamAvgPressuresPer90, 7.1);
  assert.equal(board.teamAvgSuccessPct, 51);
  assert.match(board.headline, /Loaned In Presser leads the press at 12\.0\/90 \(50% won\)/);

  const analystLine = formatSquadPressingForAnalyst(board);
  assert.ok(analystLine);
  assert.match(analystLine, /PRESSING LEADERS \(4 outfielders · avg 7\.1\/90, 51% won\)/);
  assert.match(analystLine, /1\. Loaned In Presser \(CM\) 12\.0\/90 \(50%\)/);
});

test('R113: buildPlayVsInstructionsReport adds Pressing Execution check when squad pressing data is decoded', () => {
  const matches = [mkMatch('m1'), mkMatch('m2'), mkMatch('m3')];

  // Low pressing volume under High Press -> mismatch
  const lowPressSquad = [
    mkPlayer({
      id: 'a',
      name: 'A',
      minutes: 540,
      pressuresAttempted: 6,
      pressuresCompleted: 2,
      pressuresPer90: 1.0,
      pressureSuccessPct: 33,
    }),
    mkPlayer({
      id: 'b',
      name: 'B',
      minutes: 540,
      pressuresAttempted: 9,
      pressuresCompleted: 3,
      pressuresPer90: 1.5,
      pressureSuccessPct: 33,
    }),
    mkPlayer({
      id: 'c',
      name: 'C',
      minutes: 540,
      pressuresAttempted: 12,
      pressuresCompleted: 4,
      pressuresPer90: 2.0,
      pressureSuccessPct: 33,
    }),
  ];
  const lowReport = buildPlayVsInstructionsReport(matches, mkHighPressTactic(), lowPressSquad);
  const lowPressCheck = lowReport.checks.find((c) => c.id === 'pressing');
  assert.ok(lowPressCheck);
  assert.equal(lowPressCheck.status, 'mismatch');
  assert.match(lowPressCheck.verdict, /asked for a high press/i);

  // Strong pressing volume & success under High Press -> aligned
  const strongPressSquad = [
    mkPlayer({
      id: 'a',
      name: 'A',
      minutes: 540,
      pressuresAttempted: 42,
      pressuresCompleted: 21,
      pressuresPer90: 7.0,
      pressureSuccessPct: 50,
    }),
    mkPlayer({
      id: 'b',
      name: 'B',
      minutes: 540,
      pressuresAttempted: 36,
      pressuresCompleted: 18,
      pressuresPer90: 6.0,
      pressureSuccessPct: 50,
    }),
    mkPlayer({
      id: 'c',
      name: 'C',
      minutes: 540,
      pressuresAttempted: 30,
      pressuresCompleted: 15,
      pressuresPer90: 5.0,
      pressureSuccessPct: 50,
    }),
  ];
  const strongReport = buildPlayVsInstructionsReport(
    matches,
    mkHighPressTactic(),
    strongPressSquad,
  );
  const strongPressCheck = strongReport.checks.find((c) => c.id === 'pressing');
  assert.ok(strongPressCheck);
  assert.equal(strongPressCheck.status, 'aligned');
  assert.match(strongPressCheck.observedLabel, /6\.0\/90 avg · 50% won/);
});

test('R113: summarizeRecentMatchPositions aggregates real positions and returns null when absent', () => {
  assert.equal(summarizeRecentMatchPositions(undefined).label, null);
  assert.equal(
    summarizeRecentMatchPositions([
      { date: '2027-09-10', rating: 7.1, goals: 0, assists: 0 },
      { date: '2027-09-17', rating: 7.4, goals: 1, assists: 0, position: 'UNKNOWN' },
    ]).label,
    null,
  );

  const summary = summarizeRecentMatchPositions([
    { date: '2027-09-01', rating: 7.2, goals: 1, assists: 0, position: 'ST' },
    { date: '2027-09-08', rating: 6.9, goals: 0, assists: 1, position: 'AMR' },
    { date: '2027-09-15', rating: 7.8, goals: 2, assists: 0, position: 'ST' },
    { date: '2027-09-22', rating: 7.3, goals: 0, assists: 0, position: 'ST' },
  ]);
  assert.equal(summary.totalWithPosition, 4);
  assert.equal(summary.label, 'Played recently: ST ×3, AMR');
});

test('R113: buildSquadPressingLeaderboard handles missing completion counts, zero minutes, tie-breakers, and fallback position', () => {
  const players = [
    mkPlayer({
      id: 'z1',
      name: 'Zeno',
      position: '',
      minutes: 0,
      pressuresAttempted: 20,
      pressuresPer90: 8.0,
      attributes: undefined as unknown as PlayerRecord['attributes'],
    }),
    mkPlayer({
      id: 'a1',
      name: 'Aron',
      position: 'CM',
      minutes: Number.NaN,
      pressuresAttempted: 20,
      pressuresPer90: 8.0,
    }),
    mkPlayer({
      id: 'b1',
      name: 'Bram',
      position: 'DM',
      minutes: 0,
      pressuresAttempted: 30,
      pressuresPer90: 8.0,
    }),
  ];

  const board = buildSquadPressingLeaderboard(players);
  assert.equal(board.totalPlayersWithData, 3);
  assert.equal(board.teamAvgPressuresPer90, 8);
  assert.equal(board.teamAvgSuccessPct, null);
  assert.equal(board.rows[0].name, 'Bram');
  assert.equal(board.rows[1].name, 'Aron');
  assert.equal(board.rows[2].name, 'Zeno');
  assert.equal(board.rows[2].position, '--');
  assert.equal(board.rows[2].workRate, 0);
  assert.match(board.headline, /Bram leads the press at 8\.0\/90 · Outfield avg 8\.0\/90 across 3/);

  const analystLine = formatSquadPressingForAnalyst(board);
  assert.ok(analystLine);
  assert.match(analystLine, /PRESSING LEADERS \(3 outfielders · avg 8\.0\/90\): 1\. Bram/);

  // Computed successPct fallback when pressureSuccessPct is omitted but pressuresCompleted is present
  const derivedBoard = buildSquadPressingLeaderboard([
    mkPlayer({
      id: 'd1',
      name: 'Daan',
      minutes: 180,
      pressuresAttempted: 20,
      pressuresCompleted: 11,
      pressuresPer90: 10.0,
    }),
  ]);
  assert.equal(derivedBoard.rows[0].pressureSuccessPct, 55);
  assert.equal(derivedBoard.teamAvgSuccessPct, 55);
});

test('R921: buildSquadPressingLeaderboard filters zero-minute players from minute-weighted average and aligns headline count', () => {
  // Mixed fallback pool (< 3 qualified): one 90-minute player and one 0-minute player
  const mixedBoard = buildSquadPressingLeaderboard([
    mkPlayer({
      id: 'm1',
      name: 'Active Presser',
      position: 'CM',
      minutes: 90,
      pressuresAttempted: 20,
      pressuresCompleted: 10,
      pressuresPer90: 20.0,
      pressureSuccessPct: 50,
    }),
    mkPlayer({
      id: 'm2',
      name: 'Zero Minute Presser',
      position: 'ST',
      minutes: 0,
      pressuresAttempted: 180,
      pressuresCompleted: 90,
      pressuresPer90: 18.0,
      pressureSuccessPct: 50,
    }),
  ]);

  assert.equal(mixedBoard.totalPlayersWithData, 2);
  assert.equal(mixedBoard.teamAvgPressuresPer90, 20.0);
  assert.match(mixedBoard.headline, /Outfield avg 20\.0\/90, 50% won across 1 player\./);

  // All-zero-minute fallback pool uses unweighted mean across pool
  const allZeroBoard = buildSquadPressingLeaderboard([
    mkPlayer({
      id: 'z1',
      name: 'Zero One',
      position: 'CM',
      minutes: 0,
      pressuresAttempted: 40,
      pressuresPer90: 12.0,
    }),
    mkPlayer({
      id: 'z2',
      name: 'Zero Two',
      position: 'ST',
      minutes: 0,
      pressuresAttempted: 20,
      pressuresPer90: 8.0,
    }),
  ]);
  assert.equal(allZeroBoard.teamAvgPressuresPer90, 10.0);
  assert.equal(allZeroBoard.teamAvgSuccessPct, null);
  assert.match(allZeroBoard.headline, /Outfield avg 10\.0\/90 across 2 players\./);

  // Qualified pool (>= 3 players with >= 90 minutes) excludes 0-minute players and weights across all 3
  const qualifiedBoard = buildSquadPressingLeaderboard([
    mkPlayer({
      id: 'q1',
      name: 'Qual One',
      position: 'CM',
      minutes: 180,
      pressuresAttempted: 24,
      pressuresCompleted: 12,
      pressuresPer90: 12.0,
    }),
    mkPlayer({
      id: 'q2',
      name: 'Qual Two',
      position: 'ST',
      minutes: 180,
      pressuresAttempted: 20,
      pressuresCompleted: 10,
      pressuresPer90: 10.0,
    }),
    mkPlayer({
      id: 'q3',
      name: 'Qual Three',
      position: 'DM',
      minutes: 180,
      pressuresAttempted: 16,
      pressuresCompleted: 8,
      pressuresPer90: 8.0,
    }),
    mkPlayer({
      id: 'q0',
      name: 'Zero Ignored',
      position: 'LW',
      minutes: 0,
      pressuresAttempted: 200,
      pressuresPer90: 25.0,
    }),
  ]);
  assert.equal(qualifiedBoard.totalPlayersWithData, 3);
  assert.equal(qualifiedBoard.teamAvgPressuresPer90, 10.0);
  assert.match(qualifiedBoard.headline, /Outfield avg 10\.0\/90, 50% won across 3 players\./);
});
