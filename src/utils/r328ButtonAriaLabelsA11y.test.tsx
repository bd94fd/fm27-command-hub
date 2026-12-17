/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { AutoSyncWorkspace } from '../components/AutoSyncWorkspace';
import { PitchPositionCoverSheet } from '../components/pitch/PitchPositionCoverSheet';
import { AppHeader } from '../components/shell/AppHeader';
import { findShortlistCoverTargets } from './pitchLensHelpers';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import type { SolvedSlot } from './bestXiSolver';

function makeStarter(): PlayerRecord {
  return {
    id: 'starter-st',
    name: 'Mbey Epolo',
    number: 9,
    position: 'ST (C)',
    apps: '9',
    minutes: 800,
    rating: 7.17,
    goals: 9,
    xG: 6.93,
    xGPer90: 0.78,
    assists: 1,
    xA: 0.8,
    xAPer90: 0.09,
    drbPer90: 1.4,
    prPassesPer90: 2.1,
    hdrPct: 48,
    intPer90: 0.2,
    tckPct: 55,
    personality: 'Resolute',
    age: 23,
    ability: 3.5,
    potential: 4.0,
    expires: '2028-06-30',
    nation: 'BEL',
    wagePw: 650,
    status: 'Starter',
    sharpness: 92,
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 13,
      jumpingReach: 12,
      determination: 13,
      passing: 11,
      finishing: 13,
      tackling: 6,
      offTheBall: 13,
      composure: 12,
      workRate: 13,
      decisions: 12,
      firstTouch: 12,
    },
  };
}

function makeSlot(player: PlayerRecord): SolvedSlot {
  return {
    slotId: 'ST',
    label: 'ST',
    positionGroup: 'Striker',
    flank: 'C',
    x: 50,
    y: 16,
    ipRole: 'Channel Forward',
    oopRole: 'Central Outlet Centre Forward',
    player,
    ipFitPct: 68,
    oopFitPct: 66,
    combinedFitPct: 67,
    isNaturalPosition: true,
    warnings: [],
  };
}

function makeTarget(): RecruitmentTarget {
  return {
    uid: 201,
    name: 'Hasan Bulut',
    age: 21,
    nationality: 'BEL',
    primaryPosition: 'ST (C)',
    currentClub: 'OH Leuven',
    shortlistOrigin: 'in_game_shortlist',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    demandedWageEur: 0,
    isLoanCandidate: true,
    currentWagePw: 100,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 13,
      jumpingReach: 11,
      determination: 13,
      passing: 11,
      finishing: 14,
      tackling: 6,
      offTheBall: 14,
      composure: 13,
      workRate: 13,
      decisions: 12,
      firstTouch: 13,
    },
  };
}

function renderAppHeader(isExportingBackup: boolean) {
  return render(
    <AppHeader
      clubName="Arsenal FC"
      activeTab="squad"
      mobileHomeOpen={false}
      hubPanel="analyst"
      squadCount={25}
      matchCount={12}
      staffCount={10}
      hasData={true}
      isMenuOpen={false}
      backgroundSync={null}
      confirmResetPending={false}
      isExportingBackup={isExportingBackup}
      quickFmInputRef={{ current: null }}
      backupInputRef={{ current: null }}
      onSelectTab={() => {}}
      onOpenHome={() => {}}
      onOpenMobileSection={() => {}}
      onToggleMenu={() => {}}
      onQuickSync={() => {}}
      onQuickFmPicked={() => {}}
      onImportBackup={() => {}}
      onOpenSearch={() => {}}
      onOpenKnowledgeBase={() => {}}
      onOpenShare={() => {}}
      onExportBackup={() => {}}
      onResetMemory={() => {}}
    />,
  );
}

describe('R328: WCAG 2.2 SC 2.5.3 Label in Name button aria-label alignment', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('AutoSyncWorkspace mobile onboarding Import .fm / View button computes accessible name from visible text (G211)', () => {
    const html = renderToStaticMarkup(
      React.createElement(AutoSyncWorkspace, {
        matches: [],
        players: [],
        currentSaveDate: '--',
        onAddMatch: () => {},
      }),
    );

    const buttonMatch = html.match(/<button[^>]*>[^]*?<span>Import \.fm \/ View<\/span><\/button>/);
    assert.ok(buttonMatch, 'Expected mobile onboarding Import .fm / View button in static markup');
    assert.doesNotMatch(
      buttonMatch[0],
      /\baria-label=/,
      'Import .fm / View button must not override its visible text with a mismatched aria-label',
    );
  });

  test('PitchPositionCoverSheet VS Starter button prefixes aria-label with visible text (G208)', () => {
    const starter = makeStarter();
    const slot = makeSlot(starter);
    const shortlistCandidates = findShortlistCoverTargets([makeTarget()], slot, {}, 3);

    const html = renderToStaticMarkup(
      React.createElement(PitchPositionCoverSheet, {
        isOpen: true,
        onClose: () => {},
        slot,
        candidates: [],
        shortlistCandidates,
        onAskAnalyst: () => {},
      }),
    );

    assert.match(html, /aria-label="VS Starter: compare Hasan Bulut with Mbey Epolo"/);
    assert.match(html, /VS Starter<\/button>/);
  });

  test('AppHeader overflow Backup menuitem prefixes aria-label with visible text in idle and exporting states (G208)', () => {
    renderAppHeader(false);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    const idleItem = screen.getByRole('menuitem', {
      name: 'Backup: export campaign snapshot as a file',
    });
    assert.equal(idleItem.textContent?.trim(), 'Backup');
    assert.equal(
      idleItem.getAttribute('aria-label')?.startsWith(idleItem.textContent?.trim() ?? ''),
      true,
    );
    assert.equal(idleItem.hasAttribute('disabled'), false);
    assert.equal(idleItem.getAttribute('aria-busy'), null);

    harness.cleanup();
    harness = createComponentTestHarness({ width: 1280, height: 800 });

    renderAppHeader(true);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    const busyItem = screen.getByRole('menuitem', {
      name: 'Backing up… exporting campaign backup',
    });
    assert.equal(busyItem.textContent?.trim(), 'Backing up…');
    assert.equal(
      busyItem.getAttribute('aria-label')?.startsWith(busyItem.textContent?.trim() ?? ''),
      true,
    );
    assert.equal(busyItem.hasAttribute('disabled'), true);
    assert.equal(busyItem.getAttribute('aria-busy'), 'true');
  });
});
