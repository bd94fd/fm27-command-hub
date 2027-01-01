/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useState } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentSquad } from '../test/componentFixtures';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import type { PersistedCustomSlot } from '../services/fmStorage';
import { InteractivePitchBuilder, PitchCanvasLayer } from './InteractivePitchBuilder';
import { PitchInspectStrip } from './PitchInspectStrip';
import { PitchBenchRail } from './PitchBenchRail';
import { PitchPositionCoverSheet } from './pitch/PitchPositionCoverSheet';
import { PreMatchDiagnosticsPanel } from './pitch/PreMatchDiagnosticsPanel';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';

interface HarnessStateSnapshot {
  shape: FormationPresetKey;
  customSlots: PersistedCustomSlot[];
  shapeChanges: FormationPresetKey[];
  slotChanges: PersistedCustomSlot[][];
}

function StatefulPitchBuilder({
  initialShape = '4-3-3 DM Wide',
  initialCustomSlots = [],
  initialPlayers,
  onSnapshot,
}: {
  initialShape?: FormationPresetKey;
  initialCustomSlots?: PersistedCustomSlot[];
  initialPlayers?: ReturnType<typeof makeComponentSquad>;
  onSnapshot: (snapshot: HarnessStateSnapshot) => void;
}) {
  const [players] = useState(() => initialPlayers ?? makeComponentSquad());
  const [activeShape, setActiveShape] = useState<FormationPresetKey>(initialShape);
  const [customSlots, setCustomSlots] = useState<PersistedCustomSlot[]>(initialCustomSlots);
  const [applyToAnalystOnly, setApplyToAnalystOnly] = useState(false);
  const [shapeChanges, setShapeChanges] = useState<FormationPresetKey[]>([]);
  const [slotChanges, setSlotChanges] = useState<PersistedCustomSlot[][]>([]);

  const publish = (
    nextShape: FormationPresetKey,
    nextSlots: PersistedCustomSlot[],
    nextShapeChanges: FormationPresetKey[],
    nextSlotChanges: PersistedCustomSlot[][],
  ) => {
    onSnapshot({
      shape: nextShape,
      customSlots: nextSlots,
      shapeChanges: nextShapeChanges,
      slotChanges: nextSlotChanges,
    });
  };

  return (
    <InteractivePitchBuilder
      players={players}
      activeShape={activeShape}
      customSlots={customSlots}
      applyToAnalystOnly={applyToAnalystOnly}
      onChangeShape={(nextShape) => {
        const nextShapeChanges = [...shapeChanges, nextShape];
        setActiveShape(nextShape);
        setShapeChanges(nextShapeChanges);
        publish(nextShape, customSlots, nextShapeChanges, slotChanges);
      }}
      onChangeCustomSlots={(nextSlots) => {
        const nextSlotChanges = [...slotChanges, nextSlots];
        setCustomSlots(nextSlots);
        setSlotChanges(nextSlotChanges);
        publish(activeShape, nextSlots, shapeChanges, nextSlotChanges);
      }}
      onChangeApplyToAnalystOnly={setApplyToAnalystOnly}
    />
  );
}

function getPitchTileBySlotPrefix(doc: Document, slotPrefix: string): HTMLButtonElement {
  const buttons = Array.from(doc.querySelectorAll('button[draggable]')) as HTMLButtonElement[];
  const found = buttons.find((btn) => (btn.title || '').startsWith(`${slotPrefix}:`));
  assert.ok(found, `Expected pitch tile with title prefix "${slotPrefix}:"`);
  return found;
}

describe('InteractivePitchBuilder interactive DOM tests (R410)', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('selects a pitch slot and updates assigned player, IP role, and OOP role via handleUpdateSlot', async () => {
    let latest: HarnessStateSnapshot = {
      shape: '4-3-3 DM Wide',
      customSlots: [],
      shapeChanges: [],
      slotChanges: [],
    };

    render(<StatefulPitchBuilder onSnapshot={(snap) => (latest = snap)} />);

    // Click the ST (C) tile on the pitch
    const stTile = getPitchTileBySlotPrefix(harness.document, 'ST');
    fireEvent.click(stTile);

    const playerSelect = harness.document.getElementById('ip-slot-player') as HTMLSelectElement;
    const ipRoleSelect = harness.document.getElementById('ip-slot-ip-role') as HTMLSelectElement;
    const oopRoleSelect = harness.document.getElementById('ip-slot-oop-role') as HTMLSelectElement;
    assert.ok(playerSelect && ipRoleSelect && oopRoleSelect);

    // Override assigned player to Kobe Wouters (mc-2)
    fireEvent.change(playerSelect, { target: { value: 'mc-2' } });
    await waitFor(() => {
      assert.equal(latest.customSlots.length, 1);
      assert.equal(latest.customSlots[0].playerId, 'mc-2');
    });

    // Change IP role to a different available option
    const nextIpOption = Array.from(ipRoleSelect.options).find(
      (opt) => opt.value !== ipRoleSelect.value,
    );
    assert.ok(nextIpOption, 'Expected an alternate IP role option');
    fireEvent.change(ipRoleSelect, { target: { value: nextIpOption.value } });
    await waitFor(() => {
      const updated = latest.customSlots.find((s) => s.slotId === latest.customSlots[0].slotId);
      assert.equal(updated?.ipRole, nextIpOption.value);
    });

    // Change OOP role to a different available option
    const nextOopOption = Array.from(oopRoleSelect.options).find(
      (opt) => opt.value !== oopRoleSelect.value,
    );
    assert.ok(nextOopOption, 'Expected an alternate OOP role option');
    fireEvent.change(oopRoleSelect, { target: { value: nextOopOption.value } });
    await waitFor(() => {
      const updated = latest.customSlots.find((s) => s.slotId === latest.customSlots[0].slotId);
      assert.equal(updated?.oopRole, nextOopOption.value);
    });
  });

  test('executes swap-mode two-tap clicks (including self-deselect), swaps players via handleSwapSlots, and reverts via handleUndoSwap', async () => {
    let latest: HarnessStateSnapshot = {
      shape: '4-3-3 DM Wide',
      customSlots: [],
      shapeChanges: [],
      slotChanges: [],
    };

    render(<StatefulPitchBuilder onSnapshot={(snap) => (latest = snap)} />);

    const stTileBefore = getPitchTileBySlotPrefix(harness.document, 'ST');
    const lwTileBefore = getPitchTileBySlotPrefix(harness.document, 'LW');
    const stTitleBefore = stTileBefore.title;
    const lwTitleBefore = lwTileBefore.title;
    assert.notEqual(stTitleBefore, lwTitleBefore);

    // Enter swap mode
    const swapBtn = screen.getByRole('button', { name: /Swap Players/i });
    fireEvent.click(swapBtn);
    assert.ok(screen.getByRole('button', { name: /Cancel Swap/i }));

    // Select ST as source, then re-click ST to deselect source without swapping
    fireEvent.click(getPitchTileBySlotPrefix(harness.document, 'ST'));
    fireEvent.click(getPitchTileBySlotPrefix(harness.document, 'ST'));
    assert.equal(latest.slotChanges.length, 0);

    // Select ST as source, then click LW as target -> swaps players
    fireEvent.click(getPitchTileBySlotPrefix(harness.document, 'ST'));
    fireEvent.click(getPitchTileBySlotPrefix(harness.document, 'LW'));

    await waitFor(() => {
      assert.ok(latest.customSlots.length >= 2, 'Expected swapped custom slots to be persisted');
    });

    // Swap mode exits automatically and Undo Swap button appears
    assert.ok(screen.getByRole('button', { name: /Swap Players/i }));
    const undoBtn = screen.getByRole('button', { name: /Undo Swap/i });
    assert.ok(undoBtn);

    // Verify swapped players are reflected in tile titles
    const stPlayerNameBefore = stTitleBefore.split(':')[1]?.split('—')[0]?.trim();
    const lwPlayerNameBefore = lwTitleBefore.split(':')[1]?.split('—')[0]?.trim();
    assert.ok(stPlayerNameBefore && lwPlayerNameBefore);
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'ST').title.includes(lwPlayerNameBefore));
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'LW').title.includes(stPlayerNameBefore));

    // Click Undo Swap -> restores previous customSlots (empty array)
    fireEvent.click(undoBtn);
    await waitFor(() => {
      assert.equal(latest.customSlots.length, 0);
      assert.equal(screen.queryByRole('button', { name: /Undo Swap/i }), null);
    });
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'ST').title.includes(stPlayerNameBefore));
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'LW').title.includes(lwPlayerNameBefore));
  });

  test('swaps two pitch tiles via HTML5 drag-and-drop (dragStart, dragOver, dragLeave, drop, dragEnd)', async () => {
    let latest: HarnessStateSnapshot = {
      shape: '4-3-3 DM Wide',
      customSlots: [],
      shapeChanges: [],
      slotChanges: [],
    };

    render(<StatefulPitchBuilder onSnapshot={(snap) => (latest = snap)} />);

    const rwTile = getPitchTileBySlotPrefix(harness.document, 'RW');
    const lwTile = getPitchTileBySlotPrefix(harness.document, 'LW');
    const rwPlayerBefore = rwTile.title.split(':')[1]?.split('—')[0]?.trim() ?? '';
    const lwPlayerBefore = lwTile.title.split(':')[1]?.split('—')[0]?.trim() ?? '';
    assert.ok(rwPlayerBefore && lwPlayerBefore && rwPlayerBefore !== lwPlayerBefore);

    const transferStore = new Map<string, string>();
    const dataTransfer = {
      effectAllowed: 'none',
      dropEffect: 'none',
      setData: (type: string, value: string) => {
        transferStore.set(type, value);
      },
      getData: (type: string) => transferStore.get(type) ?? '',
    };

    fireEvent.dragStart(rwTile, { dataTransfer });
    fireEvent.dragOver(lwTile, { dataTransfer });
    fireEvent.dragLeave(lwTile, { dataTransfer });
    fireEvent.dragOver(lwTile, { dataTransfer });
    fireEvent.drop(lwTile, { dataTransfer });
    fireEvent.dragEnd(rwTile, { dataTransfer });

    await waitFor(() => {
      assert.ok(latest.customSlots.length >= 2);
      assert.ok(screen.getByRole('button', { name: /Undo Swap/i }));
    });

    assert.ok(getPitchTileBySlotPrefix(harness.document, 'RW').title.includes(lwPlayerBefore));
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'LW').title.includes(rwPlayerBefore));
  });

  test('switches formation presets via onChangeShape and updates pitch slot templates', async () => {
    let latest: HarnessStateSnapshot = {
      shape: '4-3-3 DM Wide',
      customSlots: [],
      shapeChanges: [],
      slotChanges: [],
    };

    render(<StatefulPitchBuilder onSnapshot={(snap) => (latest = snap)} />);

    const shapeSelect = screen.getByLabelText('Formation preset shape') as HTMLSelectElement;
    assert.equal(shapeSelect.value, '4-3-3 DM Wide');

    fireEvent.change(shapeSelect, { target: { value: '4-2-3-1 DM AM Wide' } });
    await waitFor(() => {
      assert.equal(latest.shape, '4-2-3-1 DM AM Wide');
      assert.deepEqual(latest.shapeChanges, ['4-2-3-1 DM AM Wide']);
    });
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'AM'));
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'RDM'));

    fireEvent.change(shapeSelect, { target: { value: '4-4-2' } });
    await waitFor(() => {
      assert.equal(latest.shape, '4-4-2');
      assert.deepEqual(latest.shapeChanges, ['4-2-3-1 DM AM Wide', '4-4-2']);
    });
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'RM'));
    assert.ok(getPitchTileBySlotPrefix(harness.document, 'LM'));
  });

  test('toggles phase views (IP / OOP / Combined) and pitch lens radio options', () => {
    render(<StatefulPitchBuilder onSnapshot={() => {}} />);

    const oopButton = screen.getByRole('button', { name: 'OOP' });
    const combinedButton = screen.getByRole('button', { name: 'Combined' });
    const ipButton = screen.getByRole('button', { name: 'IP' });

    fireEvent.click(oopButton);
    assert.equal(oopButton.getAttribute('aria-pressed'), 'true');
    fireEvent.click(combinedButton);
    assert.equal(combinedButton.getAttribute('aria-pressed'), 'true');
    fireEvent.click(ipButton);
    assert.equal(ipButton.getAttribute('aria-pressed'), 'true');

    const statusRadio = screen.getByRole('radio', { name: /Status/i });
    const restDefRadio = screen.getByRole('radio', { name: /Rest Def/i });
    fireEvent.click(statusRadio);
    assert.equal(statusRadio.getAttribute('aria-checked'), 'true');
    fireEvent.click(restDefRadio);
    assert.equal(restDefRadio.getAttribute('aria-checked'), 'true');
  });

  test('previews Best XI, applies Best XI to Custom, and supports Reset Slots with 1-click Undo', async () => {
    let latest: HarnessStateSnapshot = {
      shape: '4-3-3 DM Wide',
      customSlots: [],
      shapeChanges: [],
      slotChanges: [],
    };

    render(
      <StatefulPitchBuilder
        initialCustomSlots={[
          {
            slotId: 'ST',
            ipRole: 'Channel Forward',
            oopRole: 'Pressing Centre Forward',
            playerId: 'mc-2',
          },
        ]}
        onSnapshot={(snap) => (latest = snap)}
      />,
    );

    // Open Setup disclosure to access Best XI and Reset Slots
    fireEvent.click(screen.getByRole('button', { name: /Setup/i }));

    // Preview Best XI non-destructively, then Return to Custom XI
    fireEvent.click(screen.getByRole('button', { name: /Best XI/i }));
    assert.ok(screen.getByText(/Previewing Best XI/i));
    fireEvent.click(screen.getByRole('button', { name: 'Return to Custom XI' }));
    assert.equal(screen.queryByText(/Previewing Best XI/i), null);

    // Preview Best XI again and apply all 11 slots to Custom
    fireEvent.click(screen.getByRole('button', { name: /Best XI/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply Best XI to Custom' }));
    await waitFor(() => {
      assert.equal(latest.customSlots.length, 11);
    });

    // Reset Slots clears customSlots and surfaces 1-click Undo banner
    fireEvent.click(screen.getByRole('button', { name: /Reset Slots/i }));
    await waitFor(() => {
      assert.equal(latest.customSlots.length, 0);
      assert.ok(screen.getByText(/Cleared 11 custom slots/i));
    });

    // Click Undo to restore all 11 custom slots
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      assert.equal(latest.customSlots.length, 11);
      assert.equal(screen.queryByText(/Cleared 11 custom slots/i), null);
    });
  });

  test('R440: emits tactics telemetry for slot update, slot swap, Best XI preview, Best XI apply, and slot reset with zero player or club identifiers', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r440_tactics' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    try {
      render(<StatefulPitchBuilder onSnapshot={() => {}} />);

      // 1. Update slot player
      fireEvent.click(getPitchTileBySlotPrefix(harness.document, 'ST'));
      const playerSelect = harness.document.getElementById('ip-slot-player') as HTMLSelectElement;
      fireEvent.change(playerSelect, { target: { value: 'mc-2' } });

      // 2. Swap two slots via Swap mode
      fireEvent.click(screen.getByRole('button', { name: /Swap/i }));
      fireEvent.click(getPitchTileBySlotPrefix(harness.document, 'ST'));
      fireEvent.click(getPitchTileBySlotPrefix(harness.document, 'LW'));

      // 3. Open Setup -> Preview Best XI -> Apply Best XI -> Reset Slots
      fireEvent.click(screen.getByRole('button', { name: /Setup/i }));
      fireEvent.click(screen.getByRole('button', { name: /Best XI/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Apply Best XI to Custom' }));
      fireEvent.click(screen.getByRole('button', { name: /Reset Slots/i }));

      await waitFor(() => {
        assert.ok(events.some((e) => e.event === 'tactics_slots_reset'));
      });

      assert.ok(
        events.some(
          (e) =>
            e.event === 'tactics_slot_updated' &&
            e.properties?.has_player_change === true &&
            e.properties?.has_role_change === false,
        ),
      );
      assert.ok(events.some((e) => e.event === 'tactics_slots_swapped'));
      assert.ok(events.some((e) => e.event === 'tactics_best_xi_previewed'));
      assert.ok(
        events.some(
          (e) => e.event === 'tactics_best_xi_applied' && e.properties?.filled_slot_count === 11,
        ),
      );
      assert.ok(
        events.some(
          (e) => e.event === 'tactics_slots_reset' && e.properties?.cleared_slot_count === 11,
        ),
      );

      const serialized = JSON.stringify(events);
      assert.doesNotMatch(serialized, /mc-2|Wouters|Zelzate|Peeters/i);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R457: rest-defense base polygon vertices track displayed BASE_ANCHOR tile coordinates across Build-Up, Midfield, and Final Third', () => {
    render(<StatefulPitchBuilder onSnapshot={() => {}} />);

    // Switch pitch lens to Rest Def
    fireEvent.click(screen.getByRole('radio', { name: 'Rest Def' }));

    const readPolygonVertices = (): string[] => {
      const polygon = harness.document.querySelector('[data-testid="rest-defense-base-polygon"]');
      assert.ok(polygon, 'Expected rest-defense-base-polygon SVG element');
      const rawPoints = polygon.getAttribute('points') ?? '';
      return rawPoints
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((pair) => {
          const [x, y] = pair.split(',').map(Number);
          return `${x.toFixed(2)},${y.toFixed(2)}`;
        })
        .sort();
    };

    const readBaseAnchorTileCoords = (): string[] => {
      const buttons = Array.from(
        harness.document.querySelectorAll('button[draggable]'),
      ) as HTMLButtonElement[];
      // In Rest-Defense mode, BASE_ANCHOR tiles carry the emerald anchor ring
      const anchorTiles = buttons.filter((btn) => btn.className.includes('ring-emerald-400/80'));
      assert.ok(
        anchorTiles.length >= 3,
        `Expected >= 3 BASE_ANCHOR tiles, got ${anchorTiles.length}`,
      );
      return anchorTiles
        .map((btn) => {
          const x = parseFloat(btn.style.left);
          const y = parseFloat(btn.style.top);
          return `${x.toFixed(2)},${y.toFixed(2)}`;
        })
        .sort();
    };

    const pointsByStage = new Map<string, string>();
    for (const stageLabel of ['Build-Up', 'Midfield', 'Final Third'] as const) {
      fireEvent.click(screen.getByRole('button', { name: stageLabel }));
      const polygonVertices = readPolygonVertices();
      const tileCoords = readBaseAnchorTileCoords();
      assert.deepEqual(
        polygonVertices,
        tileCoords,
        `Polygon vertices must match displayed BASE_ANCHOR tile coordinates in ${stageLabel}`,
      );
      pointsByStage.set(stageLabel, polygonVertices.join(' '));
    }

    assert.notEqual(pointsByStage.get('Build-Up'), pointsByStage.get('Midfield'));
    assert.notEqual(pointsByStage.get('Midfield'), pointsByStage.get('Final Third'));
    assert.notEqual(pointsByStage.get('Build-Up'), pointsByStage.get('Final Third'));
  });

  test('R464: Opposition popover moves focus inside on open, keeps stable toggle accessible name, restores focus on Escape, and preserves desktop outside-click dismissal', async () => {
    render(<StatefulPitchBuilder onSnapshot={() => {}} />);

    const trigger = screen.getByRole('button', { name: /Opposition/i }) as HTMLButtonElement;
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(
      trigger.getAttribute('aria-controls'),
      null,
      'Collapsed Opposition trigger must not expose a dangling aria-controls',
    );

    // Open popover -> focus moves inside panel and aria-controls resolves to mounted panel ID
    fireEvent.click(trigger);
    const panel = await waitFor(() => {
      const region = screen.getByRole('region', {
        name: 'Opposition overlay controls',
      }) as HTMLDivElement;
      assert.ok(region);
      return region;
    });
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(trigger.getAttribute('aria-controls'), panel.id);
    assert.equal(panel.getAttribute('tabindex'), '-1');
    assert.ok(
      panel.contains(harness.document.activeElement),
      'Opening Opposition popover must move focus inside the popover panel',
    );

    // Opponent shape overlay ToggleButton keeps a stable visible label matching its accessible name across pressed states
    const overlayToggle = screen.getByRole('button', {
      name: 'Show Overlay',
    }) as HTMLButtonElement;
    assert.equal(overlayToggle.getAttribute('aria-pressed'), 'false');
    assert.equal(overlayToggle.getAttribute('aria-label'), null);
    fireEvent.click(overlayToggle);
    assert.equal(overlayToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(overlayToggle.textContent?.trim(), 'Show Overlay');

    // Pressing Escape closes the popover and restores focus to the Opposition trigger button
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    await waitFor(() => {
      assert.equal(screen.queryByRole('region', { name: 'Opposition overlay controls' }), null);
    });
    assert.ok(
      harness.document.activeElement === trigger,
      'Pressing Escape in Opposition popover must restore focus to Opposition trigger button',
    );
    assert.equal(trigger.getAttribute('aria-controls'), null);

    // Re-open and click outside on desktop -> closes without snapping focus back to trigger
    fireEvent.click(trigger);
    await waitFor(() => {
      assert.ok(screen.getByRole('region', { name: 'Opposition overlay controls' }));
    });
    const outsideButton = screen.getByRole('radio', { name: 'Rest Def' }) as HTMLButtonElement;
    outsideButton.focus();
    fireEvent.mouseDown(outsideButton);
    await waitFor(() => {
      assert.equal(screen.queryByRole('region', { name: 'Opposition overlay controls' }), null);
    });
    assert.ok(
      harness.document.activeElement !== trigger,
      'Desktop outside click must close Opposition popover without snapping focus back to trigger',
    );
  });

  test('R471: clamps Opposition popover, wraps Game Phase & Rest-Defence badge, scales pitch height in rem, and enforces 44px mobile touch targets', async () => {
    render(<StatefulPitchBuilder onSnapshot={() => {}} />);

    // 1. Opposition popover uses viewport-clamped fixed positioning (R811) and 44px min-width toggle
    const trigger = screen.getByRole('button', { name: /Opposition/i }) as HTMLButtonElement;
    Object.defineProperty(harness.window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(harness.window, 'innerHeight', { value: 844, configurable: true });
    trigger.getBoundingClientRect = () =>
      ({
        top: 80,
        bottom: 124,
        left: 203,
        right: 325,
        width: 122,
        height: 44,
        x: 203,
        y: 80,
        toJSON: () => ({}),
      }) as DOMRect;

    fireEvent.click(trigger);
    const panel = await waitFor(() =>
      screen.getByRole('region', { name: 'Opposition overlay controls' }),
    );
    const panelTokens = panel.className.split(/\s+/);
    assert.ok(panelTokens.includes('fixed'));
    assert.ok(panelTokens.includes('overflow-y-auto'));
    assert.equal(panelTokens.includes('absolute'), false);
    assert.equal(panelTokens.includes('left-0'), false);

    const left390 = parseFloat(panel.style.left);
    const width390 = parseFloat(panel.style.width);
    assert.ok(left390 >= 16, `Expected left >= 16 on 390px viewport, got ${panel.style.left}`);
    assert.ok(
      left390 + width390 <= 390 - 16,
      `Expected right edge <= 374 on 390px viewport, got ${left390 + width390}`,
    );

    // Narrow 320x568 left-side trigger stays clamped within 16px margins
    Object.defineProperty(harness.window, 'innerWidth', { value: 320, configurable: true });
    Object.defineProperty(harness.window, 'innerHeight', { value: 568, configurable: true });
    trigger.getBoundingClientRect = () =>
      ({
        top: 80,
        bottom: 124,
        left: 16,
        right: 138,
        width: 122,
        height: 44,
        x: 16,
        y: 80,
        toJSON: () => ({}),
      }) as DOMRect;
    fireEvent(harness.window, new harness.window.Event('resize'));
    await waitFor(() => {
      const left320 = parseFloat(panel.style.left);
      const width320 = parseFloat(panel.style.width);
      assert.ok(left320 >= 16);
      assert.ok(left320 + width320 <= 320 - 16);
    });

    const overlayToggle = screen.getByRole('button', { name: 'Show Overlay' });
    assert.ok(overlayToggle.className.includes('min-h-[44px]'));
    assert.ok(overlayToggle.className.includes('min-w-[44px]'));
    assert.ok(overlayToggle.className.includes('desktop-shell:min-w-0'));

    // 2. Game Phase bar uses wrapping flex layout instead of nowrap 3-col grid
    const phaseGroup = screen.getByRole('group', { name: 'Game phase stage' });
    assert.ok(phaseGroup.className.includes('flex'));
    assert.ok(phaseGroup.className.includes('flex-wrap'));
    assert.ok(!phaseGroup.className.includes('grid-cols-3'));
    for (const label of ['Build-Up', 'Midfield', 'Final Third']) {
      const btn = screen.getByRole('button', { name: label });
      assert.ok(btn.className.includes('flex-1'));
      assert.ok(btn.className.includes('min-w-[5.5rem]'));
      assert.ok(btn.className.includes('whitespace-normal'));
      assert.ok(btn.className.includes('leading-tight'));
    }

    // 3. Mobile Rest-Defence StatusBadge wraps cleanly inside Setup drawer
    fireEvent.click(screen.getByRole('button', { name: /Setup/i }));
    const restDefBadges = Array.from(harness.document.querySelectorAll('span')).filter((el) =>
      (el.textContent ?? '').includes('Rest Def'),
    );
    assert.ok(
      restDefBadges.some(
        (el) =>
          el.className.includes('whitespace-normal') &&
          el.className.includes('max-w-full') &&
          el.className.includes('text-left'),
      ),
      'Expected mobile Rest-Defence StatusBadge to render with wrap + max-w-full + text-left',
    );

    // 4. Pitch canvas uses rem-scaled min-h-[30rem]
    const pitchCanvas = harness.document.querySelector('[data-swipe-ignore="true"]') as HTMLElement;
    assert.ok(pitchCanvas, 'Expected pitch canvas container');
    assert.ok(pitchCanvas.className.includes('min-h-[30rem]'));
    assert.ok(!pitchCanvas.className.includes('min-h-[470px]'));

    // 5. Rest-Defence corridor buttons, Close button, and slot Cover button enforce 44px mobile height
    const laneButtons = Array.from(
      harness.document.querySelectorAll('button[aria-expanded]'),
    ).filter((btn) => (btn.textContent ?? '').includes('(') && btn.className.includes('flex-col'));
    assert.equal(laneButtons.length, 5, 'Expected 5 Rest-Defence corridor buttons');
    for (const btn of laneButtons) {
      assert.ok(btn.className.includes('min-h-[44px]'));
      assert.ok(btn.className.includes('desktop-shell:min-h-0'));
    }
    fireEvent.click(laneButtons[0]);
    const closeLaneBtn = screen.getByRole('button', { name: 'Close' });
    assert.ok(closeLaneBtn.className.includes('min-h-[44px]'));
    assert.ok(closeLaneBtn.className.includes('min-w-[44px]'));
    assert.ok(closeLaneBtn.className.includes('desktop-shell:min-h-[30px]'));
    assert.ok(closeLaneBtn.className.includes('desktop-shell:min-w-0'));

    const coverBtns = screen.getAllByRole('button', { name: /^Cover \(/i }) as HTMLButtonElement[];
    assert.ok(coverBtns.length >= 1, 'Expected at least one Cover button');
    for (const btn of coverBtns) {
      assert.ok(btn.className.includes('min-h-[44px]'));
    }
    assert.ok(
      coverBtns.some((btn: HTMLButtonElement) =>
        btn.className.includes('desktop-shell:min-h-[30px]'),
      ),
      'Expected slot editor Cover button to keep desktop-shell:min-h-[30px]',
    );
  });

  test('R471: scales compact mobile pitch collision geometry when root font size is 200% (32px)', () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });
    harness.document.documentElement.style.fontSize = '32px';

    render(<StatefulPitchBuilder onSnapshot={() => {}} />);

    const tiles = Array.from(
      harness.document.querySelectorAll('button[draggable]'),
    ) as HTMLButtonElement[];
    assert.equal(tiles.length, 11, 'Expected 11 pitch tiles');

    const parsed = tiles.map((tile) => ({
      title: tile.title,
      x: parseFloat(tile.style.left),
      y: parseFloat(tile.style.top),
    }));

    // Verify all tiles have finite percentage coordinates within pitch bounds and GK stays below CBs
    for (const item of parsed) {
      assert.ok(Number.isFinite(item.x) && item.x > 0 && item.x < 100);
      assert.ok(Number.isFinite(item.y) && item.y > 0 && item.y < 100);
    }
    const gk = parsed.find((p) => p.title.startsWith('GK:'));
    const cbs = parsed.filter((p) => p.title.startsWith('LCB:') || p.title.startsWith('RCB:'));
    assert.ok(gk && cbs.length === 2, 'Expected GK, LCB, and RCB tiles');
    for (const cb of cbs) {
      assert.ok(
        gk.y - cb.y >= 10,
        `Expected GK (${gk.y}%) and ${cb.title} (${cb.y}%) to stay vertically separated at 200% root font scale`,
      );
    }
  });

  test('R517: preset midfield slots have valid selected IP options and list all eligible multi-position roles', () => {
    const assertSlotOptions = (
      shape: FormationPresetKey,
      tilePrefix: string,
      expectedSelectedIp: string,
      expectedIncludedOptions: string[],
      expectedExcludedOptions: string[] = [],
    ) => {
      const { unmount } = render(
        <StatefulPitchBuilder initialShape={shape} onSnapshot={() => {}} />,
      );
      const tile = getPitchTileBySlotPrefix(harness.document, tilePrefix);
      fireEvent.click(tile);

      const ipRoleSelect = harness.document.getElementById('ip-slot-ip-role') as HTMLSelectElement;
      assert.ok(ipRoleSelect, `Expected IP role select for ${shape} ${tilePrefix}`);
      const optionValues = Array.from(ipRoleSelect.options).map((opt) => opt.value);

      assert.equal(
        ipRoleSelect.value,
        expectedSelectedIp,
        `${shape} ${tilePrefix} should have active IP role "${expectedSelectedIp}"`,
      );
      assert.ok(
        optionValues.includes(expectedSelectedIp),
        `${shape} ${tilePrefix} active IP role "${expectedSelectedIp}" must not be orphaned`,
      );
      for (const roleName of expectedIncludedOptions) {
        assert.ok(
          optionValues.includes(roleName),
          `${shape} ${tilePrefix} IP options must include "${roleName}"`,
        );
      }
      for (const roleName of expectedExcludedOptions) {
        assert.equal(
          optionValues.includes(roleName),
          false,
          `${shape} ${tilePrefix} IP options must exclude "${roleName}"`,
        );
      }
      unmount();
    };

    assertSlotOptions(
      '4-4-2',
      'RCM',
      'Midfield Playmaker',
      ['Midfield Playmaker', 'Attacking Midfielder', 'Advanced Playmaker', 'Channel Midfielder'],
      ['Deep-Lying Playmaker'],
    );
    assertSlotOptions(
      '3-4-2-1',
      'RCM',
      'Midfield Playmaker',
      ['Midfield Playmaker', 'Attacking Midfielder'],
      ['Deep-Lying Playmaker'],
    );
    assertSlotOptions('4-2-3-1 DM AM Wide', 'AM', 'Advanced Playmaker', [
      'Advanced Playmaker',
      'Channel Midfielder',
      'Attacking Midfielder',
    ]);
    assertSlotOptions('4-2-3-1 DM AM Wide', 'LDM', 'Deep-Lying Playmaker', [
      'Deep-Lying Playmaker',
      'Box-to-Box Midfielder',
      'Box-to-Box Playmaker',
    ]);
  });

  test('R520: keeps Formation Fit & Retraining drawer collapsed by default, ranks all 7 shapes, applies selected shape, and switches to Retraining Audit', async () => {
    const squad = makeComponentSquad();
    const retrainSquad = squad.map((player, index) =>
      index === 1
        ? {
            ...player,
            position: 'AM (R)',
            positionRatings: { AMR: 20, DC: 5 },
            attributes: {
              ...player.attributes,
              crossing: 7,
              dribbling: 7,
              pace: 8,
              acceleration: 8,
              offTheBall: 8,
              technique: 8,
              agility: 8,
              flair: 7,
              tackling: 18,
              marking: 18,
              heading: 17,
              positioning: 18,
              jumpingReach: 17,
              strength: 17,
              concentration: 17,
              bravery: 17,
              decisions: 17,
              composure: 16,
              anticipation: 17,
            },
          }
        : player,
    );

    const snapshots: HarnessStateSnapshot[] = [];
    render(
      <StatefulPitchBuilder
        initialPlayers={retrainSquad}
        initialShape="4-3-3 DM Wide"
        onSnapshot={(next) => {
          snapshots.push(next);
        }}
      />,
    );

    // Collapsed by default
    const toggleBtn = screen.getByRole('button', { name: /Fit & Retraining/i });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(screen.queryByRole('region', { name: /Formation Fit and Retraining/i }), null);

    // Expand drawer (lazy-loaded in R750)
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    const drawer = await screen.findByRole(
      'region',
      { name: /Formation Fit and Retraining/i },
      { timeout: 5000 },
    );
    assert.ok(drawer);

    // All 7 formations are listed in Formation Ranker
    assert.ok(screen.getByRole('button', { name: /Formation Ranker \(7\)/i }));
    assert.ok(screen.getByRole('button', { name: 'Apply 3-5-2' }));
    assert.ok(screen.getByRole('button', { name: 'Apply 3-4-3' }));
    assert.ok(screen.getByRole('button', { name: 'Apply 4-4-2 Diamond Narrow' }));

    // Clicking Apply updates activeShape immediately
    fireEvent.click(screen.getByRole('button', { name: 'Apply 3-5-2' }));
    const shapeSelect = screen.getByLabelText('Formation preset shape') as HTMLSelectElement;
    assert.equal(shapeSelect.value, '3-5-2');
    assert.equal(snapshots[snapshots.length - 1]?.shape, '3-5-2');

    // Switch to Retraining Audit view and confirm table renders or clean empty state
    const retrainingTab = screen.getByRole('button', { name: /Retraining Audit/i });
    fireEvent.click(retrainingTab);
    assert.equal(retrainingTab.getAttribute('aria-pressed'), 'true');
    assert.ok(
      screen.getByText(/Top 3 Supporting Attributes|No retraining upside candidates flagged/i),
    );

    // Switch back to Formation Ranker
    const rankerTab = screen.getByRole('button', { name: /Formation Ranker \(7\)/i });
    fireEvent.click(rankerTab);
    assert.equal(rankerTab.getAttribute('aria-pressed'), 'true');

    // Collapse drawer again
    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
  });

  test('R520: shows clean empty state in Retraining Audit when no starters qualify', async () => {
    const uniformSquad = makeComponentSquad().map((player) => ({
      ...player,
      attributes: Object.fromEntries(
        Object.keys(player.attributes).map((key) => [key, 12]),
      ) as typeof player.attributes,
    }));

    render(
      <StatefulPitchBuilder
        initialPlayers={uniformSquad}
        initialShape="4-3-3 DM Wide"
        onSnapshot={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Fit & Retraining/i }));
    fireEvent.click(
      await screen.findByRole('button', { name: /Retraining Audit \(0\)/i }, { timeout: 5000 }),
    );
    assert.ok(screen.getByText(/No retraining upside candidates flagged/i));
  });

  test('R533: Sandbox Draft banner wraps buttons and applies 44px mobile / 32px desktop-shell touch targets', () => {
    render(
      <InteractivePitchBuilder
        players={makeComponentSquad()}
        activeShape="4-3-3 DM Wide"
        customSlots={[]}
        applyToAnalystOnly={true}
        sandboxDraftChangeCount={2}
        onCommitSandboxDraft={() => {}}
        onDiscardSandboxDraft={() => {}}
        onChangeShape={() => {}}
        onChangeCustomSlots={() => {}}
        onChangeApplyToAnalystOnly={() => {}}
      />,
    );

    const draftBar = screen.getByTestId('sandbox-draft-bar');
    const commitBtn = screen.getByRole('button', { name: /Commit to Preset/i });
    const discardBtn = screen.getByRole('button', { name: /Discard Draft/i });

    assert.ok(draftBar.contains(commitBtn));
    assert.ok(draftBar.contains(discardBtn));
    assert.ok(
      commitBtn.parentElement?.className.includes('flex-wrap'),
      'Expected Sandbox Draft button container to include flex-wrap',
    );
    for (const btn of [commitBtn, discardBtn]) {
      assert.ok(
        btn.className.includes('min-h-[44px]'),
        `Expected min-h-[44px] on ${btn.textContent}`,
      );
      assert.ok(
        btn.className.includes('desktop-shell:min-h-[32px]'),
        `Expected desktop-shell:min-h-[32px] on ${btn.textContent}`,
      );
      assert.ok(
        !btn.className.includes('min-h-[36px]'),
        `Unexpected min-h-[36px] on ${btn.textContent}`,
      );
    }
  });

  test('R533: FormationFitRetrainingDrawer wraps view switcher and enforces 44px mobile touch targets on drawer buttons', async () => {
    render(
      <StatefulPitchBuilder
        initialPlayers={makeComponentSquad()}
        initialShape="4-3-3 DM Wide"
        onSnapshot={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Fit & Retraining/i }));
    const viewGroup = await screen.findByRole(
      'group',
      { name: /Formation Fit and Retraining views/i },
      { timeout: 5000 },
    );
    assert.ok(viewGroup.className.includes('flex-wrap'));
    assert.ok(viewGroup.className.includes('w-full'));
    assert.ok(viewGroup.className.includes('max-w-full'));
    assert.ok(viewGroup.className.includes('min-w-0'));
    assert.ok(viewGroup.className.includes('desktop-shell:inline-flex'));

    const rankerTab = screen.getByRole('button', { name: /Formation Ranker \(7\)/i });
    const retrainingTab = screen.getByRole('button', { name: /Retraining Audit/i });
    for (const tab of [rankerTab, retrainingTab]) {
      assert.ok(tab.className.includes('min-h-[44px]'));
      assert.ok(tab.className.includes('desktop-shell:min-h-[36px]'));
      assert.ok(tab.className.includes('whitespace-normal'));
      assert.ok(tab.className.includes('desktop-shell:whitespace-nowrap'));
    }

    const applyBtn = screen.getByRole('button', { name: 'Apply 3-5-2' });
    assert.ok(applyBtn.className.includes('min-h-[44px]'));
    assert.ok(applyBtn.className.includes('desktop-shell:min-h-[36px]'));
    assert.ok(applyBtn.className.includes('min-w-[44px]'));
    assert.ok(applyBtn.className.includes('desktop-shell:min-w-0'));
  });

  test('R740: emits tactics_ball_sim_toggled, tactics_zone_grid_toggled, and role_weight_editor_opened from both inspect strip and slot editor', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r740_pitch_builder_test' },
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
        <StatefulPitchBuilder
          initialPlayers={makeComponentSquad()}
          initialShape="4-3-3 DM Wide"
          onSnapshot={() => {}}
        />,
      );

      // Toggle Ball Sim on, toggle 15-Zone Grid on & off while Ball Sim is active, then toggle Ball Sim off
      const ballSimBtn = screen.getByRole('button', { name: /Ball Sim/i });
      fireEvent.click(ballSimBtn);

      const zoneGridBtn = screen.getByRole('button', { name: /15-Zone Grid/i });
      fireEvent.click(zoneGridBtn);
      fireEvent.click(zoneGridBtn);

      fireEvent.click(ballSimBtn);

      // Open Role Weights from PitchInspectStrip (distinct from open-role-weights-btn)
      const inspectStripBtn = screen
        .getAllByRole('button', { name: /Role Weights/i })
        .find((el: HTMLElement) => el.getAttribute('data-testid') !== 'open-role-weights-btn');
      assert.ok(inspectStripBtn, 'Expected Role Weights button in PitchInspectStrip');
      fireEvent.click(inspectStripBtn);
      await screen.findByTestId('save-role-weights-btn');
      fireEvent.keyDown(window, { key: 'Escape' });

      // Open Role Weights from slot editor button
      fireEvent.click(screen.getByTestId('open-role-weights-btn'));
      await screen.findByTestId('save-role-weights-btn');
      fireEvent.keyDown(window, { key: 'Escape' });

      assert.ok(
        captured.some(
          (e) => e.event === 'tactics_ball_sim_toggled' && e.properties?.enabled === true,
        ),
      );
      assert.ok(
        captured.some(
          (e) => e.event === 'tactics_ball_sim_toggled' && e.properties?.enabled === false,
        ),
      );
      assert.ok(
        captured.some(
          (e) => e.event === 'tactics_zone_grid_toggled' && e.properties?.enabled === true,
        ),
      );
      assert.ok(
        captured.some(
          (e) => e.event === 'tactics_zone_grid_toggled' && e.properties?.enabled === false,
        ),
      );
      assert.ok(
        captured.some(
          (e) =>
            e.event === 'role_weight_editor_opened' &&
            e.properties?.source === 'inspect_strip' &&
            e.properties?.has_custom_weights === false,
        ),
      );
      assert.ok(
        captured.some(
          (e) =>
            e.event === 'role_weight_editor_opened' &&
            e.properties?.source === 'slot_editor' &&
            e.properties?.has_custom_weights === false,
        ),
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R745: compact Ball Sim toolbar keeps accessible Grid/Reset labels, anchors 15-Zone Grid chips clear of player tiles, and docks ball-sim-status below the pitch canvas', () => {
    render(
      <StatefulPitchBuilder
        initialPlayers={makeComponentSquad()}
        initialShape="4-3-3 DM Wide"
        onSnapshot={() => {}}
      />,
    );

    const ballSimBtn = screen.getByTestId('ball-sim-toggle');
    fireEvent.click(ballSimBtn);

    const gridBtn = screen.getByTestId('zone-overload-grid-toggle');
    assert.equal(gridBtn.getAttribute('aria-label'), '15-Zone Grid');
    assert.equal(gridBtn.textContent?.trim(), 'Grid');

    const resetBtn = screen.getByTestId('ball-sim-reset');
    assert.equal(resetBtn.getAttribute('aria-label'), 'Reset ball position to centre circle');
    assert.equal(resetBtn.getAttribute('title'), 'Reset Ball');

    // ball-sim-status is docked below the pitch canvas rather than floating inside [data-swipe-ignore="true"]
    const pitchCanvas = harness.document.querySelector('[data-swipe-ignore="true"]');
    const statusBar = screen.getByTestId('ball-sim-status');
    assert.ok(pitchCanvas, 'Expected pitch canvas element');
    assert.equal(
      pitchCanvas.contains(statusBar),
      false,
      'ball-sim-status must be docked outside the pitch canvas',
    );
    assert.match(statusBar.textContent ?? '', /Ball:\s*Midfield Centre/i);

    // Enable 15-Zone Grid and assert defensive-third & central/midfield badge anchors avoid player tiles
    fireEvent.click(gridBtn);
    const gridOverlay = screen.getByTestId('pitch-zone-overload-grid');
    for (const bottomLeftZone of [
      'z-2',
      'z-5',
      'z-6',
      'z-7',
      'z-8',
      'z-10',
      'z-11',
      'z-12',
      'z-13',
      'z-14',
    ]) {
      const cell = gridOverlay.querySelector(`[data-zone-id="${bottomLeftZone}"]`);
      assert.ok(cell, `Expected zone cell ${bottomLeftZone}`);
      assert.match(cell.className, /\bitems-end\b/);
      assert.match(cell.className, /\bjustify-start\b/);
    }
    for (const topRightZone of ['z-0', 'z-1', 'z-3', 'z-4', 'z-9']) {
      const cell = gridOverlay.querySelector(`[data-zone-id="${topRightZone}"]`);
      assert.ok(cell, `Expected zone cell ${topRightZone}`);
      assert.match(cell.className, /\bitems-start\b/);
      assert.match(cell.className, /\bjustify-end\b/);
    }
  });

  test('R746: Ball Sim toolbar wraps cleanly on mobile without unconditional shrink-0 and keeps status bar docked in-flow', () => {
    render(
      <StatefulPitchBuilder
        initialPlayers={makeComponentSquad()}
        initialShape="4-3-3 DM Wide"
        onSnapshot={() => {}}
      />,
    );

    const ballSimGroup = screen.getByRole('group', { name: 'Ball simulator controls' });
    assert.match(ballSimGroup.className, /\bmin-w-0\b/);
    assert.match(ballSimGroup.className, /\bmax-w-full\b/);
    assert.match(ballSimGroup.className, /\bw-full\b/);
    assert.match(ballSimGroup.className, /\bmd:w-auto\b/);
    assert.match(ballSimGroup.className, /\bmd:shrink-0\b/);
    assert.doesNotMatch(ballSimGroup.className, /(?:^|\s)shrink-0(?:\s|$)/);

    const ballSimBtn = screen.getByTestId('ball-sim-toggle');
    fireEvent.click(ballSimBtn);

    const gridBtn = screen.getByTestId('zone-overload-grid-toggle');
    const resetBtn = screen.getByTestId('ball-sim-reset');

    for (const btn of [ballSimBtn, gridBtn, resetBtn]) {
      assert.match(btn.className, /\bmin-h-\[44px\]/);
      assert.match(btn.className, /\bwhitespace-normal\b/);
      assert.match(btn.className, /\bsm:whitespace-nowrap\b/);
    }

    const pitchCanvas = harness.document.querySelector('[data-swipe-ignore="true"]');
    const statusBar = screen.getByTestId('ball-sim-status');
    assert.ok(pitchCanvas, 'Expected pitch canvas element');
    assert.equal(pitchCanvas.contains(statusBar), false);
    assert.doesNotMatch(statusBar.className, /\babsolute\b/);
    assert.match(statusBar.className, /\bw-full\b/);
    assert.match(statusBar.innerHTML, /\bwhitespace-normal\b/);
    assert.match(statusBar.innerHTML, /\bbreak-words\b/);
  });

  test('R752: memoizes PitchCanvasLayer and sibling panels, coalesces ball pointermove via rAF, caches DOMRect per drag, and avoids desktop getComputedStyle calls', () => {
    const reactMemoSymbol = Symbol.for('react.memo');
    assert.equal(PitchCanvasLayer.$$typeof, reactMemoSymbol);
    assert.equal(PitchInspectStrip.$$typeof, reactMemoSymbol);
    assert.equal(PitchBenchRail.$$typeof, reactMemoSymbol);
    assert.equal(PitchPositionCoverSheet.$$typeof, reactMemoSymbol);
    assert.equal(PreMatchDiagnosticsPanel.$$typeof, reactMemoSymbol);

    render(
      <StatefulPitchBuilder
        initialPlayers={makeComponentSquad()}
        initialShape="4-3-3 DM Wide"
        onSnapshot={() => {}}
      />,
    );

    // Enable Ball Sim
    fireEvent.click(screen.getByTestId('ball-sim-toggle'));
    const pitchCanvas = harness.document.querySelector(
      '[data-swipe-ignore="true"]',
    ) as HTMLDivElement;
    const ballToken = screen.getByTestId('pitch-ball-token');
    assert.ok(pitchCanvas && ballToken);

    // Stub pitch canvas rect (400x600) and count calls
    let rectReads = 0;
    pitchCanvas.getBoundingClientRect = () => {
      rectReads += 1;
      return {
        left: 0,
        top: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    };

    // Spy on window.getComputedStyle during desktop drag (must stay 0)
    let computedStyleCalls = 0;
    const originalGetComputedStyle = harness.window.getComputedStyle.bind(harness.window);
    harness.window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
      computedStyleCalls += 1;
      return originalGetComputedStyle(el, pseudo);
    }) as typeof window.getComputedStyle;

    try {
      // Capture initial desktop-transition-matchup text (stays stable during in-stage drag)
      const initialMatchup = screen.getByTestId('desktop-transition-matchup').textContent;

      // Pointer down caches DOMRect once
      fireEvent.pointerDown(ballToken, { pointerId: 1, clientX: 200, clientY: 300 });
      assert.equal(rectReads, 1, 'getBoundingClientRect must be read once on pointerdown');

      // Burst of 5 in-stage pointermove events before rAF flushes -> coalesces to 1 pending rAF
      fireEvent.pointerMove(ballToken, { pointerId: 1, clientX: 210, clientY: 306 });
      fireEvent.pointerMove(ballToken, { pointerId: 1, clientX: 220, clientY: 312 });
      fireEvent.pointerMove(ballToken, { pointerId: 1, clientX: 230, clientY: 318 });
      fireEvent.pointerMove(ballToken, { pointerId: 1, clientX: 240, clientY: 324 });
      fireEvent.pointerMove(ballToken, { pointerId: 1, clientX: 260, clientY: 324 });
      assert.equal(
        harness.animationFrame.pendingCount(),
        1,
        'Burst of pointermove events must coalesce into a single pending rAF',
      );
      assert.equal(
        rectReads,
        1,
        'pointermove must reuse cached DOMRect instead of calling getBoundingClientRect',
      );

      // Flush rAF -> updates ball position to X 65%, Y 54% (still Midfield)
      act(() => {
        harness.animationFrame.flush();
      });
      assert.match(ballToken.getAttribute('aria-label') ?? '', /X 65%, Y 54%/);
      assert.equal(
        screen.getByTestId('desktop-transition-matchup').textContent,
        initialMatchup,
        'In-stage drag must not re-sync settled matchup state before pointerup',
      );

      // Duplicate rounded coordinate (261/400 = 65.25 -> 65, 325/600 = 54.17 -> 54) short-circuits cleanly
      fireEvent.pointerMove(ballToken, { pointerId: 1, clientX: 261, clientY: 325 });
      act(() => {
        harness.animationFrame.flush();
      });
      assert.match(ballToken.getAttribute('aria-label') ?? '', /X 65%, Y 54%/);

      // Zero desktop getComputedStyle calls across the entire drag sequence
      assert.equal(
        computedStyleCalls,
        0,
        'Desktop ball drag must not trigger window.getComputedStyle',
      );

      // Pointer up settles final position and clears cached rect
      fireEvent.pointerUp(ballToken, { pointerId: 1, clientX: 260, clientY: 324 });
      assert.equal(rectReads, 1);

      // Crossing stage boundary: drag up into Final Third (y = 20%)
      fireEvent.pointerDown(ballToken, { pointerId: 2, clientX: 260, clientY: 324 });
      assert.equal(rectReads, 2, 'New drag gesture reads DOMRect once');
      fireEvent.pointerMove(ballToken, { pointerId: 2, clientX: 200, clientY: 120 });
      act(() => {
        harness.animationFrame.flush();
      });
      const finalThirdBtn = screen.getByRole('button', { name: 'Final Third' });
      assert.equal(
        finalThirdBtn.getAttribute('aria-pressed'),
        'true',
        'Crossing into Final Third must update the active Game Phase button',
      );

      // Pending rAF is cancelled on pointercancel without updating further
      fireEvent.pointerMove(ballToken, { pointerId: 2, clientX: 100, clientY: 480 });
      assert.equal(harness.animationFrame.pendingCount(), 1);
      fireEvent.pointerCancel(ballToken, { pointerId: 2 });
      assert.equal(
        harness.animationFrame.pendingCount(),
        0,
        'pointercancel must cancel any pending rAF callback',
      );
      assert.match(ballToken.getAttribute('aria-label') ?? '', /X 50%, Y 20%/);
    } finally {
      harness.window.getComputedStyle = originalGetComputedStyle;
    }
  });

  test('R752: discrete ball interactions (pitch click, keyboard nudge, stage preset, Reset Ball) and resize/unmount cleanup work cleanly', () => {
    const { unmount } = render(
      <StatefulPitchBuilder
        initialPlayers={makeComponentSquad()}
        initialShape="4-3-3 DM Wide"
        onSnapshot={() => {}}
      />,
    );

    fireEvent.click(screen.getByTestId('ball-sim-toggle'));
    const pitchCanvas = harness.document.querySelector(
      '[data-swipe-ignore="true"]',
    ) as HTMLDivElement;
    const ballToken = screen.getByTestId('pitch-ball-token');

    let rectReads = 0;
    pitchCanvas.getBoundingClientRect = () => {
      rectReads += 1;
      return {
        left: 0,
        top: 0,
        right: 400,
        bottom: 600,
        width: 400,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    };

    // 1. Pitch click moves ball and settles immediately
    fireEvent.click(pitchCanvas, { clientX: 120, clientY: 120 });
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 30%, Y 20%/);
    assert.equal(
      screen.getByRole('button', { name: 'Final Third' }).getAttribute('aria-pressed'),
      'true',
    );

    // 2. Keyboard ArrowDown nudge shifts Y by +5%
    fireEvent.keyDown(ballToken, { key: 'ArrowDown' });
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 30%, Y 25%/);

    // 3. Stage preset click preserves X and moves Y to Build-Up preset (78%)
    fireEvent.click(screen.getByRole('button', { name: 'Build-Up' }));
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 30%, Y 78%/);
    assert.equal(
      screen.getByRole('button', { name: 'Build-Up' }).getAttribute('aria-pressed'),
      'true',
    );

    // 4. Reset Ball returns to DEFAULT_BALL_POSITION (50%, 42%, Midfield)
    fireEvent.click(screen.getByTestId('ball-sim-reset'));
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 50%, Y 42%/);
    assert.equal(
      screen.getByRole('button', { name: 'Midfield' }).getAttribute('aria-pressed'),
      'true',
    );

    // 5. Window resize during drag clears cached rect so next pointermove re-reads fresh bounds
    const readsBeforeDrag = rectReads;
    fireEvent.pointerDown(ballToken, { pointerId: 5, clientX: 200, clientY: 300 });
    assert.equal(rectReads, readsBeforeDrag + 1);
    fireEvent(harness.window, new harness.window.Event('resize'));
    fireEvent.pointerMove(ballToken, { pointerId: 5, clientX: 220, clientY: 300 });
    act(() => {
      harness.animationFrame.flush();
    });
    assert.equal(
      rectReads,
      readsBeforeDrag + 2,
      'Window resize must invalidate cached DOMRect so next frame reads fresh bounds',
    );

    // 6. Unmount cancels any pending rAF cleanly
    fireEvent.pointerMove(ballToken, { pointerId: 5, clientX: 240, clientY: 300 });
    assert.equal(harness.animationFrame.pendingCount(), 1);
    unmount();
    assert.equal(
      harness.animationFrame.pendingCount(),
      0,
      'Unmounting PitchCanvasLayer must cancel pending rAF',
    );
  });

  test('R774: toggles Ball Sim overlays, zone grid, keyboard/pointer ball moves, Reset Ball, and swapMode click suppression', () => {
    render(<StatefulPitchBuilder onSnapshot={() => {}} />);

    // Initially Ball Sim is off
    assert.equal(screen.queryByTestId('ball-sim-svg'), null);
    assert.equal(screen.queryByTestId('pitch-ball-token'), null);
    assert.equal(screen.queryByTestId('zone-overload-grid-toggle'), null);

    // 1. Toggle Ball Sim on -> ball-sim-svg, pitch-ball-token, zone-overload-grid-toggle appear
    const ballSimToggle = screen.getByTestId('ball-sim-toggle');
    fireEvent.click(ballSimToggle);
    assert.equal(ballSimToggle.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByTestId('ball-sim-svg'));
    const ballToken = screen.getByTestId('pitch-ball-token') as HTMLButtonElement;
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 50%, Y 42%/);

    // 2. Toggle 15-Zone Overload Grid on and verify pitch-zone-overload-grid renders
    const gridToggle = screen.getByTestId('zone-overload-grid-toggle');
    assert.equal(screen.queryByTestId('pitch-zone-overload-grid'), null);
    fireEvent.click(gridToggle);
    assert.equal(gridToggle.getAttribute('aria-pressed'), 'true');
    assert.ok(screen.getByTestId('pitch-zone-overload-grid'));

    // 3. Switch to Out of Possession phase -> ball-sim-loe-line and ball-sim-presser-vector render
    fireEvent.click(screen.getByRole('button', { name: 'OOP' }));
    assert.ok(screen.getByTestId('ball-sim-loe-line'));
    assert.ok(screen.getByTestId('ball-sim-presser-vector'));

    // 4. Keyboard arrow nudging on pitch-ball-token
    fireEvent.keyDown(ballToken, { key: 'ArrowRight' });
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 55%, Y 42%/);
    fireEvent.keyDown(ballToken, { key: 'ArrowUp' });
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 55%, Y 37%/);

    // 5. Pointer drag updates on pitch-ball-token
    const pitchCanvas = ballToken.parentElement as HTMLElement;
    assert.ok(pitchCanvas, 'Expected pitch canvas container');
    pitchCanvas.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 400,
        height: 600,
        right: 400,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    fireEvent.pointerDown(ballToken, { pointerId: 1, clientX: 220, clientY: 222 });
    fireEvent.pointerMove(ballToken, { pointerId: 1, clientX: 300, clientY: 180 });
    act(() => {
      harness.animationFrame.flush();
    });
    fireEvent.pointerUp(ballToken, { pointerId: 1, clientX: 300, clientY: 180 });
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 75%, Y 30%/);

    // 6. Reset Ball restores default coordinates (50%, 42%)
    fireEvent.click(screen.getByTestId('ball-sim-reset'));
    assert.match(ballToken.getAttribute('aria-label') ?? '', /X 50%, Y 42%/);

    // 7. swapMode suppresses pitch-background clicks and disables ball token
    fireEvent.click(screen.getByRole('button', { name: /Swap Players/i }));
    assert.equal(ballToken.disabled, true);
    fireEvent.click(pitchCanvas, { clientX: 100, clientY: 100 });
    assert.match(
      ballToken.getAttribute('aria-label') ?? '',
      /X 50%, Y 42%/,
      'Clicking pitch background in swapMode must not move simulation ball',
    );
  });

  test('R774: launches RoleWeightEditorDrawer from open-role-weights-btn and PitchInspectStrip and updates label to Weights (Custom)', async () => {
    render(<StatefulPitchBuilder onSnapshot={() => {}} />);

    // Select ST slot so slot editor & PitchInspectStrip are active
    const stTile = getPitchTileBySlotPrefix(harness.document, 'ST');
    fireEvent.click(stTile);

    // 1. Open RoleWeightEditorDrawer via open-role-weights-btn
    const weightsBtn = screen.getByTestId('open-role-weights-btn');
    assert.match(weightsBtn.textContent ?? '', /Role Weights/);
    fireEvent.click(weightsBtn);

    const drawer = await waitFor(() => screen.getByRole('dialog', { name: /Role Weight Editor/i }));
    assert.ok(drawer, 'Expected RoleWeightEditorDrawer dialog to open from open-role-weights-btn');

    // Adjust first slider and save custom weights -> button label updates to Weights (Custom)
    const slider = drawer.querySelector('input[type="range"]') as HTMLInputElement | null;
    assert.ok(slider, 'Expected attribute weight range slider inside RoleWeightEditorDrawer');
    const nextVal = slider.value === '5' ? '4.5' : '5';
    fireEvent.change(slider, { target: { value: nextVal } });

    const saveBtn = screen.getByTestId('save-role-weights-btn');
    fireEvent.click(saveBtn);

    await waitFor(() => {
      assert.equal(screen.queryByRole('dialog', { name: /Role Weight Editor/i }), null);
      assert.match(
        screen.getByTestId('open-role-weights-btn').textContent ?? '',
        /Weights \(Custom\)/,
      );
    });

    // 2. Launch RoleWeightEditorDrawer from PitchInspectStrip
    const inspectStrip = screen.getByTestId('pitch-inspect-strip');
    const stripButtons = Array.from(inspectStrip.querySelectorAll('button')) as HTMLButtonElement[];
    const detailsBtn = stripButtons.find((b) => /Details/i.test(b.textContent ?? ''));
    assert.ok(detailsBtn, 'Expected Details toggle inside PitchInspectStrip');
    fireEvent.click(detailsBtn);

    const expandedStripButtons = Array.from(
      inspectStrip.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    const stripWeightsBtn = expandedStripButtons.find((b) =>
      /Edit Custom Role Weights|Role Weights/i.test(b.textContent ?? ''),
    );
    assert.ok(stripWeightsBtn, 'Expected Role Weights trigger inside PitchInspectStrip');
    assert.match(stripWeightsBtn.textContent ?? '', /Edit Custom Role Weights/);
    fireEvent.click(stripWeightsBtn);

    await waitFor(() => {
      assert.ok(screen.getByRole('dialog', { name: /Role Weight Editor/i }));
    });
  });

  test('R874: uses auto-fit wrapping grid for Opposition Defensive Block and wraps Slot Editor Fit badge without shrink-0', async () => {
    render(<StatefulPitchBuilder onSnapshot={() => {}} />);

    // 1. Expand Opposition Overlay controls and verify Defensive Block group uses rem-based auto-fit grid
    const oppOverlayToggle = screen.getByRole('button', { name: /Opponent Overlay|Opposition/i });
    fireEvent.click(oppOverlayToggle);

    const blockGroup = await waitFor(() =>
      screen.getByRole('group', { name: 'Opponent defensive block height' }),
    );
    assert.match(blockGroup.className, /grid-cols-\[repeat\(auto-fit,minmax\(5\.5rem,1fr\)\)\]/);
    assert.doesNotMatch(blockGroup.className, /\bgrid-cols-3\b/);

    // 2. Select ST slot and verify Slot Editor Fit StatusBadge wraps cleanly without shrink-0
    const stTile = getPitchTileBySlotPrefix(harness.document, 'ST');
    fireEvent.click(stTile);

    const fitBadge = await waitFor(() => screen.getByText(/Fit \d+% \(IP \d+% \/ OOP \d+%\)/));
    assert.match(fitBadge.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(fitBadge.className, /\bwhitespace-nowrap\b/);
    assert.doesNotMatch(fitBadge.className, /\bshrink-0\b/);
  });

  test('stacks mobile pitch marker position and fit labels at 32px root font size while keeping single-line markers at 16px', async () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });
    harness.matchMedia.setMatches((q) => q.includes('max-width: 639px'));
    const origGetComputedStyle = harness.window.getComputedStyle.bind(harness.window);
    let simulatedRootFontPx = 16;
    harness.window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
      const style = origGetComputedStyle(el, pseudo);
      if (el === harness.document.documentElement) {
        return new Proxy(style, {
          get(target, prop, receiver) {
            if (prop === 'fontSize') return `${simulatedRootFontPx}px`;
            const value = Reflect.get(target, prop, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      }
      return style;
    }) as typeof window.getComputedStyle;

    // 1. At 16px root font size, headers stay single-line and canvas uses min-h-[30rem]
    const view = render(<StatefulPitchBuilder onSnapshot={() => {}} />);
    const lcbTile16 = getPitchTileBySlotPrefix(harness.document, 'LCB');
    assert.ok(lcbTile16.className.split(/\s+/).includes('pitch-chip-px'));
    assert.ok(lcbTile16.className.split(/\s+/).includes('min-h-[48px]'));
    const header16 = lcbTile16.firstElementChild as HTMLElement | null;
    assert.ok(header16);
    assert.equal(header16.className.split(/\s+/).includes('flex-col'), false);
    assert.match(header16.textContent ?? '', /LCB \d+%/);
    const pitchCanvas16 = lcbTile16.closest('[data-swipe-ignore="true"]') as HTMLElement | null;
    assert.ok(pitchCanvas16?.className.includes('min-h-[30rem]'));

    // 2. At 32px root font size (200% text zoom), headers stack label and fit% on two lines and canvas expands to min-h-[42rem]
    simulatedRootFontPx = 32;
    await act(async () => {
      harness.window.dispatchEvent(new harness.window.Event('resize'));
    });

    await waitFor(() => {
      const lcbTile32 = getPitchTileBySlotPrefix(harness.document, 'LCB');
      const header32 = lcbTile32.firstElementChild as HTMLElement | null;
      assert.ok(header32);
      assert.ok(header32.className.split(/\s+/).includes('flex-col'));
      const lineSpans = Array.from(header32.children);
      assert.equal(lineSpans.length, 2);
      assert.equal(lineSpans[0]?.textContent?.trim(), 'LCB');
      assert.match(lineSpans[1]?.textContent?.trim() ?? '', /^\d+%$/);
      const innerTruncateSpans = header32.querySelectorAll('span.min-w-0.max-w-full.truncate');
      assert.ok(innerTruncateSpans.length >= 2);
      const pitchCanvas32 = lcbTile32.closest('[data-swipe-ignore="true"]') as HTMLElement | null;
      assert.ok(pitchCanvas32?.className.includes('min-h-[42rem]'));
    });

    view.unmount();
  });

  test('emits tactics_formation_preset_changed on preset select change and suppresses no-op selection', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    try {
      await initTelemetry(
        { posthogKey: 'phc_formation_preset' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const view = render(<StatefulPitchBuilder onSnapshot={() => {}} />);

      // Zero events on initial mount
      assert.equal(
        captured.filter((e) => e.event === 'tactics_formation_preset_changed').length,
        0,
      );

      const formationSelect = view.getByLabelText('Formation preset shape') as HTMLSelectElement;
      const initialShape = formationSelect.value;
      const nextShape =
        initialShape === '4-2-3-1 DM AM Wide' ? '4-3-3 DM Wide' : '4-2-3-1 DM AM Wide';

      // Selecting the already-active formation is a no-op
      fireEvent.change(formationSelect, { target: { value: initialShape } });
      assert.equal(
        captured.filter((e) => e.event === 'tactics_formation_preset_changed').length,
        0,
      );

      // Selecting a different formation emits tactics_formation_preset_changed once
      fireEvent.change(formationSelect, { target: { value: nextShape } });
      const presetEvents = captured.filter((e) => e.event === 'tactics_formation_preset_changed');
      assert.equal(presetEvents.length, 1);
      assert.equal(presetEvents[0]?.properties?.shape, nextShape);
      assert.equal(typeof presetEvents[0]?.properties?.has_saved_slots, 'boolean');

      // Re-selecting the now-active formation is a no-op
      fireEvent.change(formationSelect, { target: { value: nextShape } });
      assert.equal(
        captured.filter((e) => e.event === 'tactics_formation_preset_changed').length,
        1,
      );

      view.unmount();
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('WCAG 2.2 SC 4.1.3 & 2.4.3: pitch banners keep buttons outside live regions and restore focus to surviving toolbar controls on action or dismiss', async () => {
    const view = render(
      <StatefulPitchBuilder
        initialCustomSlots={[
          {
            slotId: 'ST',
            ipRole: 'Channel Forward',
            oopRole: 'Pressing Centre Forward',
            playerId: 'mc-2',
          },
        ]}
        onSnapshot={() => {}}
      />,
    );

    const assertNoButtonsInsideStatus = () => {
      const statusRegions = Array.from(document.querySelectorAll('[role="status"]'));
      assert.ok(statusRegions.length > 0, 'Expected at least one role="status" live region');
      for (const region of statusRegions) {
        assert.equal(
          region.querySelectorAll('button').length,
          0,
          `No <button> may sit inside role="status": "${region.textContent?.slice(0, 80)}"`,
        );
      }
    };

    const assertFocusOnEnabledToolbarButton = (label: string) => {
      const active = document.activeElement as HTMLButtonElement | null;
      assert.ok(active && active.tagName === 'BUTTON', `${label}: expected focus on a <button>`);
      assert.equal(active.disabled, false, `${label}: focused toolbar button must be enabled`);
      assert.notEqual(active, document.body, `${label}: focus must not drop to document.body`);
    };

    // Open Setup disclosure so lineup mode & Reset Slots toolbar controls are visible
    fireEvent.click(screen.getByRole('button', { name: /Setup/i }));

    // 1. Best XI preview banner -> Return to Custom XI
    fireEvent.click(screen.getByRole('button', { name: /Best XI/i }));
    assert.ok(screen.getByText(/Previewing Best XI/i));
    assertNoButtonsInsideStatus();
    const returnBtn = screen.getByRole('button', { name: 'Return to Custom XI' });
    returnBtn.focus();
    fireEvent.click(returnBtn);
    assert.equal(Boolean(screen.queryByText(/Previewing Best XI/i)), false);
    assertFocusOnEnabledToolbarButton('Return to Custom XI');

    // 2. Best XI preview banner -> Apply Best XI to Custom
    fireEvent.click(screen.getByRole('button', { name: /Best XI/i }));
    assertNoButtonsInsideStatus();
    const applyBtn = screen.getByRole('button', { name: 'Apply Best XI to Custom' });
    applyBtn.focus();
    fireEvent.click(applyBtn);
    assert.equal(Boolean(screen.queryByText(/Previewing Best XI/i)), false);
    assertFocusOnEnabledToolbarButton('Apply Best XI to Custom');

    // 3. Reset Slots undo banner -> Undo
    fireEvent.click(screen.getByRole('button', { name: /Reset Slots/i }));
    assert.ok(screen.getByText(/Cleared 11 custom slots/i));
    assertNoButtonsInsideStatus();
    const undoResetBtn = screen.getByRole('button', { name: 'Undo' });
    undoResetBtn.focus();
    fireEvent.click(undoResetBtn);
    assert.equal(Boolean(screen.queryByText(/Cleared 11 custom slots/i)), false);
    assertFocusOnEnabledToolbarButton('Undo reset');

    // 4. Reset Slots undo banner -> Dismiss reset notice (Reset Slots is disabled when customSlots === 0, so fallback skips it)
    fireEvent.click(screen.getByRole('button', { name: /Reset Slots/i }));
    assert.ok(screen.getByText(/Cleared 11 custom slots/i));
    const dismissResetBtn = screen.getByRole('button', { name: 'Dismiss reset notice' });
    dismissResetBtn.focus();
    fireEvent.click(dismissResetBtn);
    assert.equal(Boolean(screen.queryByText(/Cleared 11 custom slots/i)), false);
    assertFocusOnEnabledToolbarButton('Dismiss reset notice');

    // 5. Atomic pitch swap undo banner -> Undo Swap and Dismiss swap notice
    const triggerSwap = () => {
      fireEvent.click(screen.getByRole('button', { name: /Swap Players/i }));
      assertNoButtonsInsideStatus();
      fireEvent.click(getPitchTileBySlotPrefix(document, 'ST'));
      fireEvent.click(getPitchTileBySlotPrefix(document, 'LW'));
    };

    triggerSwap();
    assert.ok(screen.getByText(/IP\/OOP slot roles preserved/i));
    assertNoButtonsInsideStatus();
    const undoSwapBtn = screen.getByRole('button', { name: 'Undo Swap' });
    undoSwapBtn.focus();
    fireEvent.click(undoSwapBtn);
    assert.equal(Boolean(screen.queryByText(/IP\/OOP slot roles preserved/i)), false);
    assertFocusOnEnabledToolbarButton('Undo Swap');

    triggerSwap();
    assert.ok(screen.getByText(/IP\/OOP slot roles preserved/i));
    const dismissSwapBtn = screen.getByRole('button', { name: 'Dismiss swap notice' });
    dismissSwapBtn.focus();
    fireEvent.click(dismissSwapBtn);
    assert.equal(Boolean(screen.queryByText(/IP\/OOP slot roles preserved/i)), false);
    assertFocusOnEnabledToolbarButton('Dismiss swap notice');

    view.unmount();
  });

  test('R959: injectLazyModuleFault covers FormationFitRetrainingDrawer, PitchPositionCoverSheet, and RoleWeightEditorDrawer with Reload View recovery', async () => {
    const origError = console.error;
    console.error = () => {};
    const players = makeComponentSquad();

    try {
      // 1. FormationFitRetrainingDrawer (inline LazyBoundary)
      const clearFitFault = injectLazyModuleFault({
        kind: 'component',
        key: 'InteractivePitchBuilder:FormationFitRetrainingDrawer',
        error: new Error('Simulated FormationFitRetrainingDrawer chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      const view1 = render(<StatefulPitchBuilder initialPlayers={players} onSnapshot={() => {}} />);

      fireEvent.click(screen.getByRole('button', { name: /Fit & Retraining/i }));
      await screen.findByText(
        /Formation Fit and Retraining encountered an unexpected data issue/i,
        undefined,
        {
          timeout: 5000,
        },
      );

      clearFitFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
      await waitFor(
        () => {
          assert.equal(
            screen.queryByText(
              /Formation Fit and Retraining encountered an unexpected data issue/i,
            ),
            null,
          );
        },
        { timeout: 5000 },
      );
      view1.unmount();

      // 2. PitchPositionCoverSheet (OverlayBoundary)
      const clearCoverFault = injectLazyModuleFault({
        kind: 'component',
        key: 'InteractivePitchBuilder:PitchPositionCoverSheet',
        error: new Error('Simulated PitchPositionCoverSheet chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      const view2 = render(<StatefulPitchBuilder initialPlayers={players} onSnapshot={() => {}} />);

      fireEvent.click(getPitchTileBySlotPrefix(document, 'ST'));
      fireEvent.click(screen.getAllByRole('button', { name: /^Cover \(\d+\)$/i })[0]);
      await screen.findByText('Position Depth and Cover could not load', undefined, {
        timeout: 5000,
      });

      clearCoverFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
      await waitFor(
        () => {
          assert.equal(screen.queryByText('Position Depth and Cover could not load'), null);
        },
        { timeout: 5000 },
      );
      view2.unmount();

      // 3. RoleWeightEditorDrawer (OverlayBoundary)
      const clearWeightsFault = injectLazyModuleFault({
        kind: 'component',
        key: 'InteractivePitchBuilder:RoleWeightEditorDrawer',
        error: new Error('Simulated RoleWeightEditorDrawer chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      const view3 = render(<StatefulPitchBuilder initialPlayers={players} onSnapshot={() => {}} />);

      fireEvent.click(getPitchTileBySlotPrefix(document, 'ST'));
      fireEvent.click(screen.getByTestId('open-role-weights-btn'));
      await screen.findByText('Role Weight Editor could not load', undefined, { timeout: 5000 });

      clearWeightsFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));
      await waitFor(
        () => {
          assert.equal(screen.queryByText('Role Weight Editor could not load'), null);
        },
        { timeout: 5000 },
      );
      view3.unmount();
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
