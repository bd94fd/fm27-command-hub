import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27.ts';
import {
  computeTouchlineAttributeFit,
  evaluateDualPhaseRoles,
  FM27_TOUCHLINE_ROLES,
  recommendTrainingFromEffectiveness,
  scoreTouchlineRole,
  type DualPhasePlayerProfile,
  type DualPhaseRoleScore,
  type TouchlineRoleDefinition,
} from './dualPhaseRoleEngine.ts';

const RETIRED_FM24_ROLE_RE =
  /\b(mezzala|enganche|trequartista|carrilero|raumdeuter|segundo volante)\b/i;

function makeStriker(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'st1',
    uid: 501,
    number: 9,
    name: 'Test Striker',
    age: 22,
    position: 'ST',
    positionRatings: { ST: 20, MC: 4 },
    ability: 3.5,
    potential: 4.5,
    wagePw: 1200,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    condition: 95,
    morale: 'Good',
    apps: '12',
    minutes: 1000,
    goals: 8,
    xG: 7.1,
    xGPer90: 0.64,
    assists: 2,
    xA: 1.9,
    xAPer90: 0.17,
    drbPer90: 2.0,
    prPassesPer90: 2.5,
    hdrPct: 48,
    intPer90: 0.4,
    tckPct: 55,
    rating: 7.3,
    notes: '',
    attributes: {
      pace: 16,
      acceleration: 16,
      finishing: 15,
      offTheBall: 15,
      composure: 14,
      anticipation: 14,
      firstTouch: 14,
      dribbling: 14,
      workRate: 15,
      stamina: 15,
      decisions: 13,
      determination: 15,
      tackling: 8,
      strength: 13,
      jumpingReach: 13,
      agility: 14,
      balance: 13,
      teamwork: 14,
      aggression: 13,
      passing: 12,
      technique: 13,
      heading: 13,
    },
    ...overrides,
  };
}

test('FM27_TOUCHLINE_ROLES catalog contains both IP and OOP roles and zero retired FM24 roles', () => {
  const inRoles = FM27_TOUCHLINE_ROLES.filter((r) => r.phase === 'in');
  const outRoles = FM27_TOUCHLINE_ROLES.filter((r) => r.phase === 'out');
  assert.ok(inRoles.length > 0);
  assert.ok(outRoles.length > 0);
  for (const role of FM27_TOUCHLINE_ROLES) {
    assert.equal(
      RETIRED_FM24_ROLE_RE.test(role.name),
      false,
      `Retired FM24 role leaked into catalog: ${role.name}`
    );
  }
});

test('computeTouchlineAttributeFit weights priority 3x vs supporting 1x and returns null on empty attributes', () => {
  const role = {
    name: 'Test Role',
    phase: 'in' as const,
    position_groups: ['Striker'],
    priority: ['Pace'],
    supporting: ['Finishing'],
  };
  // (3*20 + 1*1) / 4 = 15.25 -> ((15.25 - 1)/19)*100 = 75.0
  assert.equal(
    computeTouchlineAttributeFit(role, { pace: 20, finishing: 1 } as PlayerRecord['attributes']),
    75
  );
  assert.equal(computeTouchlineAttributeFit(role, {} as PlayerRecord['attributes']), null);
});

test('scoreTouchlineRole and evaluateDualPhaseRoles alias ST <-> STC and enforce PosFam >= 15 gate', () => {
  const striker = makeStriker({ positionRatings: { ST: 20, MC: 4 } });
  const profile = evaluateDualPhaseRoles(striker, 3);

  assert.ok(profile.bestInPossession !== null);
  assert.ok(profile.bestOutOfPossession !== null);
  assert.equal(profile.bestInPossession?.eligible, true);
  assert.ok(
    profile.bestInPossession?.position === 'ST' || profile.bestInPossession?.position === 'STC'
  );

  // Must NOT be eligible for a Central Midfielder role with MC: 4
  const cmRole = FM27_TOUCHLINE_ROLES.find((r) => r.position_groups.includes('Central midfield'));
  assert.ok(cmRole);
  const cmScored = scoreTouchlineRole(cmRole, striker);
  assert.ok(cmScored !== null);
  assert.equal(cmScored.eligible, false);
  assert.equal(cmScored.overall, null);
});

test('recommendTrainingFromEffectiveness sorts weakest measured factors first and assigns priority bands', () => {
  const recs = recommendTrainingFromEffectiveness(
    [
      {
        id: 'f1',
        area: 'Tactical Understanding',
        label: 'Out-of-Possession Shape',
        score: 42,
        recommendedSession: 'Defending Engaged',
      },
      {
        id: 'f2',
        area: 'Player Buy-In',
        label: 'Morale Cohesion',
        score: 80,
        recommendedSession: 'Team Bonding',
      },
      {
        id: 'f3',
        area: 'Next Match Info',
        label: 'Opposition Scouting',
        score: 62,
        recommendedSession: 'Match Preview',
      },
      {
        id: 'f4',
        area: 'Player Ability',
        label: 'Unmeasured',
        score: null,
        recommendedSession: 'None',
      },
    ],
    2
  );

  assert.equal(recs.length, 2);
  assert.equal(recs[0].factorLabel, 'Out-of-Possession Shape');
  assert.equal(recs[0].priority, 'High');
  assert.equal(recs[1].factorLabel, 'Opposition Scouting');
  assert.equal(recs[1].priority, 'Medium');
});

const BASELINE_GROUP_TO_POSITIONS: Record<string, string[]> = {
  Goalkeeper: ['GK'],
  'Centre-back': ['DC'],
  'Wide centre-back': ['DC'],
  'Full-back': ['DL', 'DR'],
  'Wing-back': ['WBL', 'WBR'],
  'Defensive midfield': ['DM'],
  'Central midfield': ['MC'],
  'Attacking midfield': ['AMC'],
  'Wide midfield': ['ML', 'MR'],
  'Wide attack': ['AML', 'AMR'],
  Striker: ['STC', 'ST'],
};

function baselineInferPositionRatings(player: PlayerRecord): Record<string, number> {
  if (player.positionRatings && Object.keys(player.positionRatings).length > 0) {
    const normalized: Record<string, number> = {};
    for (const [k, v] of Object.entries(player.positionRatings)) {
      const up = k.trim().toUpperCase();
      if (!up || typeof v !== 'number' || !Number.isFinite(v)) continue;
      normalized[up] = Math.max(normalized[up] ?? 0, v);
      if (up === 'ST') {
        normalized['STC'] = Math.max(normalized['STC'] ?? 0, v);
      } else if (up === 'STC') {
        normalized['ST'] = Math.max(normalized['ST'] ?? 0, v);
      }
    }
    if (Object.keys(normalized).length > 0) {
      return normalized;
    }
  }
  const map: Record<string, number> = {};
  const primary = player.position.toUpperCase().replace(/[^A-Z,/\s]/g, '');
  const tokens = primary.split(/[\s,/]+/).filter(Boolean);
  for (const tok of tokens) {
    if (tok === 'ST' || tok === 'STC') {
      map['STC'] = 20;
      map['ST'] = 20;
    } else {
      map[tok] = 20;
    }
  }
  for (const sec of player.secondaryPositions ?? []) {
    const up = sec.toUpperCase();
    if (up === 'ST' || up === 'STC') {
      if (!('STC' in map)) map['STC'] = 15;
      if (!('ST' in map)) map['ST'] = 15;
    } else if (!(up in map)) {
      map[up] = 15;
    }
  }
  return map;
}

function baselineScoreTouchlineRole(
  role: TouchlineRoleDefinition,
  player: PlayerRecord
): DualPhaseRoleScore | null {
  const fit = computeTouchlineAttributeFit(role, player.attributes);
  if (fit == null) return null;

  const posRatings = baselineInferPositionRatings(player);
  const codes = new Set<string>();
  for (const group of role.position_groups) {
    for (const code of BASELINE_GROUP_TO_POSITIONS[group] ?? []) {
      codes.add(code);
    }
  }

  let bestOverall: number | null = null;
  let bestPos: string | null = null;
  let bestPosRating: number | null = null;

  for (const code of codes) {
    const rating = posRatings[code] ?? 1;
    if (rating >= 15) {
      const overall = fit * (0.6 + (0.4 * rating) / 20);
      if (bestOverall === null || overall > bestOverall) {
        bestOverall = overall;
        bestPos = code;
        bestPosRating = rating;
      }
    }
  }

  return {
    name: role.name,
    phase: role.phase,
    fit,
    overall: bestOverall != null ? Number(bestOverall.toFixed(1)) : null,
    position: bestPos,
    positionRating: bestPosRating,
    eligible: bestOverall != null,
  };
}

function baselineEvaluateDualPhaseRoles(
  player: PlayerRecord,
  topN = 3
): DualPhasePlayerProfile {
  const inRoles: DualPhaseRoleScore[] = [];
  const outRoles: DualPhaseRoleScore[] = [];

  for (const role of FM27_TOUCHLINE_ROLES) {
    const scored = baselineScoreTouchlineRole(role, player);
    if (!scored || !scored.eligible) continue;
    if (role.phase === 'in') inRoles.push(scored);
    else outRoles.push(scored);
  }

  const sortByOverall = (a: DualPhaseRoleScore, b: DualPhaseRoleScore) =>
    (b.overall ?? 0) - (a.overall ?? 0) || b.fit - a.fit;

  inRoles.sort(sortByOverall);
  outRoles.sort(sortByOverall);

  return {
    bestInPossession: inRoles[0] ?? null,
    bestOutOfPossession: outRoles[0] ?? null,
    topInPossession: inRoles.slice(0, topN),
    topOutOfPossession: outRoles.slice(0, topN),
  };
}

test('FM27_TOUCHLINE_ROLES precomputes allowedPositions Set once at module load', () => {
  for (const role of FM27_TOUCHLINE_ROLES) {
    assert.ok(role.allowedPositions instanceof Set, `Expected Set for ${role.name}`);
    assert.ok(role.allowedPositions.size > 0, `Expected non-empty allowedPositions for ${role.name}`);
  }
});

test('evaluateDualPhaseRoles and scoreTouchlineRole preserve bit-identical parity and short-circuit ineligible roles', () => {
  const zeroFitAttrs = Object.fromEntries(
    Object.keys(makeStriker().attributes).map((k) => [k, 1])
  ) as PlayerRecord['attributes'];

  const fixtures: PlayerRecord[] = [
    makeStriker({ id: 'gk1', position: 'GK', positionRatings: { GK: 20 } }),
    makeStriker({ id: 'cb1', position: 'DC', positionRatings: { DC: 20, DM: 12 } }),
    makeStriker({ id: 'fb1', position: 'DR', positionRatings: { DL: 16, DR: 19, WBL: 15 } }),
    makeStriker({ id: 'st1', position: 'ST', positionRatings: { ST: 20 } }),
    makeStriker({ id: 'stc1', position: 'STC', positionRatings: { STC: 18 } }),
    makeStriker({
      id: 'fallback1',
      position: 'MC, AMC',
      positionRatings: undefined,
      secondaryPositions: ['DM', 'ST'],
    }),
    makeStriker({
      id: 'zero-fit-fb',
      position: 'DR',
      positionRatings: { DL: 15, DR: 20 },
      attributes: zeroFitAttrs,
    }),
    makeStriker({
      id: 'empty-attrs',
      position: 'MC',
      positionRatings: { MC: 20 },
      attributes: {} as PlayerRecord['attributes'],
    }),
    makeStriker({ id: 'ineligible', position: 'MC', positionRatings: { MC: 10 } }),
  ];

  for (const player of fixtures) {
    const actual = evaluateDualPhaseRoles(player, 5);
    const expected = baselineEvaluateDualPhaseRoles(player, 5);
    assert.deepEqual(actual, expected, `Parity mismatch for player ${player.id}`);
  }

  // Verify skipIneligible=true short-circuits BEFORE reading player.attributes
  const cmRole = FM27_TOUCHLINE_ROLES.find((r) => r.position_groups.includes('Central midfield'));
  assert.ok(cmRole);
  let attrReads = 0;
  const striker = makeStriker({ positionRatings: { ST: 20, MC: 4 } });
  const trackedPlayer: PlayerRecord = {
    ...striker,
    attributes: new Proxy(striker.attributes, {
      get(target, prop, receiver) {
        attrReads += 1;
        return Reflect.get(target, prop, receiver);
      },
    }),
  };
  const skipped = scoreTouchlineRole(cmRole, trackedPlayer, { ST: 20, STC: 20, MC: 4 }, true);
  assert.equal(skipped, null);
  assert.equal(attrReads, 0, 'Expected zero attribute reads when short-circuiting ineligible role');

  // Verify default (skipIneligible=false) still handles custom roles without allowedPositions and empty attributes
  const customRole: TouchlineRoleDefinition = {
    name: 'Custom CM',
    phase: 'in',
    position_groups: ['Central midfield'],
    priority: ['Passing'],
    supporting: ['Vision'],
  };
  const emptyIneligible = scoreTouchlineRole(
    customRole,
    makeStriker({ positionRatings: { ST: 20 }, attributes: {} as PlayerRecord['attributes'] })
  );
  assert.equal(emptyIneligible, null);
});

test('evaluateDualPhaseRoles benchmark confirms measurably faster runtime than unoptimized baseline', () => {
  const players: PlayerRecord[] = [
    makeStriker({ id: 'b-gk', position: 'GK', positionRatings: { GK: 20 } }),
    makeStriker({ id: 'b-cb', position: 'DC', positionRatings: { DC: 20, DR: 12 } }),
    makeStriker({ id: 'b-fb', position: 'DR', positionRatings: { DR: 19, WBR: 16, DL: 10 } }),
    makeStriker({ id: 'b-cm', position: 'MC', positionRatings: { MC: 20, DM: 16, AMC: 14 } }),
    makeStriker({ id: 'b-w', position: 'AMR', positionRatings: { AMR: 20, AML: 15, ST: 11 } }),
    makeStriker({ id: 'b-st', position: 'ST', positionRatings: { ST: 20, AML: 13 } }),
  ];

  // Warm up JIT
  for (let i = 0; i < 20; i++) {
    for (const p of players) {
      evaluateDualPhaseRoles(p, 3);
      baselineEvaluateDualPhaseRoles(p, 3);
    }
  }

  const iterations = 250;
  const baselineStart = performance.now();
  let baselineChecksum = 0;
  for (let i = 0; i < iterations; i++) {
    for (const p of players) {
      baselineChecksum += baselineEvaluateDualPhaseRoles(p, 3).bestInPossession?.overall ?? 0;
    }
  }
  const baselineMs = performance.now() - baselineStart;

  const optimizedStart = performance.now();
  let optimizedChecksum = 0;
  for (let i = 0; i < iterations; i++) {
    for (const p of players) {
      optimizedChecksum += evaluateDualPhaseRoles(p, 3).bestInPossession?.overall ?? 0;
    }
  }
  const optimizedMs = performance.now() - optimizedStart;

  assert.equal(optimizedChecksum, baselineChecksum, 'Benchmark checksums must match bit-identically');
  assert.ok(
    optimizedMs < baselineMs,
    `Expected optimized evaluateDualPhaseRoles (${optimizedMs.toFixed(2)}ms) to be faster than baseline (${baselineMs.toFixed(2)}ms)`
  );
});
