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
