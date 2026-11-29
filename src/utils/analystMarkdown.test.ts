import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
    },
    {
      type: 'bullet',
      text: 'Avoid *Wide Outlet Winger* against overlapping full-backs.',
    },
    { type: 'divider' },
    { type: 'numbered', index: '1', text: 'Keep `4-3-3 DM Wide` compact in Zone 5.' },
    { type: 'numbered', index: '2', text: 'Monitor fatigue at 62 minutes.' },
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
      'Switch *Wide Outlet Winger* to **Tracking Winger** in `4-3-3 DM Wide`.'
    ),
    [
      { type: 'text', text: 'Switch ' },
      { type: 'italic', text: 'Wide Outlet Winger' },
      { type: 'text', text: ' to ' },
      { type: 'bold', text: 'Tracking Winger' },
      { type: 'text', text: ' in ' },
      { type: 'code', text: '4-3-3 DM Wide' },
      { type: 'text', text: '.' },
    ]
  );
  assert.deepEqual(parseAnalystInlineTokens(''), []);
});
