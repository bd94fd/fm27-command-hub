import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClubBaselineStrip } from '../components/shell/ClubBaselineStrip.tsx';
import type { AppOverlaysProps } from '../components/shell/AppOverlays.tsx';
import {
  buildCommandPaletteNavItems,
  type CommandTabId,
} from '../components/CommandPaletteModal.tsx';
import { isAnyOverlayOpen, useOverlayState } from '../hooks/useOverlayState.ts';
import { computeCompetitiveSummary } from './competitiveSummary.ts';
import type { HubPanel, TacticsPanel } from './navigationUrl.ts';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R241: ClubBaselineStrip omits Data & Save button when onOpenDataAndSave is undefined and renders it when defined', () => {
  const baseProps = {
    hydrated: null,
    hasSave: true,
    saveDate: '14/03/2027',
    nextFixture: 'vs Liverpool (H)',
    wageSpend: '£142K/wk',
    summary: computeCompetitiveSummary([]),
    leagueStandingSub: '1st · Premier League · 68 pts',
    hasManualMatches: false,
  };

  for (const tab of ['sync', 'squad', 'tactics', 'recruitment', 'matches', 'staff'] as const) {
    const htmlWithoutHandler = renderToStaticMarkup(
      React.createElement(ClubBaselineStrip, {
        ...baseProps,
        activeTab: tab,
        onOpenDataAndSave: undefined,
      }),
    );
    assert.match(htmlWithoutHandler, /aria-label="Club context"/);
    assert.match(htmlWithoutHandler, /Save Date:/);
    assert.match(htmlWithoutHandler, /Wages:/);
    assert.doesNotMatch(
      htmlWithoutHandler,
      /Data &amp; Save/,
      `tab ${tab} must not render Data & Save when onOpenDataAndSave is undefined`,
    );
    assert.doesNotMatch(
      htmlWithoutHandler,
      /<button\b/,
      `tab ${tab} must not render an interactive button when onOpenDataAndSave is undefined`,
    );

    const htmlWithHandler = renderToStaticMarkup(
      React.createElement(ClubBaselineStrip, {
        ...baseProps,
        activeTab: tab,
        hubPanel: tab === 'sync' ? 'quality' : 'analyst',
        onOpenDataAndSave: () => {},
      }),
    );
    assert.match(htmlWithHandler, />Data &amp; Save</);
    if (tab === 'sync') {
      assert.match(htmlWithHandler, /aria-current="page"/);
    }
  }

  const mainContentSrc = readSrc('src/components/shell/AppMainContent.tsx');
  assert.match(
    mainContentSrc,
    /const handleOpenDataAndSave = useCallback\(\s*\(\) => onOpenMobileSection\('sync', 'quality'\),\s*\[onOpenMobileSection\],\s*\)/,
  );
  assert.match(
    mainContentSrc,
    /onOpenDataAndSave=\{\s*developerDiagnosticsEnabled\s*\?\s*handleOpenDataAndSave\s*:\s*undefined/,
  );
});

test('R241: CommandPaletteModal forwards Hub sub-panel targets for nav-finances, nav-journey, and nav-sync and AppOverlays preserves panel parameter', () => {
  const calls: Array<{ tab: CommandTabId; panel?: HubPanel | TacticsPanel }> = [];
  let closedCount = 0;

  // Compile-time guard that AppOverlaysProps.onSelectTab accepts optional panel.
  const verifyOverlaysCallback: AppOverlaysProps['onSelectTab'] = (tab, panel) => {
    calls.push({ tab, panel });
  };

  const navItems = buildCommandPaletteNavItems({
    playersCount: 25,
    staffCount: 8,
    scoutTargetsCount: 3,
    onSelectTab: verifyOverlaysCallback,
    onOpenKnowledgeBase: () => {},
    onClose: () => {
      closedCount += 1;
    },
  });

  const financesItem = navItems.find((item) => item.id === 'nav-finances');
  const journeyItem = navItems.find((item) => item.id === 'nav-journey');
  const syncItem = navItems.find((item) => item.id === 'nav-sync');

  assert.ok(financesItem, 'Expected nav-finances command palette item');
  assert.ok(journeyItem, 'Expected nav-journey command palette item');
  assert.ok(syncItem, 'Expected nav-sync command palette item');

  financesItem.onSelect();
  journeyItem.onSelect();
  syncItem.onSelect();

  assert.deepEqual(calls, [
    { tab: 'sync', panel: 'finances' },
    { tab: 'sync', panel: 'journey' },
    { tab: 'sync', panel: 'analyst' },
  ]);
  assert.equal(closedCount, 3);

  const overlaysSrc = readSrc('src/components/shell/AppOverlays.tsx');
  assert.match(
    overlaysSrc,
    /onSelectTab:\s*\(tab:\s*ActiveTab,\s*panel\?:\s*HubPanel\s*\|\s*TacticsPanel\)\s*=>\s*void/,
  );
  assert.match(overlaysSrc, /onSelectTab=\{onSelectTab\}/);
});

test('R241: useOverlayState includes showShareModal in anyOverlayOpen so mobile swipe and auto-hide header lock behind ShareReportModal', () => {
  const allClosed = {
    showMoreSheet: false,
    showShareModal: false,
    showCommandPalette: false,
    showKnowledgeBase: false,
    calibrationLabOpen: false,
    hasSelectedPlayer: false,
    hasSelectedStaff: false,
  };

  assert.equal(isAnyOverlayOpen(allClosed), false);
  assert.equal(isAnyOverlayOpen({ ...allClosed, showShareModal: true }), true);
  assert.equal(isAnyOverlayOpen({ ...allClosed, showMoreSheet: true }), true);
  assert.equal(isAnyOverlayOpen({ ...allClosed, showCommandPalette: true }), true);
  assert.equal(isAnyOverlayOpen({ ...allClosed, showKnowledgeBase: true }), true);
  assert.equal(isAnyOverlayOpen({ ...allClosed, calibrationLabOpen: true }), true);
  assert.equal(isAnyOverlayOpen({ ...allClosed, hasSelectedPlayer: true }), true);
  assert.equal(isAnyOverlayOpen({ ...allClosed, hasSelectedStaff: true }), true);

  let initialOverlayOpen: boolean | null = null;
  function Probe() {
    const state = useOverlayState();
    initialOverlayOpen = state.anyOverlayOpen;
    return null;
  }
  renderToStaticMarkup(React.createElement(Probe));
  assert.equal(initialOverlayOpen, false);

  const overlayHookSrc = readSrc('src/hooks/useOverlayState.ts');
  assert.match(overlayHookSrc, /isAnyOverlayOpen\(\{[\s\S]*showShareModal[\s\S]*\}\)/);

  const appSrc = readSrc('src/CommandHubApp.tsx');
  assert.match(appSrc, /useAutoHideMobileHeader\(\{[\s\S]*isOverlayOpen:\s*anyOverlayOpen/);
  assert.match(appSrc, /useMobilePageSwipe\(\{[\s\S]*enabled:\s*!anyOverlayOpen/);
});
