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
import type { RestDefenseSlotNode } from '../utils/restDefenseEngine';
import { PitchInspectStrip } from './PitchInspectStrip';

function makeInspectSlot(overrides: Partial<SolvedSlot> = {}): SolvedSlot {
  return {
    slotId: 'CM-L',
    label: 'CM (L)',
    positionGroup: 'MID',
    flank: 'L',
    ipRole: 'Playmaker',
    oopRole: 'Pressing Central Midfielder',
    player: makeComponentPlayer({
      id: 'cm-1',
      name: 'Wout Verstraeten',
      position: 'M (C)',
      ability: 3.5,
      potential: 4.0,
      attributes: { stamina: 16, naturalFitness: 16 },
    }),
    ipFitPct: 86,
    oopFitPct: 82,
    combinedFitPct: 84,
    isNaturalPosition: true,
    warnings: [],
    x: 42,
    y: 48,
    ...overrides,
  } as SolvedSlot;
}

describe('R723 PitchInspectStrip interactions', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when slot is undefined', () => {
    render(<PitchInspectStrip slot={undefined} restNode={undefined} />);
    assert.equal(screen.queryByTestId('pitch-inspect-strip'), null);
  });

  test('toggles mobile Details panel and invokes Edit Role, View Card, Cover, and Role Weights actions', () => {
    let viewCardCalls = 0;
    let coverCalls = 0;
    let editorCalls = 0;
    let weightsCalls = 0;

    const restNode: RestDefenseSlotNode = {
      slotId: 'CM-L',
      category: 'BASE_ANCHOR',
      categoryLabel: 'Rest-Defense Anchor',
    } as RestDefenseSlotNode;

    render(
      <PitchInspectStrip
        slot={makeInspectSlot({
          warnings: ['Low stamina for pressing role'],
        })}
        restNode={restNode}
        coverCount={3}
        transitionShiftLabel="Shifts wide left"
        opposingLaneLabel="vs RW Inside Forward"
        hasCustomRoleWeights={true}
        onViewCard={() => {
          viewCardCalls += 1;
        }}
        onOpenCover={() => {
          coverCalls += 1;
        }}
        onJumpToEditor={() => {
          editorCalls += 1;
        }}
        onOpenRoleWeights={() => {
          weightsCalls += 1;
        }}
      />,
    );

    const toggleBtn = screen.getByRole('button', { name: /Details/i });
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
    assert.ok(screen.getByText('Custom'));

    fireEvent.click(toggleBtn);
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(screen.getByRole('button', { name: /Hide/i }));
    assert.ok(screen.getByText('Shifts wide left'));
    assert.ok(screen.getByText('vs RW Inside Forward'));
    assert.ok(screen.getByText(/Rest Defence Anchor/));
    assert.ok(screen.getByText('Low stamina for pressing role'));

    fireEvent.click(screen.getByRole('button', { name: /Edit Role/i }));
    fireEvent.click(screen.getByRole('button', { name: /View Card/i }));
    fireEvent.click(screen.getByRole('button', { name: /Cover \(3\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Edit Custom Role Weights/i }));

    assert.equal(editorCalls, 1);
    assert.equal(viewCardCalls, 1);
    assert.equal(coverCalls, 1);
    assert.equal(weightsCalls, 1);
  });

  test('renders mid/low fit tones, durability badges, rest defence variants, out-of-position fallback, and unassigned slot', () => {
    const view = render(
      <PitchInspectStrip
        slot={makeInspectSlot({
          combinedFitPct: 68,
          isNaturalPosition: false,
          warnings: [],
          player: makeComponentPlayer({
            attributes: { stamina: 12, naturalFitness: 12 },
          }),
        })}
        restNode={
          {
            slotId: 'CM-L',
            category: 'TRANSITION_SHUTTLE',
            categoryLabel: 'Transition Shuttle',
          } as RestDefenseSlotNode
        }
        onOpenRoleWeights={() => {}}
      />,
    );

    assert.ok(screen.getByText(/Out-of-position assignment/i));
    assert.ok(screen.getByRole('button', { name: /^Role Weights$/i }));

    // Low fit + low durability + ATTACKING_OUTLET
    view.rerender(
      <PitchInspectStrip
        slot={makeInspectSlot({
          combinedFitPct: 54,
          player: makeComponentPlayer({
            attributes: { stamina: 6, naturalFitness: 6 },
          }),
        })}
        restNode={
          {
            slotId: 'CM-L',
            category: 'ATTACKING_OUTLET',
            categoryLabel: 'Attacking Outlet',
          } as RestDefenseSlotNode
        }
      />,
    );
    assert.ok(screen.getAllByText('54% Fit').length >= 1);

    // Unassigned slot (player: null) with Cover-only action
    view.rerender(
      <PitchInspectStrip
        slot={makeInspectSlot({ player: null })}
        restNode={
          {
            slotId: 'CM-L',
            category: 'OTHER' as RestDefenseSlotNode['category'],
            categoryLabel: 'Balanced',
          } as RestDefenseSlotNode
        }
        onOpenCover={() => {}}
      />,
    );
    assert.ok(screen.getAllByText('Unassigned Slot').length >= 1);
    assert.equal(screen.queryByRole('button', { name: /View Card/i }), null);
  });

  test('R760: stacks mobile IP/OOP role summary above wrapping 44px Details and Edit Role buttons', () => {
    render(
      <PitchInspectStrip
        slot={makeInspectSlot({
          ipRole: 'Channel Forward',
          oopRole: 'Central Outlet Centre Forward',
        })}
        restNode={undefined}
        onJumpToEditor={() => {}}
      />,
    );

    const roleSummary = screen.getByText(
      'IP: Channel Forward · OOP: Central Outlet Centre Forward',
    );
    assert.ok(roleSummary.className.includes('break-words'));
    assert.ok(roleSummary.className.includes('min-w-0'));

    const detailsBtn = screen.getByRole('button', { name: /Details/i });
    const editRoleBtn = screen.getByRole('button', { name: /Edit Role/i });
    assert.ok(detailsBtn.className.includes('min-h-[44px]'));
    assert.ok(detailsBtn.className.includes('flex-1'));
    assert.ok(editRoleBtn.className.includes('min-h-[44px]'));
    assert.ok(editRoleBtn.className.includes('flex-1'));

    const actionRow = detailsBtn.parentElement;
    assert.ok(actionRow);
    assert.ok(actionRow.className.includes('flex-wrap'));
    assert.ok(!actionRow.className.includes('shrink-0'));
  });

  test('uses readable minimum basis on mobile identity container and wraps long player names so fit badge moves to row 2 at 200% zoom', () => {
    render(
      <PitchInspectStrip
        slot={makeInspectSlot({
          label: 'ST',
          combinedFitPct: 79,
          player: makeComponentPlayer({
            id: 'st-1',
            name: 'Kai Havertz',
            position: 'ST (C)',
          }),
        })}
        restNode={undefined}
        hasCustomRoleWeights={true}
      />,
    );

    const mobileNames = screen.getAllByText('Kai Havertz') as HTMLElement[];
    const mobileName = mobileNames.find((el) => el.className.includes('break-words'));
    assert.ok(mobileName, 'Expected mobile player name span to use break-words');
    const nameTokens = mobileName.className.split(/\s+/);
    assert.ok(nameTokens.includes('leading-snug'));
    assert.equal(nameTokens.includes('truncate'), false);

    const identityGroup = mobileName.parentElement;
    assert.ok(identityGroup);
    const idTokens = identityGroup.className.split(/\s+/);
    assert.ok(idTokens.includes('min-w-[min(100%,11rem)]'));
    assert.ok(idTokens.includes('flex-1'));
    assert.equal(idTokens.includes('min-w-0'), false);
  });
});
