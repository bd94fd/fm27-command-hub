/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePositiveAverage,
  readValidAbility,
  readValidPotential,
  readValidRating,
  readValidStarHeadroom,
} from './playerMetricGuards.ts';

test('R861: readValidAbility, readValidPotential, and readValidRating accept only positive finite numbers', () => {
  for (const guard of [readValidAbility, readValidPotential, readValidRating]) {
    assert.equal(guard(3.5), 3.5);
    assert.equal(guard(0.1), 0.1);
    assert.equal(guard(7.42), 7.42);
    assert.equal(guard(0), null);
    assert.equal(guard(-1), null);
    assert.equal(guard(Number.NaN), null);
    assert.equal(guard(Number.POSITIVE_INFINITY), null);
    assert.equal(guard(Number.NEGATIVE_INFINITY), null);
    assert.equal(guard(null), null);
    assert.equal(guard(undefined), null);
    assert.equal(guard('3.5'), null);
  }
});

test('R861: computePositiveAverage excludes zero and non-finite sentinels and rounds cleanly', () => {
  assert.equal(computePositiveAverage([0, 2.5]), 2.5);
  assert.equal(computePositiveAverage([0, Number.NaN, -3, null, undefined, '4', 3.0, 4.0]), 3.5);
  assert.equal(computePositiveAverage([24, 28, 25, 0, Number.NaN], 1), 25.7);
  assert.equal(computePositiveAverage([0, -1, Number.NaN, null, undefined]), null);
  assert.equal(computePositiveAverage([]), null);
});

test('R903: readValidStarHeadroom returns non-negative headroom only when both ability and potential are positive finite numbers', () => {
  assert.equal(readValidStarHeadroom(2.0, 4.5), 2.5);
  assert.equal(readValidStarHeadroom(4.0, 3.5), 0);
  assert.equal(readValidStarHeadroom(3.5, 3.5), 0);
  assert.equal(readValidStarHeadroom(0, 4.0), null);
  assert.equal(readValidStarHeadroom(2.5, 0), null);
  assert.equal(readValidStarHeadroom(Number.NaN, 4.0), null);
  assert.equal(readValidStarHeadroom(2.5, Number.POSITIVE_INFINITY), null);
  assert.equal(readValidStarHeadroom(-1, 4.0), null);
  assert.equal(readValidStarHeadroom(null, 4.0), null);
  assert.equal(readValidStarHeadroom(2.5, undefined), null);
});
