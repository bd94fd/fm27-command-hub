import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlayerRecord } from '../types/fm27';
import { clampIndex0To100, computeFm27EngineMetrics } from './fm27EngineMetrics';
import { computeFm27EngineMetrics as reExportedComputeFm27EngineMetrics } from './fmSyncEngine';

test('clampIndex0To100 rounds, clamps to 0..100, and falls back to 50 for non-finite inputs', () => {
  assert.equal(clampIndex0To100(Number.NaN), 50);
  assert.equal(clampIndex0To100(Number.POSITIVE_INFINITY), 50);
  assert.equal(clampIndex0To100(Number.NEGATIVE_INFINITY), 50);
  assert.equal(clampIndex0To100(-12.4), 0);
  assert.equal(clampIndex0To100(104.8), 100);
  assert.equal(clampIndex0To100(66.6), 67);
});

test('computeFm27EngineMetrics computes visible physical indexes and matches fmSyncEngine re-export', () => {
  assert.equal(reExportedComputeFm27EngineMetrics, computeFm27EngineMetrics);

  const player = {
    attributes: {
      pace: 15,
      acceleration: 15,
      jumpingReach: 14,
      heading: 12,
      stamina: 7,
      naturalFitness: 11,
    },
  } as PlayerRecord;

  assert.deepEqual(computeFm27EngineMetrics(player), {
    speedIndex: 75,
    aerialIndex: 67,
    staminaIndex: 41,
    physicalEngineScore: 66,
  });

  const elite = {
    attributes: {
      pace: 20,
      acceleration: 20,
      jumpingReach: 20,
      heading: 20,
      stamina: 20,
      naturalFitness: 20,
    },
  } as PlayerRecord;

  assert.deepEqual(computeFm27EngineMetrics(elite), {
    speedIndex: 100,
    aerialIndex: 100,
    staminaIndex: 100,
    physicalEngineScore: 100,
  });
});

test('computeFm27EngineMetrics returns null for unencoded 0/missing attributes and falls back heading/naturalFitness cleanly', () => {
  const unencoded = {
    attributes: {
      pace: 0,
      acceleration: 0,
      jumpingReach: 0,
      heading: 0,
      stamina: 0,
      naturalFitness: 0,
    },
  } as PlayerRecord;

  assert.deepEqual(computeFm27EngineMetrics(unencoded), {
    speedIndex: null,
    aerialIndex: null,
    staminaIndex: null,
    physicalEngineScore: null,
  });

  const partial = {
    attributes: {
      pace: 14,
      acceleration: 0,
      jumpingReach: 16,
      heading: 0,
      stamina: 12,
      naturalFitness: 0,
    },
  } as PlayerRecord;

  assert.deepEqual(computeFm27EngineMetrics(partial), {
    speedIndex: null,
    aerialIndex: 80,
    staminaIndex: 60,
    physicalEngineScore: null,
  });
});
