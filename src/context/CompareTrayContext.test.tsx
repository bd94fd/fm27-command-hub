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
} from '../test/domTestHarness';
import type { RecruitmentTarget } from '../types/fmSave';
import { WorkspaceSessionProvider } from './WorkspaceSessionContext';
import { CompareTrayProvider, useCompareTray } from './CompareTrayContext';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';

function makeTarget(uid: number, name: string): RecruitmentTarget {
  return {
    uid,
    name,
    age: 22,
    club: 'KVV Zelzate',
    nationality: 'Belgium',
    primaryPosition: 'CM',
    isFreeAgent: false,
    contractExpiryMonths: 18,
    estimatedValueEur: 250000,
    demandedWageEur: 1200,
    isLoanCandidate: false,
    transferValueState: 'ok',
    attributes: {},
  } as RecruitmentTarget;
}

const TARGETS = [
  makeTarget(101, 'Joris De Vries'),
  makeTarget(102, 'Milan Peeters'),
  makeTarget(103, 'Kobe Wouters'),
  makeTarget(104, 'Brian Brobbey'),
];

function TrayHarness() {
  const { targets, toggle, clear } = useCompareTray();
  return (
    <div>
      <span data-testid="tray-ids">{targets.map((t) => t.uid).join(',')}</span>
      {TARGETS.map((target) => (
        <button key={target.uid} type="button" onClick={() => toggle(target)}>
          Toggle {target.uid}
        </button>
      ))}
      <button type="button" onClick={clear}>
        Clear Tray
      </button>
    </div>
  );
}

describe('CompareTrayContext R440 telemetry', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  afterEach(() => {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('emits player add, remove, full rejection, and explicit clear events while ignoring automatic session-reset clears', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r440_compare_tray' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    const { rerender } = render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:kvv-zelzate" sessionResetNonce={1}>
        <CompareTrayProvider>
          <TrayHarness />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );

    // Add 3 players (fills tray to 3-slot cap)
    fireEvent.click(screen.getByRole('button', { name: 'Toggle 101' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle 102' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle 103' }));
    // 4th player rejected because tray is full
    fireEvent.click(screen.getByRole('button', { name: 'Toggle 104' }));
    // Remove 102
    fireEvent.click(screen.getByRole('button', { name: 'Toggle 102' }));
    // Explicit user clear of remaining 2 players
    fireEvent.click(screen.getByRole('button', { name: 'Clear Tray' }));

    await waitFor(() => {
      assert.equal(events.length, 6);
    });

    assert.deepEqual(events, [
      { event: 'compare_tray_player_added', properties: { app_version: '1.0.0', tray_count: 1 } },
      { event: 'compare_tray_player_added', properties: { app_version: '1.0.0', tray_count: 2 } },
      { event: 'compare_tray_player_added', properties: { app_version: '1.0.0', tray_count: 3 } },
      { event: 'compare_tray_full_rejected', properties: { app_version: '1.0.0', tray_count: 3 } },
      { event: 'compare_tray_player_removed', properties: { app_version: '1.0.0', tray_count: 2 } },
      { event: 'compare_tray_cleared', properties: { app_version: '1.0.0', cleared_count: 2 } },
    ]);

    // Add a player, then trigger automatic session reset (clubKey + sessionResetNonce change)
    events.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Toggle 101' }));
    await waitFor(() => {
      assert.equal(screen.getByTestId('tray-ids').textContent, '101');
    });

    rerender(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:ajax" sessionResetNonce={2}>
        <CompareTrayProvider>
          <TrayHarness />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );

    await waitFor(() => {
      assert.equal(screen.getByTestId('tray-ids').textContent, '');
    });
    await harness.flushMicrotasks(10);

    // Must ONLY have the add event — zero compare_tray_cleared on automatic session reset
    assert.deepEqual(events, [
      { event: 'compare_tray_player_added', properties: { app_version: '1.0.0', tray_count: 1 } },
    ]);

    // Zero player or club identifiers in any emitted event
    const serialized = JSON.stringify(events);
    assert.doesNotMatch(serialized, /101|102|Joris|Milan|Kobe|Brobbey|zelzate|ajax/i);
  });
});
