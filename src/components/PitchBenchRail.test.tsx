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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer } from '../test/componentFixtures';
import type { SolvedSlot } from '../utils/bestXiSolver';
import type { BenchRailEntry } from '../utils/mobilePitchLayout';
import { PitchBenchRail } from './PitchBenchRail';

function makeSlot(overrides: Partial<SolvedSlot> = {}): SolvedSlot {
  return {
    slotId: 'ST',
    label: 'ST',
    positionGroup: 'ST',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    flank: 'C',
    x: 50,
    y: 16,
    player: makeComponentPlayer({ id: 'starter-st', name: 'Kai Havertz', position: 'ST (C)' }),
    ipFitPct: 82,
    oopFitPct: 78,
    combinedFitPct: 80,
    isNaturalPosition: true,
    warnings: [],
    ...overrides,
  };
}

describe('PitchBenchRail component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when benchEntries is empty', () => {
    const { container } = render(
      <PitchBenchRail
        benchEntries={[]}
        selectedSlot={makeSlot()}
        onAssignToSelectedSlot={() => {}}
      />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('R594: unwraps multi-position badges on desktop with title tooltips and pointer-neutral Select to copy', () => {
    const assignedIds: string[] = [];
    const benchEntries: BenchRailEntry[] = [
      {
        player: makeComponentPlayer({
          id: 'bench-1',
          name: 'Gabriel Jesus',
          position: 'ST (C), AM (C)',
          ability: 4.0,
        }),
        isGoalkeeper: false,
        isSurplus: false,
        stamina: 15,
        durabilityLabel: 'Durable',
        cupBanOnly: false,
      },
      {
        player: makeComponentPlayer({
          id: 'bench-2',
          name: 'Oleksandr Zinchenko',
          position: 'D/WB (L), M (C)',
          ability: 3.5,
        }),
        isGoalkeeper: false,
        isSurplus: false,
        stamina: 14,
        durabilityLabel: 'Durable',
        cupBanOnly: true,
      },
    ];

    render(
      <PitchBenchRail
        benchEntries={benchEntries}
        selectedSlot={makeSlot({ label: 'ST' })}
        onAssignToSelectedSlot={(id) => {
          assignedIds.push(id);
        }}
      />,
    );

    const rail = screen.getByTestId('pitch-bench-rail');
    assert.ok(rail.textContent?.includes('Select to sub into ST'));
    assert.ok(!rail.textContent?.includes('Tap to'));

    const stBadge = screen.getByTitle('ST (C), AM (C)');
    assert.equal(stBadge.textContent?.trim(), 'ST (C), AM (C)');
    assert.ok(stBadge.className.includes('sm:max-w-none'));

    const wbBadge = screen.getByTitle('D/WB (L), M (C)');
    assert.equal(wbBadge.textContent?.trim(), 'D/WB (L), M (C)');
    assert.ok(wbBadge.className.includes('sm:max-w-none'));

    assert.ok(screen.getByText('CUP'));

    const buttons = screen.getAllByRole('button');
    assert.equal(buttons.length, 2);
    const firstTitle = buttons[0].getAttribute('title') ?? '';
    assert.ok(firstTitle.startsWith('Select to put Gabriel Jesus (ST (C), AM (C)) into ST ('));
    assert.ok(!firstTitle.includes('Tap to'));

    fireEvent.click(buttons[0]);
    assert.deepEqual(assignedIds, ['bench-1']);
  });

  test('supports readOnly and unselected slot states with position in button title', () => {
    const benchEntries: BenchRailEntry[] = [
      {
        player: makeComponentPlayer({
          id: 'bench-3',
          name: 'Raheem Sterling',
          position: 'AM (RL)',
          ability: 3.5,
        }),
        isGoalkeeper: false,
        isSurplus: false,
        stamina: null,
        durabilityLabel: 'Durable',
        cupBanOnly: false,
      },
    ];

    const { rerender } = render(
      <PitchBenchRail
        benchEntries={benchEntries}
        selectedSlot={makeSlot({ label: 'LW' })}
        readOnly
        onAssignToSelectedSlot={() => {}}
      />,
    );

    const readOnlyBtn = screen.getByRole('button') as HTMLButtonElement;
    assert.equal(readOnlyBtn.disabled, true);
    assert.ok(
      (readOnlyBtn.getAttribute('title') ?? '').includes(
        'Raheem Sterling (AM (RL)) — Switch to Best XI or Saved Tactic to swap players',
      ),
    );
    assert.ok(screen.getByText('Sta --'));

    rerender(
      <PitchBenchRail
        benchEntries={benchEntries}
        selectedSlot={undefined}
        onAssignToSelectedSlot={() => {}}
      />,
    );

    const noSlotBtn = screen.getByRole('button') as HTMLButtonElement;
    assert.equal(noSlotBtn.disabled, true);
    assert.equal(noSlotBtn.getAttribute('title'), 'Raheem Sterling (AM (RL))');
  });

  test('R760: uses rem-scaled mobile bench columns and wrapping bottom metadata row for 200% zoom', () => {
    const benchEntries: BenchRailEntry[] = [
      {
        player: makeComponentPlayer({
          id: 'bench-zoom-1',
          name: 'Gabriel Magalhaes',
          position: 'D (C)',
          ability: 4.0,
        }),
        isGoalkeeper: false,
        isSurplus: false,
        stamina: 14,
        durabilityLabel: 'Durable',
        cupBanOnly: true,
      },
    ];

    render(
      <PitchBenchRail
        benchEntries={benchEntries}
        selectedSlot={makeSlot()}
        onAssignToSelectedSlot={() => {}}
      />,
    );

    const rail = screen.getByTestId('pitch-bench-rail');
    const grid = rail.querySelector('[class*="grid-rows-2"]');
    assert.ok(grid, 'Expected 2-row mobile bench grid');
    assert.ok(grid.className.includes('auto-cols-[minmax(min(9.5rem,100%),1fr)]'));
    assert.ok(!grid.className.includes('144px'));

    const staminaEl = screen.getByText('Sta 14');
    const metaRow = staminaEl.parentElement?.parentElement;
    assert.ok(metaRow);
    assert.ok(metaRow.className.includes('flex-wrap'));
    assert.ok(screen.getByTitle('D (C)').className.includes('max-w-20'));
    assert.ok(screen.getByTitle('D (C)').className.includes('sm:max-w-none'));
  });
});
