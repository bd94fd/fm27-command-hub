import test from 'node:test';
import assert from 'node:assert/strict';
import { isRecord, isSafeRecordKey, readCleanString } from './storeSchemaGuards';

test('storeSchemaGuards: isRecord accepts plain objects and rejects primitives, null, and arrays', () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord({ a: 1 }), true);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord(undefined), false);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord('text'), false);
  assert.equal(isRecord(42), false);
});

test('storeSchemaGuards: readCleanString trims, caps length, and falls back on non-strings or blanks', () => {
  assert.equal(readCleanString('  hello  '), 'hello');
  assert.equal(readCleanString('   ', 'fallback'), 'fallback');
  assert.equal(readCleanString(123, 'fallback'), 'fallback');
  assert.equal(readCleanString('abcdefgh', '', 4), 'abcd');
});

test('storeSchemaGuards: isSafeRecordKey rejects prototype pollution keys and allows normal keys', () => {
  assert.equal(isSafeRecordKey('__proto__'), false);
  assert.equal(isSafeRecordKey('constructor'), false);
  assert.equal(isSafeRecordKey('prototype'), false);

  assert.equal(isSafeRecordKey('club:arsenal'), true);
  assert.equal(isSafeRecordKey('ST::ip::r:1'), true);
  assert.equal(isSafeRecordKey('toString'), true);
  assert.equal(isSafeRecordKey('__proto__suffix'), true);
});
