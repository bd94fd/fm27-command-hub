/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FM27_ATTRIBUTE_LABELS,
  getCanonicalAttributeLabel,
  isCanonicalAttributeKey,
  resolveCanonicalAttributeKey,
} from './fm27AttributeRegistry.ts';

test('R958: isCanonicalAttributeKey distinguishes canonical keys from aliases and unknown strings', () => {
  assert.equal(isCanonicalAttributeKey('firstTouch'), true);
  assert.equal(isCanonicalAttributeKey('aerialReach'), true);
  assert.equal(isCanonicalAttributeKey('workRate'), true);
  assert.equal(isCanonicalAttributeKey('first_touch'), false);
  assert.equal(isCanonicalAttributeKey('First Touch'), false);
  assert.equal(isCanonicalAttributeKey('unknownAttr'), false);
  assert.equal(isCanonicalAttributeKey(''), false);
});

test('R958: resolveCanonicalAttributeKey and getCanonicalAttributeLabel resolve canonical, legacy, display, and fallback inputs', () => {
  assert.equal(resolveCanonicalAttributeKey(''), undefined);
  assert.equal(resolveCanonicalAttributeKey('passing'), 'passing');
  assert.equal(resolveCanonicalAttributeKey('off_the_ball'), 'offTheBall');
  assert.equal(resolveCanonicalAttributeKey('  Rushing Out (Tendency)  '), 'rushingOut');
  assert.equal(resolveCanonicalAttributeKey('AERIAL ABILITY'), 'aerialReach');
  assert.equal(resolveCanonicalAttributeKey('non_existent_stat'), undefined);

  assert.equal(getCanonicalAttributeLabel('first_touch'), FM27_ATTRIBUTE_LABELS.firstTouch);
  assert.equal(getCanonicalAttributeLabel('free kicks'), 'Free Kick Taking');
  assert.equal(getCanonicalAttributeLabel('custom_hidden_stat'), 'Custom Hidden Stat');
});
