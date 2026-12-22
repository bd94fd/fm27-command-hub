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

test('R705: abbreviatePitchRole returns canonical FM27 codes without legacy BPD or IP/OOP collisions', () => {
  assert.equal(abbreviatePitchRole('Ball-Playing Centre-Back', 'ip'), 'BPCB');
  assert.equal(abbreviatePitchRole('Advanced Wing-Back', 'ip'), 'AWB');
  assert.equal(abbreviatePitchRole('Second Striker', 'ip'), 'SS');
  assert.equal(abbreviatePitchRole('Holding Full-Back', 'oop'), 'HFB');
  assert.equal(abbreviatePitchRole('Holding Wing-Back', 'oop'), 'HWB');
  assert.equal(abbreviatePitchRole('Pressing Wing-Back', 'oop'), 'PrWB');
  assert.equal(abbreviatePitchRole('Inside Outlet Winger', 'oop'), 'IOW');
  assert.equal(abbreviatePitchRole('Playmaking Winger', 'ip'), 'PW');
  assert.equal(abbreviatePitchRole('Wide Midfielder', 'ip'), 'WM');
  assert.equal(abbreviatePitchRole('Tracking Wide Midfielder', 'oop'), 'TWM');
  assert.equal(abbreviatePitchRole('Wide Outlet Wide Midfielder', 'oop'), 'WOWM');
  assert.equal(abbreviatePitchRole('Central Outlet Centre Forward', 'oop'), 'COCF');
  assert.equal(abbreviatePitchRole('Splitting Outlet Centre Forward', 'oop'), 'SOCF');
  // Fallback acronyms for custom/unknown role strings
  assert.equal(abbreviatePitchRole('Custom Box Runner'), 'CBR');
  assert.equal(abbreviatePitchRole('Sweeper'), 'SWEE');
});
