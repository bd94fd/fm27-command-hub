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
import type { PlayerRecord } from '../../types/fm27';
import { initTelemetry, resetTelemetryStateForTests } from '../../utils/telemetry';
import { resetUsageSignalStateForTests } from '../../utils/usageSignals';
import {
  AttributeRadarChart,
  PercentilePizzaChart,
  PlayerProgressionSparkline,
  RolePercentilePizzaChart,
} from './PlayerRadarAndPizzaCharts';
import { OutputPercentilePizzaChart } from './OutputPercentilePizzaChart';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    name: 'Bukayo Saka',
    position: 'AM (R)',
    number: 7,
    apps: '28',
    minutes: 2340,
    rating: 7.45,
    goals: 12,
    xG: 10.4,
    xGPer90: 0.4,
    assists: 9,
    xA: 8.1,
    xAPer90: 0.31,
    drbPer90: 3.1,
    prPassesPer90: 4.8,
    hdrPct: 48,
    intPer90: 0.9,
    tckPct: 68,
    personality: 'Model Professional',
    age: 24,
    ability: 4.5,
    potential: 5,
    expires: '2029',
    nation: 'ENG',
    wagePw: 195_000,
    status: 'Starter',
    squadUnit: 'First Team',
    ipRole: 'Inverted Winger',
    oopRole: 'Winger',
    notes: '',
    attributes: {
      pace: 16,
      acceleration: 16,
      stamina: 15,
      strength: 13,
      passing: 15,
      vision: 15,
      technique: 16,
      dribbling: 16,
      finishing: 15,
      firstTouch: 16,
      offTheBall: 16,
      decisions: 15,
      workRate: 15,
      tackling: 10,
      marking: 9,
      positioning: 11,
      composure: 15,
      anticipation: 15,
      agility: 16,
    },
    ...overrides,
  };
}

describe('PlayerRadarAndPizzaCharts interaction telemetry', () => {
  let harness: ComponentTestHarness;
  let captured: Array<{ event: string; properties?: Record<string, unknown> }>;

  beforeEach(async () => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    captured = [];
    await initTelemetry(
      { posthogKey: 'phc_player_charts_test' },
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

  test('AttributeRadarChart emits player_chart_inspected on click pin/unpin (single & compare) and never on hover', () => {
    const player = makePlayer();
    const compare = makePlayer({ id: 'p-2', name: 'Martin Odegaard', position: 'AM (C)' });

    const { container, rerender } = render(<AttributeRadarChart player={player} />);
    const spokeGroup = container.querySelector('svg g.cursor-pointer');
    assert.ok(spokeGroup, 'Expected clickable radar axis group');

    // Hover must emit zero events
    fireEvent.mouseEnter(spokeGroup);
    fireEvent.mouseLeave(spokeGroup);
    assert.equal(captured.length, 0);

    // Click pins then unpins
    fireEvent.click(spokeGroup);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'player_chart_inspected');
    assert.equal(captured[0].properties?.chart_kind, 'attribute_radar');
    assert.equal(captured[0].properties?.action, 'pin');
    assert.equal(captured[0].properties?.has_compare, false);

    fireEvent.click(spokeGroup);
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.action, 'unpin');

    // Compare mode sets has_compare: true
    rerender(<AttributeRadarChart player={player} comparePlayer={compare} />);
    fireEvent.click(spokeGroup);
    assert.equal(captured.length, 3);
    assert.equal(captured[2].properties?.has_compare, true);
    assert.equal(JSON.stringify(captured).includes('Bukayo'), false);
    assert.equal(JSON.stringify(captured).includes('Odegaard'), false);
  });

  test('RolePercentilePizzaChart emits player_chart_inspected with slice_category on slice click and ignores hover', () => {
    const player = makePlayer();
    const { container } = render(<RolePercentilePizzaChart player={player} />);
    const sliceGroup = container.querySelector('svg g.cursor-pointer');
    assert.ok(sliceGroup, 'Expected clickable role pizza slice');

    fireEvent.mouseEnter(sliceGroup);
    fireEvent.mouseLeave(sliceGroup);
    assert.equal(captured.length, 0);

    fireEvent.click(sliceGroup);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'player_chart_inspected');
    assert.equal(captured[0].properties?.chart_kind, 'role_pizza');
    assert.equal(captured[0].properties?.action, 'pin');
    assert.equal(captured[0].properties?.has_compare, false);
    assert.ok(
      ['physical', 'technical', 'mental', 'goalkeeping'].includes(
        String(captured[0].properties?.slice_category),
      ),
    );

    fireEvent.click(sliceGroup);
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.action, 'unpin');
  });

  test('PlayerProgressionSparkline emits pin, unpin, and step actions without leaking names or hovering', () => {
    const points = [
      {
        snapshotId: 's-1',
        saveDate: '01/08/2026',
        capturedAt: '2026-08-01T00:00:00.000Z',
        abilityStars: 3.5,
        potentialStars: 4.5,
        age: 23,
        avgCoreAttr: 13.8,
        netDeltaFromStart: 0,
        rating: 7.1,
      },
      {
        snapshotId: 's-2',
        saveDate: '01/01/2027',
        capturedAt: '2027-01-01T00:00:00.000Z',
        abilityStars: 4.0,
        potentialStars: 4.5,
        age: 23,
        avgCoreAttr: 14.3,
        netDeltaFromStart: 6,
        rating: 7.35,
      },
      {
        snapshotId: 's-3',
        saveDate: '01/05/2027',
        capturedAt: '2027-05-01T00:00:00.000Z',
        abilityStars: 4.5,
        potentialStars: 5.0,
        age: 24,
        avgCoreAttr: 14.9,
        netDeltaFromStart: 12,
        rating: 7.5,
      },
    ];

    const { container } = render(
      <PlayerProgressionSparkline points={points} playerName="Bukayo Saka" />,
    );
    const dotGroup = container.querySelector('svg g.cursor-pointer');
    assert.ok(dotGroup, 'Expected clickable progression dot');

    fireEvent.mouseEnter(dotGroup);
    fireEvent.mouseLeave(dotGroup);
    assert.equal(captured.length, 0);

    fireEvent.click(dotGroup);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'player_chart_inspected');
    assert.equal(captured[0].properties?.chart_kind, 'progression_sparkline');
    assert.equal(captured[0].properties?.action, 'pin');
    assert.equal(captured[0].properties?.has_compare, false);

    // Stepper button emits 'step' (advances pin from index 0 to index 1)
    const nextBtn = screen.getByRole('button', { name: /Next snapshot/i });
    fireEvent.click(nextBtn);
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.action, 'step');

    // Clicking the currently pinned dot (index 1) emits 'unpin'
    const allDots = container.querySelectorAll('svg g.cursor-pointer');
    assert.ok(allDots[1], 'Expected second progression dot');
    fireEvent.click(allDots[1]);
    assert.equal(captured.length, 3);
    assert.equal(captured[2].properties?.action, 'unpin');
    assert.equal(JSON.stringify(captured).includes('Bukayo'), false);
  });

  test('PercentilePizzaChart emits player_chart_inspected on slice click and ignores hover', () => {
    const slices = [
      {
        key: 'pace',
        label: 'Pace',
        shortLabel: 'PAC',
        value: 16,
        percentile: 88,
        category: 'physical' as const,
      },
      {
        key: 'passing',
        label: 'Passing',
        shortLabel: 'PAS',
        value: 15,
        percentile: 82,
        category: 'technical' as const,
      },
      {
        key: 'vision',
        label: 'Vision',
        shortLabel: 'VIS',
        value: 15,
        percentile: 91,
        category: 'mental' as const,
      },
      {
        key: 'tackling',
        label: 'Tackling',
        shortLabel: 'TCK',
        value: 10,
        percentile: 64,
        category: 'technical' as const,
      },
    ];
    const { container } = render(<PercentilePizzaChart slices={slices} playerName="Bukayo Saka" />);
    const sliceGroup = container.querySelector('svg g.cursor-pointer');
    assert.ok(sliceGroup, 'Expected clickable percentile pizza slice');

    fireEvent.mouseEnter(sliceGroup);
    fireEvent.mouseLeave(sliceGroup);
    assert.equal(captured.length, 0);

    fireEvent.click(sliceGroup);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'player_chart_inspected');
    assert.equal(captured[0].properties?.chart_kind, 'percentile_pizza');
    assert.equal(captured[0].properties?.action, 'pin');
    assert.equal(captured[0].properties?.has_compare, false);

    fireEvent.click(sliceGroup);
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.action, 'unpin');
  });

  test('R981: OutputPercentilePizzaChart emits player_chart_inspected on baseline switch and wedge/list pin/unpin, never on hover', () => {
    const player = makePlayer();
    const squad = [
      player,
      makePlayer({
        id: 'p-2',
        name: 'Leandro Trossard',
        position: 'AM (L)',
        goals: 8,
        xGPer90: 0.32,
        xAPer90: 0.25,
        drbPer90: 2.2,
        prPassesPer90: 3.4,
        intPer90: 0.5,
      }),
      makePlayer({
        id: 'p-3',
        name: 'Gabriel Martinelli',
        position: 'AM (L)',
        goals: 9,
        xGPer90: 0.35,
        xAPer90: 0.21,
        drbPer90: 3.8,
        prPassesPer90: 2.9,
        intPer90: 0.7,
      }),
    ];

    const { container } = render(
      <OutputPercentilePizzaChart player={player} squadPlayers={squad} defaultBaseline="squad" />,
    );

    const wedgeGroup = container.querySelector('svg g.cursor-pointer');
    assert.ok(wedgeGroup, 'Expected clickable output pizza wedge');

    // Hover must stay silent
    fireEvent.mouseEnter(wedgeGroup);
    fireEvent.mouseLeave(wedgeGroup);
    assert.equal(captured.length, 0);

    // Click SVG wedge -> pin, click again -> unpin
    fireEvent.click(wedgeGroup);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'player_chart_inspected');
    assert.equal(captured[0].properties?.chart_kind, 'output_percentile_pizza');
    assert.equal(captured[0].properties?.action, 'pin');
    assert.equal(captured[0].properties?.baseline, 'squad');
    assert.ok(captured[0].properties?.output_domain);

    fireEvent.click(wedgeGroup);
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.action, 'unpin');

    // Switch baseline tab -> baseline_switched; clicking active baseline stays silent
    const posGroupTab = screen.getByRole('tab', { name: /Group/i });
    fireEvent.click(posGroupTab);
    assert.equal(captured.length, 3);
    assert.equal(captured[2].event, 'player_chart_inspected');
    assert.equal(captured[2].properties?.chart_kind, 'output_percentile_pizza');
    assert.equal(captured[2].properties?.action, 'baseline_switched');
    assert.equal(captured[2].properties?.baseline, 'position_group');

    fireEvent.click(posGroupTab);
    assert.equal(captured.length, 3, 'Clicking already-active baseline must not emit');

    // Clicking a breakdown list row emits pin/unpin with current baseline
    const listButtons = Array.from(container.querySelectorAll('button')).filter(
      (btn) => btn.getAttribute('aria-pressed') !== null,
    );
    assert.ok(listButtons.length > 0, 'Expected clickable metric breakdown button');
    fireEvent.click(listButtons[0]);
    assert.equal(captured.length, 4);
    assert.equal(captured[3].properties?.action, 'pin');
    assert.equal(captured[3].properties?.baseline, 'position_group');
  });
});
