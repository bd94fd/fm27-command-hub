import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('Wave 8 (R80) & R92: mobile shell has slim 1-tap header section bar, Club Home tile hub, Menu quick-switcher, and no bottom tab bar or redundant Home back-bar', () => {
  const overlays = readSrc('src/components/shell/AppOverlays.tsx');
  const baseline = readSrc('src/components/shell/ClubBaselineStrip.tsx');
  const main = readSrc('src/components/shell/AppMainContent.tsx');
  const header = readSrc('src/components/shell/AppHeader.tsx');
  const home = readSrc('src/components/shell/MobileClubHome.tsx');

  assert.doesNotMatch(overlays, /<MobileBottomNav\b/);
  assert.doesNotMatch(baseline, /Club KPIs/);
  assert.match(baseline, /hidden desktop-shell:block/);
  assert.match(main, /<MobileClubHome\b/);
  assert.doesNotMatch(main, /MOBILE_SECTION_TITLES/);
  assert.match(header, /controlsId="mobile-more-sheet"/);
  assert.match(header, /aria-label="Mobile sections"/);
  assert.match(home, /Ask Analyst/);
  assert.match(home, /FM27 Playbook/);
  assert.match(home, /Share &amp; Export/);
  assert.match(home, /buildTodayAdminTiles/);
});

test('Wave 8 (R81), R131 & R135: mobile sub-tabs and filter bars use single-row horizontal scrollable chips', () => {
  const scrollableFiles = [
    'src/components/mobile/MobileSubTabBar.tsx',
    'src/components/CompactListToolbar.tsx',
    'src/components/squad/SquadListToolbar.tsx',
  ];
  for (const rel of scrollableFiles) {
    assert.match(
      readSrc(rel),
      /flex-nowrap overflow-x-auto/,
      `${rel} must keep single-row horizontal scrollable chips on mobile`,
    );
  }
  assert.match(readSrc('src/components/recruitment/RecruitmentHeader.tsx'), /MobileSubTabBar/);
  assert.match(readSrc('src/components/StaffDirectory.tsx'), /MobileSubTabBar/);
  assert.match(
    readSrc('src/components/recruitment/SquadAdviceView.tsx'),
    /CompactListToolbar/,
    'SquadAdviceView must reuse CompactListToolbar for single-row scrollable chips',
  );
});

test('Wave 8 (R82 & R83) & R92: Staff/Transfers/Matches stay compact on mobile and Analyst composer stays sticky', () => {
  const staff = readSrc('src/components/StaffDirectory.tsx');
  const staffPlan = readSrc('src/components/staff/StaffActionPlanPanel.tsx');
  const matches = readSrc('src/components/MatchLogArchive.tsx');
  const advice = readSrc('src/components/recruitment/SquadAdviceView.tsx');
  const composer = readSrc('src/components/analyst/AnalystComposer.tsx');
  const feed = readSrc('src/components/analyst/AnalystChatFeed.tsx');

  assert.match(staff, /sr-only">Dept Role Rating:/);
  assert.match(staffPlan, /useState\(false\)/);
  assert.match(matches, /grid-cols-3 gap-1\.5 sm:gap-2/);
  assert.match(advice, /useIsMobileViewport\('compact'\)/);
  assert.match(advice, /flex flex-wrap items-center/);
  assert.match(composer, /sticky bottom-0/);
  assert.match(composer, /Sync options/);
  assert.match(feed, /max-h-\[62dvh\]/);
});

test('Wave 19 (R118), Wave 22 (R128) & R185: mobile header uses 5-tab non-scrolling strip with auto-hide on scroll, and two-level swipe is wired', () => {
  const header = readSrc('src/components/shell/AppHeader.tsx');
  const app = readSrc('src/CommandHubApp.tsx');
  const main = readSrc('src/components/shell/AppMainContent.tsx');
  const squad = readSrc('src/components/SquadAnalyticsTable.tsx');
  const tactics = readSrc('src/components/TacticalWarRoom.tsx');
  const transfers = readSrc('src/components/RecruitmentWorkspace.tsx');
  const matches = readSrc('src/components/MatchLogArchive.tsx');
  const staff = readSrc('src/components/StaffDirectory.tsx');

  assert.match(header, /MOBILE_PRIMARY_SECTION_ORDER/);
  assert.match(header, /aria-label="Mobile sections"[\s\S]*?flex flex-wrap gap-1/);
  assert.match(header, /data-mobile-header-hidden/);
  assert.match(app, /useAutoHideMobileHeader/);
  assert.match(app, /useMobilePageSwipe/);
  assert.match(main, /animate-swipe-in-right/);
  assert.match(squad, /useInnerTabSwipe/);
  assert.match(tactics, /useInnerTabSwipe/);
  assert.match(transfers, /useInnerTabSwipe/);
  assert.match(matches, /useInnerTabSwipe/);
  assert.match(staff, /useInnerTabSwipe/);
});

test('Wave 19 (R119) & R135: MobileMoreSheet uses tidy 3x3 quick-jump grid + collapsible storage/privacy and SquadListToolbar hides table-only presets in mobile cards mode', () => {
  const more = readSrc('src/components/MobileMoreSheet.tsx');
  const squadToolbar = readSrc('src/components/squad/SquadListToolbar.tsx');
  const staff = readSrc('src/components/StaffDirectory.tsx');
  const subTabBar = readSrc('src/components/mobile/MobileSubTabBar.tsx');

  assert.match(
    more,
    /grid grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,5\.5rem\),1fr\)\)\] gap-1\.5/,
  );
  assert.match(more, /MOBILE_SECTION_ORDER\.map/);
  assert.match(more, /Storage &amp; Privacy/);
  assert.match(more, /aria-expanded=\{storageDetailsOpen\}/);
  assert.match(squadToolbar, /displayMode === 'cards' \? 'hidden sm:flex' : 'flex'/);
  assert.match(squadToolbar, /useAutoCenterActiveChip/);
  assert.match(staff, /MobileSubTabBar/);
  assert.match(subTabBar, /mobile-strip-fade sm:flex-wrap/);
});

test('Wave 19 (R120): PlayerDetailModal and StaffDetailModal expose in-place Prev/Picker/Next switching without resetting active player tab', () => {
  const playerModal = readSrc('src/components/PlayerDetailModal.tsx');
  const staffModal = readSrc('src/components/StaffDetailModal.tsx');
  const overlays = readSrc('src/components/shell/AppOverlays.tsx');

  assert.match(playerModal, /DetailEntitySwitcherBar/);
  assert.match(playerModal, /shouldResetDetailTabOnPlayerChange/);
  assert.match(staffModal, /DetailEntitySwitcherBar/);
  assert.match(overlays, /onSelectPlayer=\{onSetSelectedPlayer\}/);
  assert.match(overlays, /onSelectStaff=\{onSetSelectedStaff\}/);
});

test('Wave 20 (R124) & Wave 24 (R135): Content-First mobile layout puts MobileSubTabBar first and tucks KPI grids & banners into MobileSummaryBar', () => {
  const recruitmentHeader = readSrc('src/components/recruitment/RecruitmentHeader.tsx');
  const matchArchive = readSrc('src/components/MatchLogArchive.tsx');
  const staff = readSrc('src/components/StaffDirectory.tsx');
  const squad = readSrc('src/components/SquadAnalyticsTable.tsx');
  const tactics = readSrc('src/components/TacticalWarRoom.tsx');

  // Transfers: MobileSubTabBar first (order-1 desktop-shell:order-2), KPIs + strategy tucked into MobileSummaryBar
  assert.match(recruitmentHeader, /<MobileSubTabBar[\s\S]*?order-1 desktop-shell:order-2/);
  assert.match(recruitmentHeader, /<MobileSummaryBar[\s\S]*?expanded=\{showMobileStrategy\}/);

  // Matches: 1-line MobileSummaryBar tucks scope cards + 4-card KPI strip
  assert.match(matchArchive, /<MobileSummaryBar[\s\S]*?expanded=\{showMobileSummary\}/);

  // Staff: MobileSubTabBar sits in the header strip ahead of MobileSummaryBar (R321)
  assert.match(staff, /<MobileSubTabBar[\s\S]*?idPrefix="staff-views"/);
  assert.ok(
    staff.indexOf('<MobileSubTabBar') < staff.indexOf('<MobileSummaryBar'),
    'Staff MobileSubTabBar must render before MobileSummaryBar',
  );
  assert.match(staff, /<MobileSummaryBar[\s\S]*?expanded=\{showMobileSummary\}/);

  // Squad: redundant mobile title row hidden below sm so sub-tabs start at the top
  assert.match(squad, /hidden sm:flex items-center justify-between sm:justify-start/);

  // Tactics: Active Suspensions collapses into a 1-line mobile alert above the pitch
  assert.match(tactics, /aria-expanded=\{showMobileSuspensions\}/);
});
