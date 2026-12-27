import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPlayerIdentityKey,
  isValidPlayerUid,
  normalizePlayerNameKey,
  normalizePlayerUid,
} from './playerIdentity';

test('isValidPlayerUid and normalizePlayerUid accept positive finite integers and reject invalid sentinels', () => {
  assert.equal(isValidPlayerUid(1), true);
  assert.equal(isValidPlayerUid(2000456789), true);
  assert.equal(normalizePlayerUid(42), 42);

  for (const invalid of [
    0,
    -1,
    -999,
    1.5,
    Number.NaN,
    Infinity,
    -Infinity,
    null,
    undefined,
    '42',
  ]) {
    assert.equal(isValidPlayerUid(invalid), false, `expected ${String(invalid)} to be invalid`);
    assert.equal(
      normalizePlayerUid(invalid),
      null,
      `expected ${String(invalid)} to normalize to null`,
    );
  }
});

test('normalizePlayerNameKey trims and lowercases names safely', () => {
  assert.equal(normalizePlayerNameKey('  Jan Vertonghen  '), 'jan vertonghen');
  assert.equal(normalizePlayerNameKey(''), '');
  assert.equal(normalizePlayerNameKey(null), '');
  assert.equal(normalizePlayerNameKey(undefined), '');
});

test('buildPlayerIdentityKey uses uid key for positive UIDs and collision-safe name+index keys otherwise', () => {
  assert.equal(buildPlayerIdentityKey(77, 'Eden Hazard', 0), 'uid:77');
  assert.equal(buildPlayerIdentityKey(77, 'Different Name', 5), 'uid:77');

  const keyA = buildPlayerIdentityKey(0, 'Youth Prospect', 0);
  const keyB = buildPlayerIdentityKey(0, 'Youth Prospect', 1);
  const keyC = buildPlayerIdentityKey(null, '  ', 2);

  assert.equal(keyA, 'name:youth prospect#0');
  assert.equal(keyB, 'name:youth prospect#1');
  assert.notEqual(keyA, keyB);
  assert.equal(keyC, 'name:unknown#2');
});
