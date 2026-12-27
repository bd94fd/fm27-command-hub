import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27.ts';
import { VERIFIED_FM27_PATCH } from '../data/fm27PatchVersion.ts';
import {
  evaluatePlayerMetaScore,
  FM_ARENA_GK_META_WEIGHTS,
  FM_ARENA_OUTFIELD_META_WEIGHTS,
  getTopMetaWeights,
  isGoalkeeperPlayer,
  META_SCORE_PROVENANCE,
} from './metaScoreEngine.ts';

function makeBaseAttrs(
  overrides: Partial<PlayerRecord['attributes']> = {},
): PlayerRecord['attributes'] {
  return {
    pace: 16,
    acceleration: 16,
    jumpingReach: 14,
    dribbling: 15,
    balance: 14,
    concentration: 13,
    anticipation: 14,
    determination: 15,
    agility: 15,
    stamina: 14,
    strength: 13,
    firstTouch: 14,
    composure: 14,
    workRate: 14,
    finishing: 15,
    passing: 13,
    tackling: 10,
    decisions: 14,
    flair: 13,
    longShots: 12,
    aggression: 12,
    heading: 13,
    offTheBall: 15,
    ...overrides,
  };
}

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 9,
    name: 'Test Outfield',
    age: 20,
    position: 'STC',
    ability: 3.0,
    potential: 4.5,
    wagePw: 800,
    expires: '30/06/2029',
    marketValue: 500_000,
    nation: 'Belgium',
    personality: 'Balanced',
    status: 'Starter',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    condition: 95,
    morale: 'Good',
    apps: '10',
    minutes: 850,
    goals: 5,
    xG: 4.2,
    xGPer90: 0.44,
    assists: 2,
    xA: 1.8,
    xAPer90: 0.19,
    drbPer90: 2.1,
    prPassesPer90: 3.0,
    hdrPct: 45,
    intPer90: 0.5,
    tckPct: 60,
    rating: 7.2,
    notes: '',
    attributes: makeBaseAttrs(),
    ...overrides,
  };
}

test('isGoalkeeperPlayer detects GK primary position and >=15 GK positionRatings', () => {
  assert.equal(isGoalkeeperPlayer(makePlayer({ position: 'GK' })), true);
  assert.equal(
    isGoalkeeperPlayer(makePlayer({ position: 'DC', positionRatings: { GK: 18 } })),
    true,
  );
  assert.equal(isGoalkeeperPlayer(makePlayer({ position: 'STC' })), false);
});

test('evaluatePlayerMetaScore computes outfield and GK meta scores, PA age taper, and Unrated fallback', () => {
  const youngElite = evaluatePlayerMetaScore(makePlayer({ age: 20, ability: 3.0, potential: 4.5 }));
  assert.equal(youngElite.isGoalkeeper, false);
  assert.equal(youngElite.tier, 'Elite');
  assert.ok(youngElite.metaScore !== null && youngElite.metaScore >= 14.5);
  assert.ok(youngElite.paMetaScore !== null && youngElite.paMetaScore > youngElite.metaScore);

  const olderSame = evaluatePlayerMetaScore(makePlayer({ age: 27, ability: 3.0, potential: 4.5 }));
  assert.ok(
    olderSame.paMetaScore !== null &&
      youngElite.paMetaScore !== null &&
      olderSame.paMetaScore < youngElite.paMetaScore,
  );

  const gk = evaluatePlayerMetaScore(
    makePlayer({
      position: 'GK',
      attributes: makeBaseAttrs({
        reflexes: 15,
        agility: 14,
        acceleration: 13,
        pace: 12,
        aerialReach: 15,
      }),
    }),
  );
  assert.equal(gk.isGoalkeeper, true);
  assert.equal(gk.tier, 'Strong');

  const unrated = evaluatePlayerMetaScore(
    makePlayer({
      attributes: {} as unknown as PlayerRecord['attributes'],
    }),
  );
  assert.equal(unrated.metaScore, null);
  assert.equal(unrated.tier, 'Unrated');
});

test('R260: evaluatePlayerMetaScore requires >=50% weight coverage and guards non-finite ability/potential/age', () => {
  const sparse = evaluatePlayerMetaScore(
    makePlayer({
      attributes: { offTheBall: 18 } as unknown as PlayerRecord['attributes'],
    }),
  );
  assert.equal(sparse.metaScore, null);
  assert.equal(sparse.paMetaScore, null);
  assert.equal(sparse.tier, 'Unrated');

  const missingAbility = evaluatePlayerMetaScore(
    makePlayer({
      ability: undefined as unknown as number,
      potential: undefined as unknown as number,
    }),
  );
  assert.ok(missingAbility.metaScore !== null && Number.isFinite(missingAbility.metaScore));
  assert.equal(missingAbility.paMetaScore, null);
  assert.equal(missingAbility.tier, 'Elite');
});

test('R861: evaluatePlayerMetaScore rejects zero and negative age, ability, or potential in paMetaScore', () => {
  const cases: Array<Partial<PlayerRecord>> = [
    { age: 0 },
    { age: -5 },
    { ability: 0 },
    { ability: -2 },
    { potential: 0 },
    { potential: -1 },
  ];

  for (const overrides of cases) {
    const res = evaluatePlayerMetaScore(makePlayer(overrides));
    assert.ok(res.metaScore !== null && Number.isFinite(res.metaScore));
    assert.equal(res.tier, 'Elite');
    assert.equal(res.paMetaScore, null);
  }

  // Omitted potential still falls back to positive ability
  const omittedPotential = evaluatePlayerMetaScore(
    makePlayer({ potential: undefined as unknown as number, ability: 3.5, age: 21 }),
  );
  assert.ok(omittedPotential.paMetaScore !== null && Number.isFinite(omittedPotential.paMetaScore));
});

test('R274 / R394: META_SCORE_PROVENANCE exposes verification tiers and dynamic VERIFIED_FM27_PATCH status with zero raw CA/PA', () => {
  assert.equal(META_SCORE_PROVENANCE.metaWeights.verificationTier, 'community-benchmark');
  assert.equal(META_SCORE_PROVENANCE.metaWeights.tierLabel, 'Community Benchmark');
  assert.equal(META_SCORE_PROVENANCE.metaWeights.source, 'mavarobli/FMSuperScout');
  assert.match(META_SCORE_PROVENANCE.metaWeights.patchStatus, /FM27/i);
  assert.match(META_SCORE_PROVENANCE.metaWeights.patchStatus, /unverified/i);
  assert.ok(META_SCORE_PROVENANCE.metaWeights.patchStatus.includes(VERIFIED_FM27_PATCH));
  assert.ok(META_SCORE_PROVENANCE.metaWeights.note.includes(VERIFIED_FM27_PATCH));

  assert.equal(META_SCORE_PROVENANCE.projectedPotential.verificationTier, 'personal-heuristic');
  assert.equal(META_SCORE_PROVENANCE.projectedPotential.tierLabel, 'Personal Heuristic');
  assert.match(META_SCORE_PROVENANCE.projectedPotential.patchStatus, /unverified/i);
  assert.ok(META_SCORE_PROVENANCE.projectedPotential.patchStatus.includes(VERIFIED_FM27_PATCH));
  assert.ok(META_SCORE_PROVENANCE.projectedPotential.note.includes(VERIFIED_FM27_PATCH));

  for (const provenance of [
    META_SCORE_PROVENANCE.metaWeights,
    META_SCORE_PROVENANCE.projectedPotential,
  ]) {
    for (const value of [
      provenance.tierLabel,
      provenance.source,
      provenance.patchStatus,
      provenance.note,
    ]) {
      assert.doesNotMatch(value, /\b(?:CA|PA)\b/);
      assert.doesNotMatch(value, /27\.1\.x/);
    }
  }
});

test('R274: getTopMetaWeights derives descending top weights from outfield and goalkeeper tables', () => {
  const expectedOutfield = Object.entries(FM_ARENA_OUTFIELD_META_WEIGHTS)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .slice(0, 5)
    .map(([key]) => key);
  const topOutfield = getTopMetaWeights(false, 5);
  assert.deepEqual(
    topOutfield.map((entry) => entry.key),
    expectedOutfield,
  );
  assert.deepEqual(
    topOutfield.map((entry) => entry.label),
    ['pace', 'acceleration', 'jumping reach', 'dribbling', 'balance'],
  );

  const expectedGk = Object.entries(FM_ARENA_GK_META_WEIGHTS)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .slice(0, 5)
    .map(([key]) => key);
  const topGk = getTopMetaWeights(true, 5);
  assert.deepEqual(
    topGk.map((entry) => entry.key),
    expectedGk,
  );
  assert.deepEqual(
    topGk.map((entry) => entry.label),
    ['reflexes', 'agility', 'acceleration', 'pace', 'aerial reach'],
  );
  assert.deepEqual(getTopMetaWeights(false, 0), []);
});
