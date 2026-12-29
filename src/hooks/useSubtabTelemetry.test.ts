/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import React from 'react';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../utils/usageSignals';
import {
  advanceTacticsMountRequestId,
  getTacticsMountRequestKey,
  resetSubtabTelemetryForTests,
  useSubtabTelemetry,
} from './useSubtabTelemetry';

function WorkspaceHarness(props: {
  workspace: 'matches' | 'squad' | 'recruitment';
  activeSubtab: 'matches' | 'trends' | 'table' | 'analytics' | 'decisions' | 'shortlist';
  emitOnMount?: boolean;
  mountRequestKey?: string | null;
}) {
  useSubtabTelemetry({
    workspace: props.workspace,
    activeSubtab: props.activeSubtab,
    emitOnMount: props.emitOnMount,
    mountRequestKey: props.mountRequestKey,
  });
  return null;
}

function CustomEmitHarness(props: {
  activeSubtab: 'directory' | 'matrix' | 'chart';
  emitOnMount?: boolean;
  mountRequestKey?: string | null;
  onEmit: (subtab: 'directory' | 'matrix' | 'chart') => void;
}) {
  useSubtabTelemetry({
    activeSubtab: props.activeSubtab,
    emitOnMount: props.emitOnMount,
    mountRequestKey: props.mountRequestKey,
    emit: props.onEmit,
  });
  return null;
}

function strictElement(child: React.ReactElement): React.ReactElement {
  return React.createElement(React.StrictMode, null, child);
}

describe('useSubtabTelemetry', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    resetSubtabTelemetryForTests();
    setUsageSignalsEnabled(true);
  });

  afterEach(() => {
    resetSubtabTelemetryForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  });

  test('emits once under React.StrictMode and deduplicates remounts with the same mountRequestKey', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_subtab_dedup_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    // 1. Initial mount under StrictMode with mountRequestKey emits once
    const first = render(
      strictElement(
        React.createElement(WorkspaceHarness, {
          workspace: 'matches',
          activeSubtab: 'trends',
          emitOnMount: true,
          mountRequestKey: 'matches:1',
        }),
      ),
    );
    assert.equal(captured.length, 1);
    assert.equal(captured[0].event, 'workspace_subtab_viewed');
    assert.equal(captured[0].properties?.workspace, 'matches');
    assert.equal(captured[0].properties?.subtab, 'trends');
    first.unmount();

    // 2. Remount with the same mountRequestKey emits zero duplicates
    const second = render(
      strictElement(
        React.createElement(WorkspaceHarness, {
          workspace: 'matches',
          activeSubtab: 'trends',
          emitOnMount: true,
          mountRequestKey: 'matches:1',
        }),
      ),
    );
    assert.equal(captured.length, 1);

    // 3. Manual subtab transition while mounted still emits
    second.rerender(
      strictElement(
        React.createElement(WorkspaceHarness, {
          workspace: 'matches',
          activeSubtab: 'matches',
          emitOnMount: false,
          mountRequestKey: null,
        }),
      ),
    );
    assert.equal(captured.length, 2);
    assert.equal(captured[1].properties?.subtab, 'matches');
    second.unmount();

    // 4. Remount with a new mountRequestKey emits once
    const third = render(
      strictElement(
        React.createElement(WorkspaceHarness, {
          workspace: 'matches',
          activeSubtab: 'trends',
          emitOnMount: true,
          mountRequestKey: 'matches:2',
        }),
      ),
    );
    assert.equal(captured.length, 3);
    assert.equal(captured[2].properties?.subtab, 'trends');
    third.unmount();
  });

  test('stays silent on default mounts (emitOnMount=false) and deduplicates custom emit callbacks across remounts', () => {
    const emitted: string[] = [];

    const defaultMount = render(
      strictElement(
        React.createElement(CustomEmitHarness, {
          activeSubtab: 'directory',
          emitOnMount: false,
          mountRequestKey: null,
          onEmit: (subtab) => emitted.push(subtab),
        }),
      ),
    );
    assert.equal(emitted.length, 0);
    defaultMount.unmount();

    const firstExplicit = render(
      strictElement(
        React.createElement(CustomEmitHarness, {
          activeSubtab: 'chart',
          emitOnMount: true,
          mountRequestKey: 'staff:10',
          onEmit: (subtab) => emitted.push(subtab),
        }),
      ),
    );
    assert.deepEqual(emitted, ['chart']);
    firstExplicit.unmount();

    const remountSameKey = render(
      strictElement(
        React.createElement(CustomEmitHarness, {
          activeSubtab: 'chart',
          emitOnMount: true,
          mountRequestKey: 'staff:10',
          onEmit: (subtab) => emitted.push(subtab),
        }),
      ),
    );
    assert.deepEqual(emitted, ['chart']);
    remountSameKey.unmount();

    const remountNewKey = render(
      strictElement(
        React.createElement(CustomEmitHarness, {
          activeSubtab: 'matrix',
          emitOnMount: true,
          mountRequestKey: 'staff:11',
          onEmit: (subtab) => emitted.push(subtab),
        }),
      ),
    );
    assert.deepEqual(emitted, ['chart', 'matrix']);
    remountNewKey.unmount();
  });

  test('evicts oldest mountRequestKey once the bounded registry exceeds 256 entries', () => {
    const emitted: string[] = [];
    for (let i = 0; i < 257; i += 1) {
      const view = render(
        React.createElement(CustomEmitHarness, {
          activeSubtab: 'matrix',
          emitOnMount: true,
          mountRequestKey: `staff:bound:${i}`,
          onEmit: (subtab) => emitted.push(`${i}:${subtab}`),
        }),
      );
      view.unmount();
    }
    assert.equal(emitted.length, 257);

    // Key 0 was evicted when key 256 was inserted, so remounting key 0 emits again
    const evictedRemount = render(
      React.createElement(CustomEmitHarness, {
        activeSubtab: 'matrix',
        emitOnMount: true,
        mountRequestKey: 'staff:bound:0',
        onEmit: (subtab) => emitted.push(`re:${subtab}`),
      }),
    );
    evictedRemount.unmount();
    assert.equal(emitted.length, 258);
  });

  test('tracks monotonic Tactics mount request keys and resets counter in resetSubtabTelemetryForTests', () => {
    assert.equal(getTacticsMountRequestKey('prep'), 'tactics:0:prep');
    assert.equal(getTacticsMountRequestKey('setpieces'), 'tactics:0:setpieces');

    const nextId = advanceTacticsMountRequestId();
    assert.equal(nextId, 1);
    assert.equal(getTacticsMountRequestKey('prep'), 'tactics:1:prep');

    const secondId = advanceTacticsMountRequestId();
    assert.equal(secondId, 2);
    assert.equal(getTacticsMountRequestKey('setpieces'), 'tactics:2:setpieces');

    resetSubtabTelemetryForTests();
    assert.equal(getTacticsMountRequestKey('prep'), 'tactics:0:prep');
  });
});
