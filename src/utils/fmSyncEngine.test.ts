import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCompetitiveSummary,
  computeFm27EngineMetrics,
  buildDynamicSetPieceRoutines,
  buildDynamicTrainingSchedule,
  pickBestPenaltyTaker,
  rankPenaltyTakers,
} from './fmSyncEngine';
import { MatchLogEntry, PlayerRecord } from '../types/fm27';

test('computeCompetitiveSummary calculates exact league points and xG differential', () => {
  const sampleMatches: MatchLogEntry[] = [
    {
      id: 'md1',
      eventNumber: 1,
      date: '28/08/2027',
      competition: 'League MD1',
      opponent: 'Club A',
      venue: 'H',
      result: 'W',
      score: '2 - 0',
      xGFor: 1.8,
      xGAgainst: 1.06,
      possession: 48,
      shotsFor: '10 (3)',
      shotsAgainst: '16 (4)',
      cccFor: 2,
      cccAgainst: 0,
      passCompletion: 84,
      goalTimeline: '58m, 90+3m',
      potm: 'Player A (8.90)',
      defensiveWatchpoints: 'Clean sheet',
      tacticalAudit: 'Counter win',
    },
    {
      id: 'md2',
      eventNumber: 2,
      date: '05/09/2027',
      competition: 'League MD2',
      opponent: 'Club B',
      venue: 'A',
      result: 'L',
      score: '1 - 2',
      xGFor: 0.63,
      xGAgainst: 1.37,
      possession: 42,
      shotsFor: '5 (3)',
      shotsAgainst: '14 (7)',
      cccFor: 1,
      cccAgainst: 1,
      passCompletion: 80,
      goalTimeline: '47m',
      potm: 'Player B (7.20)',
      defensiveWatchpoints: 'Balanced build-up fix at HT',
      tacticalAudit: 'Won 2nd half 1-0',
    },
  ];

  const summary = computeCompetitiveSummary(sampleMatches);
  assert.equal(summary.played, 2);
  assert.equal(summary.wins, 1);
  assert.equal(summary.losses, 1);
  assert.equal(summary.points, 3);
  assert.equal(summary.totalXgFor, 2.43);
  assert.equal(summary.totalXgAgainst, 2.43);
  assert.equal(summary.xgDiff, 0);
});

test('buildDynamicSetPieceRoutines and buildDynamicTrainingSchedule compute rankings and schedules strictly from imported squad', () => {
  const makePlayer = (
    id: string,
    num: number,
    name: string,
    position: string,
    overrides: Partial<PlayerRecord['attributes']> = {},
    extra: Partial<PlayerRecord> = {},
  ): PlayerRecord => ({
    id,
    number: num,
    name,
    age: 24,
    position,
    ipRole: 'CM',
    oopRole: 'CM',
    ability: 3.5,
    potential: 4.0,
    wagePw: 1200,
    expires: '30/06/2029',
    status: 'Starter',
    apps: '5',
    minutes: 450,
    rating: 7.1,
    goals: 1,
    xG: 0.8,
    xGPer90: 0.16,
    assists: 1,
    xA: 0.6,
    xAPer90: 0.12,
    drbPer90: 1.0,
    prPassesPer90: 4.5,
    hdrPct: 65,
    intPer90: 1.8,
    tckPct: 80,
    personality: 'Balanced',
    nation: 'BEL',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 12,
      jumpingReach: 12,
      determination: 14,
      passing: 13,
      finishing: 11,
      tackling: 12,
      firstTouch: 13,
      decisions: 13,
      workRate: 13,
      offTheBall: 12,
      heading: 12,
      corners: 10,
      crossing: 11,
      technique: 12,
      ...overrides,
    },
    notes: 'Live save player',
    ...extra,
  });

  const squad: PlayerRecord[] = [
    makePlayer('gk1', 1, 'Keeper One', 'GK', { jumpingReach: 14 }),
    makePlayer('cb1', 4, 'Tower CB', 'D (C)', {
      jumpingReach: 17,
      heading: 16,
      tackling: 15,
      stamina: 14,
    }),
    makePlayer('cb2', 5, 'Partner CB', 'D (C)', {
      jumpingReach: 15,
      heading: 15,
      tackling: 14,
      stamina: 13,
    }),
    makePlayer('st1', 9, 'Target Striker', 'ST (C)', {
      jumpingReach: 15,
      heading: 14,
      finishing: 16,
      stamina: 13,
    }),
    makePlayer('lb1', 3, 'Speed LB', 'D (L)', {
      pace: 16,
      acceleration: 16,
      stamina: 14,
      tackling: 13,
    }),
    makePlayer(
      'cm1',
      8,
      'Left Foot Playmaker',
      'M (C)',
      {
        passing: 16,
        corners: 16,
        crossing: 15,
        technique: 16,
        stamina: 11,
      },
      { leftFoot: 20, rightFoot: 10, preferredFoot: 'Left' },
    ),
    makePlayer(
      'cm2',
      10,
      'Right Foot Creator',
      'AM (C)',
      {
        passing: 15,
        corners: 15,
        crossing: 15,
        technique: 15,
        stamina: 8,
      },
      { leftFoot: 10, rightFoot: 20, preferredFoot: 'Right' },
    ),
  ];

  const setPieces = buildDynamicSetPieceRoutines(squad);
  assert.equal(setPieces.aerialThreats[0].name, 'Tower CB');
  assert.equal(setPieces.leftFootTakers[0].name, 'Left Foot Playmaker');
  assert.equal(setPieces.rightFootTakers[0].name, 'Right Foot Creator');
  assert.equal(setPieces.recoveryDefenders[0].name, 'Speed LB');
  assert.equal(setPieces.routines.length, 11);
  assert.equal(new Set(setPieces.routines.map((r) => r.category)).size, 10);
  assert.ok(setPieces.directFreeKickTakers.length > 0);
  assert.ok(setPieces.wideFreeKickTakers.length > 0);
  assert.ok(setPieces.longThrowTakers.length > 0);
  assert.ok(setPieces.defensiveMarkers.length > 0);
  assert.ok(setPieces.penaltyTakers.length > 0);

  // Shared penalty taker helper matches Set Pieces penalty ladder
  const bestPen = pickBestPenaltyTaker(squad);
  assert.equal(bestPen?.name, setPieces.penaltyTakers[0].name);
  assert.equal(rankPenaltyTakers([]).length, 0);
  assert.equal(pickBestPenaltyTaker([]), null);

  // Defending routines must not double-assign top aerial players (a1/a2/a3) into marker slots (m1/m2/m3)
  const top3AerialNames = new Set(setPieces.aerialThreats.slice(0, 3).map((t) => t.name));
  for (const routineId of [
    'defending-fk-direct',
    'defending-fk-wide',
    'defending-fk-indirect',
    'defending-throw-ins',
  ]) {
    const routine = setPieces.routines.find((r) => r.id === routineId);
    assert.ok(routine, `Expected defending routine ${routineId}`);
    for (const assignment of routine.assignments) {
      if (/^M\d/.test(assignment.code)) {
        const assignedName = assignment.player.split(' (')[0];
        assert.equal(
          top3AerialNames.has(assignedName),
          false,
          `${routineId} slot ${assignment.code} double-assigned aerial player ${assignedName}`,
        );
      }
    }
  }

  // Zero raw CA/PA in any generated routine text
  const serialized = JSON.stringify(setPieces);
  assert.doesNotMatch(
    serialized,
    /\b(?:current_ability|potential_ability|raw CA|raw PA|CA\/PA)\b/i,
  );

  const schedule = buildDynamicTrainingSchedule('24/10/2027', [
    {
      dateIso: '2027-10-30',
      dateDmy: '30/10/2027',
      competition: 'Premier League',
      opponent: 'Newcastle United',
      venue: 'A',
    },
    {
      dateIso: '2027-11-02',
      dateDmy: '02/11/2027',
      competition: 'Carabao Cup',
      opponent: 'Chelsea',
      venue: 'H',
    },
  ]);
  assert.equal(schedule.length, 2);
  assert.match(schedule[0].fixtureContext, /Newcastle United/);
  assert.match(schedule[1].fixtureContext, /CONGESTED GW — vs Chelsea/);
});

test('computeFm27EngineMetrics computes transparent 0-100 attribute-based physical indexes', () => {
  const mockPlayer = {
    attributes: {
      pace: 15,
      acceleration: 15,
      jumpingReach: 14,
      heading: 12,
      stamina: 7,
      naturalFitness: 11,
      determination: 12,
      passing: 9,
      finishing: 7,
      tackling: 9,
      firstTouch: 10,
      decisions: 10,
      workRate: 13,
      offTheBall: 7,
    },
  } as PlayerRecord;

  const metrics = computeFm27EngineMetrics(mockPlayer);
  assert.equal(metrics.speedIndex, 75);
  assert.equal(metrics.aerialIndex, 67);
  assert.equal(metrics.staminaIndex, 41);
  assert.equal(metrics.physicalEngineScore, 66);

  // Higher physical attributes produce strictly higher indexes bounded to 0–100
  const elitePlayer = {
    attributes: {
      ...mockPlayer.attributes,
      pace: 20,
      acceleration: 20,
      jumpingReach: 20,
      heading: 20,
      stamina: 20,
      naturalFitness: 20,
    },
  } as PlayerRecord;
  const elite = computeFm27EngineMetrics(elitePlayer);
  assert.equal(elite.speedIndex, 100);
  assert.equal(elite.aerialIndex, 100);
  assert.equal(elite.staminaIndex, 100);
  assert.equal(elite.physicalEngineScore, 100);
});
