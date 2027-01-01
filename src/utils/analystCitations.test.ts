import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ANALYST_CITATION_SECTIONS,
  buildAnalystCitationPromptRules,
  extractInlineCitations,
  isCanonicalAnalystCitation,
  mergeAnalystCitations,
  mergeRouteAnalystCitations,
  normalizeAnalystCitations,
  normalizeCanonicalAnalystCitations,
  stripInlineCitations,
} from './analystCitations';
import { sanitizePersistedTurn } from '../services/chatStorage';
import { buildOfflineTacticalBriefing } from './offlineBriefingEngine';
import {
  buildJourneyReportSystemPrompt,
  buildMatchDebriefSystemPrompt,
  buildTacticalChatSystemPrompt,
} from '../../server/prompts.ts';
import { validateAiRouteResponseContract } from '../../server/responseContract.ts';
import {
  buildJourneyReportSchema,
  buildMatchDebriefSchema,
  buildTacticalChatSchema,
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
    buildMatchDebriefSystemPrompt('KVV Zelzate'),
    buildJourneyReportSystemPrompt('KVV Zelzate'),
  ]) {
    assert.ok(systemPrompt.includes('CITATION & GROUNDING LAW'));
    assert.ok(systemPrompt.includes('Hub · Finances'));
    assert.ok(systemPrompt.includes('Squad · Player Detail'));
    assert.ok(systemPrompt.includes('Knowledge Base'));
  }
});

test('all three AI response schemas expose and require sourceCitations', () => {
  for (const [name, schema] of [
    ['buildTacticalChatSchema()', buildTacticalChatSchema()],
    ['buildMatchDebriefSchema()', buildMatchDebriefSchema()],
    ['buildJourneyReportSchema()', buildJourneyReportSchema()],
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

  const matchCard = read('MatchLogCard.tsx') + read('MatchLogDebriefPanel.tsx');
  const matchArchive = read('MatchLogArchive.tsx');
  const journeyPanel = read('SaveSnapshotDiffPanel.tsx') + read('SaveSnapshotAiBriefingBody.tsx');
  const inlineMarkdown = read('analyst/AnalystInlineMarkdown.tsx');
  assert.match(inlineMarkdown, /stripInlineCitations/);
  assert.match(matchArchive, /mergeAnalystCitations/);
  assert.match(matchCard, /normalizeAnalystCitations\(debrief\.sourceCitations\)/);
  assert.match(matchCard, /<AnalystInlineMarkdown\s+text=\{debrief\.headlineVerdict\}/);
  assert.match(matchCard, /<AnalystInlineMarkdown\s+text=\{debrief\.xgAndExecutionAudit\}/);
  assert.match(matchCard, /<AnalystInlineMarkdown\s+text=\{f\}/);
  assert.match(matchCard, /<AnalystInlineMarkdown\s+text=\{r\}/);
  assert.match(matchCard, /<AnalystInlineMarkdown\s+text=\{adj\}/);
  assert.match(matchCard, /Notice: \{debrief\.accuracyWarnings\.join\(/);
  assert.match(matchCard, /Grounded in/);
  assert.match(journeyPanel, /mergeAnalystCitations/);
  assert.match(journeyPanel, /normalizeAnalystCitations\(\s*aiBriefing\.sourceCitations/);
  assert.match(journeyPanel, /<AnalystInlineMarkdown\s+text=\{aiBriefing\.headline\}/);
  assert.match(journeyPanel, /<AnalystInlineMarkdown\s+text=\{aiBriefing\.journeyArc\}/);
  assert.match(journeyPanel, /<AnalystInlineMarkdown\s+text=\{aiBriefing\.tacticalEvolution\}/);
  assert.match(
    journeyPanel,
    /<AnalystInlineMarkdown\s+text=\{aiBriefing\.governanceAndPromisesAudit\}/,
  );
  assert.match(journeyPanel, /<AnalystInlineMarkdown\s+text=\{item\}/);
  assert.match(
    journeyPanel,
    /<AnalystInlineMarkdown\s+text=\{normalizeImmediateClickText\(act\)\}/,
  );
  assert.match(journeyPanel, /Notice: \{aiBriefing\.accuracyWarnings\.join\(/);
  assert.match(journeyPanel, /Grounded in/);
});

test('inline citation regex ignores ordinary bracketed notes, Markdown links, empty cards, and multiline brackets', () => {
  const markdown = [
    'Review [Staffing note] before renewing coaches.',
    'Flag [Transfers needed] for January.',
    'Adopt a [Knowledge Based approach] to recruitment.',
    'See [Squad depth](/example-url) for positional cover.',
    'Open [Hub · Finances](/example-url) for wage projections.',
    'Read [Knowledge Base](/example-url) for pressing mechanics.',
    'Malformed [Hub · ] and [Hub\n· Finances] should not match.',
  ].join('\n');

  assert.equal(extractInlineCitations(markdown).length, 0);
  assert.equal(stripInlineCitations(markdown), markdown);
});

test('inline citation regex still matches valid Knowledge Base and multi-part section tags alongside prose and links', () => {
  const markdown = [
    'Pressing triggers follow FM27 rules [Knowledge Base].',
    'High block guidance [Knowledge Base · Pressing] applies alongside [Hub · Finances](/example-url).',
    'Set-piece routine audited [Tactics & Corners · Set Pieces] with [Staffing note] intact.',
  ].join('\n');

  assert.deepEqual(extractInlineCitations(markdown), [
    'Knowledge Base',
    'Knowledge Base · Pressing',
    'Tactics & Corners · Set Pieces',
  ]);
  assert.equal(
    stripInlineCitations(markdown),
    [
      'Pressing triggers follow FM27 rules.',
      'High block guidance applies alongside [Hub · Finances](/example-url).',
      'Set-piece routine audited with [Staffing note] intact.',
    ].join('\n'),
  );
});

test('R551: stripInlineCitations removes parenthesized single and grouped citations while preserving legitimate parentheses like fn()', () => {
  const markdown = [
    'The wage budget is tight ([Hub · Finances]).',
    'Rotate wide players ([Squad · Roster], [Matches · Match Log]).',
    'Midfield shape holds ([Hub · Live Club Snapshot]; [Knowledge Base] & [Squad · Best XI]).',
    'Keep fn() intact while stripping ([Hub · Finances] and [Knowledge Base]).',
    'Keep contextual note (check morale [Squad · Player Detail]) clean.',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      'The wage budget is tight.',
      'Rotate wide players.',
      'Midfield shape holds.',
      'Keep fn() intact while stripping.',
      'Keep contextual note (check morale) clean.',
    ].join('\n'),
  );
});

test('R551: mergeAnalystCitations extracts citations from immediateClicks and followUpQuestions', () => {
  assert.deepEqual(
    mergeAnalystCitations(
      ['Hub · Live Club Snapshot'],
      'Keep compact lines.',
      ['Drop wingers to Tracking Winger ([Matches · Last Match Blueprint]).'],
      ['Should we review wages [Hub · Finances]?'],
    ),
    ['Hub · Live Club Snapshot', 'Matches · Last Match Blueprint', 'Hub · Finances'],
  );
});

test('R609: stripInlineCitations cleans empty emphasis wrappers around citations without harming adjacent bold or dividers', () => {
  const markdown = [
    'Wage headroom is tight **[Hub · Finances]**.',
    'Pressing trigger verified *[Knowledge Base]*.',
    'Priority update ***[Squad · Roster]***.',
    'Grouped check **([Hub · Finances], [Knowledge Base])** and (**[Squad · Best XI]**).',
    '**Wolf** **Ackx** leads the line [Squad · Player Detail].',
    '***',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      'Wage headroom is tight.',
      'Pressing trigger verified.',
      'Priority update.',
      'Grouped check and.',
      '**Wolf** **Ackx** leads the line.',
      '***',
    ].join('\n'),
  );
});

test('R973: stripInlineCitations removes plain, bold, italic, and wrapped Oxford-comma parenthesized citation groups cleanly', () => {
  const markdown = [
    'Check wage spend ([Hub · Finances], [Squad · Roster], and [Knowledge Base]).',
    'Check (**[Hub · Finances]**, **[Squad · Roster]**, and **[Knowledge Base]**).',
    'Check (*[Hub · Finances]*, *[Squad · Roster]*, and *[Knowledge Base]*).',
    'Check **([Hub · Finances], [Squad · Roster], and [Knowledge Base])**.',
    'Check spacing ([Hub · Finances],  and [Squad · Roster]) and ([Hub · Finances],and [Knowledge Base]).',
    'Keep fn() and (check morale [Squad · Player Detail]) intact.',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      'Check wage spend.',
      'Check.',
      'Check.',
      'Check.',
      'Check spacing and.',
      'Keep fn() and (check morale) intact.',
    ].join('\n'),
  );
});

test('R609: stripInlineCitations preserves leading and interior spacing inside fenced code blocks', () => {
  const markdown = [
    'Shape overview [Matches · Last Match Blueprint]:',
    '```ascii',
    '      ST',
    '  LW      RW',
    '    DM   CM',
    '```',
    'Keep   prose   spacing   normalized [Hub · Finances].',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      'Shape overview:',
      '```ascii',
      '      ST',
      '  LW      RW',
      '    DM   CM',
      '```',
      'Keep prose spacing normalized.',
    ].join('\n'),
  );
});

test('R663: extractInlineCitations ignores fenced code blocks while extracting prose citations', () => {
  const markdown = [
    'Pressing triggers follow FM27 rules [Knowledge Base].',
    '```markdown',
    'Example tag: [Hub · Finances] and [Squad · Roster]',
    '```',
    'Wage balance verified [Hub · Finances].',
  ].join('\n');

  assert.deepEqual(extractInlineCitations(markdown), ['Knowledge Base', 'Hub · Finances']);
  assert.deepEqual(mergeAnalystCitations([], markdown), ['Knowledge Base', 'Hub · Finances']);
});

test('R663: stripInlineCitations cleans bare citation lists and spaces before closing emphasis markers without harming opening emphasis, bullets, or dividers', () => {
  const markdown = [
    'Wage spend is £120k/wk [Hub · Finances], [Squad · Roster].',
    'Double check [Hub · Finances]; [Knowledge Base] and [Squad · Best XI]!',
    '**Key Takeaway [Hub · Finances]**',
    '**Key Takeaway ([Hub · Finances], [Knowledge Base])**: tighten rest defence.',
    '*Watch left flank [Matches · Last Match Blueprint]* and ***Priority [Squad · Roster]***.',
    'See [Hub · Finances] **bold opener** and [Knowledge Base] *italic opener*.',
    '  * Bullet item with citation [Hub · Finances].',
    '**Wolf** **Ackx** leads the line [Squad · Player Detail].',
    '***',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      'Wage spend is £120k/wk.',
      'Double check!',
      '**Key Takeaway**',
      '**Key Takeaway**: tighten rest defence.',
      '*Watch left flank* and ***Priority***.',
      'See **bold opener** and *italic opener*.',
      '  * Bullet item with citation.',
      '**Wolf** **Ackx** leads the line.',
      '***',
    ].join('\n'),
  );
});

test('R690: stripInlineCitations and extractInlineCitations return empty values for non-string inputs', () => {
  const nonStrings: unknown[] = [undefined, null, '', 42, true, {}, ['Hub · Finances']];
  for (const input of nonStrings) {
    assert.equal(stripInlineCitations(input as string), '');
    assert.deepEqual(extractInlineCitations(input as string), []);
  }
});

test('R808: SOURCE_CITATIONS_SCHEMA enforces minItems 1 and canonical ANALYST_CITATION_SECTIONS enum across all three schemas', () => {
  for (const [name, schema] of [
    ['buildTacticalChatSchema()', buildTacticalChatSchema()],
    ['buildMatchDebriefSchema()', buildMatchDebriefSchema()],
    ['buildJourneyReportSchema()', buildJourneyReportSchema()],
  ] as const) {
    const citationsSchema = schema.properties?.sourceCitations;
    assert.ok(citationsSchema, `${name} must define sourceCitations`);
    assert.equal(citationsSchema.minItems, '1', `${name} must require minItems: "1"`);
    assert.deepEqual(
      citationsSchema.items?.enum,
      [...ANALYST_CITATION_SECTIONS],
      `${name} sourceCitations.items.enum must match all 19 canonical labels`,
    );
  }
});

test('R808: canonical citation helpers and validateAiRouteResponseContract fail closed on empty or non-canonical citations while preserving legacy chatStorage compatibility', () => {
  assert.equal(isCanonicalAnalystCitation('Hub · Finances'), true);
  assert.equal(isCanonicalAnalystCitation('Invented · Section'), false);
  assert.equal(isCanonicalAnalystCitation(42), false);

  assert.deepEqual(
    normalizeCanonicalAnalystCitations([
      '[Hub · Finances]',
      'Invented · Section',
      'Knowledge Base',
      'Hub · Finances',
    ]),
    ['Hub · Finances', 'Knowledge Base'],
  );

  // Backward compatibility: historical saved chats still load legacy labels via normalizeAnalystCitations
  const legacyTurn = sanitizePersistedTurn({
    id: 'legacy-1',
    role: 'assistant',
    analysisMarkdown: 'Legacy reply.',
    sourceCitations: ['Hub · Legacy Card', 'Hub · Finances'],
  });
  assert.deepEqual(legacyTurn?.sourceCitations, ['Hub · Legacy Card', 'Hub · Finances']);

  // Route merging rescues empty arrays from canonical inline prose while preserving invented raw labels for 502 rejection
  assert.deepEqual(
    mergeRouteAnalystCitations([], 'Check wages [Hub · Finances] and [Knowledge Base · Pressing].'),
    ['Hub · Finances'],
  );
  assert.deepEqual(mergeRouteAnalystCitations(['Made Up Section'], 'See [Hub · Finances].'), [
    'Made Up Section',
    'Hub · Finances',
  ]);
  assert.equal(mergeRouteAnalystCitations('not-an-array', 'See [Hub · Finances].'), 'not-an-array');
  assert.deepEqual(mergeRouteAnalystCitations(['Hub · Finances', 99], 'See [Hub · Finances].'), [
    'Hub · Finances',
    99,
  ]);

  // validateAiRouteResponseContract rejects missing, empty, non-array, and non-canonical sourceCitations
  const baseChat = {
    analysisMarkdown: 'Compact 4-3-3 shape.',
    immediateClicks: ['Keep mid-block compact'],
    followUpQuestions: ['Rotate wingers?'],
  };
  for (const invalidCitations of [undefined, [], 'Hub · Finances', ['Invented · Section'], [123]]) {
    const res = validateAiRouteResponseContract('tactical-chat', {
      ...baseChat,
      ...(invalidCitations !== undefined ? { sourceCitations: invalidCitations } : {}),
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.missingOrInvalidFields.includes('sourceCitations'));
    }
  }
  assert.equal(
    validateAiRouteResponseContract('tactical-chat', {
      ...baseChat,
      sourceCitations: ['Squad · Tactical War Room'],
    }).ok,
    true,
  );
});

test('stripInlineCitations cleans trailing space before _, __, ___, and ~~ closing delimiters without harming opening delimiters', () => {
  const markdown = [
    '__Wage budget is tight [Hub · Finances]__',
    '__Key Takeaway ([Hub · Finances], [Knowledge Base])__: tighten rest defence.',
    '_Watch left flank [Matches · Last Match Blueprint]_ and ___Priority [Squad · Roster]___.',
    'Drop ~~legacy Mezzala [Knowledge Base]~~ for Box-to-Box.',
    'See [Hub · Finances] __bold opener__, [Knowledge Base] _italic opener_, and [Squad · Roster] ~~strike opener~~.',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      '__Wage budget is tight__',
      '__Key Takeaway__: tighten rest defence.',
      '_Watch left flank_ and ___Priority___.',
      'Drop ~~legacy Mezzala~~ for Box-to-Box.',
      'See __bold opener__, _italic opener_, and ~~strike opener~~.',
    ].join('\n'),
  );
});

test('stripInlineCitations and extractInlineCitations honor CommonMark tilde and 4+ char code fences', () => {
  const tildeMarkdown = [
    'Pressing triggers follow FM27 rules [Knowledge Base].',
    '~~~markdown',
    '  Keep   spacing  and [Hub · Finances] untouched',
    '```',
    'Still inside tilde fence [Squad · Roster]',
    '~~~',
    'After tilde fence [Hub · Live Club Snapshot].',
  ].join('\n');

  assert.deepEqual(extractInlineCitations(tildeMarkdown), [
    'Knowledge Base',
    'Hub · Live Club Snapshot',
  ]);
  assert.equal(
    stripInlineCitations(tildeMarkdown),
    [
      'Pressing triggers follow FM27 rules.',
      '~~~markdown',
      '  Keep   spacing  and [Hub · Finances] untouched',
      '```',
      'Still inside tilde fence [Squad · Roster]',
      '~~~',
      'After tilde fence.',
    ].join('\n'),
  );

  const fourCharFence = [
    'Outer prose [Knowledge Base].',
    '````markdown',
    '```',
    'Nested fence [Hub · Finances]   with   spaces',
    '```',
    '````',
    '~~~~text',
    '~~~',
    'Nested tilde [Squad · Roster]   with   spaces',
    '~~~',
    '~~~~',
    'Closing prose [Matches · Match Log].',
  ].join('\n');

  assert.deepEqual(extractInlineCitations(fourCharFence), [
    'Knowledge Base',
    'Matches · Match Log',
  ]);
  assert.equal(
    stripInlineCitations(fourCharFence),
    [
      'Outer prose.',
      '````markdown',
      '```',
      'Nested fence [Hub · Finances]   with   spaces',
      '```',
      '````',
      '~~~~text',
      '~~~',
      'Nested tilde [Squad · Roster]   with   spaces',
      '~~~',
      '~~~~',
      'Closing prose.',
    ].join('\n'),
  );
});

test('stripInlineCitations preserves inline backtick code spans while still stripping prose citations after unclosed backticks', () => {
  const markdown = [
    'Use `keep   spaces [Hub · Finances]` and ``double ` [Squad · Roster]   $1`` in prose [Knowledge Base].',
    'Unclosed `backtick should not block stripping [Hub · Finances].',
    'Inline ```triple   code [Hub · Finances]``` stays intact while prose cleans [Squad · Best XI].',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      'Use `keep   spaces [Hub · Finances]` and ``double ` [Squad · Roster]   $1`` in prose.',
      'Unclosed `backtick should not block stripping.',
      'Inline ```triple   code [Hub · Finances]``` stays intact while prose cleans.',
    ].join('\n'),
  );
});

test('stripInlineCitations cleans spaces after opening emphasis markers without harming bullet markers or closing emphasis', () => {
  const markdown = [
    '**[Hub · Finances] Wage budget is tight**',
    '**([Hub · Finances], [Knowledge Base]) Key Takeaway**: tighten rest defence.',
    '*[Matches · Last Match Blueprint] Watch left flank* and ***[Squad · Roster] Priority***.',
    '__[Hub · Finances] Wage budget is tight__ and _[Knowledge Base] pressing trigger_.',
    '___[Squad · Roster] Top priority___ and ~~[Knowledge Base] legacy Mezzala~~.',
    'See (**[Hub · Finances] bold note**) and - **[Squad · Best XI] Bullet bold**.',
    '* [Hub · Finances] Keep compact shape.',
    '  * [Squad · Roster] Rotate wide players.',
    '- [Hub · Finances] Keep mid-block.',
    '**Wolf Ackx** [Squad · Player Detail] leads the line.',
    '4* [Squad · Roster] starter.',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      '**Wage budget is tight**',
      '**Key Takeaway**: tighten rest defence.',
      '*Watch left flank* and ***Priority***.',
      '__Wage budget is tight__ and _pressing trigger_.',
      '___Top priority___ and ~~legacy Mezzala~~.',
      'See (**bold note**) and - **Bullet bold**.',
      '* Keep compact shape.',
      '  * Rotate wide players.',
      '- Keep mid-block.',
      '**Wolf Ackx** leads the line.',
      '4* starter.',
    ].join('\n'),
  );
});

test('stripInlineCitations removes underscore and strikethrough citation wrappers cleanly', () => {
  const markdown = [
    'Wage headroom is tight __[Hub · Finances]__.',
    'Pressing trigger verified _[Knowledge Base]_.',
    'Priority update ___[Squad · Roster]___.',
    'Deprecated note ~~[Knowledge Base]~~.',
    'Grouped check __([Hub · Finances], [Knowledge Base])__ and (__[Squad · Best XI]__).',
    'Strikethrough group ~~([Hub · Finances], [Squad · Roster])~~ and (~~[Knowledge Base]~~).',
    'Keep ___',
    'Keep snake_case_metric intact [Hub · Finances].',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      'Wage headroom is tight.',
      'Pressing trigger verified.',
      'Priority update.',
      'Deprecated note.',
      'Grouped check and.',
      'Strikethrough group and.',
      'Keep ___',
      'Keep snake_case_metric intact.',
    ].join('\n'),
  );
});

test('stripInlineCitations drops empty markers on citation-only list items while keeping standalone markers and dividers', () => {
  const markdown = [
    '- Keep compact mid-block [Knowledge Base].',
    '- [Hub · Finances]',
    '  * ([Squad · Roster], [Hub · Finances])',
    '1. **[Hub · Live Club Snapshot]**',
    '2) __[Matches · Match Log]__',
    '3. Keep pressing trigger [Knowledge Base].',
    '-',
    '*',
    '***',
    '___',
  ].join('\n');

  assert.equal(
    stripInlineCitations(markdown),
    [
      '- Keep compact mid-block.',
      '',
      '',
      '',
      '',
      '3. Keep pressing trigger.',
      '-',
      '*',
      '***',
      '___',
    ].join('\n'),
  );
});

test('extractInlineCitations, mergeAnalystCitations, and mergeRouteAnalystCitations ignore inline code spans while handling unclosed backticks', () => {
  const markdown = [
    'Use `[Hub · Finances]` and ``double ` [Squad · Roster]`` as examples [Knowledge Base].',
    'Inline ```triple [Matches · Match Log]``` stays ignored while prose extracts [Squad · Best XI].',
    'Unclosed `backtick should still extract [Hub · Journey].',
  ].join('\n');

  assert.deepEqual(extractInlineCitations(markdown), [
    'Knowledge Base',
    'Squad · Best XI',
    'Hub · Journey',
  ]);
  assert.deepEqual(mergeAnalystCitations([], markdown), [
    'Knowledge Base',
    'Squad · Best XI',
    'Hub · Journey',
  ]);
  assert.deepEqual(mergeRouteAnalystCitations([], 'Example `[Hub · Finances]` only.'), []);
  assert.deepEqual(mergeRouteAnalystCitations([], markdown), [
    'Knowledge Base',
    'Squad · Best XI',
    'Hub · Journey',
  ]);
});
