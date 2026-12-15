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
      confirmResetPending: false,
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
    })
  );
}

test('R180: desktop AppHeader keeps Restore visible when hasData is false and alongside Backup when hasData is true', () => {
  const emptyHtml = renderHeader(false);
  assert.match(emptyHtml, /Restore previous campaign from a JSON backup file/);
  assert.match(emptyHtml, />Restore</);
  assert.doesNotMatch(emptyHtml, /Export campaign snapshot as JSON backup/);

  const loadedHtml = renderHeader(true);
  assert.match(loadedHtml, /Export campaign snapshot as JSON backup/);
  assert.match(loadedHtml, />Backup</);
  assert.match(loadedHtml, /Restore previous campaign from a JSON backup file/);
  assert.match(loadedHtml, />Restore</);
  assert.ok(
    loadedHtml.indexOf('Export campaign snapshot as JSON backup') <
      loadedHtml.indexOf('Restore previous campaign from a JSON backup file'),
    'Restore should appear alongside Backup in the desktop action cluster'
  );
});

test('R180: ClubBaselineStrip renders full 4-column strip on Hub & Analyst and slim single-row bar with Save details toggle on secondary tabs', () => {
  const baseProps = {
    hydrated: null,
    hasSave: true,
    saveDate: '14/03/2027',
    nextFixture: 'vs Liverpool (H)',
    managerName: 'Mikel Arteta',
    balance: '£84.50M',
    wageSpend: '£142K/wk',
    squadSize: 25,
    playerBasicWeekly: 142000,
    summary: computeCompetitiveSummary([]),
    leagueStandingSub: '1st · Premier League · 68 pts',
    hasManualMatches: false,
    manualMatchCount: 0,
    isRestoredFromMemory: true,
    showMobileDetails: false,
    liveGovernance: null,
    onToggleMobileDetails: () => {},
    onAskAnalystPrompt: () => {},
    onOpenCalibrationLab: () => {},
  };

  const hubHtml = renderToStaticMarkup(
    React.createElement(ClubBaselineStrip, { ...baseProps, activeTab: 'sync' })
  );
  assert.match(hubHtml, /Player Wage Bill &amp; Wage Compliance/);
  assert.match(hubHtml, /Live save data · FM27 Patch 27\.1\.0/);
  assert.doesNotMatch(hubHtml, /aria-controls="compact-save-details-panel"/);

  for (const tab of ['squad', 'tactics', 'recruitment', 'matches', 'staff'] as const) {
    const tabHtml = renderToStaticMarkup(
      React.createElement(ClubBaselineStrip, { ...baseProps, activeTab: tab })
    );
    assert.match(tabHtml, /aria-label="Club baseline summary"/);
    assert.match(tabHtml, /aria-expanded="false"/);
    assert.match(tabHtml, /aria-controls="compact-save-details-panel"/);
    assert.match(tabHtml, />Save details</);
    assert.doesNotMatch(
      tabHtml,
      /Player Wage Bill &amp; Wage Compliance/,
      `secondary tab ${tab} should not render the full 4-column KPI strip by default`
    );
  }
});

test('R180: user-facing copy replaces internal decoder and QA jargon across shell, proof, governance, sync, and reset flows', () => {
  const clearAll = readSrc('src/hooks/useClearAllData.ts');
  const baseline = readSrc('src/components/shell/ClubBaselineStrip.tsx');
  const proofCard = readSrc('src/components/LiveFmSaveProofCard.tsx');
  const governance = readSrc('src/components/ClubGovernanceBanner.tsx');
  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');

  assert.doesNotMatch(clearAll, /ready to test fresh/);
  assert.match(clearAll, /All saved data and cached snapshots cleared\./);

  assert.doesNotMatch(baseline, /Zero Mock Baseline/);
  assert.doesNotMatch(baseline, /Decoded locally via fmsave/);
  assert.match(baseline, /Live save data · FM27 Patch 27\.1\.0/);

  assert.doesNotMatch(proofCard, /UID-first hydration/);
  assert.doesNotMatch(proofCard, /Decode Timings/);
  assert.doesNotMatch(proofCard, /No players extracted for club UID/);
  assert.doesNotMatch(proofCard, /Raw decoded output from local fmsave/);
  assert.match(proofCard, /departed player/);
  assert.match(proofCard, /Load timings/);
  assert.match(proofCard, /No squad players found for this club\./);
  assert.match(proofCard, /Decoded save data \(loaded locally in your browser/);

  assert.doesNotMatch(governance, /Strict auto-extract mode/);
  assert.match(governance, /Not available in this save file/);

  assert.doesNotMatch(autoSync, /Pre-Flight Payload Check/);
  assert.doesNotMatch(autoSync, /Core Fields Failed Extraction/);
  assert.match(autoSync, /Save Data Check:/);
  assert.match(autoSync, /Some club details could not be read/);
});
