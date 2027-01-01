/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  clampFinite,
  isFiniteNumber,
  normalizeNameKey,
  toFiniteOrNull,
  toPositiveRoundedInt,
  toRoundedFiniteOrNull,
} from './valueGuards';

describe('valueGuards (R894)', () => {
  test('isFiniteNumber accepts finite numbers and rejects NaN, Infinity, and non-numbers', () => {
    assert.equal(isFiniteNumber(0), true);
    assert.equal(isFiniteNumber(-42.5), true);
    assert.equal(isFiniteNumber(3.14), true);
    assert.equal(isFiniteNumber(Number.NaN), false);
    assert.equal(isFiniteNumber(Number.POSITIVE_INFINITY), false);
    assert.equal(isFiniteNumber(Number.NEGATIVE_INFINITY), false);
    assert.equal(isFiniteNumber('42'), false);
    assert.equal(isFiniteNumber(null), false);
    assert.equal(isFiniteNumber(undefined), false);
    assert.equal(isFiniteNumber({}), false);
  });

  test('toFiniteOrNull preserves fractional values without rounding and returns null for non-finite values', () => {
    assert.equal(toFiniteOrNull(6.95), 6.95);
    assert.equal(toFiniteOrNull(0), 0);
    assert.equal(toFiniteOrNull(-12.34), -12.34);
    assert.equal(toFiniteOrNull(Number.NaN), null);
    assert.equal(toFiniteOrNull(Number.POSITIVE_INFINITY), null);
    assert.equal(toFiniteOrNull('6.95'), null);
    assert.equal(toFiniteOrNull(null), null);
    assert.equal(toFiniteOrNull(undefined), null);
  });

  test('toRoundedFiniteOrNull rounds finite numbers (including negative and zero) and returns null otherwise', () => {
    assert.equal(toRoundedFiniteOrNull(12.6), 13);
    assert.equal(toRoundedFiniteOrNull(12.4), 12);
    assert.equal(toRoundedFiniteOrNull(-12.6), -13);
    assert.equal(toRoundedFiniteOrNull(0), 0);
    assert.equal(toRoundedFiniteOrNull(Number.NaN), null);
    assert.equal(toRoundedFiniteOrNull(Number.NEGATIVE_INFINITY), null);
    assert.equal(toRoundedFiniteOrNull(null), null);
    assert.equal(toRoundedFiniteOrNull(undefined), null);
  });

  test('toPositiveRoundedInt rounds positive finite numbers and returns 0 for zero, negative, or non-finite values', () => {
    assert.equal(toPositiveRoundedInt(14.7), 15);
    assert.equal(toPositiveRoundedInt(0.4), 0);
    assert.equal(toPositiveRoundedInt(0.6), 1);
    assert.equal(toPositiveRoundedInt(0), 0);
    assert.equal(toPositiveRoundedInt(-50), 0);
    assert.equal(toPositiveRoundedInt(Number.NaN), 0);
    assert.equal(toPositiveRoundedInt(Number.POSITIVE_INFINITY), 0);
    assert.equal(toPositiveRoundedInt(null), 0);
    assert.equal(toPositiveRoundedInt(undefined), 0);
  });

  test('clampFinite clamps finite values to [min, max] and falls back to min for non-finite or nullish inputs', () => {
    assert.equal(clampFinite(5, 0, 10), 5);
    assert.equal(clampFinite(0, 0, 10), 0);
    assert.equal(clampFinite(10, 0, 10), 10);
    assert.equal(clampFinite(-3, 0, 10), 0);
    assert.equal(clampFinite(15.5, 0, 10), 10);
    assert.equal(clampFinite(Number.NaN, 2, 8), 2);
    assert.equal(clampFinite(Number.POSITIVE_INFINITY, 2, 8), 2);
    assert.equal(clampFinite(Number.NEGATIVE_INFINITY, 2, 8), 2);
    assert.equal(clampFinite(null, 2, 8), 2);
    assert.equal(clampFinite(undefined, 2, 8), 2);
  });

  test('normalizeNameKey trims, lowercases, collapses internal whitespace, and handles blank or nullish inputs', () => {
    assert.equal(normalizeNameKey('  KVV   Zelzate \t FC  '), 'kvv zelzate fc');
    assert.equal(normalizeNameKey('Virgil  van   Dijk'), 'virgil van dijk');
    assert.equal(normalizeNameKey('   '), '');
    assert.equal(normalizeNameKey(''), '');
    assert.equal(normalizeNameKey(null), '');
    assert.equal(normalizeNameKey(undefined), '');
  });
});
