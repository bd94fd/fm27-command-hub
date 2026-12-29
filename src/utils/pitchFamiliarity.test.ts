import assert from 'node:assert/strict';
import test from 'node:test';
import { PITCH_ROWS, getPositionScore } from './pitchFamiliarity.ts';
import type { PlayerRecord } from '../types/fm27';

const rows = (p: Pick<PlayerRecord, 'position' | 'positionRatings'>) => ({
  position: p.position,
  positionRatings: p.positionRatings,
});

test('the pitch map covers every slot once, from striker to keeper', () => {
  const codes = PITCH_ROWS.flat().map((p) => p.code);
  assert.equal(codes.length, 14);
  assert.equal(new Set(codes).size, 14);
  assert.equal(PITCH_ROWS[0][0].code, 'ST');
  assert.equal(PITCH_ROWS[PITCH_ROWS.length - 1][0].code, 'GK');
});

test('an explicit position rating wins', () => {
  const player = rows({ position: 'D (C)', positionRatings: { DC: 17, MC: 4 } });
  assert.equal(getPositionScore(player, 'DC'), 17);
  assert.equal(getPositionScore(player, 'MC'), 4);
});

test('the save can spell striker ST or STC and either is understood', () => {
  assert.equal(getPositionScore(rows({ position: 'ST', positionRatings: { STC: 15 } }), 'ST'), 15);
  assert.equal(getPositionScore(rows({ position: 'ST', positionRatings: { ST: 16 } }), 'STC'), 16);
});

test('a lower-case rating key still matches', () => {
  assert.equal(
    getPositionScore(rows({ position: 'D (C)', positionRatings: { dc: 13 } }), 'DC'),
    13,
  );
});

test('without ratings the listed position decides, and unknown slots read as 1', () => {
  assert.equal(getPositionScore(rows({ position: 'D (C)' }), 'DC'), 19);
  assert.equal(getPositionScore(rows({ position: 'D (C)' }), 'DL'), 1);
  assert.equal(getPositionScore(rows({ position: 'D (R)' }), 'DR'), 18);
  assert.equal(getPositionScore(rows({ position: 'M (C)' }), 'MC'), 18);
  assert.equal(getPositionScore(rows({ position: 'AM (L)' }), 'AML'), 18);
  assert.equal(getPositionScore(rows({ position: 'GK' }), 'GK'), 19);
});

test('a rating of zero is kept, because zero is a real familiarity', () => {
  assert.equal(getPositionScore(rows({ position: 'GK', positionRatings: { ST: 0 } }), 'ST'), 0);
  assert.equal(getPositionScore(rows({ position: 'ST', positionRatings: { ST: 0 } }), 'ST'), 0);
});

test('shared parser prevents AMC->MC substring collision and scores WB/M flank strings >= 18', () => {
  assert.equal(getPositionScore(rows({ position: 'AMC' }), 'MC'), 1);
  assert.equal(getPositionScore(rows({ position: 'AM (C)' }), 'MC'), 1);
  assert.ok(getPositionScore(rows({ position: 'WB (L)' }), 'WBL') >= 18);
  assert.ok(getPositionScore(rows({ position: 'WB (R)' }), 'WBR') >= 18);
  assert.ok(getPositionScore(rows({ position: 'M (L)' }), 'ML') >= 18);
  assert.ok(getPositionScore(rows({ position: 'M (R)' }), 'MR') >= 18);
  assert.ok(getPositionScore(rows({ position: 'D/WB (RL)' }), 'WBL') >= 18);
  assert.ok(getPositionScore(rows({ position: 'D/WB (RL)' }), 'DR') >= 18);
  assert.equal(getPositionScore(rows({ position: 'D/WB (L)' }), 'DR'), 1);
});

test('all-1 sentinel maps and non-finite ratings fall back to player.position while keeping explicit zero', () => {
  const allOneStriker = rows({
    position: 'ST (C)',
    positionRatings: { GK: 1, DC: 1, MC: 1, ST: 1 },
  });
  assert.equal(getPositionScore(allOneStriker, 'ST'), 18);
  assert.equal(getPositionScore(allOneStriker, 'GK'), 1);
  assert.equal(getPositionScore(allOneStriker, 'DC'), 1);

  const allOneWithNaN = rows({
    position: 'D (C)',
    positionRatings: { ST: 1, DC: Number.NaN },
  });
  assert.equal(getPositionScore(allOneWithNaN, 'DC'), 19);
  assert.equal(getPositionScore(allOneWithNaN, 'ST'), 1);

  const nonFiniteOnly = rows({
    position: 'GK',
    positionRatings: {
      GK: Number.NaN,
      ST: Number.POSITIVE_INFINITY,
      DC: Number.NEGATIVE_INFINITY,
    },
  });
  assert.equal(getPositionScore(nonFiniteOnly, 'GK'), 19);
  assert.equal(getPositionScore(nonFiniteOnly, 'ST'), 1);
  assert.equal(getPositionScore(nonFiniteOnly, 'DC'), 1);

  const mixedPopulatedAndNonFinite = rows({
    position: 'ST (C)',
    positionRatings: { DC: 17, ST: Number.NaN, STC: Number.POSITIVE_INFINITY },
  });
  assert.equal(getPositionScore(mixedPopulatedAndNonFinite, 'DC'), 17);
  assert.equal(getPositionScore(mixedPopulatedAndNonFinite, 'ST'), 18);

  const explicitZeroAndOne = rows({
    position: 'ST (C)',
    positionRatings: { ST: 0, DC: 1 },
  });
  assert.equal(getPositionScore(explicitZeroAndOne, 'ST'), 0);
  assert.equal(getPositionScore(explicitZeroAndOne, 'DC'), 1);
});
