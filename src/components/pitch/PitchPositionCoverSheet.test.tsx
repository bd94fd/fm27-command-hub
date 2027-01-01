/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../../test/domTestHarness';
import { makeComponentPlayer } from '../../test/componentFixtures';
import type { PlayerRecord } from '../../types/fm27';
import type { RecruitmentTarget } from '../../types/fmSave';
import type { SolvedSlot } from '../../utils/bestXiSolver';
import type { PositionCoverCandidate } from '../../utils/pitchLensHelpers';
import { findShortlistCoverTargets } from '../../utils/pitchShortlistCover';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../../utils/lazyModuleCache';
import { PitchPositionCoverSheet } from './PitchPositionCoverSheet';

function makeSlot(withPlayer = true): SolvedSlot {
  const starter = makeComponentPlayer({
    id: 'st-1',
    uid: 3001,
    name: 'Sam Peeters',
    position: 'ST (C)',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
  });
  return {
    slotId: 'ST',
    label: 'ST',
    positionGroup: 'FWD',
    flank: 'C',
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Centre Forward',
    player: withPlayer ? starter : null,
    ipFitPct: 84,
    oopFitPct: 80,
    combinedFitPct: 82,
    isNaturalPosition: true,
    warnings: [],
    x: 50,
    y: 16,
  } as SolvedSlot;
}

describe('R723 PitchPositionCoverSheet interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when closed or slot is undefined, and renders empty-cover state', () => {
    const view = render(
      <PitchPositionCoverSheet
        isOpen={false}
        onClose={() => {}}
        slot={makeSlot()}
        candidates={[]}
      />,
    );
    assert.equal(screen.queryByRole('dialog'), null);

    view.rerender(
      <PitchPositionCoverSheet
        isOpen={true}
        onClose={() => {}}
        slot={makeSlot(false)}
        candidates={[]}
      />,
    );
    assert.ok(screen.getByText(/Available Cover for ST/i));
    assert.ok(screen.getByText(/No additional squad cover found/i));
  });

  test('supports slot swaps with readOnly gating, player selection, shortlist navigation, and lazy QuickCompareSheet overlays', async () => {
    const coverPlayer = makeComponentPlayer({
      id: 'st-2',
      uid: 3002,
      name: 'Bram Verhoeven',
      position: 'ST (C)',
    });
    const outOfPosCover = makeComponentPlayer({
      id: 'am-2',
      uid: 3003,
      name: 'Niels Claeys',
      position: 'AM (C)',
    });

    const candidates: PositionCoverCandidate[] = [
      {
        player: coverPlayer,
        isNaturalPosition: true,
        combinedFitPct: 79,
      } as PositionCoverCandidate,
      {
        player: outOfPosCover,
        isNaturalPosition: false,
        combinedFitPct: 70,
      } as PositionCoverCandidate,
    ];

    const recruitmentTargets: RecruitmentTarget[] = [
      {
        uid: 9001,
        name: 'Kobe De Smet',
        age: 21,
        nationality: 'BEL',
        primaryPosition: 'ST (C)',
        currentClub: 'KSC Lokeren',
        shortlistOrigin: 'in_game_shortlist',
        currentWagePw: 1400,
        transferValue: 350000,
        isFreeAgent: false,
        contractExpiryMonths: 10,
        demandedWageEur: 1500,
        attributes: {
          pace: 17,
          acceleration: 17,
          finishing: 17,
          offTheBall: 17,
          composure: 16,
          firstTouch: 16,
          decisions: 16,
          workRate: 16,
          stamina: 16,
          anticipation: 16,
          dribbling: 16,
          agility: 16,
        },
      },
      {
        uid: 9002,
        name: 'Lucas Maes',
        age: 22,
        nationality: 'BEL',
        primaryPosition: 'ST (C)',
        currentClub: '',
        shortlistOrigin: 'in_game_shortlist',
        currentWagePw: 0,
        transferValue: 0,
        isFreeAgent: true,
        contractExpiryMonths: 0,
        demandedWageEur: 1100,
        attributes: {
          pace: 14,
          acceleration: 14,
          finishing: 14,
          offTheBall: 14,
          composure: 13,
          firstTouch: 13,
          decisions: 13,
        },
      },
      {
        uid: 9003,
        name: 'Daan Willems',
        age: 23,
        nationality: 'BEL',
        primaryPosition: 'ST (C)',
        currentClub: 'SK Beveren',
        shortlistOrigin: 'in_game_shortlist',
        currentWagePw: 1000,
        transferValue: 250000,
        isFreeAgent: false,
        contractExpiryMonths: 12,
        demandedWageEur: 1200,
        attributes: {
          pace: 13,
          acceleration: 13,
          finishing: 13,
          offTheBall: 13,
        },
      },
    ];

    const swapped: string[] = [];
    const selected: PlayerRecord[] = [];
    const openedShortlistFor: SolvedSlot[] = [];
    let closedCount = 0;

    const slot: SolvedSlot = {
      ...makeSlot(true),
      positionGroup: 'Striker',
      combinedFitPct: 70,
    };

    // 1. readOnly=true hides Swap buttons
    const view = render(
      <PitchPositionCoverSheet
        isOpen={true}
        onClose={() => {
          closedCount += 1;
        }}
        slot={slot}
        candidates={candidates}
        recruitmentTargets={recruitmentTargets}
        readOnly={true}
        onSwapIntoSlot={(id) => swapped.push(id)}
        onSelectPlayer={(p) => selected.push(p)}
        onOpenFullShortlistForSlot={(s) => openedShortlistFor.push(s)}
      />,
    );
    assert.equal(screen.queryByRole('button', { name: /Swap into ST/i }), null);
    assert.ok(screen.getAllByText(/\+\d+% vs Starter/).length >= 1);
    assert.ok(screen.getAllByText(/Free Agent/).length >= 1);

    // 2. readOnly=false exposes Swap buttons and triggers onSwapIntoSlot + onClose
    view.rerender(
      <PitchPositionCoverSheet
        isOpen={true}
        onClose={() => {
          closedCount += 1;
        }}
        slot={slot}
        candidates={candidates}
        recruitmentTargets={recruitmentTargets}
        readOnly={false}
        onSwapIntoSlot={(id) => swapped.push(id)}
        onSelectPlayer={(p) => selected.push(p)}
        onOpenFullShortlistForSlot={(s) => openedShortlistFor.push(s)}
      />,
    );

    const swapButtons = screen.getAllByRole('button', { name: /Swap into ST/i });
    assert.equal(swapButtons.length, 2);
    fireEvent.click(swapButtons[0]!);
    assert.deepEqual(swapped, ['st-2']);
    assert.equal(closedCount, 1);

    // 3. Clicking a squad cover card invokes onSelectPlayer + onClose
    fireEvent.click(screen.getByText('Bram Verhoeven'));
    assert.equal(selected.length, 1);
    assert.equal(selected[0]!.id, 'st-2');

    // 4. Open squad QuickCompareSheet via MobilePlayerCard VS button
    const vsButtons = screen.getAllByRole('button', { name: /Compare/i });
    fireEvent.click(vsButtons[0]!);
    await waitFor(() => {
      assert.ok(screen.getByRole('dialog', { name: /Compare Sam Peeters versus Bram Verhoeven/i }));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close comparison' }));

    // 5. Open shortlist QuickCompareSheet via VS Starter button
    fireEvent.click(
      screen.getByRole('button', { name: /VS Starter: compare Kobe De Smet with Sam Peeters/i }),
    );
    await waitFor(() => {
      assert.ok(screen.getByRole('dialog', { name: /Compare Kobe De Smet/i }));
    });
    const closeShortlistCompareBtns = screen.getAllByRole('button', { name: /Close/i });
    fireEvent.click(closeShortlistCompareBtns[closeShortlistCompareBtns.length - 1]!);

    // 6. Open Full Shortlist for slot button invokes callback + onClose
    fireEvent.click(screen.getByRole('button', { name: /Open Full Shortlist for ST/i }));
    assert.equal(openedShortlistFor.length, 1);
    assert.equal(openedShortlistFor[0]!.slotId, 'ST');
  });

  test('R750: computes shortlist cover targets internally when recruitmentTargets is passed without precomputed shortlistCandidates', () => {
    const slot: SolvedSlot = {
      ...makeSlot(true),
      positionGroup: 'Striker',
    };
    const target: RecruitmentTarget = {
      uid: 9101,
      name: 'Wout Vermeulen',
      age: 22,
      nationality: 'BEL',
      primaryPosition: 'ST (C)',
      currentClub: 'KV Kortrijk',
      shortlistOrigin: 'in_game_shortlist',
      currentWagePw: 1200,
      transferValue: 400000,
      isFreeAgent: false,
      contractExpiryMonths: 18,
      demandedWageEur: 1300,
      attributes: {
        pace: 15,
        acceleration: 15,
        finishing: 15,
        offTheBall: 15,
        composure: 14,
        firstTouch: 14,
        decisions: 14,
      },
    };

    render(
      <PitchPositionCoverSheet
        isOpen={true}
        onClose={() => {}}
        slot={slot}
        candidates={[]}
        recruitmentTargets={[target]}
        currencySymbol="€"
      />,
    );

    assert.ok(screen.getByText('Wout Vermeulen'));
    assert.ok(screen.getByText(/Shortlist Fits \(1\)/i));
  });

  test('R782: forwards customRoleWeights into internal shortlist cover target evaluation', () => {
    const slot: SolvedSlot = {
      ...makeSlot(true),
      positionGroup: 'Striker',
      combinedFitPct: 75,
    };
    const target: RecruitmentTarget = {
      uid: 9102,
      name: 'Koen Peeters',
      age: 23,
      nationality: 'BEL',
      primaryPosition: 'ST (C)',
      currentClub: 'KVC Westerlo',
      shortlistOrigin: 'in_game_shortlist',
      currentWagePw: 1200,
      transferValue: 300000,
      isFreeAgent: false,
      contractExpiryMonths: 14,
      demandedWageEur: 1300,
      attributes: {
        pace: 10,
        acceleration: 10,
        finishing: 10,
        offTheBall: 10,
        composure: 10,
        firstTouch: 10,
        decisions: 10,
        jumpingReach: 20,
        strength: 20,
        heading: 20,
      },
    };
    const customRoleWeights = {
      'in::Channel Forward': {
        jumpingReach: 5,
        strength: 5,
        heading: 5,
        pace: 0,
        acceleration: 0,
        finishing: 0,
        offTheBall: 0,
      },
      'out::Pressing Centre Forward': {
        jumpingReach: 5,
        strength: 5,
        heading: 5,
        pace: 0,
        acceleration: 0,
      },
    };

    const unweighted = findShortlistCoverTargets([target], slot, {}, 3, '€');
    const weighted = findShortlistCoverTargets([target], slot, {}, 3, '€', customRoleWeights);
    assert.ok(weighted[0] && unweighted[0]);
    assert.ok(
      weighted[0].combinedFitPct > unweighted[0].combinedFitPct + 10,
      'Custom role weights should substantially lift Koen Peeters fit',
    );

    render(
      <PitchPositionCoverSheet
        isOpen={true}
        onClose={() => {}}
        slot={slot}
        candidates={[]}
        recruitmentTargets={[target]}
        customRoleWeights={customRoleWeights}
        currencySymbol="€"
      />,
    );

    assert.ok(screen.getByText('Koen Peeters'));
    const expectedDelta = weighted[0].combinedFitPct - slot.combinedFitPct;
    assert.ok(
      screen.getByText(new RegExp(`\\+${expectedDelta}% vs Starter`)),
      `Expected custom-weighted +${expectedDelta}% vs Starter delta to render`,
    );
  });

  test('R942: emits tactics_cover_sheet_action for swap, squad compare, shortlist compare, player card select, and full shortlist drilldown', async () => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r942_cover_sheet' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );
    const stripAppVersion = (props?: Record<string, unknown>) => {
      const { app_version: _v, ...rest } = props ?? {};
      return rest;
    };

    try {
      const slot: SolvedSlot = {
        ...makeSlot(true),
        positionGroup: 'Striker',
        combinedFitPct: 70,
      };
      const naturalCover = makeComponentPlayer({
        id: 'st-2',
        uid: 3002,
        name: 'Bram Verhoeven',
        position: 'ST (C)',
      });
      const candidates: PositionCoverCandidate[] = [
        {
          player: naturalCover,
          isNaturalPosition: true,
          combinedFitPct: 79,
        } as PositionCoverCandidate,
      ];
      const recruitmentTargets: RecruitmentTarget[] = [
        {
          uid: 9001,
          name: 'Kobe De Smet',
          age: 21,
          nationality: 'BEL',
          primaryPosition: 'ST (C)',
          currentClub: 'KSC Lokeren',
          shortlistOrigin: 'in_game_shortlist',
          currentWagePw: 1800,
          transferValue: 400_000,
          isFreeAgent: false,
          contractExpiryMonths: 14,
          demandedWageEur: 1800,
          attributes: {
            pace: 17,
            acceleration: 17,
            finishing: 17,
            offTheBall: 17,
            composure: 16,
            firstTouch: 16,
            decisions: 16,
            workRate: 16,
            stamina: 16,
            anticipation: 16,
            dribbling: 16,
            agility: 16,
          },
        },
      ];

      render(
        <PitchPositionCoverSheet
          isOpen={true}
          onClose={() => {}}
          slot={slot}
          candidates={candidates}
          recruitmentTargets={recruitmentTargets}
          onSwapIntoSlot={() => {}}
          onSelectPlayer={() => {}}
          onOpenFullShortlistForSlot={() => {}}
        />,
      );

      captured.length = 0;

      // 1. Select player card
      const playerCardBtn = screen.getByText('Bram Verhoeven').closest('button');
      assert.ok(playerCardBtn, 'Expected Bram Verhoeven player card button');
      fireEvent.click(playerCardBtn);
      // 2. Compare squad cover (VS button on MobilePlayerCard)
      fireEvent.click(screen.getByRole('button', { name: /VS — Compare Bram Verhoeven/i }));
      // 3. Swap into slot
      fireEvent.click(screen.getByRole('button', { name: /Swap into ST/i }));
      // 4. Compare shortlist target against starter
      fireEvent.click(
        screen.getByRole('button', { name: /VS Starter: compare Kobe De Smet with Sam Peeters/i }),
      );
      // 5. Open Full Shortlist for slot
      fireEvent.click(screen.getByRole('button', { name: /Open Full Shortlist for ST/i }));

      const actions = captured
        .filter((e) => e.event === 'tactics_cover_sheet_action')
        .map((e) => stripAppVersion(e.properties));
      assert.deepEqual(actions, [
        { action: 'select_player_card', is_natural_position: true },
        { action: 'compare_squad_cover', is_natural_position: true },
        { action: 'swap_into_slot', is_natural_position: true },
        { action: 'compare_shortlist_target', is_natural_position: true },
        { action: 'open_full_shortlist', shortlist_candidate_count: 1 },
      ]);

      const serialized = JSON.stringify(captured);
      assert.doesNotMatch(serialized, /Bram Verhoeven|Kobe De Smet|Sam Peeters|KSC Lokeren/);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R959: injectLazyModuleFault catches PitchPositionCoverSheet:QuickCompareSheet in OverlayBoundary and recovers via Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'PitchPositionCoverSheet:QuickCompareSheet',
        error: new Error('Simulated QuickCompareSheet chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      const slot = makeSlot(true);
      const naturalCover = makeComponentPlayer({
        id: 'st-2',
        uid: 3002,
        name: 'Bram Verhoeven',
        position: 'ST (C)',
      });
      const candidates: PositionCoverCandidate[] = [
        {
          player: naturalCover,
          isNaturalPosition: true,
          combinedFitPct: 79,
        } as PositionCoverCandidate,
      ];
      render(
        <PitchPositionCoverSheet
          isOpen={true}
          onClose={() => {}}
          slot={slot}
          candidates={candidates}
          recruitmentTargets={[]}
          onSwapIntoSlot={() => {}}
          onSelectPlayer={() => {}}
          onOpenFullShortlistForSlot={() => {}}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /VS — Compare Bram Verhoeven/i }));

      await screen.findByText('Quick Compare could not load', undefined, { timeout: 5000 });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(screen.queryByText('Quick Compare could not load'), null);
        },
        { timeout: 5000 },
      );
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
