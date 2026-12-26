import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRawCaPaTokens, scrubRawCaPaInPayload, scrubRawCaPaTokens } from './caPaPrivacy.ts';

test('R830: detects and scrubs all 4 star-word bypasses and all 6 paired CA/PA forms while preserving valid stars, percentages, and lowercase tokens', () => {
  const starBypassSamples = [
    'Scout report: PA 188 star winger with elite pace.',
    'Midfield target rated CA: 170 star in the division.',
    'Youth prospect has Current Ability 165 star potential.',
    'Wonderkid carries PA -9 star upside.',
  ];

  for (const sample of starBypassSamples) {
    assert.ok(
      detectRawCaPaTokens(sample).length > 0,
      `Expected detectRawCaPaTokens to catch star bypass: "${sample}"`,
    );
    const scrubbed = scrubRawCaPaTokens(sample);
    assert.ok(
      scrubbed.includes('[redacted]'),
      `Expected scrubRawCaPaTokens to redact star bypass: "${sample}" -> "${scrubbed}"`,
    );
    assert.equal(
      detectRawCaPaTokens(scrubbed).length,
      0,
      `Expected scrubbed output to have zero remaining leaks: "${scrubbed}"`,
    );
  }

  const pairedBypassSamples = [
    'Profile shows 145/175 CA/PA across scouting reports.',
    'Scout card lists CA/PA (145/175) for the striker.',
    'Shortlist note: CA (145/175) after summer breakthrough.',
    '| CA/PA | 145/175 |',
    'Overall his CA/PA sits at 145/175 in the database.',
    'Reported CA: 145 / 175 after the latest patch.',
  ];

  for (const sample of pairedBypassSamples) {
    assert.ok(
      detectRawCaPaTokens(sample).length > 0,
      `Expected detectRawCaPaTokens to catch paired bypass: "${sample}"`,
    );
    const scrubbed = scrubRawCaPaTokens(sample);
    assert.ok(
      scrubbed.includes('[redacted]'),
      `Expected scrubRawCaPaTokens to redact paired bypass: "${sample}" -> "${scrubbed}"`,
    );
    assert.ok(
      !scrubbed.includes('145') && !scrubbed.includes('175'),
      `Expected both numbers in pair to be fully redacted: "${sample}" -> "${scrubbed}"`,
    );
  }

  const safeSamples = [
    'Rated CA: 4 stars and PA: 5 stars by the coaching staff.',
    'Current Ability 3-4 stars, Potential Ability 4/5 stars.',
    'Squad star summary: 3.5★ current, 4.5★ potential, PA 85% pass accuracy.',
    'Attribute shorthand: Pa=14, ca=12, ca 145 lowercase reference.',
  ];

  for (const safe of safeSamples) {
    assert.deepEqual(
      detectRawCaPaTokens(safe),
      [],
      `Expected detectRawCaPaTokens to preserve safe string: "${safe}"`,
    );
    assert.equal(
      scrubRawCaPaTokens(safe),
      safe,
      `Expected scrubRawCaPaTokens to preserve safe string: "${safe}"`,
    );
  }
});

test('R830: scrubRawCaPaInPayload recursively redacts nested JSON payloads and optionally strips forbidden keys', () => {
  const input = {
    headline: 'Striker CA/PA sits at 145/175',
    ca: 145,
    potential_ability: 175,
    nested: {
      items: ['PA 188 star winger', 'Safe 4/5 stars rating'],
      meta: { count: 3, active: true, empty: null },
    },
  };

  const scrubbedKeepKeys = scrubRawCaPaInPayload(input);
  assert.equal(scrubbedKeepKeys.headline, 'Striker [redacted]');
  assert.equal(scrubbedKeepKeys.ca, 145);
  assert.deepEqual(scrubbedKeepKeys.nested.items, [
    '[redacted] star winger',
    'Safe 4/5 stars rating',
  ]);
  assert.deepEqual(scrubbedKeepKeys.nested.meta, { count: 3, active: true, empty: null });

  const scrubbedStripKeys = scrubRawCaPaInPayload(input, { stripForbiddenKeys: true }) as Record<
    string,
    unknown
  >;
  assert.equal('ca' in scrubbedStripKeys, false);
  assert.equal('potential_ability' in scrubbedStripKeys, false);
  assert.equal(scrubbedStripKeys.headline, 'Striker [redacted]');
});
