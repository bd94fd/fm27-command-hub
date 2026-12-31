import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAnalystMarkdownPlainText,
  flattenAnalystInlineTokens,
  groupAnalystMarkdownBlocks,
  parseAnalystInlineTokens,
  parseAnalystMarkdownBlocks,
} from './analystMarkdown';

test('parseAnalystMarkdownBlocks parses headings, dividers, bullets, numbered items, and strips inline citations', () => {
  const sample = [
    '## Matchday Verdict [Hub · Live Club Snapshot]',
    '',
    '### Next-Match Tactical Plan [Matches · Last Match Blueprint]',
    '#### 1. Flank Protection [Knowledge Base]',
    '* Switch both wingers to **Tracking Winger (TW)** OOP [Matches · Last Match Blueprint].',
    '- Avoid *Wide Outlet Winger* against overlapping full-backs.',
    '---',
    '1. Keep `4-3-3 DM Wide` compact in Zone 5.',
    '2) Monitor fatigue at 62 minutes.',
    '',
  ].join('\n');

  const blocks = parseAnalystMarkdownBlocks(sample);
  assert.deepEqual(blocks, [
    { type: 'h2', text: 'Matchday Verdict' },
    { type: 'spacer' },
    { type: 'h3', text: 'Next-Match Tactical Plan' },
    { type: 'h4', text: '1. Flank Protection' },
    {
      type: 'bullet',
      text: 'Switch both wingers to **Tracking Winger (TW)** OOP.',
      depth: 0,
    },
    {
      type: 'bullet',
      text: 'Avoid *Wide Outlet Winger* against overlapping full-backs.',
      depth: 0,
    },
    { type: 'divider' },
    { type: 'numbered', index: '1', text: 'Keep `4-3-3 DM Wide` compact in Zone 5.' },
    { type: 'numbered', index: '2', text: 'Monitor fatigue at 62 minutes.' },
  ]);
});

test('parseAnalystMarkdownBlocks parses blockquotes, markdown tables, and depth-clamped nested bullets', () => {
  const sample = [
    '> *Local Tactical Briefing — Offline Playbook Mode.* [Hub · Auto-Sync]',
    '> Second line of the callout.',
    '',
    '| Player | Role | Fit |',
    '| :--- | :---: | ---: |',
    '| **Wolf Ackx** | Inside Forward IP | `88/100` |',
    '| J. Peeters | Tracking Winger OOP | 82/100 |',
    '',
    '- **Positional Weak Spots:**',
    '  - **AMR** (Depth 1, 2 spaces) [Squad · Best XI]',
    '    - Sub-detail (Depth 2, 4 spaces)',
    '      - Over-indented (clamped to Depth 2)',
    '\t- Tab-indented (Depth 1)',
  ].join('\n');

  const blocks = parseAnalystMarkdownBlocks(sample);
  assert.deepEqual(blocks, [
    {
      type: 'blockquote',
      text: '*Local Tactical Briefing — Offline Playbook Mode.* Second line of the callout.',
    },
    { type: 'spacer' },
    {
      type: 'table',
      headers: ['Player', 'Role', 'Fit'],
      rows: [
        ['**Wolf Ackx**', 'Inside Forward IP', '`88/100`'],
        ['J. Peeters', 'Tracking Winger OOP', '82/100'],
      ],
    },
    { type: 'spacer' },
    { type: 'bullet', text: '**Positional Weak Spots:**', depth: 0 },
    { type: 'bullet', text: '**AMR** (Depth 1, 2 spaces)', depth: 1 },
    { type: 'bullet', text: 'Sub-detail (Depth 2, 4 spaces)', depth: 2 },
    { type: 'bullet', text: 'Over-indented (clamped to Depth 2)', depth: 2 },
    { type: 'bullet', text: 'Tab-indented (Depth 1)', depth: 1 },
  ]);
});

test('parseAnalystMarkdownBlocks falls back to regular blocks for prose pipes and malformed table rows', () => {
  const sample = [
    '- **Save Date:** 15/12/2026 | **Standing:** 2nd (39 pts)',
    '- **Squad Health:** 14 Core | 3 Sell Candidates | 2 Dev Loans Out',
    '',
    'Not a table | because next line is not a separator',
    'Still regular prose | with a pipe',
    '',
    '| Col A | Col B |',
    '| --- |',
    '| Mismatched separator | stays paragraph |',
  ].join('\n');

  const blocks = parseAnalystMarkdownBlocks(sample);
  assert.equal(
    blocks.some((b) => b.type === 'table'),
    false,
  );
  assert.deepEqual(blocks, [
    {
      type: 'bullet',
      text: '**Save Date:** 15/12/2026 | **Standing:** 2nd (39 pts)',
      depth: 0,
    },
    {
      type: 'bullet',
      text: '**Squad Health:** 14 Core | 3 Sell Candidates | 2 Dev Loans Out',
      depth: 0,
    },
    { type: 'spacer' },
    { type: 'paragraph', text: 'Not a table | because next line is not a separator' },
    { type: 'paragraph', text: 'Still regular prose | with a pipe' },
    { type: 'spacer' },
    { type: 'paragraph', text: '| Col A | Col B |' },
    { type: 'paragraph', text: '| --- |' },
    { type: 'paragraph', text: '| Mismatched separator | stays paragraph |' },
  ]);
});

test('parseAnalystMarkdownBlocks handles empty and whitespace-only input', () => {
  assert.deepEqual(parseAnalystMarkdownBlocks(''), []);
  assert.deepEqual(parseAnalystMarkdownBlocks('   \n\n  '), []);
  assert.deepEqual(parseAnalystMarkdownBlocks(null), []);
});

test('parseAnalystInlineTokens parses bold, italic, inline code, and plain text without leaking raw markers', () => {
  assert.deepEqual(
    parseAnalystInlineTokens(
      'Switch *Wide Outlet Winger* to **Tracking Winger** in `4-3-3 DM Wide`.',
    ),
    [
      { type: 'text', text: 'Switch ' },
      { type: 'italic', text: 'Wide Outlet Winger' },
      { type: 'text', text: ' to ' },
      { type: 'bold', text: 'Tracking Winger' },
      { type: 'text', text: ' in ' },
      { type: 'code', text: '4-3-3 DM Wide' },
      { type: 'text', text: '.' },
    ],
  );
  assert.deepEqual(parseAnalystInlineTokens(''), []);
});

test('R551: parseAnalystMarkdownBlocks parses single-hash # headings as h2 blocks', () => {
  const blocks = parseAnalystMarkdownBlocks(
    ['# Tactical Briefing [Hub · Live Club Snapshot]', 'Keep a compact mid block.'].join('\n'),
  );
  assert.deepEqual(blocks, [
    { type: 'h2', text: 'Tactical Briefing' },
    { type: 'paragraph', text: 'Keep a compact mid block.' },
  ]);
});

test('R551: parseAnalystInlineTokens supports bold-italic and protects inline code spans from emphasis or unmatched asterisks', () => {
  assert.deepEqual(
    parseAnalystInlineTokens(
      '***Priority***: compare `x * y` with **high press** and *mid block* plus a stray * before `a * b`.',
    ),
    [
      { type: 'bold-italic', text: 'Priority' },
      { type: 'text', text: ': compare ' },
      { type: 'code', text: 'x * y' },
      { type: 'text', text: ' with ' },
      { type: 'bold', text: 'high press' },
      { type: 'text', text: ' and ' },
      { type: 'italic', text: 'mid block' },
      { type: 'text', text: ' plus a stray * before ' },
      { type: 'code', text: 'a * b' },
      { type: 'text', text: '.' },
    ],
  );
});

test('R609: parseAnalystInlineTokens keeps star ratings plain while supporting real italics and nested italic inside bold', () => {
  assert.deepEqual(parseAnalystInlineTokens('4* starter vs 3* backup and 3.5*–4* prospect'), [
    { type: 'text', text: '4* starter vs 3* backup and 3.5*–4* prospect' },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('**4* starter vs 3* backup**'), [
    { type: 'bold', text: '4* starter vs 3* backup' },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('**Keep *wide* pressure** and (*mid block*).'), [
    { type: 'bold', text: 'Keep ' },
    { type: 'bold-italic', text: 'wide' },
    { type: 'bold', text: ' pressure' },
    { type: 'text', text: ' and (' },
    { type: 'italic', text: 'mid block' },
    { type: 'text', text: ').' },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('**Press *early*** on goal kicks'), [
    { type: 'bold', text: 'Press ' },
    { type: 'bold-italic', text: 'early' },
    { type: 'text', text: ' on goal kicks' },
  ]);
});

test('R609: parseAnalystMarkdownBlocks accepts 1-dash and 2-dash GFM table dividers', () => {
  const sample = [
    '| Pos | Role | Fit |',
    '|-|--|:-:|',
    '| AML | Inside Forward | 88 |',
    '| DM | Anchor | 84 |',
  ].join('\n');

  assert.deepEqual(parseAnalystMarkdownBlocks(sample), [
    {
      type: 'table',
      headers: ['Pos', 'Role', 'Fit'],
      rows: [
        ['AML', 'Inside Forward', '88'],
        ['DM', 'Anchor', '84'],
      ],
    },
  ]);
});

test('R609: parseAnalystMarkdownBlocks parses fenced code blocks preserving indentation and handles unclosed fences safely', () => {
  const closedSample = [
    '### Rest-Defence Shape',
    '```text',
    '      ST',
    '  LW      RW',
    '     DM',
    '```',
    'Hold the DM centrally.',
  ].join('\n');

  assert.deepEqual(parseAnalystMarkdownBlocks(closedSample), [
    { type: 'h3', text: 'Rest-Defence Shape' },
    {
      type: 'code-block',
      language: 'text',
      code: ['      ST', '  LW      RW', '     DM'].join('\n'),
    },
    { type: 'paragraph', text: 'Hold the DM centrally.' },
  ]);

  const unclosedSample = ['Shape preview:', '```', '  CB    CB', '    GK'].join('\n');
  assert.deepEqual(parseAnalystMarkdownBlocks(unclosedSample), [
    { type: 'paragraph', text: 'Shape preview:' },
    { type: 'code-block', code: ['  CB    CB', '    GK'].join('\n') },
  ]);

  assert.deepEqual(parseAnalystMarkdownBlocks('Trailing fence\n```'), [
    { type: 'paragraph', text: 'Trailing fence' },
  ]);
});

test('R663: parseAnalystInlineTokens supports emphasis wrapping inline code, inert asterisks inside code, and unclosed backticks safely', () => {
  assert.deepEqual(parseAnalystInlineTokens('**Switch to `Pressing Full-Back` in OOP**'), [
    { type: 'bold', text: 'Switch to ' },
    { type: 'code', text: 'Pressing Full-Back' },
    { type: 'bold', text: ' in OOP' },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('**Compare `x * y` and `a ** b` now**'), [
    { type: 'bold', text: 'Compare ' },
    { type: 'code', text: 'x * y' },
    { type: 'bold', text: ' and ' },
    { type: 'code', text: 'a ** b' },
    { type: 'bold', text: ' now' },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('*Keep `4-3-3 * wide` compact*'), [
    { type: 'italic', text: 'Keep ' },
    { type: 'code', text: '4-3-3 * wide' },
    { type: 'italic', text: ' compact' },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('***Priority `DM * pivot`***'), [
    { type: 'bold-italic', text: 'Priority ' },
    { type: 'code', text: 'DM * pivot' },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('**Unclosed `code in bold**'), [
    { type: 'bold', text: 'Unclosed `code in bold' },
  ]);

  const blocks = parseAnalystMarkdownBlocks('**Key Takeaway [Hub · Finances]**');
  assert.deepEqual(blocks, [{ type: 'paragraph', text: '**Key Takeaway**' }]);
  assert.deepEqual(parseAnalystInlineTokens(blocks[0].type === 'paragraph' ? blocks[0].text : ''), [
    { type: 'bold', text: 'Key Takeaway' },
  ]);
});

test('R663: parseAnalystMarkdownBlocks preserves table columns with backticked or escaped pipes, unclosed backticks, and maps H5/H6 to h4', () => {
  const sample = [
    '##### Deep Tactical Note [Knowledge Base]',
    '###### Sub-detail Heading',
    '',
    '| Role | Phase | Fit |',
    '| :--- | :---: | ---: |',
    '| Inside Forward | `IP | OOP` | 88 |',
    '| Pressing Full-Back | IP \\| OOP | 84 |',
    '| Anchor | `unclosed | 79 |',
  ].join('\n');

  assert.deepEqual(parseAnalystMarkdownBlocks(sample), [
    { type: 'h4', text: 'Deep Tactical Note' },
    { type: 'h4', text: 'Sub-detail Heading' },
    { type: 'spacer' },
    {
      type: 'table',
      headers: ['Role', 'Phase', 'Fit'],
      rows: [
        ['Inside Forward', '`IP | OOP`', '88'],
        ['Pressing Full-Back', 'IP | OOP', '84'],
        ['Anchor', '`unclosed', '79'],
      ],
    },
  ]);
});

test('R830: parseAnalystInlineTokens supports nested bold in italic, underscore emphasis with snake_case guard, strikethrough, and safe links', () => {
  assert.deepEqual(parseAnalystInlineTokens('*italic **bold** italic*'), [
    { type: 'italic', text: 'italic ' },
    { type: 'bold-italic', text: 'bold' },
    { type: 'italic', text: ' italic' },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('*italic **bold***'), [
    { type: 'italic', text: 'italic ' },
    { type: 'bold-italic', text: 'bold' },
  ]);

  assert.deepEqual(
    parseAnalystInlineTokens(
      'Keep _italic_, __bold__, and ___bold-italic___ clean while preserving expected_goals_for and snake_case_id.',
    ),
    [
      { type: 'text', text: 'Keep ' },
      { type: 'italic', text: 'italic' },
      { type: 'text', text: ', ' },
      { type: 'bold', text: 'bold' },
      { type: 'text', text: ', and ' },
      { type: 'bold-italic', text: 'bold-italic' },
      {
        type: 'text',
        text: ' clean while preserving expected_goals_for and snake_case_id.',
      },
    ],
  );

  assert.deepEqual(parseAnalystInlineTokens('Drop ~~legacy Mezzala~~ for **Box-to-Box**.'), [
    { type: 'text', text: 'Drop ' },
    { type: 'strikethrough', text: 'legacy Mezzala' },
    { type: 'text', text: ' for ' },
    { type: 'bold', text: 'Box-to-Box' },
    { type: 'text', text: '.' },
  ]);

  assert.deepEqual(
    parseAnalystInlineTokens(
      'Read [FM27 Guide](https://example.com/guide) and ignore [XSS](javascript:alert(1)).',
    ),
    [
      { type: 'text', text: 'Read ' },
      { type: 'link', text: 'FM27 Guide', href: 'https://example.com/guide' },
      { type: 'text', text: ' and ignore [XSS](javascript:alert(1)).' },
    ],
  );
});

test('R830: parseAnalystMarkdownBlocks and groupAnalystMarkdownBlocks support tilde fences and recursive nested lists inside a single ordered list', () => {
  const sample = [
    '~~~text',
    '  ST',
    'LW RW',
    '~~~',
    '',
    '1. First tactical step',
    '  - Sub-bullet A',
    '  - Sub-bullet B',
    '2. Second tactical step',
    '  1. Nested step one',
    '  2. Nested step two',
    '3. Third tactical step',
  ].join('\n');

  const blocks = parseAnalystMarkdownBlocks(sample);
  assert.deepEqual(blocks[0], {
    type: 'code-block',
    code: '  ST\nLW RW',
    language: 'text',
  });

  const groups = groupAnalystMarkdownBlocks(blocks);
  const numberedGroups = groups.filter((g) => g.type === 'numbered-list');
  assert.equal(numberedGroups.length, 1, 'Expected a single outer <ol> without splitting');
  const outer = numberedGroups[0];
  assert.equal(outer.type, 'numbered-list');
  assert.equal(outer.start, 1);
  assert.equal(outer.items.length, 3);
  assert.equal(outer.items[0].index, '1');
  assert.deepEqual(outer.items[0].children, [
    {
      type: 'bullet-list',
      items: [
        { text: 'Sub-bullet A', depth: 1, children: [] },
        { text: 'Sub-bullet B', depth: 1, children: [] },
      ],
    },
  ]);
  assert.equal(outer.items[1].index, '2');
  assert.deepEqual(outer.items[1].children, [
    {
      type: 'numbered-list',
      start: 1,
      items: [
        { index: '1', text: 'Nested step one' },
        { index: '2', text: 'Nested step two' },
      ],
    },
  ]);
  assert.equal(outer.items[2].index, '3');
  assert.equal(outer.items[2].children, undefined);
});

test('R865: parseAnalystInlineTokens parses nested formatting inside strikethrough and links, titled links, and asymmetric triple delimiters', () => {
  assert.deepEqual(parseAnalystInlineTokens('~~**Mezzala**~~'), [
    {
      type: 'strikethrough',
      text: 'Mezzala',
      children: [{ type: 'bold', text: 'Mezzala' }],
    },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('[**FM27 Guide**](https://example.com/guide)'), [
    {
      type: 'link',
      text: 'FM27 Guide',
      href: 'https://example.com/guide',
      children: [{ type: 'bold', text: 'FM27 Guide' }],
    },
  ]);

  assert.deepEqual(parseAnalystInlineTokens('[Guide](https://example.com/guide "FM27 Title")'), [
    {
      type: 'link',
      text: 'Guide',
      href: 'https://example.com/guide',
      title: 'FM27 Title',
    },
  ]);

  assert.deepEqual(
    parseAnalystInlineTokens(
      '[Single](https://example.com/s \'FM27 (27.2)\') and [Paren](https://example.com/p (Paren Title)) and [Angle](<https://example.com/a> "Angle \\"Title\\"")',
    ),
    [
      { type: 'link', text: 'Single', href: 'https://example.com/s', title: 'FM27 (27.2)' },
      { type: 'text', text: ' and ' },
      { type: 'link', text: 'Paren', href: 'https://example.com/p', title: 'Paren Title' },
      { type: 'text', text: ' and ' },
      { type: 'link', text: 'Angle', href: 'https://example.com/a', title: 'Angle "Title"' },
    ],
  );

  // Unsafe schemes and unquoted whitespace remain plain text even with titles
  assert.deepEqual(
    parseAnalystInlineTokens(
      '[XSS](javascript:alert(1) "Safe") [Data](data:text/html,x "Safe") [Bad](https://example.com/a b)',
    ),
    [
      {
        type: 'text',
        text: '[XSS](javascript:alert(1) "Safe") [Data](data:text/html,x "Safe") [Bad](https://example.com/a b)',
      },
    ],
  );

  // Asymmetric triple delimiters (* and _) emit clean emphasis tokens with zero stray markers
  assert.deepEqual(parseAnalystInlineTokens('***bold** and italic*'), [
    { type: 'bold-italic', text: 'bold' },
    { type: 'italic', text: ' and italic' },
  ]);
  assert.deepEqual(parseAnalystInlineTokens('***italic* and bold**'), [
    { type: 'bold-italic', text: 'italic' },
    { type: 'bold', text: ' and bold' },
  ]);
  assert.deepEqual(parseAnalystInlineTokens('___bold__ and italic_'), [
    { type: 'bold-italic', text: 'bold' },
    { type: 'italic', text: ' and italic' },
  ]);
  assert.deepEqual(parseAnalystInlineTokens('___italic_ and bold__'), [
    { type: 'bold-italic', text: 'italic' },
    { type: 'bold', text: ' and bold' },
  ]);

  // Bounded recursion handles deeply nested adversarial input without throwing
  const deeplyNested = '~~'.repeat(12) + '**Mezzala**' + '~~'.repeat(12);
  const deepTokens = parseAnalystInlineTokens(deeplyNested);
  assert.ok(deepTokens.length > 0);
  assert.ok(flattenAnalystInlineTokens(deepTokens).includes('Mezzala'));
});

test('R865: flattenAnalystInlineTokens and extractAnalystMarkdownPlainText strip all supported markdown while preserving star ratings and snake_case', () => {
  const tokens = parseAnalystInlineTokens(
    'Drop ~~**Mezzala**~~ for [**FM27 Guide**](https://example.com/guide "FM27 Title") with ***bold** and italic* and ***italic* and bold**.',
  );
  assert.equal(
    flattenAnalystInlineTokens(tokens),
    'Drop Mezzala for FM27 Guide with bold and italic and italic and bold.',
  );

  const md = [
    '## Tactical Plan [Hub · Live Club Snapshot]',
    '~~~text',
    '  LW   ST   RW',
    '~~~',
    '- Use _italic_, __bold__, ~~**Mezzala**~~, and [Guide](https://example.com/guide "FM27 Title").',
    '- Keep 4* starter vs 3* backup and expected_goals_for intact.',
  ].join('\n');
  assert.equal(
    extractAnalystMarkdownPlainText(md),
    'Tactical Plan LW ST RW Use italic, bold, Mezzala, and Guide. Keep 4* starter vs 3* backup and expected_goals_for intact.',
  );
});

test('parseAnalystMarkdownBlocks terminates tables before bullet lists, numbered lists, and valid code fences while preserving inline code/escaped pipes', () => {
  const sample = [
    '| Player | Phase | Fit |',
    '| --- | --- | --- |',
    '| Inside Forward | `IP | OOP` | 88 |',
    '| Pressing Full-Back | IP \\| OOP | 84 |',
    '- **Save Date:** 15/12/2026 | **Standing:** 2nd (39 pts)',
    '* **Wage Spend:** £120k/wk | **Balance:** £450k',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    '| xG For | 2.1 |',
    '1. First priority | protect Zone 5',
    '2) Second priority | track overlapping full-backs',
    '',
    '| Slot | Role |',
    '| --- | --- |',
    '| ST | Pressing Forward |',
    '~~~text | shape',
    '  ST | CF',
    '~~~',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| Row 1 | Val 1 |',
    '```ascii | shape',
    '  LW | RW',
    '```',
  ].join('\n');

  assert.deepEqual(parseAnalystMarkdownBlocks(sample), [
    {
      type: 'table',
      headers: ['Player', 'Phase', 'Fit'],
      rows: [
        ['Inside Forward', '`IP | OOP`', '88'],
        ['Pressing Full-Back', 'IP | OOP', '84'],
      ],
    },
    {
      type: 'bullet',
      text: '**Save Date:** 15/12/2026 | **Standing:** 2nd (39 pts)',
      depth: 0,
    },
    {
      type: 'bullet',
      text: '**Wage Spend:** £120k/wk | **Balance:** £450k',
      depth: 0,
    },
    { type: 'spacer' },
    {
      type: 'table',
      headers: ['Metric', 'Value'],
      rows: [['xG For', '2.1']],
    },
    { type: 'numbered', index: '1', text: 'First priority | protect Zone 5' },
    { type: 'numbered', index: '2', text: 'Second priority | track overlapping full-backs' },
    { type: 'spacer' },
    {
      type: 'table',
      headers: ['Slot', 'Role'],
      rows: [['ST', 'Pressing Forward']],
    },
    { type: 'code-block', code: '  ST | CF', language: 'text' },
    { type: 'spacer' },
    {
      type: 'table',
      headers: ['Col A', 'Col B'],
      rows: [['Row 1', 'Val 1']],
    },
    { type: 'code-block', code: '  LW | RW', language: 'ascii' },
  ]);

  // A backtick fence whose info string contains another backtick is not a valid CommonMark fence,
  // so it remains a table row when pipe-delimited.
  const backtickInfoRow = [
    '| Pattern | Note |',
    '| --- | --- |',
    '```code``` | still a table row',
  ].join('\n');
  assert.deepEqual(parseAnalystMarkdownBlocks(backtickInfoRow), [
    {
      type: 'table',
      headers: ['Pattern', 'Note'],
      rows: [['```code```', 'still a table row']],
    },
  ]);

  // Stripping citations before __, _, ___, and ~~ leaves valid emphasis spans for inline tokenization.
  const emphasisBlocks = parseAnalystMarkdownBlocks(
    '__Wage budget is tight [Hub · Finances]__, _watch left flank [Matches · Last Match Blueprint]_, ___priority [Squad · Roster]___, and ~~legacy Mezzala [Knowledge Base]~~.',
  );
  assert.equal(emphasisBlocks.length, 1);
  assert.equal(emphasisBlocks[0].type, 'paragraph');
  if (emphasisBlocks[0].type === 'paragraph') {
    assert.deepEqual(parseAnalystInlineTokens(emphasisBlocks[0].text), [
      { type: 'bold', text: 'Wage budget is tight' },
      { type: 'text', text: ', ' },
      { type: 'italic', text: 'watch left flank' },
      { type: 'text', text: ', ' },
      { type: 'bold-italic', text: 'priority' },
      { type: 'text', text: ', and ' },
      { type: 'strikethrough', text: 'legacy Mezzala' },
      { type: 'text', text: '.' },
    ]);
  }
});

test('parseAnalystMarkdownBlocks and parseAnalystInlineTokens keep opening emphasis valid, drop underscore/strikethrough citation wrappers, and omit citation-only list items', () => {
  const sample = [
    '**[Hub · Finances] Wage budget is tight** and __[Knowledge Base] pressing trigger__.',
    'Drop ~~[Knowledge Base] legacy Mezzala~~ and ignore __[Hub · Finances]__ or ~~[Squad · Roster]~~.',
    '- [Hub · Finances]',
    '- Keep compact shape [Knowledge Base].',
    '1. ([Squad · Best XI])',
    '2. Rotate wide players [Squad · Roster].',
  ].join('\n');

  const blocks = parseAnalystMarkdownBlocks(sample);
  assert.deepEqual(blocks, [
    { type: 'paragraph', text: '**Wage budget is tight** and __pressing trigger__.' },
    { type: 'paragraph', text: 'Drop ~~legacy Mezzala~~ and ignore or.' },
    { type: 'spacer' },
    { type: 'bullet', text: 'Keep compact shape.', depth: 0 },
    { type: 'spacer' },
    { type: 'numbered', index: '2', text: 'Rotate wide players.' },
  ]);

  assert.equal(blocks[0].type, 'paragraph');
  if (blocks[0].type === 'paragraph') {
    assert.deepEqual(parseAnalystInlineTokens(blocks[0].text), [
      { type: 'bold', text: 'Wage budget is tight' },
      { type: 'text', text: ' and ' },
      { type: 'bold', text: 'pressing trigger' },
      { type: 'text', text: '.' },
    ]);
  }
  assert.equal(blocks[1].type, 'paragraph');
  if (blocks[1].type === 'paragraph') {
    assert.deepEqual(parseAnalystInlineTokens(blocks[1].text), [
      { type: 'text', text: 'Drop ' },
      { type: 'strikethrough', text: 'legacy Mezzala' },
      { type: 'text', text: ' and ignore or.' },
    ]);
  }
});
