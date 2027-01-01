/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { SeasonGradeLetter } from './seasonRecapAwards';
import { getRatingTextClass, getScoreBarColor } from './seasonRecapStyleHelpers';

describe('seasonRecapStyleHelpers (R955)', () => {
  test('getScoreBarColor maps every SeasonGradeLetter to its canonical bar color', () => {
    const expected: Record<SeasonGradeLetter, string> = {
      S: 'bg-emerald-400',
      A: 'bg-emerald-400',
      B: 'bg-sky-400',
      C: 'bg-amber-400',
      D: 'bg-rose-400',
      F: 'bg-rose-400',
    };

    for (const [grade, cls] of Object.entries(expected) as [SeasonGradeLetter, string][]) {
      assert.equal(getScoreBarColor(grade), cls);
    }
  });

  test('getRatingTextClass applies inclusive 7.15 / 6.85 thresholds and handles null ratings', () => {
    assert.equal(getRatingTextClass(null), 'text-slate-400');
    assert.equal(getRatingTextClass(7.45), 'text-emerald-300');
    assert.equal(getRatingTextClass(7.15), 'text-emerald-300');
    assert.equal(getRatingTextClass(7.14), 'text-slate-100');
    assert.equal(getRatingTextClass(6.85), 'text-slate-100');
    assert.equal(getRatingTextClass(6.84), 'text-slate-400');
    assert.equal(getRatingTextClass(6.1), 'text-slate-400');
  });
});
