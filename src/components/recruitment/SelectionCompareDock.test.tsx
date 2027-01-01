/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';
import { CompareTrayProvider, useCompareTray } from '../../context/CompareTrayContext';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { ShortlistTargetAdvice } from '../../utils/shortlistAdviceEngine';
import { SelectionCompareDock, formatCompactPlayerSurname } from './SelectionCompareDock';
import { LazySelectionCompareDock } from './LazySelectionCompareDock';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    uid: 101,
    number: 9,
    name: 'Sam Peeters',
    age: 25,
    position: 'ST (C)',
    ability: 3.5,
    potential: 4.0,
    wagePw: 8500,
    expires: '30/06/2029',
    nation: 'Belgium',
    personality: 'Resolute',
    status: 'Starter',
    rating: 7.2,
    apps: '22',
    minutes: 1850,
    goals: 12,
    assists: 4,
    xG: 10.2,
    xGPer90: 0.5,
    xA: 3.1,
    xAPer90: 0.15,
    drbPer90: 1.4,
    prPassesPer90: 2.1,
    hdrPct: 62,
    intPer90: 0.4,
    tckPct: 60,
    attributes: {
      finishing: 14,
      composure: 14,
      offTheBall: 15,
      pace: 15,
      acceleration: 15,
      stamina: 14,
      passing: 12,
      vision: 12,
      tackling: 8,
      marking: 7,
      jumpingReach: 13,
      heading: 13,
    },
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    ...overrides,
  };
}

function makeTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 901,
    name: 'Luca Van Der Berg',
    age: 22,
    club: 'KV Kortrijk',
    nationality: 'Belgium',
    primaryPosition: 'ST (C)',
    positions: ['ST (C)'],
    wagePerWeek: 6500,
    contractExpiry: '30/06/2028',
    transferValue: '€1.2M',
    attributes: {
      finishing: 16,
      composure: 15,
      offTheBall: 16,
      pace: 16,
      acceleration: 16,
      stamina: 14,
      passing: 13,
      vision: 12,
      tackling: 6,
      marking: 6,
      jumpingReach: 14,
      heading: 14,
    },
    ...overrides,
  } as RecruitmentTarget;
}

const TrayDriver: React.FC<{
  seedTargets: RecruitmentTarget[];
  openOnSeed?: boolean;
}> = ({ seedTargets, openOnSeed = false }) => {
  const { setTargets, setOpen } = useCompareTray();
  return (
    <button
      type="button"
      onClick={() => {
        setTargets(seedTargets);
        if (openOnSeed) setOpen(true);
      }}
    >
      Seed Tray
    </button>
  );
};

describe('SelectionCompareDock floating dock and multi-player comparison sheet', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('formatCompactPlayerSurname handles single names, normal surnames, and surname particles', () => {
    assert.equal(formatCompactPlayerSurname(''), '');
    assert.equal(formatCompactPlayerSurname('Neymar'), 'Neymar');
    assert.equal(formatCompactPlayerSurname('Sam Peeters'), 'Peeters');
    assert.equal(formatCompactPlayerSurname('Kevin De Bruyne'), 'De Bruyne');
    assert.equal(formatCompactPlayerSurname('Virgil van Dijk'), 'van Dijk');
  });

  test('handles single shortlist target vs starter pairing, footer actions, and no-starter fallback', () => {
    const starter = makePlayer();
    const target = makeTarget();
    const advice = {
      targetIncumbent: starter,
      budget: { passesBudgetGate: true, feeLabel: '€1.2M' },
      whyUpgradeOrHold: 'Higher finishing ceiling than current starter.',
    } as unknown as ShortlistTargetAdvice;

    const prompts: string[] = [];
    const openedCards: RecruitmentTarget[] = [];
    const toggledTracks: RecruitmentTarget[] = [];

    render(
      <CompareTrayProvider>
        <TrayDriver seedTargets={[target]} />
        <SelectionCompareDock
          auditPlayers={[starter]}
          shortlistAdviceByUid={new Map([[target.uid, advice]])}
          trackedTargets={[]}
          onAskAnalyst={(p) => prompts.push(p)}
          onOpenTargetCard={(t) => openedCards.push(t)}
          onToggleTrack={(t) => toggledTracks.push(t)}
        />
      </CompareTrayProvider>,
    );

    // Dock is hidden when tray is empty
    assert.equal(screen.queryByRole('complementary', { name: 'Player comparison dock' }), null);

    // Seed 1 shortlist target
    fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));
    assert.ok(screen.getByRole('complementary', { name: 'Player comparison dock' }));

    // Open comparison sheet via Compare (1) button
    fireEvent.click(screen.getAllByRole('button', { name: /Compare \(1\)/ })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Multi-player comparison' });
    assert.ok(within(dialog).getByText('Higher finishing ceiling than current starter.'));

    // Trigger footer actions
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Track' }));
    assert.equal(toggledTracks.length, 1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Full Card' }));
    assert.equal(openedCards.length, 1);

    // Reopen and click Ask Analyst
    fireEvent.click(screen.getAllByRole('button', { name: /Compare \(1\)/ })[0]!);
    const dialog2 = screen.getByRole('dialog', { name: 'Multi-player comparison' });
    fireEvent.click(within(dialog2).getByRole('button', { name: /Ask Analyst/i }));
    assert.equal(prompts.length, 1);

    // Clear tray from dock
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear' })[0]!);
    assert.equal(screen.queryByRole('complementary', { name: 'Player comparison dock' }), null);
  });

  test('supports 3-player matchup switching, chart mode tabs, chip removal, and no-starter single target', () => {
    const t1 = makeTarget({ uid: 901, name: 'Luca Vermeulen', primaryPosition: 'ST (C)' });
    const t2 = makeTarget({ uid: 902, name: 'Niels De Smet', primaryPosition: 'ST (C)' });
    const t3 = makeTarget({ uid: 903, name: 'Bram Peeters', primaryPosition: 'ST (C)' });

    render(
      <CompareTrayProvider>
        <TrayDriver seedTargets={[t1, t2, t3]} openOnSeed />
        <SelectionCompareDock auditPlayers={[]} trackedTargets={[t1]} onToggleTrack={() => {}} />
      </CompareTrayProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));
    const dialog = screen.getByRole('dialog', { name: 'Multi-player comparison' });

    // Switch 3-player H2H matchup pairs
    const matchupGroup = within(dialog).getByRole('group', {
      name: 'Choose pair for head-to-head',
    });
    const pairButtons = within(matchupGroup).getAllByRole('button');
    assert.equal(pairButtons.length, 3);
    fireEvent.click(pairButtons[1]!);
    assert.equal(pairButtons[1]!.getAttribute('aria-pressed'), 'true');
    fireEvent.click(pairButtons[2]!);
    assert.equal(pairButtons[2]!.getAttribute('aria-pressed'), 'true');

    // Switch chart tabs: Radar, Pizza %, Bars, back to Head-to-Head
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Radar' }));
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Pizza %' }));
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Bars' }));
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Head-to-Head' }));

    // Remove 2 players via in-sheet chips until only 1 remains (triggers no-starter fallback)
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Remove Niels De Smet from comparison' }),
    );
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Remove Bram Peeters from comparison' }),
    );
    assert.ok(within(dialog).getByText(/No senior starter found in the squad for/));

    // Close sheet via Close button, then clear inside-dock
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close multi-player comparison' }));
    assert.equal(screen.queryByRole('dialog', { name: 'Multi-player comparison' }), null);
  });

  test('R843: desktop floating dock Clear button aligns to desktop-shell:min-h-[36px], py-1.5, and rounded-lg while mobile Clear keeps min-h-[44px]', () => {
    const t1 = makeTarget({ uid: 911, name: 'Luca Vermeulen', primaryPosition: 'ST (C)' });
    render(
      <CompareTrayProvider>
        <TrayDriver seedTargets={[t1]} />
        <SelectionCompareDock auditPlayers={[]} trackedTargets={[]} onToggleTrack={() => {}} />
      </CompareTrayProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));

    const clearButtons = screen.getAllByRole('button', { name: 'Clear' });
    assert.equal(clearButtons.length, 2, 'Expected mobile and desktop Clear buttons');
    const desktopClear = clearButtons.find((btn: HTMLElement) =>
      btn.className.includes('desktop-shell:min-h-[36px]'),
    );
    const mobileClear = clearButtons.find(
      (btn: HTMLElement) => !btn.className.includes('desktop-shell:min-h-[36px]'),
    );
    assert.ok(desktopClear, 'Expected desktop Clear button with desktop-shell:min-h-[36px]');
    assert.ok(mobileClear, 'Expected mobile Clear button preserving 44px touch target');

    const desktopTokens = desktopClear.className.split(/\s+/);
    assert.ok(desktopTokens.includes('min-h-[44px]'));
    assert.ok(desktopTokens.includes('desktop-shell:min-h-[36px]'));
    assert.ok(desktopTokens.includes('py-1.5'));
    assert.ok(desktopTokens.includes('rounded-lg'));
    assert.ok(!desktopTokens.includes('rounded-xl'));
    assert.ok(mobileClear.className.split(/\s+/).includes('min-h-[44px]'));
  });

  test('LazySelectionCompareDock renders nothing when empty, mounts lazily on tray add, and resets onSingleShortlistTargetChange on clear', async () => {
    const t1 = makeTarget({ uid: 951, name: 'Sander Peeters', primaryPosition: 'ST (C)' });
    const singleFlags: boolean[] = [];

    render(
      <CompareTrayProvider>
        <TrayDriver seedTargets={[t1]} />
        <LazySelectionCompareDock
          auditPlayers={[]}
          trackedTargets={[]}
          onSingleShortlistTargetChange={(hasSingle) => singleFlags.push(hasSingle)}
        />
      </CompareTrayProvider>,
    );

    assert.equal(screen.queryByLabelText('Player comparison dock'), null);
    assert.equal(singleFlags[singleFlags.length - 1], false);

    fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));
    assert.ok(await screen.findByLabelText('Player comparison dock'));
    assert.equal(singleFlags[singleFlags.length - 1], true);

    const clearButtons = screen.getAllByRole('button', { name: 'Clear' });
    fireEvent.click(clearButtons[0]!);
    assert.equal(screen.queryByLabelText('Player comparison dock'), null);
    assert.equal(singleFlags[singleFlags.length - 1], false);
  });

  test('R959: injectLazyModuleFault catches LazySelectionCompareDock:SelectionCompareDock in LazyBoundary and recovers via Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    const t1 = makeTarget({ uid: 952, name: 'Sander Peeters', primaryPosition: 'ST (C)' });

    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'LazySelectionCompareDock:SelectionCompareDock',
        error: new Error('Simulated SelectionCompareDock chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <CompareTrayProvider>
          <TrayDriver seedTargets={[t1]} />
          <LazySelectionCompareDock auditPlayers={[]} trackedTargets={[]} />
        </CompareTrayProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));

      await screen.findByText(
        /Player Compare Tray encountered an unexpected data issue/i,
        undefined,
        { timeout: 5000 },
      );

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(
            screen.queryByText(/Player Compare Tray encountered an unexpected data issue/i),
            null,
          );
          assert.ok(screen.getByLabelText('Player comparison dock'));
        },
        { timeout: 5000 },
      );
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('emits compare_view_tab_changed and compare_analyst_handoff with compare_tray source forwarding', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const analystCalls: Array<{ prompt: string; source?: string }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_selection_compare_dock' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const t1 = makeTarget({ uid: 901, name: 'Luca Vermeulen', primaryPosition: 'ST (C)' });
      const t2 = makeTarget({ uid: 902, name: 'Niels De Smet', primaryPosition: 'ST (C)' });

      render(
        <CompareTrayProvider>
          <TrayDriver seedTargets={[t1, t2]} openOnSeed />
          <SelectionCompareDock
            auditPlayers={[makePlayer()]}
            trackedTargets={[]}
            onAskAnalyst={(prompt, source) => analystCalls.push({ prompt, source })}
            onToggleTrack={() => {}}
          />
        </CompareTrayProvider>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));
      const dialog = screen.getByRole('dialog', { name: 'Multi-player comparison' });

      // Switch chart mode tab to Radar
      const radarBtn = within(dialog).getByRole('tab', { name: 'Radar' });
      fireEvent.click(radarBtn);
      // Clicking Radar again is a no-op
      fireEvent.click(radarBtn);

      const tabEvents = captured.filter((e) => e.event === 'compare_view_tab_changed');
      assert.equal(tabEvents.length, 1);
      assert.equal(tabEvents[0]?.properties?.surface, 'compare_tray');
      assert.equal(tabEvents[0]?.properties?.tab, 'radar');

      // Click Ask Analyst
      fireEvent.click(within(dialog).getByRole('button', { name: /Ask Analyst/i }));
      const handoffEvents = captured.filter((e) => e.event === 'compare_analyst_handoff');
      assert.equal(handoffEvents.length, 1);
      assert.equal(handoffEvents[0]?.properties?.surface, 'compare_tray');
      assert.equal(handoffEvents[0]?.properties?.player_count, 2);
      assert.equal(analystCalls.length, 1);
      assert.equal(analystCalls[0]?.source, 'compare_tray');
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R952: widens compare dialog to lg:max-w-4xl, merges mode tabs with uniform rounded-lg queued player removal buttons, and passes compactDesktop to HeadToHeadPanel', () => {
    const starter = makePlayer({ id: 'p-starter', name: 'Sam Peeters' });
    const t1 = makeTarget({ uid: 901, name: 'Luca Vermeulen', primaryPosition: 'ST (C)' });
    const t2 = makeTarget({ uid: 902, name: 'Niels De Smet', primaryPosition: 'ST (C)' });
    const t3 = makeTarget({ uid: 903, name: 'Bram Peeters', primaryPosition: 'ST (C)' });

    render(
      <CompareTrayProvider>
        <TrayDriver seedTargets={[t1, t2, t3]} openOnSeed />
        <SelectionCompareDock
          auditPlayers={[starter]}
          trackedTargets={[]}
          onToggleTrack={() => {}}
        />
      </CompareTrayProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Seed Tray' }));
    const dialog = screen.getByRole('dialog', { name: 'Multi-player comparison' });
    const sheetSurface = dialog.firstElementChild as HTMLElement;
    assert.match(sheetSurface.className, /\bsm:max-w-2xl\b/);
    assert.match(sheetSurface.className, /\blg:max-w-4xl\b/);

    // Mode tablist and Queued comparison players group share one merged toolbar container
    const tablist = within(dialog).getByRole('tablist');
    const queuedGroup = within(dialog).getByRole('group', { name: 'Queued comparison players' });
    assert.equal(
      tablist.parentElement,
      queuedGroup.parentElement,
      'Mode tabs and queued player controls should share one merged toolbar row',
    );
    assert.match(tablist.parentElement?.className ?? '', /\blg:flex-row\b/);

    // All 3 queued removal buttons use uniform rounded-lg corners and compact surnames while preserving full-name aria-labels
    const removeButtons = [
      within(queuedGroup).getByRole('button', { name: 'Remove Luca Vermeulen from comparison' }),
      within(queuedGroup).getByRole('button', { name: 'Remove Niels De Smet from comparison' }),
      within(queuedGroup).getByRole('button', { name: 'Remove Bram Peeters from comparison' }),
    ];
    for (const btn of removeButtons) {
      assert.match(btn.className, /\brounded-lg\b/);
      assert.doesNotMatch(btn.className, /\brounded-full\b/);
    }
    assert.equal(removeButtons[0]?.textContent?.trim(), 'Vermeulen');
    assert.equal(removeButtons[1]?.textContent?.trim(), 'De Smet');
    assert.equal(removeButtons[2]?.textContent?.trim(), 'Peeters');

    const clearBtn = within(queuedGroup).getByRole('button', { name: 'Clear' });
    assert.match(clearBtn.className, /\brounded-lg\b/);

    // HeadToHeadPanel receives compactDesktop
    assert.ok(
      dialog.querySelector('.lg\\:space-y-2'),
      'Expected compactDesktop classes inside HeadToHeadPanel',
    );

    // Removing to 2 and 1 players keeps uniform rounded-lg controls; Clear closes tray
    fireEvent.click(removeButtons[2]!);
    assert.equal(
      within(queuedGroup).queryByRole('button', { name: 'Remove Bram Peeters from comparison' }),
      null,
    );
    fireEvent.click(removeButtons[1]!);
    assert.ok(
      within(queuedGroup).getByRole('button', { name: 'Remove Luca Vermeulen from comparison' }),
    );
    fireEvent.click(clearBtn);
    assert.equal(screen.queryByRole('dialog', { name: 'Multi-player comparison' }), null);
  });
});
