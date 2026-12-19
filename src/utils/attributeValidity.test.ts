import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasRecordedAppearances,
  isValidAttribute,
  parseAppearanceCount,
  readAttributeWithScoutFallback,
  readPlayerAttribute,
  readStaffAttribute,
  readStrictTargetAttribute,
  readValidAttribute,
} from './attributeValidity.ts';

test('readValidAttribute returns 1..20 numbers and null for missing/invalid/<=0 values', () => {
  assert.equal(readValidAttribute(1), 1);
  assert.equal(readValidAttribute(14), 14);
  assert.equal(readValidAttribute(20), 20);
  assert.equal(readValidAttribute(25), 20);
  assert.equal(readValidAttribute(0), null);
  assert.equal(readValidAttribute(-3), null);
  assert.equal(readValidAttribute(Number.NaN), null);
  assert.equal(readValidAttribute(Number.POSITIVE_INFINITY), null);
  assert.equal(readValidAttribute(undefined), null);
  assert.equal(readValidAttribute(null), null);
  assert.equal(readValidAttribute('14'), null);
});

test('isValidAttribute narrows finite numbers strictly within 1..20', () => {
  assert.equal(isValidAttribute(1), true);
  assert.equal(isValidAttribute(20), true);
  assert.equal(isValidAttribute(0), false);
  assert.equal(isValidAttribute(21), false);
  assert.equal(isValidAttribute(Number.NaN), false);
  assert.equal(isValidAttribute(undefined), false);
});

test('readPlayerAttribute and readStaffAttribute safely handle absent maps and zero values', () => {
  assert.equal(readPlayerAttribute(null, 'finishing'), null);
  assert.equal(readPlayerAttribute({ attributes: { finishing: 0, pace: 15 } }, 'finishing'), null);
  assert.equal(readPlayerAttribute({ attributes: { finishing: 0, pace: 15 } }, 'pace'), 15);

  assert.equal(readStaffAttribute(null, 'attacking' as never), null);
  assert.equal(readStaffAttribute({ attacking: 0, defending: 17 }, 'attacking'), null);
  assert.equal(readStaffAttribute({ attacking: 0, defending: 17 }, 'defending'), 17);
});

test('R403: readAttributeWithScoutFallback validates direct and key* scout attributes without accepting 0 or NaN', () => {
  assert.equal(readAttributeWithScoutFallback(null, 'pace'), null);
  assert.equal(readAttributeWithScoutFallback({ pace: 15, keyPace: 19 }, 'pace'), 15);
  assert.equal(readAttributeWithScoutFallback({ pace: 0, keyPace: 17 }, 'pace'), 17);
  assert.equal(readAttributeWithScoutFallback({ keyPace: 0 }, 'pace'), null);
  assert.equal(readAttributeWithScoutFallback({ keyPace: Number.NaN }, 'pace'), null);
  assert.equal(readAttributeWithScoutFallback({ keyStamina: 14 }, 'stamina'), 14);
  assert.equal(readAttributeWithScoutFallback({ keyDecision: 13 }, 'decisions'), 13);
  assert.equal(readAttributeWithScoutFallback({ keyVision: 16 }, 'vision'), 16);
  assert.equal(readAttributeWithScoutFallback({ keyVision: -2 }, 'vision'), null);
  assert.equal(readAttributeWithScoutFallback({ keyPace: 15 }, 'finishing'), null);
});

test('R403: parseAppearanceCount and hasRecordedAppearances treat 0 (0) and placeholders as unplayed', () => {
  assert.equal(parseAppearanceCount('0'), 0);
  assert.equal(parseAppearanceCount('0 (0)'), 0);
  assert.equal(parseAppearanceCount('0(0)'), 0);
  assert.equal(parseAppearanceCount(' 0 ( 0 ) '), 0);
  assert.equal(parseAppearanceCount('--'), 0);
  assert.equal(parseAppearanceCount(''), 0);
  assert.equal(parseAppearanceCount(null), 0);
  assert.equal(parseAppearanceCount(0), 0);
  assert.equal(hasRecordedAppearances('0 (0)'), false);
  assert.equal(hasRecordedAppearances('0'), false);

  assert.equal(parseAppearanceCount('0 (2)'), 2);
  assert.equal(parseAppearanceCount('1 (0)'), 1);
  assert.equal(parseAppearanceCount('12 (3)'), 15);
  assert.equal(parseAppearanceCount(5), 5);
  assert.equal(hasRecordedAppearances('0 (2)'), true);
  assert.equal(hasRecordedAppearances('12 (3)'), true);
});

test('R548: readStrictTargetAttribute enforces 1..20 bounds without clamping, rounds fractions, and falls back to legacy scout keys', () => {
  assert.equal(readStrictTargetAttribute(null, 'pace'), null);
  assert.equal(readStrictTargetAttribute(undefined, 'pace'), null);
  assert.equal(readStrictTargetAttribute({ pace: 15, keyPace: 19 }, 'pace'), 15);
  // Fractional values in 1..20 are rounded
  assert.equal(readStrictTargetAttribute({ pace: 14.6 }, 'pace'), 15);
  assert.equal(readStrictTargetAttribute({ keyStamina: 13.4 }, 'stamina'), 13);
  // Out-of-range values (< 1 or > 20) are rejected as null (never clamped)
  assert.equal(readStrictTargetAttribute({ pace: 0 }, 'pace'), null);
  assert.equal(readStrictTargetAttribute({ pace: 0.9 }, 'pace'), null);
  assert.equal(readStrictTargetAttribute({ pace: 21 }, 'pace'), null);
  assert.equal(readStrictTargetAttribute({ pace: Number.NaN }, 'pace'), null);
  assert.equal(readStrictTargetAttribute({ pace: Number.POSITIVE_INFINITY }, 'pace'), null);
  // Zero/invalid direct value falls back to valid legacy key
  assert.equal(readStrictTargetAttribute({ pace: 0, keyPace: 17 }, 'pace'), 17);
  assert.equal(readStrictTargetAttribute({ stamina: 25, keyStamina: 16 }, 'stamina'), 16);
  assert.equal(readStrictTargetAttribute({ decisions: 0, keyDecision: 14 }, 'decisions'), 14);
  assert.equal(readStrictTargetAttribute({ vision: Number.NaN, keyVision: 15.5 }, 'vision'), 16);
  // Out-of-range legacy keys are also rejected
  assert.equal(readStrictTargetAttribute({ keyPace: 25 }, 'pace'), null);
  assert.equal(readStrictTargetAttribute({ keyVision: 0 }, 'vision'), null);
  // Non-mapped keys do not fall back
  assert.equal(readStrictTargetAttribute({ keyPace: 18 }, 'finishing'), null);
});
