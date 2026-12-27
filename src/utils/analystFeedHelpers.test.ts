import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatTurnPayload } from '../services/chatStorage';
import {
  buildCollapsedTurnPreview,
  findLatestAssistantTurnId,
  isAssistantTurnCollapsed,
  normalizeImmediateClickText,
  shouldRunPreFlightAnalystValidation,
  shouldShowPreFlightWarningBanner,
  shouldShowTurnFollowUps,
} from './analystFeedHelpers';

function makeTurn(overrides: Partial<ChatTurnPayload>): ChatTurnPayload {
  return {
    id: overrides.id ?? 't1',
    role: overrides.role ?? 'assistant',
    ...overrides,
  };
}

test('findLatestAssistantTurnId returns the newest assistant turn or null', () => {
  assert.equal(findLatestAssistantTurnId([]), null);
  assert.equal(
    findLatestAssistantTurnId([makeTurn({ id: 'u1', role: 'user', userText: 'Hi' })]),
    null,
  );
  const turns = [
    makeTurn({ id: 'u1', role: 'user' }),
    makeTurn({ id: 'a1', role: 'assistant' }),
    makeTurn({ id: 'u2', role: 'user' }),
    makeTurn({ id: 'a2', role: 'assistant' }),
    makeTurn({ id: 'u3', role: 'user' }),
  ];
  assert.equal(findLatestAssistantTurnId(turns), 'a2');
});

test('isAssistantTurnCollapsed auto-collapses older assistant turns on mobile and honours manual overrides', () => {
  const userTurn = makeTurn({ id: 'u1', role: 'user' });
  const olderReply = makeTurn({ id: 'a1', role: 'assistant' });
  const latestReply = makeTurn({ id: 'a2', role: 'assistant' });

  // User turns are never collapsed
  assert.equal(isAssistantTurnCollapsed(userTurn, 'a2', true, {}), false);

  // Mobile compact mode: older reply collapses, latest stays open
  assert.equal(isAssistantTurnCollapsed(olderReply, 'a2', true, {}), true);
  assert.equal(isAssistantTurnCollapsed(latestReply, 'a2', true, {}), false);

  // Manual expand overrides default collapse on mobile
  assert.equal(isAssistantTurnCollapsed(olderReply, 'a2', true, { a1: true }), false);
  // Manual collapse can fold even the latest reply
  assert.equal(isAssistantTurnCollapsed(latestReply, 'a2', true, { a2: false }), true);

  // Desktop mode: all turns open by default, manual collapse still respected
  assert.equal(isAssistantTurnCollapsed(olderReply, 'a2', false, {}), false);
  assert.equal(isAssistantTurnCollapsed(olderReply, 'a2', false, { a1: false }), true);
});

test('shouldShowTurnFollowUps only shows follow-up buttons on the latest assistant reply', () => {
  const older = makeTurn({
    id: 'a1',
    role: 'assistant',
    followUpQuestions: ['Old follow-up?'],
  });
  const latestWithFollowUps = makeTurn({
    id: 'a2',
    role: 'assistant',
    followUpQuestions: ['Next match plan?', 'Wage audit?'],
  });
  const latestEmpty = makeTurn({
    id: 'a3',
    role: 'assistant',
    followUpQuestions: [],
  });
  const userTurn = makeTurn({
    id: 'u1',
    role: 'user',
    followUpQuestions: ['Ignored'],
  });

  assert.equal(shouldShowTurnFollowUps(older, 'a2'), false);
  assert.equal(shouldShowTurnFollowUps(latestWithFollowUps, 'a2'), true);
  assert.equal(shouldShowTurnFollowUps(latestEmpty, 'a3'), false);
  assert.equal(shouldShowTurnFollowUps(userTurn, 'u1'), false);
  assert.equal(shouldShowTurnFollowUps(latestWithFollowUps, null), false);
});

test('buildCollapsedTurnPreview strips markdown cleanly and truncates on word boundaries', () => {
  const formatted = makeTurn({
    analysisMarkdown: [
      '### Pre-Match Plan vs Club NXT',
      '---',
      '- Start **Janssens** as `Tracking Winger` OOP.',
      '1. Drop into *Mid Block* at 62m if leading 1-0.',
    ].join('\n'),
  });
  assert.equal(
    buildCollapsedTurnPreview(formatted, 200),
    'Pre-Match Plan vs Club NXT Start Janssens as Tracking Winger OOP. Drop into Mid Block at 62m if leading 1-0.',
  );

  const truncated = buildCollapsedTurnPreview(formatted, 48);
  assert.ok(truncated.endsWith('…'));
  assert.ok(truncated.length <= 49);

  assert.equal(
    buildCollapsedTurnPreview(makeTurn({ analysisMarkdown: '', screenDetected: 'Tactics' })),
    'Previous Analyst reply · Tactics',
  );
  assert.equal(
    buildCollapsedTurnPreview(makeTurn({ analysisMarkdown: '   ' })),
    'Previous Analyst reply',
  );
  assert.equal(
    buildCollapsedTurnPreview(makeTurn({ analysisMarkdown: '---' })),
    'Previous Analyst reply',
  );
});

test('R551: buildCollapsedTurnPreview strips inline citations and bold-italic markers cleanly', () => {
  const turn = makeTurn({
    analysisMarkdown: [
      '# Matchday Summary [Hub · Live Club Snapshot]',
      '- Prioritise ***pressing traps*** on the right flank ([Matches · Last Match Blueprint], [Knowledge Base]).',
      '- Watch wage headroom [Hub · Finances].',
    ].join('\n'),
  });
  assert.equal(
    buildCollapsedTurnPreview(turn, 220),
    'Matchday Summary Prioritise pressing traps on the right flank. Watch wage headroom.',
  );
});

test('R90 regression guard: mobile Analyst declutter and compact multi-turn wiring stays intact', () => {
  const root = process.cwd();
  const feed = fs.readFileSync(
    path.join(root, 'src/components/analyst/AnalystChatFeed.tsx'),
    'utf8',
  );
  const workspace = fs.readFileSync(
    path.join(root, 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  const composer = fs.readFileSync(
    path.join(root, 'src/components/analyst/AnalystComposer.tsx'),
    'utf8',
  );

  assert.match(feed, /isAssistantTurnCollapsed/);
  assert.match(feed, /shouldShowTurnFollowUps/);
  assert.match(feed, /buildCollapsedTurnPreview/);
  assert.match(feed, /Jump to latest/);
  assert.match(feed, /Grounded in \{turnCitations\.length\}/);

  assert.match(workspace, /showMobileHeaderActions/);
  assert.match(workspace, /turns\.length > 0 \? 'hidden desktop-shell:flex' : 'flex'/);
  assert.match(composer, /aria-label="Import \.fm \/ View \/ Image"/);
  assert.match(composer, /aria-label="Paste text or screenshot"/);
});

test('shouldShowPreFlightWarningBanner suppresses re-import warning while import is still running (BUG-008)', () => {
  // Missing Next Opponent during Stage 4/4 import must NOT show a re-import warning
  assert.equal(
    shouldShowPreFlightWarningBanner({
      validation: { valid: false },
      isImportInProgress: true,
      dismissedSignature: null,
      currentSignature: 'nextOpponent:2027-08-31:47',
    }),
    false,
  );

  // Once import completes, genuinely missing core fields DO show the warning
  assert.equal(
    shouldShowPreFlightWarningBanner({
      validation: { valid: false },
      isImportInProgress: false,
      dismissedSignature: null,
      currentSignature: 'nextOpponent:2027-08-31:47',
    }),
    true,
  );

  // Dismissed signature stays hidden
  assert.equal(
    shouldShowPreFlightWarningBanner({
      validation: { valid: false },
      isImportInProgress: false,
      dismissedSignature: 'nextOpponent:2027-08-31:47',
      currentSignature: 'nextOpponent:2027-08-31:47',
    }),
    false,
  );

  // Valid or absent validation never shows the warning
  assert.equal(
    shouldShowPreFlightWarningBanner({
      validation: { valid: true },
      isImportInProgress: false,
      dismissedSignature: null,
      currentSignature: ':2027-08-31:47',
    }),
    false,
  );
  assert.equal(
    shouldShowPreFlightWarningBanner({
      validation: null,
      isImportInProgress: false,
      dismissedSignature: null,
      currentSignature: null,
    }),
    false,
  );

  // R239: squad-view-only state (hasHydratedFmSave: false) suppresses .fm extraction warnings
  assert.equal(
    shouldShowPreFlightWarningBanner({
      validation: { valid: false },
      isImportInProgress: false,
      dismissedSignature: null,
      currentSignature: 'nextOpponent:2027-08-31:25',
      hasHydratedFmSave: false,
    }),
    false,
  );
  // Genuinely incomplete hydrated .fm save (hasHydratedFmSave: true) still shows the warning
  assert.equal(
    shouldShowPreFlightWarningBanner({
      validation: { valid: false },
      isImportInProgress: false,
      dismissedSignature: null,
      currentSignature: 'nextOpponent:2027-08-31:25',
      hasHydratedFmSave: true,
    }),
    true,
  );

  // Ensure AutoSyncWorkspace wires fmDecodeStage into activePreFlightValidation & banner guard
  const workspace = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  assert.match(workspace, /const isFmImportInProgress = Boolean\(fmDecodeStage\)/);
  assert.match(workspace, /hasLoadedSave && !isFmImportInProgress/);
  assert.match(workspace, /shouldShowPreFlightWarningBanner\(/);
});

test('shouldRunPreFlightAnalystValidation gates validation on save presence, tab visibility, and mobile sub-views', () => {
  // No save loaded: never run
  assert.equal(
    shouldRunPreFlightAnalystValidation({
      hasLoadedSave: false,
      isActive: true,
      isDesktopViewport: true,
      isMobileHomeOpen: false,
      mobileHubView: 'chat',
    }),
    false,
  );

  // Hidden tab on desktop or mobile: never run
  assert.equal(
    shouldRunPreFlightAnalystValidation({
      hasLoadedSave: true,
      isActive: false,
      isDesktopViewport: true,
      isMobileHomeOpen: false,
      mobileHubView: 'chat',
    }),
    false,
  );
  assert.equal(
    shouldRunPreFlightAnalystValidation({
      hasLoadedSave: true,
      isActive: false,
      isDesktopViewport: false,
      isMobileHomeOpen: false,
      mobileHubView: 'chat',
    }),
    false,
  );

  // Active desktop tab: runs regardless of mobile-only home/sub-view state
  assert.equal(
    shouldRunPreFlightAnalystValidation({
      hasLoadedSave: true,
      isActive: true,
      isDesktopViewport: true,
      isMobileHomeOpen: false,
      mobileHubView: 'chat',
    }),
    true,
  );
  assert.equal(
    shouldRunPreFlightAnalystValidation({
      hasLoadedSave: true,
      isActive: true,
      isDesktopViewport: true,
      isMobileHomeOpen: true,
      mobileHubView: 'finances',
    }),
    true,
  );

  // Active mobile tab with mobile home overlay open: suppressed
  assert.equal(
    shouldRunPreFlightAnalystValidation({
      hasLoadedSave: true,
      isActive: true,
      isDesktopViewport: false,
      isMobileHomeOpen: true,
      mobileHubView: 'chat',
    }),
    false,
  );

  // Active mobile tab on non-chat sub-views: suppressed
  for (const mobileHubView of ['finances', 'journey', 'data'] as const) {
    assert.equal(
      shouldRunPreFlightAnalystValidation({
        hasLoadedSave: true,
        isActive: true,
        isDesktopViewport: false,
        isMobileHomeOpen: false,
        mobileHubView,
      }),
      false,
    );
  }

  // Active mobile tab on chat sub-view with mobile home closed: runs
  assert.equal(
    shouldRunPreFlightAnalystValidation({
      hasLoadedSave: true,
      isActive: true,
      isDesktopViewport: false,
      isMobileHomeOpen: false,
      mobileHubView: 'chat',
    }),
    true,
  );

  // Source-wiring guard: AppMainContent passes visibility props and AutoSyncWorkspace calls the predicate
  const root = process.cwd();
  const mainContent = fs.readFileSync(
    path.join(root, 'src/components/shell/AppMainContent.tsx'),
    'utf8',
  );
  const workspace = fs.readFileSync(
    path.join(root, 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  assert.match(mainContent, /<AutoSyncWorkspace[\s\S]*?isActive=\{activeTab === 'sync'\}/);
  assert.match(mainContent, /<AutoSyncWorkspace[\s\S]*?isMobileHomeOpen=\{mobileHomeOpen\}/);
  assert.match(workspace, /shouldRunPreFlightAnalystValidation\(/);
});

test('R609: buildCollapsedTurnPreview strips blockquotes, code fences, and table markers while preserving star ratings', () => {
  const turn = makeTurn({
    analysisMarkdown: [
      '> **Key Callout:** Compare 4* starter vs 3* backup before rotating.',
      '```text',
      '  LW   ST   RW',
      '```',
      '| Player | Rating | Role |',
      '|-|--|:-:|',
      '| **Ackx** | 4* | *Inside Forward* |',
    ].join('\n'),
  });

  assert.equal(
    buildCollapsedTurnPreview(turn, 260),
    'Key Callout: Compare 4* starter vs 3* backup before rotating. LW ST RW Player Rating Role Ackx 4* Inside Forward',
  );
});

test('R609: normalizeImmediateClickText strips existing numeric prefixes and AutoSyncWorkspace uses it in formatTurnForCopy', () => {
  const rawClicks = [
    '1. Switch wingers to **Tracking Winger** [Matches · Last Match Blueprint]',
    '2) Drop line to `Mid Block` [Knowledge Base]',
    '   3.   Rotate 4* starter at 65m',
  ];
  const numberedForCopy = rawClicks
    .map((item) => normalizeImmediateClickText(item))
    .filter(Boolean)
    .map((item, idx) => `${idx + 1}. ${item}`);

  assert.deepEqual(numberedForCopy, [
    '1. Switch wingers to **Tracking Winger**',
    '2. Drop line to `Mid Block`',
    '3. Rotate 4* starter at 65m',
  ]);

  const workspace = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  assert.match(
    workspace,
    /const formatTurnForCopy[\s\S]*?normalizeImmediateClickText\(/,
    'AutoSyncWorkspace formatTurnForCopy must strip leading numbering via normalizeImmediateClickText',
  );
});

test('R865: buildCollapsedTurnPreview strips tilde fences, underscores, strikethrough, titled links, and asymmetric emphasis while keeping star ratings and snake_case', () => {
  const turn = makeTurn({
    analysisMarkdown: [
      '~~~text',
      '  DM',
      'CB  CB',
      '~~~',
      '- Replace ~~**Mezzala**~~ with _wide_ __support__ via [**FM27 Guide**](https://example.com/guide "FM27 Title").',
      '- Compare ***bold** and italic* vs ***italic* and bold** for 4* starter vs 3* backup (`expected_goals_for` & snake_case_id).',
    ].join('\n'),
  });

  const preview = buildCollapsedTurnPreview(turn, 300);
  assert.equal(
    preview,
    'DM CB CB Replace Mezzala with wide support via FM27 Guide. Compare bold and italic vs italic and bold for 4* starter vs 3* backup (expected_goals_for & snake_case_id).',
  );
  assert.equal(preview.includes('~~~'), false);
  assert.equal(preview.includes('~~'), false);
  assert.equal(preview.includes('https://'), false);
  assert.equal(preview.includes('FM27 Title'), false);
});
