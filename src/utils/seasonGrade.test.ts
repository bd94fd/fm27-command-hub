/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { mapScoreToSeasonGrade } from './seasonGrade';

describe('seasonGrade (R954)', () => {
  test('maps threshold boundaries cleanly across S, A, B, C, D, and F', () => {
    assert.equal(mapScoreToSeasonGrade(100), 'S');
    assert.equal(mapScoreToSeasonGrade(88), 'S');
    assert.equal(mapScoreToSeasonGrade(87), 'A');
    assert.equal(mapScoreToSeasonGrade(78), 'A');
    assert.equal(mapScoreToSeasonGrade(77), 'B');
    assert.equal(mapScoreToSeasonGrade(68), 'B');
    assert.equal(mapScoreToSeasonGrade(67), 'C');
    assert.equal(mapScoreToSeasonGrade(56), 'C');
    assert.equal(mapScoreToSeasonGrade(55), 'D');
    assert.equal(mapScoreToSeasonGrade(44), 'D');
    assert.equal(mapScoreToSeasonGrade(43), 'F');
    assert.equal(mapScoreToSeasonGrade(0), 'F');
  });

  test('rounds fractional scores and clamps out-of-range values to 0..100', () => {
    assert.equal(mapScoreToSeasonGrade(87.5), 'S');
    assert.equal(mapScoreToSeasonGrade(87.4), 'A');
    assert.equal(mapScoreToSeasonGrade(43.5), 'D');
    assert.equal(mapScoreToSeasonGrade(43.4), 'F');
    assert.equal(mapScoreToSeasonGrade(150), 'S');
    assert.equal(mapScoreToSeasonGrade(-25), 'F');
  });
});
