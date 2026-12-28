/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isPlainObject, normalizeNonEmpty } from './valueGuards.ts';

describe('server/valueGuards (R894)', () => {
  test('isPlainObject accepts plain objects and rejects null, arrays, primitives, and Buffer instances', () => {
    assert.equal(isPlainObject({}), true);
    assert.equal(isPlainObject({ a: 1 }), true);
    assert.equal(isPlainObject(Object.create(null)), true);
    assert.equal(isPlainObject(null), false);
    assert.equal(isPlainObject(undefined), false);
    assert.equal(isPlainObject([]), false);
    assert.equal(isPlainObject([1, 2]), false);
    assert.equal(isPlainObject(Buffer.from('fm27')), false);
    assert.equal(isPlainObject('text'), false);
    assert.equal(isPlainObject(42), false);
    assert.equal(isPlainObject(true), false);
  });

  test('normalizeNonEmpty trims non-empty strings and returns null for blank or non-string values', () => {
    assert.equal(normalizeNonEmpty('  phc_key  '), 'phc_key');
    assert.equal(normalizeNonEmpty('production'), 'production');
    assert.equal(normalizeNonEmpty('   '), null);
    assert.equal(normalizeNonEmpty('\t\n'), null);
    assert.equal(normalizeNonEmpty(''), null);
    assert.equal(normalizeNonEmpty(null), null);
    assert.equal(normalizeNonEmpty(undefined), null);
  });
});
