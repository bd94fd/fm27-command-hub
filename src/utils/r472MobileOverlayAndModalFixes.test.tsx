/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { CurrencyProvider } from '../context/CurrencyContext';
import { MatchdayXgPulseRibbon } from '../components/charts/WageValueAndPulseCharts';
import { StaffActionPlanPanel } from '../components/staff/StaffActionPlanPanel';
import { PwaStatusBanners } from '../components/PwaStatusBanners';
import { buildStaffActionPlan } from './staffActionPlan';
import type { MatchLogEntry, StaffAttributes, StaffRecord } from '../types/fm27';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

const SAMPLE_STAFF_ATTRS: StaffAttributes = {
  attacking: 12,
  defending: 12,
  fitness: 10,
  goalkeeping: 5,
  mental: 12,
  possession: 12,
  set_pieces: 10,
  tactical: 12,
  technical: 12,
  working_with_youngsters: 12,
  adaptability: 10,
  authority: 12,
  determination: 12,
  judging_player_ability: 12,
  judging_player_potential: 12,
  judging_staff_ability: 10,
  man_management: 12,
  motivating: 12,
  negotiating: 10,
  physiotherapy: 5,
  sports_science: 5,
  tactical_knowledge: 12,
  analysing_data: 10,
};

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('R472: mobile touch targets, desktop-shell breakpoints, and modal chrome contracts', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('StaffDirectory, SquadCompareView, and SelectionCompareDock use desktop-shell instead of legacy md: visibility switches', () => {
    const staffDir = readRepoFile('src/components/StaffDirectory.tsx');
    assert.match(staffDir, /className="hidden desktop-shell:block"/);
    assert.match(staffDir, /hideAt="none"\s+className="desktop-shell:hidden"/);
    assert.match(staffDir, /desktop-shell:hidden space-y-2\.5/);

    const squadCompare = readRepoFile('src/components/squad/SquadCompareView.tsx');
    assert.match(squadCompare, /className="desktop-shell:hidden w-full"/);
    assert.match(squadCompare, /className="hidden desktop-shell:grid grid-cols-3/);
    assert.match(squadCompare, /min-h-\[44px\] desktop-shell:min-h-\[36px\]/);

    const compareDock = readRepoFile('src/components/recruitment/SelectionCompareDock.tsx');
    assert.match(compareDock, /desktop-shell:hidden fixed left-1\/2/);
    assert.match(compareDock, /className="hidden desktop-shell:block"/);
    assert.match(compareDock, /footerClassName="py-2 desktop-shell:pt-3"/);
    assert.doesNotMatch(compareDock, /\bmin-h-\[(?:36|40)px\]\b(?!.*desktop-shell)/);
  });

  test('PlayerDetailModal uses horizontally scrollable mobile tabs and moves status pills out of fixed header below desktop-shell', () => {
    const modalSrc = readRepoFile('src/components/PlayerDetailModal.tsx');
    assert.doesNotMatch(modalSrc, /\bgrid-cols-5\b/);
    assert.match(modalSrc, /flex gap-1 overflow-x-auto/);
    assert.match(modalSrc, /snap-x/);
    assert.match(modalSrc, /shrink-0 snap-start/);
    assert.match(modalSrc, /useIsMobileViewport\('compact'\)/);
    assert.match(modalSrc, /headerBottom=\{\s*isCompactViewport \? undefined :/);
    assert.match(modalSrc, /<div className="desktop-shell:hidden">\{statusPillStrip\}<\/div>/);
  });

  test('AttributesTab, KnowledgeBasePanel, and SaveChroniclePanel enforce 44px mobile touch floors', () => {
    const attrsSrc = readRepoFile('src/components/player-detail/AttributesTab.tsx');
    assert.match(attrsSrc, /min-h-\[44px\] desktop-shell:min-h-\[36px\] rounded-lg text-xs/);

    const kbSrc = readRepoFile('src/components/KnowledgeBasePanel.tsx');
    assert.match(kbSrc, /min-h-\[44px\] desktop-shell:min-h-6 py-2 desktop-shell:py-1/);

    const chronicleSrc = readRepoFile('src/components/SaveChroniclePanel.tsx');
    assert.match(chronicleSrc, /w-full min-h-\[44px\] desktop-shell:min-h-\[36px\]/);
  });

  test('StaffActionPlanPanel renders >=44px mobile controls with desktop-shell compact overrides', () => {
    const staff: StaffRecord[] = [
      {
        id: 's1',
        name: 'Alex Coach',
        role: 'Assistant Manager',
        age: 42,
        nation: 'ENG',
        club: 'Arsenal',
        wagePw: 8500,
        expires: '2026-06-30',
        attributes: SAMPLE_STAFF_ATTRS,
        secondaryJob: null,
        jobRatings: null,
      },
    ];
    const plan = buildStaffActionPlan(staff, '2026-03-01');
    const view = render(
      <CurrencyProvider currencySymbol="£">
        <StaffActionPlanPanel
          plan={plan}
          onSelectStaff={() => {}}
          onOpenMatrix={() => {}}
          onAskAnalyst={() => {}}
        />
      </CurrencyProvider>,
    );

    const buttons = Array.from(view.container.querySelectorAll('button'));
    assert.ok(buttons.length >= 2);
    for (const button of buttons) {
      assert.match(button.className, /(?:^|\s)min-h-\[44px\](?:\s|$)/);
    }
    view.unmount();
  });

  test('MatchdayXgPulseRibbon renders horizontally scrollable bars with min-w-[44px] floor', () => {
    const matches: MatchLogEntry[] = Array.from({ length: 6 }, (_, idx) => ({
      id: `m-${idx + 1}`,
      eventNumber: idx + 1,
      date: `2026-02-0${idx + 1}`,
      opponent: `Opponent ${idx + 1}`,
      competition: 'Premier League',
      venue: idx % 2 === 0 ? 'H' : 'A',
      score: '2-1',
      result: 'W',
      xGFor: 1.8,
      xGAgainst: 0.9,
      possession: 55,
      shotsFor: '14 (6)',
      shotsAgainst: '7 (2)',
      cccFor: 2,
      cccAgainst: 1,
      passCompletion: 86,
      goalTimeline: '12, 65',
      potm: 'Bukayo Saka',
      defensiveWatchpoints: '',
      tacticalAudit: '',
    }));

    const view = render(<MatchdayXgPulseRibbon matches={matches} />);
    const buttons = Array.from(view.container.querySelectorAll('button'));
    assert.equal(buttons.length, 6);
    for (const button of buttons) {
      assert.match(button.className, /(?:^|\s)min-w-\[44px\](?:\s|$)/);
      assert.match(button.className, /\bshrink-0\b/);
    }
    const strip = buttons[0]?.parentElement;
    assert.ok(strip);
    assert.match(strip.className, /\boverflow-x-auto\b/);
    assert.doesNotMatch(strip.className, /\bgrid-cols-5\b/);
    view.unmount();
  });

  test('PwaStatusBanners install banner uses pixel base bottom gap, wrapping layout, and bounded viewport height', () => {
    const view = render(
      <PwaStatusBanners
        isOnline
        clubName="Arsenal"
        hasLoadedSave
        showUpdateBanner={false}
        onApplyUpdate={() => {}}
        onDismissUpdate={() => {}}
        showInstallBanner
        canPromptInstall
        isIosSafari={false}
        onPromptInstall={() => {}}
        onDismissInstall={() => {}}
      />,
    );

    const region = view.container.querySelector('[aria-label="Install FM27 Command Hub"]');
    assert.ok(region);
    assert.match(region.className, /\bflex-wrap\b/);
    assert.match(region.className, /(?:^|\s)max-h-\[22dvh\](?:\s|$)/);
    assert.match(region.className, /(?:^|\s)short-viewport:max-h-\[60px\](?:\s|$)/);
    assert.match(region.className, /\boverflow-y-auto\b/);

    const wrapper = region.parentElement;
    assert.ok(wrapper);
    assert.match(wrapper.className, /bottom-\[calc\(12px\+env\(safe-area-inset-bottom,0px\)\)\]/);
    assert.doesNotMatch(wrapper.className, /4\.5rem/);
    assert.doesNotMatch(wrapper.className, /\bmd:bottom-/);
    view.unmount();
  });
});
