import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppHeader } from '../components/shell/AppHeader.tsx';
import { ClubBaselineStrip } from '../components/shell/ClubBaselineStrip.tsx';
import { computeCompetitiveSummary } from './competitiveSummary.ts';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function renderHeader(hasData: boolean): string {
  return renderToStaticMarkup(
    React.createElement(AppHeader, {
      clubName: 'Arsenal FC',
      activeTab: 'squad',
      mobileHomeOpen: false,
      hubPanel: 'analyst',
      squadCount: 25,
      matchCount: 12,
      staffCount: 10,
      hasData,
      isMenuOpen: false,
      backgroundSync: null,
      quickFmInputRef: { current: null },
      backupInputRef: { current: null },
      onSelectTab: () => {},
      onOpenHome: () => {},
      onOpenMobileSection: () => {},
      onToggleMenu: () => {},
      onQuickSync: () => {},
      onQuickFmPicked: () => {},
      onImportBackup: () => {},
      onOpenSearch: () => {},
      onOpenKnowledgeBase: () => {},
      onOpenShare: () => {},
      onExportBackup: () => {},
      onResetMemory: () => {},
    }),
  );
}

test('R180 + R187 + R669: desktop AppHeader collapses secondary utilities into More actions in both empty and loaded states, and emphasises Sync .fm in dark mode', () => {
  const emptyHtml = renderHeader(false);
  assert.match(emptyHtml, /aria-label="More actions"/);
  assert.match(emptyHtml, /aria-haspopup="menu"/);
  assert.match(emptyHtml, /aria-expanded="false"/);
  assert.match(emptyHtml, /title="More actions: Share, Restore"/);
  assert.doesNotMatch(
    emptyHtml,
    /Restore previous campaign from a backup file/,
    'Restore should stay collapsed inside the desktop overflow menu while closed in empty state',
  );
  assert.doesNotMatch(emptyHtml, /Export campaign snapshot as a backup file/);
  assert.match(emptyHtml, /bg-emerald-500/);
  assert.match(emptyHtml, /hover:bg-emerald-400/);
  assert.match(emptyHtml, /text-slate-950/);

  const loadedHtml = renderHeader(true);
  assert.match(loadedHtml, /aria-label="More actions"/);
  assert.match(loadedHtml, /aria-haspopup="menu"/);
  assert.match(loadedHtml, /aria-expanded="false"/);
  assert.doesNotMatch(
    loadedHtml,
    /Export campaign snapshot as a backup file/,
    'Secondary utilities should be collapsed inside the overflow menu while closed',
  );
  assert.doesNotMatch(
    loadedHtml,
    /Restore previous campaign from a backup file/,
    'Restore should move into the desktop overflow menu when hasData is true',
  );

  const headerSrc = readSrc('src/components/shell/AppHeader.tsx');
  assert.match(headerSrc, /desktop-shell:shrink-0/);
  assert.match(headerSrc, /gap-2 xl:gap-4/);
  assert.match(headerSrc, /import\('\.\.\/\.\.\/hooks\/usePopoverDialog'\)/);
  assert.match(headerSrc, /attachPopoverFocusManagement\(/);
  assert.match(headerSrc, /setOverflowOpen\(false\);\s*onResetMemory\(\);/);
});

test('R185 + R252: ClubBaselineStrip renders responsive wrapping club context bar without overflow-x-auto, keeps one h1 on Hub, and shows Data & Save link across all desktop tabs', () => {
  const baseProps = {
    hydrated: null,
    hasSave: true,
    saveDate: '14/03/2027',
    nextFixture: 'vs Liverpool (H)',
    wageSpend: '£142K/wk',
    summary: computeCompetitiveSummary([]),
    leagueStandingSub: '1st · Premier League · 68 pts',
    hasManualMatches: false,
    onOpenDataAndSave: () => {},
  };

  for (const tab of ['sync', 'squad', 'tactics', 'recruitment', 'matches', 'staff'] as const) {
    const tabHtml = renderToStaticMarkup(
      React.createElement(ClubBaselineStrip, { ...baseProps, activeTab: tab }),
    );
    assert.match(tabHtml, /aria-label="Club context"/);
    assert.match(tabHtml, /flex-wrap/);
    assert.match(tabHtml, /items-start xl:items-center/);
    assert.match(tabHtml, /hidden 2xl:inline/);
    assert.match(tabHtml, /min-w-0 max-w-full/);
    assert.doesNotMatch(
      tabHtml,
      /overflow-x-auto/,
      `tab ${tab} must wrap instead of horizontally clipping`,
    );
    const h1Count = (tabHtml.match(/<h1\b/g) ?? []).length;
    assert.equal(
      h1Count,
      tab === 'sync' ? 1 : 0,
      `tab ${tab} should render ${tab === 'sync' ? 'one' : 'zero'} <h1> in ClubBaselineStrip`,
    );
    assert.match(tabHtml, /Save Date:/);
    assert.match(tabHtml, /2027-03-14/);
    assert.match(tabHtml, /Next Fixture:/);
    assert.match(tabHtml, /vs Liverpool \(H\)/);
    assert.match(tabHtml, /League:/);
    assert.match(tabHtml, /Wages:/);
    assert.match(tabHtml, /£142K\/wk/);
    assert.match(tabHtml, />Data &amp; Save</);
    assert.doesNotMatch(
      tabHtml,
      /Player Wage Bill &amp; Wage Compliance/,
      `tab ${tab} should not render the stacked 4-column KPI strip`,
    );
    assert.doesNotMatch(
      tabHtml,
      /aria-controls="compact-save-details-panel"/,
      `tab ${tab} should not render the expandable Save details drawer`,
    );
  }

  const baselineSrc = readSrc('src/components/shell/ClubBaselineStrip.tsx');
  assert.doesNotMatch(baselineSrc, /LiveFmSaveProofCard/);
  assert.doesNotMatch(baselineSrc, /ClubGovernanceBanner/);
});

test('R185: AutoSyncWorkspace renders desktop Hub sub-tabs, lazy-loads baseline cards in dedicated sub-tabs, and removes hidden md:block desktop stacking', () => {
  const workspace = readSrc('src/components/AutoSyncWorkspace.tsx');
  const onboarding = readSrc('src/components/analyst/HubOnboardingCard.tsx');
  const composer = readSrc('src/components/analyst/AnalystComposer.tsx');

  // Desktop Hub sub-tab bar wired to filtered HUB_PANELS via WorkspaceViewShell + MobileSubTabBar with proper ARIA tablist/tab/tabpanel semantics
  assert.match(workspace, /visibleHubPanels\.map/);
  assert.match(workspace, /<WorkspaceViewShell\b/);
  assert.match(workspace, /<MobileSubTabBar[\s\S]*?idPrefix="hub"[\s\S]*?ariaLabel="Hub sections"/);
  assert.match(workspace, /getTabPanelProps\('hub',/);
  assert.match(workspace, /analyst:\s*'Analyst'/);
  assert.match(workspace, /finances:\s*'Finances'/);
  assert.match(workspace, /journey:\s*'Journey'/);
  assert.match(workspace, /quality:\s*'Data & Save'/);

  // LiveFmSaveProofCard and ClubGovernanceBanner stay lazy-loaded inside their dedicated sub-tabs
  assert.match(workspace, /const LiveFmSaveProofCard = createRetryableLazy\(/);
  assert.match(workspace, /const ClubGovernanceBanner = createRetryableLazy\(/);
  assert.match(workspace, /mobileHubView === 'finances'[\s\S]*?<ClubGovernanceBanner/);
  assert.match(workspace, /mobileHubView === 'data'[\s\S]*?<LiveFmSaveProofCard/);

  // No desktop stacking of secondary Hub panels or onboarding card
  assert.doesNotMatch(workspace, /isDesktopViewport \|\| mobileHubView === 'finances'/);
  assert.doesNotMatch(workspace, /isDesktopViewport \|\| mobileHubView === 'data'/);
  assert.doesNotMatch(workspace, /isDesktopViewport \|\| mobileHubView === 'journey'/);
  assert.doesNotMatch(onboarding, /hidden md:block/);

  // AnalystComposer collapses decode and Fast Sync toggles behind Sync options on desktop too
  assert.doesNotMatch(composer, /flex md:hidden items-center justify-between/);
  assert.doesNotMatch(composer, /hidden md:flex/);
  assert.match(composer, /aria-controls="analyst-composer-sync-options"/);
});

test('R180: user-facing copy replaces internal decoder and QA jargon across shell, proof, governance, sync, and reset flows', () => {
  const clearAll = readSrc('src/hooks/clearAllDataRuntime.ts');
  const baseline = readSrc('src/components/shell/ClubBaselineStrip.tsx');
  const proofCard = readSrc('src/components/LiveFmSaveProofCard.tsx');
  const governance = readSrc('src/components/ClubGovernanceBanner.tsx');
  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');

  assert.doesNotMatch(clearAll, /ready to test fresh/);
  assert.match(clearAll, /All saved data and cached snapshots cleared\./);

  assert.doesNotMatch(baseline, /Zero Mock Baseline/);
  assert.doesNotMatch(baseline, /Decoded locally via fmsave/);
  assert.match(baseline, /Live save data · FM27 \$\{VERIFIED_FM27_PATCH_LABEL\}/);

  assert.doesNotMatch(proofCard, /UID-first hydration/);
  assert.doesNotMatch(proofCard, /Decode Timings/);
  assert.doesNotMatch(proofCard, /No players extracted for club UID/);
  assert.doesNotMatch(proofCard, /Raw decoded output from local fmsave/);
  assert.match(proofCard, /departed player/);
  assert.match(proofCard, /Load timings/);
  assert.match(proofCard, /No squad players found for this club\./);
  assert.match(proofCard, /Decoded save data \(loaded locally in your browser/);

  assert.doesNotMatch(governance, /Strict auto-extract mode/);
  assert.match(governance, /Not recorded in this save/);

  assert.doesNotMatch(autoSync, /Pre-Flight Payload Check/);
  assert.doesNotMatch(autoSync, /Core Fields Failed Extraction/);
  assert.match(autoSync, /Save Data Check:/);
  assert.match(autoSync, /Some club details could not be read/);
});
