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
  within,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentMatch, makeComponentSquad } from '../test/componentFixtures';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import type { CustomTacticPreset } from '../services/fmStorage';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { TacticalWarRoom, type TacticsSubTab } from './TacticalWarRoom';

describe('TacticalWarRoom interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders empty state panel when squad is empty and invokes import/sample callbacks', () => {
    let importCalls = 0;
    let sampleCalls = 0;

    render(
      <TacticalWarRoom
        players={[]}
        saveDate="--"
        nextFixture="--"
        clubName="Awaiting .fm Save"
        onRequestImport={() => {
          importCalls += 1;
        }}
        onTrySampleClub={() => {
          sampleCalls += 1;
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Import|Open Hub/i }));
    assert.equal(importCalls, 1);

    fireEvent.click(screen.getByRole('button', { name: 'Try Sample Club' }));
    assert.equal(sampleCalls, 1);
  });

  test('switches formation presets, custom tactic presets, sub-tabs, export tactic, and Touchline View checklist', async () => {
    const squad = makeComponentSquad();
    const matches = [makeComponentMatch()];
    const shapeChanges: FormationPresetKey[] = [];
    const presetChanges: string[] = [];
    const subTabChanges: TacticsSubTab[] = [];
    let exportCalls = 0;

    const customPresets: CustomTacticPreset[] = [
      { id: 'home', name: 'Home', shape: '4-3-3 DM Wide', slots: [] },
      { id: 'away', name: 'Away', shape: '4-2-3-1 DM AM Wide', slots: [] },
    ];

    render(
      <TacticalWarRoom
        players={squad}
        matches={matches}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        activeShape="4-3-3 DM Wide"
        customTacticPresets={customPresets}
        activeTacticPresetId="home"
        onChangeShape={(shape) => {
          shapeChanges.push(shape);
        }}
        onSelectTacticPreset={(id) => {
          presetChanges.push(id);
        }}
        onSubTabChange={(tab) => {
          subTabChanges.push(tab);
        }}
        onOpenShareTactics={() => {
          exportCalls += 1;
        }}
      />,
    );

    // Formation preset select triggers onChangeShape
    const formationSelect = screen.getAllByLabelText(
      'Formation preset shape',
    )[0] as HTMLSelectElement;
    fireEvent.change(formationSelect, { target: { value: '4-2-3-1 DM AM Wide' } });
    assert.deepEqual(shapeChanges, ['4-2-3-1 DM AM Wide']);

    // Named tactic preset switcher triggers onSelectTacticPreset
    const awayPresetBtn = screen.getAllByRole('button', { name: 'Away' })[0];
    fireEvent.click(awayPresetBtn);
    assert.deepEqual(presetChanges, ['away']);

    // Export Tactic CTA triggers onOpenShareTactics
    fireEvent.click(screen.getAllByRole('button', { name: 'Export Tactic' })[0]);
    assert.equal(exportCalls, 1);

    // Switch to Match Prep sub-tab and enable Touchline View (Matchday Companion)
    fireEvent.click(screen.getByRole('tab', { name: 'Match Prep' }));
    assert.deepEqual(subTabChanges, ['prep']);

    const touchlineBtn = screen.getByRole('button', { name: 'Touchline View' });
    fireEvent.click(touchlineBtn);
    assert.ok(screen.getByRole('button', { name: 'Back to Matchday Prep' }));

    // Wait for lazy MatchdayCompanionView to render its checklist checkboxes
    await waitFor(() => {
      const checkboxes = screen.getAllByRole('checkbox');
      assert.ok(checkboxes.length > 0);
    });
    const firstChecklistBox = screen.getAllByRole('checkbox')[0];
    const wasChecked = firstChecklistBox.getAttribute('aria-checked') === 'true';
    fireEvent.click(firstChecklistBox);
    assert.equal(firstChecklistBox.getAttribute('aria-checked'), String(!wasChecked));

    // Switch to Set Pieces sub-tab and wait for lazy panel to settle
    fireEvent.click(screen.getByRole('tab', { name: 'Set Pieces' }));
    assert.deepEqual(subTabChanges, ['prep', 'setpieces']);
    await waitFor(
      () => {
        assert.ok(screen.getAllByText(/Set Pieces|Corner|Free Kick/i).length > 0);
      },
      { timeout: 3000 },
    );
  });

  test('renders Set Pieces sub-tab with h1 landmark when hydratedFmSave has no decodedPayload', async () => {
    const squad = makeComponentSquad();
    const seededSaveWithoutDecodedPayload = {
      fastSync: false,
      decodedPayload: undefined,
    } as unknown as React.ComponentProps<typeof TacticalWarRoom>['hydratedFmSave'];

    render(
      <TacticalWarRoom
        players={squad}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        hydratedFmSave={seededSaveWithoutDecodedPayload}
        initialSubTab="setpieces"
      />,
    );

    const heading = screen.getByRole('heading', { level: 1 });
    assert.equal(heading.textContent, 'Tactics: Set Pieces');

    await waitFor(
      () => {
        assert.ok(screen.getAllByText(/Top Aerial Threats|Corner|Free Kick/i).length > 0);
      },
      { timeout: 3000 },
    );
    assert.equal(screen.queryByRole('alert'), null);
  });

  test('R437: passes onTrySampleClub and isLoadingSampleClub to Match Prep and Set Pieces empty states', async () => {
    let sampleCalls = 0;
    let importCalls = 0;

    const { rerender } = render(
      <TacticalWarRoom
        players={[]}
        saveDate="--"
        nextFixture="--"
        clubName="Awaiting .fm Save"
        initialSubTab="prep"
        onRequestImport={() => {
          importCalls += 1;
        }}
        onTrySampleClub={() => {
          sampleCalls += 1;
        }}
      />,
    );

    const prepPanel = harness.document.getElementById('tactics-views-panel-prep');
    assert.ok(prepPanel);
    const prepSampleBtn = await within(prepPanel).findByRole('button', { name: 'Try Sample Club' });
    fireEvent.click(prepSampleBtn);
    assert.equal(sampleCalls, 1);

    fireEvent.click(within(prepPanel).getByRole('button', { name: /Import|Open Hub/i }));
    assert.equal(importCalls, 1);

    // Switch to Set Pieces sub-tab and verify Try Sample Club is wired
    fireEvent.click(screen.getByRole('tab', { name: 'Set Pieces' }));
    const setPiecesPanel = await waitFor(() => {
      const el = harness.document.getElementById('tactics-views-panel-setpieces');
      assert.ok(el);
      return el;
    });
    const spSampleBtn = await within(setPiecesPanel).findByRole('button', {
      name: 'Try Sample Club',
    });
    fireEvent.click(spSampleBtn);
    assert.equal(sampleCalls, 2);

    // Demo Mode: omitting onTrySampleClub hides Try Sample Club on Set Pieces empty state
    rerender(
      <TacticalWarRoom
        players={[]}
        saveDate="--"
        nextFixture="--"
        clubName="Awaiting .fm Save"
        initialSubTab="setpieces"
        onRequestImport={() => {
          importCalls += 1;
        }}
      />,
    );
    assert.equal(within(setPiecesPanel).queryByRole('button', { name: 'Try Sample Club' }), null);
  });

  test('R594: styles Export Tactic and inactive Touchline View in neutral slate with a conditional desktop divider', () => {
    const squad = makeComponentSquad();

    const { rerender } = render(
      <TacticalWarRoom
        players={squad}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        initialSubTab="prep"
        onOpenShareTactics={() => {}}
      />,
    );

    const exportBtn = screen.getAllByRole('button', { name: 'Export Tactic' })[0];
    assert.ok(exportBtn.className.includes('border-slate-700'));
    assert.ok(exportBtn.className.includes('bg-slate-900'));
    assert.ok(!exportBtn.className.includes('emerald'));

    const touchlineBtn = screen.getByRole('button', { name: 'Touchline View' });
    assert.ok(touchlineBtn.className.includes('border-slate-700'));
    assert.ok(touchlineBtn.className.includes('bg-slate-900'));
    assert.ok(touchlineBtn.className.includes('px-3'));
    assert.ok(touchlineBtn.className.includes('desktop-shell:min-h-[36px]'));
    assert.ok(!touchlineBtn.className.includes('emerald'));

    const divider = screen.getByTestId('tactics-header-actions-divider');
    assert.equal(divider.getAttribute('aria-hidden'), 'true');
    assert.ok(divider.className.includes('hidden'));
    assert.ok(divider.className.includes('desktop-shell:block'));
    assert.ok(divider.className.includes('h-5'));
    assert.ok(divider.className.includes('w-px'));

    // R769: Active Touchline View uses canonical translucent emerald outline
    fireEvent.click(touchlineBtn);
    const activeTouchlineBtn = screen.getByRole('button', { name: 'Back to Matchday Prep' });
    assert.ok(activeTouchlineBtn.className.includes('bg-emerald-500/15'));
    assert.ok(activeTouchlineBtn.className.includes('border-emerald-500/40'));
    assert.ok(!activeTouchlineBtn.className.includes('bg-emerald-700'));

    // Divider is omitted on Pitch XI when onOpenShareTactics is undefined
    rerender(
      <TacticalWarRoom
        players={squad}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        initialSubTab="pitch"
      />,
    );
    assert.equal(screen.queryByTestId('tactics-header-actions-divider'), null);

    // Divider is omitted when squad is empty even if onOpenShareTactics is provided
    rerender(
      <TacticalWarRoom
        players={[]}
        saveDate="--"
        nextFixture="--"
        clubName="Awaiting .fm Save"
        initialSubTab="prep"
        onOpenShareTactics={() => {}}
      />,
    );
    assert.equal(screen.queryByTestId('tactics-header-actions-divider'), null);
  });

  test('R672: emits workspace_subtab_viewed once per real Tactics sub-tab transition and ignores initial mount and no-op clicks', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r671_tactics_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      render(
        <TacticalWarRoom
          players={makeComponentSquad()}
          saveDate="14/03/2027"
          nextFixture="vs Lommel SK (H)"
          clubName="KVV Zelzate"
          initialSubTab="pitch"
        />,
      );

      // Initial mount emits nothing
      assert.equal(captured.length, 0);

      // Clicking already-active Pitch XI tab is a no-op
      fireEvent.click(screen.getByRole('tab', { name: 'Pitch XI' }));
      assert.equal(captured.length, 0);

      // Real transitions to Match Prep and Set Pieces
      fireEvent.click(screen.getByRole('tab', { name: 'Match Prep' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Match Prep' }));
      fireEvent.click(screen.getByRole('tab', { name: 'Set Pieces' }));

      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'tactics', subtab: 'prep' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'tactics', subtab: 'setpieces' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R713: emits workspace_subtab_viewed once on mount when TacticalWarRoom opens on non-default initialSubTab', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r713_tactics_deeplink_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const first = render(
        <TacticalWarRoom
          players={makeComponentSquad()}
          saveDate="14/03/2027"
          nextFixture="vs Lommel SK (H)"
          clubName="KVV Zelzate"
          initialSubTab="prep"
        />,
      );

      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'tactics', subtab: 'prep' },
        },
      ]);
      first.unmount();

      render(
        <TacticalWarRoom
          players={makeComponentSquad()}
          saveDate="14/03/2027"
          nextFixture="vs Lommel SK (H)"
          clubName="KVV Zelzate"
          initialSubTab="setpieces"
        />,
      );

      assert.deepEqual(captured, [
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'tactics', subtab: 'prep' },
        },
        {
          event: 'workspace_subtab_viewed',
          properties: { app_version: '1.0.0', workspace: 'tactics', subtab: 'setpieces' },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('deduplicates TacticalWarRoom non-default sub-tab mount telemetry across remounts until Tactics request ID advances', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');
    const { advanceTacticsMountRequestId } = await import('../hooks/useSubtabTelemetry');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_tactics_mount_dedup_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      // 1. First mount on 'prep' emits once
      const firstPrep = render(
        <TacticalWarRoom
          players={makeComponentSquad()}
          saveDate="14/03/2027"
          nextFixture="vs Lommel SK (H)"
          clubName="KVV Zelzate"
          initialSubTab="prep"
        />,
      );
      assert.equal(captured.length, 1);
      assert.equal(captured[0].properties?.subtab, 'prep');
      firstPrep.unmount();

      // 2. Remount on 'prep' (e.g. snapshotResetNonce change) without advancing request ID emits zero duplicates
      const remountedPrep = render(
        <TacticalWarRoom
          players={makeComponentSquad()}
          saveDate="14/03/2027"
          nextFixture="vs Lommel SK (H)"
          clubName="KVV Zelzate"
          initialSubTab="prep"
        />,
      );
      assert.equal(captured.length, 1);
      remountedPrep.unmount();

      // 3. Advancing Tactics request ID (explicit navigation) allows one new emission
      advanceTacticsMountRequestId();
      const explicitPrep = render(
        <TacticalWarRoom
          players={makeComponentSquad()}
          saveDate="14/03/2027"
          nextFixture="vs Lommel SK (H)"
          clubName="KVV Zelzate"
          initialSubTab="prep"
        />,
      );
      assert.equal(captured.length, 2);
      assert.equal(captured[1].properties?.subtab, 'prep');

      // 4. Manual click to 'setpieces' emits once and records the current key, so a subsequent remount emits zero duplicates
      const setPiecesTab = explicitPrep.container.querySelector(
        '[role="tab"][id$="-setpieces"]',
      ) as HTMLButtonElement | null;
      assert.ok(setPiecesTab, 'Expected Set Pieces tab button');
      fireEvent.click(setPiecesTab);
      assert.equal(captured.length, 3);
      assert.equal(captured[2].properties?.subtab, 'setpieces');
      explicitPrep.unmount();

      const remountedSetPieces = render(
        <TacticalWarRoom
          players={makeComponentSquad()}
          saveDate="14/03/2027"
          nextFixture="vs Lommel SK (H)"
          clubName="KVV Zelzate"
          initialSubTab="setpieces"
        />,
      );
      assert.equal(captured.length, 3);
      remountedSetPieces.unmount();
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R824: conditionally mounts pitch panel, skips solveBestXi on setpieces, and isolates companion interactions from TacticalWarRoom', async () => {
    const squad = makeComponentSquad();
    let warRoomRenderCount = 0;
    const spiedCustomSlot = {
      slotId: 'ST_0',
      ipRole: 'Advanced Forward',
      oopRole: 'Pressing Forward',
      playerId: squad[0]?.id,
    };
    Object.defineProperty(spiedCustomSlot, 'slotId', {
      enumerable: true,
      configurable: true,
      get() {
        warRoomRenderCount += 1;
        return 'ST_0';
      },
    });

    let suspensionReads = 0;
    const spiedSuspension = {
      playerUid: squad[0]?.uid ?? 1,
      playerName: squad[0]?.name ?? 'Player',
      competitionName: 'League',
      matchesRemaining: 1,
      reason: 'Yellow card accumulation',
      scope: 'league' as const,
    };
    Object.defineProperty(spiedSuspension, 'matchesRemaining', {
      enumerable: true,
      configurable: true,
      get() {
        suspensionReads += 1;
        return 1;
      },
    });

    // 1. Opening on setpieces skips pitch panel mount AND skips solveBestXi
    const setPiecesView = render(
      <TacticalWarRoom
        players={squad}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        initialSubTab="setpieces"
        customSlots={[spiedCustomSlot]}
        activeSuspensions={[spiedSuspension]}
      />,
    );
    assert.ok(
      screen.queryByLabelText('Formation preset shape') === null,
      'Pitch panel must not mount when initialSubTab is setpieces',
    );
    assert.equal(
      suspensionReads,
      0,
      'Opening on setpieces must skip solveBestXi until switching to pitch or prep',
    );
    await waitFor(() => {
      assert.ok(screen.getAllByText(/Set Pieces|Corner|Free Kick/i).length > 0);
    });
    setPiecesView.unmount();

    // 2. Opening on prep does not mount pitch panel, and companion toggles/checklist clicks trigger 0 TacticalWarRoom re-renders
    warRoomRenderCount = 0;
    suspensionReads = 0;
    render(
      <TacticalWarRoom
        players={squad}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        initialSubTab="prep"
        customSlots={[spiedCustomSlot]}
        activeSuspensions={[spiedSuspension]}
      />,
    );

    assert.ok(
      screen.queryByLabelText('Formation preset shape') === null,
      'Pitch panel must not mount when initialSubTab is prep',
    );
    assert.ok(suspensionReads > 0, 'Opening on prep should run solveBestXi for Match Prep');

    const rendersAfterMount = warRoomRenderCount;
    assert.ok(rendersAfterMount >= 1);

    // Toggle Touchline View ON
    fireEvent.click(screen.getByRole('button', { name: 'Touchline View' }));
    assert.ok(screen.getByRole('button', { name: 'Back to Matchday Prep' }));
    assert.equal(
      warRoomRenderCount,
      rendersAfterMount,
      'Toggling Touchline View must not re-render TacticalWarRoom',
    );

    // Wait for MatchdayCompanionView checklist and toggle an item
    await waitFor(() => {
      assert.ok(screen.getAllByRole('checkbox').length > 0);
    });
    const firstBox = screen.getAllByRole('checkbox')[0];
    assert.equal(firstBox.getAttribute('aria-checked'), 'false');
    fireEvent.click(firstBox);
    assert.equal(firstBox.getAttribute('aria-checked'), 'true');
    assert.equal(
      warRoomRenderCount,
      rendersAfterMount,
      'Checklist click in MatchdayCompanionView must not re-render TacticalWarRoom',
    );

    // Switching to pitch and back to prep preserves companion checklist state
    fireEvent.click(screen.getByRole('tab', { name: 'Pitch XI' }));
    assert.ok(screen.getAllByLabelText('Formation preset shape').length > 0);
    fireEvent.click(screen.getByRole('tab', { name: 'Match Prep' }));
    assert.equal(screen.getAllByRole('checkbox')[0].getAttribute('aria-checked'), 'true');
  });

  test('R842: collapses Last Match Tactic Blueprint on desktop by default and mounts it on toggle click', async () => {
    const squad = makeComponentSquad();
    const hydratedSave = {
      clubName: 'FC Northbridge',
      saveDateLabel: '14/11/2026',
      players: squad,
      lastMatchTactic: {
        tacticName: 'Northbridge 4-3-3 High Press',
        inPossessionFormation: '4-3-3 DM Wide',
        outOfPossessionFormation: '4-1-4-1 DM Wide',
        mentality: 'Positive',
        tacticalEffectivenessScore: 72,
        teamInstructions: {
          inPossession: ['Shorter Passing'],
          inTransition: ['Counter-Press'],
          outOfPossession: ['High Press'],
        },
        starters: squad.slice(0, 11).map((p, idx) => ({
          slotIndex: idx,
          position: p.position.split(',')[0].trim() || 'MC',
          playerName: p.name,
          playerId: p.id,
          inPossessionRole: 'Central Midfielder',
          outOfPossessionRole: 'Central Midfielder',
          instructions: [],
        })),
        diagnostics: [],
      },
      decodedPayload: {
        tactics: [
          {
            name: 'Northbridge 4-3-3 High Press',
            inPossessionFormation: '4-3-3 DM Wide',
            outOfPossessionFormation: '4-1-4-1 DM Wide',
            mentality: 'Positive',
          },
        ],
      },
    } as unknown as React.ComponentProps<typeof TacticalWarRoom>['hydratedFmSave'];

    render(
      <TacticalWarRoom
        players={squad}
        saveDate="14/11/2026"
        nextFixture="vs Westvale Athletic (H)"
        clubName="FC Northbridge"
        hydratedFmSave={hydratedSave}
      />,
    );

    const toggleBtn = screen.getByRole('button', { name: /Last Match Tactic Blueprint/i });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(toggleBtn.getAttribute('aria-controls'), 'last-match-tactic-blueprint-panel');
    assert.equal(toggleBtn.className.includes('desktop-shell:hidden'), false);
    assert.match(
      toggleBtn.textContent ?? '',
      /Northbridge 4-3-3 High Press · 4-3-3 DM Wide · Positive · 72\/100/,
    );
    assert.ok(within(toggleBtn).getByText('View'));

    // Card is not mounted until expanded
    assert.equal(
      harness.document.querySelector(
        'section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]',
      ),
      null,
    );

    // Clicking expands and mounts LastMatchTacticBlueprintCard
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(within(toggleBtn).getByText('Hide'));
    await waitFor(() => {
      assert.ok(
        harness.document.querySelector(
          'section[aria-label="Last Game and Active FM27 Save Tactic Blueprint"]',
        ),
        'Expected LastMatchTacticBlueprintCard to mount after clicking View',
      );
    });

    // Switching sub-tabs resets disclosure back to collapsed
    fireEvent.click(screen.getByRole('tab', { name: 'Match Prep' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Pitch XI' }));
    const resetToggleBtn = screen.getByRole('button', { name: /Last Match Tactic Blueprint/i });
    assert.equal(resetToggleBtn.getAttribute('aria-expanded'), 'false');
  });

  test('activates Matchday Companion Touchline View directly from matchdayCompanionRequest, supports re-activation, clean remount, and empty-squad fallback', async () => {
    const squad = makeComponentSquad();
    const matches = [makeComponentMatch()];
    const consumedRequestIds: number[] = [];

    const { rerender, unmount } = render(
      <TacticalWarRoom
        players={squad}
        matches={matches}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        activeShape="4-3-3 DM Wide"
        initialSubTab="prep"
        matchdayCompanionRequest={{ requestId: 1 }}
        onConsumeMatchdayCompanionRequest={(id) => {
          consumedRequestIds.push(id);
        }}
      />,
    );

    // 1. Initial activation opens Touchline View directly and consumes request 1
    assert.ok(screen.getByRole('button', { name: 'Back to Matchday Prep' }));
    assert.deepEqual(consumedRequestIds, [1]);
    await waitFor(() => {
      assert.ok(screen.getAllByRole('checkbox').length > 0);
    });

    // 2. Exiting Touchline View and dispatching a new request re-activates Touchline View
    fireEvent.click(screen.getByRole('button', { name: 'Back to Matchday Prep' }));
    assert.ok(screen.getByRole('button', { name: 'Touchline View' }));

    rerender(
      <TacticalWarRoom
        players={squad}
        matches={matches}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        activeShape="4-3-3 DM Wide"
        initialSubTab="prep"
        matchdayCompanionRequest={{ requestId: 2 }}
        onConsumeMatchdayCompanionRequest={(id) => {
          consumedRequestIds.push(id);
        }}
      />,
    );
    assert.ok(screen.getByRole('button', { name: 'Back to Matchday Prep' }));
    assert.deepEqual(consumedRequestIds, [1, 2]);
    unmount();

    // 3. Clean remount without a pending request lands on Match Prep (Touchline View inactive)
    const cleanMount = render(
      <TacticalWarRoom
        players={squad}
        matches={matches}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        activeShape="4-3-3 DM Wide"
        initialSubTab="prep"
        matchdayCompanionRequest={null}
        onConsumeMatchdayCompanionRequest={(id) => {
          consumedRequestIds.push(id);
        }}
      />,
    );
    assert.ok(screen.getByRole('button', { name: 'Touchline View' }));
    assert.equal(screen.queryByRole('button', { name: 'Back to Matchday Prep' }), null);
    assert.deepEqual(consumedRequestIds, [1, 2]);
    cleanMount.unmount();

    // 4. Empty squad renders empty state safely while still consuming the pending request
    const emptyMount = render(
      <TacticalWarRoom
        players={[]}
        matches={[]}
        saveDate="14/03/2027"
        nextFixture="vs Lommel SK (H)"
        clubName="KVV Zelzate"
        activeShape="4-3-3 DM Wide"
        initialSubTab="prep"
        matchdayCompanionRequest={{ requestId: 3 }}
        onConsumeMatchdayCompanionRequest={(id) => {
          consumedRequestIds.push(id);
        }}
      />,
    );
    assert.deepEqual(consumedRequestIds, [1, 2, 3]);
    assert.equal(screen.queryByRole('button', { name: 'Back to Matchday Prep' }), null);
    assert.equal(screen.queryAllByRole('checkbox').length, 0);
    emptyMount.unmount();
  });

  test('R959: injectLazyModuleFault covers all 5 untested TacticalWarRoom lazy panels with Reload View recovery', async () => {
    const origError = console.error;
    console.error = () => {};
    const players = makeComponentSquad();
    const matches = [makeComponentMatch()];
    const hydratedFmSave = {
      lastMatchTactic: {
        tacticName: 'Vertical Tiki-Taka',
        inPossessionFormation: '4-3-3 DM Wide',
        outOfPossessionFormation: '4-4-2',
        mentality: 'Positive',
        inPossessionInstructions: ['Shorter Passing'],
        inTransitionInstructions: ['Counter-Press'],
        outOfPossessionInstructions: ['High Press'],
        tacticalEffectivenessScore: 78,
        startingXi: [],
      },
      decodedPayload: {
        tactics: [],
      },
    } as unknown as Parameters<typeof TacticalWarRoom>[0]['hydratedFmSave'];

    const cases: Array<{
      key: string;
      scopeLabel: string;
      initialSubTab: TacticsSubTab;
      openLastMatch?: boolean;
      openCompanion?: boolean;
    }> = [
      {
        key: 'TacticalWarRoom:LastMatchTacticBlueprintCard',
        scopeLabel: 'Last Match Blueprint',
        initialSubTab: 'pitch',
        openLastMatch: true,
      },
      {
        key: 'TacticalWarRoom:PlayVsInstructionsCard',
        scopeLabel: 'Play vs Instructions',
        initialSubTab: 'pitch',
      },
      {
        key: 'TacticalWarRoom:MatchPrepCard',
        scopeLabel: 'Match Prep',
        initialSubTab: 'prep',
      },
      {
        key: 'TacticalWarRoom:MatchdayCompanionView',
        scopeLabel: 'Matchday Touchline Companion',
        initialSubTab: 'prep',
        openCompanion: true,
      },
      {
        key: 'TacticalWarRoom:SetPiecesAndTraining',
        scopeLabel: 'Set Pieces',
        initialSubTab: 'setpieces',
      },
    ];

    try {
      for (const spec of cases) {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: spec.key,
          error: new Error(`Simulated ${spec.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        const view = render(
          <TacticalWarRoom
            players={players}
            matches={matches}
            saveDate="14/03/2027"
            nextFixture="vs Lommel SK (H)"
            clubName="KVV Zelzate"
            activeShape="4-3-3 DM Wide"
            initialSubTab={spec.initialSubTab}
            hydratedFmSave={hydratedFmSave}
            matchdayCompanionRequest={spec.openCompanion ? { requestId: 959 } : null}
            onConsumeMatchdayCompanionRequest={() => {}}
          />,
        );

        if (spec.openLastMatch) {
          fireEvent.click(screen.getByRole('button', { name: /Last Match Tactic Blueprint/i }));
        }

        const fallbackPattern = new RegExp(
          `${spec.scopeLabel} encountered an unexpected data issue`,
          'i',
        );
        await waitFor(
          () => {
            assert.ok(
              screen.getByText(fallbackPattern),
              `Expected LazyBoundary fallback for ${spec.key}`,
            );
          },
          { timeout: 5000 },
        );

        clearFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(
          () => {
            assert.equal(
              screen.queryByText(fallbackPattern),
              null,
              `Expected ${spec.key} to recover cleanly after Reload View`,
            );
          },
          { timeout: 5000 },
        );

        view.unmount();
      }
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
