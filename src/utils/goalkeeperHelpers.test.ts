import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isGoalkeeperPlayer,
  isGoalkeeperPosition,
} from './goalkeeperHelpers.ts';

test('isGoalkeeperPosition matches GK with trimmed word boundaries', () => {
  assert.equal(isGoalkeeperPosition('GK'), true);
  assert.equal(isGoalkeeperPosition('  gk  '), true);
  assert.equal(isGoalkeeperPosition('GK / SW'), true);
  assert.equal(isGoalkeeperPosition('GK/DC'), true);
  assert.equal(isGoalkeeperPosition('DC, GK'), true);
  assert.equal(isGoalkeeperPosition('DC / (gk)'), true);

  assert.equal(isGoalkeeperPosition('GKP'), false);
  assert.equal(isGoalkeeperPosition('AGK'), false);
  assert.equal(isGoalkeeperPosition('GK1'), false);
  assert.equal(isGoalkeeperPosition('STC'), false);
  assert.equal(isGoalkeeperPosition(''), false);
  assert.equal(isGoalkeeperPosition('   '), false);
  assert.equal(isGoalkeeperPosition(null), false);
  assert.equal(isGoalkeeperPosition(undefined), false);
});

test('isGoalkeeperPlayer respects case-insensitive positionRatings and 14/15 threshold', () => {
  assert.equal(
    isGoalkeeperPlayer({ position: 'DC', positionRatings: { GK: 15 } }),
    true
  );
  assert.equal(
    isGoalkeeperPlayer({ position: 'DC', positionRatings: { gk: 15 } }),
    true
  );
  assert.equal(
    isGoalkeeperPlayer({ position: 'DC', positionRatings: { Gk: 18 } }),
    true
  );
  assert.equal(
    isGoalkeeperPlayer({ position: 'DC', positionRatings: { gk: 10, GK: 16 } }),
    true
  );
  assert.equal(
    isGoalkeeperPlayer({ position: 'GK', positionRatings: { GK: 14 } }),
    false
  );
  assert.equal(
    isGoalkeeperPlayer({ position: 'GK', positionRatings: { gk: 14 } }),
    false
  );
});

test('isGoalkeeperPlayer falls back to position string when positionRatings are missing, empty, non-finite, or all <= 1', () => {
  assert.equal(isGoalkeeperPlayer({ position: 'GK' }), true);
  assert.equal(
    isGoalkeeperPlayer({ position: 'GK', positionRatings: null }),
    true
  );
  assert.equal(
    isGoalkeeperPlayer({ position: 'GK', positionRatings: {} }),
    true
  );
  assert.equal(
    isGoalkeeperPlayer({ position: 'GK', positionRatings: { GK: 1, DC: 1 } }),
    true
  );
  assert.equal(
    isGoalkeeperPlayer({ position: 'DC', positionRatings: { GK: 1, DC: 1 } }),
    false
  );
  assert.equal(
    isGoalkeeperPlayer({
      position: 'GK',
      positionRatings: { GK: Number.NaN, DC: Number.POSITIVE_INFINITY },
    }),
    true
  );
});

test('isGoalkeeperPlayer prioritizes populated outfield ratings over GK position text', () => {
  assert.equal(
    isGoalkeeperPlayer({
      position: 'GK',
      positionRatings: { DC: 18, MC: 12 },
    }),
    false
  );
  assert.equal(
    isGoalkeeperPlayer({
      position: 'DC / GK',
      positionRatings: { DC: 20, GK: 14 },
    }),
    false
  );
  assert.equal(
    isGoalkeeperPlayer({
      position: 'DC / GK',
      positionRatings: { DC: 20, GK: Number.NaN },
    }),
    false
  );
  assert.equal(
    isGoalkeeperPlayer({
      position: 'DC',
      positionRatings: { DC: 20, GK: 15 },
    }),
    true
  );
});
