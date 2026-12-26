import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MOBILE_PRIMARY_SECTION_ORDER,
  MOBILE_SECONDARY_SECTION_ORDER,
  MOBILE_SECTION_DESTINATIONS,
  resolveActiveMobileSectionId,
  stepMobileSection,
} from './mobileSwipeNav';
import { ANALYTICS_DECK_TABS } from './mobileAnalyticsSelectors';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R128 + R185: mobile top bar fits 5 everyday tabs without horizontal scroll and keeps Analyst + admin/diagnostics 1 tap away', () => {
  assert.deepEqual(MOBILE_PRIMARY_SECTION_ORDER, [
    'hub',
    'tactics',
    'matches',
    'squad',
    'transfers',
  ]);
  assert.deepEqual(MOBILE_SECONDARY_SECTION_ORDER, [
    'analyst',
    'league',
    'staff',
    'finances',
    'journey',
  ]);
  assert.equal(MOBILE_SECTION_DESTINATIONS.tactics.tab, 'tactics');

  const header = readSrc('src/components/shell/AppHeader.tsx');
  const home = readSrc('src/components/shell/MobileClubHome.tsx');
  const more = readSrc('src/components/MobileMoreSheet.tsx');

  assert.match(header, /MOBILE_PRIMARY_SECTION_ORDER/);
  assert.match(header, /aria-label="Mobile sections"[\s\S]*?flex flex-wrap gap-1/);
  assert.match(header, /aria-label="Ask AI Analyst"/);
  assert.doesNotMatch(header, /aria-label="Mobile sections"[\s\S]*overflow-x-auto/);

  // Staff, Finances, Journey, and Tactics are 1 tap away from Hub live tiles and Menu
  assert.match(home, /buildTodayAdminTiles/);
  assert.match(more, /MOBILE_SECTION_ORDER\.map/);
  assert.match(more, /tactics:/);

  // Active section mapping + primary swipe boundaries
  assert.equal(resolveActiveMobileSectionId(false, 'matches', 'analyst'), 'matches');
  assert.equal(resolveActiveMobileSectionId(false, 'tactics', 'analyst'), 'tactics');
  assert.equal(resolveActiveMobileSectionId(false, 'sync', 'quality'), 'analyst');
  assert.equal(stepMobileSection('hub', 'next'), 'tactics');
  assert.equal(stepMobileSection('tactics', 'next'), 'matches');
  assert.equal(stepMobileSection('analyst', 'next'), null);
  assert.equal(stepMobileSection('transfers', 'next'), null);
  assert.equal(stepMobileSection('hub', 'prev'), null);
});

test('R128 + R185: AutoSyncWorkspace removes duplicate MobileHubTabs and uses MobileSectionBanner for Analyst, Finances, Journey, and Diagnostics', () => {
  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');

  assert.doesNotMatch(autoSync, /<MobileHubTabs\b/);
  assert.doesNotMatch(autoSync, /from '\.\/analyst\/MobileHubTabs'/);
  assert.match(autoSync, /MobileSectionBanner/);
  assert.match(autoSync, /Club Finances/);
  assert.match(autoSync, /Season Journey/);
  assert.match(autoSync, /CANONICAL_LABELS\.diagnostics/);
});

test('R128 + R185: TacticalWarRoom renders the 3-tab bar directly on mobile and desktop without the Matchday wrapper, drops duplicate Match List in Trends, and toggles Touchline View exclusively', () => {
  const main = readSrc('src/components/shell/AppMainContent.tsx');
  const warRoom = readSrc('src/components/TacticalWarRoom.tsx');
  const matchArchive = readSrc('src/components/MatchLogArchive.tsx');
  const xgChart = readSrc('src/components/charts/MatchXgMomentumChart.tsx');

  assert.doesNotMatch(main, /aria-label="Matchday views"/);
  assert.doesNotMatch(main, /Prep &amp; Set Pieces/);

  // TacticalWarRoom renders Pitch XI, Match Prep, and Set Pieces via MobileSubTabBar (grid3)
  assert.match(warRoom, /<MobileSubTabBar[\s\S]*?ariaLabel="Tactics views"[\s\S]*?layout="grid3"/);
  assert.match(warRoom, /ariaLabel:\s*'Tactics views'/);

  // MatchLogArchive places MobileSubTabBar (grid2) before MobileSummaryBar
  const subTabIdx = matchArchive.indexOf('<MobileSubTabBar');
  const summaryIdx = matchArchive.indexOf('<MobileSummaryBar');
  assert.ok(subTabIdx !== -1 && summaryIdx !== -1 && subTabIdx < summaryIdx);
  assert.match(matchArchive, /layout="grid2"/);
  assert.match(matchArchive, /summaryTitle=/);

  // Touchline View replaces MatchPrepCard rather than stacking both (and stays mounted via CSS while active)
  assert.match(
    warRoom,
    /const showCompanion = hasSquad && companionMode && effectiveSolvedSlots\.length > 0;[\s\S]*?className=\{subTab === 'prep' \? 'space-y-4' : 'hidden'\}[\s\S]*?\{showCompanion && \([\s\S]*?<MatchdayCompanionView[\s\S]*?\{subTab === 'prep' && !showCompanion && children\}/,
  );
  assert.match(
    warRoom,
    /<MatchdayCompanionContainer[\s\S]*?panelProps=\{tacticsTablist\.getPanelProps\('prep'\)\}[\s\S]*?<MatchPrepCard/,
  );

  // Duplicate Match List toggle is hidden inside Matches -> Trends & xG
  assert.match(matchArchive, /<MatchXgMomentumChart[\s\S]*?hideRankedListToggle/);
  assert.match(xgChart, /!hideRankedListToggle && xgMatches\.length >= 2/);
});

test('R128: Squad Analytics trims to 5 non-duplicate slides without xG Trend or single-player Radar', () => {
  const ids = ANALYTICS_DECK_TABS.map((tab) => tab.id);
  assert.equal(ids.length, 5);
  assert.deepEqual(ids, ['pitch', 'finishing', 'pressing', 'age', 'depth']);

  const analyticsView = readSrc('src/components/squad/SquadAnalyticsView.tsx');
  assert.doesNotMatch(analyticsView, /MatchXgMomentumChart/);
  assert.doesNotMatch(analyticsView, /MatchdayXgPulseRibbon/);
  assert.doesNotMatch(analyticsView, /AttributeRadarChart/);
  assert.doesNotMatch(analyticsView, /PercentilePizzaChart/);
});

test('R128: Binary Calibration Lab moves out of Tactics and Governance into Save Diagnostics', () => {
  const blueprint = readSrc('src/components/LastMatchTacticBlueprintCard.tsx');
  const governance = readSrc('src/components/ClubGovernanceBanner.tsx');
  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');
  const main = readSrc('src/components/shell/AppMainContent.tsx');

  assert.doesNotMatch(blueprint, /<Sliders className="h-3\.5 w-3\.5" \/> Inspector/);
  assert.doesNotMatch(governance, /Binary Inspector/);
  assert.match(autoSync, /FM27 Binary Calibration Lab/);
  assert.match(autoSync, /Open Binary Calibration Lab/);
  assert.match(main, /<AutoSyncWorkspace[\s\S]*?onOpenCalibrationLab=\{gatedOpenCalibrationLab\}/);
});
