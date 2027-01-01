import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isPrimaryMobileSectionId,
  MOBILE_PRIMARY_SECTION_ORDER,
  MOBILE_SECONDARY_SECTION_ORDER,
  MOBILE_SECTION_DESTINATIONS,
  MOBILE_SECTION_ORDER,
  resolveActiveMobileSectionId,
  stepMobileSection,
} from './mobileSwipeNav';
import { parseNavigationParams, TACTICS_PANELS } from './navigationUrl';
import { coerceSquadViewMode, SQUAD_VIEW_MODES } from '../components/squad/squadTableConfig';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R135 + R185: 5-tab primary mobile nav promotes Tactics, keeps Analyst in secondary/header, and uses canonical Hub label', () => {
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
  assert.equal(MOBILE_SECTION_DESTINATIONS.hub.label, 'Hub');
  assert.equal(MOBILE_SECTION_DESTINATIONS.tactics.label, 'Tactics');
  assert.equal(MOBILE_SECTION_DESTINATIONS.matches.label, 'Matches');
  assert.equal(MOBILE_SECTION_ORDER.length, 10);
  assert.equal(isPrimaryMobileSectionId('hub'), true);
  assert.equal(isPrimaryMobileSectionId('tactics'), true);
  assert.equal(isPrimaryMobileSectionId('analyst'), false);

  assert.equal(stepMobileSection('hub', 'prev'), null);
  assert.equal(stepMobileSection('hub', 'next'), 'tactics');
  assert.equal(stepMobileSection('tactics', 'prev'), 'hub');
  assert.equal(stepMobileSection('tactics', 'next'), 'matches');
  assert.equal(stepMobileSection('matches', 'prev'), 'tactics');
  assert.equal(stepMobileSection('matches', 'next'), 'squad');
  assert.equal(stepMobileSection('squad', 'next'), 'transfers');
  assert.equal(stepMobileSection('transfers', 'next'), null);

  for (const secondaryId of MOBILE_SECONDARY_SECTION_ORDER) {
    assert.equal(stepMobileSection(secondaryId, 'next'), null);
    assert.equal(stepMobileSection(secondaryId, 'prev'), null);
  }

  assert.equal(resolveActiveMobileSectionId(false, 'sync', 'analyst'), 'analyst');
  assert.equal(resolveActiveMobileSectionId(false, 'tactics', 'analyst'), 'tactics');
  assert.equal(resolveActiveMobileSectionId(false, 'matches', 'analyst'), 'matches');
});

test('R135: SquadViewMode includes training and Tactics panels omit playbook', () => {
  assert.deepEqual(SQUAD_VIEW_MODES, [
    'table',
    'analytics',
    'compare',
    'training',
    'progression',
    'medical',
  ]);
  assert.equal(coerceSquadViewMode('training'), 'training');
  assert.equal(coerceSquadViewMode('invalid-mode'), 'table');
  assert.equal(coerceSquadViewMode(null), 'table');

  assert.deepEqual(TACTICS_PANELS, ['pitch', 'prep', 'setpieces']);
  assert.deepEqual(parseNavigationParams('?tab=setpieces'), {
    tab: 'tactics',
    panel: 'setpieces',
  });
});

test('R135: shared mobile primitives enforce unified emerald tabs, Lucide summary chevrons, and section banners', () => {
  const subTabBar = readSrc('src/components/mobile/MobileSubTabBar.tsx');
  const summaryBar = readSrc('src/components/mobile/MobileSummaryBar.tsx');
  const sectionBanner = readSrc('src/components/mobile/MobileSectionBanner.tsx');

  assert.match(subTabBar, /export function MobileSubTabBar/);
  assert.match(subTabBar, /role="tablist"/);
  assert.match(subTabBar, /aria-selected=/);
  assert.match(subTabBar, /min-h-\[44px\]/);
  assert.match(subTabBar, /bg-emerald-500\/20/);
  assert.match(subTabBar, /useAutoCenterActiveChip/);

  assert.match(summaryBar, /export function MobileSummaryBar/);
  assert.match(summaryBar, /<DisclosureButton[\s\S]*?expanded=\{expanded\}/);
  assert.match(summaryBar, /ChevronDown/);
  assert.match(summaryBar, /ChevronUp/);
  assert.doesNotMatch(summaryBar, /[▼▲]/);
  assert.match(summaryBar, /min-h-\[44px\]/);

  assert.match(sectionBanner, /export function MobileSectionBanner/);
  assert.match(sectionBanner, /desktop-shell:hidden/);
  assert.match(sectionBanner, /ArrowLeft/);
  assert.match(sectionBanner, /min-h-\[44px\]/);
});

test('R135: AppHeader renders 4-world strip + Ask button, Today renders live admin tiles, and secondary pages use MobileSectionBanner', async () => {
  const { buildTodayAdminTiles } = await import('./mobileClubHomeSummary');
  const emptyTiles = buildTodayAdminTiles({
    hasSave: false,
    hydrated: null,
    staff: [],
    matches: [],
    balance: '--',
    saveDate: '--',
  });
  assert.equal(emptyTiles.length, 4);
  assert.deepEqual(
    emptyTiles.map((t) => t.id),
    ['finances', 'staff', 'journey', 'analyst'],
  );
  for (const tile of emptyTiles) {
    assert.equal(tile.headline, '--');
  }

  const populatedTiles = buildTodayAdminTiles({
    hasSave: true,
    hydrated: {
      financialRunway: {
        currentBalance: 420000,
        monthlyBurnRate: 80000,
        runwayMonths: 5.2,
        status: 'Warning',
      },
      decodedPayload: {
        meta: { build: '27.1.1' },
      },
    } as never,
    staff: [{ id: 's1', name: 'Coach A', role: 'Assistant Manager' } as never],
    matches: [
      {
        id: 'm1',
        competition: 'League',
        result: 'W',
        score: '2 - 0',
        opponent: 'Club B',
        venue: 'H',
        date: '10/10/2027',
      } as never,
      {
        id: 'm2',
        competition: 'League',
        result: 'D',
        score: '1 - 1',
        opponent: 'Club C',
        venue: 'A',
        date: '17/10/2027',
      } as never,
      {
        id: 'm3',
        competition: 'Friendly',
        result: 'L',
        score: '0 - 3',
        opponent: 'Club D',
        venue: 'H',
        date: '01/07/2027',
      } as never,
    ],
    balance: '£420K',
    saveDate: '18/10/2027',
  });
  assert.equal(populatedTiles[0].headline, '£420K');
  assert.equal(populatedTiles[0].sublabel, '5.2 mo runway');
  assert.equal(populatedTiles[0].tone, 'amber');
  assert.equal(populatedTiles[1].headline, '1 staff');
  assert.equal(populatedTiles[2].headline, '1W-1D-0L');
  assert.match(populatedTiles[2].sublabel, /2\.00 PPG/);
  assert.equal(populatedTiles[3].id, 'analyst');
  assert.equal(populatedTiles[3].label, 'Analyst');
  assert.equal(populatedTiles[3].tab, 'sync');
  assert.equal(populatedTiles[3].hubPanel, 'analyst');
  assert.equal(populatedTiles[3].headline, 'AI Analyst');
  assert.equal(populatedTiles[3].sublabel, 'Tactics, squad & match AI');

  const header = readSrc('src/components/shell/AppHeader.tsx');
  assert.match(header, /aria-label="Mobile sections"[\s\S]*?flex flex-wrap gap-1/);
  assert.match(header, /aria-label="Ask AI Analyst"/);
  assert.match(header, />\s*Ask\s*</);

  const home = readSrc('src/components/shell/MobileClubHome.tsx');
  assert.match(home, /buildTodayAdminTiles/);
  assert.match(home, /aria-label="Club sections"/);

  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');
  assert.match(autoSync, /MobileSectionBanner/);
  assert.match(autoSync, /title="AI Analyst"/);

  const main = readSrc('src/components/shell/AppMainContent.tsx');
  assert.match(main, /MobileSectionBanner/);
  assert.match(main, /title="Backroom Staff"/);
});

test('R135: Training moves to Squad, Playbook moves to KnowledgeBase, and sub-tabs/summaries/Staff cards follow one rulebook', () => {
  const squadTraining = readSrc('src/components/squad/SquadTrainingView.tsx');
  assert.match(squadTraining, /MentoringOptimizerCard/);
  assert.match(squadTraining, /EmptyStatePanel/);

  const squadTable = readSrc('src/components/SquadAnalyticsTable.tsx');
  assert.match(squadTable, /MobileSubTabBar/);
  assert.match(squadTable, /SquadTrainingView/);
  assert.match(squadTable, /label: 'Training'/);

  const warRoom = readSrc('src/components/TacticalWarRoom.tsx');
  assert.doesNotMatch(warRoom, /aria-label="Prep and Set Pieces views"/);
  assert.doesNotMatch(warRoom, /PLAYBOOK_V2_REFERENCE_RULES/);

  const kb = readSrc('src/components/KnowledgeBasePanel.tsx');
  const kbPlaybook = readSrc('src/components/knowledge-base/KnowledgeBasePlaybookTab.tsx');
  assert.match(kbPlaybook, /PLAYBOOK_V2_REFERENCE_RULES/);
  assert.match(kb, /'playbook'/);

  const staffDir = readSrc('src/components/StaffDirectory.tsx');
  assert.match(staffDir, /MobileSubTabBar/);
  assert.match(staffDir, /MobileSummaryBar/);
  assert.doesNotMatch(staffDir, /Summary ▼/);
  assert.doesNotMatch(staffDir, /bg-sky-500\/20 text-sky-300 border border-sky-500\/40/);

  const matchArchive = readSrc('src/components/MatchLogArchive.tsx');
  assert.match(matchArchive, /MobileSummaryBar/);
  assert.doesNotMatch(matchArchive, /Summary ▼/);

  const recHeader = readSrc('src/components/recruitment/RecruitmentHeader.tsx');
  assert.match(recHeader, /MobileSubTabBar/);
  assert.match(recHeader, /MobileSummaryBar/);
});

test('R250/R707: MobileSummaryBar supports hideAt="lg" and "desktop-shell" and RecruitmentHeader passes hideAt="desktop-shell" for landscape parity', () => {
  const summaryBar = readSrc('src/components/mobile/MobileSummaryBar.tsx');
  assert.match(summaryBar, /hideAt\?: MobileSummaryHideAt/);
  assert.match(summaryBar, /lg:\s*'lg:hidden'/);
  assert.match(summaryBar, /md:\s*'md:hidden'/);

  const recHeader = readSrc('src/components/recruitment/RecruitmentHeader.tsx');
  assert.match(
    recHeader,
    /<div className="desktop-shell:hidden space-y-2">[\s\S]*?<MobileSummaryBar[\s\S]*?hideAt="desktop-shell"/,
  );
});

test('R680: MobileSummaryBar supports hideAt="desktop-shell" and MatchLogArchive passes hideAt="desktop-shell"', () => {
  const summaryBar = readSrc('src/components/mobile/MobileSummaryBar.tsx');
  assert.match(summaryBar, /'desktop-shell':\s*'desktop-shell:hidden'/);
  assert.match(summaryBar, /hideAt\s*=\s*'md'/);

  const matchArchive = readSrc('src/components/MatchLogArchive.tsx');
  assert.match(matchArchive, /<MobileSummaryBar[\s\S]*?hideAt="desktop-shell"/);
});
