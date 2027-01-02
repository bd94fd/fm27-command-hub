import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MISSING_VALUE,
  formatAge,
  formatContractExpiry,
  formatNation,
  formatShortContractExpiry,
  isPlaceholderValue,
  slugifyPlayerName,
} from './displayValue';

test('display values use one missing placeholder', () => {
  assert.equal(MISSING_VALUE, '--');
  assert.equal(formatNation('Belgium'), 'Belgium');
  assert.equal(formatNation('Unknown'), MISSING_VALUE);
  assert.equal(formatNation(undefined), MISSING_VALUE);
  assert.equal(formatAge(24.6), '25');
  assert.equal(formatAge(0), MISSING_VALUE);
  assert.equal(formatContractExpiry('30/06/2027'), '2027-06-30');
  assert.equal(formatContractExpiry('End of season'), 'End of season');
  assert.equal(formatContractExpiry('N/A'), MISSING_VALUE);
  assert.equal(formatShortContractExpiry('30/06/2027'), '06/27');
  assert.equal(isPlaceholderValue('–'), true);
  assert.equal(isPlaceholderValue('Zambia'), false);
});

test('slugifyPlayerName normalizes accents and punctuation with safe fallback', () => {
  assert.equal(slugifyPlayerName('René Vanden Borre'), 'ren-vanden-borre');
  assert.equal(slugifyPlayerName('Jamie Tartt'), 'jamie-tartt');
  assert.equal(slugifyPlayerName('   '), 'fm27-player');
  assert.equal(slugifyPlayerName('★★★'), 'fm27-player');
});
