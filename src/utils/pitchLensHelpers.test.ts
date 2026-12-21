/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { abbreviatePitchRole } from './pitchLensHelpers';

test('R682: abbreviatePitchRole maps canonical FM27 IP/OOP roles unambiguously', () => {
  assert.equal(abbreviatePitchRole('Inside Full-Back'), 'IFB');
  assert.equal(abbreviatePitchRole('Playmaking Wing-Back'), 'PWB');
  assert.equal(abbreviatePitchRole('Target Centre Forward'), 'TCF');
  assert.equal(abbreviatePitchRole('Tracking Centre Forward'), 'TrCF');
  assert.equal(abbreviatePitchRole('Central Outlet Attacking Midfielder'), 'COAM');
  assert.equal(abbreviatePitchRole('Screening Central Midfielder'), 'SCM');
  assert.equal(abbreviatePitchRole('False Nine'), 'F9');
});
