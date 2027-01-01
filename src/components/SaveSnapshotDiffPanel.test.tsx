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
  putCachedJourneyBriefing,
  SAVE_CACHE_STORE,
  SNAPSHOT_HISTORY_STORE,
  type AiJourneyBriefingResult,
  type DeepJourneyReport,
  type SaveHistoryPoint,
} from '../services/saveCache';
import { SaveSnapshotDiffPanel } from './SaveSnapshotDiffPanel';
import { CurrencyProvider } from '../context/CurrencyContext';
import type { RecruitmentDossierState } from '../hooks/useRecruitmentDossierState';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { PRIVACY_COPY } from '../utils/privacyCopy';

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
    onSnapshotStoreReady?: (snapshotStore: Map<string, unknown>) => void;
    deferSaveCacheGet?: () => Promise<void>;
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
  options.onSnapshotStoreReady?.(snapshotStore);

  function makeRequest<T>(executor: () => T, defer?: () => Promise<void>): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    };
    const run = () => {
      try {
        req.result = executor();
        req.onsuccess?.({ target: req } as unknown as Event);
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.({ target: req } as unknown as Event);
      }
    };
    if (defer) {
      void defer().then(run);
    } else {
      queueMicrotask(run);
    }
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
      get: (key: string) =>
        makeRequest(
          () => map.get(String(key)),
          name === SAVE_CACHE_STORE ? options.deferSaveCacheGet : undefined,
        ),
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

    // Wait for snapshots to load and diff selectors to mount without auto-triggering cloud AI
    const baselineSelect = (await screen.findByLabelText('Baseline snapshot')) as HTMLSelectElement;
    const comparisonSelect = screen.getByLabelText('Comparison snapshot') as HTMLSelectElement;
    assert.equal(baselineSelect.value, older.cacheKey);
    assert.equal(comparisonSelect.value, newer.cacheKey);
    await waitFor(() => {
      assert.ok(reports.some((r) => r !== null));
    });
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
    assert.equal(
      harness.fetchStub.calls.some((c) => c.url.includes('/api/fm27/journey-report')),
      false,
      'Mounting SaveSnapshotDiffPanel with uncached snapshots must not auto-send to /api/fm27/journey-report',
    );
    assert.ok(
      screen.getByText(PRIVACY_COPY.journeyBriefingCloudNotice),
      'Expected inline Journey cloud notice before generating briefing',
    );
    fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await screen.findByText('Strong promotion push');
    assert.ok(
      screen.getByText(PRIVACY_COPY.journeyBriefingCloudNotice),
      'Expected inline Journey cloud notice to remain visible after generating briefing',
    );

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
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
    assert.equal(
      harness.fetchStub.calls.some((c) => c.url.includes('/api/fm27/journey-report')),
      false,
    );
  });

  test('R440: emits AI Journey Briefing manual trigger telemetry on completion and failure with zero PII', async () => {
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

      // No auto-trigger on mount; user must explicitly click Generate AI Briefing
      await screen.findByLabelText('Baseline snapshot');
      await act(async () => {
        await harness.flushMicrotasks(10);
      });
      assert.equal(
        events.some((e) => e.event === 'ai_journey_briefing_requested'),
        false,
        'Mounting SaveSnapshotDiffPanel must not auto-request an AI Journey Briefing',
      );

      fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
      await screen.findByText('Strong promotion push');
      await waitFor(() => {
        assert.ok(events.some((e) => e.event === 'ai_journey_briefing_completed'));
      });
      assert.ok(
        events.some(
          (e) =>
            e.event === 'ai_journey_briefing_requested' &&
            e.properties?.trigger === 'manual' &&
            e.properties?.force_refresh === false,
        ),
      );
      assert.ok(
        events.some(
          (e) =>
            e.event === 'ai_journey_briefing_completed' &&
            e.properties?.trigger === 'manual' &&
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
          properties: { app_version: '1.0.0', trigger: 'manual', force_refresh: true },
        },
        {
          event: 'ai_journey_briefing_failed',
          properties: {
            app_version: '1.0.0',
            trigger: 'manual',
            reason: 'server_error',
            http_status: 500,
          },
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

    await screen.findByLabelText('Baseline snapshot');
    fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await screen.findByText('Strong promotion push');
    const journeyCall = harness.fetchStub.calls.find((c) =>
      c.url.includes('/api/fm27/journey-report'),
    );
    assert.ok(journeyCall, 'Expected POST /api/fm27/journey-report request');
    const body = JSON.parse(String(journeyCall.init?.body ?? '{}')) as Record<string, unknown>;
    assert.equal(body.currencySymbol, '€');
  });

  test('R958: clicking Generate AI Briefing on DOM commit before passive effects flush completes without abort or cache-miss overwrite', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);
    let clickedPreEffect = false;

    const { container } = render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel refreshToken="r958-pre-effect-click" />
      </CurrencyProvider>,
    );

    const observer = new MutationObserver(() => {
      if (clickedPreEffect) return;
      const btn = Array.from(container.querySelectorAll('button')).find((el) =>
        /Generate AI Briefing/i.test(el.textContent ?? ''),
      );
      if (btn) {
        clickedPreEffect = true;
        observer.disconnect();
        fireEvent.click(btn);
      }
    });
    observer.observe(container, { childList: true, subtree: true });

    try {
      await screen.findByText('Strong promotion push');
      assert.equal(clickedPreEffect, true, 'Expected pre-effect MutationObserver click to fire');
      const journeyCalls = harness.fetchStub.calls.filter((c) =>
        c.url.includes('/api/fm27/journey-report'),
      );
      assert.equal(journeyCalls.length, 1, 'Expected exactly one POST /api/fm27/journey-report');
      assert.equal(
        journeyCalls[0].init?.signal?.aborted,
        false,
        'Manual briefing request signal must stay unaborted across passive effect flush',
      );
    } finally {
      observer.disconnect();
    }
  });

  test('R446: includes activeBuild in /api/fm27/journey-report POST body when provided', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);

    render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel refreshToken="r446-build-journey" activeBuild="27.2.1+2511875" />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');
    fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await screen.findByText('Strong promotion push');
    const journeyCall = harness.fetchStub.calls.find((c) =>
      c.url.includes('/api/fm27/journey-report'),
    );
    assert.ok(journeyCall, 'Expected POST /api/fm27/journey-report request');
    const body = JSON.parse(String(journeyCall.init?.body ?? '{}')) as Record<string, unknown>;
    assert.equal(body.activeBuild, '27.2.1+2511875');
    assert.equal(body.currencySymbol, '€');
  });

  test('forwards liveBoardObjectives in /api/fm27/journey-report POST body when club matches and omits for a different club', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);
    const objectives = [
      {
        id: 'comp-1',
        category: 'competition' as const,
        title: 'First Amateur Division',
        target: 'Finish in promotion play-off places',
        importance: 'Required',
        status: 'on_track' as const,
        source: 'save_binary' as const,
      },
    ];

    const { unmount } = render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel
          refreshToken="live-obj-match"
          liveBoardObjectives={objectives}
          activeClubName={newer.clubName}
        />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot', undefined, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await screen.findByText('Strong promotion push', undefined, { timeout: 5000 });
    const matchingCall = harness.fetchStub.calls.find((c) =>
      c.url.includes('/api/fm27/journey-report'),
    );
    assert.ok(matchingCall, 'Expected POST /api/fm27/journey-report request for matching club');
    const matchingBody = JSON.parse(String(matchingCall.init?.body ?? '{}')) as {
      journeySummary?: { governanceCheckpoint?: { competitionObjectives?: unknown } };
    };
    assert.deepEqual(matchingBody.journeySummary?.governanceCheckpoint?.competitionObjectives, [
      {
        title: 'First Amateur Division',
        target: 'Finish in promotion play-off places',
        category: 'competition',
        importance: 'Required',
        status: 'on_track',
        source: 'save_binary',
      },
    ]);
    unmount();
    await act(async () => {
      await harness.flushMicrotasks(10);
    });

    // Clear cached briefing and test cross-club guard
    harness.fetchStub.calls.length = 0;
    restoreIdb();
    restoreIdb = installInMemoryIndexedDb([newer, older]);

    render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel
          refreshToken="live-obj-other-club"
          liveBoardObjectives={objectives}
          activeClubName="Different FC"
        />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot', undefined, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await screen.findByText('Strong promotion push', undefined, { timeout: 5000 });
    const otherClubCall = harness.fetchStub.calls.find((c) =>
      c.url.includes('/api/fm27/journey-report'),
    );
    assert.ok(otherClubCall, 'Expected POST /api/fm27/journey-report request for other club');
    const otherBody = JSON.parse(String(otherClubCall.init?.body ?? '{}')) as {
      journeySummary?: { governanceCheckpoint?: { competitionObjectives?: unknown } };
    };
    assert.equal(
      otherBody.journeySummary?.governanceCheckpoint?.competitionObjectives,
      'Not exposed in save binary',
    );
  });

  test('R487: SaveSnapshotDiffPanel reloads on external snapshotHistory invalidation and stays isolated in Demo Mode', async () => {
    const { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests } =
      await import('../services/crossTabSync');
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    resetCrossTabSyncForTests('tab-diff-panel-b');

    const [older, newer] = makeComponentSaveHistoryPoints();
    let backingSnapshotStore: Map<string, unknown> | null = null;
    restoreIdb = installInMemoryIndexedDb([newer, older], {
      onSnapshotStoreReady: (store) => {
        backingSnapshotStore = store;
      },
    });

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

      // Sibling tab mutates backing IndexedDB directly (without in-process deleteSaveHistoryPoint)
      // and emits snapshotHistory invalidation so pre-dispatch cache invalidation is exercised.
      assert.ok(backingSnapshotStore, 'expected backing snapshot store reference');
      (backingSnapshotStore as Map<string, unknown>).delete(older.cacheKey);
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

  test('R642: Journey diff panel shows only the 7 historical comparison tabs (no Sell-High Timing or Relegated Club Raids)', async () => {
    const [olderBase, newerBase] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newerBase, olderBase]);

    render(
      <CurrencyProvider currencySymbol="£">
        <SaveSnapshotDiffPanel refreshToken="r642-historical-tabs" />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');

    // Only the 7 historical tabs exist in SaveSnapshotDiffPanel
    assert.ok(screen.getByRole('button', { name: /Improved \/ Worsened/ }));
    assert.ok(screen.getByRole('button', { name: /Match Stat Deltas/ }));
    assert.ok(screen.getByRole('button', { name: /Star Risers/ }));
    assert.ok(screen.getByRole('button', { name: /Star Fallers/ }));
    assert.ok(screen.getByRole('button', { name: /Contracts/ }));
    assert.ok(screen.getByRole('button', { name: /Arrivals/ }));
    assert.ok(screen.getByRole('button', { name: /Former Players/ }));
    assert.equal(screen.queryByRole('button', { name: /Sell-High Timing/ }), null);
    assert.equal(screen.queryByRole('button', { name: /Relegated Club Raids/ }), null);
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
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
      assert.match(undoMsg.text, /^Snapshot from \d{4}-\d{2}-\d{2} deleted$/);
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

  test('R671: reopenedTargetsReport is deferred post-paint, skips progression archive when quotes are empty, and renders callout once scheduled', async () => {
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);

    const backing = new Map<string, string>();
    let progressionArchiveGets = 0;
    const spiedStorage = {
      getItem: (key: string) => {
        if (key.includes('progression_archive')) {
          progressionArchiveGets += 1;
        }
        return backing.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        backing.set(key, String(value));
      },
      removeItem: (key: string) => {
        backing.delete(key);
      },
    };

    // 1. With no shortlist agent quotes, post-paint effect bails out before reading progression archive
    const { unmount } = render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="test-club"
        sessionResetNonce={0}
        storage={spiedStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel refreshToken="r671-empty-quotes" />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');
    await waitFor(() => {
      assert.ok(
        harness.animationFrame.pendingCount() > 0,
        'Expected post-paint requestAnimationFrame callback',
      );
    });
    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.equal(
      progressionArchiveGets,
      0,
      'Empty shortlist agent quotes must skip loadProgressionArchive entirely',
    );
    unmount();

    // 2. When a dismissed agent quote exists, initial render defers reopenedTargetsReport until post-paint
    const { writeShortlistAgentQuotes } = await import('../utils/shortlistAgentQuotesSchema');
    writeShortlistAgentQuotes(
      {
        '101': {
          targetUid: 101,
          interest: 'not_interested',
          dismissReason: 'too_expensive',
          quotedFee: 100_000,
          quotedWagePw: 5_000,
          dealType: 'permanent',
          notes: 'Too expensive last window',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      },
      spiedStorage,
    );

    render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="test-club"
        sessionResetNonce={0}
        storage={spiedStorage}
      >
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel refreshToken="r671-deferred-quotes" />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');
    await waitFor(() => {
      assert.ok(
        harness.animationFrame.pendingCount() > 0,
        'Expected post-paint requestAnimationFrame callback',
      );
    });
    assert.equal(
      progressionArchiveGets,
      0,
      'loadProgressionArchive must not run synchronously before post-paint frame fires',
    );

    await act(async () => {
      harness.animationFrame.flush();
      await harness.flushMicrotasks(4);
    });
    assert.ok(
      progressionArchiveGets >= 1,
      'loadProgressionArchive should run once the post-paint frame executes',
    );
  });

  test('R689: passes AbortSignal to /api/fm27/journey-report and aborts cleanly on pair switch and unmount without error banners or failure telemetry', async () => {
    const events: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_r689_journey' },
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
      const middle: SaveHistoryPoint = {
        ...older,
        cacheKey: 'zelzate-oct',
        inGameDate: '15/10/2027',
        capturedAt: '2027-10-15T10:00:00.000Z',
      };
      restoreIdb = installInMemoryIndexedDb([newer, middle, older]);

      const capturedSignals: AbortSignal[] = [];
      harness.fetchStub.reset();
      harness.fetchStub.setHandler((url, init) => {
        if (!url.includes('/api/fm27/journey-report')) return undefined;
        if (init?.signal) {
          capturedSignals.push(init.signal);
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      });

      const { unmount } = render(
        <CurrencyProvider currencySymbol="€">
          <SaveSnapshotDiffPanel refreshToken="r689-abort-journey" />
        </CurrencyProvider>,
      );

      const baselineSelect = (await screen.findByLabelText(
        'Baseline snapshot',
      )) as HTMLSelectElement;
      await act(async () => {
        await harness.flushMicrotasks(10);
      });
      assert.equal(
        capturedSignals.length,
        0,
        'Mount must not auto-trigger /api/fm27/journey-report',
      );

      // Manual click starts briefing with an AbortSignal
      fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
      await waitFor(() => {
        assert.equal(capturedSignals.length, 1);
      });
      assert.equal(capturedSignals[0].aborted, false);

      // Switching the baseline snapshot pair aborts the first in-flight request without auto-retriggering
      const nextBaselineKey =
        baselineSelect.value === older.cacheKey ? middle.cacheKey : older.cacheKey;
      await act(async () => {
        fireEvent.change(baselineSelect, { target: { value: nextBaselineKey } });
        await harness.flushMicrotasks(10);
      });
      assert.equal(
        capturedSignals[0].aborted,
        true,
        'Switching snapshot pair must abort the previous /api/fm27/journey-report request',
      );
      assert.equal(
        capturedSignals.length,
        1,
        'Switching snapshot pair must not auto-trigger a new /api/fm27/journey-report request',
      );

      // Second manual click starts a fresh request for the new pair
      fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
      await waitFor(() => {
        assert.equal(capturedSignals.length, 2);
      });
      assert.equal(capturedSignals[1].aborted, false);

      // Unmounting while the second request is in-flight aborts it cleanly
      unmount();
      await act(async () => {
        await harness.flushMicrotasks(10);
      });
      assert.equal(
        capturedSignals[1].aborted,
        true,
        'Unmounting SaveSnapshotDiffPanel must abort in-flight /api/fm27/journey-report request',
      );
      assert.equal(
        events.some((e) => e.event === 'ai_journey_briefing_failed'),
        false,
        'Benign abort must not emit ai_journey_briefing_failed telemetry',
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('in-flight manual briefing survives refreshToken update for the same snapshot pair and renders HTTP 200', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb([newer, older]);

    let capturedSignal: AbortSignal | undefined;
    let resolveFetch: ((res: Response) => void) | null = null;
    harness.fetchStub.reset();
    harness.fetchStub.setHandler((url, init) => {
      if (!url.includes('/api/fm27/journey-report')) return undefined;
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve, reject) => {
        resolveFetch = resolve;
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    });

    const { rerender, unmount } = render(
      <CurrencyProvider currencySymbol="£">
        <SaveSnapshotDiffPanel refreshToken="refresh-v1" liveMatches={[]} />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
    assert.equal(resolveFetch, null, 'Mount must not auto-trigger /api/fm27/journey-report');

    fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await waitFor(() => {
      assert.ok(resolveFetch, 'Expected manual /api/fm27/journey-report request');
    });
    assert.equal(capturedSignal?.aborted, false);

    // Simulate post-hydration parent refreshToken & liveMatches update while the request is in-flight
    rerender(
      <CurrencyProvider currencySymbol="£">
        <SaveSnapshotDiffPanel refreshToken="refresh-v2" liveMatches={[]} />
      </CurrencyProvider>,
    );
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
    assert.equal(
      capturedSignal?.aborted,
      false,
      'Same-pair refreshToken/liveMatches update must not abort in-flight journey briefing',
    );

    await act(async () => {
      resolveFetch?.(
        new Response(
          JSON.stringify({
            briefing: {
              headline: 'Journey briefing survived refreshToken update',
              journeyArc: 'Steady climb across both checkpoints.',
              whatImproved: ['Points per game rose sharply.'],
              whatWorsened: [],
              thingsToNote: [],
              tacticalEvolution: '4-3-3 remained cohesive.',
              governanceAndPromisesAudit: 'No promises at risk.',
              priorityNextActions: ['Rotate wingers.'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await harness.flushMicrotasks(10);
    });

    await screen.findByText('Journey briefing survived refreshToken update');
    unmount();
  });

  test('Demo Mode never auto-sends /api/fm27/journey-report on mount and renders inline cloud notice', async () => {
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    const { createMemoryStorage } = await import('../utils/browserStorage');
    const { createSnapshotHistoryStorageAdapter } =
      await import('../services/snapshotHistoryStorage');
    const [older, newer] = makeComponentSaveHistoryPoints();
    const demoStorage = createMemoryStorage();
    const demoAdapter = createSnapshotHistoryStorageAdapter({
      isDemoMode: true,
      storage: demoStorage,
      sessionResetNonce: 1,
    });
    await demoAdapter.putSaveHistoryPoint(older);
    await demoAdapter.putSaveHistoryPoint(newer);

    const { unmount } = render(
      <WorkspaceSessionProvider
        isDemoMode={true}
        clubKey="club:zelzate"
        sessionResetNonce={1}
        storage={demoStorage}
      >
        <CurrencyProvider currencySymbol="€">
          <SaveSnapshotDiffPanel refreshToken="demo-mode-no-auto-send" />
        </CurrencyProvider>
      </WorkspaceSessionProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');
    await act(async () => {
      await harness.flushMicrotasks(12);
    });
    assert.equal(
      harness.fetchStub.calls.some((c) => c.url.includes('/api/fm27/journey-report')),
      false,
      'Demo Mode visit must not auto-trigger /api/fm27/journey-report',
    );
    assert.ok(screen.getByText(PRIVACY_COPY.journeyBriefingCloudNotice));

    fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await screen.findByText('Strong promotion push');
    assert.equal(
      harness.fetchStub.calls.filter((c) => c.url.includes('/api/fm27/journey-report')).length,
      1,
    );
    unmount();
  });

  test('R716: Former Players tab renders destination/loan/free-agent/retired badges, star/value deltas, season stats, and status filters', async () => {
    const [olderBase, newerBase] = makeComponentSaveHistoryPoints();
    const older: SaveHistoryPoint = {
      ...olderBase,
      cacheKey: 'r716-older',
      inGameDate: '01/09/2026',
      players: [
        {
          uid: 101,
          name: 'Stayed Mid',
          position: 'M (C)',
          age: 24,
          ability: 3.5,
          potential: 4.0,
          marketValue: 2_000_000,
          marketValueState: 'ok',
          wagePw: 8_000,
          expires: '30/06/2029',
        },
        {
          uid: 201,
          name: 'Sold Striker',
          position: 'ST (C)',
          age: 23,
          ability: 3.5,
          potential: 4.0,
          marketValue: 3_000_000,
          marketValueState: 'ok',
          wagePw: 10_000,
          expires: '30/06/2028',
        },
        {
          uid: 202,
          name: 'Loaned Winger',
          position: 'AM (R)',
          age: 21,
          ability: 3.0,
          potential: 4.5,
          marketValue: 1_500_000,
          marketValueState: 'ok',
          wagePw: 5_000,
          expires: '30/06/2029',
        },
        {
          uid: 203,
          name: 'Released Keeper',
          position: 'GK',
          age: 32,
          ability: 2.5,
          potential: 2.5,
          marketValue: 250_000,
          marketValueState: 'ok',
          wagePw: 4_000,
          expires: '30/06/2027',
        },
        {
          uid: 204,
          name: 'Retired Veteran',
          position: 'D (C)',
          age: 36,
          ability: 2.5,
          potential: 2.5,
          marketValue: 100_000,
          marketValueState: 'ok',
          wagePw: 3_500,
          expires: '30/06/2027',
        },
      ],
    };
    const newer: SaveHistoryPoint = {
      ...newerBase,
      cacheKey: 'r716-newer',
      inGameDate: '01/03/2027',
      players: [
        {
          uid: 101,
          name: 'Stayed Mid',
          position: 'M (C)',
          age: 24,
          ability: 3.5,
          potential: 4.0,
          marketValue: 2_200_000,
          marketValueState: 'ok',
          wagePw: 8_000,
          expires: '30/06/2029',
        },
      ],
      formerPlayers: [
        {
          uid: 201,
          status: 'at_new_club',
          name: 'Sold Striker',
          position: 'ST (C)',
          age: 24,
          currentClub: 'Club Brugge',
          onLoan: false,
          isFreeAgent: false,
          ability: 4.0,
          marketValue: 5_000_000,
          marketValueState: 'ok',
          wagePw: 18_000,
          seasonStats: {
            minutes: 1800,
            starts: 20,
            subApps: 2,
            appearances: 22,
            averageRating: 7.35,
            goals: 14,
            assists: 4,
          },
        },
        {
          uid: 202,
          status: 'on_loan',
          name: 'Loaned Winger',
          position: 'AM (R)',
          age: 21,
          currentClub: 'Westerlo',
          onLoan: true,
          parentClub: 'KRC Genk',
          isFreeAgent: false,
          ability: 3.5,
          marketValue: 2_000_000,
          marketValueState: 'ok',
          wagePw: 7_000,
        },
        {
          uid: 203,
          status: 'free_agent',
          name: 'Released Keeper',
          position: 'GK',
          age: 32,
          currentClub: null,
          onLoan: false,
          isFreeAgent: true,
          ability: 2.5,
          marketValue: null,
          marketValueState: 'unset',
          wagePw: 0,
        },
        {
          uid: 204,
          status: 'retired_or_removed',
          currentClub: null,
          onLoan: false,
          isFreeAgent: false,
        },
      ],
    };

    restoreIdb = installInMemoryIndexedDb([newer, older]);

    render(
      <CurrencyProvider currencySymbol="£">
        <SaveSnapshotDiffPanel refreshToken="r716-former" />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');

    const formerTab = screen.getByRole('button', { name: /Former Players \(4\)/ });
    fireEvent.click(formerTab);

    assert.ok(screen.getByText('At Club Brugge'));
    assert.ok(screen.getByText(/On Loan · Westerlo/));
    assert.ok(screen.getByText('Free Agent'));
    assert.ok(screen.getByText('Retired / Removed'));
    assert.ok(screen.getByText('22 apps'));
    assert.ok(screen.getByText('14G'));
    assert.ok(screen.getByText('7.35 avg'));

    // R769: Former Players rows use compact formatClubMoney with exact formatExactMoney title tooltips,
    // preserving formatWeeklyWage fallback when currentMarketValue is null
    const soldMarketValueEl = screen.getByText('£5.00M');
    assert.equal(soldMarketValueEl.getAttribute('title'), '£5,000,000');
    const loanedMarketValueEl = screen.getByText('£2.00M');
    assert.equal(loanedMarketValueEl.getAttribute('title'), '£2,000,000');
    assert.ok(screen.getByText('£3.50K/wk'));

    // R769: All four KPI Deltas Strip tiles use canonical type-kpi-value scale
    const kpiValueEls = document.querySelectorAll('.type-kpi-value');
    assert.ok(
      kpiValueEls.length >= 4,
      `Expected at least 4 type-kpi-value elements in KPI Deltas Strip, got ${kpiValueEls.length}`,
    );

    // R747: Former Players filter chips wrap on mobile while preserving 44px touch height, and status badges wrap safely
    const onLoanChip = screen.getByRole('button', { name: 'On Loan (1)' });
    assert.ok(onLoanChip.className.split(/\s+/).includes('min-h-[44px]'));
    assert.match(onLoanChip.className, /\bwhitespace-normal\b/);
    assert.match(onLoanChip.className, /\bsm:whitespace-nowrap\b/);
    const loanBadge = screen.getByText(/On Loan · Westerlo/);
    assert.match(loanBadge.className, /\bwhitespace-normal\b/);
    assert.match(loanBadge.className, /\bmax-w-full\b/);
    const retiredBadge = screen.getByText('Retired / Removed');
    assert.match(retiredBadge.className, /\bwhitespace-normal\b/);

    // Filter to On Loan only
    fireEvent.click(onLoanChip);
    assert.ok(screen.getByText('Loaned Winger'));
    assert.equal(screen.queryByText('Sold Striker'), null);
    assert.equal(screen.queryByText('Released Keeper'), null);

    // Filter to Departed / Retired
    fireEvent.click(screen.getByRole('button', { name: 'Departed / Retired (1)' }));
    assert.ok(screen.getByText('Retired Veteran'));
    assert.equal(screen.queryByText('Loaned Winger'), null);

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R769: KPI strip formats Player Wage Bill with canonical compact weekly wage + exact tooltip, upgrades Balance / Table to type-kpi-value, and aligns Contracts previous wage', async () => {
    const [olderBase, newerBase] = makeComponentSaveHistoryPoints();
    const older: SaveHistoryPoint = {
      ...olderBase,
      cacheKey: 'r769-older',
      inGameDate: '01/09/2026',
      players: [
        {
          uid: 301,
          name: 'Renewed Midfielder',
          position: 'M (C)',
          age: 24,
          ability: 3.5,
          potential: 4.0,
          marketValue: 4_000_000,
          marketValueState: 'ok',
          wagePw: 12_000,
          expires: '30/06/2027',
        },
      ],
    };
    const newer: SaveHistoryPoint = {
      ...newerBase,
      cacheKey: 'r769-newer',
      inGameDate: '01/03/2027',
      wagePayrollWeekly: 215_000,
      wageBudgetWeekly: 260_000,
      balance: '£14.80M',
      leaguePosition: 2,
      players: [
        {
          uid: 301,
          name: 'Renewed Midfielder',
          position: 'M (C)',
          age: 24,
          ability: 3.5,
          potential: 4.0,
          marketValue: 4_500_000,
          marketValueState: 'ok',
          wagePw: 18_500,
          expires: '30/06/2030',
        },
      ],
    };

    restoreIdb = installInMemoryIndexedDb([newer, older]);

    render(
      <CurrencyProvider currencySymbol="£">
        <SaveSnapshotDiffPanel refreshToken="r769-kpi" />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');

    // Player Wage Bill sublabel uses formatCompactWeeklyWage with exact formatExactWeeklyWage tooltip
    const wageBillEl = screen.getByText(/Player Wage Bill:\s*£215\.0K\/wk\s*\/\s*£260\.0K\/wk/);
    assert.equal(wageBillEl.getAttribute('title'), 'Player Wage Bill: £215,000/wk / £260,000/wk');

    // Balance / Table figure uses type-kpi-value with truncate and title tooltip
    const balanceEl = screen.getByText('£14.80M');
    assert.ok(balanceEl.className.split(/\s+/).includes('type-kpi-value'));
    assert.ok(balanceEl.className.split(/\s+/).includes('break-words'));
    assert.equal(balanceEl.getAttribute('title'), '£14.80M');
    const positionEl = screen.getByText('#2');
    assert.ok(positionEl.className.split(/\s+/).includes('type-kpi-value'));

    // Contracts tab formats weekly wages with compact density, exact tooltip, and canonical ISO expiry dates
    const contractsTab = screen.getByRole('button', { name: /Contracts/ });
    fireEvent.click(contractsTab);
    assert.ok(screen.getByText(/Exp:\s*2027-06-30\s*→\s*2030-06-30/));
    const contractWageEl = screen.getByText(/£12\.0K\/wk\s*→\s*£18\.5K\/wk/);
    assert.equal(contractWageEl.getAttribute('title'), '£12,000/wk → £18,500/wk');

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R794: onSnapshotHistoryMutated fires after successful delete, undo restore, and clear-all, but never on failed writes', async () => {
    const { subscribeFeedback } = await import('../utils/feedbackBus');
    const feedbackMessages: Array<{ text: string; action?: { run: () => void | Promise<void> } }> =
      [];
    const unsubFeedback = subscribeFeedback((m) =>
      feedbackMessages.push({ text: m.text, action: m.action }),
    );

    const [older, newer] = makeComponentSaveHistoryPoints();
    let failDelete = false;
    let failPut = false;
    let failClear = false;
    restoreIdb = installInMemoryIndexedDb([newer, older], {
      failDelete: () => failDelete,
      failPut: () => failPut,
      failClear: () => failClear,
    });

    let mutationCount = 0;

    try {
      render(
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel
            refreshToken="r794-mutations"
            onSnapshotHistoryMutated={() => {
              mutationCount += 1;
            }}
          />
        </CurrencyProvider>,
      );

      await screen.findByLabelText('Baseline snapshot');

      const findDeleteBtn = () =>
        screen
          .getAllByRole('button', { name: /Delete/i })
          .find((btn: HTMLElement) =>
            /Delete baseline snapshot|Delete latest snapshot/i.test(
              btn.getAttribute('aria-label') ?? btn.textContent ?? '',
            ),
          );

      // 1. Failed delete must NOT fire onSnapshotHistoryMutated
      failDelete = true;
      const deleteBtn1 = findDeleteBtn();
      assert.ok(deleteBtn1);
      await act(async () => {
        fireEvent.click(deleteBtn1);
        await harness.flushMicrotasks(12);
      });
      assert.equal(mutationCount, 0, 'Failed delete must not invoke onSnapshotHistoryMutated');

      // 2. Successful delete fires once
      failDelete = false;
      await act(async () => {
        fireEvent.click(deleteBtn1);
        await harness.flushMicrotasks(12);
      });
      assert.equal(mutationCount, 1, 'Successful delete must invoke onSnapshotHistoryMutated');

      // 3. Failed undo restore must NOT fire onSnapshotHistoryMutated
      const undoMsg1 = [...feedbackMessages].reverse().find((m) => m.action);
      assert.ok(undoMsg1?.action);
      failPut = true;
      await act(async () => {
        await undoMsg1.action!.run();
        await harness.flushMicrotasks(12);
      });
      assert.equal(
        mutationCount,
        1,
        'Failed undo restore must not invoke onSnapshotHistoryMutated',
      );

      // 4. Delete the remaining snapshot, then successful undo restore fires once
      const removeBtn = screen.getByRole('button', { name: /Remove Snapshot/i });
      failPut = false;
      await act(async () => {
        fireEvent.click(removeBtn);
        await harness.flushMicrotasks(12);
      });
      assert.equal(
        mutationCount,
        2,
        'Second successful delete must invoke onSnapshotHistoryMutated',
      );
      const undoMsg2 = [...feedbackMessages].reverse().find((m) => m.action && m !== undoMsg1);
      assert.ok(undoMsg2?.action);
      await act(async () => {
        await undoMsg2.action!.run();
        await harness.flushMicrotasks(12);
      });
      assert.equal(
        mutationCount,
        3,
        'Successful undo restore must invoke onSnapshotHistoryMutated',
      );

      // 5. Failed clear-all must NOT fire onSnapshotHistoryMutated
      failClear = true;
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Clear Snapshots/i }));
        await harness.flushMicrotasks(4);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Tap Again to Clear All/i }));
        await harness.flushMicrotasks(12);
      });
      assert.equal(mutationCount, 3, 'Failed clear-all must not invoke onSnapshotHistoryMutated');

      // 6. Successful clear-all fires once
      failClear = false;
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Clear Snapshots/i }));
        await harness.flushMicrotasks(4);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Tap Again to Clear All/i }));
        await harness.flushMicrotasks(12);
      });
      assert.equal(mutationCount, 4, 'Successful clear-all must invoke onSnapshotHistoryMutated');
    } finally {
      unsubFeedback();
    }
  });

  test('R795: skips offline auto-trigger without poisoning autoTriggeredPairsRef and fast-fails manual briefing when offline', async () => {
    const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const mockNavigator = { onLine: false };
    Object.defineProperty(globalThis, 'navigator', {
      value: mockNavigator,
      configurable: true,
      writable: true,
    });

    try {
      const [older, newer] = makeComponentSaveHistoryPoints();
      restoreIdb = installInMemoryIndexedDb([newer, older]);
      let journeyFetchCalls = 0;
      harness.fetchStub.reset();
      harness.fetchStub.setHandler((url) => {
        if (!url.includes('/api/fm27/journey-report')) return undefined;
        journeyFetchCalls += 1;
        return new Response(JSON.stringify({ headline: 'Online Journey' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const { unmount } = render(
        <CurrencyProvider currencySymbol="€">
          <SaveSnapshotDiffPanel refreshToken="r795-offline-journey" />
        </CurrencyProvider>,
      );

      // Pair loads while offline -> must NOT auto-trigger /api/fm27/journey-report
      await screen.findByLabelText('Baseline snapshot');
      await act(async () => {
        await harness.flushMicrotasks(12);
      });
      assert.equal(journeyFetchCalls, 0, 'Offline pair load must not auto-trigger AI briefing');

      // Manual click while offline -> fast-fails with offline message and zero fetch calls
      const generateBtn = screen.getByRole('button', { name: /Generate AI Briefing/i });
      await act(async () => {
        fireEvent.click(generateBtn);
        await harness.flushMicrotasks(8);
      });
      assert.equal(journeyFetchCalls, 0, 'Manual briefing while offline must not call fetch');
      assert.ok(screen.getByText(/appear to be offline/i));

      unmount();
    } finally {
      if (originalNavigator) {
        Object.defineProperty(globalThis, 'navigator', originalNavigator);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
    }
  });

  test('R830: cached IndexedDB Journey Briefing runs client accuracy warnings, merges inline citations, and renders inline Markdown across all eight fields', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    const cachedBriefing: AiJourneyBriefingResult = {
      headline: '**Autumn Surge** [Hub · Journey]',
      journeyArc: 'Momentum built on *compact* pressing with £400K wage margin.',
      whatImproved: ['Defending with `Screening Defensive Midfielder` [Squad · Best XI]'],
      whatWorsened: ['Dropped ~~Mezzala~~ experiment on the right'],
      thingsToNote: ['Watch _fatigue_ across winter fixtures'],
      tacticalEvolution: 'Shifted to __4-3-3 DM Wide__ with balanced flanks.',
      governanceAndPromisesAudit:
        'Board pleased; see [Club Guide](https://example.com/club) for notes.',
      priorityNextActions: ['Lock **captain** renewal before January'],
      generatedAtIso: '2026-11-01T12:00:00.000Z',
    };
    restoreIdb = installInMemoryIndexedDb([newer, older]);
    await putCachedJourneyBriefing(older.cacheKey, newer.cacheKey, cachedBriefing);

    const { container } = render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel refreshToken="r830-cached-briefing" />
      </CurrencyProvider>,
    );

    const notice = await screen.findByText(/Notice:/);
    const noticeText = notice.textContent ?? '';
    assert.match(noticeText, /foreign currency symbol "£"/);
    assert.match(noticeText, /Mezzala/);

    // Citations extracted via mergeAnalystCitations on cached briefing
    assert.ok(screen.getByText('Hub · Journey'));
    assert.ok(screen.getByText('Squad · Best XI'));

    // Inline Markdown rendered cleanly without leaking raw punctuation
    assert.ok(container.querySelector('strong'));
    assert.ok(container.querySelector('em'));
    assert.ok(container.querySelector('code'));
    assert.ok(container.querySelector('del'));
    const link = container.querySelector('a[href="https://example.com/club"]');
    assert.ok(link);
    assert.equal(link.getAttribute('target'), '_blank');
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
    const text = container.textContent ?? '';
    assert.ok(!text.includes('**Autumn Surge**'));
    assert.ok(!text.includes('~~Mezzala~~'));
    assert.ok(!text.includes('__4-3-3 DM Wide__'));

    await act(async () => {
      await harness.flushMicrotasks(10);
    });
  });

  test('R854: SaveSnapshotDiffPanel routes Restore and Keep Hidden through RecruitmentDossierContext, prevents silent overwrites, and refreshes reopened targets on same-tab quote updates', async () => {
    const { WorkspaceSessionProvider } = await import('../context/WorkspaceSessionContext');
    const { RecruitmentDossierProvider } = await import('../context/RecruitmentDossierContext');
    const { useRecruitmentDossierState } = await import('../hooks/useRecruitmentDossierState');
    const { readShortlistAgentQuotes, writeShortlistAgentQuotes } =
      await import('../utils/shortlistAgentQuotesSchema');
    const { saveProgressionArchive } = await import('../utils/progressionDiff');
    const { createMemoryStorage } = await import('../utils/browserStorage');
    const { __resetFeedbackBusForTests, subscribeFeedback } = await import('../utils/feedbackBus');

    __resetFeedbackBusForTests();
    const toasts: string[] = [];
    const unsubFeedback = subscribeFeedback((msg) => toasts.push(msg.text));

    try {
      const [older, newer] = makeComponentSaveHistoryPoints();
      const olderWithBudget: SaveHistoryPoint = { ...older, wageBudgetWeekly: 100_000 };
      const newerWithBudget: SaveHistoryPoint = { ...newer, wageBudgetWeekly: 160_000 };
      restoreIdb = installInMemoryIndexedDb([newerWithBudget, olderWithBudget]);

      const backing = new Map<string, string>();
      const persistentStorage = {
        getItem: (key: string) => backing.get(key) ?? null,
        setItem: (key: string, value: string) => {
          backing.set(key, value);
        },
        removeItem: (key: string) => {
          backing.delete(key);
        },
      };

      saveProgressionArchive(
        [
          {
            saveDate: olderWithBudget.inGameDate,
            clubName: olderWithBudget.clubName,
            capturedAt: olderWithBudget.capturedAt,
            players: {},
            clubWageBudgetWeekly: 100_000,
            shortlistTargets: {
              701: {
                uid: 701,
                name: 'Luka Sucic',
                currentClub: 'Salzburg',
                transferValue: 5_000_000,
                transferValueState: 'ok',
                currentWagePw: 12_000,
                isFreeAgent: false,
                contractExpiryMonths: 24,
                minReleaseClause: null,
              },
              702: {
                uid: 702,
                name: 'Roony Bardghji',
                currentClub: 'Copenhagen',
                transferValue: 4_000_000,
                transferValueState: 'ok',
                currentWagePw: 10_000,
                isFreeAgent: false,
                contractExpiryMonths: 24,
                minReleaseClause: null,
              },
            },
          },
          {
            saveDate: newerWithBudget.inGameDate,
            clubName: newerWithBudget.clubName,
            capturedAt: newerWithBudget.capturedAt,
            players: {},
            clubWageBudgetWeekly: 160_000,
            shortlistTargets: {
              701: {
                uid: 701,
                name: 'Luka Sucic',
                currentClub: 'Free Agent',
                transferValue: 0,
                transferValueState: 'zero',
                currentWagePw: 9_000,
                isFreeAgent: true,
                contractExpiryMonths: 0,
                minReleaseClause: null,
              },
              702: {
                uid: 702,
                name: 'Roony Bardghji',
                currentClub: 'Free Agent',
                transferValue: 0,
                transferValueState: 'zero',
                currentWagePw: 8_000,
                isFreeAgent: true,
                contractExpiryMonths: 0,
                minReleaseClause: null,
              },
            },
          },
        ],
        persistentStorage,
      );

      writeShortlistAgentQuotes(
        {
          '701': {
            targetUid: 701,
            interest: 'not_interested',
            dealType: 'permanent',
            quotedWagePw: 12_000,
            quotedFee: 5_000_000,
            notes: 'Too costly in August',
            updatedAt: '2026-08-01',
            dismissReason: 'too_expensive',
            dismissedAt: '2026-08-01',
            dismissedSaveDate: olderWithBudget.inGameDate,
            dismissedClubName: olderWithBudget.clubName,
            dismissedWageBudgetWeekly: 100_000,
          },
          '702': {
            targetUid: 702,
            interest: 'not_interested',
            dealType: 'permanent',
            quotedWagePw: null,
            quotedFee: null,
            updatedAt: '2026-08-01',
            dismissReason: 'unwilling',
            dismissedAt: '2026-08-01',
            dismissedSaveDate: olderWithBudget.inGameDate,
            dismissedClubName: olderWithBudget.clubName,
            dismissedWageBudgetWeekly: 100_000,
          },
        },
        persistentStorage,
      );

      let latestDossier: RecruitmentDossierState | null = null;
      let renderCount = 0;

      const Harness = ({
        storage,
        isDemoMode,
      }: {
        storage: typeof persistentStorage;
        isDemoMode: boolean;
      }) => {
        renderCount += 1;
        const dossier = useRecruitmentDossierState({
          storage,
          isDemoMode,
          sessionResetNonce: 0,
        });
        latestDossier = dossier;
        return (
          <WorkspaceSessionProvider
            isDemoMode={isDemoMode}
            clubKey="club:test"
            sessionResetNonce={0}
            storage={storage}
          >
            <RecruitmentDossierProvider value={dossier}>
              <CurrencyProvider currencySymbol="£">
                <SaveSnapshotDiffPanel refreshToken="r854-sync" />
              </CurrencyProvider>
            </RecruitmentDossierProvider>
          </WorkspaceSessionProvider>
        );
      };

      const { unmount } = render(<Harness storage={persistentStorage} isDemoMode={false} />);

      await screen.findByLabelText('Baseline snapshot');
      await waitFor(() => {
        assert.ok(harness.animationFrame.pendingCount() > 0);
      });
      await act(async () => {
        harness.animationFrame.flush();
        await harness.flushMicrotasks(6);
      });

      // Both reopened targets appear in SaveSnapshotDiffPanel
      assert.ok(screen.getByText(/Luka Sucic/));
      assert.ok(screen.getByText(/Roony Bardghji/));

      // 1. Restore Luka Sucic (has wage/fee/notes -> strips dismissal, flips to unsure via saveAgentQuote)
      const rendersBeforeRestore = renderCount;
      fireEvent.click(screen.getByRole('button', { name: 'Restore Luka Sucic' }));
      await waitFor(() => {
        assert.equal(latestDossier!.agentQuotes['701']?.dismissReason, undefined);
      });
      assert.equal(latestDossier!.agentQuotes['701']?.interest, 'unsure');
      assert.ok(
        renderCount - rendersBeforeRestore <= 4,
        'Self-write must not trigger an infinite render loop',
      );

      // 2. Keep Roony Bardghji hidden (advances dismissedSaveDate via saveAgentQuote)
      fireEvent.click(screen.getByRole('button', { name: 'Keep Hidden for Roony Bardghji' }));
      await waitFor(() => {
        assert.equal(
          latestDossier!.agentQuotes['702']?.dismissedSaveDate,
          newerWithBudget.inGameDate,
        );
      });

      // 3. Subsequent Shortlist saveAgentQuote for a third target preserves both Save Journey actions
      act(() => {
        latestDossier!.saveAgentQuote({
          targetUid: 703,
          interest: 'interested',
          dealType: 'free',
          quotedWagePw: 4_000,
          quotedFee: 0,
          updatedAt: '2026-12-26',
        });
      });
      const persistedAfterThird = readShortlistAgentQuotes(persistentStorage);
      assert.equal(persistedAfterThird['701']?.dismissReason, undefined);
      assert.equal(persistedAfterThird['701']?.interest, 'unsure');
      assert.equal(persistedAfterThird['702']?.dismissedSaveDate, newerWithBudget.inGameDate);
      assert.equal(persistedAfterThird['703']?.interest, 'interested');

      // 4. External writeShortlistAgentQuotes (simulating fmSaveImportRuntime auto-clear) updates
      //    useRecruitmentDossierState before the next edit without emitting a cross-tab toast
      const afterAutoClear = { ...persistedAfterThird };
      delete afterAutoClear['702'];
      act(() => {
        writeShortlistAgentQuotes(afterAutoClear, persistentStorage);
      });
      assert.equal(latestDossier!.agentQuotes['702'], undefined);
      assert.equal(
        toasts.some((t) => t.includes('another tab')),
        false,
        'Same-tab quote sync must not emit a cross-tab toast',
      );

      // Saving a fourth target preserves the auto-clear of 702
      act(() => {
        latestDossier!.saveAgentQuote({
          targetUid: 704,
          interest: 'unsure',
          dealType: 'loan_1yr',
          quotedWagePw: 2_500,
          quotedFee: 0,
          updatedAt: '2026-12-26',
        });
      });
      const persistedAfterFourth = readShortlistAgentQuotes(persistentStorage);
      assert.equal(persistedAfterFourth['702'], undefined);
      assert.equal(persistedAfterFourth['704']?.dealType, 'loan_1yr');

      // 5. External same-tab dismissal refreshes SaveSnapshotDiffPanel reopenedTargetsReport
      act(() => {
        writeShortlistAgentQuotes(
          {
            ...persistedAfterFourth,
            '701': {
              targetUid: 701,
              interest: 'not_interested',
              dealType: 'permanent',
              quotedWagePw: null,
              quotedFee: null,
              updatedAt: '2026-08-01',
              dismissReason: 'too_expensive',
              dismissedAt: '2026-08-01',
              dismissedSaveDate: olderWithBudget.inGameDate,
              dismissedClubName: olderWithBudget.clubName,
              dismissedWageBudgetWeekly: 100_000,
            },
          },
          persistentStorage,
        );
      });
      await waitFor(() => {
        assert.ok(harness.animationFrame.pendingCount() > 0);
      });
      await act(async () => {
        harness.animationFrame.flush();
        await harness.flushMicrotasks(6);
      });
      assert.ok(screen.getByText(/Luka Sucic/));
      unmount();

      // 6. Demo Mode memory storage receives same-tab updates while staying isolated from persistentStorage
      const demoStorage = createMemoryStorage();
      let demoDossier: RecruitmentDossierState | null = null;
      const DemoHarness = () => {
        demoDossier = useRecruitmentDossierState({
          storage: demoStorage,
          isDemoMode: true,
          sessionResetNonce: 0,
        });
        return null;
      };
      render(<DemoHarness />);

      act(() => {
        writeShortlistAgentQuotes(
          {
            '999': {
              targetUid: 999,
              interest: 'interested',
              dealType: 'free',
              quotedWagePw: 3_000,
              quotedFee: 0,
              updatedAt: '2026-12-26',
            },
          },
          demoStorage,
        );
      });
      assert.equal(demoDossier!.agentQuotes['999']?.interest, 'interested');
      assert.equal(readShortlistAgentQuotes(persistentStorage)['999'], undefined);
    } finally {
      unsubFeedback();
      __resetFeedbackBusForTests();
    }
  });

  test('ignores a stale IndexedDB cache miss that resolves after manual Generate AI Briefing completes', async () => {
    const [older, newer] = makeComponentSaveHistoryPoints();
    let releaseCacheLookup: (() => void) | null = null;
    const cacheLookupGate = new Promise<void>((resolve) => {
      releaseCacheLookup = resolve;
    });
    restoreIdb = installInMemoryIndexedDb([newer, older], {
      deferSaveCacheGet: () => cacheLookupGate,
    });

    render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel refreshToken="late-cache-miss-race" />
      </CurrencyProvider>,
    );

    await screen.findByLabelText('Baseline snapshot');
    fireEvent.click(screen.getByRole('button', { name: /Generate AI Briefing/i }));
    await screen.findByText('Strong promotion push');

    // Now let the earlier getCachedJourneyBriefing IndexedDB miss settle — it must not clear the briefing
    await act(async () => {
      releaseCacheLookup?.();
      await harness.flushMicrotasks(10);
    });

    assert.ok(
      screen.getByText('Strong promotion push'),
      'Late IndexedDB cache miss must not overwrite a freshly generated AI Journey Briefing',
    );
  });

  test('R944: virtualizes all six detail tabs, computes departed filter counts accurately, and resets scroll on tab/filter changes', async () => {
    const [olderBase, newerBase] = makeComponentSaveHistoryPoints();
    const olderPlayers: SaveHistoryPoint['players'] = [];
    const newerPlayers: SaveHistoryPoint['players'] = [];

    // 150 active squad players with stat deltas, risers/fallers, and contract changes
    for (let i = 0; i < 150; i += 1) {
      const uid = 10_000 + i;
      const isRiser = i < 75;
      olderPlayers.push({
        uid,
        name: `Squad Player ${i + 1}`,
        position: i % 2 === 0 ? 'M (C)' : 'D (C)',
        age: 22 + (i % 10),
        ability: isRiser ? 3.0 : 3.5,
        potential: 4.0,
        marketValue: 1_000_000 + i * 10_000,
        marketValueState: 'ok',
        wagePw: 5_000 + i * 50,
        expires: '30/06/2027',
        minutes: 300,
        goals: 1,
        assists: 1,
        rating: 6.8,
      });
      newerPlayers.push({
        uid,
        name: `Squad Player ${i + 1}`,
        position: i % 2 === 0 ? 'M (C)' : 'D (C)',
        age: 22 + (i % 10),
        ability: isRiser ? 3.5 : 3.0,
        potential: isRiser ? 4.5 : 4.0,
        marketValue: 1_200_000 + i * 10_000,
        marketValueState: 'ok',
        wagePw: 6_000 + i * 50,
        expires: '30/06/2029',
        minutes: 900 + i,
        goals: 3,
        assists: 2,
        rating: 7.2,
      });
    }

    // 40 new arrivals in newer snapshot only
    for (let i = 0; i < 40; i += 1) {
      newerPlayers.push({
        uid: 20_000 + i,
        name: `New Arrival ${i + 1}`,
        position: 'ST (C)',
        age: 19,
        ability: 3.0,
        potential: 4.5,
        marketValue: 800_000,
        marketValueState: 'ok',
        wagePw: 3_000,
        expires: '30/06/2030',
      });
    }

    // 120 departed players in older snapshot only (40 at_new_club, 30 on_loan, 25 free_agent, 25 retired_or_removed)
    const formerPlayers: NonNullable<SaveHistoryPoint['formerPlayers']> = [];
    for (let i = 0; i < 120; i += 1) {
      const uid = 30_000 + i;
      olderPlayers.push({
        uid,
        name: `Departed Player ${i + 1}`,
        position: 'AM (C)',
        age: 25,
        ability: 3.0,
        potential: 3.5,
        marketValue: 750_000,
        marketValueState: 'ok',
        wagePw: 4_000,
        expires: '30/06/2027',
      });
      const status =
        i < 40 ? 'at_new_club' : i < 70 ? 'on_loan' : i < 95 ? 'free_agent' : 'retired_or_removed';
      formerPlayers.push({
        uid,
        status,
        name: `Departed Player ${i + 1}`,
        position: 'AM (C)',
        age: 25,
        currentClub:
          status === 'at_new_club' ? 'Rival FC' : status === 'on_loan' ? 'Loan FC' : null,
        onLoan: status === 'on_loan',
        isFreeAgent: status === 'free_agent',
        ability: 3.0,
        marketValue: 800_000,
        marketValueState: 'ok',
        wagePw: 4_500,
      });
    }

    const older: SaveHistoryPoint = {
      ...olderBase,
      cacheKey: 'r944-older',
      inGameDate: '01/08/2026',
      players: olderPlayers,
    };
    const newer: SaveHistoryPoint = {
      ...newerBase,
      cacheKey: 'r944-newer',
      inGameDate: '01/03/2027',
      players: newerPlayers,
      formerPlayers,
    };

    assert.equal(
      (SaveSnapshotDiffPanel as unknown as { $$typeof?: symbol }).$$typeof,
      Symbol.for('react.memo'),
      'SaveSnapshotDiffPanel should be wrapped in React.memo',
    );

    restoreIdb = installInMemoryIndexedDb([newer, older]);

    render(
      <CurrencyProvider currencySymbol="€">
        <SaveSnapshotDiffPanel
          refreshToken="r944-virtual-tabs"
          initialSnapshots={[newer, older]}
          initialTab="stats"
        />
      </CurrencyProvider>,
    );

    const getMountedRowCount = (): number => {
      const listEl = screen.getByTestId('snapshot-diff-virtual-list');
      // virtua VList wraps rendered items inside an inner positioned container
      const inner = listEl.firstElementChild;
      return inner ? inner.children.length : listEl.children.length;
    };

    const assertFocusableVListRegion = (expectedLabel: string) => {
      const listEl = screen.getByTestId('snapshot-diff-virtual-list');
      assert.equal(listEl.getAttribute('tabindex'), '0');
      assert.equal(listEl.getAttribute('role'), 'region');
      assert.equal(listEl.getAttribute('aria-label'), expectedLabel);
      assert.ok(listEl.className.includes('focus-visible:outline-offset-[-2px]'));
    };

    // 1. Stats tab (150 items) mounts bounded rows
    const statsList = await screen.findByTestId('snapshot-diff-virtual-list');
    assert.ok(getMountedRowCount() > 0 && getMountedRowCount() <= 20);
    assertFocusableVListRegion('Match-stat changes list');

    // Simulate scroll offset, then switch tabs and verify scrollTop resets to 0
    statsList.scrollTop = 180;

    // 2. Risers (75 items)
    fireEvent.click(screen.getByRole('button', { name: /Star Risers \(75\)/i }));
    assert.ok(getMountedRowCount() > 0 && getMountedRowCount() <= 20);
    assert.equal(screen.getByTestId('snapshot-diff-virtual-list').scrollTop, 0);
    assertFocusableVListRegion('Star-rating risers list');

    // 3. Fallers (75 items)
    fireEvent.click(screen.getByRole('button', { name: /Star Fallers \(75\)/i }));
    assert.ok(getMountedRowCount() > 0 && getMountedRowCount() <= 20);
    assertFocusableVListRegion('Star-rating declines list');

    // 4. Contracts (150 items)
    fireEvent.click(screen.getByRole('button', { name: /Contracts \(150\)/i }));
    assert.ok(getMountedRowCount() > 0 && getMountedRowCount() <= 20);
    assertFocusableVListRegion('Contract changes list');

    // 5. Arrivals (40 items)
    fireEvent.click(screen.getByRole('button', { name: /Arrivals \(40\)/i }));
    assert.ok(getMountedRowCount() > 0 && getMountedRowCount() <= 20);
    assertFocusableVListRegion('New arrivals list');

    // 6. Departed (120 items) with accurate single-pass filter chip counts
    fireEvent.click(screen.getByRole('button', { name: /Former Players \(120\)/i }));
    assert.ok(screen.getByRole('button', { name: 'All (120)' }));
    assert.ok(screen.getByRole('button', { name: 'At New Club (40)' }));
    assert.ok(screen.getByRole('button', { name: 'On Loan (30)' }));
    assert.ok(screen.getByRole('button', { name: 'Free Agent (25)' }));
    assert.ok(screen.getByRole('button', { name: 'Departed / Retired (25)' }));
    assert.ok(getMountedRowCount() > 0 && getMountedRowCount() <= 20);
    assertFocusableVListRegion('Former players list');

    // Scroll departed list, then switch filter chip and confirm scroll resets to 0
    const departedList = screen.getByTestId('snapshot-diff-virtual-list');
    departedList.scrollTop = 140;
    fireEvent.click(screen.getByRole('button', { name: 'On Loan (30)' }));
    assert.ok(getMountedRowCount() > 0 && getMountedRowCount() <= 20);
    assert.equal(screen.getByTestId('snapshot-diff-virtual-list').scrollTop, 0);
  });

  test('R951: Decision Impact card surfaces auto-detected pivots, window toggles (3/5/8), fairness badges, and overlapping squad arrivals', async () => {
    const snapshots = makeComponentSaveHistoryPoints();
    // Ensure consecutive snapshots trigger a formation shift + squad arrival
    snapshots[1] = {
      ...snapshots[1],
      clubName: 'Arsenal',
      inGameDate: '2026-10-01',
      tacticFormation: '4-3-3 DM Wide',
      players: snapshots[1].players.slice(0, 2),
    };
    snapshots[0] = {
      ...snapshots[0],
      clubName: 'Arsenal',
      inGameDate: '2026-11-14',
      tacticFormation: '4-2-3-1',
      players: [
        ...snapshots[1].players,
        {
          uid: 9901,
          name: 'Benjamin Sesko',
          position: 'ST (C)',
          age: 23,
          ability: 4.0,
          potential: 4.5,
          wagePw: 130000,
          expires: '2030-06-30',
          marketValue: 65_000_000,
          goals: 3,
          assists: 1,
          rating: 7.4,
        },
      ],
    };

    const makeLeagueMatch = (
      id: string,
      date: string,
      opponent: string,
      venue: 'H' | 'A',
      result: 'W' | 'D' | 'L',
      score: string,
      formation: string,
      xGFor: number,
      xGAgainst: number,
    ) => ({
      id,
      eventNumber: 1,
      date,
      competition: 'Premier League',
      opponent,
      venue,
      result,
      score,
      formation,
      xGFor,
      xGAgainst,
      possession: 54,
      shotsFor: '12 (5)',
      shotsAgainst: '9 (3)',
      cccFor: 2,
      cccAgainst: 1,
      passCompletion: 84,
      goalTimeline: '',
      potm: '',
      defensiveWatchpoints: '',
      tacticalAudit: '',
    });

    const liveMatches = [
      makeLeagueMatch('b1', '2026-10-10', 'Chelsea', 'A', 'L', '0-1', '4-3-3 DM Wide', 0.9, 1.5),
      makeLeagueMatch('b2', '2026-10-17', 'Fulham', 'H', 'D', '1-1', '4-3-3 DM Wide', 1.2, 1.1),
      makeLeagueMatch('b3', '2026-10-24', 'Brentford', 'A', 'W', '2-1', '4-3-3 DM Wide', 1.5, 1.0),
      makeLeagueMatch('b4', '2026-10-31', 'Everton', 'H', 'L', '1-2', '4-3-3 DM Wide', 1.3, 1.6),
      makeLeagueMatch('b5', '2026-11-07', 'Wolves', 'A', 'W', '2-1', '4-3-3 DM Wide', 1.5, 1.1),
      makeLeagueMatch('a1', '2026-11-14', 'Brighton', 'H', 'W', '3-0', '4-2-3-1', 2.2, 0.7),
      makeLeagueMatch('a2', '2026-11-21', 'Aston Villa', 'A', 'W', '2-1', '4-2-3-1', 1.9, 0.9),
      makeLeagueMatch('a3', '2026-11-28', 'West Ham', 'H', 'W', '3-1', '4-2-3-1', 2.1, 0.8),
      makeLeagueMatch('a4', '2026-12-05', 'Newcastle', 'A', 'D', '1-1', '4-2-3-1', 1.6, 1.1),
      makeLeagueMatch('a5', '2026-12-12', 'Crystal Palace', 'H', 'W', '3-1', '4-2-3-1', 2.0, 0.9),
    ];

    const leagueStandingRows = [
      {
        position: 6,
        clubUid: 1,
        clubName: 'Chelsea',
        played: 15,
        won: 8,
        drawn: 4,
        lost: 3,
        goalsFor: 22,
        goalsAgainst: 14,
        goalDifference: 8,
        points: 28,
        form: [],
      },
      {
        position: 9,
        clubUid: 2,
        clubName: 'Fulham',
        played: 15,
        won: 6,
        drawn: 5,
        lost: 4,
        goalsFor: 18,
        goalsAgainst: 16,
        goalDifference: 2,
        points: 23,
        form: [],
      },
      {
        position: 10,
        clubUid: 3,
        clubName: 'Brentford',
        played: 15,
        won: 6,
        drawn: 4,
        lost: 5,
        goalsFor: 20,
        goalsAgainst: 19,
        goalDifference: 1,
        points: 22,
        form: [],
      },
      {
        position: 11,
        clubUid: 4,
        clubName: 'Everton',
        played: 15,
        won: 5,
        drawn: 5,
        lost: 5,
        goalsFor: 16,
        goalsAgainst: 18,
        goalDifference: -2,
        points: 20,
        form: [],
      },
      {
        position: 12,
        clubUid: 5,
        clubName: 'Wolves',
        played: 15,
        won: 5,
        drawn: 4,
        lost: 6,
        goalsFor: 15,
        goalsAgainst: 19,
        goalDifference: -4,
        points: 19,
        form: [],
      },
      {
        position: 8,
        clubUid: 6,
        clubName: 'Brighton',
        played: 15,
        won: 7,
        drawn: 4,
        lost: 4,
        goalsFor: 21,
        goalsAgainst: 17,
        goalDifference: 4,
        points: 25,
        form: [],
      },
      {
        position: 7,
        clubUid: 7,
        clubName: 'Aston Villa',
        played: 15,
        won: 7,
        drawn: 5,
        lost: 3,
        goalsFor: 22,
        goalsAgainst: 15,
        goalDifference: 7,
        points: 26,
        form: [],
      },
      {
        position: 11,
        clubUid: 8,
        clubName: 'West Ham',
        played: 15,
        won: 5,
        drawn: 5,
        lost: 5,
        goalsFor: 17,
        goalsAgainst: 18,
        goalDifference: -1,
        points: 20,
        form: [],
      },
      {
        position: 9,
        clubUid: 9,
        clubName: 'Newcastle',
        played: 15,
        won: 6,
        drawn: 5,
        lost: 4,
        goalsFor: 20,
        goalsAgainst: 17,
        goalDifference: 3,
        points: 23,
        form: [],
      },
      {
        position: 13,
        clubUid: 10,
        clubName: 'Crystal Palace',
        played: 15,
        won: 4,
        drawn: 6,
        lost: 5,
        goalsFor: 14,
        goalsAgainst: 17,
        goalDifference: -3,
        points: 18,
        form: [],
      },
    ];

    const uninstallIdb = installInMemoryIndexedDb(snapshots);
    try {
      render(
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel
            refreshToken="r951-auto"
            initialSnapshots={snapshots}
            liveMatches={liveMatches}
            leagueStandingRows={leagueStandingRows}
            activeClubName="Arsenal"
          />
        </CurrencyProvider>,
      );

      const card = await screen.findByTestId('decision-impact-card');
      assert.ok(card);
      await waitFor(() => {
        assert.match(
          screen.getByTestId('decision-impact-overlap-note').textContent ?? '',
          /1 squad arrival within window/,
        );
      });
      const table = screen.getByTestId('decision-impact-comparison-table');
      assert.equal(table.tagName, 'TABLE');
      assert.ok(table.querySelector('caption.sr-only'));
      const colHeaders = Array.from<Element>(table.querySelectorAll('thead th[scope="col"]')).map(
        (th) => th.textContent?.trim() ?? '',
      );
      assert.equal(colHeaders[0], 'Metric');
      assert.match(colHeaders[1] ?? '', /Before · 5 League Matches/);
      assert.equal(colHeaders[2], 'DELTA');
      assert.match(colHeaders[3] ?? '', /After · 5 League Matches/);
      const rowHeaders = Array.from<Element>(table.querySelectorAll('tbody th[scope="row"]')).map(
        (th) => th.textContent?.trim() ?? '',
      );
      assert.deepEqual(rowHeaders, ['PPG', 'W-D-L', 'Goals For / Against', 'xG / xGA per match']);
      assert.match(
        screen.getByTestId('decision-impact-schedule-badge').textContent ?? '',
        /Comparable Schedule/,
      );

      // R974: Pivot selection mode uses a role="group" with two constant-label ToggleButtons
      const pivotModeGroup = screen.getByRole('group', { name: 'Pivot selection mode' });
      const autoPivotsBtn = screen.getByRole('button', { name: 'Auto Pivots' });
      const pickDateBtn = screen.getByTestId('decision-impact-pick-date-btn');
      assert.ok(pivotModeGroup.contains(autoPivotsBtn));
      assert.ok(pivotModeGroup.contains(pickDateBtn));
      assert.equal(autoPivotsBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(pickDateBtn.getAttribute('aria-pressed'), 'false');
      assert.equal(pickDateBtn.textContent?.trim(), 'Pick Match Date');

      // Toggle window to 3 matches -> caution note appears (< 5)
      fireEvent.click(screen.getByTestId('decision-impact-window-3'));
      assert.match(
        screen.getByTestId('decision-impact-before-header').textContent ?? '',
        /Before · 3 League Matches/,
      );
      assert.ok(screen.getByTestId('decision-impact-caution-note'));

      // Toggle window to 8 matches -> clamps to 5 available matches per side
      fireEvent.click(screen.getByTestId('decision-impact-window-8'));
      assert.match(
        screen.getByTestId('decision-impact-before-header').textContent ?? '',
        /Before · 5 League Matches/,
      );
      assert.equal(screen.queryByTestId('decision-impact-caution-note'), null);

      // Switch to manual date picker via Pick Match Date button -> labels stay constant
      fireEvent.click(pickDateBtn);
      assert.ok(screen.getByTestId('decision-impact-manual-select'));
      assert.equal(autoPivotsBtn.getAttribute('aria-pressed'), 'false');
      assert.equal(pickDateBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(autoPivotsBtn.textContent?.trim(), 'Auto Pivots');
      assert.equal(pickDateBtn.textContent?.trim(), 'Pick Match Date');
    } finally {
      uninstallIdb();
    }
  });

  test('R951: Single-save manual date selection renders small-sample warning badge (N < 3) and graceful -- fallbacks for missing xG/ranks', async () => {
    const singleSnapshot = [makeComponentSaveHistoryPoints()[0]];
    const liveMatches = [
      {
        id: 'm1',
        eventNumber: 1,
        date: '2026-10-01',
        competition: 'Premier League',
        opponent: 'Unmatched FC',
        venue: 'A' as const,
        result: 'L' as const,
        score: '0-1',
        formation: '4-3-3',
        xGFor: null,
        xGAgainst: null,
        possession: null,
        shotsFor: '',
        shotsAgainst: '',
        cccFor: null,
        cccAgainst: null,
        passCompletion: null,
        goalTimeline: '',
        potm: '',
        defensiveWatchpoints: '',
        tacticalAudit: '',
      },
      {
        id: 'm2',
        eventNumber: 2,
        date: '2026-10-08',
        competition: 'Premier League',
        opponent: 'Mystery Town',
        venue: 'H' as const,
        result: 'D' as const,
        score: '1-1',
        formation: '4-3-3',
        xGFor: null,
        xGAgainst: null,
        possession: null,
        shotsFor: '',
        shotsAgainst: '',
        cccFor: null,
        cccAgainst: null,
        passCompletion: null,
        goalTimeline: '',
        potm: '',
        defensiveWatchpoints: '',
        tacticalAudit: '',
      },
      {
        id: 'm3',
        eventNumber: 3,
        date: '2026-10-15',
        competition: 'Premier League',
        opponent: 'Unknown Rovers',
        venue: 'H' as const,
        result: 'W' as const,
        score: '2-0',
        formation: '4-3-3',
        xGFor: null,
        xGAgainst: null,
        possession: null,
        shotsFor: '',
        shotsAgainst: '',
        cccFor: null,
        cccAgainst: null,
        passCompletion: null,
        goalTimeline: '',
        potm: '',
        defensiveWatchpoints: '',
        tacticalAudit: '',
      },
      {
        id: 'm4',
        eventNumber: 4,
        date: '2026-10-22',
        competition: 'Premier League',
        opponent: 'Other City',
        venue: 'A' as const,
        result: 'W' as const,
        score: '3-1',
        formation: '4-3-3',
        xGFor: null,
        xGAgainst: null,
        possession: null,
        shotsFor: '',
        shotsAgainst: '',
        cccFor: null,
        cccAgainst: null,
        passCompletion: null,
        goalTimeline: '',
        potm: '',
        defensiveWatchpoints: '',
        tacticalAudit: '',
      },
    ];

    const uninstallIdb = installInMemoryIndexedDb(singleSnapshot);
    try {
      render(
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel
            refreshToken="r951-single"
            initialSnapshots={singleSnapshot}
            liveMatches={liveMatches}
            leagueStandingRows={[]}
            isFastSync={true}
          />
        </CurrencyProvider>,
      );

      const card = await screen.findByTestId('decision-impact-card');
      assert.ok(card);
      assert.match(card.textContent ?? '', /Fast Sync/);
      // No auto-detected pivots -> defaults straight to manual selector
      const manualSelect = screen.getByTestId('decision-impact-manual-select') as HTMLSelectElement;
      fireEvent.change(manualSelect, { target: { value: 'manual-match-m3' } });

      await waitFor(() => {
        assert.match(
          screen.getByTestId('decision-impact-small-sample-badge').textContent ?? '',
          /Small Sample \(2 matches\)/,
        );
      });
      assert.ok(screen.getByTestId('decision-impact-caution-note'));
      const xgRow = Array.from<Element>(
        screen.getByTestId('decision-impact-comparison-table').querySelectorAll('tbody tr'),
      ).find(
        (tr) => tr.querySelector('th[scope="row"]')?.textContent?.trim() === 'xG / xGA per match',
      );
      assert.ok(xgRow, 'Expected xG / xGA per match table row');
      const xgCells = Array.from<Element>(xgRow.querySelectorAll('td')).map(
        (td) => td.textContent?.trim() ?? '',
      );
      assert.match(xgCells[0] ?? '', /-- \/ --/);
      assert.match(xgCells[1] ?? '', /--/);
      assert.match(
        screen.getByTestId('decision-impact-schedule-badge').textContent ?? '',
        /Rank Unavailable/,
      );
    } finally {
      uninstallIdb();
    }
  });

  test('R959: injectLazyModuleFault catches SaveSnapshotDiffPanel:SaveSnapshotAiBriefingBody in LazyBoundary and recovers via Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    const snapshots = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb(snapshots);

    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'SaveSnapshotDiffPanel:SaveSnapshotAiBriefingBody',
        error: new Error('Simulated SaveSnapshotAiBriefingBody chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      render(
        <CurrencyProvider currencySymbol="£">
          <SaveSnapshotDiffPanel refreshToken="r959-ai-briefing" initialSnapshots={snapshots} />
        </CurrencyProvider>,
      );

      const generateBtn = await screen.findByRole(
        'button',
        { name: /Generate AI Briefing/i },
        { timeout: 5000 },
      );
      fireEvent.click(generateBtn);

      await screen.findByText(
        /AI Journey Briefing encountered an unexpected data issue/i,
        undefined,
        { timeout: 5000 },
      );

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(
            screen.queryByText(/AI Journey Briefing encountered an unexpected data issue/i),
            null,
          );
          assert.ok(screen.getByText(/Strong promotion push/));
        },
        { timeout: 5000 },
      );
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('R972: Journey Briefing registers a 70,000ms deep timeout, stays active past 55,000ms, and maps expiry to retryable timeout error', async (t) => {
    const snapshots = makeComponentSaveHistoryPoints();
    restoreIdb = installInMemoryIndexedDb(snapshots);

    let capturedSignal: AbortSignal | undefined;
    harness.fetchStub.reset();
    harness.fetchStub.setHandler((url, init) => {
      if (!url.includes('/api/fm27/journey-report')) return undefined;
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    });

    const { unmount } = render(
      <CurrencyProvider currencySymbol="£">
        <SaveSnapshotDiffPanel refreshToken="r972-deep-timeout" initialSnapshots={snapshots} />
      </CurrencyProvider>,
    );

    const generateBtn = await screen.findByRole(
      'button',
      { name: /Generate AI Briefing/i },
      { timeout: 5000 },
    );

    t.mock.timers.enable({ apis: ['setTimeout'] });
    fireEvent.click(generateBtn);
    await act(async () => {
      await harness.flushMicrotasks(10);
    });
    assert.ok(capturedSignal, 'Expected /api/fm27/journey-report fetch to start');
    assert.equal(capturedSignal.aborted, false);

    // Must remain active past the 55,000ms default timeout (server deep deadline is 60,000ms)
    await act(async () => {
      t.mock.timers.tick(55_000 + 5_000);
      await harness.flushMicrotasks(10);
    });
    assert.equal(
      capturedSignal.aborted,
      false,
      'Journey Briefing must not abort at 55s or 60s before the 70s deep client timeout',
    );

    // At 70,000ms total elapsed, client timeout aborts and surfaces retryable timeout error
    await act(async () => {
      t.mock.timers.tick(10_000);
      await harness.flushMicrotasks(15);
    });
    assert.equal(capturedSignal.aborted, true);
    assert.match(document.body.textContent ?? '', /timed out|timeout|try again/i);

    unmount();
  });

  test('R979: short detail lists render in natural flow without VList clipping and KPI strip uses single-column mobile grid with break-words', async () => {
    const [olderBase, newerBase] = makeComponentSaveHistoryPoints();
    const older: SaveHistoryPoint = {
      ...olderBase,
      cacheKey: 'r979-short-older',
      inGameDate: '01/08/2026',
      wagePayrollWeekly: 120_000,
      wageBudgetWeekly: 150_000,
      players: [
        {
          uid: 1,
          name: 'Bukayo Saka',
          position: 'AM (R)',
          age: 24,
          ability: 4.0,
          potential: 4.5,
          marketValue: 110_000_000,
          wagePw: 180_000,
          expires: '30/06/2027',
          minutes: 90,
          goals: 0,
          assists: 0,
          rating: 7.0,
        },
        {
          uid: 2,
          name: 'Martin Odegaard',
          position: 'AM (C)',
          age: 27,
          ability: 4.5,
          potential: 4.5,
          marketValue: 95_000_000,
          wagePw: 200_000,
          expires: '30/06/2028',
          minutes: 90,
          goals: 0,
          assists: 0,
          rating: 7.4,
        },
      ],
    };
    const newer: SaveHistoryPoint = {
      ...newerBase,
      cacheKey: 'r979-short-newer',
      inGameDate: '01/11/2026',
      wagePayrollWeekly: 135_000,
      wageBudgetWeekly: 150_000,
      players: [
        {
          uid: 1,
          name: 'Bukayo Saka',
          position: 'AM (R)',
          age: 24,
          ability: 4.5,
          potential: 4.5,
          marketValue: 120_000_000,
          wagePw: 225_000,
          expires: '30/06/2030',
          minutes: 630,
          goals: 5,
          assists: 3,
          rating: 7.8,
        },
        {
          uid: 3,
          name: 'Ethan Nwaneri',
          position: 'AM (C)',
          age: 19,
          ability: 3.5,
          potential: 4.5,
          marketValue: 45_000_000,
          wagePw: 45_000,
          expires: '30/06/2030',
          minutes: 180,
          goals: 1,
          assists: 1,
          rating: 7.2,
        },
      ],
      formerPlayers: [
        {
          uid: 2,
          status: 'at_new_club',
          name: 'Martin Odegaard',
          position: 'AM (C)',
          age: 27,
          currentClub: 'Real Madrid',
          onLoan: false,
          isFreeAgent: false,
          ability: 4.5,
          marketValue: 90_000_000,
          marketValueState: 'ok',
          wagePw: 250_000,
        },
      ],
    };

    restoreIdb = installInMemoryIndexedDb([newer, older]);

    const { unmount } = render(
      <CurrencyProvider currencySymbol="£">
        <SaveSnapshotDiffPanel
          refreshToken="r979-short-lists"
          initialSnapshots={[newer, older]}
          initialTab="contracts"
        />
      </CurrencyProvider>,
    );

    // KPI delta strip uses single-column mobile grid and break-words instead of truncate
    const kpiStrip = await screen.findByTestId('snapshot-diff-kpi-strip');
    const kpiTokens = kpiStrip.className.split(/\s+/);
    assert.ok(kpiTokens.includes('grid-cols-1'));
    assert.ok(kpiTokens.includes('sm:grid-cols-2'));
    assert.ok(kpiTokens.includes('lg:grid-cols-4'));
    assert.equal(
      kpiStrip.querySelectorAll('.truncate').length,
      0,
      'KPI strip must not apply truncate on values or wage bill metadata',
    );
    assert.ok(kpiStrip.querySelectorAll('.break-words').length >= 4);

    // Short Contracts list (1 item <= 15) renders in flow layout with no VList fixed height
    const flowList = await screen.findByTestId('snapshot-diff-flow-list');
    assert.equal(screen.queryByTestId('snapshot-diff-virtual-list'), null);
    assert.equal(flowList.getAttribute('aria-label'), 'Contract changes list');
    assert.equal(flowList.getAttribute('style'), null);
    assert.match(flowList.textContent ?? '', /Bukayo Saka/);

    // Switching across short tabs (Stats, Risers, Arrivals, Former Players) stays in flow layout
    fireEvent.click(screen.getByRole('button', { name: /Match Stat Deltas/i }));
    assert.equal(
      screen.getByTestId('snapshot-diff-flow-list').getAttribute('aria-label'),
      'Match-stat changes list',
    );
    fireEvent.click(screen.getByRole('button', { name: /Star Risers/i }));
    assert.equal(
      screen.getByTestId('snapshot-diff-flow-list').getAttribute('aria-label'),
      'Star-rating risers list',
    );
    fireEvent.click(screen.getByRole('button', { name: /Arrivals/i }));
    assert.equal(
      screen.getByTestId('snapshot-diff-flow-list').getAttribute('aria-label'),
      'New arrivals list',
    );
    fireEvent.click(screen.getByRole('button', { name: /Former Players/i }));
    assert.equal(
      screen.getByTestId('snapshot-diff-flow-list').getAttribute('aria-label'),
      'Former players list',
    );

    unmount();
  });
});
