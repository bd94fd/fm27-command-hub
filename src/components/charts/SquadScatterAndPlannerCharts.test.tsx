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
} from '../../test/domTestHarness';
import {
  SquadDepthAndPlannerChart,
  type SquadDepthAndPlannerChartProps,
} from './SquadScatterAndPlannerCharts';

type PlannerSlot = NonNullable<SquadDepthAndPlannerChartProps['squadPlanner']>[number];
type TacticBlueprint = NonNullable<SquadDepthAndPlannerChartProps['lastMatchTactic']>;

function makeMultiSeasonPlanner(): PlannerSlot[] {
  return [
    { seasonOffset: 0, slot: 0, playerNames: ['David Raya', 'Aaron Ramsdale'], playerUids: [1, 2] },
    {
      seasonOffset: 0,
      slot: 1,
      playerNames: ['William Saliba', 'Gabriel Magalhaes'],
      playerUids: [3, 4],
    },
    {
      seasonOffset: 0,
      slot: 2,
      playerNames: ['Declan Rice', 'Martin Odegaard'],
      playerUids: [5, 6],
    },
    { seasonOffset: 1, slot: 0, playerNames: ['David Raya'], playerUids: [1] },
    { seasonOffset: 1, slot: 1, playerNames: ['William Saliba'], playerUids: [3] },
    { seasonOffset: 2, slot: 0, playerNames: ['David Raya'], playerUids: [1] },
  ];
}

function makeLastMatchTactic(): TacticBlueprint {
  return {
    tacticName: '4-3-3 Press',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-4-2 Mid Block',
    styleName: 'Gegenpress',
    teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
    starters: [{ slotIndex: 0, position: 'GK', playerUid: 1, playerName: 'David Raya' }],
  } as unknown as TacticBlueprint;
}

describe('R760 SquadDepthAndPlannerChart mobile toggles', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 390, height: 844 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('enforces 44px mobile touch targets, desktop-shell overrides, and wrapping on scope and season toggles', () => {
    render(
      <SquadDepthAndPlannerChart
        positionalNeeds={[]}
        squadPlanner={makeMultiSeasonPlanner()}
        lastMatchTactic={makeLastMatchTactic()}
      />,
    );

    const activeXiBtn = screen.getByRole('button', { name: /Active XI/i });
    const allPositionsBtn = screen.getByRole('button', { name: /All Positions/i });
    const scopeWrapper = activeXiBtn.parentElement;
    assert.ok(scopeWrapper);
    assert.ok(scopeWrapper.className.includes('flex-wrap'));
    assert.ok(scopeWrapper.className.includes('max-w-full'));
    assert.ok(scopeWrapper.className.includes('sm:inline-flex'));
    assert.ok(scopeWrapper.className.includes('sm:shrink-0'));

    for (const btn of [activeXiBtn, allPositionsBtn]) {
      assert.ok(btn.className.includes('min-h-[44px]'));
      assert.ok(btn.className.includes('desktop-shell:min-h-[30px]'));
      assert.ok(btn.className.includes('max-w-full'));
    }

    const currentSeasonBtn = screen.getByRole('button', { name: /Current Season/i });
    const nextSeasonBtn = screen.getByRole('button', { name: /Next Season/i });
    const seasonPlusTwoBtn = screen.getByRole('button', { name: /In 2 Seasons/i });

    for (const btn of [currentSeasonBtn, nextSeasonBtn, seasonPlusTwoBtn]) {
      assert.ok(btn.className.includes('min-h-[44px]'));
      assert.ok(btn.className.includes('desktop-shell:min-h-[32px]'));
      assert.ok(btn.className.includes('max-w-full'));
    }

    // Switching scope and season updates pressed states cleanly
    assert.equal(activeXiBtn.getAttribute('aria-pressed'), 'true');
    fireEvent.click(allPositionsBtn);
    assert.equal(allPositionsBtn.getAttribute('aria-pressed'), 'true');

    fireEvent.click(nextSeasonBtn);
    assert.equal(nextSeasonBtn.getAttribute('aria-pressed'), 'true');
  });

  test('hides scope toggles without tactic XI and hides season selector with single season', () => {
    render(
      <SquadDepthAndPlannerChart
        positionalNeeds={[]}
        squadPlanner={[{ seasonOffset: 0, slot: 0, playerNames: ['David Raya'], playerUids: [1] }]}
        lastMatchTactic={null}
      />,
    );

    assert.equal(screen.queryByRole('button', { name: /Active XI/i }), null);
    assert.equal(screen.queryByRole('button', { name: /All Positions/i }), null);
    assert.equal(screen.queryByRole('button', { name: /Current Season/i }), null);
  });
});
