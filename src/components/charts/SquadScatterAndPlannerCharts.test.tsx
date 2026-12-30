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
import { CurrencyProvider } from '../../context/CurrencyContext';
import type { PlayerRecord } from '../../types/fm27';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import {
  InteractiveScatterExplorer,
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

function makeScatterPlayer(
  overrides: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord {
  return {
    number: 10,
    apps: '24',
    minutes: 2100,
    rating: 7.3,
    goals: 8,
    xG: 7.1,
    xGPer90: 0.3,
    assists: 6,
    xA: 5.5,
    xAPer90: 0.24,
    drbPer90: 2.2,
    prPassesPer90: 5.1,
    hdrPct: 58,
    intPer90: 1.3,
    tckPct: 72,
    personality: 'Resolute',
    age: 24,
    ability: 4,
    potential: 4.5,
    expires: '2029',
    nation: 'ENG',
    wagePw: 85_000,
    status: 'Starter',
    squadUnit: 'First Team',
    ipRole: 'Central Midfielder',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      passing: 15,
      vision: 15,
      finishing: 14,
      tackling: 13,
      decisions: 15,
    },
    ...overrides,
  };
}

describe('SquadScatterAndPlannerCharts interaction telemetry', () => {
  let harness: ComponentTestHarness;
  let captured: Array<{ event: string; properties?: Record<string, unknown> }>;

  beforeEach(async () => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    captured = [];
    await initTelemetry(
      { posthogKey: 'phc_scatter_planner_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('SquadDepthAndPlannerChart emits squad_planner_interacted on scope and season switches', () => {
    render(
      <SquadDepthAndPlannerChart
        positionalNeeds={[]}
        squadPlanner={makeMultiSeasonPlanner()}
        lastMatchTactic={makeLastMatchTactic()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /All Positions/i }));
    fireEvent.click(screen.getByRole('button', { name: /Next Season/i }));

    const plannerEvents = captured.filter((e) => e.event === 'squad_planner_interacted');
    assert.equal(plannerEvents.length, 2);
    assert.equal(plannerEvents[0].properties?.control, 'scope');
    assert.equal(plannerEvents[0].properties?.scope, 'all');
    assert.equal(plannerEvents[1].properties?.control, 'season');
    assert.equal(plannerEvents[1].properties?.season_offset, 1);
    assert.equal(JSON.stringify(plannerEvents).includes('David Raya'), false);
  });

  test('InteractiveScatterExplorer emits squad_scatter_interacted on explicit controls/clicks and never on hover', () => {
    const players: PlayerRecord[] = [
      makeScatterPlayer({
        id: 'p-1',
        name: 'Declan Rice',
        position: 'DM, M (C)',
        age: 26,
        rating: 7.4,
      }),
      makeScatterPlayer({
        id: 'p-2',
        name: 'Bukayo Saka',
        position: 'AM (R)',
        age: 24,
        rating: 7.6,
      }),
      makeScatterPlayer({
        id: 'p-3',
        name: 'William Saliba',
        position: 'D (C)',
        age: 24,
        rating: 7.5,
      }),
      makeScatterPlayer({
        id: 'p-4',
        name: 'Gabriel Jesus',
        position: 'ST (C)',
        age: 28,
        rating: 7.1,
      }),
    ];

    const { container } = render(
      <CurrencyProvider currencySymbol="£">
        <InteractiveScatterExplorer players={players} onSelectPlayer={() => {}} />
      </CurrencyProvider>,
    );

    // Hovering a scatter point must emit zero events
    const dotGroup = container.querySelector('svg g.cursor-pointer');
    assert.ok(dotGroup, 'Expected scatter plot dot group');
    fireEvent.mouseEnter(dotGroup);
    fireEvent.mouseLeave(dotGroup);
    assert.equal(captured.length, 0);

    // Clicking a scatter point emits point_selected
    fireEvent.click(dotGroup);
    const selectEvent = captured.find(
      (e) => e.event === 'squad_scatter_interacted' && e.properties?.control === 'point_selected',
    );
    assert.ok(selectEvent);
    assert.equal(selectEvent.properties?.target_kind, 'squad');

    // Preset click
    const attackBtn = screen.getByRole('button', { name: /xG\/90 vs xA\/90/i });
    fireEvent.click(attackBtn);
    const presetEvent = captured.find(
      (e) => e.event === 'squad_scatter_interacted' && e.properties?.control === 'preset',
    );
    assert.ok(presetEvent);
    assert.equal(presetEvent.properties?.preset, 'attackOutput');

    // Position filter click
    const midBtn = screen.getByRole('button', { name: /^MID$/i });
    fireEvent.click(midBtn);
    const posEvent = captured.find(
      (e) => e.event === 'squad_scatter_interacted' && e.properties?.control === 'position',
    );
    assert.ok(posEvent);
    assert.equal(posEvent.properties?.position_group, 'MID');

    // Swap axes
    const swapBtn = screen.getByRole('button', { name: /Swap X and Y axes/i });
    fireEvent.click(swapBtn);
    const swapEvent = captured.find(
      (e) => e.event === 'squad_scatter_interacted' && e.properties?.control === 'swap_axes',
    );
    assert.ok(swapEvent);

    // View mode toggle to Ranked List
    const listBtn = screen.getByRole('tab', { name: /Ranked List/i });
    fireEvent.click(listBtn);
    const viewEvent = captured.find(
      (e) => e.event === 'squad_scatter_interacted' && e.properties?.control === 'view_mode',
    );
    assert.ok(viewEvent);
    assert.equal(viewEvent.properties?.view_mode, 'list');

    // Zero player names leaked in any payload
    assert.equal(JSON.stringify(captured).includes('Declan Rice'), false);
    assert.equal(JSON.stringify(captured).includes('Bukayo Saka'), false);
  });
});
