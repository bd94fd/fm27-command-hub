import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R129: SquadCardsList, MatchLogCard, and ShortlistView use balanced unboxed mobile scan strips without nested mobile mini-KPI grids', () => {
  const squadCards = readSrc('src/components/squad/SquadCardsList.tsx');
  const matchCard = readSrc('src/components/MatchLogCard.tsx');
  const shortlist = readSrc('src/components/recruitment/ShortlistView.tsx');
  const playerModal = readSrc('src/components/PlayerDetailModal.tsx');

  // Mobile cards keep desktop 4-col / 2-col grids behind hidden sm:grid or hidden desktop-shell:grid
  assert.match(squadCards, /hidden sm:grid sm:grid-cols-4/);
  assert.match(squadCards, /<MobilePlayerCard/);
  assert.match(matchCard, /hidden desktop-shell:grid desktop-shell:grid-cols-4/);
  assert.match(matchCard, /desktop-shell:hidden flex flex-wrap items-center justify-between/);
  assert.match(shortlist, /hidden desktop-shell:grid desktop-shell:grid-cols-2/);
  assert.match(shortlist, /hidden sm:grid sm:grid-cols-4/);
  assert.match(shortlist, /desktop-shell:hidden flex flex-wrap items-center/);

  // Player Detail keeps mobile player heading visible and uses compact switcher bar without duplicating name
  assert.match(playerModal, /<DetailEntitySwitcherBar \{\.\.\.switcherProps\} compact \/>/);
  assert.match(playerModal, /className="text-white leading-tight break-words"/);
  assert.doesNotMatch(playerModal, /sr-only sm:not-sr-only/);
});

test('R129: Squad toolbar collapses into 2 slim rows, Manage Load has right-edge breathing room, and Show More uses real remaining count', () => {
  const toolbar = readSrc('src/components/squad/SquadListToolbar.tsx');
  const table = readSrc('src/components/squad/SquadDataTable.tsx');
  const footer = readSrc('src/components/squad/SquadListFooter.tsx');
  const summaryStrip = readSrc('src/components/squad/SquadSummaryStrip.tsx');

  assert.match(toolbar, /aria-label="Filter squad unit"/);
  assert.match(toolbar, /placeholder="Search player, pos, role…"/);
  assert.match(table, /last:pr-5/);
  assert.match(summaryStrip, /flex-col items-start gap-1\.5 sm:flex-row sm:items-center/);

  // Real remaining count instead of hardcoded Show 35 More
  assert.doesNotMatch(footer, /Show 35 More/);
  assert.match(footer, /const remaining = filteredRows\.length - visibleRows\.length/);
  assert.match(footer, /Show \{nextStep\} More/);
});

test('R129: Play vs Instructions and Mentoring Group Optimiser stack titles full-width above action buttons on mobile', () => {
  const playCard = readSrc('src/components/PlayVsInstructionsCard.tsx');
  const mentoringCard = readSrc('src/components/MentoringOptimizerCard.tsx');

  assert.match(playCard, /flex flex-col sm:flex-row sm:items-start sm:justify-between/);
  assert.match(mentoringCard, /flex flex-col sm:flex-row sm:items-start sm:justify-between/);
});

test('R129: Transfers, Staff, and Matches auto-collapse expanded Summary drawers on sub-tab switch', () => {
  const transfersHeader = readSrc('src/components/recruitment/RecruitmentHeader.tsx');
  const staff = readSrc('src/components/StaffDirectory.tsx');
  const matches = readSrc('src/components/MatchLogArchive.tsx');

  assert.match(
    transfersHeader,
    /useEffect\(\(\) => \{\s*setShowMobileStrategy\(false\);\s*\}, \[view\]\)/,
  );
  assert.match(
    staff,
    /useEffect\(\(\) => \{\s*setShowMobileSummary\(false\);\s*\}, \[activeView\]\)/,
  );
  assert.match(
    matches,
    /useEffect\(\(\) => \{\s*setShowMobileSummary\(false\);\s*\}, \[mobileSection\]\)/,
  );
});

test('R129: fixes Home Wage Bill wrap, Shortlist filter pills, Compare Player B wage clipping, Season Recap Clean Sheets, and 3-Tier Depth surname clipping', () => {
  const home = readSrc('src/components/shell/MobileClubHome.tsx');
  const shortlist = readSrc('src/components/recruitment/ShortlistView.tsx');
  const compareView = readSrc('src/components/squad/SquadCompareView.tsx');
  const h2hPanel = readSrc('src/components/HeadToHeadPanel.tsx');
  const seasonRecap = readSrc('src/components/SeasonRecapAwardsCard.tsx');
  const depthCard = readSrc('src/components/squad/SquadDepthVerdictCard.tsx');

  // Home Wage Bill splits parenthetical delta onto a nowrap line
  assert.match(home, /raw\.indexOf\(' \('\)/);
  assert.match(home, /whitespace-nowrap truncate/);

  // Shortlist tier pills stay single-row scrollable on phones via CompactListToolbar
  assert.match(shortlist, /CompactListToolbar/);
  assert.match(
    readSrc('src/components/CompactListToolbar.tsx'),
    /flex flex-nowrap overflow-x-auto no-scrollbar mobile-strip-fade sm:flex-wrap/,
  );

  // Compare shows unclipped Player A & B wages below selects & in H2H panel
  assert.match(compareView, /formatWeeklyWage\(wagePw(?:,\s*currencySymbol)?\)/);
  assert.match(compareView, /resolveComparisonWagePw\(entry\)/);
  assert.match(h2hPanel, /model\.right\.wageLabel/);

  // Season Recap uses fluid auto-fit mobile grid (2x2 at 100%, 1-col at 200% zoom) + full Clean Sheets label (never Clean Sh.)
  assert.match(
    seasonRecap,
    /grid grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,7\.5rem\),1fr\)\)\] sm:grid-cols-4/,
  );
  assert.match(seasonRecap, />\s*Clean Sheets\s*</);
  assert.doesNotMatch(seasonRecap, />\s*Clean Sh\.\s*</);

  // 3-Tier Depth uses 1-col full-width rows on mobile so surnames never clip
  assert.match(depthCard, /grid grid-cols-1 sm:grid-cols-3/);
});
