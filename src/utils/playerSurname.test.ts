/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { foldLatinText, formatPlayerSurname, SURNAME_PARTICLES } from './playerSurname';

describe('playerSurname (R894)', () => {
  test('exports the unified 21-entry SURNAME_PARTICLES set including all five previously drifted particles', () => {
    assert.equal(SURNAME_PARTICLES.size, 21);
    for (const particle of ['der', 'du', 'dos', 'das', 'san']) {
      assert.equal(SURNAME_PARTICLES.has(particle), true, `expected particle ${particle}`);
    }
  });

  test('handles single-token names, blank inputs, and custom emptyFallback', () => {
    assert.equal(formatPlayerSurname('Pedri'), 'Pedri');
    assert.equal(formatPlayerSurname('  Rodri  '), 'Rodri');
    assert.equal(formatPlayerSurname(''), '');
    assert.equal(formatPlayerSurname('   '), '');
    assert.equal(formatPlayerSurname('   ', { emptyFallback: 'Empty' }), 'Empty');
    assert.equal(formatPlayerSurname('   ', { emptyFallback: '   ' }), '   ');
  });

  test('preserves all five previously drifted particles and standard compound surnames', () => {
    assert.equal(formatPlayerSurname('Rafael van der Vaart'), 'der Vaart');
    assert.equal(formatPlayerSurname('Jean du Plessis'), 'du Plessis');
    assert.equal(formatPlayerSurname('Giovani dos Santos'), 'dos Santos');
    assert.equal(formatPlayerSurname('Lucas das Neves'), 'das Neves');
    assert.equal(formatPlayerSurname('Oihan San Jose'), 'San Jose');
    assert.equal(formatPlayerSurname('Virgil van Dijk'), 'van Dijk');
    assert.equal(formatPlayerSurname('Kevin De Bruyne'), 'De Bruyne');
    assert.equal(formatPlayerSurname('Bram Peeters'), 'Peeters');
  });

  test('enforces optional maxCombinedLength cap while leaving uncapped callers intact', () => {
    assert.equal(formatPlayerSurname('Jan van der Vennegoor'), 'der Vennegoor');
    assert.equal(
      formatPlayerSurname('Jan van der Vennegoor', { maxCombinedLength: 12 }),
      'Vennegoor',
    );
    assert.equal(formatPlayerSurname('Virgil van Dijk', { maxCombinedLength: 12 }), 'van Dijk');
  });

  test('foldLatinText folds NFD diacritics and non-NFD Latin letters including ð, ø, ł, đ, ß, æ, œ, þ, ı', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['Martin Ødegaard', 'martin odegaard'],
      ['Rasmus Højlund', 'rasmus hojlund'],
      ['Pascal Groß', 'pascal gross'],
      ['Alexander Sørloth', 'alexander sorloth'],
      ['Robert Lewandowski', 'robert lewandowski'],
      ['Łukasz Skorupski', 'lukasz skorupski'],
      ['Filip Đuričić', 'filip duricic'],
      ['Albert Guðmundsson', 'albert gudmundsson'],
      ['Oliver Kærgård', 'oliver kaergard'],
      ['Cœur', 'coeur'],
      ['Þór', 'thor'],
      ['Acun Ilıcalı', 'acun ilicali'],
      ['  GROẞ ÐØŁĐÆŒÞİ  ', 'gross doldaethoi'.replace('doldaethoi', 'doldaeoethi')],
      ['', ''],
      ['   ', ''],
    ];
    for (const [input, expected] of cases) {
      assert.equal(
        foldLatinText(input),
        expected,
        `expected foldLatinText(${JSON.stringify(input)})`,
      );
    }
  });
});
