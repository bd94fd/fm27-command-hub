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
import type { SeasonTrajectoryResult } from '../utils/leagueProjections';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { LeagueTrajectoryChart } from './LeagueTrajectoryChart';

function makeTrajectory(): SeasonTrajectoryResult {
  return {
    hasFullSchedule: true,
    currentMatchday: 3,
    totalMatchdays: 30,
    totalTeams: 16,
    series: [
      {
        clubUid: 1,
        clubName: 'KVV Zelzate',
        isManagedClub: true,
        isNextOpponent: false,
        currentPosition: 1,
        currentPoints: 7,
        projectedPoints: 70,
        points: [
          { matchday: 1, points: 3, position: 2 },
          { matchday: 2, points: 4, position: 2 },
          { matchday: 3, points: 7, position: 1 },
        ],
      },
      {
        clubUid: 2,
        clubName: 'Deinze',
        isManagedClub: false,
        isNextOpponent: true,
        currentPosition: 2,
        currentPoints: 6,
        projectedPoints: 60,
        points: [
          { matchday: 1, points: 3, position: 1 },
          { matchday: 2, points: 6, position: 1 },
          { matchday: 3, points: 6, position: 2 },
        ],
      },
    ],
  };
}

describe('LeagueTrajectoryChart interaction telemetry (R981)', () => {
  let harness: ComponentTestHarness;
  let captured: Array<{ event: string; properties?: Record<string, unknown> }>;

  beforeEach(async () => {
    harness = createComponentTestHarness({ width: 1280, height: 900 });
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    captured = [];
    await initTelemetry(
      { posthogKey: 'phc_league_trajectory_test' },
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

  test('emits league_trajectory_chart_interacted on mode switch, SVG pin/unpin, stepper, and clear pin, never on hover or active mode click', () => {
    const { container } = render(
      <LeagueTrajectoryChart trajectory={makeTrajectory()} competitionName="First National" />,
    );

    // Clicking already-active mode stays silent
    const pointsBtn = screen.getByRole('button', { name: /Points Race/i });
    fireEvent.click(pointsBtn);
    assert.equal(captured.length, 0);

    // Switching to Matchday Position emits mode_switched
    const positionBtn = screen.getByRole('button', { name: /Matchday Position/i });
    fireEvent.click(positionBtn);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'league_trajectory_chart_interacted');
    assert.deepEqual(
      {
        mode: captured[0].properties?.mode,
        action: captured[0].properties?.action,
        input_method: captured[0].properties?.input_method,
      },
      { mode: 'position', action: 'mode_switched', input_method: 'button' },
    );

    // Hover on SVG hit rectangle stays silent
    const hitRects = Array.from(container.querySelectorAll('svg rect.cursor-pointer'));
    assert.ok(hitRects.length >= 2, 'Expected matchday hit rectangles');
    fireEvent.mouseEnter(hitRects[0]);
    fireEvent.mouseLeave(hitRects[0]);
    assert.equal(captured.length, 1);

    // Click hit rectangle -> pin, click again -> unpin
    fireEvent.click(hitRects[0]);
    assert.equal(captured.length, 2);
    assert.deepEqual(
      {
        mode: captured[1].properties?.mode,
        action: captured[1].properties?.action,
        input_method: captured[1].properties?.input_method,
      },
      { mode: 'position', action: 'pin', input_method: 'chart_click' },
    );

    fireEvent.click(hitRects[0]);
    assert.equal(captured.length, 3);
    assert.deepEqual(
      {
        mode: captured[2].properties?.mode,
        action: captured[2].properties?.action,
        input_method: captured[2].properties?.input_method,
      },
      { mode: 'position', action: 'unpin', input_method: 'chart_click' },
    );

    // Stepper emits step, then Clear pin emits unpin
    const prevBtn = screen.getByRole('button', { name: /Previous matchday/i });
    fireEvent.click(prevBtn);
    assert.equal(captured.length, 4);
    assert.deepEqual(
      {
        mode: captured[3].properties?.mode,
        action: captured[3].properties?.action,
        input_method: captured[3].properties?.input_method,
      },
      { mode: 'position', action: 'step', input_method: 'stepper' },
    );

    // Pressing Escape on stepper clears the pin and emits unpin; a second Escape stays silent
    fireEvent.keyDown(prevBtn, { key: 'Escape' });
    assert.equal(captured.length, 5);
    assert.deepEqual(
      {
        mode: captured[4].properties?.mode,
        action: captured[4].properties?.action,
        input_method: captured[4].properties?.input_method,
      },
      { mode: 'position', action: 'unpin', input_method: 'stepper' },
    );

    fireEvent.keyDown(prevBtn, { key: 'Escape' });
    assert.equal(captured.length, 5, 'Escape when nothing is pinned must not emit');

    // Zero PII in emitted payloads
    for (const entry of captured) {
      const json = JSON.stringify(entry.properties ?? {});
      assert.equal(json.includes('Zelzate'), false);
      assert.equal(json.includes('Deinze'), false);
    }
  });
});
