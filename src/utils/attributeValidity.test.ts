import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isValidAttribute,
  readPlayerAttribute,
  readStaffAttribute,
  readValidAttribute,
} from './attributeValidity.ts';

test('readValidAttribute returns 1..20 numbers and null for missing/invalid/<=0 values', () => {
  assert.equal(readValidAttribute(1), 1);
  assert.equal(readValidAttribute(14), 14);
  assert.equal(readValidAttribute(20), 20);
  assert.equal(readValidAttribute(25), 20);
  assert.equal(readValidAttribute(0), null);
  assert.equal(readValidAttribute(-3), null);
  assert.equal(readValidAttribute(Number.NaN), null);
  assert.equal(readValidAttribute(Number.POSITIVE_INFINITY), null);
  assert.equal(readValidAttribute(undefined), null);
  assert.equal(readValidAttribute(null), null);
  assert.equal(readValidAttribute('14'), null);
});

test('isValidAttribute narrows finite numbers strictly within 1..20', () => {
  assert.equal(isValidAttribute(1), true);
  assert.equal(isValidAttribute(20), true);
  assert.equal(isValidAttribute(0), false);
  assert.equal(isValidAttribute(21), false);
  assert.equal(isValidAttribute(Number.NaN), false);
  assert.equal(isValidAttribute(undefined), false);
});

test('readPlayerAttribute and readStaffAttribute safely handle absent maps and zero values', () => {
  assert.equal(readPlayerAttribute(null, 'finishing'), null);
  assert.equal(readPlayerAttribute({ attributes: { finishing: 0, pace: 15 } }, 'finishing'), null);
  assert.equal(readPlayerAttribute({ attributes: { finishing: 0, pace: 15 } }, 'pace'), 15);

  assert.equal(readStaffAttribute(null, 'attacking' as never), null);
  assert.equal(readStaffAttribute({ attacking: 0, defending: 17 }, 'attacking'), null);
  assert.equal(readStaffAttribute({ attacking: 0, defending: 17 }, 'defending'), 17);
});
