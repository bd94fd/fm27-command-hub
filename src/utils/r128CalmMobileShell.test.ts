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

test('R128: mobile top bar fits 5 everyday tabs without horizontal scroll and keeps admin/diagnostics 1 tap away', () => {
  assert.deepEqual(MOBILE_PRIMARY_SECTION_ORDER, [
    'home',
    'analyst',
    'matchday',
    'squad',
    'transfers',
  ]);
  assert.deepEqual(MOBILE_SECONDARY_SECTION_ORDER, [
    'staff',
    'finances',
    'journey',
    'diagnostics',
  ]);
  assert.equal(MOBILE_SECTION_DESTINATIONS.diagnostics.hubPanel, 'quality');

  const header = readSrc('src/components/shell/AppHeader.tsx');
  const home = readSrc('src/components/shell/MobileClubHome.tsx');
  const more = readSrc('src/components/MobileMoreSheet.tsx');

  assert.match(header, /MOBILE_PRIMARY_SECTION_ORDER/);
  assert.match(header, /grid grid-cols-5/);
  assert.doesNotMatch(header, /aria-label="Mobile sections"[\s\S]*overflow-x-auto/);

  // Staff, Finances, Journey, and Save Diagnostics are 1 tap away from Home and Menu
  assert.match(home, /onOpenSection\('staff'\)/);
  assert.match(home, /onOpenSection\('sync', 'finances'\)/);
  assert.match(home, /onOpenSection\('sync', 'journey'\)/);
  assert.match(home, /onOpenSection\('sync', 'quality'\)/);
  assert.match(more, /MOBILE_SECTION_ORDER\.map/);
  assert.match(more, /diagnostics:/);

  // Active section mapping + primary swipe boundaries
  assert.equal(resolveActiveMobileSectionId(false, 'matches', 'analyst'), 'matchday');
  assert.equal(resolveActiveMobileSectionId(false, 'tactics', 'analyst'), 'matchday');
  assert.equal(resolveActiveMobileSectionId(false, 'sync', 'quality'), 'diagnostics');
  assert.equal(stepMobileSection('analyst', 'next'), 'matchday');
  assert.equal(stepMobileSection('transfers', 'next'), null);
  assert.equal(stepMobileSection('diagnostics', 'prev'), null);
});

test('R128: AutoSyncWorkspace removes duplicate MobileHubTabs and hides Analyst header on Finances, Journey, and Save Diagnostics', () => {
  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');

  assert.doesNotMatch(autoSync, /<MobileHubTabs\b/);
  assert.doesNotMatch(autoSync, /from '\.\/analyst\/MobileHubTabs'/);
  assert.match(autoSync, /mobileHubView === 'chat' \? 'flex' : 'hidden md:flex'/);
  assert.match(autoSync, /Club Finances/);
  assert.match(autoSync, /Season Journey/);
  assert.match(autoSync, /Save Diagnostics/);
});

test('R128: Matchday merges Matches and Tactics into 3 mobile sub-tabs, drops duplicate Match List in Trends, and toggles Touchline View exclusively', () => {
  const main = readSrc('src/components/shell/AppMainContent.tsx');
  const warRoom = readSrc('src/components/TacticalWarRoom.tsx');
  const matchArchive = readSrc('src/components/MatchLogArchive.tsx');
  const xgChart = readSrc('src/components/charts/MatchXgMomentumChart.tsx');

  assert.match(main, /aria-label="Matchday views"/);
  assert.match(main, /Prep &amp; Set Pieces/);

  // Desktop 4-tab bar hidden on mobile so Matchday has zero duplicate sub-tabs
  assert.match(warRoom, /hidden md:grid md:grid-cols-4/);

  // Touchline View replaces MatchPrepCard rather than stacking both
  assert.match(
    warRoom,
    /hasSquad && companionMode && effectiveSolvedSlots\.length > 0 \? \(\s*<MatchdayCompanionView[\s\S]*?\) : \(\s*<MatchPrepCard/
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
  assert.match(main, /<AutoSyncWorkspace[\s\S]*?onOpenCalibrationLab=\{onOpenCalibrationLab\}/);
});
