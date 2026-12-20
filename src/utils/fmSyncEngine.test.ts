import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCompetitiveSummary,
  computeFm27EngineMetrics,
  buildDynamicSetPieceRoutines,
  buildDynamicTrainingSchedule,
  pickBestPenaltyTaker,
  rankPenaltyTakers,
  rankSetPieceSpecialists,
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

test('R558: zero-attribute player never outranks encoded 8/20 outfielders or outputs fabricated 10 ratings', () => {
  const makeRatedOutfielder = (
    id: string,
    name: string,
    rating: number,
    preferredFoot: PlayerRecord['preferredFoot'],
  ): PlayerRecord => ({
    id,
    number: 10,
    name,
    age: 23,
    position: 'M (C)',
    ipRole: 'CM',
    oopRole: 'CM',
    ability: 3,
    potential: 3.5,
    wagePw: 1000,
    expires: '30/06/2029',
    status: 'Starter',
    apps: '5',
    minutes: 450,
    rating: 6.9,
    goals: 0,
    xG: 0,
    xGPer90: 0,
    assists: 0,
    xA: 0,
    xAPer90: 0,
    drbPer90: 0,
    prPassesPer90: 0,
    hdrPct: 50,
    intPer90: 1,
    tckPct: 70,
    personality: 'Balanced',
    nation: 'ENG',
    preferredFoot,
    attributes: {
      pace: rating,
      acceleration: rating,
      stamina: rating,
      jumpingReach: rating,
      determination: rating,
      passing: rating,
      finishing: rating,
      tackling: rating,
      firstTouch: rating,
      decisions: rating,
      workRate: rating,
      offTheBall: rating,
      heading: rating,
      bravery: rating,
      corners: rating,
      crossing: rating,
      technique: rating,
      positioning: rating,
      marking: rating,
      freeKicks: rating,
      longShots: rating,
      composure: rating,
      longThrows: rating,
      strength: rating,
      balance: rating,
      penalties: rating,
    },
    notes: '',
  });

  const encodedSquad = [
    makeRatedOutfielder('e1', 'Encoded Alpha', 8, 'Left'),
    makeRatedOutfielder('e2', 'Encoded Bravo', 8, 'Right'),
    makeRatedOutfielder('e3', 'Encoded Charlie', 8, 'Left'),
    makeRatedOutfielder('e4', 'Encoded Delta', 8, 'Right'),
    makeRatedOutfielder('e5', 'Encoded Echo', 8, 'Left'),
    makeRatedOutfielder('e6', 'Encoded Foxtrot', 8, 'Right'),
  ];
  const zeroPlayer = makeRatedOutfielder('z0', 'Unencoded Youth', 0, 'Either');
  zeroPlayer.minutes = 900; // Even with minutes played, unencoded player must rank last

  const squad = [zeroPlayer, ...encodedSquad];
  const uncapped = rankSetPieceSpecialists(squad);
  const summary = buildDynamicSetPieceRoutines(squad);

  // Unencoded player must rank last (index 6) in every full-squad pool and have null attributes (never 10)
  assert.equal(uncapped.aerialThreats.length, 7);
  assert.equal(uncapped.aerialThreats[6].name, 'Unencoded Youth');
  assert.equal(uncapped.aerialThreats[6].jumpingReach, null);
  assert.equal(uncapped.aerialThreats[6].heading, null);
  assert.equal(uncapped.aerialThreats[6].bravery, null);
  assert.equal(uncapped.aerialThreats[6].aerialScore, null);

  assert.equal(uncapped.directFreeKickTakers[6].name, 'Unencoded Youth');
  assert.equal(uncapped.directFreeKickTakers[6].freeKicks, null);
  assert.equal(uncapped.directFreeKickTakers[6].technique, null);
  assert.equal(uncapped.directFreeKickTakers[6].longShots, null);

  assert.equal(uncapped.wideFreeKickTakers[6].name, 'Unencoded Youth');
  assert.equal(uncapped.wideFreeKickTakers[6].crossing, null);
  assert.equal(uncapped.wideFreeKickTakers[6].passing, null);

  assert.equal(uncapped.longThrowTakers[6].name, 'Unencoded Youth');
  assert.equal(uncapped.longThrowTakers[6].longThrows, null);
  assert.equal(uncapped.longThrowTakers[6].strength, null);
  assert.equal(uncapped.longThrowTakers[6].balance, null);

  assert.equal(uncapped.defensiveMarkers[6].name, 'Unencoded Youth');
  assert.equal(uncapped.defensiveMarkers[6].marking, null);
  assert.equal(uncapped.defensiveMarkers[6].positioning, null);

  assert.equal(uncapped.penaltyTakers[6].name, 'Unencoded Youth');
  assert.equal(uncapped.penaltyTakers[6].penalties, null);
  assert.equal(uncapped.penaltyTakers[6].composure, null);
  assert.equal(uncapped.penaltyTakers[6].finishing, null);
  assert.equal(uncapped.penaltyTakers[6].score, null);

  // Display-sliced summary (6 or fewer entries) must never contain the unencoded player ahead of the 6 encoded players
  assert.ok(summary.aerialThreats.every((p) => p.name !== 'Unencoded Youth'));
  assert.ok(summary.leftFootTakers.every((p) => p.name !== 'Unencoded Youth'));
  assert.ok(summary.rightFootTakers.every((p) => p.name !== 'Unencoded Youth'));
  assert.ok(summary.directFreeKickTakers.every((p) => p.name !== 'Unencoded Youth'));
  assert.ok(summary.wideFreeKickTakers.every((p) => p.name !== 'Unencoded Youth'));
  assert.ok(summary.longThrowTakers.every((p) => p.name !== 'Unencoded Youth'));
  assert.ok(summary.defensiveMarkers.every((p) => p.name !== 'Unencoded Youth'));
  assert.ok(summary.penaltyTakers.every((p) => p.name !== 'Unencoded Youth'));

  // Never fabricate 10 anywhere for unencoded attributes
  for (const row of uncapped.aerialThreats) {
    assert.notEqual(row.jumpingReach, 10);
    assert.notEqual(row.heading, 10);
  }
  for (const row of uncapped.recoveryDefenders) {
    assert.notEqual(row.pace, 10);
    assert.notEqual(row.acceleration, 10);
  }
});

test('R558: thin squad with 5 healthy outfielders, 1 GK, and 1 injured striker strictly excludes GK and injured striker', () => {
  const makePlayer = (
    id: string,
    name: string,
    position: string,
    status: PlayerRecord['status'],
    attrVal: number,
  ): PlayerRecord => ({
    id,
    number: 1,
    name,
    age: 24,
    position,
    ipRole: position === 'GK' ? 'GK' : 'CM',
    oopRole: position === 'GK' ? 'GK' : 'CM',
    ability: 3.5,
    potential: 4,
    wagePw: 1200,
    expires: '30/06/2029',
    status,
    apps: '5',
    minutes: 450,
    rating: 7.0,
    goals: 1,
    xG: 0.5,
    xGPer90: 0.1,
    assists: 1,
    xA: 0.5,
    xAPer90: 0.1,
    drbPer90: 1,
    prPassesPer90: 4,
    hdrPct: 60,
    intPer90: 1.5,
    tckPct: 75,
    personality: 'Balanced',
    nation: 'ENG',
    attributes: {
      pace: attrVal,
      acceleration: attrVal,
      stamina: attrVal,
      jumpingReach: attrVal,
      determination: attrVal,
      passing: attrVal,
      finishing: attrVal,
      tackling: attrVal,
      firstTouch: attrVal,
      decisions: attrVal,
      workRate: attrVal,
      offTheBall: attrVal,
      heading: attrVal,
      bravery: attrVal,
      corners: attrVal,
      crossing: attrVal,
      technique: attrVal,
      positioning: attrVal,
      marking: attrVal,
      freeKicks: attrVal,
      longShots: attrVal,
      composure: attrVal,
      longThrows: attrVal,
      strength: attrVal,
      balance: attrVal,
      penalties: attrVal,
    },
    notes: '',
  });

  const thinSquad: PlayerRecord[] = [
    makePlayer('gk1', 'Giant Keeper', 'GK', 'Starter', 20),
    makePlayer('inj1', 'Injured Striker', 'ST (C)', 'Injured', 20),
    makePlayer('o1', 'Healthy One', 'D (C)', 'Starter', 14),
    makePlayer('o2', 'Healthy Two', 'D (L)', 'Starter', 13),
    makePlayer('o3', 'Healthy Three', 'M (C)', 'Starter', 12),
    makePlayer('o4', 'Healthy Four', 'AM (R)', 'Starter', 11),
    makePlayer('o5', 'Healthy Five', 'ST (C)', 'Starter', 10),
  ];

  const uncapped = rankSetPieceSpecialists(thinSquad);
  const summary = buildDynamicSetPieceRoutines(thinSquad);

  const bannedNames = new Set(['Giant Keeper', 'Injured Striker']);
  const allSpecialistNames = [
    ...uncapped.aerialThreats.map((p) => p.name),
    ...uncapped.leftFootTakers.map((p) => p.name),
    ...uncapped.rightFootTakers.map((p) => p.name),
    ...uncapped.recoveryDefenders.map((p) => p.name),
    ...uncapped.directFreeKickTakers.map((p) => p.name),
    ...uncapped.wideFreeKickTakers.map((p) => p.name),
    ...uncapped.longThrowTakers.map((p) => p.name),
    ...uncapped.defensiveMarkers.map((p) => p.name),
    ...uncapped.penaltyTakers.map((p) => p.name),
  ];

  assert.equal(uncapped.aerialThreats.length, 5);
  assert.ok(allSpecialistNames.every((name) => !bannedNames.has(name)));

  const serialized = JSON.stringify(summary);
  assert.doesNotMatch(serialized, /Giant Keeper|Injured Striker/);

  // Squad with zero healthy outfielders returns empty summary cleanly without throwing
  const noOutfield = buildDynamicSetPieceRoutines([
    makePlayer('gk1', 'Giant Keeper', 'GK', 'Starter', 20),
    makePlayer('inj1', 'Injured Striker', 'ST (C)', 'Injured', 20),
  ]);
  assert.equal(noOutfield.routines.length, 0);
  assert.equal(noOutfield.aerialThreats.length, 0);
});

test('R560: buildDynamicSetPieceRoutines, rankSetPieceSpecialists, and rankPenaltyTakers exclude trialists even on thin squads', () => {
  const makePlayer = (
    id: string,
    name: string,
    position: string,
    attrVal: number,
    overrides: Partial<PlayerRecord> = {},
  ): PlayerRecord => ({
    id,
    number: 1,
    name,
    position,
    apps: '10',
    minutes: 900,
    rating: 7.0,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.15,
    assists: 1,
    xA: 1.0,
    xAPer90: 0.1,
    drbPer90: 1.0,
    prPassesPer90: 3.0,
    hdrPct: 60,
    intPer90: 1.5,
    tckPct: 75,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    condition: 95,
    expires: '2028-06-30',
    nation: 'Belgium',
    wagePw: 1000,
    status: 'Starter',
    ipRole: 'Central Midfielder',
    oopRole: 'Screening Central Midfielder',
    attributes: {
      pace: attrVal,
      acceleration: attrVal,
      stamina: attrVal,
      jumpingReach: attrVal,
      determination: attrVal,
      passing: attrVal,
      finishing: attrVal,
      tackling: attrVal,
      firstTouch: attrVal,
      decisions: attrVal,
      workRate: attrVal,
      offTheBall: attrVal,
      heading: attrVal,
      bravery: attrVal,
      corners: attrVal,
      crossing: attrVal,
      technique: attrVal,
      positioning: attrVal,
      marking: attrVal,
      freeKicks: attrVal,
      longShots: attrVal,
      composure: attrVal,
      longThrows: attrVal,
      strength: attrVal,
      balance: attrVal,
      penalties: attrVal,
    },
    notes: '',
    ...overrides,
  });

  // Fewer than 6 outfielders to ensure the thin-squad fallback pool also excludes trialists
  const thinSquadWithTrialist: PlayerRecord[] = [
    makePlayer('t1', 'Super Trialist', 'ST (C)', 20, { onTrial: true }),
    makePlayer('o1', 'Club One', 'D (C)', 13),
    makePlayer('o2', 'Club Two', 'D (L)', 12, { preferredFoot: 'Left' }),
    makePlayer('o3', 'Loanee Three', 'M (C)', 14, { onLoan: true }),
  ];

  const summary = buildDynamicSetPieceRoutines(thinSquadWithTrialist);
  const uncapped = rankSetPieceSpecialists(thinSquadWithTrialist);
  const penalties = rankPenaltyTakers(thinSquadWithTrialist);
  const bestPen = pickBestPenaltyTaker(thinSquadWithTrialist);

  assert.doesNotMatch(JSON.stringify(summary), /Super Trialist/);
  assert.doesNotMatch(JSON.stringify(uncapped), /Super Trialist/);
  assert.equal(
    penalties.some((p) => p.name === 'Super Trialist'),
    false,
  );
  assert.equal(bestPen?.name, 'Loanee Three', 'Incoming loan player must remain eligible');

  // Trialist-only squad returns empty summary cleanly
  const trialistOnly = buildDynamicSetPieceRoutines([
    makePlayer('t1', 'Super Trialist', 'ST (C)', 20, { onTrial: true }),
  ]);
  assert.equal(trialistOnly.routines.length, 0);
  assert.equal(trialistOnly.aerialThreats.length, 0);
  assert.equal(trialistOnly.penaltyTakers.length, 0);
  assert.equal(
    rankPenaltyTakers([makePlayer('t1', 'Super Trialist', 'ST (C)', 20, { onTrial: true })]).length,
    0,
  );
});

test('R615: computeFm27EngineMetrics returns null indices when physical attributes are unencoded 0', () => {
  const zeroAttrPlayer = {
    attributes: {
      pace: 0,
      acceleration: 0,
      jumpingReach: 0,
      heading: 0,
      stamina: 0,
      naturalFitness: 0,
    },
  } as PlayerRecord;

  const metrics = computeFm27EngineMetrics(zeroAttrPlayer);
  assert.equal(metrics.speedIndex, null);
  assert.equal(metrics.aerialIndex, null);
  assert.equal(metrics.staminaIndex, null);
  assert.equal(metrics.physicalEngineScore, null);

  // Partial attributes compute only the indices with decoded inputs
  const partialPlayer = {
    attributes: {
      pace: 14,
      acceleration: 16,
      jumpingReach: 0,
      heading: 0,
      stamina: 12,
      naturalFitness: 0,
    },
  } as PlayerRecord;
  const partial = computeFm27EngineMetrics(partialPlayer);
  assert.equal(partial.speedIndex, 75);
  assert.equal(partial.aerialIndex, null);
  assert.equal(partial.staminaIndex, 60);
  assert.equal(partial.physicalEngineScore, null);
});

test('R615: buildDynamicTrainingSchedule detects three-day double-gameweek congestion on dateDmy-only fixtures', () => {
  const schedule = buildDynamicTrainingSchedule('10/09/2026', [
    {
      dateIso: null,
      dateDmy: '12/09/2026',
      competition: 'Premier League',
      opponent: 'Arsenal',
      venue: 'H',
    },
    {
      dateIso: null,
      dateDmy: '15/09/2026',
      competition: 'Champions League',
      opponent: 'Inter Milan',
      venue: 'A',
    },
    {
      dateIso: null,
      dateDmy: '22/09/2026',
      competition: 'Premier League',
      opponent: 'Everton',
      venue: 'H',
    },
  ]);

  assert.equal(schedule.length, 3);
  assert.equal(schedule[1].week, 'Double-GW Buffer (3d turnaround)');
  assert.match(schedule[1].fixtureContext, /CONGESTED GW — vs Inter Milan/);
  assert.equal(schedule[2].week, 'Fixture Block #3 (7d window)');
});
