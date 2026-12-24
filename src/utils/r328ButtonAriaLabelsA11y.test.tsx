/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import axe from 'axe-core';
import React, { act } from 'react';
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
import type { BackgroundSyncStatus } from '../components/shell/backgroundSync';
import { SquadCompareView } from '../components/squad/SquadCompareView';
import { CurrencyProvider } from '../context/CurrencyContext';
import { buildVisiblePrefixAriaLabel } from './accessibleName';
import { findShortlistCoverTargets } from './pitchShortlistCover';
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

function renderAppHeader(
  isExportingBackup: boolean,
  backgroundSync: BackgroundSyncStatus | null = null,
  isDemoMode = false,
  options?: { hasData?: boolean; hasLocalData?: boolean },
) {
  const hasData = options?.hasData ?? true;
  const hasLocalData = options?.hasLocalData ?? false;
  return render(
    <AppHeader
      clubName="Arsenal FC"
      activeTab="squad"
      mobileHomeOpen={false}
      hubPanel="analyst"
      squadCount={hasData ? 25 : 0}
      matchCount={hasData ? 12 : 0}
      staffCount={hasData ? 10 : 0}
      hasData={hasData}
      hasLocalData={hasLocalData}
      isDemoMode={isDemoMode}
      isMenuOpen={false}
      backgroundSync={backgroundSync}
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

  test('R381/R564: AppHeader overflow menu hides Backup, Reset, Cancel Reset, and separator during Demo Mode while preserving Share and Restore and scoping trigger title', async () => {
    await act(async () => {
      renderAppHeader(false, null, true);
      await import('../components/shell/DemoModeBanner');
    });
    const moreActionsButton = screen.getByRole('button', { name: 'More actions' });
    assert.equal(moreActionsButton.getAttribute('title'), 'More actions: Share, Restore');
    fireEvent.click(moreActionsButton);

    assert.equal(
      screen.queryByRole('menuitem', {
        name: /^Backup/i,
      }),
      null,
    );
    assert.equal(
      screen.queryByRole('menuitem', {
        name: /^Reset/i,
      }),
      null,
    );
    assert.equal(
      screen.queryByRole('menuitem', {
        name: /^Cancel Reset$/i,
      }),
      null,
    );
    assert.equal(screen.queryByRole('separator'), null);
    assert.ok(
      screen.getByRole('menuitem', {
        name: /^Share/i,
      }),
    );
    assert.ok(
      screen.getByRole('menuitem', {
        name: /^Restore/i,
      }),
    );
  });

  test('R694: AppHeader shows Clear Saved Data (without Backup) when hasData is false and hasLocalData is true, and hides it in Demo Mode', async () => {
    renderAppHeader(false, null, false, { hasData: false, hasLocalData: true });
    const moreActionsButton = screen.getByRole('button', { name: 'More actions' });
    assert.equal(
      moreActionsButton.getAttribute('title'),
      'More actions: Share, Restore, Clear Saved Data',
    );
    fireEvent.click(moreActionsButton);

    assert.equal(screen.queryByRole('menuitem', { name: /^Backup/i }), null);
    assert.ok(screen.getByRole('separator'));
    assert.ok(screen.getByRole('menuitem', { name: 'Clear Saved Data' }));

    harness.cleanup();
    harness = createComponentTestHarness({ width: 1280, height: 800 });

    await act(async () => {
      renderAppHeader(false, null, true, { hasData: false, hasLocalData: true });
      await import('../components/shell/DemoModeBanner');
    });
    const demoMoreButton = screen.getByRole('button', { name: 'More actions' });
    assert.equal(demoMoreButton.getAttribute('title'), 'More actions: Share, Restore');
    fireEvent.click(demoMoreButton);
    assert.equal(screen.queryByRole('menuitem', { name: 'Clear Saved Data' }), null);
    assert.equal(screen.queryByRole('separator'), null);
  });

  test('R379: buildVisiblePrefixAriaLabel prefixes visible text without duplicating matching prefixes (G208)', () => {
    assert.equal(
      buildVisiblePrefixAriaLabel('Paused', 'view active .fm save upload progress'),
      'Paused: view active .fm save upload progress',
    );
    assert.equal(
      buildVisiblePrefixAriaLabel('42%', 'view active .fm save upload progress'),
      '42%: view active .fm save upload progress',
    );
    assert.equal(
      buildVisiblePrefixAriaLabel('Import', 'Import .fm save or squad view'),
      'Import .fm save or squad view',
    );
    assert.equal(
      buildVisiblePrefixAriaLabel('  Syncing  ', '  upload in progress ', ' — '),
      'Syncing — upload in progress',
    );
    assert.equal(buildVisiblePrefixAriaLabel('', 'Fallback context'), 'Fallback context');
    assert.equal(buildVisiblePrefixAriaLabel('Paused', ''), 'Paused');
  });

  test('R379: AppHeader sync button prefixes aria-label with visible text across idle and active backgroundSync states and hides decorative icons', () => {
    const cases: Array<{
      name: string;
      backgroundSync: BackgroundSyncStatus | null;
      expectedVisible: string;
      expectedAriaLabel: string;
    }> = [
      {
        name: 'idle',
        backgroundSync: null,
        expectedVisible: 'Import',
        expectedAriaLabel: 'Import .fm save or squad view',
      },
      {
        name: 'paused',
        backgroundSync: {
          label: 'Uploading save.fm',
          clubCoreReady: false,
          paused: true,
          progressPct: 42,
        },
        expectedVisible: 'Paused',
        expectedAriaLabel: 'Paused: view active .fm save upload progress',
      },
      {
        name: 'percentage',
        backgroundSync: {
          label: 'Uploading save.fm',
          clubCoreReady: false,
          paused: false,
          progressPct: 42,
        },
        expectedVisible: '42%',
        expectedAriaLabel: '42%: view active .fm save upload progress',
      },
      {
        name: 'indeterminate',
        backgroundSync: {
          label: 'Decoding save.fm',
          clubCoreReady: true,
          paused: false,
        },
        expectedVisible: 'Syncing',
        expectedAriaLabel: 'Syncing: view active .fm save upload progress',
      },
    ];

    for (const item of cases) {
      harness.cleanup();
      harness = createComponentTestHarness({ width: 1280, height: 800 });
      renderAppHeader(false, item.backgroundSync);

      const syncBtn = screen.getByRole('button', { name: item.expectedAriaLabel });
      assert.equal(
        syncBtn.textContent?.trim(),
        item.expectedVisible,
        `[${item.name}] visible text mismatch`,
      );
      assert.equal(
        syncBtn.getAttribute('aria-label')?.startsWith(item.expectedVisible),
        true,
        `[${item.name}] aria-label must start with visible text`,
      );
      const svgIcon = syncBtn.querySelector('svg');
      assert.ok(svgIcon, `[${item.name}] expected decorative icon SVG`);
      assert.equal(
        svgIcon.getAttribute('aria-hidden'),
        'true',
        `[${item.name}] decorative icon must be aria-hidden="true"`,
      );
    }
  });

  test('R379: SquadCompareView Player A, B, and C buttons compute accessible names from visible content with aria-hidden separators and sr-only cues', async () => {
    const playerA = makeStarter();
    const playerB: PlayerRecord = {
      ...makeStarter(),
      id: 'starter-cb',
      name: 'William Saliba',
      position: 'D (C)',
      age: 25,
      ability: 4.5,
      wagePw: 190000,
    };
    const playerC: PlayerRecord = {
      ...makeStarter(),
      id: 'starter-gk',
      name: 'David Raya',
      position: 'GK',
      age: 30,
      ability: 4.0,
      wagePw: 120000,
    };

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <SquadCompareView
          players={[playerA, playerB, playerC]}
          comparePlayerA={playerA}
          comparePlayerB={playerB}
          setCompareAId={() => {}}
          setCompareBId={() => {}}
        />
      </CurrencyProvider>,
    );

    const addThirdBtn = screen.getByRole('button', { name: 'Add 3rd player to comparison' });
    fireEvent.click(addThirdBtn);

    const buttons = Array.from(container.querySelectorAll('button'));
    const playerABtn = buttons.find((b) => (b.textContent ?? '').includes('Mbey Epolo'));
    const playerBBtn = buttons.find((b) => (b.textContent ?? '').includes('William Saliba'));
    const playerCBtn = buttons.find((b) => (b.textContent ?? '').includes('David Raya'));

    assert.ok(playerABtn, 'Expected Player A button');
    assert.ok(playerBBtn, 'Expected Player B button');
    assert.ok(playerCBtn, 'Expected Player C button');

    for (const [label, btn, expectedStart, expectedCue] of [
      ['Player A', playerABtn, 'Mbey Epolo', ', change Player A'],
      ['Player B', playerBBtn, 'William Saliba', ', change Player B'],
      ['Player C', playerCBtn, '3rd David Raya', ', change Player C'],
    ] as const) {
      assert.equal(
        btn.hasAttribute('aria-label'),
        false,
        `${label} button must not override visible text with aria-label`,
      );
      const normalized = (btn.textContent ?? '').replace(/\s+/g, ' ').trim();
      assert.equal(
        normalized.startsWith(expectedStart),
        true,
        `${label} accessible text "${normalized}" must start with "${expectedStart}"`,
      );
      const srCue = btn.querySelector('.sr-only');
      assert.equal(srCue?.textContent, expectedCue, `${label} must include sr-only action cue`);

      const dotSpans = Array.from(btn.querySelectorAll('span')).filter(
        (span) => span.textContent?.trim() === '·',
      );
      assert.ok(dotSpans.length >= 2, `${label} should mark decorative dot separators`);
      for (const dot of dotSpans) {
        assert.equal(
          dot.getAttribute('aria-hidden'),
          'true',
          `${label} decorative separator must be aria-hidden="true"`,
        );
      }
    }

    const axeResults = await axe.run(container, {
      runOnly: {
        type: 'rule',
        values: ['label-content-name-mismatch', 'button-name'],
      },
    });
    assert.deepEqual(
      axeResults.violations.map((v) => `${v.id}: ${v.help}`),
      [],
      `Unexpected axe-core violations: ${JSON.stringify(axeResults.violations)}`,
    );
  });

  test('R762: SquadCompareView player picker exposes aria-pressed on player options and announces filtered results via FilterResultsStatus', () => {
    const playerA = makeStarter();
    const playerB: PlayerRecord = {
      ...makeStarter(),
      id: 'starter-cb',
      name: 'William Saliba',
      position: 'D (C)',
      age: 25,
      ability: 4.5,
      wagePw: 190000,
    };
    const playerC: PlayerRecord = {
      ...makeStarter(),
      id: 'starter-gk',
      name: 'David Raya',
      position: 'GK',
      age: 30,
      ability: 4.0,
      wagePw: 120000,
    };

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <SquadCompareView
          players={[playerA, playerB, playerC]}
          comparePlayerA={playerA}
          comparePlayerB={playerB}
          setCompareAId={() => {}}
          setCompareBId={() => {}}
        />
      </CurrencyProvider>,
    );

    // Open Player A picker sheet
    const playerABtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Mbey Epolo'),
    );
    assert.ok(playerABtn, 'Expected Player A selector button');
    fireEvent.click(playerABtn);

    const dialog = screen.getByRole('dialog');
    const pickerStatus = screen.getByTestId('squad-compare-picker-filter-status');
    assert.equal(pickerStatus.getAttribute('role'), 'status');
    assert.equal(pickerStatus.getAttribute('aria-live'), 'polite');
    assert.equal(pickerStatus.getAttribute('aria-atomic'), 'true');
    assert.equal(
      pickerStatus.textContent,
      '',
      'Picker live region must stay quiet on initial open',
    );

    // Active player has aria-pressed="true", inactive players have aria-pressed="false"
    const pickerButtons = Array.from(
      dialog.querySelectorAll('button[aria-pressed]'),
    ) as HTMLButtonElement[];
    assert.equal(pickerButtons.length, 3);
    const activeOption = pickerButtons.find((b) => (b.textContent ?? '').includes('Mbey Epolo'));
    const inactiveSaliba = pickerButtons.find((b) =>
      (b.textContent ?? '').includes('William Saliba'),
    );
    const inactiveRaya = pickerButtons.find((b) => (b.textContent ?? '').includes('David Raya'));
    assert.equal(activeOption?.getAttribute('aria-pressed'), 'true');
    assert.equal(inactiveSaliba?.getAttribute('aria-pressed'), 'false');
    assert.equal(inactiveRaya?.getAttribute('aria-pressed'), 'false');

    // Filter to one match -> announces match count
    const searchInput = screen.getByLabelText('Search squad players');
    fireEvent.change(searchInput, { target: { value: 'Saliba' } });
    assert.equal(pickerStatus.textContent, '1 matching player found.');

    // Filter to zero matches -> announces zero-match message
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-player' } });
    assert.equal(pickerStatus.textContent, 'No matching players found.');
  });
});
