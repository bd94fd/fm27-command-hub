/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentSaveHistoryPoints, makeComponentSquad } from '../test/componentFixtures';
import {
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  type SaveHistoryPoint,
} from '../services/saveCache';
import {
  buildProgressionSnapshot,
  loadProgressionArchive,
  saveProgressionArchive,
} from './progressionDiff';
import { initTelemetry, resetTelemetryStateForTests } from './telemetry';
import { resetUsageSignalStateForTests } from './usageSignals';
import { SaveSnapshotDiffPanel } from '../components/SaveSnapshotDiffPanel';
import { SquadAnalyticsTable } from '../components/SquadAnalyticsTable';
import { CompareTrayProvider } from '../context/CompareTrayContext';

const readSrc = (relPath: string) => fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

function installInMemoryIndexedDb(initialSnapshots: SaveHistoryPoint[] = []): () => void {
  const stores = new Map<string, Map<string, unknown>>([
    [SAVE_CACHE_STORE, new Map()],
    [SNAPSHOT_HISTORY_STORE, new Map()],
  ]);
  const snapshotStore = stores.get(SNAPSHOT_HISTORY_STORE)!;
  for (const snap of initialSnapshots) {
    snapshotStore.set(snap.cacheKey, structuredClone(snap));
  }

  function makeRequest<T>(executor: () => T): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.onsuccess?.({ target: req } as unknown as Event);
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.({ target: req } as unknown as Event);
      }
    });
    return req as unknown as IDBRequest<T>;
  }

  function makeObjectStore(name: string) {
    if (!stores.has(name)) {
      stores.set(name, new Map());
    }
    const map = stores.get(name)!;
    const keyPath = name === SNAPSHOT_HISTORY_STORE ? 'cacheKey' : 'key';
    const extractKey = (val: unknown): string => {
      const rec = val as Record<string, unknown>;
      return String(rec[keyPath] ?? rec.cacheKey ?? rec.key ?? '');
    };
    return {
      indexNames: { contains: () => true },
      createIndex: () => ({}),
      get: (key: string) => makeRequest(() => map.get(String(key))),
      getAll: () => makeRequest(() => [...map.values()].map((v) => structuredClone(v))),
      put: (value: unknown) =>
        makeRequest(() => {
          const k = extractKey(value);
          map.set(k, structuredClone(value));
          return k;
        }),
      delete: (key: string) =>
        makeRequest(() => {
          map.delete(String(key));
          return undefined;
        }),
      clear: () =>
        makeRequest(() => {
          map.clear();
          return undefined;
        }),
      index: () => ({
        getAll: () => makeRequest(() => [...map.values()].map((v) => structuredClone(v))),
      }),
    };
  }

  const fakeDb = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    createObjectStore: (name: string) => makeObjectStore(name),
    transaction: (storeNames: string | string[]) => {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const tx = {
        oncomplete: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onabort: null as ((ev: Event) => void) | null,
        error: null as DOMException | null,
        objectStore: (name: string) => makeObjectStore(name),
      };
      for (const n of names) {
        if (!stores.has(n)) stores.set(n, new Map());
      }
      queueMicrotask(() => {
        queueMicrotask(() => {
          tx.oncomplete?.({ target: tx } as unknown as Event);
        });
      });
      return tx;
    },
    close: () => {},
  };

  const mockIndexedDb = {
    open: () => {
      const req = {
        result: fakeDb,
        error: null,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      };
      queueMicrotask(() => {
        req.onsuccess?.({ target: req } as unknown as Event);
      });
      return req;
    },
  };

  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    value: mockIndexedDb,
    configurable: true,
    writable: true,
  });

  return () => {
    if (original) {
      Object.defineProperty(globalThis, 'indexedDB', original);
    } else {
      delete (globalThis as Record<string, unknown>).indexedDB;
    }
  };
}

describe('R377: snapshot clear controls migrated to untimed useInlineConfirm', () => {
  let harness: ComponentTestHarness;
  let restoreIdb: (() => void) | null = null;

  beforeEach(() => {
    harness = createComponentTestHarness();
    harness.fetchStub.respondJson('/api/fm27/journey-report', {
      headline: 'Strong promotion push',
      journeyArc: 'Squad rating and points climbed sharply across the winter run.',
      whatImproved: ['Attacking output rose with Sam Peeters in top form'],
      whatWorsened: ['Wage spend increased by £1.3K/wk'],
      thingsToNote: ['Tom De Smet strengthened central midfield depth'],
      tacticalEvolution: 'Consistent 4-3-3 DM Wide execution.',
      governanceAndPromisesAudit: 'No active promise risks.',
      priorityNextActions: ['Lock in key starter renewals'],
    });
  });

  afterEach(() => {
    restoreIdb?.();
    restoreIdb = null;
    harness.cleanup();
  });

  test('static guardrails: no 5s setTimeout confirmation timers and decorative Trash2 icons marked aria-hidden', () => {
    const diffPanelSrc = readSrc('src/components/SaveSnapshotDiffPanel.tsx');
    const squadTableSrc = readSrc('src/components/SquadAnalyticsTable.tsx');
    const progressionSrc = readSrc('src/components/squad/SquadProgressionView.tsx');

    assert.match(diffPanelSrc, /useInlineConfirm\(/);
    assert.doesNotMatch(diffPanelSrc, /setTimeout\(/);
    assert.match(diffPanelSrc, /<Trash2 aria-hidden="true"/);

    assert.match(squadTableSrc, /useInlineConfirm\(/);
    assert.doesNotMatch(squadTableSrc, /setTimeout\(/);

    assert.equal(
      (progressionSrc.match(/<Trash2 aria-hidden="true"/g) ?? []).length,
      2,
      'Both single-snapshot and multi-snapshot clear buttons must mark decorative Trash2 icons aria-hidden="true"',
    );
  });

  test('SaveSnapshotDiffPanel stays armed past 30s, disarms via Cancel and Escape with focus restoration, and announces completion', async (t) => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);

    render(<SaveSnapshotDiffPanel refreshToken="r377-diff" />);

    const clearBtn = await screen.findByRole('button', { name: 'Clear Snapshots' });
    const status = screen.getByRole('status');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.getAttribute('aria-atomic'), 'true');
    assert.equal(status.textContent, '');

    // Arm confirmation and verify it stays armed past 30 seconds
    t.mock.timers.enable({ apis: ['setTimeout'] });
    fireEvent.click(clearBtn);
    assert.ok(screen.getByRole('button', { name: 'Tap Again to Clear All' }));
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    assert.ok(cancelBtn);
    assert.match(status.textContent ?? '', /Confirm clearing all saved snapshots/i);

    t.mock.timers.tick(35_000);
    assert.ok(screen.getByRole('button', { name: 'Tap Again to Clear All' }));
    assert.ok(screen.getByRole('button', { name: 'Cancel' }));

    // Cancel button click disarms, announces cancellation, and restores focus to trigger
    fireEvent.click(cancelBtn);
    const disarmedAfterCancel = screen.getByRole('button', { name: 'Clear Snapshots' });
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
    assert.match(status.textContent ?? '', /Clear snapshots cancelled/i);
    assert.equal(harness.document.activeElement, disarmedAfterCancel);

    // Re-arm and disarm via Escape key
    fireEvent.click(disarmedAfterCancel);
    assert.ok(screen.getByRole('button', { name: 'Tap Again to Clear All' }));
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    const disarmedAfterEscape = screen.getByRole('button', { name: 'Clear Snapshots' });
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
    assert.match(status.textContent ?? '', /Clear snapshots cancelled/i);
    assert.equal(harness.document.activeElement, disarmedAfterEscape);

    // Re-arm and confirm clear
    t.mock.timers.reset();
    fireEvent.click(disarmedAfterEscape);
    fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Clear All' }));

    await waitFor(() => {
      assert.ok(screen.getByText(/Save-to-Save Journey Report & Progression Archive/));
    });
    // Persistent live region remains mounted in empty state with completion message
    assert.match(screen.getByRole('status').textContent ?? '', /Snapshot history cleared/i);
  });

  test('SaveSnapshotDiffPanel silently disarms when snapshots become empty externally', async () => {
    const [onlySnap] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([onlySnap]);

    render(<SaveSnapshotDiffPanel refreshToken="r377-silent" />);

    const clearBtn = await screen.findByRole('button', { name: 'Clear Snapshots' });
    const status = screen.getByRole('status');

    // Arm clear-all confirmation, then delete the sole snapshot via Remove Snapshot
    fireEvent.click(clearBtn);
    assert.ok(screen.getByRole('button', { name: 'Tap Again to Clear All' }));
    const armedText = status.textContent ?? '';
    assert.match(armedText, /Confirm clearing all saved snapshots/i);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Snapshot' }));
    await waitFor(() => {
      assert.ok(screen.getByText(/Save-to-Save Journey Report & Progression Archive/));
    });

    // Silent disarm must not emit a cancellation message or intercept Escape
    await waitFor(() => {
      const escEvent = new harness.window.KeyboardEvent('keydown', {
        key: 'Escape',
        cancelable: true,
      });
      harness.window.dispatchEvent(escEvent);
      assert.equal(escEvent.defaultPrevented, false);
    });
    assert.equal(screen.getByRole('status').textContent, armedText);
  });

  test('SquadProgressionView single-snapshot branch stays armed past 30s, supports Cancel & Escape with focus restoration, and completes', async (t) => {
    const players = makeComponentSquad();
    const snap1 = buildProgressionSnapshot(
      '01/09/2026',
      'KVV Zelzate',
      players,
      '2026-09-01T10:00:00Z',
    );
    saveProgressionArchive([snap1]);

    render(
      <CompareTrayProvider>
        <SquadAnalyticsTable players={players} clubName="KVV Zelzate" saveDate="01/09/2026" />
      </CompareTrayProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Progress/i }));
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    const clearBtn = await screen.findByRole('button', { name: 'Clear Stored Snapshot' });
    const status = screen.getByRole('status');
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.getAttribute('aria-atomic'), 'true');

    t.mock.timers.enable({ apis: ['setTimeout'] });
    fireEvent.click(clearBtn);
    assert.ok(screen.getByRole('button', { name: 'Tap Again to Clear Snapshot' }));
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    assert.match(status.textContent ?? '', /Confirm clearing progression snapshots/i);

    // Must remain armed past 30 seconds
    t.mock.timers.tick(35_000);
    assert.ok(screen.getByRole('button', { name: 'Tap Again to Clear Snapshot' }));

    // Cancel click disarms and restores focus
    fireEvent.click(cancelBtn);
    const triggerAfterCancel = screen.getByRole('button', { name: 'Clear Stored Snapshot' });
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
    assert.match(status.textContent ?? '', /Clear progression snapshots cancelled/i);
    assert.equal(harness.document.activeElement, triggerAfterCancel);

    // Re-arm and disarm via Escape
    fireEvent.click(triggerAfterCancel);
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    const triggerAfterEscape = screen.getByRole('button', { name: 'Clear Stored Snapshot' });
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
    assert.match(status.textContent ?? '', /Clear progression snapshots cancelled/i);
    assert.equal(harness.document.activeElement, triggerAfterEscape);

    // Re-arm and confirm clear
    fireEvent.click(triggerAfterEscape);
    fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Clear Snapshot' }));
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.equal(loadProgressionArchive().length, 0);
    assert.equal(screen.queryByRole('button', { name: 'Clear Stored Snapshot' }), null);
    assert.match(screen.getByRole('status').textContent ?? '', /Progression archive cleared/i);
  });

  test('SquadProgressionView multi-snapshot branch stays armed past 30s, disarms silently on tab switch, and completes on confirm', async (t) => {
    const players = makeComponentSquad();
    const snap1 = buildProgressionSnapshot(
      '01/09/2026',
      'KVV Zelzate',
      players,
      '2026-09-01T10:00:00Z',
    );
    const snap2 = buildProgressionSnapshot(
      '01/12/2026',
      'KVV Zelzate',
      players,
      '2026-12-01T10:00:00Z',
    );
    saveProgressionArchive([snap1, snap2]);

    render(
      <CompareTrayProvider>
        <SquadAnalyticsTable players={players} clubName="KVV Zelzate" saveDate="01/12/2026" />
      </CompareTrayProvider>,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Progress/i }));
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    const clearBtn = await screen.findByRole('button', { name: 'Clear Snapshots' });
    const status = screen.getAllByRole('status')[0];
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.getAttribute('aria-atomic'), 'true');

    t.mock.timers.enable({ apis: ['setTimeout'] });
    fireEvent.click(clearBtn);
    assert.ok(screen.getByRole('button', { name: 'Confirm Clear?' }));
    assert.ok(screen.getByRole('button', { name: 'Cancel' }));
    assert.match(status.textContent ?? '', /Confirm clearing progression snapshots/i);

    // Must remain armed past 30 seconds
    t.mock.timers.tick(35_000);
    assert.ok(screen.getByRole('button', { name: 'Confirm Clear?' }));
    t.mock.timers.reset();

    // Leaving the progression tab disarms silently so Escape is not intercepted elsewhere
    fireEvent.click(screen.getByRole('tab', { name: /Players/i }));
    const escEvent = new harness.window.KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    });
    harness.window.dispatchEvent(escEvent);
    assert.equal(escEvent.defaultPrevented, false);

    // Returning to Progress shows disarmed trigger (and no cancelled announcement)
    fireEvent.click(screen.getByRole('tab', { name: /Progress/i }));
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    const returnedTrigger = await screen.findByRole('button', { name: 'Clear Snapshots' });
    assert.equal(screen.queryByRole('button', { name: 'Cancel' }), null);
    assert.doesNotMatch(screen.getAllByRole('status')[0].textContent ?? '', /cancelled/i);

    // Cancel & Escape flow on multi-snapshot branch
    fireEvent.click(returnedTrigger);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const triggerAfterCancel = screen.getByRole('button', { name: 'Clear Snapshots' });
    assert.match(
      screen.getAllByRole('status')[0].textContent ?? '',
      /Clear progression snapshots cancelled/i,
    );
    assert.equal(harness.document.activeElement, triggerAfterCancel);

    fireEvent.click(triggerAfterCancel);
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    const triggerAfterEscape = screen.getByRole('button', { name: 'Clear Snapshots' });
    assert.equal(harness.document.activeElement, triggerAfterEscape);

    // Confirm clear (R798: emit squad_progression_snapshots_cleared only on confirmation, not arming)
    const clearEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r798_clear_confirm' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            clearEvents.push({ event, properties });
          },
        }),
      },
    );
    try {
      fireEvent.click(triggerAfterEscape);
      assert.equal(
        clearEvents.filter((e) => e.event === 'squad_progression_snapshots_cleared').length,
        0,
        'Arming Clear Snapshots must not emit squad_progression_snapshots_cleared',
      );
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Clear?' }));
      assert.equal(loadProgressionArchive().length, 0);
      assert.match(
        screen.getAllByRole('status')[0].textContent ?? '',
        /Progression archive cleared/i,
      );
      const clearedEvents = clearEvents.filter(
        (e) => e.event === 'squad_progression_snapshots_cleared',
      );
      assert.deepEqual(clearedEvents, [
        {
          event: 'squad_progression_snapshots_cleared',
          properties: { app_version: '1.0.0', cleared_count: 2 },
        },
      ]);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
