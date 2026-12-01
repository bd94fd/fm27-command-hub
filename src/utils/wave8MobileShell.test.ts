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
  assert.match(baseline, /hidden md:block/);
  assert.match(main, /<MobileClubHome\b/);
  assert.doesNotMatch(main, /MOBILE_SECTION_TITLES/);
  assert.match(header, /aria-controls="mobile-more-sheet"/);
  assert.match(header, /aria-label="Mobile sections"/);
  assert.match(home, /Ask Analyst/);
  assert.match(home, /Playbook KB/);
  assert.match(home, /Share/);
  assert.match(home, /Data Info/);
});

test('Wave 8 (R81): mobile sub-tabs and filter bars use single-row horizontal scrollable chips', () => {
  const files = [
    'src/components/recruitment/RecruitmentHeader.tsx',
    'src/components/recruitment/SquadAdviceView.tsx',
    'src/components/TacticalWarRoom.tsx',
    'src/components/StaffDirectory.tsx',
    'src/components/squad/SquadListToolbar.tsx',
    'src/components/analyst/MobileHubTabs.tsx',
  ];
  for (const rel of files) {
    assert.match(
      readSrc(rel),
      /flex-nowrap overflow-x-auto/,
      `${rel} must keep single-row horizontal scrollable chips on mobile`
    );
  }
});

test('Wave 8 (R82 & R83) & R92: Staff/Transfers/Matches stay compact on mobile and Analyst composer stays sticky', () => {
  const staff = readSrc('src/components/StaffDirectory.tsx');
  const staffPlan = readSrc('src/components/staff/StaffActionPlanPanel.tsx');
  const matches = readSrc('src/components/MatchLogArchive.tsx');
  const advice = readSrc('src/components/recruitment/SquadAdviceView.tsx');
  const composer = readSrc('src/components/analyst/AnalystComposer.tsx');
  const feed = readSrc('src/components/analyst/AnalystChatFeed.tsx');

  assert.match(staff, /sr-only">Dept Role Rating:/);
  assert.match(staffPlan, /window\.innerWidth >= 768/);
  assert.match(matches, /grid-cols-3 gap-1\.5 sm:gap-2/);
  assert.match(advice, /sm:hidden flex flex-wrap items-center/);
  assert.match(composer, /sticky bottom-0/);
  assert.match(composer, /Sync options/);
  assert.match(feed, /max-h-\[62dvh\]/);
});

test('Wave 19 (R118): mobile header auto-hides on scroll, top & inner tab strips auto-centre, and two-level swipe is wired', () => {
  const header = readSrc('src/components/shell/AppHeader.tsx');
  const app = readSrc('src/App.tsx');
  const main = readSrc('src/components/shell/AppMainContent.tsx');
  const squad = readSrc('src/components/SquadAnalyticsTable.tsx');
  const tactics = readSrc('src/components/TacticalWarRoom.tsx');
  const transfers = readSrc('src/components/RecruitmentWorkspace.tsx');
  const matches = readSrc('src/components/MatchLogArchive.tsx');
  const staff = readSrc('src/components/StaffDirectory.tsx');

  assert.match(header, /MOBILE_SECTION_ORDER/);
  assert.match(header, /useAutoCenterActiveChip/);
  assert.match(header, /data-mobile-header-hidden/);
  assert.match(header, /mobile-strip-fade/);
  assert.match(app, /useAutoHideMobileHeader/);
  assert.match(app, /useMobilePageSwipe/);
  assert.match(main, /animate-swipe-in-right/);
  assert.match(squad, /useInnerTabSwipe/);
  assert.match(tactics, /useInnerTabSwipe/);
  assert.match(transfers, /useInnerTabSwipe/);
  assert.match(matches, /useInnerTabSwipe/);
  assert.match(staff, /useInnerTabSwipe/);
});

test('Wave 19 (R119): MobileMoreSheet uses tidy 3x3 quick-jump grid + collapsible storage/privacy and SquadListToolbar hides table-only presets in mobile cards mode', () => {
  const more = readSrc('src/components/MobileMoreSheet.tsx');
  const squadToolbar = readSrc('src/components/squad/SquadListToolbar.tsx');
  const staff = readSrc('src/components/StaffDirectory.tsx');

  assert.match(more, /grid grid-cols-3 gap-1\.5/);
  assert.match(more, /MOBILE_SECTION_ORDER\.map/);
  assert.match(more, /Storage &amp; Privacy/);
  assert.match(more, /aria-expanded=\{storageDetailsOpen\}/);
  assert.match(squadToolbar, /displayMode === 'cards' \? 'hidden sm:flex' : 'flex'/);
  assert.match(squadToolbar, /useAutoCenterActiveChip/);
  assert.match(staff, /mobile-strip-fade sm:flex-wrap/);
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
