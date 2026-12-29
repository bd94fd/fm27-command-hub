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
import React from 'react';
import {
  CompareTrayProvider,
  useCompareTray,
  useCompareTrayActions,
  useCompareTrayOpen,
  useCompareTrayTargets,
} from './CompareTrayContext';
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

  test('R824: narrow hooks isolate renders across action-only, targets-only, and open-only consumers', () => {
    let actionOnlyRenders = 0;
    let targetsOnlyRenders = 0;
    let openOnlyRenders = 0;
    let latestIsInTrayResult = false;

    const ActionOnlyConsumer = React.memo(() => {
      actionOnlyRenders += 1;
      const actions = useCompareTrayActions();
      return (
        <div>
          <button type="button" onClick={() => actions.setOpen(true)}>
            Open Drawer
          </button>
          <button type="button" onClick={() => actions.setOpen(false)}>
            Close Drawer
          </button>
          <button type="button" onClick={() => actions.toggle(TARGETS[0]!)}>
            Toggle Target 101
          </button>
          <button
            type="button"
            onClick={() => {
              latestIsInTrayResult = actions.isInTray(101);
            }}
          >
            Check 101
          </button>
        </div>
      );
    });

    const TargetsOnlyConsumer = React.memo(() => {
      targetsOnlyRenders += 1;
      const targets = useCompareTrayTargets();
      return <span data-testid="targets-count">{targets.length}</span>;
    });

    const OpenOnlyConsumer = React.memo(() => {
      openOnlyRenders += 1;
      const isOpen = useCompareTrayOpen();
      return <span data-testid="open-state">{String(isOpen)}</span>;
    });

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:kvv-zelzate" sessionResetNonce={1}>
        <CompareTrayProvider>
          <ActionOnlyConsumer />
          <TargetsOnlyConsumer />
          <OpenOnlyConsumer />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );

    assert.equal(actionOnlyRenders, 1);
    assert.equal(targetsOnlyRenders, 1);
    assert.equal(openOnlyRenders, 1);

    // setOpen(true) and setOpen(false): 0 extra renders on action-only & targets-only consumers
    fireEvent.click(screen.getByRole('button', { name: 'Open Drawer' }));
    assert.equal(screen.getByTestId('open-state').textContent, 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Close Drawer' }));
    assert.equal(screen.getByTestId('open-state').textContent, 'false');

    assert.equal(actionOnlyRenders, 1, 'setOpen must not re-render action-only consumers');
    assert.equal(targetsOnlyRenders, 1, 'setOpen must not re-render targets-only consumers');
    assert.equal(openOnlyRenders, 3);

    // toggle(add) and toggle(remove): 0 extra renders on action-only consumers, ref-backed isInTray stays accurate
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Target 101' }));
    assert.equal(screen.getByTestId('targets-count').textContent, '1');
    fireEvent.click(screen.getByRole('button', { name: 'Check 101' }));
    assert.equal(latestIsInTrayResult, true);

    fireEvent.click(screen.getByRole('button', { name: 'Toggle Target 101' }));
    assert.equal(screen.getByTestId('targets-count').textContent, '0');
    fireEvent.click(screen.getByRole('button', { name: 'Check 101' }));
    assert.equal(latestIsInTrayResult, false);

    assert.equal(actionOnlyRenders, 1, 'toggle must not re-render action-only consumers');
    assert.equal(targetsOnlyRenders, 3);
  });

  test('emits compare_sheet_opened on false->true open transitions with targets and avoids duplicates', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_compare_sheet_open' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    function OpenHarness() {
      const { toggle, setOpen, openTargetComparison } = useCompareTray();
      return (
        <div>
          <button type="button" onClick={() => toggle(TARGETS[0]!)}>
            Add 101
          </button>
          <button type="button" onClick={() => setOpen(true)}>
            Open Sheet
          </button>
          <button type="button" onClick={() => setOpen(false)}>
            Close Sheet
          </button>
          <button type="button" onClick={() => openTargetComparison(TARGETS[1]!)}>
            Open Target 102
          </button>
        </div>
      );
    }

    render(
      <WorkspaceSessionProvider isDemoMode={false} clubKey="club:kvv-zelzate" sessionResetNonce={1}>
        <CompareTrayProvider>
          <OpenHarness />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );

    // Opening with empty tray emits nothing
    fireEvent.click(screen.getByRole('button', { name: 'Open Sheet' }));
    await harness.flushMicrotasks(5);
    assert.equal(events.filter((e) => e.event === 'compare_sheet_opened').length, 0);

    fireEvent.click(screen.getByRole('button', { name: 'Close Sheet' }));

    // Add 101 then open -> emits compare_sheet_opened once
    fireEvent.click(screen.getByRole('button', { name: 'Add 101' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Sheet' }));
    await waitFor(() => {
      assert.equal(events.filter((e) => e.event === 'compare_sheet_opened').length, 1);
    });
    const firstOpen = events.find((e) => e.event === 'compare_sheet_opened');
    assert.equal(firstOpen?.properties?.surface, 'compare_tray');
    assert.equal(firstOpen?.properties?.player_count, 1);

    // Calling setOpen(true) while already open does not duplicate
    fireEvent.click(screen.getByRole('button', { name: 'Open Sheet' }));
    await harness.flushMicrotasks(5);
    assert.equal(events.filter((e) => e.event === 'compare_sheet_opened').length, 1);

    // Close then openTargetComparison -> emits compare_sheet_opened with player_count 1
    fireEvent.click(screen.getByRole('button', { name: 'Close Sheet' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Target 102' }));
    await waitFor(() => {
      assert.equal(events.filter((e) => e.event === 'compare_sheet_opened').length, 2);
    });
  });
});
