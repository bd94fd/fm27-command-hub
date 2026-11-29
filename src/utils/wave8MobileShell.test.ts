import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('Wave 8 (R80): mobile shell is tab-free with Club Home tile hub, Menu quick-switcher, and no Club KPIs dropdown', () => {
  const overlays = readSrc('src/components/shell/AppOverlays.tsx');
  const baseline = readSrc('src/components/shell/ClubBaselineStrip.tsx');
  const main = readSrc('src/components/shell/AppMainContent.tsx');
  const header = readSrc('src/components/shell/AppHeader.tsx');
  const home = readSrc('src/components/shell/MobileClubHome.tsx');

  assert.doesNotMatch(overlays, /<MobileBottomNav\b/);
  assert.doesNotMatch(baseline, /Club KPIs/);
  assert.match(baseline, /hidden md:block/);
  assert.match(main, /<MobileClubHome\b/);
  assert.match(main, /onClick=\{onOpenMobileHome\}/);
  assert.match(header, /aria-controls="mobile-more-sheet"/);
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

test('Wave 8 (R82 & R83): Staff/Transfers mobile cards stay compact and mobile Analyst composer stays sticky', () => {
  const staff = readSrc('src/components/StaffDirectory.tsx');
  const advice = readSrc('src/components/recruitment/SquadAdviceView.tsx');
  const composer = readSrc('src/components/analyst/AnalystComposer.tsx');
  const feed = readSrc('src/components/analyst/AnalystChatFeed.tsx');

  assert.match(staff, /sr-only">Dept Role Rating:/);
  assert.match(advice, /sm:hidden flex flex-wrap items-center/);
  assert.match(composer, /sticky bottom-0/);
  assert.match(composer, /Sync options/);
  assert.match(feed, /max-h-\[62dvh\]/);
});
