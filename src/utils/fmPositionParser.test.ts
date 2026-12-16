import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CANONICAL_FM_POSITION_CODES,
  normalizeCanonicalPositionCode,
  parseFmPositions,
  parseFmPositionSet,
} from './fmPositionParser.ts';

test('CANONICAL_FM_POSITION_CODES contains all 14 unique pitch slots', () => {
  assert.equal(CANONICAL_FM_POSITION_CODES.length, 14);
  assert.equal(new Set(CANONICAL_FM_POSITION_CODES).size, 14);
});

test('parseFmPositions expands parenthesized side lists without substring collisions', () => {
  assert.deepEqual(parseFmPositions('D (C)'), ['DC']);
  assert.deepEqual(parseFmPositions('D (L)'), ['DL']);
  assert.deepEqual(parseFmPositions('D (R)'), ['DR']);
  assert.deepEqual(parseFmPositions('D (RL)'), ['DR', 'DL']);
  assert.deepEqual(parseFmPositions('D (RLC)'), ['DR', 'DL', 'DC']);
  assert.deepEqual(parseFmPositions('WB (L)'), ['WBL']);
  assert.deepEqual(parseFmPositions('WB (R)'), ['WBR']);
  assert.deepEqual(parseFmPositions('WB (RL)'), ['WBR', 'WBL']);
  assert.deepEqual(parseFmPositions('M (C)'), ['MC']);
  assert.deepEqual(parseFmPositions('M (L)'), ['ML']);
  assert.deepEqual(parseFmPositions('M (R)'), ['MR']);
  assert.deepEqual(parseFmPositions('AM (C)'), ['AMC']);
  assert.deepEqual(parseFmPositions('AM (RLC)'), ['AMR', 'AML', 'AMC']);
  assert.deepEqual(parseFmPositions('ST (C)'), ['ST']);
  assert.deepEqual(parseFmPositions('DM (C)'), ['DM']);
  // Spacing and lowercase variations
  assert.deepEqual(parseFmPositions(' d (r, l) '), ['DR', 'DL']);
  assert.deepEqual(parseFmPositions('am(c)'), ['AMC']);
});

test('parseFmPositions expands slash-combined groups and comma-separated lists', () => {
  assert.deepEqual(parseFmPositions('D/WB (L)'), ['DL', 'WBL']);
  assert.deepEqual(parseFmPositions('D/WB (R)'), ['DR', 'WBR']);
  assert.deepEqual(parseFmPositions('D/WB (RL)'), ['DR', 'DL', 'WBR', 'WBL']);
  assert.deepEqual(parseFmPositions('M/AM (RL)'), ['MR', 'ML', 'AMR', 'AML']);
  assert.deepEqual(parseFmPositions('M/AM (C)'), ['MC', 'AMC']);
  assert.deepEqual(parseFmPositions('DM/M (C)'), ['DM', 'MC']);
  assert.deepEqual(parseFmPositions('AM/ST (C)'), ['AMC', 'ST']);
  assert.deepEqual(parseFmPositions('D/WB/M/AM (L)'), ['DL', 'WBL', 'ML', 'AML']);
  assert.deepEqual(parseFmPositions('DM, M (C)'), ['DM', 'MC']);
  assert.deepEqual(parseFmPositions('D (C), DM, M (C)'), ['DC', 'DM', 'MC']);
  assert.deepEqual(parseFmPositions('D (C) / DM'), ['DC', 'DM']);
  assert.deepEqual(parseFmPositions('ST / AMR'), ['ST', 'AMR']);
  assert.deepEqual(parseFmPositions('D/WB (L), M (L)'), ['DL', 'WBL', 'ML']);
});

test('parseFmPositions and normalizeCanonicalPositionCode map compact aliases without collisions', () => {
  assert.equal(normalizeCanonicalPositionCode('CB'), 'DC');
  assert.equal(normalizeCanonicalPositionCode('LB'), 'DL');
  assert.equal(normalizeCanonicalPositionCode('RB'), 'DR');
  assert.equal(normalizeCanonicalPositionCode('LWB'), 'WBL');
  assert.equal(normalizeCanonicalPositionCode('RWB'), 'WBR');
  assert.equal(normalizeCanonicalPositionCode('CM'), 'MC');
  assert.equal(normalizeCanonicalPositionCode('LM'), 'ML');
  assert.equal(normalizeCanonicalPositionCode('RM'), 'MR');
  assert.equal(normalizeCanonicalPositionCode('LW'), 'AML');
  assert.equal(normalizeCanonicalPositionCode('RW'), 'AMR');
  assert.equal(normalizeCanonicalPositionCode('CAM'), 'AMC');
  assert.equal(normalizeCanonicalPositionCode('STC'), 'ST');
  assert.equal(normalizeCanonicalPositionCode('CF'), 'ST');
  assert.equal(normalizeCanonicalPositionCode('DMC'), 'DM');
  assert.equal(normalizeCanonicalPositionCode('CDM'), 'DM');
  assert.equal(normalizeCanonicalPositionCode('unknown'), null);
  assert.equal(normalizeCanonicalPositionCode(''), null);
  assert.equal(normalizeCanonicalPositionCode(null), null);

  // AMC must never collide with MC; AM (C) must never collide with MC
  const amcSet = parseFmPositionSet('AMC');
  assert.equal(amcSet.has('AMC'), true);
  assert.equal(amcSet.has('MC'), false);

  const amParenSet = parseFmPositionSet('AM (C)');
  assert.equal(amParenSet.has('AMC'), true);
  assert.equal(amParenSet.has('MC'), false);
});

test('parseFmPositions handles empty, null, undefined, and unrecognized inputs gracefully', () => {
  assert.deepEqual(parseFmPositions(''), []);
  assert.deepEqual(parseFmPositions('   '), []);
  assert.deepEqual(parseFmPositions(null), []);
  assert.deepEqual(parseFmPositions(undefined), []);
  assert.deepEqual(parseFmPositions('WB (C)'), []);
  assert.deepEqual(parseFmPositions('INVALID'), []);
});
