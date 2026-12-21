import assert from 'node:assert/strict';
import test from 'node:test';
import { isAgeAtLeast, isAgeAtMost, isAgeInRange, isValidAge, readValidAge } from './ageValidity';

test('R659: readValidAge and isValidAge accept only positive finite numbers', () => {
  for (const valid of [1, 16, 18, 21, 24.5, 39]) {
    assert.equal(readValidAge(valid), valid);
    assert.equal(isValidAge(valid), true);
  }

  for (const invalid of [
    0,
    -1,
    -25,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    null,
    undefined,
    '20',
    '',
    {},
    true,
  ]) {
    assert.equal(readValidAge(invalid), null, `Expected null for ${String(invalid)}`);
    assert.equal(isValidAge(invalid), false, `Expected false for ${String(invalid)}`);
  }
});

test('R659: isAgeAtMost, isAgeAtLeast, and isAgeInRange reject invalid ages without JS null/0 coercion', () => {
  assert.equal(isAgeAtMost(18, 21), true);
  assert.equal(isAgeAtMost(21, 21), true);
  assert.equal(isAgeAtMost(22, 21), false);

  assert.equal(isAgeAtLeast(29, 29), true);
  assert.equal(isAgeAtLeast(31, 29), true);
  assert.equal(isAgeAtLeast(28, 29), false);

  assert.equal(isAgeInRange(18, 18, 23), true);
  assert.equal(isAgeInRange(23, 18, 23), true);
  assert.equal(isAgeInRange(17, 18, 23), false);
  assert.equal(isAgeInRange(24, 18, 23), false);

  for (const invalid of [null, undefined, 0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(isAgeAtMost(invalid, 21), false);
    assert.equal(isAgeAtMost(invalid, 35), false);
    assert.equal(isAgeAtLeast(invalid, 1), false);
    assert.equal(isAgeInRange(invalid, 1, 99), false);
  }
});
