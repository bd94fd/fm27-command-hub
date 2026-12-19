/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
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
import { makeComponentSaveHistoryPoints } from '../test/componentFixtures';
import {
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  type DeepJourneyReport,
  type SaveHistoryPoint,
} from '../services/saveCache';
import { SaveSnapshotDiffPanel } from './SaveSnapshotDiffPanel';
import { CurrencyProvider } from '../context/CurrencyContext';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';

/**
 * Minimal deterministic in-memory IndexedDB stub supporting the `saveCache.ts`
 * transaction/store/index operations (`get`, `getAll`, `put`, `delete`, `clear`).
 */
function installInMemoryIndexedDb(
  initialSnapshots: SaveHistoryPoint[] = [],
  options: {
    failPut?: () => boolean;
    failDelete?: () => boolean;
    failClear?: () => boolean;
  } = {},
): () => void {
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

  function makeObjectStore(
    name: string,
    tx?: {
      failed?: boolean;
      error: DOMException | null;
      onerror: ((ev: Event) => void) | null;
    },
  ) {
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
          if (options.failPut?.()) {
            const err = new DOMException('Simulated put failure', 'QuotaExceededError');
            if (tx) {
              tx.failed = true;
              tx.error = err;
            }
            throw err;
          }
          const k = extractKey(value);
          map.set(k, structuredClone(value));
          return k;
        }),
      delete: (key: string) =>
        makeRequest(() => {
          if (options.failDelete?.()) {
            const err = new DOMException('Simulated delete failure', 'UnknownError');
            if (tx) {
              tx.failed = true;
              tx.error = err;
            }
            throw err;
          }
          map.delete(String(key));
          return undefined;
        }),
      clear: () =>
        makeRequest(() => {
          if (options.failClear?.()) {
            const err = new DOMException('Simulated clear failure', 'UnknownError');
            if (tx) {
              tx.failed = true;
              tx.error = err;
            }
            throw err;
          }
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
        failed: false,
        oncomplete: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onabort: null as ((ev: Event) => void) | null,
        error: null as DOMException | null,
        objectStore: (name: string) => makeObjectStore(name, tx),
      };
      for (const n of names) {
        if (!stores.has(n)) stores.set(n, new Map());
      }
      queueMicrotask(() => {
        queueMicrotask(() => {
          if (tx.failed) {
            tx.onerror?.({ target: tx } as unknown as Event);
          } else {
            tx.oncomplete?.({ target: tx } as unknown as Event);
          }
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

describe('SaveSnapshotDiffPanel interactive component tests', () => {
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

  test('renders empty state when no snapshots exist', async () => {
    restoreIdb = installInMemoryIndexedDb([]);

    render(<SaveSnapshotDiffPanel refreshToken="init-0" />);

    await waitFor(() => {
      assert.ok(screen.getByText(/Save-to-Save Journey Report & Progression Archive/));
    });
  });

  test('R437: renders Import and Try Sample Club CTAs in zero-snapshot state and omits Sample Club when undefined', async () => {
    restoreIdb = installInMemoryIndexedDb([]);
    let importCalls = 0;
    let sampleCalls = 0;

    const { rerender } = render(
      <SaveSnapshotDiffPanel
        refreshToken="init-ctas"
        onRequestImport={() => {
          importCalls += 1;
        }}
        onTrySampleClub={() => {
          sampleCalls += 1;
        }}
      />,
    );

    const importBtn = await screen.findByRole('button', { name: 'Import .fm Save' });
    const sampleBtn = screen.getByRole('button', { name: 'Try Sample Club' });
    fireEvent.click(importBtn);
    fireEvent.click(sampleBtn);
    assert.equal(importCalls, 1);
    assert.equal(sampleCalls, 1);

    rerender(
      <SaveSnapshotDiffPanel
        refreshToken="init-ctas"
        onRequestImport={() => {
          importCalls += 1;
        }}
        onTrySampleClub={() => {
          sampleCalls += 1;
        }}
        isLoadingSampleClub
      />,
    );
    const loadingBtn = screen.getByRole('button', { name: 'Loading…' }) as HTMLButtonElement;
    assert.equal(loadingBtn.disabled, true);
    assert.equal(loadingBtn.getAttribute('aria-busy'), 'true');

    // Demo Mode: omitting onTrySampleClub hides Try Sample Club while keeping Import
    rerender(
      <SaveSnapshotDiffPanel
        refreshToken="init-ctas"
        onRequestImport={() => {
          importCalls += 1;
        }}
      />,
    );
    assert.ok(screen.getByRole('button', { name: 'Import .fm Save' }));
    assert.equal(screen.queryByRole('button', { name: /Try Sample Club|Loading…/ }), null);
  });

  test('renders snapshot diff, switches selectors/timeline metrics, deletes a snapshot, and clears all with two-tap confirmation', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);
    const reports: Array<DeepJourneyReport | null> = [];

    render(
      <SaveSnapshotDiffPanel
        refreshToken="init-2"
        onJourneyReportChange={(report) => {
          reports.push(report);
        }}
      />,
    );

    // Wait for snapshots to load, diff selectors to mount, and auto-triggered AI briefing to settle
    const baselineSelect = (await screen.findByLabelText('Baseline snapshot')) as HTMLSelectElement;
    const comparisonSelect = screen.getByLabelText('Comparison snapshot') as HTMLSelectElement;
    assert.equal(baselineSelect.value, older.cacheKey);
    assert.equal(comparisonSelect.value, newer.cacheKey);
    await waitFor(() => {
      assert.ok(reports.some((r) => r !== null));
    });
    await screen.findByText('Strong promotion push');

    // Switch timeline metric button
    fireEvent.click(screen.getByRole('button', { name: 'Player Wages' }));
    fireEvent.click(screen.getByRole('button', { name: 'League Pos' }));

    // Selecting the same snapshot for From and To shows the same-snapshot guidance
    fireEvent.change(baselineSelect, { target: { value: newer.cacheKey } });
    assert.ok(
      screen.getByText('Select two different saves above to generate the full Journey Report.'),
    );

    // Restore older baseline
    fireEvent.change(baselineSelect, { target: { value: older.cacheKey } });
    assert.ok(screen.getByText('Squad Size'));

    // Delete baseline snapshot drops to single-snapshot view
    fireEvent.click(screen.getByRole('button', { name: 'Delete baseline snapshot' }));
    await waitFor(() => {
      assert.ok(screen.getByText(/1 snapshot stored:/));
    });

    // Two-tap Clear Snapshots removes remaining snapshot and returns to empty state
    fireEvent.click(screen.getByRole('button', { name: 'Clear Snapshots' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tap Again to Clear All' }));
    await waitFor(() => {
      assert.ok(screen.getByText(/Save-to-Save Journey Report & Progression Archive/));
    });
  });

  test('selects the same newest same-club pair as selectJourneyPair across text dates and impossible dates', async () => {
    const [olderBase, newerBase] = makeComponentSaveHistoryPoints();
    const older: SaveHistoryPoint = {
      ...olderBase,
      cacheKey: 'zelzate-oct',
      inGameDate: '15 Oct 2027',
      capturedAt: '2027-10-15T10:00:00.000Z',
    };
    const newer: SaveHistoryPoint = {
      ...newerBase,
      cacheKey: 'zelzate-nov',
      inGameDate: '01-11-2027',
      capturedAt: '2027-11-01T10:00:00.000Z',
    };
    const impossible: SaveHistoryPoint = {
      ...newerBase,
      cacheKey: 'zelzate-bad-feb',
      inGameDate: '31/02/2028',
      capturedAt: '2027-09-01T10:00:00.000Z',
    };
    restoreIdb = installInMemoryIndexedDb([newer, impossible, older]);

    render(<SaveSnapshotDiffPanel refreshToken="init-dates" />);

    const baselineSelect = (await screen.findByLabelText('Baseline snapshot')) as HTMLSelectElement;
    const comparisonSelect = screen.getByLabelText('Comparison snapshot') as HTMLSelectElement;
    assert.equal(baselineSelect.value, older.cacheKey);
    assert.equal(comparisonSelect.value, newer.cacheKey);
  });

  test('R440: emits AI Journey Briefing auto and manual trigger telemetry on completion and failure with zero PII', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r440_journey' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            events.push({ event, properties });
          },
        }),
      },
    );

    try {
      const [older, newer] = makeComponentSaveHistoryPoints();
      restoreIdb = installInMemoryIndexedDb([newer, older]);

      render(<SaveSnapshotDiffPanel refreshToken="r440-journey" />);

      // Auto-triggered briefing settles on mount
      await screen.findByText('Strong promotion push');
      await waitFor(() => {
        assert.ok(events.some((e) => e.event === 'ai_journey_briefing_completed'));
      });
      assert.ok(
        events.some(
          (e) =>
            e.event === 'ai_journey_briefing_requested' &&
            e.properties?.trigger === 'auto' &&
            e.properties?.force_refresh === true,
        ),
      );
      assert.ok(
        events.some(
          (e) =>
            e.event === 'ai_journey_briefing_completed' &&
            e.properties?.trigger === 'auto' &&
            e.properties?.action_count === 1,
        ),
      );

      // Manual refresh triggers manual flag and records safe HTTP 500 failure
      events.length = 0;
      harness.fetchStub.reset();
      harness.fetchStub.respondJson(
        '/api/fm27/journey-report',
        { error: 'Internal failure for KVV Zelzate' },
        { status: 500 },
      );
      fireEvent.click(screen.getByRole('button', { name: /Refresh Briefing/i }));

      await waitFor(() => {
        assert.ok(events.some((e) => e.event === 'ai_journey_briefing_failed'));
      });
      assert.deepEqual(events, [
        {
          event: 'ai_journey_briefing_requested',
          properties: { trigger: 'manual', force_refresh: true },
        },
        {
          event: 'ai_journey_briefing_failed',
          properties: { trigger: 'manual', reason: 'server_error', http_status: 500 },
        },
      ]);

      const serialized = JSON.stringify(events);
      assert.doesNotMatch(serialized, /Zelzate|Peeters|De Smet|Internal failure/i);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R445: includes active CurrencyProvider currencySymbol in /api/fm27/journey-report POST body', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);

    render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel refreshToken="r445-eur-journey" />
      </CurrencyProvider>,
    );

    await screen.findByText('Strong promotion push');
    const journeyCall = harness.fetchStub.calls.find((c) =>
      c.url.includes('/api/fm27/journey-report'),
    );
    assert.ok(journeyCall, 'Expected POST /api/fm27/journey-report request');
    const body = JSON.parse(String(journeyCall.init?.body ?? '{}')) as Record<string, unknown>;
    assert.equal(body.currencySymbol, '€');
  });

  test('R446: includes activeBuild in /api/fm27/journey-report POST body when provided', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);

    render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel refreshToken="r446-build-journey" activeBuild="27.2.1+2511875" />
      </CurrencyProvider>,
    );

    await screen.findByText('Strong promotion push');
    const journeyCall = harness.fetchStub.calls.find((c) =>
      c.url.includes('/api/fm27/journey-report'),
    );
    assert.ok(journeyCall, 'Expected POST /api/fm27/journey-report request');
    const body = JSON.parse(String(journeyCall.init?.body ?? '{}')) as Record<string, unknown>;
    assert.equal(body.activeBuild, '27.2.1+2511875');
    assert.equal(body.currencySymbol, '€');
  });

  test('R487: SaveSnapshotDiffPanel reloads on external snapshotHistory invalidation and stays isolated in Demo Mode', async () => {
    const { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests } =
      await import('../services/crossTabSync');
    const { deleteSaveHistoryPoint } = await import('../services/saveCache');
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    resetCrossTabSyncForTests('tab-diff-panel-b');

    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);

    const emitExternalSnapshotUpdate = (revision: number) => {
      const StorageEventCtor = harness.window.StorageEvent;
      harness.window.dispatchEvent(
        new StorageEventCtor('storage', {
          key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
          newValue: JSON.stringify({
            storeId: 'snapshotHistory',
            revision,
            sourceTabId: 'tab-remote-diff',
            syncedAt: new Date(Date.now() + revision * 1000).toISOString(),
          }),
        }),
      );
    };

    try {
      const { unmount } = render(
        <WorkspaceSessionProvider isDemoMode={false} clubKey="club:zelzate" sessionResetNonce={1}>
          <SaveSnapshotDiffPanel refreshToken="r487-live-diff" />
        </WorkspaceSessionProvider>,
      );

      await screen.findByLabelText('Baseline snapshot');

      // Sibling tab deletes the older snapshot and emits snapshotHistory invalidation
      await deleteSaveHistoryPoint(older.cacheKey);
      await act(async () => {
        emitExternalSnapshotUpdate(1);
        await harness.flushMicrotasks(8);
      });

      await waitFor(() => {
        assert.ok(screen.getByText(/1 snapshot stored:/));
      });
      unmount();

      // Demo Mode ignores external snapshotHistory invalidations
      render(
        <WorkspaceSessionProvider isDemoMode={true} clubKey="club:demo" sessionResetNonce={2}>
          <SaveSnapshotDiffPanel refreshToken="r487-demo-diff" />
        </WorkspaceSessionProvider>,
      );

      await waitFor(() => {
        assert.ok(screen.getByText(/Save-to-Save Journey Report & Progression Archive/));
      });
      await act(async () => {
        emitExternalSnapshotUpdate(2);
        await new Promise((r) => setTimeout(r, 30));
      });
      assert.ok(
        screen.getByText(/Save-to-Save Journey Report & Progression Archive/),
        'Demo Mode SaveSnapshotDiffPanel must ignore external IndexedDB invalidations',
      );
    } finally {
      resetCrossTabSyncForTests();
    }
  });

  test('R524: renders Relegated Club Raids tab alongside Sell-High Timing and flags relegated clubs', async () => {
    const [olderBase, newerBase] = makeComponentSaveHistoryPoints();
    const older: SaveHistoryPoint = {
      ...olderBase,
      divisionName: 'Premier Division',
      divisionClubs: [
        { clubUid: 101, clubName: 'Zelzate FC', position: 4, reputation: 6200 },
        {
          clubUid: 102,
          clubName: 'Thornton United',
          position: 15,
          reputation: 5800,
          weeklyWageBill: 75_000,
          roster: [
            {
              uid: 901,
              name: 'Liam Carter',
              position: 'ST',
              positionGroup: 'FWD',
              age: 22,
              wagePw: 4200,
              contractEnd: '2029-06-30',
              marketValue: 450_000,
              abilityStars: 3.5,
              keyAttributes: [{ key: 'finishing', label: 'Finishing', value: 15 }],
            },
          ],
        },
        { clubUid: 103, clubName: 'Millbrook FC', position: 16, reputation: 5300 },
      ],
    };
    const newer: SaveHistoryPoint = {
      ...newerBase,
      divisionName: 'Premier Division',
      divisionClubs: [
        { clubUid: 101, clubName: 'Zelzate FC', position: 2, reputation: 6400 },
        { clubUid: 201, clubName: 'Newcomer Athletic', position: 9, reputation: 5100 },
      ],
    };
    restoreIdb = installInMemoryIndexedDb([newer, older]);
    const analystPrompts: string[] = [];

    render(
      <CurrencyProvider currencySymbol="£">
        <SaveSnapshotDiffPanel
          refreshToken="r524-raids"
          onAskAnalyst={(prompt) => analystPrompts.push(prompt)}
        />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');

    // Both Sell-High Timing (R521) and Relegated Club Raids (R524) tabs exist
    assert.ok(screen.getByRole('button', { name: /Sell-High Timing/ }));
    const raidsTab = screen.getByRole('button', { name: /Relegated Club Raids/ });
    fireEvent.click(raidsTab);

    assert.ok(await screen.findByText('Thornton United'));
    assert.ok(screen.getByText('Millbrook FC'));
    assert.ok(screen.getByText('Liam Carter'));

    const raidButtons = screen.getAllByRole('button', { name: /Scout Raid Targets/ });
    assert.ok(raidButtons.length >= 1);
    for (const raidBtn of raidButtons) {
      const tokens = raidBtn.className.split(/\s+/);
      assert.ok(tokens.includes('min-h-[44px]'));
      assert.ok(tokens.includes('desktop-shell:min-h-[36px]'));
    }
    fireEvent.click(raidButtons[0]);
    assert.equal(analystPrompts.length, 1);
    assert.match(analystPrompts[0], /Millbrook FC|Thornton United/);
  });

  test('R565: snapshot delete, undo restore, and clear-all IndexedDB failures report to Sentry and storage_write_failed telemetry', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');
    const { subscribeFeedback } = await import('../utils/feedbackBus');

    const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
      [];
    const posthogCalls: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const feedbackMessages: Array<{
      text: string;
      action?: { run: () => void | Promise<void> };
    }> = [];
    const unsubscribe = subscribeFeedback((m) =>
      feedbackMessages.push({ text: m.text, action: m.action }),
    );
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    let shouldFailDelete = false;
    let shouldFailPut = false;
    let shouldFailClear = false;
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older], {
      failDelete: () => shouldFailDelete,
      failPut: () => shouldFailPut,
      failClear: () => shouldFailClear,
    });

    try {
      await initTelemetry(
        {
          sentryDsn: 'https://public@o123.ingest.sentry.io/456',
          posthogKey: 'phc_r565_snapshots',
        },
        {
          loadSentry: async () => ({
            init: () => {},
            captureException: (exception, context) => {
              sentryCalls.push({ exception, context });
            },
          }),
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              posthogCalls.push({ event, properties });
            },
          }),
        },
      );

      render(
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel refreshToken="r565-storage-failures" />
        </CurrencyProvider>,
      );

      await screen.findByLabelText('Baseline snapshot');

      // 1. Delete snapshot failure
      shouldFailDelete = true;
      const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
      const deleteSnapshotBtn = deleteButtons.find((btn: HTMLElement) =>
        /Delete baseline snapshot|Delete latest snapshot/i.test(
          btn.getAttribute('aria-label') ?? btn.textContent ?? '',
        ),
      );
      assert.ok(deleteSnapshotBtn, 'Expected snapshot delete button');
      await act(async () => {
        fireEvent.click(deleteSnapshotBtn);
        await harness.flushMicrotasks(12);
      });

      // 2. Delete succeeds, then Undo restore fails
      shouldFailDelete = false;
      shouldFailPut = true;
      await act(async () => {
        fireEvent.click(deleteSnapshotBtn);
        await harness.flushMicrotasks(12);
      });
      const undoMsg = [...feedbackMessages].reverse().find((m) => m.action);
      assert.ok(undoMsg?.action, 'Expected undo action after snapshot delete');
      await act(async () => {
        await undoMsg.action!.run();
        await harness.flushMicrotasks(12);
      });

      // 3. Clear all snapshots fails (two-click arm + confirm)
      shouldFailClear = true;
      const clearBtn = screen.getByRole('button', { name: /Clear Snapshots/i });
      await act(async () => {
        fireEvent.click(clearBtn);
        await harness.flushMicrotasks(4);
      });
      const confirmClearBtn = screen.getByRole('button', { name: /Tap Again to Clear All/i });
      await act(async () => {
        fireEvent.click(confirmClearBtn);
        await harness.flushMicrotasks(12);
      });

      const stages = sentryCalls.map((c) => `${c.context?.tags?.scope}:${c.context?.tags?.stage}`);
      assert.ok(stages.includes('save_history.storage:delete_snapshot'));
      assert.ok(stages.includes('save_history.storage:undo_restore_snapshot'));
      assert.ok(stages.includes('save_history.storage:clear_snapshots'));

      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'storage_write_failed' &&
            e.properties?.store === 'save_history' &&
            e.properties?.operation === 'delete',
        ),
      );
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'storage_write_failed' &&
            e.properties?.store === 'save_history' &&
            e.properties?.operation === 'restore',
        ),
      );
      assert.ok(
        posthogCalls.some(
          (e) =>
            e.event === 'storage_write_failed' &&
            e.properties?.store === 'save_history' &&
            e.properties?.operation === 'clear',
        ),
      );
    } finally {
      unsubscribe();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
