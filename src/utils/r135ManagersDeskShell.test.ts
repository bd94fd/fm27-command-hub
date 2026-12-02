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
import {
  isLegacyPlaybookPanelParam,
  parseNavigationParams,
  TACTICS_PANELS,
} from './navigationUrl';
import {
  coerceSquadViewMode,
  SQUAD_VIEW_MODES,
} from '../components/squad/squadTableConfig';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R135: 4-world primary mobile nav puts Analyst in secondary/header and renames Home to Today', () => {
  assert.deepEqual(MOBILE_PRIMARY_SECTION_ORDER, [
    'home',
    'matchday',
    'squad',
    'transfers',
  ]);
  assert.deepEqual(MOBILE_SECONDARY_SECTION_ORDER, [
    'analyst',
    'staff',
    'finances',
    'journey',
    'diagnostics',
  ]);
  assert.equal(MOBILE_SECTION_DESTINATIONS.home.label, 'Today');
  assert.equal(MOBILE_SECTION_ORDER.length, 9);
  assert.equal(isPrimaryMobileSectionId('home'), true);
  assert.equal(isPrimaryMobileSectionId('analyst'), false);

  assert.equal(stepMobileSection('home', 'prev'), null);
  assert.equal(stepMobileSection('home', 'next'), 'matchday');
  assert.equal(stepMobileSection('matchday', 'prev'), 'home');
  assert.equal(stepMobileSection('matchday', 'next'), 'squad');
  assert.equal(stepMobileSection('squad', 'next'), 'transfers');
  assert.equal(stepMobileSection('transfers', 'next'), null);

  for (const secondaryId of MOBILE_SECONDARY_SECTION_ORDER) {
    assert.equal(stepMobileSection(secondaryId, 'next'), null);
    assert.equal(stepMobileSection(secondaryId, 'prev'), null);
  }

  assert.equal(resolveActiveMobileSectionId(false, 'sync', 'analyst'), 'analyst');
  assert.equal(resolveActiveMobileSectionId(false, 'tactics', 'analyst'), 'matchday');
});

test('R135: SquadViewMode includes training and legacy Playbook URL panel is detected cleanly', () => {
  assert.deepEqual(SQUAD_VIEW_MODES, [
    'table',
    'analytics',
    'compare',
    'training',
    'progression',
  ]);
  assert.equal(coerceSquadViewMode('training'), 'training');
  assert.equal(coerceSquadViewMode('invalid-mode'), 'table');
  assert.equal(coerceSquadViewMode(null), 'table');

  assert.deepEqual(TACTICS_PANELS, ['pitch', 'prep', 'setpieces']);
  assert.deepEqual(parseNavigationParams('?tab=setpieces'), {
    tab: 'tactics',
    panel: 'setpieces',
  });
  assert.equal(isLegacyPlaybookPanelParam('?tab=tactics&panel=playbook'), true);
  assert.equal(isLegacyPlaybookPanelParam('?tab=tactics&panel=pitch'), false);
  assert.equal(isLegacyPlaybookPanelParam('?tab=squad&panel=playbook'), false);
});

test('R135: shared mobile primitives enforce unified emerald tabs, Lucide summary chevrons, and section banners', () => {
  const subTabBar = readSrc('src/components/mobile/MobileSubTabBar.tsx');
  const summaryBar = readSrc('src/components/mobile/MobileSummaryBar.tsx');
  const sectionBanner = readSrc('src/components/mobile/MobileSectionBanner.tsx');

  assert.match(subTabBar, /export function MobileSubTabBar/);
  assert.match(subTabBar, /role="tablist"/);
  assert.match(subTabBar, /aria-selected=/);
  assert.match(subTabBar, /min-h-\[38px\]/);
  assert.match(subTabBar, /bg-emerald-500\/20/);
  assert.match(subTabBar, /useAutoCenterActiveChip/);

  assert.match(summaryBar, /export function MobileSummaryBar/);
  assert.match(summaryBar, /aria-expanded=\{expanded\}/);
  assert.match(summaryBar, /ChevronDown/);
  assert.match(summaryBar, /ChevronUp/);
  assert.doesNotMatch(summaryBar, /[▼▲]/);
  assert.match(summaryBar, /min-h-\[38px\]/);

  assert.match(sectionBanner, /export function MobileSectionBanner/);
  assert.match(sectionBanner, /md:hidden/);
  assert.match(sectionBanner, /ArrowLeft/);
  assert.match(sectionBanner, /min-h-\[38px\]/);
});
