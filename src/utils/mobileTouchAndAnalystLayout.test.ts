/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnalystComposer } from '../components/analyst/AnalystComposer';
import { HubFinancesPanel } from '../components/analyst/HubFinancesPanel';
import { KpiTile } from '../components/KpiTile';
import { buildClubFinancesPanel } from './clubFinances';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R189: AppHeader and shared mobile primitives enforce 44px mobile touch targets while keeping 5-tab bar and compact desktop heights', () => {
  const header = readSrc('src/components/shell/AppHeader.tsx');
  const subTab = readSrc('src/components/mobile/MobileSubTabBar.tsx');
  const summary = readSrc('src/components/mobile/MobileSummaryBar.tsx');
  const banner = readSrc('src/components/mobile/MobileSectionBanner.tsx');
  const playerCard = readSrc('src/components/mobile/MobilePlayerCard.tsx');

  // Preserve 5-tab mobile bar intact with responsive wrapping at 200% text scale
  assert.match(header, /aria-label="Mobile sections"[\s\S]*?flex flex-wrap gap-1/);
  assert.match(header, /MOBILE_PRIMARY_SECTION_ORDER/);

  // No remaining 40px mobile touch targets in AppHeader, and 5-tab mobile bar uses 44px
  assert.doesNotMatch(header, /(?<![a-z]:)min-h-\[40px\]/);
  assert.doesNotMatch(header, /(?<![a-z]:)min-w-\[40px\]/);
  assert.match(header, /aria-label="Mobile sections"[\s\S]*?min-h-\[44px\]/);
  assert.match(header, /desktop-shell:min-h-\[36px\]/);
  assert.match(header, /desktop-shell:min-h-\[38px\]/);

  // Shared mobile primitives use 44px on mobile and keep desktop-shell compact where applicable
  assert.match(subTab, /min-h-\[44px\]\s+desktop-shell:min-h-\[36px\]/);
  assert.doesNotMatch(subTab, /38px\+/);
  assert.match(summary, /min-h-\[44px\]/);
  assert.match(banner, /min-h-\[44px\]/);

  // Both lower action buttons in MobilePlayerCard use 44px minimum height
  assert.doesNotMatch(playerCard, /min-h-\[36px\]/);
  assert.match(playerCard, /min-h-\[44px\]\s+min-w-\[44px\]/);
});

test('R189: root wrapper uses min-h-[100dvh] and header/main apply horizontal safe-area insets', () => {
  const app = readSrc('src/App.tsx');
  const header = readSrc('src/components/shell/AppHeader.tsx');
  const main = readSrc('src/components/shell/AppMainContent.tsx');

  assert.match(app, /min-h-\[100dvh\]/);
  assert.doesNotMatch(app, /min-h-screen/);

  assert.match(header, /env\(safe-area-inset-left,0px\)/);
  assert.match(header, /env\(safe-area-inset-right,0px\)/);
  assert.match(main, /env\(safe-area-inset-left,0px\)/);
  assert.match(main, /env\(safe-area-inset-right,0px\)/);
});

test('R189: useAutoHideMobileHeader hides on keyboard open strictly below 768px and restores when closed or overlay open', () => {
  const hook = readSrc('src/hooks/useMobileSwipeNav.ts');
  assert.match(hook, /MOBILE_MD_MAX_WIDTH/);
  assert.match(hook, /isKeyboardOpen && !isOverlayOpen && isPhoneViewport/);
  assert.match(hook, /setHeaderHidden\(true\)/);
});

test('R189: AnalystComposer renders a 44x44px mobile attach menu button beside 16px textarea and Send, keeping desktop inline buttons', () => {
  const html = renderToStaticMarkup(
    React.createElement(AnalystComposer, {
      messageInput: '',
      onMessageInputChange: () => undefined,
      onSubmit: () => undefined,
      isSending: false,
      isDecoding: false,
      hasLoadedSave: true,
      decodeTarget: 'local',
      onDecodeTargetChange: () => undefined,
      fastSync: false,
      onFastSyncToggle: () => undefined,
      onFilesSelected: () => undefined,
      onPasteButtonClick: () => undefined,
      onTextareaPaste: () => undefined,
      syncStatusLabel: 'On-device Sync Selected',
      syncStatusWarning: false,
    }),
  );

  // Mobile attach menu trigger with ARIA attributes and 44x44px target (aria-controls omitted while collapsed)
  assert.match(html, /aria-label="Attach \.fm save, squad view, image, or paste"/);
  assert.match(html, /aria-haspopup="menu"/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /aria-controls="analyst-composer-attach-menu"/);

  // Textarea preserves 16px mobile font size to prevent iOS Safari focus zoom
  assert.match(html, /id="analyst-chat-input"/);
  assert.match(html, /text-base desktop-shell:text-xs/);

  // Desktop shell keeps inline Import and Paste buttons
  assert.match(
    html,
    /hidden desktop-shell:inline-flex[^>]*aria-label="Import \.fm \/ View \/ Image"|aria-label="Import \.fm \/ View \/ Image"[^>]*hidden desktop-shell:inline-flex/,
  );
  assert.match(
    html,
    /hidden desktop-shell:inline-flex[^>]*aria-label="Paste text or screenshot"|aria-label="Paste text or screenshot"[^>]*hidden desktop-shell:inline-flex/,
  );

  // Shared popover/menu keyboard, Escape, focus restoration, and outside-pointer dismissal wired in source
  const src = readSrc('src/components/analyst/AnalystComposer.tsx');
  assert.match(src, /usePopoverDialog\(\{/);
  assert.match(src, /roleMode:\s*'menu'/);
  assert.match(src, /triggerRef:\s*attachTriggerRef/);
  assert.match(src, /panelRef:\s*attachMenuRef/);
});

test('R189: AutoSyncWorkspace bounds mobile chat to 100dvh flex column with collapsible mobile onboarding banner', () => {
  const workspace = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.match(workspace, /100dvh-var\(--app-header-offset/);
  assert.match(workspace, /flex-1 min-h-\[180px\] desktop-shell:min-h-0 overflow-y-auto/);
  assert.match(workspace, /data-mobile-onboarding-banner="true"/);
  assert.match(workspace, /aria-controls="mobile-onboarding-details"/);
});

test('R239: mobile onboarding banner stacks vertically without truncating copy and header picker unifies .fm and squad views', () => {
  const workspace = readSrc('src/components/AutoSyncWorkspace.tsx');
  const bannerMatch = workspace.match(
    /data-mobile-onboarding-banner="true"[\s\S]*?<\/div>\s*\)\}\s*<div\s+id="mobile-onboarding-details"/,
  );
  assert.ok(bannerMatch, 'Expected mobile onboarding banner block in AutoSyncWorkspace.tsx');
  const bannerSrc = bannerMatch[0];
  assert.match(bannerSrc, /flex flex-col gap-2/);
  assert.match(bannerSrc, /flex flex-wrap items-center gap-2/);
  assert.match(bannerSrc, /min-h-\[44px\]/);
  assert.doesNotMatch(bannerSrc, /\btruncate\b/);
  assert.doesNotMatch(bannerSrc, /Ctrl\+P/i);

  const headerSrc = readSrc('src/components/shell/AppHeader.tsx');
  assert.match(headerSrc, /id="header-quick-fm-upload"[\s\S]{0,200}accept=\{FM_IMPORT_ACCEPT\}/);
  assert.match(headerSrc, /Import \.fm save or squad view/);
});

test('R246: MobileSectionBanner, AnalystLevelPicker, and AppHeader prevent sub-360px truncation and preserve 44px touch targets', () => {
  const banner = readSrc('src/components/mobile/MobileSectionBanner.tsx');
  assert.match(banner, /flush\?: boolean/);
  assert.match(banner, /flex-wrap/);
  assert.doesNotMatch(banner, /<SectionHeading[^>]*truncate/);

  const levelPicker = readSrc('src/components/analyst/AnalystLevelPicker.tsx');
  assert.match(levelPicker, /hidden sm:inline/);
  assert.match(levelPicker, /min-h-\[44px\]/);

  const header = readSrc('src/components/shell/AppHeader.tsx');
  assert.match(header, /text-xs min-\[360px\]:text-sm sm:text-lg/);
  assert.match(header, /hidden min-\[360px\]:block/);
  assert.match(header, /px-2 min-\[360px\]:px-3/);
});

test('R246: MobileViewLensPicker eliminates stacked mobile tablists and Squad toolbar stacks cleanly on < sm', () => {
  const sharedPicker = readSrc('src/components/AnchoredListboxPicker.tsx');
  assert.match(sharedPicker, /MobileSheetFrame/);
  assert.match(sharedPicker, /useAnchoredPopover/);
  assert.match(sharedPicker, /SectionHeading/);
  assert.match(sharedPicker, /min-h-\[44px\]/);

  const lensPicker = readSrc('src/components/mobile/MobileViewLensPicker.tsx');
  assert.match(lensPicker, /<AnchoredListboxPicker\b/);
  assert.match(lensPicker, /min-h-\[44px\]/);

  const analyticsView = readSrc('src/components/squad/SquadAnalyticsView.tsx');
  assert.match(analyticsView, /<MobileViewLensPicker\b/);
  assert.doesNotMatch(analyticsView, /useRovingTablist/);

  const compareView = readSrc('src/components/squad/SquadCompareView.tsx');
  assert.match(compareView, /<MobileViewLensPicker\b/);
  assert.match(compareView, /hidden desktop-shell:grid grid-cols-3/);

  const pitchBuilder = readSrc('src/components/InteractivePitchBuilder.tsx');
  assert.match(pitchBuilder, /<MobileViewLensPicker\b/);
  assert.match(pitchBuilder, /hidden md:grid grid-cols-4/);

  const squadTable = readSrc('src/components/SquadAnalyticsTable.tsx');
  assert.match(squadTable, /layout="wrap"/);

  const squadToolbar = readSrc('src/components/squad/SquadListToolbar.tsx');
  assert.match(squadToolbar, /flex-col gap-2 sm:flex-row/);
  assert.match(squadToolbar, /min-w-\[min\(100%,12\.75rem\)\] max-w-full sm:min-w-\[200px\]/);
  assert.match(squadToolbar, /min-h-11/);

  const compactToolbar = readSrc('src/components/CompactListToolbar.tsx');
  assert.match(compactToolbar, /min-h-\[44px\]/);

  const matchArchive = readSrc('src/components/MatchLogArchive.tsx');
  assert.doesNotMatch(matchArchive, /bg-sky-500\/20 text-sky-300 border-sky-500\/40/);

  const staffDir = readSrc('src/components/StaffDirectory.tsx');
  assert.doesNotMatch(staffDir, /accent="sky"/);
});

test('R330: HubFinancesPanel suppresses duplicate mobile h2, spans odd mobile KPI tiles, and KpiTile wraps cleanly with title tooltip', () => {
  const financesSrc = readSrc('src/components/analyst/HubFinancesPanel.tsx');
  assert.match(financesSrc, /aria-label="Club Finances"/);
  assert.match(financesSrc, /id="hub-finances-heading"[\s\S]{0,120}hidden md:flex/);
  assert.match(financesSrc, /@\[15em\]:col-span-2 @\[36em\]:col-span-1/);

  const kpiSrc = readSrc('src/components/KpiTile.tsx');
  assert.match(kpiSrc, /whitespace-normal break-words sm:truncate/);
  assert.match(kpiSrc, /title=\{typeof label === 'string' \? label : undefined\}/);

  const kpiHtml = renderToStaticMarkup(
    React.createElement(KpiTile, { label: 'Latest Monthly Net', value: '--' }),
  );
  assert.match(kpiHtml, /title="Latest Monthly Net"/);
  assert.match(kpiHtml, /whitespace-normal break-words sm:truncate/);

  // 3-tile Cash & Runway state: Financial Runway spans 2 columns on mobile
  const threeTileData = buildClubFinancesPanel({
    financesBalance: 112_400_000,
    wagePayrollWeekly: 3_250_000,
    currencySymbol: '£',
  });
  const threeTileHtml = renderToStaticMarkup(
    React.createElement(HubFinancesPanel, { data: threeTileData, players: [] }),
  );
  assert.match(threeTileHtml, /<section aria-label="Club Finances"/);
  assert.match(threeTileHtml, /<h2 id="hub-finances-heading"[^>]*hidden md:flex/);
  assert.match(
    threeTileHtml,
    /@\[15em\]:col-span-2 @\[36em\]:col-span-1[\s\S]{0,400}Financial Runway/,
  );

  // 4-tile Cash & Runway state (with Scouting Budget): balanced 2x2 grid with no col-span-2
  const fourTileData = buildClubFinancesPanel({
    financesBalance: 112_400_000,
    wagePayrollWeekly: 3_250_000,
    scoutingBudget: 1_500_000,
    currencySymbol: '£',
  });
  const fourTileHtml = renderToStaticMarkup(
    React.createElement(HubFinancesPanel, { data: fourTileData, players: [] }),
  );
  assert.doesNotMatch(
    fourTileHtml,
    /@\[15em\]:col-span-2 @\[36em\]:col-span-1[\s\S]{0,400}Financial Runway/,
  );
  assert.doesNotMatch(
    fourTileHtml,
    /@\[15em\]:col-span-2 @\[36em\]:col-span-1[\s\S]{0,400}Scouting Budget/,
  );

  // 5-tile Cash & Runway state (multi-month ledger + Scouting Budget): Scouting Budget spans 2 columns on mobile
  const fiveTileData = buildClubFinancesPanel({
    financesBalance: 112_400_000,
    wagePayrollWeekly: 3_250_000,
    scoutingBudget: 1_500_000,
    currencySymbol: '£',
    monthlyFinances: [
      { month: '2026-10', balance: 111_900_000, wageSpend: 13_000_000, netCashflow: 2_000_000 },
      { month: '2026-11', balance: 112_400_000, wageSpend: 13_000_000, netCashflow: 500_000 },
    ],
  });
  const fiveTileHtml = renderToStaticMarkup(
    React.createElement(HubFinancesPanel, { data: fiveTileData, players: [] }),
  );
  assert.doesNotMatch(
    fiveTileHtml,
    /@\[15em\]:col-span-2 @\[36em\]:col-span-1[\s\S]{0,400}Financial Runway/,
  );
  assert.match(
    fiveTileHtml,
    /@\[15em\]:col-span-2 @\[36em\]:col-span-1[\s\S]{0,400}Scouting Budget/,
  );
});

test('R531: AutoSyncWorkspace aligns Hub secondary banners, Analyst chat scroll regions, and desktop AnalystLevelPicker to desktop-shell while popovers clamp maxHeight', () => {
  const workspace = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.match(workspace, /desktop-shell:h-auto desktop-shell:min-h-0 desktop-shell:block/);
  assert.match(workspace, /hidden desktop-shell:flex items-center gap-1\.5 shrink-0/);
  assert.match(workspace, /flex flex-wrap items-center gap-1\.5 w-full desktop-shell:w-auto/);
  assert.match(workspace, /desktop-shell:hidden p-2 border-b surface-recessed/);
  assert.match(
    workspace,
    /flex-1 min-h-auto desktop-shell:min-h-0 flex flex-col desktop-shell:block[\s\S]{0,200}flex-1 min-h-\[180px\] desktop-shell:min-h-0 overflow-y-auto[\s\S]{0,120}desktop-shell:overflow-visible/,
  );

  const levelPicker = readSrc('src/components/analyst/AnalystLevelPicker.tsx');
  assert.match(levelPicker, /estimatedHeight=\{440\}/);

  for (const relPath of [
    'src/components/AnchoredListboxPicker.tsx',
    'src/components/MetricInfoPopover.tsx',
    'src/components/StatusPillOverflow.tsx',
  ]) {
    const src = readSrc(relPath);
    assert.match(src, /maxHeight:\s*coords\.maxHeight/, `${relPath} must apply coords.maxHeight`);
    assert.match(
      src,
      /min-h-0 flex-1 overflow-y-auto/,
      `${relPath} must scroll desktop popover body internally`,
    );
  }
});

test('R680: AnalystChatFeed turn buttons and AutoSyncWorkspace export guide Hide enforce 44px mobile targets and compact-shell alignment', () => {
  const feed = readSrc('src/components/analyst/AnalystChatFeed.tsx');
  assert.match(feed, /useIsMobileViewport\('compact'\)/);
  assert.doesNotMatch(feed, /(?<![a-z0-9:-])min-h-\[36px\]/);

  // User Copy, expanded Collapse, and expanded Copy use min-h-[44px] desktop-shell:min-h-[24px]
  const compactHeaderControls = feed.match(/min-h-\[44px\] desktop-shell:min-h-\[24px\]/g) ?? [];
  assert.equal(
    compactHeaderControls.length,
    3,
    'Expected user Copy, expanded Collapse, and expanded Copy to use min-h-[44px] desktop-shell:min-h-[24px]',
  );

  // Collapsed Expand uses min-h-[44px] desktop-shell:min-h-[36px]
  assert.match(
    feed,
    /min-h-\[44px\] desktop-shell:min-h-\[36px\][\s\S]{0,300}<span>Expand<\/span>/,
  );

  // Collapse and Copy container maintains at least 8px gap on compact viewports
  assert.match(feed, /<div className="flex items-center gap-2">[\s\S]{0,400}Collapse this reply/);

  // Grounded sources disclosure uses desktop-shell: breakpoints and 44px mobile height
  assert.match(feed, /desktop-shell:hidden inline-flex items-center gap-1\.5 min-h-\[44px\]/);
  assert.match(feed, /hidden desktop-shell:flex type-label/);
  assert.match(feed, /citationsExpanded \? 'flex' : 'hidden desktop-shell:flex'/);

  // AutoSyncWorkspace inline export guide Hide button matches 44px mobile / 36px desktop-shell
  const workspace = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.match(
    workspace,
    /aria-label="Hide export guide"\s+className="min-h-\[44px\] desktop-shell:min-h-\[36px\]/,
  );
});
