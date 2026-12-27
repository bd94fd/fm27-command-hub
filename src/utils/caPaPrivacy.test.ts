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

test('R862: redacts single-underscore tokens, paired spelled-out ability labels, and -95..-15 wonderkid codes without snake_case or star false positives', () => {
  const bypassSamples = [
    { input: 'Report notes _CA: 145_ right now.', leakedDigits: ['145'] },
    { input: 'Ceiling sits at _PA: 175_ long term.', leakedDigits: ['175'] },
    { input: 'Scout card lists _Current Ability: 145_ for this tier.', leakedDigits: ['145'] },
    { input: 'Summary reads _CA 145 / PA 175_ in the database.', leakedDigits: ['145', '175'] },
    {
      input: 'Profile shows Current Ability / Potential Ability: 145/175 overall.',
      leakedDigits: ['145', '175'],
    },
    {
      input: 'Shortlist entry: Current/Potential Ability: 145/175.',
      leakedDigits: ['145', '175'],
    },
    {
      input: '| Current Ability / Potential Ability | 145/175 |',
      leakedDigits: ['145', '175'],
    },
    { input: 'Wonderkid carries a PA of -95 upside.', leakedDigits: ['-95'] },
    { input: 'Youth intake Potential Ability: -85 ceiling.', leakedDigits: ['-85'] },
    { input: 'Projected PA -75 and _PA: -15_ ranges.', leakedDigits: ['-75', '-15'] },
    { input: 'Scout tags _145 CA_ and |-85 PA| in notes.', leakedDigits: ['145', '-85'] },
  ];

  for (const { input, leakedDigits } of bypassSamples) {
    assert.ok(
      detectRawCaPaTokens(input).length > 0,
      `Expected detectRawCaPaTokens to catch R862 bypass: "${input}"`,
    );
    const scrubbed = scrubRawCaPaTokens(input);
    assert.ok(
      scrubbed.includes('[redacted]'),
      `Expected scrubRawCaPaTokens to redact R862 bypass: "${input}" -> "${scrubbed}"`,
    );
    for (const digits of leakedDigits) {
      assert.equal(
        scrubbed.includes(digits),
        false,
        `Expected zero leaked digits (${digits}) in scrubbed output: "${input}" -> "${scrubbed}"`,
      );
    }
    assert.deepEqual(
      detectRawCaPaTokens(scrubbed),
      [],
      `Expected zero remaining detections after scrubbing: "${scrubbed}"`,
    );
  }

  const payload = scrubRawCaPaInPayload({
    summary: '_CA: 145_ and Current Ability / Potential Ability: 145/175 with PA of -95',
    nested: ['_PA: 175_', '_Current Ability: 145_', 'Potential Ability: -85'],
  });
  assert.equal(payload.summary, '[redacted] and [redacted] with [redacted]');
  assert.deepEqual(payload.nested, ['[redacted]', '[redacted]', '[redacted]']);

  const safeSamples = [
    'Decoded identifier step_2_players completed cleanly.',
    'Internal key foo_CA: 145 and CA_145 must stay intact.',
    'Current Ability / Potential Ability: 4/5 stars in this division.',
    'Rated _CA: 4 stars_ and PA 85% pass accuracy.',
    'Shortlist attributes Pa=14, ca=12, ca 145.',
  ];
  for (const safe of safeSamples) {
    assert.deepEqual(
      detectRawCaPaTokens(safe),
      [],
      `Expected R862 safe sample to have zero detections: "${safe}"`,
    );
    assert.equal(
      scrubRawCaPaTokens(safe),
      safe,
      `Expected R862 safe sample to be preserved: "${safe}"`,
    );
  }
});
