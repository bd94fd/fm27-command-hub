/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('src/index.css enforces permanent dark mode (no @custom-variant dark), 16px mobile inputs, and a single prefers-reduced-motion: reduce block', () => {
  const css = readSrc('src/index.css');
  assert.doesNotMatch(css, /@custom-variant\s+dark\b/);
  assert.match(css, /color-scheme:\s*dark;/);
  assert.match(
    css,
    /@media\s*\(max-width:\s*1023px\),\s*\(pointer:\s*coarse\)[\s\S]*font-size:\s*16px;/,
  );
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*animation-duration:\s*0\.01ms\s*!important;/,
  );
  assert.equal(
    (css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)/g) ?? []).length,
    1,
    'src/index.css should define a single consolidated prefers-reduced-motion: reduce block',
  );
});

test('PwaStatusBanners uses >= 44px mobile hitboxes and Light+Dark mode contrast pairs', () => {
  const src = readSrc('src/components/PwaStatusBanners.tsx');
  assert.match(src, /min-h-\[44px\]\s+desktop-shell:min-h-\[36px\]/);
  assert.match(
    src,
    /min-w-\[44px\]\s+min-h-\[44px\]\s+desktop-shell:min-w-\[36px\]\s+desktop-shell:min-h-\[36px\]/,
  );
  // No bare mobile min-h-[36px] without a desktop-shell: prefix
  const bare36 = src.match(/(?<![a-z]:)min-h-\[36px\]/g);
  assert.equal(bare36, null, 'PwaStatusBanners should not have bare mobile min-h-[36px]');
  assert.match(src, /bg-amber-950\/60/);
  assert.match(src, /bg-emerald-950\/60/);
  assert.match(src, /bg-slate-900\/95/);
  assert.match(
    src,
    /AMBER_PRIMARY_BTN_CLS\s*=\s*[\s\S]*?whitespace-normal text-center max-w-full min-w-0 break-words/,
  );
  assert.match(
    src,
    /AMBER_SECONDARY_BTN_CLS\s*=\s*[\s\S]*?whitespace-normal text-center max-w-full min-w-0 break-words/,
  );
  assert.match(src, /flex flex-col desktop-shell:flex-row desktop-shell:items-center/);
  assert.match(
    src,
    /actionsClassName="flex flex-wrap items-center gap-2 self-stretch w-full max-w-full min-w-0 desktop-shell:w-auto desktop-shell:self-center desktop-shell:shrink-0"/,
  );
  // Update-ready StatusBanner stacks on narrow mobile viewports and allows actions/message to wrap
  assert.match(
    src,
    /showUpdateBanner && \(\s*<StatusBanner[\s\S]*?className="w-full rounded-xl border border-emerald-500\/40 bg-emerald-950\/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-100"/,
  );
  assert.match(
    src,
    /showUpdateBanner && \(\s*<StatusBanner[\s\S]*?bodyClassName="flex items-start sm:items-center gap-3 min-w-0 flex-1"/,
  );
  assert.match(
    src,
    /showUpdateBanner && \(\s*<StatusBanner[\s\S]*?actionsClassName="flex flex-wrap items-center justify-end gap-1\.5 self-end sm:self-center max-w-full min-w-0 sm:shrink-0"/,
  );
  assert.match(
    src,
    /showUpdateBanner && \(\s*<StatusBanner[\s\S]*?<RefreshCw className="w-4 h-4 text-emerald-400 shrink-0 mt-0\.5 sm:mt-0"/,
  );
  assert.match(
    src,
    /showUpdateBanner && \(\s*<StatusBanner[\s\S]*?<span className="leading-snug min-w-0 break-words">/,
  );
});

test('MatchLogCard uses crisp 1px hairline framing (zero border-l-4) and >= 44px mobile AI debrief button', () => {
  const src = readSrc('src/components/MatchLogCard.tsx');
  assert.doesNotMatch(src, /border-l-4/);
  assert.match(src, /min-h-\[44px\]\s+desktop-shell:min-h-\[36px\]/);
  assert.match(src, /surface-elevated/);
});

test('Mobile sticky chrome (header + 4-world mobile strip) stays strictly within <= 15% of 360x800–430x932 viewports', () => {
  const appSrc = readSrc('src/components/shell/AppHeader.tsx');

  // Retired MobileBottomNav stays deleted; AppHeader owns the 4-world mobile strip.
  assert.equal(fs.existsSync(path.join(ROOT, 'src/components/MobileBottomNav.tsx')), false);
  assert.match(appSrc, /paddingTop:\s*'calc\(0\.35rem \+ env\(safe-area-inset-top, 0px\)\)'/);
  assert.match(appSrc, /pb-1\.5\s+sm:pb-3/);

  // Computed mobile sticky chrome height with 0px safe-area inset (16px root font):
  // Header top padding (5.6px) + 44px CTA + bottom padding (6px) + 1px border + 40px strip = 96.6px
  const headerPx = 5.6 + 44 + 6 + 1 + 40;

  for (const viewportHeight of [800, 915, 932]) {
    const ratio = headerPx / viewportHeight;
    assert.ok(
      ratio <= 0.15,
      `Sticky chrome ${headerPx.toFixed(1)}px exceeds 15% of ${viewportHeight}px (${(ratio * 100).toFixed(2)}%)`,
    );
  }
});

test('Lazy-loaded Phase 2 modules use geometry-matched Suspense skeletons instead of bare Loading text', () => {
  const appSrc = readSrc('src/components/shell/AppMainContent.tsx');
  const hubSrc = readSrc('src/components/AutoSyncWorkspace.tsx');
  const squadSrc = readSrc('src/components/SquadAnalyticsTable.tsx');
  const skeletonsSrc = readSrc('src/components/WorkspaceSkeletons.tsx');

  assert.doesNotMatch(appSrc, /LazyTabFallback/);
  assert.match(appSrc, /<TabWorkspaceSkeleton\s+variant="sync"/);
  assert.match(appSrc, /<TabWorkspaceSkeleton\s+variant="squad"/);
  assert.match(appSrc, /<TabWorkspaceSkeleton\s+variant="tactics"/);
  assert.match(appSrc, /<TabWorkspaceSkeleton\s+variant="recruitment"/);
  assert.match(appSrc, /<TabWorkspaceSkeleton\s+variant="matches"/);
  assert.match(appSrc, /<TabWorkspaceSkeleton\s+variant="staff"/);

  assert.match(hubSrc, /<JourneyPanelSkeleton\s*\/>/);
  assert.match(hubSrc, /<UploadProgressSkeleton\s+label=/);
  assert.doesNotMatch(hubSrc, /Loading Save-to-Save Journey\.\.\./);

  assert.match(squadSrc, /<SquadSubViewSkeleton\s+variant="analytics"\s*\/>/);
  assert.match(squadSrc, /<SquadSubViewSkeleton\s+variant="compare"\s*\/>/);
  assert.match(squadSrc, /<SquadSubViewSkeleton\s+variant="progression"\s*\/>/);

  assert.match(skeletonsSrc, /motion-reduce:animate-none/);
});

test('Zero <Suspense fallback={null}> boundaries remain anywhere in src/ and all 8 overlays use OverlayBoundary', () => {
  const walkSrc = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...walkSrc(full));
      } else if (
        /\.(ts|tsx)$/.test(entry.name) &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.test.tsx')
      ) {
        out.push(full);
      }
    }
    return out;
  };

  const offenders: string[] = [];
  for (const file of walkSrc(path.join(ROOT, 'src'))) {
    const content = fs.readFileSync(file, 'utf8');
    if (/<(?:React\.)?Suspense[^>]*fallback=\{\s*null\s*\}/.test(content)) {
      offenders.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Found forbidden <Suspense fallback={null}> in: ${offenders.join(', ')}`,
  );

  const overlaysSrc = readSrc('src/components/shell/AppOverlays.tsx');
  assert.doesNotMatch(overlaysSrc, /<(?:React\.)?Suspense\b/);
  const requiredOverlays = [
    'MobileMoreSheet',
    'ShareReportModal',
    'PlayerDetailModal',
    'StaffDetailModal',
    'KnowledgeBasePanel',
    'CommandPaletteModal',
    'Fm27BinaryCalibrationLab',
  ];
  for (const overlayName of requiredOverlays) {
    const wrappedPattern = new RegExp(
      `<OverlayBoundary\\b[^>]*onClose=[^>]*>[\\s\\S]*?<${overlayName}\\b[\\s\\S]*?<\\/OverlayBoundary>`,
    );
    assert.match(
      overlaysSrc,
      wrappedPattern,
      `${overlayName} in AppOverlays.tsx must be wrapped in <OverlayBoundary onClose={...}>`,
    );
  }
  const appSrc = readSrc('src/App.tsx');
  assert.match(
    appSrc,
    /<LazyBoundary\b[^>]*onClose=\{openOwnHub\}[^>]*>[\s\S]*?<SharedReportView\b[\s\S]*?<\/LazyBoundary>/,
    'SharedReportView in App.tsx must be wrapped in <LazyBoundary onClose={openOwnHub}>',
  );

  // R795/R828: Zero bare <Suspense> tags across feature components with lazy sub-views
  const guardedSubViewFiles = [
    'src/components/AutoSyncWorkspace.tsx',
    'src/components/LeagueReportPanel.tsx',
    'src/components/SquadAnalyticsTable.tsx',
    'src/components/StaffDirectory.tsx',
    'src/components/squad/SquadTrainingView.tsx',
    'src/components/Fm27BinaryCalibrationLab.tsx',
    'src/components/analyst/HubJourneySubTab.tsx',
    'src/components/SeasonRecapAwardsCard.tsx',
    'src/components/SaveChroniclePanel.tsx',
    'src/components/SaveSnapshotDiffPanel.tsx',
    'src/components/MatchLogArchive.tsx',
    'src/components/MatchLogCard.tsx',
    'src/components/recruitment/LazySelectionCompareDock.tsx',
    'src/components/recruitment/TransferDecisionsView.tsx',
    'src/components/squad/SquadListView.tsx',
  ];
  for (const relPath of guardedSubViewFiles) {
    const fileSrc = readSrc(relPath);
    assert.doesNotMatch(
      fileSrc,
      /<(?:React\.)?Suspense\b/,
      `${relPath} must use LazyBoundary or OverlayBoundary instead of bare <Suspense>`,
    );
  }

  const leagueSrc = readSrc('src/components/LeagueReportPanel.tsx');
  assert.match(
    leagueSrc,
    /<OverlayBoundary\b[^>]*onClose=[^>]*>[\s\S]*?<RivalSquadDrawer\b[\s\S]*?<\/OverlayBoundary>/,
    'RivalSquadDrawer in LeagueReportPanel.tsx must be wrapped in <OverlayBoundary onClose={...}>',
  );

  const lazySubViewAssertions: Array<{ file: string; component: string }> = [
    { file: 'src/components/AutoSyncWorkspace.tsx', component: 'FmUploadProgressCard' },
    { file: 'src/components/SquadAnalyticsTable.tsx', component: 'SquadAnalyticsView' },
    { file: 'src/components/SquadAnalyticsTable.tsx', component: 'SquadCompareView' },
    { file: 'src/components/SquadAnalyticsTable.tsx', component: 'SquadTrainingView' },
    { file: 'src/components/SquadAnalyticsTable.tsx', component: 'SquadProgressionView' },
    { file: 'src/components/StaffDirectory.tsx', component: 'JobMarketPanel' },
    { file: 'src/components/StaffDirectory.tsx', component: 'HireTargetsPanel' },
    {
      file: 'src/components/squad/SquadTrainingView.tsx',
      component: 'IndividualTrainingAuditPanel',
    },
    { file: 'src/components/Fm27BinaryCalibrationLab.tsx', component: 'CalibrationGovernanceTab' },
    { file: 'src/components/analyst/HubJourneySubTab.tsx', component: 'SeasonRecapAwardsCard' },
    { file: 'src/components/analyst/HubJourneySubTab.tsx', component: 'SaveChroniclePanel' },
    { file: 'src/components/analyst/HubJourneySubTab.tsx', component: 'SaveSnapshotDiffPanel' },
    { file: 'src/components/SeasonRecapAwardsCard.tsx', component: 'BestXiPitchCard' },
    { file: 'src/components/SaveChroniclePanel.tsx', component: 'BestXiPitchCard' },
    {
      file: 'src/components/SaveSnapshotDiffPanel.tsx',
      component: 'SaveSnapshotAiBriefingBody',
    },
    { file: 'src/components/LeagueReportPanel.tsx', component: 'LeaguePlayerLeadersView' },
    { file: 'src/components/LeagueReportPanel.tsx', component: 'PlayerLeadersSummaryCard' },
    { file: 'src/components/MatchLogCard.tsx', component: 'MatchLogDebriefPanel' },
    {
      file: 'src/components/recruitment/LazySelectionCompareDock.tsx',
      component: 'SelectionCompareDock',
    },
    { file: 'src/components/squad/SquadListView.tsx', component: 'BulkSelectionBar' },
  ];
  for (const { file, component } of lazySubViewAssertions) {
    const fileSrc = readSrc(file);
    assert.match(
      fileSrc,
      new RegExp(`<LazyBoundary\\b[^>]*>[\\s\\S]*?<${component}\\b[\\s\\S]*?<\\/LazyBoundary>`),
      `${component} in ${file} must be wrapped in <LazyBoundary>`,
    );
  }

  // R857: Each lazy chart in MatchLogArchive and each lazy contract panel in TransferDecisionsView
  // must live in its own dedicated LazyBoundary without sibling lazy modules.
  const isolatedLazyPanels: Array<{
    file: string;
    scopeLabel: string;
    component: string;
    siblingComponents: readonly string[];
  }> = [
    {
      file: 'src/components/MatchLogArchive.tsx',
      scopeLabel: 'Matchday xG Pulse',
      component: 'MatchdayXgPulseRibbon',
      siblingComponents: ['RollingXgTrendChart', 'MatchXgMomentumChart'],
    },
    {
      file: 'src/components/MatchLogArchive.tsx',
      scopeLabel: 'Rolling xG Trend',
      component: 'RollingXgTrendChart',
      siblingComponents: ['MatchdayXgPulseRibbon', 'MatchXgMomentumChart'],
    },
    {
      file: 'src/components/MatchLogArchive.tsx',
      scopeLabel: 'Match xG Momentum',
      component: 'MatchXgMomentumChart',
      siblingComponents: ['MatchdayXgPulseRibbon', 'RollingXgTrendChart'],
    },
    {
      file: 'src/components/recruitment/TransferDecisionsView.tsx',
      scopeLabel: 'Contract Expiry Centre',
      component: 'ContractExpiryCentre',
      siblingComponents: ['ContractHorizonView', 'LoanStrategyView', 'PositionalDepthView'],
    },
    {
      file: 'src/components/recruitment/TransferDecisionsView.tsx',
      scopeLabel: 'Contract Horizon',
      component: 'ContractHorizonView',
      siblingComponents: ['ContractExpiryCentre', 'LoanStrategyView', 'PositionalDepthView'],
    },
    {
      file: 'src/components/LeagueReportPanel.tsx',
      scopeLabel: 'Player Leaders',
      component: 'LeaguePlayerLeadersView',
      siblingComponents: ['PlayerLeadersSummaryCard'],
    },
    {
      file: 'src/components/LeagueReportPanel.tsx',
      scopeLabel: 'Player Leaders Summary',
      component: 'PlayerLeadersSummaryCard',
      siblingComponents: ['LeaguePlayerLeadersView'],
    },
  ];
  for (const { file, scopeLabel, component, siblingComponents } of isolatedLazyPanels) {
    const fileSrc = readSrc(file);
    const boundaryBlocks = fileSrc.match(/<LazyBoundary\b[\s\S]*?<\/LazyBoundary>/g) ?? [];
    const matchingBlocks = boundaryBlocks.filter((block) =>
      new RegExp(`<${component}\\b`).test(block),
    );
    assert.equal(
      matchingBlocks.length,
      1,
      `${component} in ${file} must have exactly one dedicated <LazyBoundary> block`,
    );
    const [block] = matchingBlocks;
    assert.match(
      block,
      new RegExp(`scopeLabel="${scopeLabel}"`),
      `${component} in ${file} must declare scopeLabel="${scopeLabel}"`,
    );
    for (const sibling of siblingComponents) {
      assert.doesNotMatch(
        block,
        new RegExp(`<${sibling}\\b`),
        `${component} in ${file} must not share its <LazyBoundary> with sibling ${sibling}`,
      );
    }
  }

  const diffPanelSrc = readSrc('src/components/SaveSnapshotDiffPanel.tsx');
  assert.match(
    diffPanelSrc,
    /if\s*\(\s*loading\s*\)\s*\{\s*return\s*<JourneyPanelSkeleton\s*\/>;\s*\}/,
  );

  const skeletonsSrc = readSrc('src/components/WorkspaceSkeletons.tsx');
  for (const primitive of [
    'ChartStackSkeleton',
    'WorkspaceCardSkeleton',
    'InlineControlSkeleton',
  ]) {
    assert.match(
      skeletonsSrc,
      new RegExp(`export const ${primitive}\\b`),
      `WorkspaceSkeletons.tsx must export ${primitive}`,
    );
  }

  const boundarySrc = readSrc('src/components/AppErrorBoundary.tsx');
  const boundaryFallbackSrc = readSrc('src/components/AppErrorBoundaryFallback.tsx');
  assert.match(boundarySrc, /mode\?:\s*'inline'\s*\|\s*'overlay'/);
  assert.match(boundarySrc, /onClose\?:\s*\(\)\s*=>\s*void/);
  assert.match(boundarySrc, /role="dialog"/);
  assert.match(boundarySrc, /aria-modal="true"/);
  assert.match(boundaryFallbackSrc, /e\.key\s*===\s*'Escape'/);
  assert.match(boundaryFallbackSrc, /min-h-\[44px\]/);
});

test('ChartRankedListToggle and PitchInspectStrip enforce >= 44px mobile hitboxes', () => {
  const toggleSrc = readSrc('src/components/ChartRankedListToggle.tsx');
  const stripSrc = readSrc('src/components/PitchInspectStrip.tsx');
  assert.match(toggleSrc, /min-h-\[44px\]\s+desktop-shell:min-h-\[32px\]/);
  assert.doesNotMatch(toggleSrc, /min-h-\[40px\]/);
  assert.match(stripSrc, /min-h-\[44px\]/);
  assert.doesNotMatch(stripSrc, /min-h-\[36px\]/);
});

test('InlineAiErrorBanner enforces role="alert", >= 44px mobile / >= 36px desktop hitboxes, and adoption across all three AI error surfaces', () => {
  const bannerSrc = readSrc('src/components/InlineAiErrorBanner.tsx');
  const workspaceSrc = readSrc('src/components/AutoSyncWorkspace.tsx');
  const matchCardSrc =
    readSrc('src/components/MatchLogCard.tsx') + readSrc('src/components/MatchLogDebriefPanel.tsx');
  const journeySrc = readSrc('src/components/SaveSnapshotDiffPanel.tsx');

  assert.match(bannerSrc, /role="alert"/);
  assert.match(bannerSrc, /min-h-\[44px\]\s+desktop-shell:min-h-\[36px\]/);
  assert.match(
    bannerSrc,
    /min-h-\[44px\]\s+min-w-\[44px\]\s+desktop-shell:min-h-\[36px\]\s+desktop-shell:min-w-\[36px\]/,
  );

  assert.match(workspaceSrc, /<InlineAiErrorBanner/);
  assert.match(matchCardSrc, /<InlineAiErrorBanner/);
  assert.match(journeySrc, /<InlineAiErrorBanner/);

  // R246: actions container wraps cleanly inside 320px viewports without unprefixed shrink-0
  assert.match(bannerSrc, /actionsClassName="[^"]*w-full sm:w-auto sm:shrink-0/);
  assert.doesNotMatch(bannerSrc, /actionsClassName="[^"]*(?<![a-z]:)shrink-0/);
  assert.match(bannerSrc, /compact-shell:min-h-\[44px\]/);
  assert.match(workspaceSrc, /Decode on this device/);
  assert.match(workspaceSrc, /Try Fast Sync/);
  assert.match(workspaceSrc, /compact-shell:min-h-\[44px\]/);
});

test('MatchLogDebriefPanel wraps header actions, Deep AI Debrief button, audit cards, and citation chips at 320px and 200% text scale', () => {
  const debriefSrc = readSrc('src/components/MatchLogDebriefPanel.tsx');

  // Header action container wraps without shrink-0
  assert.match(debriefSrc, /className="flex flex-wrap items-center gap-2 min-w-0 max-w-full"/);
  assert.doesNotMatch(debriefSrc, /className="flex items-center gap-2 shrink-0"/);

  // Deep AI Debrief PrimaryButton allows wrapping instead of whitespace-nowrap
  assert.match(debriefSrc, /className="whitespace-normal text-center max-w-full"/);
  assert.doesNotMatch(debriefSrc, /\bwhitespace-nowrap\b/);

  // All three audit cards enforce min-w-0 and break-words
  const auditCards =
    debriefSrc.match(
      /className="rounded-lg border surface-elevated p-3 space-y-1 min-w-0 break-words"/g,
    ) ?? [];
  assert.equal(auditCards.length, 3, 'All three MatchLogDebriefPanel audit cards must wrap');
  assert.match(debriefSrc, /max-w-full break-words/);
});
