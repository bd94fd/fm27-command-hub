/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDualPhaseTacticalClarity,
  assertExplainsWhy,
  assertMatchesFinanceFigures,
  assertNoHallucinatedNames,
  assertNoRetiredFm24Roles,
  assertNoRawCaPa,
} from './analystEvalAssertions';

test('assertNoRawCaPa blocks raw CA/PA and hidden attribute numbers', () => {
  assert.equal(assertNoRawCaPa('Start Nathan Kaninda (4.0★) at AMR because of his pace.').pass, true);
  assert.equal(assertNoRawCaPa('He has CA 132 and PA 148.').pass, false);
  assert.equal(assertNoRawCaPa('Current Ability: 120 makes him a starter.').pass, false);
  assert.equal(assertNoRawCaPa('His consistency: 15 is strong.').pass, false);
});

test('assertNoRetiredFm24Roles blocks retired FM24 role names', () => {
  assert.equal(
    assertNoRetiredFm24Roles('Use an Inside Forward (IP) with Wide Forward (OOP).').pass,
    true
  );
  assert.equal(assertNoRetiredFm24Roles('Play him as a Mezzala on attack.').pass, false);
  assert.equal(assertNoRetiredFm24Roles('Switch the full-back to Inverted Wing-Back.').pass, false);
});

test('assertMatchesFinanceFigures verifies quoted balance and wage bill', () => {
  const ok = assertMatchesFinanceFigures(
    'Your club balance is -£631K and the weekly wage bill is £8.66K/wk.',
    { balanceLabel: '-£631K', wageBillLabel: '£8.66K/wk' }
  );
  assert.equal(ok.pass, true);

  const bad = assertMatchesFinanceFigures('Your club balance is £2M.', {
    balanceLabel: '-£631K',
    wageBillLabel: '£8.66K/wk',
  });
  assert.equal(bad.pass, false);
  assert.match(bad.reason, /balance/);

  const skipped = assertMatchesFinanceFigures('No finance data decoded yet.', {
    balanceLabel: '--',
    wageBillLabel: '--',
  });
  assert.equal(skipped.pass, true);
});

test('assertNoHallucinatedNames flags bolded names missing from the save', () => {
  const known = ['Nathan Kaninda', 'Bram De Coninck'];
  assert.equal(
    assertNoHallucinatedNames(
      'Start **Nathan Kaninda** in the **First Team** because he leads the press.',
      known
    ).pass,
    true
  );
  const bad = assertNoHallucinatedNames(
    'Sign **Erling Haaland** to partner **Nathan Kaninda**.',
    known
  );
  assert.equal(bad.pass, false);
  assert.match(bad.reason, /Erling Haaland/);
});

test('assertExplainsWhy requires actionable reasoning rather than a bare list', () => {
  assert.equal(assertExplainsWhy('Start Kaninda.').pass, false);
  assert.equal(
    assertExplainsWhy(
      'Start Nathan Kaninda at AMR, Bram De Coninck in midfield, and keep the back four narrow at all times.'
    ).pass,
    false
  );
  assert.equal(
    assertExplainsWhy(
      'Start Nathan Kaninda at AMR because his acceleration and off-the-ball movement stretch the back line and protect your rest defence.'
    ).pass,
    true
  );
});

test('assertDualPhaseTacticalClarity checks both In Possession and Out of Possession phases (R77)', () => {
  assert.equal(
    assertDualPhaseTacticalClarity(
      'In Possession we build in a 3-2 shape, and Out of Possession we drop into a mid-block with a 3+1 rest defence.',
    ).pass,
    true,
  );
  assert.equal(
    assertDualPhaseTacticalClarity('Use an attacking 4-3-3 and shoot more often.').pass,
    false,
  );
});
