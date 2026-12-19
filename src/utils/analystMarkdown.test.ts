import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAnalystInlineTokens, parseAnalystMarkdownBlocks } from './analystMarkdown';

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
