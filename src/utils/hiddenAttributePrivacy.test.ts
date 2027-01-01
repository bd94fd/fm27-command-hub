import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_HIDDEN_ATTRIBUTES,
  detectHiddenAttributeNames,
  findHiddenAttributeLeak,
  HIDDEN_ATTRIBUTE_LEAK_PATTERNS,
  scrubHiddenAttributesInPayload,
  scrubHiddenAttributeTokens,
} from './hiddenAttributePrivacy.ts';

test('hiddenAttributePrivacy detects and scrubs all 13 canonical hidden attributes across prose, parenthesized, reversed, markdown, and table formats', () => {
  assert.equal(CANONICAL_HIDDEN_ATTRIBUTES.length, 13);

  const multiLeak =
    'Start Jane Doe because of Consistency: 17 and Important Matches: 16 despite Injury Proneness: 14.';
  assert.deepEqual(detectHiddenAttributeNames(multiLeak), [
    'Consistency',
    'Important Matches',
    'Injury Proneness',
  ]);
  const scrubbedMulti = scrubHiddenAttributeTokens(multiLeak);
  assert.equal(
    scrubbedMulti,
    'Start Jane Doe because of [redacted] and [redacted] despite [redacted].',
  );
  assert.deepEqual(detectHiddenAttributeNames(scrubbedMulti), []);

  const allThirteenSamples: Array<{ input: string; expected: string; forbiddenDigits: string[] }> =
    [
      {
        input: '**Consistency**: 17 across the year.',
        expected: 'Consistency',
        forbiddenDigits: ['17'],
      },
      {
        input: 'Big Matches (16) and Important Matches: 16.',
        expected: 'Important Matches',
        forbiddenDigits: ['16'],
      },
      {
        input: '_Injury Proneness: 14_ is a concern.',
        expected: 'Injury Proneness',
        forbiddenDigits: ['14'],
      },
      {
        input: '`Ambition: 18` drives his contract talks.',
        expected: 'Ambition',
        forbiddenDigits: ['18'],
      },
      {
        input: 'Leader with 19/20 Professionalism.',
        expected: 'Professionalism',
        forbiddenDigits: ['19'],
      },
      {
        input: 'Dirtiness 13/20 creates card risk.',
        expected: 'Dirtiness',
        forbiddenDigits: ['13'],
      },
      {
        input: 'Adaptability around 15 helps abroad.',
        expected: 'Adaptability',
        forbiddenDigits: ['15'],
      },
      {
        input: 'Controversy is 12 in media notes.',
        expected: 'Controversy',
        forbiddenDigits: ['12'],
      },
      { input: 'Loyalty of 18 keeps him settled.', expected: 'Loyalty', forbiddenDigits: ['18'] },
      { input: 'Pressure = 16 in cup finals.', expected: 'Pressure', forbiddenDigits: ['16'] },
      { input: 'Sportsmanship at 15 overall.', expected: 'Sportsmanship', forbiddenDigits: ['15'] },
      { input: 'Temperament ~11 under fire.', expected: 'Temperament', forbiddenDigits: ['11'] },
      {
        input: '| Versatility | 14-16/20 |',
        expected: 'Versatility',
        forbiddenDigits: ['14', '16'],
      },
    ];

  for (const { input, expected, forbiddenDigits } of allThirteenSamples) {
    assert.deepEqual(
      detectHiddenAttributeNames(input),
      [expected],
      `Expected canonical attribute "${expected}" for "${input}"`,
    );
    const scrubbed = scrubHiddenAttributeTokens(input);
    assert.ok(
      scrubbed.includes('[redacted]'),
      `Expected redaction for "${input}" -> "${scrubbed}"`,
    );
    for (const digits of forbiddenDigits) {
      assert.equal(
        scrubbed.includes(digits),
        false,
        `Expected "${digits}" removed from "${input}" -> "${scrubbed}"`,
      );
    }
    assert.deepEqual(detectHiddenAttributeNames(scrubbed), []);
  }

  assert.equal(scrubHiddenAttributeTokens(''), '');
  assert.deepEqual(detectHiddenAttributeNames(''), []);
});

test('hiddenAttributePrivacy scans and redacts multi-row Markdown pipe tables while ignoring stars, percentages, descending scorelines, and qualitative cells', () => {
  const leakyTable = [
    '| Player | Consistency | Big Matches (1-20) | Injury Proneness | Pace |',
    '| --- | ---: | ---: | ---: | ---: |',
    '| Jane Doe | 17 | 16/20 | 14-16 | 15 |',
    '| Alex Roe | **15** | ~18 | 12 | 14 |',
    '| Short Row | 13 |',
    '',
    'We won big matches 2-1 against rivals.',
  ].join('\n');

  assert.deepEqual(detectHiddenAttributeNames(leakyTable), [
    'Consistency',
    'Important Matches',
    'Injury Proneness',
  ]);
  assert.equal(findHiddenAttributeLeak(leakyTable), 'Consistency: 17');

  const scrubbed = scrubHiddenAttributeTokens(leakyTable);
  assert.ok(scrubbed.includes('| Jane Doe | [redacted] | [redacted] | [redacted] | 15 |'));
  assert.ok(scrubbed.includes('| Alex Roe | [redacted] | [redacted] | [redacted] | 14 |'));
  assert.ok(scrubbed.includes('| Short Row | [redacted] |'));
  assert.ok(scrubbed.includes('We won big matches 2-1 against rivals.'));
  assert.deepEqual(detectHiddenAttributeNames(scrubbed), []);

  const safeTable = [
    '| Player | Consistency | Big Matches | Pressure | Injury Proneness |',
    '| --- | --- | --- | --- | --- |',
    '| Jane Doe | 85% | 4.5★ | 2-1 | Low Risk |',
    '| Alex Roe | 4/5 stars | 3-2 | 1-1 | Very Consistent |',
    '| Sam Coe | 4.5 | 25 | 0 | High |',
  ].join('\n');

  assert.deepEqual(detectHiddenAttributeNames(safeTable), []);
  assert.equal(findHiddenAttributeLeak(safeTable), null);
  assert.equal(scrubHiddenAttributeTokens(safeTable), safeTable);
});

test('hiddenAttributePrivacy preserves match scorelines and clean prose while scrubbing mixed scoreline + leak text', () => {
  const safeProse = [
    'We won big matches 2-1 against title rivals.',
    'They stayed composed under pressure 3-2 in the cup final.',
    'We won important matches 3-1 at home.',
    'We lost big matches 1-2 against rivals.',
    'They went down under pressure 1-2 against Ajax.',
    'Passing consistency 100% and pressure 15% above average.',
    'He played 14 big matches this season and faced 10 pressure triggers.',
  ];

  for (const sample of safeProse) {
    assert.deepEqual(detectHiddenAttributeNames(sample), [], `Expected clean prose: "${sample}"`);
    assert.equal(scrubHiddenAttributeTokens(sample), sample);
  }

  const mixed = 'We won big matches 2-1, and his Consistency: 16 stood out.';
  assert.deepEqual(detectHiddenAttributeNames(mixed), ['Consistency']);
  assert.equal(
    scrubHiddenAttributeTokens(mixed),
    'We won big matches 2-1, and his [redacted] stood out.',
  );
});

test('scrubHiddenAttributesInPayload recursively scrubs strings and optionally strips forbidden hidden-attribute JSON keys', () => {
  const input = {
    headline: 'Start Jane Doe (Consistency: 17, Injury Proneness: 14)',
    consistency: 17,
    importantMatches: 16,
    big_matches: 16,
    raw_injury_proneness: 14,
    hidden_professionalism: 18,
    pace: 16,
    nested: {
      notes: ['Important Matches: 16', 'Won big matches 2-1'],
      meta: { count: 2, active: true, empty: null },
    },
  };

  const keepKeys = scrubHiddenAttributesInPayload(input);
  assert.equal(keepKeys.headline, 'Start Jane Doe ([redacted], [redacted])');
  assert.equal(keepKeys.consistency, 17);
  assert.equal(keepKeys.pace, 16);
  assert.deepEqual(keepKeys.nested.notes, ['[redacted]', 'Won big matches 2-1']);
  assert.deepEqual(keepKeys.nested.meta, { count: 2, active: true, empty: null });

  const stripKeys = scrubHiddenAttributesInPayload(input, { stripForbiddenKeys: true }) as Record<
    string,
    unknown
  >;
  assert.equal('consistency' in stripKeys, false);
  assert.equal('importantMatches' in stripKeys, false);
  assert.equal('big_matches' in stripKeys, false);
  assert.equal('raw_injury_proneness' in stripKeys, false);
  assert.equal('hidden_professionalism' in stripKeys, false);
  assert.equal(stripKeys.pace, 16);
  assert.equal(stripKeys.headline, 'Start Jane Doe ([redacted], [redacted])');

  assert.ok(HIDDEN_ATTRIBUTE_LEAK_PATTERNS.length > 0);
});

test('hiddenAttributePrivacy locks table headers past Pressure data rows, catches approx/word-range/qualified cells, and normalizes inline Markdown in findHiddenAttributeLeak', () => {
  const resetAttemptTable = [
    '| Player | Consistency | Big Matches | Role Note |',
    '| --- | ---: | ---: | --- |',
    '| Jane Doe | around 16 | 17 (Elite) | Pressure |',
    '| Alex Roe | approx. 15 | 14 to 16 | Consistency |',
    '| Sam Coe | approx 14 | approximately 18 (Clutch) | Steady |',
    '| Pat Poe | about 13 | roughly 15 to 17/20 | Leader |',
  ].join('\n');

  assert.deepEqual(detectHiddenAttributeNames(resetAttemptTable), [
    'Consistency',
    'Important Matches',
  ]);
  const scrubbed = scrubHiddenAttributeTokens(resetAttemptTable);
  assert.ok(scrubbed.includes('| Jane Doe | [redacted] | [redacted] | Pressure |'));
  assert.ok(scrubbed.includes('| Alex Roe | [redacted] | [redacted] | Consistency |'));
  assert.ok(scrubbed.includes('| Sam Coe | [redacted] | [redacted] | Steady |'));
  assert.ok(scrubbed.includes('| Pat Poe | [redacted] | [redacted] | Leader |'));
  assert.deepEqual(detectHiddenAttributeNames(scrubbed), []);

  // Safe scale references, percentages, stars, and qualitative parenthesized text stay intact
  const safeTable = [
    '| Player | Consistency | Big Matches | Pressure |',
    '| --- | --- | --- | --- |',
    '| Jane Doe | 1 to 20 | 4.5★ (Elite) | 86% (High) |',
    '| Alex Roe | Low Risk (1-20) | 4/5 stars | 2-1 |',
  ].join('\n');
  assert.deepEqual(detectHiddenAttributeNames(safeTable), []);
  assert.equal(findHiddenAttributeLeak(safeTable), null);
  assert.equal(scrubHiddenAttributeTokens(safeTable), safeTable);

  // findHiddenAttributeLeak catches Markdown-wrapped labels with default patterns
  assert.equal(findHiddenAttributeLeak('**Consistency**: 16 across the year.'), 'Consistency: 16');
  assert.equal(
    findHiddenAttributeLeak('_Injury Proneness_: 14 is a concern.'),
    'Injury Proneness: 14',
  );
  assert.equal(findHiddenAttributeLeak('`Big Matches`: 17 in finals.'), 'Big Matches: 17');
  assert.equal(findHiddenAttributeLeak('We won **big matches** 2-1 against rivals.'), null);
});

test('R973: preserves multi-digit coaching prose ranges while detecting and redacting dash connectors and hyphenated aliases', () => {
  const safeCoachingProse = [
    'Keep high pressure 10-12 minutes after kick-off and push 5-10 yards higher.',
    'Apply high-pressure 10-12 minutes into the second half.',
    'We won big matches 2-1 against rivals.',
    'They went down under pressure 1-2 against Ajax.',
  ];
  for (const sample of safeCoachingProse) {
    assert.deepEqual(
      detectHiddenAttributeNames(sample),
      [],
      `Expected zero hidden attribute detections for "${sample}"`,
    );
    assert.equal(findHiddenAttributeLeak(sample), null);
    assert.equal(scrubHiddenAttributeTokens(sample), sample);
  }

  const dashAndHyphenLeaks: Array<{ input: string; expected: string; digits: string[] }> = [
    { input: '**Consistency** — 16 across the season.', expected: 'Consistency', digits: ['16'] },
    {
      input: 'Injury Proneness - 14 raises rotation risk.',
      expected: 'Injury Proneness',
      digits: ['14'],
    },
    {
      input: 'Important Matches – 15/20 in knockouts.',
      expected: 'Important Matches',
      digits: ['15'],
    },
    {
      input: 'Injury-Proneness: 14 in medical notes.',
      expected: 'Injury Proneness',
      digits: ['14'],
    },
    { input: 'Big-Matches: 16 makes him reliable.', expected: 'Important Matches', digits: ['16'] },
    {
      input: 'Important-Matches (15) and 16/20 Big-Matches.',
      expected: 'Important Matches',
      digits: ['15', '16'],
    },
    { input: '14 Injury-Proneness is a red flag.', expected: 'Injury Proneness', digits: ['14'] },
  ];
  for (const { input, expected, digits } of dashAndHyphenLeaks) {
    assert.deepEqual(
      detectHiddenAttributeNames(input),
      [expected],
      `Expected "${expected}" for "${input}"`,
    );
    assert.ok(findHiddenAttributeLeak(input), `Expected leak match for "${input}"`);
    const scrubbed = scrubHiddenAttributeTokens(input);
    assert.ok(scrubbed.includes('[redacted]'), `Expected [redacted] in "${scrubbed}"`);
    for (const d of digits) {
      assert.equal(scrubbed.includes(d), false, `Expected "${d}" removed from "${scrubbed}"`);
    }
    assert.deepEqual(detectHiddenAttributeNames(scrubbed), []);
  }

  const hyphenatedTable = [
    '| Player | Injury-Proneness | Big-Matches | Important-Matches (1-20) | Pace |',
    '| --- | ---: | ---: | ---: | ---: |',
    '| Jane Doe | 14 | 16 | 15/20 | 15 |',
  ].join('\n');
  assert.deepEqual(detectHiddenAttributeNames(hyphenatedTable), [
    'Injury Proneness',
    'Important Matches',
  ]);
  const scrubbedTable = scrubHiddenAttributeTokens(hyphenatedTable);
  assert.ok(scrubbedTable.includes('| Jane Doe | [redacted] | [redacted] | [redacted] | 15 |'));
  assert.deepEqual(detectHiddenAttributeNames(scrubbedTable), []);
});
