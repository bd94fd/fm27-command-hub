/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useState } from 'react';
import {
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
import { InteractivePitchBuilder } from './InteractivePitchBuilder';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';

interface HarnessStateSnapshot {
  shape: FormationPresetKey;
  customSlots: PersistedCustomSlot[];
  shapeChanges: FormationPresetKey[];
  slotChanges: PersistedCustomSlot[][];
}

function StatefulPitchBuilder({
  initialShape = '4-3-3 DM Wide',
  initialCustomSlots = [],
  onSnapshot,
}: {
  initialShape?: FormationPresetKey;
  initialCustomSlots?: PersistedCustomSlot[];
  onSnapshot: (snapshot: HarnessStateSnapshot) => void;
}) {
  const [players] = useState(() => makeComponentSquad());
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

    // Opponent shape overlay ToggleButton keeps a stable accessible name across pressed states
    const overlayToggle = screen.getByRole('button', {
      name: 'Opponent shape overlay',
    }) as HTMLButtonElement;
    assert.equal(overlayToggle.getAttribute('aria-pressed'), 'false');
    fireEvent.click(overlayToggle);
    assert.equal(overlayToggle.getAttribute('aria-pressed'), 'true');
    assert.equal(overlayToggle.getAttribute('aria-label'), 'Opponent shape overlay');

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
});
