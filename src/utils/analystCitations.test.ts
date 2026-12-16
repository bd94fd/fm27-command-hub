import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ANALYST_CITATION_SECTIONS,
  buildAnalystCitationPromptRules,
  extractInlineCitations,
  mergeAnalystCitations,
  normalizeAnalystCitations,
  stripInlineCitations,
} from './analystCitations';
import { sanitizePersistedTurn } from '../services/chatStorage';
import { buildOfflineTacticalBriefing } from './offlineBriefingEngine';
import {
  buildAnalyzeScreenshotSystemPrompt,
  buildJourneyReportSystemPrompt,
  buildMatchDebriefSystemPrompt,
  buildTacticalChatSystemPrompt,
} from '../../server/prompts.ts';
import {
  ANALYZE_SCREENSHOT_SCHEMA,
  JOURNEY_REPORT_SCHEMA,
  MATCH_DEBRIEF_SCHEMA,
  TACTICAL_CHAT_SCHEMA,
} from '../../server/schemas.ts';

test('citation prompt rules list the exact UI sections, forbid inline bracket clutter, and require sourceCitations', () => {
  const rules = buildAnalystCitationPromptRules();
  assert.match(rules, /CITATION & GROUNDING LAW/);
  assert.match(rules, /WITHOUT cluttering headings or sentences/i);
  assert.match(rules, /must return at least one source citation/i);
  for (const section of ANALYST_CITATION_SECTIONS) {
    assert.ok(rules.includes(section), `citation rules are missing ${section}`);
  }

  const prompt = buildTacticalChatSystemPrompt({
    targetClub: 'KVV Zelzate',
    liveAppContext: '=== LIVE CLUB SNAPSHOT ===',
  });
  for (const systemPrompt of [
    prompt,
    buildAnalyzeScreenshotSystemPrompt('KVV Zelzate', 4),
    buildMatchDebriefSystemPrompt('KVV Zelzate'),
    buildJourneyReportSystemPrompt('KVV Zelzate'),
  ]) {
    assert.ok(systemPrompt.includes('CITATION & GROUNDING LAW'));
    assert.ok(systemPrompt.includes('Hub · Finances'));
    assert.ok(systemPrompt.includes('Squad · Player Detail'));
    assert.ok(systemPrompt.includes('Knowledge Base'));
  }
});

test('all four AI response schemas expose and require sourceCitations', () => {
  for (const [name, schema] of [
    ['ANALYZE_SCREENSHOT_SCHEMA', ANALYZE_SCREENSHOT_SCHEMA],
    ['TACTICAL_CHAT_SCHEMA', TACTICAL_CHAT_SCHEMA],
    ['MATCH_DEBRIEF_SCHEMA', MATCH_DEBRIEF_SCHEMA],
    ['JOURNEY_REPORT_SCHEMA', JOURNEY_REPORT_SCHEMA],
  ] as const) {
    assert.ok(schema.properties?.sourceCitations, `${name} must define sourceCitations property`);
    assert.ok(
      Array.isArray(schema.required) && schema.required.includes('sourceCitations'),
      `${name} must require sourceCitations`,
    );
  }
});

test('normalizeAnalystCitations removes brackets, duplicates and blanks', () => {
  assert.deepEqual(
    normalizeAnalystCitations([
      '[Hub · Finances]',
      'Hub · Finances',
      ' Squad · Roster ',
      '',
      null,
      'Staff · Directory',
    ]),
    ['Hub · Finances', 'Squad · Roster', 'Staff · Directory'],
  );
  assert.deepEqual(normalizeAnalystCitations('Hub · Finances'), []);
});

test('inline citations are extracted, merged, and cleanly stripped from rendered prose', () => {
  const markdown = [
    '### Club Summary [Hub · Journey]',
    'The balance is -£749K [Hub · Finances].',
    'Wolf Ackx is the best press-resistant forward [Squad · Player Detail].',
    'This repeats the finance source [Hub · Finances].',
    'A normal [bracket] is not a citation.',
  ].join('\n');

  assert.deepEqual(extractInlineCitations(markdown), [
    'Hub · Journey',
    'Hub · Finances',
    'Squad · Player Detail',
  ]);
  assert.deepEqual(mergeAnalystCitations(['Knowledge Base'], markdown), [
    'Knowledge Base',
    'Hub · Journey',
    'Hub · Finances',
    'Squad · Player Detail',
  ]);
  assert.equal(
    stripInlineCitations(markdown),
    [
      '### Club Summary',
      'The balance is -£749K.',
      'Wolf Ackx is the best press-resistant forward.',
      'This repeats the finance source.',
      'A normal [bracket] is not a citation.',
    ].join('\n'),
  );
  assert.equal(stripInlineCitations(null), '');
});

test('stripInlineCitations preserves leading spaces and tabs while collapsing extra spaces in the line body', () => {
  const markdown = [
    '- **Positional Weak Spots:**',
    '  - **AMR**   needs cover [Squad · Best XI].',
    '    - Deep note  with   extra spaces [Hub · Finances].',
    '\t- Tabbed   bullet [Knowledge Base]',
    '    ',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      '- **Positional Weak Spots:**',
      '  - **AMR** needs cover.',
      '    - Deep note with extra spaces.',
      '\t- Tabbed bullet',
      '',
    ].join('\n'),
  );
});

test('persisted chat turns keep source citations', () => {
  const turn = sanitizePersistedTurn({
    id: 'assistant-1',
    role: 'assistant',
    analysisMarkdown: 'The bank balance is -£749K [Hub · Finances].',
    sourceCitations: ['Hub · Finances', 'Hub · Finances', 'Squad · Roster'],
  });
  assert.deepEqual(turn?.sourceCitations, ['Hub · Finances', 'Squad · Roster']);
});

test('offline briefing includes a citation footer list', () => {
  const offline = buildOfflineTacticalBriefing({
    clubName: 'KVV Zelzate',
    saveDate: '--',
    nextFixture: '--',
    leagueStandingSub: '--',
    wageSpend: '--',
    balance: '--',
    players: [],
    matches: [],
  });
  assert.deepEqual(offline.sourceCitations, ['Hub · Auto-Sync']);
});

test('Analyst reply footer renders the grounded-in chips and copy text', () => {
  const read = (rel: string) =>
    readFileSync(new URL(`../components/${rel}`, import.meta.url), 'utf8');
  const dispatch = readFileSync(new URL('../hooks/useAnalystDispatch.ts', import.meta.url), 'utf8');
  const source = read('AutoSyncWorkspace.tsx') + dispatch + read('analyst/AnalystChatFeed.tsx');
  assert.match(source, /mergeAnalystCitations/);
  assert.match(source, /Grounded in/);
  assert.match(source, /turnCitations\.map/);
  assert.match(source, /sourceCitations: mergeAnalystCitations\(/);
  assert.match(source, /parts\.push\(`Grounded in:/);

  const matchCard = read('MatchLogCard.tsx');
  const matchArchive = read('MatchLogArchive.tsx');
  const journeyPanel = read('SaveSnapshotDiffPanel.tsx');
  assert.match(matchArchive, /mergeAnalystCitations/);
  assert.match(matchCard, /normalizeAnalystCitations\(debrief\.sourceCitations\)/);
  assert.match(matchCard, /Grounded in/);
  assert.match(journeyPanel, /mergeAnalystCitations/);
  assert.match(journeyPanel, /normalizeAnalystCitations\(\s*aiBriefing\.sourceCitations/);
  assert.match(journeyPanel, /Grounded in/);
});
