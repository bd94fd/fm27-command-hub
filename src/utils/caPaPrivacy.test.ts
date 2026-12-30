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

test('R905: redacts parenthesized and dash-separated CA/PA phrasings across detector, scrubber, accuracy check, and response parser without false positives', async () => {
  const { checkFm27ResponseWarnings } = await import('./fm27AccuracyCheck.ts');
  const { parseAnalystChatResponse } = await import('./analystResponse.ts');

  const bypassSamples = [
    { input: 'Scout note: CA - 145 right now.', leakedDigits: ['145'] },
    { input: 'Projected PA – 175 ceiling.', leakedDigits: ['175'] },
    { input: 'Profile shows CA — 152 in this division.', leakedDigits: ['152'] },
    { input: 'Summary lists CA/PA - 145/175 overall.', leakedDigits: ['145', '175'] },
    { input: 'Report shows Current Ability (CA): 145 for the starter.', leakedDigits: ['145'] },
    { input: 'Ceiling sits at Potential Ability (PA): 175 long term.', leakedDigits: ['175'] },
    { input: 'His Current Ability (CA) is 145 right now.', leakedDigits: ['145'] },
    {
      input: 'Card reads Current/Potential Ability (CA/PA): 145/175.',
      leakedDigits: ['145', '175'],
    },
    { input: 'Database entry: 145/175 (CA/PA) for the striker.', leakedDigits: ['145', '175'] },
    { input: 'Rated 145 (CA) / 175 (PA) by scouts.', leakedDigits: ['145', '175'] },
    { input: 'Wonderkid profile: 138 (CA) and -9 (PA).', leakedDigits: ['138', '-9'] },
    {
      input: 'Negative PA codes PA -9 and PA -8.5 remain fully redacted.',
      leakedDigits: ['-9', '-8.5'],
    },
  ];

  for (const { input, leakedDigits } of bypassSamples) {
    assert.ok(
      detectRawCaPaTokens(input).length > 0,
      `Expected detectRawCaPaTokens to catch phrasing: "${input}"`,
    );
    const scrubbed = scrubRawCaPaTokens(input);
    assert.ok(
      scrubbed.includes('[redacted]'),
      `Expected scrubRawCaPaTokens to redact phrasing: "${input}" -> "${scrubbed}"`,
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

    const accuracy = checkFm27ResponseWarnings(input);
    assert.equal(
      accuracy.passed,
      false,
      `Expected checkFm27ResponseWarnings to flag phrasing: "${input}"`,
    );
    assert.ok(
      accuracy.warnings.some((w) => w.includes('raw numeric CA/PA')),
      `Expected raw numeric CA/PA warning for "${input}", got: ${JSON.stringify(accuracy.warnings)}`,
    );

    const parsed = parseAnalystChatResponse({ analysisMarkdown: input });
    for (const digits of leakedDigits) {
      assert.equal(
        parsed.analysisMarkdown.includes(digits),
        false,
        `Expected parseAnalystChatResponse to scrub "${digits}" in "${input}" -> "${parsed.analysisMarkdown}"`,
      );
    }
  }

  const safeSamples = [
    'Match ended 2-1 after a 3 - 2 first leg.',
    'Target age band is 18-21 and ideal height is 180-185 cm.',
    'Rated CA - 4 stars and Current Ability (CA): 4/5 stars by coaches.',
    'Wing-back shows PA - 85% pass completion and 3.5★ current ability.',
    'Lowercase shorthands ca - 12 and Pa=14 stay untouched.',
  ];

  for (const safe of safeSamples) {
    assert.deepEqual(
      detectRawCaPaTokens(safe),
      [],
      `Expected safe sample to have zero detections: "${safe}"`,
    );
    assert.equal(
      scrubRawCaPaTokens(safe),
      safe,
      `Expected safe sample to remain intact: "${safe}"`,
    );
    const accuracy = checkFm27ResponseWarnings(safe);
    assert.equal(
      accuracy.warnings.some((w) => w.includes('raw numeric CA/PA')),
      false,
      `Expected zero CA/PA warnings for safe sample "${safe}", got: ${JSON.stringify(accuracy.warnings)}`,
    );
  }
});

test('R905: table-header-aware privacy detects and scrubs raw CA/PA cells in pipe-delimited and Markdown tables while preserving stars, ragged rows, and non-CA columns', () => {
  const pipeTable = [
    'Name | Pos | Age | CA | PA | Pac',
    'Bukayo Saka | AM (R) | 25 | 172 | 184 | 16',
    'Ethan Nwaneri | AM (C) | 19 | 132 | -9.5 | 15',
    'Short Row | ST (C) | 21',
    '',
    'Post-table prose with age 25 and 180-185 cm stays untouched.',
  ].join('\n');

  const pipeDetected = detectRawCaPaTokens(pipeTable);
  assert.ok(pipeDetected.some((m) => m.includes('172')));
  assert.ok(pipeDetected.some((m) => m.includes('184')));
  assert.ok(pipeDetected.some((m) => m.includes('132')));
  assert.ok(pipeDetected.some((m) => m.includes('-9.5')));

  const pipeScrubbed = scrubRawCaPaTokens(pipeTable);
  assert.ok(pipeScrubbed.includes('Bukayo Saka | AM (R) | 25 | [redacted] | [redacted] | 16'));
  assert.ok(pipeScrubbed.includes('Ethan Nwaneri | AM (C) | 19 | [redacted] | [redacted] | 15'));
  assert.ok(pipeScrubbed.includes('Short Row | ST (C) | 21'));
  assert.ok(pipeScrubbed.includes('Post-table prose with age 25 and 180-185 cm stays untouched.'));
  assert.deepEqual(detectRawCaPaTokens(pipeScrubbed), []);

  const markdownTable = [
    '| Player | Current Ability | Potential Ability | CA/PA | Passing |',
    '| --- | ---: | ---: | :---: | ---: |',
    '| Martin Odegaard | 168 | 182 | 168/182 | 18 |',
    '| Myles Lewis-Skelly | 128 | -9 | 128/-9 | 14 | extra |',
  ].join('\n');

  const mdDetected = detectRawCaPaTokens(markdownTable);
  assert.ok(mdDetected.length >= 6);
  const mdScrubbed = scrubRawCaPaTokens(markdownTable);
  assert.ok(mdScrubbed.includes('| Martin Odegaard | [redacted] | [redacted] | [redacted] | 18 |'));
  assert.ok(
    mdScrubbed.includes(
      '| Myles Lewis-Skelly | [redacted] | [redacted] | [redacted] | 14 | extra |',
    ),
  );
  assert.deepEqual(detectRawCaPaTokens(mdScrubbed), []);

  const safeStarAndAttrTable = [
    '| Player | Ability | Potential | Pa | Pass % |',
    '| --- | --- | --- | --- | --- |',
    '| Bukayo Saka | 4.5 | 5.0 | 15 | 86% |',
    '| Ethan Nwaneri | 3.5★ | 4/5 stars | 14 | 82% |',
  ].join('\n');

  assert.deepEqual(detectRawCaPaTokens(safeStarAndAttrTable), []);
  assert.equal(scrubRawCaPaTokens(safeStarAndAttrTable), safeStarAndAttrTable);
});

test('caPaPrivacy scope remains CA/PA-only without inheriting 1-20 hidden-attribute scrubbing', () => {
  const hiddenOnly =
    'Start Jane Doe because of Consistency: 17 and Important Matches: 16 despite Injury Proneness: 14.';
  assert.deepEqual(detectRawCaPaTokens(hiddenOnly), []);
  assert.equal(scrubRawCaPaTokens(hiddenOnly), hiddenOnly);
});

test('scanMarkdownPipeTables locks activeCols across data rows containing header keywords and redacts approx prefixes, word ranges, and parenthesized qualifiers', () => {
  const tableWithHeaderKeywordInData = [
    '| Player | CA | PA | Focus |',
    '| --- | ---: | ---: | --- |',
    '| Bukayo Saka | 172 | 184 | Potential |',
    '| Ethan Nwaneri | around 132 | approx. 178 | Ready |',
    '| Myles Lewis-Skelly | approx 128 | approximately 165 | Ability |',
    '| Max Dowman | about 115 | roughly 140 to 160 | Youth |',
    '| Martin Odegaard | 170 (World Class) | 145/175 (Elite) | Captain |',
  ].join('\n');

  const detected = detectRawCaPaTokens(tableWithHeaderKeywordInData);
  assert.equal(
    detected.length,
    10,
    `Expected all 10 sensitive cells detected, got: ${JSON.stringify(detected)}`,
  );

  const scrubbed = scrubRawCaPaTokens(tableWithHeaderKeywordInData);
  assert.ok(scrubbed.includes('| Bukayo Saka | [redacted] | [redacted] | Potential |'));
  assert.ok(scrubbed.includes('| Ethan Nwaneri | [redacted] | [redacted] | Ready |'));
  assert.ok(scrubbed.includes('| Myles Lewis-Skelly | [redacted] | [redacted] | Ability |'));
  assert.ok(scrubbed.includes('| Max Dowman | [redacted] | [redacted] | Youth |'));
  assert.ok(scrubbed.includes('| Martin Odegaard | [redacted] | [redacted] | Captain |'));
  assert.deepEqual(detectRawCaPaTokens(scrubbed), []);

  // Separator-less pipe tables still work when data rows contain header keywords
  const separatorLess = [
    'Player | CA | PA | Notes',
    'Bukayo Saka | 172 | 184 | Potential',
    'Ethan Nwaneri | 132 | -9.5 | Growth',
  ].join('\n');
  const scrubbedSepLess = scrubRawCaPaTokens(separatorLess);
  assert.ok(scrubbedSepLess.includes('Bukayo Saka | [redacted] | [redacted] | Potential'));
  assert.ok(scrubbedSepLess.includes('Ethan Nwaneri | [redacted] | [redacted] | Growth'));
  assert.deepEqual(detectRawCaPaTokens(scrubbedSepLess), []);

  // Safe star ratings, percentages, and low star-scale ranges remain intact
  const safeTable = [
    '| Player | Ability | Potential | Pass % |',
    '| --- | --- | --- | --- |',
    '| Bukayo Saka | 4.5★ (Elite) | 4/5 stars | 86% (High) |',
    '| Ethan Nwaneri | 4 to 5 | 3.5 (Good) | 82% |',
  ].join('\n');
  assert.deepEqual(detectRawCaPaTokens(safeTable), []);
  assert.equal(scrubRawCaPaTokens(safeTable), safeTable);
});
