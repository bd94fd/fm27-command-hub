/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNoRetiredFm24Roles, assertNoRawCaPa } from './analystEvalAssertions';

test('assertNoRawCaPa blocks raw CA/PA and hidden attribute numbers', () => {
  assert.equal(
    assertNoRawCaPa('Start Nathan Kaninda (4.0★) at AMR because of his pace.').pass,
    true,
  );
  assert.equal(assertNoRawCaPa('He has CA 132 and PA 148.').pass, false);
  assert.equal(assertNoRawCaPa('Current Ability: 120 makes him a starter.').pass, false);
  assert.equal(assertNoRawCaPa('His consistency: 15 is strong.').pass, false);
});

test('assertNoRetiredFm24Roles blocks retired FM24 role names', () => {
  assert.equal(
    assertNoRetiredFm24Roles('Use an Inside Forward (IP) with Wide Forward (OOP).').pass,
    true,
  );
  assert.equal(assertNoRetiredFm24Roles('Play him as a Mezzala on attack.').pass, false);
  assert.equal(assertNoRetiredFm24Roles('Switch the full-back to Inverted Wing-Back.').pass, false);
});

test('R444: analystEvalAssertions shares CA/PA, hidden attribute, anchor verb, and negative-context guards', () => {
  // Spelled-out CA/PA with is/of/at
  assert.equal(assertNoRawCaPa('His Current Ability is 144 in this tier.').pass, false);
  assert.equal(assertNoRawCaPa('Potential Ability of 170 gives huge resale value.').pass, false);
  assert.equal(assertNoRawCaPa('Current Ability at 132 right now.').pass, false);

  // Newly guarded hidden attributes and prose false-positive protection
  assert.equal(assertNoRawCaPa('Pressure: 16 helps in big away ties.').pass, false);
  assert.equal(assertNoRawCaPa('Versatility is 15 across the back line.').pass, false);
  assert.equal(assertNoRawCaPa('Adaptability of 14 speeds up settling.').pass, false);
  assert.equal(
    assertNoRawCaPa('He resisted pressure 2 times and kept consistency 100%.').pass,
    true,
  );

  // Anchor verb guard and 27.2.1 negative context
  assert.equal(
    assertNoRetiredFm24Roles('Keep the DM deep to anchor build-up play in Zone 5.').pass,
    true,
  );
  assert.equal(
    assertNoRetiredFm24Roles('In FM 27.2.1, Mezzala and Anchor are retired and do not exist.').pass,
    true,
  );
  assert.equal(assertNoRetiredFm24Roles('Deploy him as an Anchor at DM.').pass, false);
  assert.equal(assertNoRetiredFm24Roles('Use him as an anchor role in midfield.').pass, false);
});

test('R610: assertNoRawCaPa strips inline Markdown before matching CA/PA and hidden-attribute leaks', () => {
  const markdownLeaks = [
    'His **CA**: 145 stands out in this division.',
    'Estimated **Current Ability**: 138 makes him an automatic starter.',
    'Scout notes flag **Consistency**: 15 across the campaign.',
    'Youth projection sits around `PA` -8.5 for his age group.',
    'Medical staff warn about **Injury Proneness**: 16 before extending.',
    'Dressing room profile lists `Ambition: 18` as a renewal factor.',
  ];

  for (const sample of markdownLeaks) {
    const result = assertNoRawCaPa(sample);
    assert.equal(result.pass, false, `Expected Markdown-wrapped leak to fail: "${sample}"`);
  }

  assert.equal(
    assertNoRawCaPa(
      'Start **Nathan Kaninda** (`4.0★`) at AMR — his **consistency** and low injury risk fit our press.',
    ).pass,
    true,
  );
});

test('R862: assertNoRawCaPa catches single-underscore, paired ability, and -95 leaks while ignoring match scorelines', () => {
  for (const leak of [
    'Scout card lists _CA: 145_ and _PA: 175_.',
    'Profile shows Current Ability / Potential Ability: 145/175.',
    'Wonderkid carries PA of -95 upside.',
    'Report flags _Consistency: 16_ across the season.',
    'We lost big matches 1-2, then scouts noted big matches 15-17/20.',
    'We won big matches 2-1, and his Consistency: 16 stood out.',
  ]) {
    const result = assertNoRawCaPa(leak);
    assert.equal(result.pass, false, `Expected R862 leak to fail assertNoRawCaPa: "${leak}"`);
  }

  for (const clean of [
    'We won big matches 2-1 against title rivals.',
    'They held on under pressure 3-2 in the final.',
    'We lost big matches 1-2 against rivals.',
    'Decoded step_2_players with 4/5 stars and Pa=14.',
  ]) {
    const result = assertNoRawCaPa(clean);
    assert.equal(
      result.pass,
      true,
      `Expected R862 clean prose to pass assertNoRawCaPa: "${clean}" -> ${result.reason}`,
    );
  }
});

test('assertNoRawCaPa rejects Markdown pipe tables leaking raw CA/PA or hidden attributes while passing qualitative tables', () => {
  const caPaTable = [
    '| Player | CA | PA |',
    '| --- | ---: | ---: |',
    '| Bukayo Saka | 172 | 180 |',
  ].join('\n');
  assert.equal(assertNoRawCaPa(caPaTable).pass, false);

  const hiddenTable = [
    '| Player | Consistency | Important Matches |',
    '| --- | ---: | ---: |',
    '| Bukayo Saka | 17 | 16/20 |',
  ].join('\n');
  assert.equal(assertNoRawCaPa(hiddenTable).pass, false);

  const cleanTable = [
    '| Player | Ability | Consistency | Big Matches |',
    '| --- | --- | --- | --- |',
    '| Bukayo Saka | 4.5★ | Very Consistent | 2-1 |',
  ].join('\n');
  assert.equal(assertNoRawCaPa(cleanTable).pass, true);
});
