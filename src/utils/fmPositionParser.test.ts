import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeCanonicalPositionCode,
  normalizePositionRatingsMap,
  parseFmPositions,
  parseFmPositionSet,
  resolvePositionRatingsWithPrimaryFallback,
} from './fmPositionParser.ts';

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

test('R660: normalizeCanonicalPositionCode handles tactical side-suffixed aliases, whitespace, and single-slot parenthesized FM codes', () => {
  assert.equal(normalizeCanonicalPositionCode('  lwb  '), 'WBL');
  assert.equal(normalizeCanonicalPositionCode('RWB'), 'WBR');
  assert.equal(normalizeCanonicalPositionCode('LM'), 'ML');
  assert.equal(normalizeCanonicalPositionCode('RM'), 'MR');
  assert.equal(normalizeCanonicalPositionCode('LWF'), 'AML');
  assert.equal(normalizeCanonicalPositionCode('RWF'), 'AMR');
  assert.equal(normalizeCanonicalPositionCode('LDM'), 'DM');
  assert.equal(normalizeCanonicalPositionCode('RDM'), 'DM');
  assert.equal(normalizeCanonicalPositionCode('LAM'), 'AMC');
  assert.equal(normalizeCanonicalPositionCode('RAM'), 'AMC');
  assert.equal(normalizeCanonicalPositionCode('DCL'), 'DC');
  assert.equal(normalizeCanonicalPositionCode('RCB'), 'DC');
  assert.equal(normalizeCanonicalPositionCode('MCL'), 'MC');
  assert.equal(normalizeCanonicalPositionCode('RCM'), 'MC');
  assert.equal(normalizeCanonicalPositionCode('STCL'), 'ST');
  assert.equal(normalizeCanonicalPositionCode('D (L)'), 'DL');
  assert.equal(normalizeCanonicalPositionCode('AM (L)'), 'AML');
  assert.equal(normalizeCanonicalPositionCode('M (R)'), 'MR');
  assert.equal(normalizeCanonicalPositionCode('WB (L)'), 'WBL');
  assert.equal(normalizeCanonicalPositionCode('D (LC)'), null);
});

test('R660: normalizePositionRatingsMap trims keys, merges duplicates with Math.max, syncs ST/STC, and returns null when unpopulated', () => {
  assert.equal(normalizePositionRatingsMap(null), null);
  assert.equal(normalizePositionRatingsMap(undefined), null);
  assert.equal(normalizePositionRatingsMap({}), null);
  assert.equal(normalizePositionRatingsMap({ DL: 1, MC: 1 }), null);
  assert.equal(normalizePositionRatingsMap({ '   ': 20, DL: 1 }), null);

  const merged = normalizePositionRatingsMap({ DL: 20, dl: 1, ' MC ': 14, st: 18, STC: 12 });
  assert.ok(merged !== null);
  assert.equal(merged.get('DL'), 20);
  assert.equal(merged.get('MC'), 14);
  assert.equal(merged.get('ST'), 18);
  assert.equal(merged.get('STC'), 18);
});

test('R818: resolvePositionRatingsWithPrimaryFallback preserves lowercase/mixed-case ratings and applies 20 fallback only when absent', () => {
  const lowerSt = resolvePositionRatingsWithPrimaryFallback({ st: 10 }, 'STC');
  assert.equal(lowerSt.get('ST'), 10);
  assert.equal(lowerSt.get('STC'), 10);

  const mixedDr = resolvePositionRatingsWithPrimaryFallback({ ' dR ': 12 }, 'DR');
  assert.equal(mixedDr.get('DR'), 12);

  const missingPrimary = resolvePositionRatingsWithPrimaryFallback({ amr: 18 }, 'STC');
  assert.equal(missingPrimary.get('AMR'), 18);
  assert.equal(missingPrimary.get('ST'), 20);
  assert.equal(missingPrimary.get('STC'), 20);

  const unpopulated = resolvePositionRatingsWithPrimaryFallback({ dr: 1 }, 'DR');
  assert.equal(unpopulated.get('DR'), 20);

  const empty = resolvePositionRatingsWithPrimaryFallback(null, '');
  assert.equal(empty.get('MC'), 20);
});

test('parseFmPositions memoizes normalized inputs safely without exposing mutable cache entries', () => {
  const first = parseFmPositions('D/WB (RL), M (C)');
  assert.deepEqual(first, ['DR', 'DL', 'WBR', 'WBL', 'MC']);

  // Mutating the returned array must never corrupt subsequent cached lookups
  first.push('GK');
  first[0] = 'ST';

  const second = parseFmPositions('  d/wb (rl), m (c)  ');
  assert.deepEqual(second, ['DR', 'DL', 'WBR', 'WBL', 'MC']);
  assert.notEqual(second, first);

  second.pop();
  assert.deepEqual(parseFmPositions('D/WB (RL), M (C)'), ['DR', 'DL', 'WBR', 'WBL', 'MC']);

  // Empty, whitespace, null, and undefined return fresh empty arrays without sharing references
  const emptyA = parseFmPositions('');
  const emptyB = parseFmPositions('   ');
  const emptyC = parseFmPositions(null);
  const emptyD = parseFmPositions(undefined);
  emptyA.push('ST');
  assert.deepEqual(emptyB, []);
  assert.deepEqual(emptyC, []);
  assert.deepEqual(emptyD, []);

  // Exceeding the 512-entry cache bound evicts oldest entries cleanly and preserves exact results
  for (let i = 0; i < 530; i++) {
    assert.deepEqual(parseFmPositions(`D (C) UNK_${i}`), ['DC']);
  }
  const afterEviction = parseFmPositions('D/WB (RL), M (C)');
  assert.deepEqual(afterEviction, ['DR', 'DL', 'WBR', 'WBL', 'MC']);
  afterEviction.push('GK');
  assert.deepEqual(parseFmPositions('D/WB (RL), M (C)'), ['DR', 'DL', 'WBR', 'WBL', 'MC']);
});
