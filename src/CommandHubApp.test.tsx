/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R590 dedicated runtime recovery, conflict, and persistence tests for CommandHubApp:
 * - Persistence failure handling (`onPersistFailed`, `storage-warning-banner`, dismiss)
 * - Cross-tab external sync (`onExternalSync`) and external clear (`onExternalClear`)
 * - Cross-tab conflict banner (`onConflict`, `Load Latest`, `Keep Local`)
 * - Manual Demo Mode exit (`handleExitDemoMode`: restored-save, clean-reset, stale cancellation)
 * - Clear-all workflow (`useClearAllData` `onCleared` via ClearSavedDataModal)
 * - Backup import error handling (`onImportFailed`, `onImport` `!result.persisted`) and multi-save Journey rebuild
 * - Partial FM save recovery banner actions (`onRestorePartialRecovery`, `handleRetryPartialRecovery`, `confirmPartialRecovery`)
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
  within,
  type ComponentTestHarness,
} from './test/domTestHarness';
import { yieldToEventLoop } from './testUtils/asyncSync';
import {
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  type FmHubPersistedState,
} from './services/fmStorage';
import { buildFmStateBackupJson } from './services/fmBackup';
import { resetCrossTabSyncForTests } from './services/crossTabSync';
import type { SaveHistoryPoint } from './services/saveCache';
import type { DecodedFmSavePayload } from './utils/fmSaveHydrator';
import type { PlayerRecord } from './types/fm27';
import type { RecruitmentTarget } from './types/fmSave';
import { resetActivationFunnelStateForTests } from './utils/activationFunnel';
import { subscribeFeedback, type FeedbackMessage } from './utils/feedbackBus';
import { initTelemetry, resetTelemetryStateForTests } from './utils/telemetry';
import { resetUsageSignalStateForTests } from './utils/usageSignals';
import { injectLazyModuleFault, resetLazyModuleFaults } from './utils/lazyModuleCache';

const ROOT = process.cwd();
const readRepoFile = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function makePlayer(id: string, name: string, position = 'ST (C)'): PlayerRecord {
  return {
    id,
    name,
    position,
    age: 23,
    nationality: 'Belgium',
    wage: '£4,500 p/w',
    wageNum: 4500,
    value: '£1.2M',
    caStars: 3.5,
    paStars: 4.0,
    morale: 'Superb',
    condition: 96,
    sharpness: 92,
    appearances: 12,
    goals: 7,
    assists: 3,
    avgRating: 7.25,
    contractExpiry: '30/06/2029',
    attributes: {
      pace: 15,
      acceleration: 15,
      finishing: 14,
      passing: 13,
    },
  } as unknown as PlayerRecord;
}

function makePersistedState(
  clubName: string,
  options: {
    syncRevision?: number;
    saveDate?: string;
    lastSyncedAt?: string;
    players?: PlayerRecord[];
    matches?: FmHubPersistedState['matches'];
  } = {},
): FmHubPersistedState {
  return {
    version: 3,
    lastSyncedAt: options.lastSyncedAt ?? '2027-09-18T10:00:00.000Z',
    syncRevision: options.syncRevision ?? 1,
    clubName,
    saveDate: options.saveDate ?? '18/09/2027',
    nextFixture: 'vs Lokeren (H)',
    leagueStandingSub: '2nd · 19 pts',
    wageSpend: '£42k/wk',
    balance: '£1.4M',
    players: options.players ?? [makePlayer('p-1', `${clubName} Striker`, 'ST (C)')],
    matches: options.matches ?? [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    customSlotsByShape: {},
  };
}

function seedStoredCampaign(storage: Storage, state: FmHubPersistedState): string {
  const serialized = JSON.stringify(state);
  storage.setItem(FM27_STORAGE_KEY, serialized);
  storage.setItem(
    FM27_STORAGE_META_KEY,
    JSON.stringify({
      syncRevision: state.syncRevision ?? 1,
      lastSyncedAt: state.lastSyncedAt,
      payloadLength: serialized.length,
    }),
  );
  return serialized;
}

function dispatchExternalStorageEvent(
  win: Window & typeof globalThis,
  key: string,
  newValue: string | null,
): void {
  const event = new win.Event('storage') as StorageEvent;
  Object.defineProperty(event, 'key', { value: key, configurable: true });
  Object.defineProperty(event, 'newValue', { value: newValue, configurable: true });
  act(() => {
    win.dispatchEvent(event);
  });
}

function makeSquadCsvFile(
  win: Window & typeof globalThis,
  clubFileName: string,
  playerName: string,
) {
  return new win.File(
    [
      'Name,Position,Age,Pac,Acc,Pas,Fin,Wage\n' +
        `${playerName},ST (C),22,15,15,13,14,£4,500 p/w\n` +
        'Lukas De Vries,D (C),24,13,12,12,8,£5,000 p/w\n' +
        'Noah Janssens,DM / M (C),21,14,14,15,10,£3,800 p/w\n',
    ],
    clubFileName,
    { type: 'text/csv' },
  );
}

function withThrowingLocalStorageSetItem(
  win: Window & typeof globalThis,
  shouldThrow: (key: string) => boolean,
): () => void {
  const realStorage = win.localStorage;
  const origDescriptor = Object.getOwnPropertyDescriptor(win, 'localStorage');
  const throwingStorage: Storage = {
    get length() {
      return realStorage.length;
    },
    clear: () => realStorage.clear(),
    getItem: (key: string) => realStorage.getItem(key),
    key: (index: number) => realStorage.key(index),
    removeItem: (key: string) => realStorage.removeItem(key),
    setItem: (key: string, value: string) => {
      if (shouldThrow(key)) {
        throw new win.DOMException('Quota exceeded', 'QuotaExceededError');
      }
      realStorage.setItem(key, value);
    },
  };
  Object.defineProperty(win, 'localStorage', {
    value: throwingStorage,
    configurable: true,
    writable: true,
  });
  return () => {
    if (origDescriptor) {
      Object.defineProperty(win, 'localStorage', origDescriptor);
    } else {
      Object.defineProperty(win, 'localStorage', {
        value: realStorage,
        configurable: true,
        writable: true,
      });
    }
  };
}

function installInMemoryIndexedDb(win: Window & typeof globalThis): () => void {
  const storesByDb = new Map<string, Map<string, Map<string, unknown>>>();
  const getDbStores = (dbName: string) => {
    let db = storesByDb.get(dbName);
    if (!db) {
      db = new Map<string, Map<string, unknown>>();
      storesByDb.set(dbName, db);
    }
    return db;
  };
  const getStore = (dbName: string, storeName: string) => {
    const db = getDbStores(dbName);
    let store = db.get(storeName);
    if (!store) {
      store = new Map<string, unknown>();
      db.set(storeName, store);
    }
    return store;
  };

  const mockIndexedDb = {
    open: (dbName: string) => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: {
            contains: () => true,
          },
          createObjectStore: (storeName: string) => {
            getStore(dbName, storeName);
            return {};
          },
          close: () => {},
          transaction: () => {
            const tx: Record<string, unknown> = {};
            let scheduled = false;
            const scheduleComplete = () => {
              if (scheduled) return;
              scheduled = true;
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
              });
            };
            tx.objectStore = (storeName: string) => {
              const target = getStore(dbName, storeName);
              return {
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = target.get(key);
                    if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                  });
                  return getReq;
                },
                getAll: () => {
                  const allReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    allReq.result = Array.from(target.values());
                    if (typeof allReq.onsuccess === 'function') (allReq.onsuccess as () => void)();
                  });
                  return allReq;
                },
                put: (val: unknown, key?: string) => {
                  const effectiveKey =
                    key ??
                    (val && typeof val === 'object' && 'cacheKey' in val
                      ? String((val as { cacheKey: unknown }).cacheKey)
                      : String(target.size + 1));
                  target.set(effectiveKey, val);
                  scheduleComplete();
                },
                delete: (key: string) => {
                  target.delete(key);
                  scheduleComplete();
                },
                clear: () => {
                  target.clear();
                  scheduleComplete();
                },
              };
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const origWinDesc = Object.getOwnPropertyDescriptor(win, 'indexedDB');
  const origGlobalDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(win, 'indexedDB', {
    value: mockIndexedDb,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    value: mockIndexedDb,
    configurable: true,
    writable: true,
  });

  return () => {
    if (origWinDesc) {
      Object.defineProperty(win, 'indexedDB', origWinDesc);
    } else {
      delete (win as unknown as { indexedDB?: unknown }).indexedDB;
    }
    if (origGlobalDesc) {
      Object.defineProperty(globalThis, 'indexedDB', origGlobalDesc);
    } else {
      delete (globalThis as unknown as { indexedDB?: unknown }).indexedDB;
    }
  };
}

function makeDecodedPayload(
  clubName: string,
  options: { checkpointStage?: string; gameDateDmy?: string } = {},
): DecodedFmSavePayload {
  return {
    meta: {
      game: 'FM27',
      build: '27.2.1',
      saveName: `${clubName}.fm`,
      clubName,
      fmsaveVersion: '0.20.0',
      knownBuild: true,
      gameDateIso: '2027-10-12',
      gameDateDmy: options.gameDateDmy ?? '12/10/2027',
      managerName: 'Coach Test',
      divisionName: 'Challenger Pro League',
      leaguePosition: 3,
      played: 10,
      won: 6,
      drawn: 2,
      lost: 2,
      points: 20,
      goalsFor: 18,
      goalsAgainst: 10,
    },
    ...(options.checkpointStage ? { checkpointStage: options.checkpointStage } : {}),
    players: [
      {
        uid: 1001,
        name: `${clubName} Star`,
        position: 'ST (C)',
        age: 22,
        nationality: 'Belgium',
        wagePerWeekEur: 4500,
        attributes: {
          pace: 15,
          acceleration: 15,
          finishing: 14,
          passing: 13,
        },
      },
    ],
    staff: [],
    playedMatches: [],
    upcomingFixtures: [],
    tactics: [],
    activeInjuries: [],
    mentoring: [],
  } as unknown as DecodedFmSavePayload;
}

function makeHistoryPoint(
  cacheKey: string,
  clubName: string,
  inGameDate: string,
  capturedAt: string,
  points: number,
  played: number,
): SaveHistoryPoint {
  return {
    cacheKey,
    saveName: `${clubName}.fm`,
    inGameDate,
    seasonLabel: '2027/28',
    clubName,
    capturedAt,
    balance: '£1.5M',
    balanceNum: 1_500_000,
    wagePayrollWeekly: 42_000,
    wageBudgetWeekly: 55_000,
    leaguePosition: played > 5 ? 1 : 4,
    played,
    won: Math.floor(points / 3),
    drawn: points % 3,
    lost: Math.max(0, played - Math.floor(points / 3) - (points % 3)),
    points,
    goalsFor: played * 2,
    goalsAgainst: played,
    xgFor: played * 1.8,
    xgAgainst: played * 0.9,
    players: [],
  };
}

describe('R590 CommandHubApp recovery, conflict, and persistence tests', () => {
  let harness: ComponentTestHarness;
  let feedbackEvents: FeedbackMessage[];
  let unsubscribeFeedback: () => void;

  beforeEach(() => {
    resetCrossTabSyncForTests('tab-command-hub-r590');
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness = createComponentTestHarness();
    harness.fetchStub.respondJson('/api/fm27/decode-status', { serverDecodeAvailable: true });
    harness.fetchStub.respondJson('/api/fm27/journey-report', { summary: '' });
    feedbackEvents = [];
    unsubscribeFeedback = subscribeFeedback((msg) => {
      feedbackEvents.push(msg);
    });
  });

  afterEach(() => {
    unsubscribeFeedback();
    harness.cleanup();
    resetCrossTabSyncForTests();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
  });

  test('persistence failure opens storage warning banner, emits error feedback, and dismisses cleanly', async () => {
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Storage Test FC', { syncRevision: 1 }),
    );
    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    await waitFor(
      () => {
        assert.ok(screen.getAllByText('Storage Test FC').length >= 1);
      },
      { timeout: 5000 },
    );

    // Wait for cold-start hydration microtasks to settle so autosave gate is open
    await harness.flushMicrotasks(6);

    const restoreStorage = withThrowingLocalStorageSetItem(
      harness.window,
      (key) => key === FM27_STORAGE_KEY,
    );

    try {
      const quickInput = harness.document.getElementById(
        'header-quick-fm-upload',
      ) as HTMLInputElement | null;
      assert.ok(quickInput, 'Expected #header-quick-fm-upload input');
      const csv = makeSquadCsvFile(harness.window, 'storage-fail.csv', 'Quota Striker');
      fireEvent.change(quickInput, { target: { files: [csv] } });

      await waitFor(
        () => {
          assert.ok(screen.getByTestId('storage-warning-banner'));
          assert.ok(
            feedbackEvents.some(
              (m) => m.tone === 'error' && /could not write to browser storage/i.test(m.text),
            ),
            'Expected persistence failure error feedback',
          );
        },
        { timeout: 5000 },
      );

      const dismissBtn = screen.getByRole('button', { name: 'Dismiss warning banner' });
      fireEvent.click(dismissBtn);

      await waitFor(
        () => {
          assert.equal(Boolean(screen.queryByTestId('storage-warning-banner')), false);
        },
        { timeout: 3000 },
      );
    } finally {
      restoreStorage();
      view.unmount();
    }
  });

  test('cross-tab external sync rehydrates newer campaign and external clear resets workspace', async () => {
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Club Alpha', { syncRevision: 1 }),
    );
    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Club Alpha').length >= 1);
        },
        { timeout: 5000 },
      );
      await act(async () => {
        await harness.flushMicrotasks(10);
        await yieldToEventLoop();
      });

      // 1. External sync from another tab
      const newerState = makePersistedState('Club Beta', {
        syncRevision: 2,
        lastSyncedAt: '2027-09-19T12:00:00.000Z',
        saveDate: '19/09/2027',
      });
      const serializedNewer = seedStoredCampaign(harness.window.localStorage, newerState);
      dispatchExternalStorageEvent(harness.window, FM27_STORAGE_KEY, serializedNewer);

      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Club Beta').length >= 1);
          assert.ok(
            feedbackEvents.some(
              (m) => m.tone === 'info' && m.text === 'Campaign updated from another tab.',
            ),
            'Expected external sync toast',
          );
        },
        { timeout: 5000 },
      );

      // 2. External clear from another tab
      harness.window.localStorage.removeItem(FM27_STORAGE_KEY);
      harness.window.localStorage.removeItem(FM27_STORAGE_META_KEY);
      dispatchExternalStorageEvent(harness.window, FM27_STORAGE_KEY, null);

      await waitFor(
        () => {
          assert.equal(screen.queryAllByText('Club Beta').length, 0);
          assert.ok(
            feedbackEvents.some(
              (m) => m.tone === 'info' && m.text === 'Saved data was cleared in another tab.',
            ),
            'Expected external clear toast',
          );
        },
        { timeout: 5000 },
      );
    } finally {
      view.unmount();
    }
  });

  test('cross-tab conflict banner resolves via Load Latest and Keep Local', async () => {
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Local Baseline FC', { syncRevision: 1 }),
    );
    // Under heavy CI / parallel V8 coverage CPU load, React commit + waitFor polling
    // can exceed the 180ms autosave debounce and clear `hasUnsavedEditsRef` before
    // the test dispatches the competing cross-tab storage event. Stretch only the
    // 180ms autosave debounce timer during this test so the dirty-tab conflict
    // window is deterministic without altering production timing or assertions.
    const originalSetTimeout = harness.window.setTimeout.bind(harness.window);
    harness.window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      originalSetTimeout(
        handler,
        timeout === 180 ? 60_000 : timeout,
        ...args,
      )) as typeof harness.window.setTimeout;

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Local Baseline FC').length >= 1);
        },
        { timeout: 5000 },
      );
      await act(async () => {
        await harness.flushMicrotasks(10);
        await yieldToEventLoop();
      });

      const quickInput = harness.document.getElementById(
        'header-quick-fm-upload',
      ) as HTMLInputElement | null;
      assert.ok(quickInput);

      // Trigger a local unsaved edit (180ms autosave debounce keeps tab dirty immediately)
      fireEvent.change(quickInput, {
        target: {
          files: [makeSquadCsvFile(harness.window, 'local-edit-1.csv', 'Local Edit Striker')],
        },
      });
      await waitFor(
        () => {
          assert.ok(
            screen.getByText('Squad (3)'),
            'Expected Squad View import to update squad count to 3',
          );
        },
        { timeout: 5000 },
      );

      // Simulate another tab saving revision 2 while this tab has unsaved edits
      const remoteV2 = makePersistedState('Remote Tab FC', {
        syncRevision: 2,
        lastSyncedAt: '2027-09-20T10:00:00.000Z',
        saveDate: '20/09/2027',
      });
      const serializedV2 = seedStoredCampaign(harness.window.localStorage, remoteV2);
      dispatchExternalStorageEvent(harness.window, FM27_STORAGE_KEY, serializedV2);

      await waitFor(
        () => {
          assert.ok(screen.getByTestId('cross-tab-conflict-banner'));
        },
        { timeout: 5000 },
      );

      // Action 1: Load Latest
      fireEvent.click(screen.getByText('Load Latest'));

      await waitFor(
        () => {
          assert.equal(Boolean(screen.queryByTestId('cross-tab-conflict-banner')), false);
          assert.ok(screen.getAllByText('Remote Tab FC').length >= 1);
          assert.ok(screen.getByText('Squad (1)'));
          assert.ok(
            feedbackEvents.some(
              (m) => m.tone === 'info' && m.text === 'Loaded latest changes from your other tab.',
            ),
            'Expected Load Latest toast',
          );
        },
        { timeout: 5000 },
      );

      // Action 2: Trigger another conflict and choose Keep Local
      fireEvent.change(quickInput, {
        target: {
          files: [makeSquadCsvFile(harness.window, 'local-edit-2.csv', 'Keep Local Striker')],
        },
      });
      await waitFor(
        () => {
          assert.ok(screen.getByText('Squad (3)'));
        },
        { timeout: 5000 },
      );

      const remoteV3 = makePersistedState('Remote V3 FC', {
        syncRevision: 3,
        lastSyncedAt: '2027-09-21T10:00:00.000Z',
        saveDate: '21/09/2027',
      });
      const serializedV3 = seedStoredCampaign(harness.window.localStorage, remoteV3);
      dispatchExternalStorageEvent(harness.window, FM27_STORAGE_KEY, serializedV3);

      await waitFor(
        () => {
          assert.ok(screen.getByTestId('cross-tab-conflict-banner'));
        },
        { timeout: 5000 },
      );

      fireEvent.click(screen.getByText('Keep Local'));

      await waitFor(
        () => {
          assert.equal(Boolean(screen.queryByTestId('cross-tab-conflict-banner')), false);
          assert.ok(
            feedbackEvents.some((m) => m.text === 'Kept local edits as the latest saved version.'),
            'Expected Keep Local toast',
          );
        },
        { timeout: 5000 },
      );

      const persistedRaw = harness.window.localStorage.getItem(FM27_STORAGE_KEY);
      assert.ok(persistedRaw);
      const persisted = JSON.parse(persistedRaw) as FmHubPersistedState;
      assert.ok((persisted.syncRevision ?? 0) > 3, 'Keep Local must advance syncRevision above 3');
      assert.ok(
        persisted.players.some((p) => p.name === 'Keep Local Striker') ||
          persisted.players.length >= 3,
        `Keep Local must persist local edits to storage; players=${JSON.stringify(persisted.players.map((p) => p.name))}`,
      );
    } finally {
      harness.window.setTimeout = originalSetTimeout;
      view.unmount();
    }
  });

  test('manual Demo Mode exit restores saved campaign, resets clean workspace, and cancels stale async exits', async () => {
    const sampleClubJson = JSON.parse(readRepoFile('public/sample-club-fixture.json')) as Record<
      string,
      unknown
    >;
    harness.fetchStub.respondJson('/sample-club-fixture.json', sampleClubJson, { status: 200 });
    const { CommandHubApp } = await import('./CommandHubApp');

    // Case 1: Saved campaign exists -> Exit Demo restores it
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Saved Before Demo FC', { syncRevision: 2 }),
    );
    const restoredMount = render(
      <CommandHubApp shareEntryIntent={{ mode: 'club', action: 'try_sample_club' }} />,
    );
    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByRole('button', { name: 'Exit Demo' }).length >= 1);
        },
        { timeout: 5000 },
      );

      fireEvent.click(screen.getAllByRole('button', { name: 'Exit Demo' })[0]!);

      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Saved Before Demo FC').length >= 1);
          assert.ok(
            feedbackEvents.some(
              (m) => m.text === 'Exited Demo Mode — restored your saved campaign.',
            ),
          );
        },
        { timeout: 5000 },
      );
    } finally {
      restoredMount.unmount();
    }

    // Case 2: Empty storage -> Exit Demo resets to clean state
    harness.window.localStorage.clear();
    feedbackEvents.length = 0;
    const cleanMount = render(
      <CommandHubApp shareEntryIntent={{ mode: 'club', action: 'try_sample_club' }} />,
    );
    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByRole('button', { name: 'Exit Demo' }).length >= 1);
        },
        { timeout: 5000 },
      );

      fireEvent.click(screen.getAllByRole('button', { name: 'Exit Demo' })[0]!);

      await waitFor(
        () => {
          assert.ok(
            feedbackEvents.some(
              (m) => m.text === 'Exited Demo Mode — workspace reset to clean state.',
            ),
          );
        },
        { timeout: 5000 },
      );
    } finally {
      cleanMount.unmount();
    }

    // Case 3: Stale async exit cancellation when re-entering Demo Mode supersedes pending manual exit
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Saved Stale FC', { syncRevision: 2 }),
    );
    feedbackEvents.length = 0;

    // Defer IndexedDB open so loadLatestFromStorage remains in flight while a new sample club load starts
    const pendingIdbResolvers: Array<() => void> = [];
    const origIndexedDbDescriptor = Object.getOwnPropertyDescriptor(harness.window, 'indexedDB');
    let deferIdb = false;
    Object.defineProperty(harness.window, 'indexedDB', {
      configurable: true,
      writable: true,
      value: {
        open: () => {
          const req: {
            error: Error | null;
            onerror: (() => void) | null;
            onsuccess: (() => void) | null;
            onupgradeneeded: (() => void) | null;
          } = {
            error: new Error('deferred test idb'),
            onerror: null,
            onsuccess: null,
            onupgradeneeded: null,
          };
          const fail = () => req.onerror?.();
          if (deferIdb) {
            pendingIdbResolvers.push(fail);
          } else {
            queueMicrotask(fail);
          }
          return req;
        },
      },
    });

    const staleMount = render(
      <CommandHubApp shareEntryIntent={{ mode: 'club', action: 'try_sample_club' }} />,
    );
    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByRole('button', { name: 'Exit Demo' }).length >= 1);
        },
        { timeout: 5000 },
      );

      deferIdb = true;
      fireEvent.click(screen.getAllByRole('button', { name: 'Exit Demo' })[0]!);

      // While Exit Demo's loadLatestFromStorage is suspended on IndexedDB, click Try Sample Club to supersede it
      const trySampleBtn = await waitFor(
        () => screen.getAllByRole('button', { name: /Try Sample Club/i })[0]!,
        { timeout: 5000 },
      );
      fireEvent.click(trySampleBtn);

      await waitFor(
        () => {
          assert.ok(screen.getAllByRole('button', { name: 'Exit Demo' }).length >= 1);
        },
        { timeout: 5000 },
      );

      // Now settle the stale IndexedDB request — its exitId is outdated so no Exit Demo toast fires
      act(() => {
        while (pendingIdbResolvers.length > 0) {
          pendingIdbResolvers.shift()?.();
        }
      });
      await harness.flushMicrotasks(6);

      assert.equal(
        feedbackEvents.some((m) => m.text.startsWith('Exited Demo Mode —')),
        false,
        'Stale async Demo Mode exit toast must be cancelled when superseded',
      );
    } finally {
      staleMount.unmount();
      if (origIndexedDbDescriptor) {
        Object.defineProperty(harness.window, 'indexedDB', origIndexedDbDescriptor);
      } else {
        delete (harness.window as unknown as { indexedDB?: unknown }).indexedDB;
      }
    }
  });

  test('clear-all workflow clears persisted storage, resets workspace, and records telemetry', async () => {
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Clear Target FC', { syncRevision: 4 }),
    );
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r590_clear_all_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Clear Target FC').length >= 1);
        },
        { timeout: 5000 },
      );

      fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
      const clearMenuBtn = await waitFor(
        () => screen.getByRole('menuitem', { name: /Clear Saved Data/i }),
        { timeout: 3000 },
      );
      fireEvent.click(clearMenuBtn);

      const dialog = await waitFor(() => screen.getByRole('dialog'), { timeout: 5000 });
      const confirmBtn = within(dialog).getByRole('button', { name: 'Clear Saved Data' });
      fireEvent.click(confirmBtn);

      await waitFor(
        () => {
          assert.equal(harness.window.localStorage.getItem(FM27_STORAGE_KEY), null);
          assert.equal(screen.queryAllByText('Clear Target FC').length, 0);
          assert.ok(
            captured.some((e) => e.event === 'all_data_cleared'),
            'Expected all_data_cleared telemetry event',
          );
        },
        { timeout: 5000 },
      );
    } finally {
      view.unmount();
    }
  });

  test('backup import handles invalid JSON, storage write errors, and multi-save Journey rebuild', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r590_backup_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await act(async () => {
        await harness.flushMicrotasks(10);
        await yieldToEventLoop();
      });
      const backupInput = harness.document.getElementById(
        'header-backup-restore-upload',
      ) as HTMLInputElement | null;
      assert.ok(backupInput, 'Expected #header-backup-restore-upload input');

      // 1. Invalid JSON triggers onImportFailed without opening storage warning banner
      const badFile = new harness.window.File(['{not valid json'], 'broken-backup.json', {
        type: 'application/json',
      });
      fireEvent.change(backupInput, { target: { files: [badFile] } });
      await waitFor(
        () => {
          assert.ok(
            feedbackEvents.some((m) => m.tone === 'error'),
            'Expected error feedback for invalid backup JSON',
          );
        },
        { timeout: 5000 },
      );
      await act(async () => {
        await harness.flushMicrotasks(10);
        await yieldToEventLoop();
      });
      assert.equal(Boolean(screen.queryByTestId('storage-warning-banner')), false);

      // 2. Storage write failure during commit opens storage-warning-banner
      const trackedTarget: RecruitmentTarget = {
        uid: 8801,
        name: 'Joren Peeters',
        age: 21,
        nationality: 'Belgium',
        primaryPosition: 'AMR',
        isFreeAgent: false,
        contractExpiryMonths: 12,
        demandedWageEur: 3200,
        attributes: { pace: 15, acceleration: 15 },
      };
      const multiSaveBackupJson = buildFmStateBackupJson(
        makePersistedState('Journey Backup FC', {
          syncRevision: 5,
          saveDate: '01/11/2027',
          players: [
            makePlayer('jb-1', 'Milan De Vos', 'ST (C)'),
            makePlayer('jb-2', 'Sander Claes', 'M (C)'),
          ],
        }),
        {
          trackedScoutTargets: [trackedTarget],
          saveHistory: [
            makeHistoryPoint(
              'hist-1',
              'Journey Backup FC',
              '01/09/2027',
              '2027-09-01T10:00:00.000Z',
              10,
              5,
            ),
            makeHistoryPoint(
              'hist-2',
              'Journey Backup FC',
              '01/11/2027',
              '2027-11-01T10:00:00.000Z',
              25,
              10,
            ),
          ],
        },
      );

      const restoreStorage = withThrowingLocalStorageSetItem(
        harness.window,
        (key) => key === FM27_STORAGE_KEY,
      );

      const failBackupFile = new harness.window.File(
        [multiSaveBackupJson],
        'fm27-backup-fail.json',
        { type: 'application/json' },
      );
      feedbackEvents.length = 0;

      try {
        fireEvent.change(backupInput, { target: { files: [failBackupFile] } });
        await waitFor(
          () => {
            assert.ok(screen.queryByTestId('storage-warning-banner'));
            assert.ok(
              feedbackEvents.some((m) => m.tone === 'error'),
              'Expected storage failure error toast on backup commit failure',
            );
          },
          { timeout: 5000 },
        );
        await act(async () => {
          await harness.flushMicrotasks(10);
          await yieldToEventLoop();
        });
      } finally {
        restoreStorage();
      }

      // 3. Valid multi-save backup on a clean mount with in-memory IndexedDB restores campaign and rebuilds Journey report
      view.unmount();
      feedbackEvents.length = 0;
      const restoreIndexedDb = installInMemoryIndexedDb(harness.window);
      const validView = render(<CommandHubApp />);
      try {
        await act(async () => {
          await harness.flushMicrotasks(10);
          await yieldToEventLoop();
        });
        const validBackupInput = harness.document.getElementById(
          'header-backup-restore-upload',
        ) as HTMLInputElement | null;
        assert.ok(validBackupInput, 'Expected #header-backup-restore-upload input');

        const validBackupFile = new harness.window.File(
          [multiSaveBackupJson],
          'fm27-backup-ok.json',
          { type: 'application/json' },
        );
        fireEvent.change(validBackupInput, { target: { files: [validBackupFile] } });
        await waitFor(
          () => {
            assert.ok(screen.queryAllByText('Journey Backup FC').length >= 1);
            assert.equal(Boolean(screen.queryByTestId('storage-warning-banner')), false);
            assert.ok(
              feedbackEvents.some((m) => m.text === 'Restored campaign snapshot (2 players)'),
              'Expected restored campaign snapshot toast',
            );
            assert.ok(
              captured.some((e) => e.event === 'campaign_backup_restored'),
              'Expected campaign_backup_restored telemetry event',
            );
          },
          { timeout: 5000 },
        );
        await act(async () => {
          await harness.flushMicrotasks(10);
          await yieldToEventLoop();
        });

        // Navigate to Hub -> Journey to confirm async selectJourneyPair + buildDeepJourneyReport populated
        const journeyTab = screen.queryByRole('tab', { name: /Journey/i });
        if (journeyTab) {
          fireEvent.click(journeyTab);
          await waitFor(
            () => {
              assert.ok(
                screen.queryAllByText(/01\/09\/2027|01\/11\/2027|Journey Backup FC/i).length >= 1,
              );
            },
            { timeout: 5000 },
          );
          await act(async () => {
            await harness.flushMicrotasks(6);
          });
        }
      } finally {
        validView.unmount();
        restoreIndexedDb();
      }
    } finally {
      view.unmount();
    }
  });

  test('partial recovery banner exercises Restore, Retry Full Decode, and Keep Partial Club', async () => {
    harness.window.localStorage.setItem('fm27_decode_target_v1', 'server');
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Baseline Club FC', { syncRevision: 1 }),
    );

    let returnPartial = true;
    let jobCallCount = 0;
    harness.fetchStub.setHandler((url) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/init')) {
        return new Response(
          JSON.stringify({ uploadId: 'u1', chunkSizeBytes: 2_097_152, receivedChunks: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/fm27/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/finish')) {
        return new Response(JSON.stringify({ jobId: 'j1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/job/j1')) {
        jobCallCount += 1;
        const payload = returnPartial
          ? makeDecodedPayload('Partial Recovery FC', { checkpointStage: 'stage_2_club_core' })
          : makeDecodedPayload('Full Decoded FC');
        return new Response(JSON.stringify({ status: 'done', payload }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/tactical-chat')) {
        return new Response(
          JSON.stringify({
            analysisMarkdown: 'Concise tactical summary.',
            proposedMutations: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return undefined;
    });

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Baseline Club FC').length >= 1);
        },
        { timeout: 5000 },
      );

      const quickInput = harness.document.getElementById(
        'header-quick-fm-upload',
      ) as HTMLInputElement | null;
      assert.ok(quickInput);

      const makeFmFile = (name: string) =>
        new harness.window.File(
          [new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00])],
          name,
          { type: 'application/octet-stream' },
        );

      // 1. Trigger partial decode -> Restore Baseline Club FC (`onRestorePartialRecovery`)
      fireEvent.change(quickInput, { target: { files: [makeFmFile('partial-1.fm')] } });

      await waitFor(
        () => {
          const banner = screen.queryByTestId('partial-recovery-banner');
          assert.ok(
            banner,
            `Expected partial-recovery-banner; calls=${JSON.stringify(harness.fetchStub.calls.map((c) => c.url))}; toasts=${JSON.stringify(feedbackEvents.map((m) => m.text))}`,
          );
          assert.ok(within(banner).getByText(/^(?:Restore .+|Discard Partial)$/));
        },
        { timeout: 5000 },
      );

      const banner1 = screen.getByTestId('partial-recovery-banner');
      assert.ok(
        banner1.textContent?.includes('Stage 2 (Finances, Staff, Tactics & Mentoring)'),
        `Expected plain-English stage label in banner, got: ${banner1.textContent}`,
      );
      assert.equal(banner1.textContent?.includes('stage_2_club_core'), false);
      fireEvent.click(within(banner1).getByText(/^(?:Restore .+|Discard Partial)$/));

      await waitFor(
        () => {
          assert.equal(Boolean(screen.queryByTestId('partial-recovery-banner')), false);
          assert.ok(screen.getAllByText('Baseline Club FC').length >= 1);
        },
        { timeout: 5000 },
      );

      // 2. Trigger partial decode -> Retry Full Decode (`handleRetryPartialRecovery`)
      fireEvent.change(quickInput, { target: { files: [makeFmFile('partial-2.fm')] } });

      await waitFor(
        () => {
          assert.ok(screen.queryByTestId('partial-recovery-banner'));
        },
        { timeout: 5000 },
      );

      const callsBeforeRetry = jobCallCount;
      returnPartial = false;
      fireEvent.click(screen.getByText('Retry Full Decode'));

      await waitFor(
        () => {
          assert.ok(jobCallCount > callsBeforeRetry, 'Retry must re-run decode with stored file');
          assert.equal(Boolean(screen.queryByTestId('partial-recovery-banner')), false);
          assert.ok(screen.getAllByText('Full Decoded FC').length >= 1);
        },
        { timeout: 5000 },
      );

      // 3. Trigger partial decode -> Keep Partial Club (`confirmPartialRecovery`)
      returnPartial = true;
      fireEvent.change(quickInput, { target: { files: [makeFmFile('partial-3.fm')] } });

      await waitFor(
        () => {
          assert.ok(screen.queryByTestId('partial-recovery-banner'));
        },
        { timeout: 5000 },
      );

      fireEvent.click(screen.getByText('Keep Partial Club'));

      await waitFor(
        () => {
          assert.equal(Boolean(screen.queryByTestId('partial-recovery-banner')), false);
          assert.ok(screen.getAllByText('Partial Recovery FC').length >= 1);
        },
        { timeout: 5000 },
      );
    } finally {
      view.unmount();
    }
  });

  test('R631: partial recovery banner defers fm_save_imported and save_sync_count, emits partial_recovery_resolved outcomes, and retries with full-decode options', async () => {
    const { resetReturnSignalsStateForTests, RETURN_SIGNAL_STORAGE_KEY } =
      await import('./utils/returnSignals');
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetActivationFunnelStateForTests();
    resetReturnSignalsStateForTests();
    harness.window.localStorage.setItem('fm27_decode_target_v1', 'server');
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Baseline Club FC', { syncRevision: 1 }),
    );

    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const finishBodies: Array<Record<string, unknown>> = [];

    await initTelemetry(
      { posthogKey: 'phc_r631_command_hub_partial' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    let returnPartial = true;
    harness.fetchStub.setHandler((url, init) => {
      if (url.includes('/api/fm27/decode-status')) {
        return new Response(JSON.stringify({ serverDecodeAvailable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/init')) {
        return new Response(
          JSON.stringify({ uploadId: 'u-r631', chunkSizeBytes: 2_097_152, receivedChunks: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/fm27/decode-save/chunk')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/finish')) {
        const parsed =
          typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        finishBodies.push(parsed);
        return new Response(JSON.stringify({ jobId: 'j-r631' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/decode-save/job/j-r631')) {
        const payload = returnPartial
          ? makeDecodedPayload('Partial Recovery FC', { checkpointStage: 'stage_2_club_core' })
          : makeDecodedPayload('Full Decoded FC');
        return new Response(JSON.stringify({ status: 'done', payload }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/fm27/tactical-chat')) {
        return new Response(
          JSON.stringify({ analysisMarkdown: 'Summary.', proposedMutations: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return undefined;
    });

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Baseline Club FC').length >= 1);
        },
        { timeout: 5000 },
      );

      const quickInput = harness.document.getElementById(
        'header-quick-fm-upload',
      ) as HTMLInputElement | null;
      assert.ok(quickInput);

      const makeFmFile = (name: string) =>
        new harness.window.File(
          [new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00])],
          name,
          { type: 'application/octet-stream' },
        );

      // 1. Partial preview -> zero fm_save_imported, save_sync_count stays 0, Restore emits 'restored'
      fireEvent.change(quickInput, { target: { files: [makeFmFile('r631-partial-1.fm')] } });
      await waitFor(
        () => {
          assert.ok(screen.queryByTestId('partial-recovery-banner'));
        },
        { timeout: 5000 },
      );
      assert.ok(posthogEvents.some((e) => e.event === 'partial_recovery_previewed'));
      assert.equal(posthogEvents.filter((e) => e.event === 'fm_save_imported').length, 0);
      assert.equal(
        harness.window.localStorage.getItem(RETURN_SIGNAL_STORAGE_KEY)?.endsWith('|0') ?? true,
        true,
      );

      const banner1 = screen.getByTestId('partial-recovery-banner');
      fireEvent.click(within(banner1).getByText(/^(?:Restore .+|Discard Partial)$/));
      await waitFor(
        () => {
          assert.equal(Boolean(screen.queryByTestId('partial-recovery-banner')), false);
        },
        { timeout: 5000 },
      );
      assert.ok(
        posthogEvents.some(
          (e) => e.event === 'partial_recovery_resolved' && e.properties?.outcome === 'restored',
        ),
      );
      assert.equal(posthogEvents.filter((e) => e.event === 'fm_save_imported').length, 0);

      // 2. Partial preview -> Retry Full Decode emits 'retried', import_started with partial_recovery_retry & is_retry: true, fastSync: false, and 1 fm_save_imported with is_repeat_sync: false
      fireEvent.change(quickInput, { target: { files: [makeFmFile('r631-partial-2.fm')] } });
      await waitFor(
        () => {
          assert.ok(screen.queryByTestId('partial-recovery-banner'));
        },
        { timeout: 5000 },
      );

      const finishCountBeforeRetry = finishBodies.length;
      returnPartial = false;
      fireEvent.click(screen.getByText('Retry Full Decode'));
      await waitFor(
        () => {
          assert.ok(finishBodies.length > finishCountBeforeRetry);
          assert.equal(Boolean(screen.queryByTestId('partial-recovery-banner')), false);
          assert.ok(screen.getAllByText('Full Decoded FC').length >= 1);
        },
        { timeout: 5000 },
      );

      assert.equal(finishBodies.at(-1)?.fastSync, false);
      assert.ok(
        posthogEvents.some(
          (e) => e.event === 'partial_recovery_resolved' && e.properties?.outcome === 'retried',
        ),
      );
      assert.ok(
        posthogEvents.some(
          (e) =>
            e.event === 'import_started' &&
            e.properties?.entry_point === 'partial_recovery_retry' &&
            e.properties?.is_retry === true,
        ),
      );
      const importedAfterRetry = posthogEvents.filter((e) => e.event === 'fm_save_imported');
      assert.equal(importedAfterRetry.length, 1);
      assert.equal(importedAfterRetry[0].properties?.is_repeat_sync, false);

      // 3. Partial preview -> Keep Partial Club emits fm_save_imported once and partial_recovery_resolved('confirmed')
      returnPartial = true;
      fireEvent.change(quickInput, { target: { files: [makeFmFile('r631-partial-3.fm')] } });
      await waitFor(
        () => {
          assert.ok(screen.queryByTestId('partial-recovery-banner'));
        },
        { timeout: 5000 },
      );
      fireEvent.click(screen.getByText('Keep Partial Club'));
      await waitFor(
        () => {
          assert.equal(Boolean(screen.queryByTestId('partial-recovery-banner')), false);
        },
        { timeout: 5000 },
      );
      assert.equal(posthogEvents.filter((e) => e.event === 'fm_save_imported').length, 2);
      assert.ok(
        posthogEvents.some(
          (e) => e.event === 'partial_recovery_resolved' && e.properties?.outcome === 'confirmed',
        ),
      );
    } finally {
      view.unmount();
      resetReturnSignalsStateForTests();
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R632: scouting import exits Demo Mode and merges into persistent localStorage, backup restore from Demo Mode emits sample_club_exited, and quota/backup-restore signals are deduplicated', async () => {
    const {
      FM27_IMPORTED_SCOUTING_TARGETS_KEY,
      loadImportedScoutingTargets,
      saveImportedScoutingTargets,
    } = await import('./services/fmStorage');
    const { resetReturnSignalsStateForTests } = await import('./utils/returnSignals');
    const { installUsageSignalTelemetryBridge } = await import('./utils/telemetry');
    const { __resetFeedbackBusForTests } = await import('./utils/feedbackBus');

    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    __resetFeedbackBusForTests();

    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const unsubscribeUsageBridge = installUsageSignalTelemetryBridge();
    await initTelemetry(
      { posthogKey: 'phc_r632_app_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const feedbackEvents: FeedbackMessage[] = [];
    const unsubscribeFeedback = subscribeFeedback((msg) => feedbackEvents.push(msg));

    // Seed a real persisted campaign + scouting target in localStorage before entering Demo Mode
    const { savePersistedFmState } = await import('./services/fmStorage');
    savePersistedFmState(makePersistedState('Saved Real Campaign FC'));
    const existingTarget: RecruitmentTarget = {
      uid: 'existing-target-1',
      name: 'Existing Persisted Target',
      age: 22,
      nationality: 'Belgium',
      primaryPosition: 'ST (C)',
      secondaryPositions: [],
      currentClub: 'KRC Genk',
      contractExpiryMonths: 18,
      demandedWageEur: 4500,
      isFreeAgent: false,
      attributes: { pace: 15, finishing: 14 },
    } as unknown as RecruitmentTarget;
    saveImportedScoutingTargets([existingTarget], harness.window.localStorage);

    const { CommandHubApp } = await import('./CommandHubApp');

    // 1. Enter Demo Mode, open Transfers -> Shortlist, and import a scouting CSV
    const view1 = render(
      <CommandHubApp shareEntryIntent={{ mode: 'club', action: 'try_sample_club' }} />,
    );
    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByRole('button', { name: 'Exit Demo' }).length >= 1);
        },
        { timeout: 5000 },
      );

      // Navigate to Transfers -> Shortlist
      const transfersButtons = screen.getAllByRole('button', { name: /Transfers/i });
      fireEvent.click(transfersButtons[0]!);
      await waitFor(
        () => {
          assert.ok(
            screen.queryByRole('tab', { name: /Shortlist/i }) ||
              screen.queryByLabelText('Import scouting view files'),
          );
        },
        { timeout: 5000 },
      );
      const shortlistTab = screen.queryByRole('tab', { name: /Shortlist/i });
      if (shortlistTab) {
        fireEvent.click(shortlistTab);
      }
      await waitFor(
        () => {
          assert.ok(screen.queryByLabelText('Import scouting view files'));
        },
        { timeout: 5000 },
      );

      const scoutingInput = screen.getByLabelText('Import scouting view files') as HTMLInputElement;
      const csvText = [
        'Name,Position,Age,Nat,Club,Wage,Value,Pac,Acc,Fin,Pas',
        'Demo Escape Striker,ST (C),21,BEL,Club Brugge,€3500 p/w,€1.2M,16,15,15,13',
      ].join('\n');
      const scoutingFile = new harness.window.File([csvText], 'scouting-targets.csv', {
        type: 'text/csv',
      });

      fireEvent.change(scoutingInput, { target: { files: [scoutingFile] } });

      await waitFor(
        () => {
          assert.equal(screen.queryAllByRole('button', { name: 'Exit Demo' }).length, 0);
          assert.ok(
            screen.queryAllByText('Saved Real Campaign FC').length >= 1,
            'Expected real persisted campaign to be restored after scouting import from Demo Mode',
          );
          const persisted = loadImportedScoutingTargets(harness.window.localStorage);
          assert.ok(
            persisted.some((t) => t.name === 'Existing Persisted Target'),
            'Expected previously persisted scouting target to be preserved',
          );
          assert.ok(
            persisted.some((t) => t.name === 'Demo Escape Striker'),
            'Expected newly imported scouting target to be written to localStorage',
          );
        },
        { timeout: 5000 },
      );

      const exitEventsAfterScout = posthogEvents.filter(
        (e) => e.event === 'sample_club_exited' && e.properties?.reason === 'real_import',
      );
      assert.equal(
        exitEventsAfterScout.length,
        1,
        'Expected sample_club_exited(real_import) once on scouting import from Demo Mode',
      );

      // 2. Quota failure on scouting import emits storage quota warning once (not duplicated)
      feedbackEvents.length = 0;
      const restoreThrowingStorage = withThrowingLocalStorageSetItem(
        harness.window,
        (key) => key === FM27_IMPORTED_SCOUTING_TARGETS_KEY,
      );

      try {
        const liveScoutingInput = screen.getByLabelText(
          'Import scouting view files',
        ) as HTMLInputElement;
        const quotaCsv = [
          'Name,Position,Age,Nat,Club,Wage,Value,Pac,Acc,Fin,Pas',
          'Quota Test Winger,AM (R),20,BEL,Antwerp,€2500 p/w,€900K,17,16,12,14',
        ].join('\n');
        const quotaFile = new harness.window.File([quotaCsv], 'quota-targets.csv', {
          type: 'text/csv',
        });
        fireEvent.change(liveScoutingInput, { target: { files: [quotaFile] } });

        await waitFor(
          () => {
            const quotaWarnings = feedbackEvents.filter((m) =>
              m.text.includes('Imported scouting targets could not be saved'),
            );
            assert.equal(quotaWarnings.length, 1);
          },
          { timeout: 5000 },
        );
      } finally {
        restoreThrowingStorage();
      }
    } finally {
      view1.unmount();
    }

    // 3. Restoring a .json backup from Demo Mode emits sample_club_exited(real_import) and records backup_restore once
    harness.window.localStorage.clear();
    posthogEvents.length = 0;
    const backupJson = buildFmStateBackupJson(makePersistedState('Restored From Demo FC'), {
      trackedScoutTargets: [],
      saveHistory: [],
      chronicleChapters: [],
    });

    const view2 = render(
      <CommandHubApp shareEntryIntent={{ mode: 'club', action: 'try_sample_club' }} />,
    );
    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByRole('button', { name: 'Exit Demo' }).length >= 1);
        },
        { timeout: 5000 },
      );

      const backupInput = harness.document.getElementById(
        'header-backup-restore-upload',
      ) as HTMLInputElement | null;
      assert.ok(backupInput, 'Expected #header-backup-restore-upload input');

      const backupFile = new harness.window.File([backupJson], 'demo-restore.json', {
        type: 'application/json',
      });
      fireEvent.change(backupInput, { target: { files: [backupFile] } });

      await waitFor(
        () => {
          assert.ok(screen.queryAllByText('Restored From Demo FC').length >= 1);
          assert.equal(screen.queryAllByRole('button', { name: 'Exit Demo' }).length, 0);
        },
        { timeout: 5000 },
      );

      const exitEventsAfterBackup = posthogEvents.filter(
        (e) => e.event === 'sample_club_exited' && e.properties?.reason === 'real_import',
      );
      assert.equal(
        exitEventsAfterBackup.length,
        1,
        'Expected sample_club_exited(real_import) once on backup restore from Demo Mode',
      );
      const backupRestoreOpens = posthogEvents.filter(
        (e) => e.event === 'feature_opened' && e.properties?.feature === 'backup_restore',
      );
      assert.equal(
        backupRestoreOpens.length,
        1,
        'Expected feature_opened(backup_restore) exactly once',
      );
    } finally {
      view2.unmount();
      unsubscribeFeedback();
      unsubscribeUsageBridge();
      resetReturnSignalsStateForTests();
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }

    // 4. Static deduplication guard: ShortlistView and useFmFileIngest no longer emit duplicate quota / backup_restore signals
    const ingestSrc = readRepoFile('src/hooks/useFmFileIngest.ts');
    assert.equal(ingestSrc.includes('emitStorageQuotaWarning'), false);
    assert.equal(ingestSrc.includes("trackFeatureOpen('backup_restore')"), false);
    const shortlistSrc = readRepoFile('src/components/recruitment/ShortlistView.tsx');
    assert.equal(shortlistSrc.includes('FM27_IMPORTED_SCOUTING_TARGETS_KEY'), false);
  });

  test('R653: handleExitDemoForRealImport resets isDemoModeRef and syncs known revision before resuming autosave', () => {
    const appSrc = readRepoFile('src/CommandHubApp.tsx');
    const match = appSrc.match(
      /const handleExitDemoForRealImport = useCallback\(\(\) => \{([\s\S]*?)\}, \[/,
    );
    assert.ok(match, 'Expected handleExitDemoForRealImport callback in CommandHubApp.tsx');
    const body = match[1];
    assert.match(body, /isDemoModeRef\.current = false;/);
    const cancelIdx = body.indexOf('persistence.cancelPendingRestore()');
    const clearIdx = body.indexOf('clearDemoModeWorkspace()');
    const syncIdx = body.indexOf('persistence.syncKnownRevision()');
    const resumeIdx = body.indexOf('persistence.resumeAutosave()');
    assert.ok(cancelIdx >= 0 && clearIdx > cancelIdx && syncIdx > clearIdx && resumeIdx > syncIdx);
  });

  test('R739: cold start emits session_started before initial section_viewed, and both events carry app_version', async () => {
    const { resetReturnSignalsStateForTests } = await import('./utils/returnSignals');
    const { installUsageSignalTelemetryBridge } = await import('./utils/telemetry');

    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const unsubscribeUsageBridge = installUsageSignalTelemetryBridge();
    await initTelemetry(
      { posthogKey: 'phc_r739_cold_start_order' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);
    try {
      await waitFor(
        () => {
          const sessionIdx = posthogEvents.findIndex((e) => e.event === 'session_started');
          const sectionIdx = posthogEvents.findIndex((e) => e.event === 'section_viewed');
          assert.ok(sessionIdx >= 0, 'Expected session_started to be captured');
          assert.ok(sectionIdx >= 0, 'Expected section_viewed to be captured');
          assert.ok(
            sessionIdx < sectionIdx,
            `Expected session_started (${sessionIdx}) before initial section_viewed (${sectionIdx})`,
          );
        },
        { timeout: 5000 },
      );

      const sessionEvt = posthogEvents.find((e) => e.event === 'session_started');
      const sectionEvt = posthogEvents.find((e) => e.event === 'section_viewed');
      assert.equal(typeof sessionEvt?.properties?.app_version, 'string');
      assert.equal(typeof sectionEvt?.properties?.app_version, 'string');
    } finally {
      view.unmount();
      unsubscribeUsageBridge();
      resetReturnSignalsStateForTests();
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R754: automatic cross-tab sync closes open player modal and resets keyed Squad panel filters', async () => {
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Club Alpha', {
        syncRevision: 1,
        players: [
          makePlayer('p-a1', 'Alpha Striker', 'ST (C)'),
          makePlayer('p-a2', 'Alpha Keeper', 'GK'),
        ],
      }),
    );
    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Club Alpha').length >= 1);
        },
        { timeout: 5000 },
      );

      // Navigate to Squad tab, apply a search filter, and open the Player Detail modal
      fireEvent.click(screen.getByRole('button', { name: /Squad \(2\)/i }));
      const searchInput = (await screen.findByPlaceholderText(
        /Search player, pos, role/i,
      )) as HTMLInputElement;
      fireEvent.change(searchInput, { target: { value: 'Alpha Striker' } });
      assert.equal(searchInput.value, 'Alpha Striker');

      fireEvent.click(screen.getByText('Alpha Striker'));
      await waitFor(
        () => {
          assert.ok(screen.getByRole('dialog'), 'Expected PlayerDetailModal to open');
        },
        { timeout: 5000 },
      );

      // Receive an automatic cross-tab sync for Club Beta
      const newerState = makePersistedState('Club Beta', {
        syncRevision: 2,
        lastSyncedAt: '2027-09-19T12:00:00.000Z',
        saveDate: '19/09/2027',
        players: [makePlayer('p-b1', 'Beta Midfielder', 'M (C)')],
      });
      const serializedNewer = seedStoredCampaign(harness.window.localStorage, newerState);
      dispatchExternalStorageEvent(harness.window, FM27_STORAGE_KEY, serializedNewer);

      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Club Beta').length >= 1);
          assert.equal(
            screen.queryByRole('dialog'),
            null,
            'Automatic cross-tab sync must close open PlayerDetailModal',
          );
          const refreshedSearch = screen.getByPlaceholderText(
            /Search player, pos, role/i,
          ) as HTMLInputElement;
          assert.equal(
            refreshedSearch.value,
            '',
            'SquadAnalyticsTable keyed on snapshotResetNonce must remount and clear stale search filter',
          );
        },
        { timeout: 5000 },
      );
    } finally {
      view.unmount();
    }
  });

  test('R754: Load Latest closes open player modal and resets keyed Squad panel filters without breaking non-loaded path', async () => {
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Local Conflict FC', {
        syncRevision: 1,
        players: [makePlayer('p-l1', 'Local Captain', 'D (C)')],
      }),
    );
    const originalSetTimeout = harness.window.setTimeout.bind(harness.window);
    harness.window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      originalSetTimeout(
        handler,
        timeout === 180 ? 60_000 : timeout,
        ...args,
      )) as typeof harness.window.setTimeout;

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Local Conflict FC').length >= 1);
        },
        { timeout: 5000 },
      );
      await act(async () => {
        await harness.flushMicrotasks(10);
        await yieldToEventLoop();
      });

      // Make a local unsaved edit so this tab becomes dirty
      const quickInput = harness.document.getElementById(
        'header-quick-fm-upload',
      ) as HTMLInputElement | null;
      assert.ok(quickInput);
      fireEvent.change(quickInput, {
        target: {
          files: [makeSquadCsvFile(harness.window, 'local-edit-r754.csv', 'Dirty Local Striker')],
        },
      });
      await waitFor(
        () => {
          assert.ok(screen.getByText('Squad (3)'));
        },
        { timeout: 5000 },
      );

      // Open Squad tab, apply a search filter, and open the Player Detail modal
      fireEvent.click(screen.getByRole('button', { name: /Squad \(3\)/i }));
      const searchInput = (await screen.findByPlaceholderText(
        /Search player, pos, role/i,
      )) as HTMLInputElement;
      fireEvent.change(searchInput, { target: { value: 'Dirty Local' } });
      assert.equal(searchInput.value, 'Dirty Local');

      fireEvent.click(screen.getByText('Dirty Local Striker'));
      await waitFor(
        () => {
          assert.ok(screen.getByRole('dialog'), 'Expected PlayerDetailModal to open');
        },
        { timeout: 5000 },
      );

      // Competing tab saves revision 2 -> conflict banner appears
      const remoteV2 = makePersistedState('Remote Winner FC', {
        syncRevision: 2,
        lastSyncedAt: '2027-09-20T10:00:00.000Z',
        saveDate: '20/09/2027',
        players: [makePlayer('p-r1', 'Remote Playmaker', 'AM (C)')],
      });
      const serializedV2 = seedStoredCampaign(harness.window.localStorage, remoteV2);
      dispatchExternalStorageEvent(harness.window, FM27_STORAGE_KEY, serializedV2);

      await waitFor(
        () => {
          assert.ok(screen.getByTestId('cross-tab-conflict-banner'));
        },
        { timeout: 5000 },
      );

      // Click Load Latest -> closes modal, clears conflict banner, remounts SquadAnalyticsTable
      fireEvent.click(screen.getByText('Load Latest'));
      await waitFor(
        () => {
          assert.equal(Boolean(screen.queryByTestId('cross-tab-conflict-banner')), false);
          assert.ok(screen.getAllByText('Remote Winner FC').length >= 1);
          assert.equal(
            screen.queryByRole('dialog'),
            null,
            'Load Latest must close open PlayerDetailModal',
          );
          const refreshedSearch = screen.getByPlaceholderText(
            /Search player, pos, role/i,
          ) as HTMLInputElement;
          assert.equal(
            refreshedSearch.value,
            '',
            'Load Latest must increment snapshotResetNonce so SquadAnalyticsTable clears stale filters',
          );
        },
        { timeout: 5000 },
      );
    } finally {
      view.unmount();
    }
  });

  test('R775: exercises Privacy popover switches, Reset Access Token, Share & Knowledge Base modals, and HubAccessModal prompt', async () => {
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Header Controls FC', { syncRevision: 2 }),
    );

    const { hubAuthFetch } = await import('./utils/hubAuth');
    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Header Controls FC').length >= 1);
        },
        { timeout: 5000 },
      );

      // 1. Open desktop Privacy popover -> toggle Developer diagnostics & Usage signals -> Reset Access Token
      const privacyBtn = screen.getByRole('button', { name: /Privacy/i });
      fireEvent.click(privacyBtn);

      const devDiagSwitch = await waitFor(
        () => screen.getByRole('switch', { name: 'Developer diagnostics' }),
        { timeout: 5000 },
      );
      fireEvent.click(devDiagSwitch);
      assert.equal(devDiagSwitch.getAttribute('aria-checked'), 'true');
      fireEvent.click(devDiagSwitch);
      assert.equal(devDiagSwitch.getAttribute('aria-checked'), 'false');

      const usageSwitch = screen.queryByRole('switch', { name: /Usage/i });
      if (usageSwitch) {
        fireEvent.click(usageSwitch);
        fireEvent.click(usageSwitch);
      }

      const resetTokenBtn = screen.getByRole('button', { name: /Reset Access Token/i });
      fireEvent.click(resetTokenBtn);
      await waitFor(() => {
        assert.ok(
          feedbackEvents.some((m) => m.text === 'Hub access token cleared from this device.'),
        );
      });

      // 2. Open Share modal from desktop header / More actions and close it
      const shareBtn = screen.queryByRole('button', { name: /^Share$/i });
      if (shareBtn) {
        fireEvent.click(shareBtn);
        const shareDialog = await waitFor(() => screen.getByRole('dialog'), { timeout: 5000 });
        assert.ok(shareDialog);
        fireEvent.keyDown(harness.window, { key: 'Escape' });
        await waitFor(() => {
          assert.equal(screen.queryByRole('dialog'), null);
        });
      }

      // 3. Open Knowledge Base modal from desktop header / More actions and close it
      const kbBtn = screen.queryByRole('button', { name: /Knowledge Base|Playbook|Guide/i });
      if (kbBtn) {
        fireEvent.click(kbBtn);
        const kbDialog = await waitFor(() => screen.getByRole('dialog'), { timeout: 5000 });
        assert.ok(kbDialog);
        fireEvent.keyDown(harness.window, { key: 'Escape' });
        await waitFor(() => {
          assert.equal(screen.queryByRole('dialog'), null);
        });
      }

      // 4. Open HubAccessModal via 401 hubAuthFetch -> Cancel returns 401
      const authFetchImpl: typeof fetch = async (_input, init) => {
        const token = new Headers(init?.headers).get('x-hub-access-token');
        return new Response(null, { status: token === 'secret-hub-token' ? 200 : 401 });
      };
      const cancelPromise = hubAuthFetch('/api/fm27/test-auth', {}, { fetchImpl: authFetchImpl });
      const hubDialog = await waitFor(() => screen.getByRole('dialog'), { timeout: 5000 });
      fireEvent.click(within(hubDialog).getByRole('button', { name: 'Cancel' }));
      const cancelledResponse = await cancelPromise;
      assert.equal(cancelledResponse.status, 401);

      // 5. Open HubAccessModal again -> submit token retries and succeeds with 200
      const submitPromise = hubAuthFetch('/api/fm27/test-auth', {}, { fetchImpl: authFetchImpl });
      const hubDialog2 = await waitFor(() => screen.getByRole('dialog'), { timeout: 5000 });
      const tokenInput = within(hubDialog2).getByLabelText('Access token');
      fireEvent.change(tokenInput, { target: { value: 'secret-hub-token' } });
      fireEvent.click(within(hubDialog2).getByRole('button', { name: 'Unlock & Retry' }));
      const submittedResponse = await submitPromise;
      assert.equal(submittedResponse.status, 200);
    } finally {
      view.unmount();
    }
  });

  test('R793: cross-tab sync dismisses match-deletion undo toast, blocks stale match undo, and closes save-bound Share modal', async () => {
    seedStoredCampaign(
      harness.window.localStorage,
      makePersistedState('Club Alpha', {
        syncRevision: 1,
        players: [makePlayer('p-a1', 'Alpha Striker', 'ST (C)')],
        matches: [
          {
            id: 'm-alpha-1',
            date: '15/09/2027',
            opponent: 'Rival United',
            score: '2-1',
            result: 'W',
            competition: 'League',
            venue: 'H',
          } as unknown as FmHubPersistedState['matches'][number],
        ],
      }),
    );

    const emitted: Array<{
      text: string;
      isUndo?: boolean;
      action?: { run: () => void | Promise<void> };
    }> = [];
    const unsubscribe = subscribeFeedback((msg) => emitted.push(msg));
    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Club Alpha').length >= 1);
        },
        { timeout: 5000 },
      );

      // Navigate to Matches tab and delete the Alpha match to trigger handleDeleteMatch's feedback.undo
      fireEvent.click(screen.getByRole('button', { name: /Matches \(1\)/i }));
      const deleteButtons = await screen.findAllByRole('button', { name: 'Delete' });
      fireEvent.click(deleteButtons[0]);

      await waitFor(() => {
        assert.ok(screen.getByText(/Deleted match vs Rival United/i));
      });
      const matchUndoMsg = [...emitted].reverse().find((m) => m.isUndo);
      assert.ok(matchUndoMsg?.action?.run);

      // Wait for debounced autosave to settle so the tab is clean before external cross-tab sync arrives
      await waitFor(
        () => {
          const raw = harness.window.localStorage.getItem(FM27_STORAGE_KEY);
          assert.ok(raw);
          const parsed = JSON.parse(raw) as { matches?: unknown[] };
          assert.equal(parsed.matches?.length, 0);
        },
        { timeout: 5000 },
      );

      // Also open Share modal (save-bound overlay)
      const shareBtn = screen.queryByRole('button', { name: /^Share$/i });
      if (shareBtn) {
        fireEvent.click(shareBtn);
        await waitFor(() => {
          assert.ok(screen.getByRole('dialog'));
        });
      }

      // Cross-tab sync loads Club Beta -> resetTransientWorkspaceState dismisses undo toast and Share modal
      const newerState = makePersistedState('Club Beta', {
        syncRevision: 10,
        lastSyncedAt: '2027-09-20T12:00:00.000Z',
        saveDate: '20/09/2027',
        players: [makePlayer('p-b1', 'Beta Midfielder', 'M (C)')],
        matches: [],
      });
      const serializedNewer = seedStoredCampaign(harness.window.localStorage, newerState);
      dispatchExternalStorageEvent(harness.window, FM27_STORAGE_KEY, serializedNewer);

      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Club Beta').length >= 1);
          assert.equal(screen.queryByText(/Deleted match vs Rival United/i), null);
          assert.equal(screen.queryByRole('dialog'), null);
        },
        { timeout: 5000 },
      );

      // Invoking stale match-deletion undo callback must NOT restore Rival United into Club Beta
      await act(async () => {
        await matchUndoMsg.action?.run();
      });

      assert.equal(screen.queryByText('Rival United'), null);
      assert.ok(screen.getByRole('button', { name: /Matches \(0\)/i }));
    } finally {
      unsubscribe();
      view.unmount();
    }
  });

  test('emits match_log_match_deleted and match_log_match_restored on match deletion and undo restore', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    await initTelemetry(
      { posthogKey: 'phc_cmdhub_match_delete_restore_test' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const alphaState = makePersistedState('Club Alpha', {
      syncRevision: 3,
      lastSyncedAt: '2027-09-10T10:00:00.000Z',
      saveDate: '10/09/2027',
      players: [makePlayer('p-a1', 'Alpha Striker', 'ST (C)')],
      matches: [
        {
          id: 'match-del-1',
          eventNumber: 1,
          date: '09/09/2027',
          opponent: 'Rival United',
          competition: 'Premier League',
          venue: 'H',
          result: 'W',
          score: '2 - 0',
          xGFor: 1.9,
          xGAgainst: 0.6,
          possession: 58,
          passCompletion: 86,
          shotsFor: '14',
          shotsAgainst: '6',
          cccFor: 2,
          cccAgainst: 0,
          goalTimeline: '12, 68',
          potm: 'Alpha Striker',
          defensiveWatchpoints: '',
          tacticalAudit: '',
          source: 'FM_SAVE',
        },
      ],
    });
    seedStoredCampaign(harness.window.localStorage, alphaState);

    const emitted: FeedbackMessage[] = [];
    const unsubscribe = subscribeFeedback((msg) => emitted.push(msg));
    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);

    try {
      await waitFor(
        () => {
          assert.ok(screen.getAllByText('Club Alpha').length >= 1);
        },
        { timeout: 5000 },
      );

      fireEvent.click(screen.getByRole('button', { name: /Matches \(1\)/i }));
      const deleteButtons = await screen.findAllByRole('button', { name: 'Delete' });
      captured.length = 0;
      fireEvent.click(deleteButtons[0]);

      await waitFor(() => {
        assert.ok(screen.getByText(/Deleted match vs Rival United/i));
      });
      const deleteEvents = captured.filter((e) => e.event === 'match_log_match_deleted');
      assert.equal(deleteEvents.length, 1);
      assert.deepEqual(deleteEvents[0].properties, {
        app_version: '1.0.0',
        remaining_count: 0,
      });

      const matchUndoMsg = [...emitted].reverse().find((m) => m.isUndo);
      assert.ok(matchUndoMsg?.action?.run);
      await act(async () => {
        await matchUndoMsg.action?.run();
      });

      const restoreEvents = captured.filter((e) => e.event === 'match_log_match_restored');
      assert.equal(restoreEvents.length, 1);
      assert.deepEqual(restoreEvents[0].properties, {
        app_version: '1.0.0',
        match_count: 1,
      });
    } finally {
      unsubscribe();
      view.unmount();
      resetTelemetryStateForTests();
    }
  });

  test('R793: resetTransientWorkspaceState clears undo toasts, save-bound overlays, and pending prompts on Clear All Data (bumpSessionNonce: false)', () => {
    const appSrc = readRepoFile('src/CommandHubApp.tsx');
    const resetMatch = appSrc.match(
      /const resetTransientWorkspaceState = useCallback\(\s*\(options\?: \{ bumpSessionNonce\?: boolean \}\) => \{([\s\S]*?)\},\s*\[/,
    );
    assert.ok(resetMatch, 'Expected resetTransientWorkspaceState in CommandHubApp.tsx');
    const body = resetMatch[1];
    assert.match(body, /dismissUndoFeedback\(\)/);
    assert.match(body, /resetSaveBoundOverlays\(\)/);
    assert.match(body, /handleClearPendingPrompt\(\)/);
    assert.match(body, /if \(options\?\.bumpSessionNonce !== false\)/);
  });

  test('R836: compact mobile cold start tracks mobile_home, transitions to hub and back, and re-enables usage signals as mobile_home', async () => {
    const { resetReturnSignalsStateForTests } = await import('./utils/returnSignals');
    const { installUsageSignalTelemetryBridge } = await import('./utils/telemetry');
    const { setUsageSignalsEnabled } = await import('./utils/usageSignals');

    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const origMatchMedia = harness.window.matchMedia;
    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const unsubscribeUsageBridge = installUsageSignalTelemetryBridge();
    await initTelemetry(
      { posthogKey: 'phc_r836_mobile_home_tracking' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    // Emulate compact mobile viewport (390x844) so useIsMobileViewport('compact') is true
    Object.defineProperty(harness.window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: /max-width:\s*1023px|max-width:\s*767px|max-width:\s*639px/.test(query),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);
    try {
      // 1. Mobile cold start emits session_started before section_viewed with section: 'mobile_home'
      await waitFor(
        () => {
          const sessionIdx = posthogEvents.findIndex((e) => e.event === 'session_started');
          const sectionIdx = posthogEvents.findIndex((e) => e.event === 'section_viewed');
          assert.ok(sessionIdx >= 0, 'Expected session_started on mobile cold start');
          assert.ok(sectionIdx >= 0, 'Expected section_viewed on mobile cold start');
          assert.ok(sessionIdx < sectionIdx, 'Expected session_started before section_viewed');
        },
        { timeout: 5000 },
      );

      const sectionViews = () =>
        posthogEvents.filter((e) => e.event === 'section_viewed').map((e) => e.properties?.section);

      assert.deepEqual(sectionViews(), ['mobile_home']);

      // 2. Navigating from Mobile Club Home into Hub emits 'hub'
      const hubNavButtons = screen.getAllByRole('button', { name: /^Hub$/i });
      fireEvent.click(hubNavButtons[0]);
      await waitFor(() => {
        assert.deepEqual(sectionViews(), ['mobile_home', 'hub']);
      });

      // 3. Returning to Mobile Club Home via Mobile More Sheet Home tile emits 'mobile_home'
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
      const moreSheet = await screen.findByRole('dialog');
      fireEvent.click(within(moreSheet).getByRole('button', { name: /^Hub$/i }));
      await waitFor(() => {
        assert.deepEqual(sectionViews(), ['mobile_home', 'hub', 'mobile_home']);
      });

      // 4. Re-enabling Usage Signals while on Mobile Club Home forces a 'mobile_home' section_viewed
      act(() => {
        setUsageSignalsEnabled(false);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
      const privacySheet = await screen.findByRole('dialog');
      fireEvent.click(within(privacySheet).getByRole('button', { name: /Storage & Privacy/i }));
      const privacyToggle = await within(privacySheet).findByRole('switch', {
        name: /Usage signals/i,
      });
      fireEvent.click(privacyToggle);
      await waitFor(() => {
        assert.deepEqual(sectionViews(), ['mobile_home', 'hub', 'mobile_home', 'mobile_home']);
      });
    } finally {
      view.unmount();
      Object.defineProperty(harness.window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: origMatchMedia,
      });
      unsubscribeUsageBridge();
      resetReturnSignalsStateForTests();
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R836: desktop wide viewport cold start still emits hub even though mobileHomeOpen defaults true', async () => {
    const { resetReturnSignalsStateForTests } = await import('./utils/returnSignals');
    const { installUsageSignalTelemetryBridge } = await import('./utils/telemetry');

    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const unsubscribeUsageBridge = installUsageSignalTelemetryBridge();
    await initTelemetry(
      { posthogKey: 'phc_r836_desktop_hub_tracking' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);
    try {
      await waitFor(
        () => {
          assert.ok(posthogEvents.some((e) => e.event === 'section_viewed'));
        },
        { timeout: 5000 },
      );
      const sections = posthogEvents
        .filter((e) => e.event === 'section_viewed')
        .map((e) => e.properties?.section);
      assert.deepEqual(sections, ['hub']);
    } finally {
      view.unmount();
      unsubscribeUsageBridge();
      resetReturnSignalsStateForTests();
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R836: failed handleTrySampleClub captures Sentry exception with auto tab and emits sample_club_load_failed', async () => {
    const { resetSampleClubFixtureCacheForTests } = await import('./data/sampleClubFixture');
    const { resetReturnSignalsStateForTests } = await import('./utils/returnSignals');

    resetSampleClubFixtureCacheForTests();
    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
      [];
    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_r836_sample_club_failure',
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
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);
    try {
      const trySampleButtons = await screen.findAllByRole('button', { name: /Try Sample Club/i });
      fireEvent.click(trySampleButtons[0]);

      await waitFor(
        () => {
          assert.ok(posthogEvents.some((e) => e.event === 'sample_club_load_failed'));
          assert.ok(
            sentryCalls.some(
              (c) =>
                c.context?.tags?.scope === 'onboarding.sample_club' &&
                c.context?.tags?.stage === 'load_fixture',
            ),
          );
        },
        { timeout: 5000 },
      );

      const sampleErr = sentryCalls.find(
        (c) => c.context?.tags?.scope === 'onboarding.sample_club',
      );
      assert.equal(sampleErr?.context?.tags?.stage, 'load_fixture');
      assert.equal(sampleErr?.context?.tags?.tab, 'hub');
    } finally {
      view.unmount();
      globalThis.fetch = origFetch;
      resetSampleClubFixtureCacheForTests();
      resetReturnSignalsStateForTests();
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R856: stale handleTrySampleClub resolve aborts before entering Demo Mode when superseded by backup restore', async () => {
    const { resetSampleClubFixtureCacheForTests } = await import('./data/sampleClubFixture');
    const { resetReturnSignalsStateForTests } = await import('./utils/returnSignals');

    resetSampleClubFixtureCacheForTests();
    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r856_stale_resolve' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const sampleClubJson = readRepoFile('public/sample-club-fixture.json');
    const deferred: { resolve: ((response: Response) => void) | null } = { resolve: null };
    let markFetchStarted: (() => void) | null = null;
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve;
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/sample-club-fixture.json')) {
        markFetchStarted?.();
        return new Promise<Response>((resolve) => {
          deferred.resolve = resolve;
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    const restoreIndexedDb = installInMemoryIndexedDb(harness.window);
    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);
    try {
      const trySampleButtons = await screen.findAllByRole('button', { name: /Try Sample Club/i });
      fireEvent.click(trySampleButtons[0]!);
      await fetchStarted;

      const backupInput = harness.document.getElementById(
        'header-backup-restore-upload',
      ) as HTMLInputElement | null;
      assert.ok(backupInput, 'Expected #header-backup-restore-upload input');

      const backupJson = buildFmStateBackupJson(
        makePersistedState('Competing Restore FC', {
          syncRevision: 3,
          players: [
            makePlayer('cr-1', 'Lukas Verhoeven', 'ST (C)'),
            makePlayer('cr-2', 'Niels Maes', 'M (C)'),
          ],
        }),
      );
      const backupFile = new harness.window.File([backupJson], 'competing-backup.json', {
        type: 'application/json',
      });
      fireEvent.change(backupInput, { target: { files: [backupFile] } });

      await waitFor(
        () => {
          assert.ok(screen.queryAllByText('Competing Restore FC').length >= 1);
          assert.ok(
            feedbackEvents.some((m) => m.text === 'Restored campaign snapshot (2 players)'),
            'Expected competing backup restore to complete',
          );
        },
        { timeout: 5000 },
      );

      feedbackEvents.length = 0;
      assert.ok(deferred.resolve, 'Expected pending sample club fetch resolver');
      deferred.resolve(
        new Response(sampleClubJson, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await act(async () => {
        await harness.flushMicrotasks(10);
        await yieldToEventLoop();
      });

      assert.equal(
        screen.queryAllByRole('button', { name: 'Exit Demo' }).length,
        0,
        'Stale sample club load must not enter Demo Mode after a competing save action',
      );
      assert.ok(
        screen.queryAllByText('Competing Restore FC').length >= 1,
        'Restored campaign must remain active after stale sample club fetch resolves',
      );
      assert.equal(
        feedbackEvents.some((m) => m.text.includes('Loaded sample club')),
        false,
        'Stale sample club load must not emit a sample club loaded toast',
      );
      assert.equal(
        posthogEvents.some((e) => e.event === 'sample_club_loaded'),
        false,
        'Stale sample club load must not emit sample_club_loaded telemetry',
      );
    } finally {
      view.unmount();
      restoreIndexedDb();
      globalThis.fetch = origFetch;
      resetSampleClubFixtureCacheForTests();
      resetReturnSignalsStateForTests();
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R856: stale handleTrySampleClub rejection does not show error toast or report failure when superseded', async () => {
    const { resetSampleClubFixtureCacheForTests } = await import('./data/sampleClubFixture');
    const { resetReturnSignalsStateForTests } = await import('./utils/returnSignals');

    resetSampleClubFixtureCacheForTests();
    resetReturnSignalsStateForTests();
    resetActivationFunnelStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const posthogEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const sentryCalls: Array<{ exception: unknown; context?: { tags?: Record<string, string> } }> =
      [];
    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_r856_stale_reject',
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
            posthogEvents.push({ event, properties });
          },
        }),
      },
    );

    const deferred: { reject: ((reason: Error) => void) | null } = { reject: null };
    let markFetchStarted: (() => void) | null = null;
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve;
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/sample-club-fixture.json')) {
        markFetchStarted?.();
        return new Promise<Response>((_resolve, reject) => {
          deferred.reject = reject;
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    const restoreIndexedDb = installInMemoryIndexedDb(harness.window);
    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);
    try {
      const trySampleButtons = await screen.findAllByRole('button', { name: /Try Sample Club/i });
      fireEvent.click(trySampleButtons[0]!);
      await fetchStarted;

      const backupInput = harness.document.getElementById(
        'header-backup-restore-upload',
      ) as HTMLInputElement | null;
      assert.ok(backupInput, 'Expected #header-backup-restore-upload input');

      const backupJson = buildFmStateBackupJson(
        makePersistedState('Competing Reject FC', {
          syncRevision: 3,
          players: [makePlayer('crj-1', 'Timo Janssens', 'ST (C)')],
        }),
      );
      const backupFile = new harness.window.File([backupJson], 'competing-reject-backup.json', {
        type: 'application/json',
      });
      fireEvent.change(backupInput, { target: { files: [backupFile] } });

      await waitFor(
        () => {
          assert.ok(screen.queryAllByText('Competing Reject FC').length >= 1);
        },
        { timeout: 5000 },
      );

      feedbackEvents.length = 0;
      assert.ok(deferred.reject, 'Expected pending sample club fetch rejector');
      deferred.reject(new Error('Stale sample club network failure'));
      await act(async () => {
        await harness.flushMicrotasks(10);
        await yieldToEventLoop();
      });

      assert.equal(
        screen.queryAllByRole('button', { name: 'Exit Demo' }).length,
        0,
        'Stale sample club failure must not enter Demo Mode',
      );
      assert.ok(
        screen.queryAllByText('Competing Reject FC').length >= 1,
        'Restored campaign must remain active after stale sample club fetch rejects',
      );
      assert.equal(
        feedbackEvents.some((m) => m.tone === 'error'),
        false,
        'Stale sample club failure must not emit an error toast',
      );
      assert.equal(
        posthogEvents.some((e) => e.event === 'sample_club_load_failed'),
        false,
        'Stale sample club failure must not emit sample_club_load_failed telemetry',
      );
      assert.equal(
        sentryCalls.length,
        0,
        'Stale sample club failure must not report a Sentry exception',
      );
    } finally {
      view.unmount();
      restoreIndexedDb();
      globalThis.fetch = origFetch;
      resetSampleClubFixtureCacheForTests();
      resetReturnSignalsStateForTests();
      resetActivationFunnelStateForTests();
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R888: crossTabSync and backup-restore journey dynamic import rejections recover silently without unhandled rejections', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    const restoreIndexedDb = installInMemoryIndexedDb(harness.window);
    injectLazyModuleFault({
      kind: 'module',
      key: 'CommandHubApp:crossTabSync',
      error: new Error('Offline crossTabSync chunk'),
      times: 1,
    });
    injectLazyModuleFault({
      kind: 'module',
      key: 'CommandHubApp:saveJourneyTimeline',
      error: new Error('Offline saveJourneyTimeline chunk'),
      times: 1,
    });
    injectLazyModuleFault({
      kind: 'module',
      key: 'CommandHubApp:saveCache',
      error: new Error('Offline saveCache chunk'),
      times: 1,
    });

    const { CommandHubApp } = await import('./CommandHubApp');
    const view = render(<CommandHubApp />);
    try {
      await act(async () => {
        await harness.flushMicrotasks(10);
      });

      const backupInput = harness.document.getElementById(
        'header-backup-restore-upload',
      ) as HTMLInputElement | null;
      assert.ok(backupInput, 'Expected #header-backup-restore-upload input');

      const multiSaveBackupJson = buildFmStateBackupJson(
        makePersistedState('Offline Restore FC', {
          syncRevision: 6,
          saveDate: '01/11/2027',
          players: [makePlayer('or-1', 'Milan De Vos', 'ST (C)')],
        }),
        {
          saveHistory: [
            makeHistoryPoint(
              'or-hist-1',
              'Offline Restore FC',
              '01/09/2027',
              '2027-09-01T10:00:00.000Z',
              10,
              5,
            ),
            makeHistoryPoint(
              'or-hist-2',
              'Offline Restore FC',
              '01/11/2027',
              '2027-11-01T10:00:00.000Z',
              25,
              10,
            ),
          ],
        },
      );
      const backupFile = new harness.window.File([multiSaveBackupJson], 'offline-restore.json', {
        type: 'application/json',
      });
      feedbackEvents.length = 0;

      fireEvent.change(backupInput, { target: { files: [backupFile] } });

      await waitFor(
        () => {
          assert.ok(screen.queryAllByText('Offline Restore FC').length >= 1);
          assert.ok(
            feedbackEvents.some((m) => m.text.includes('Restored campaign snapshot')),
            'Backup restore must still complete cleanly when journey chunks fail offline',
          );
        },
        { timeout: 5000 },
      );

      await act(async () => {
        await harness.flushMicrotasks(10);
        await yieldToEventLoop();
      });
      assert.deepEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      resetLazyModuleFaults();
      view.unmount();
      restoreIndexedDb();
    }
  });

  test('R959: injectLazyModuleFault catches CommandHubApp:AppOverlays and CommandHubApp:PwaStatusBanners and recovers via Reload View', async () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    const restoreIndexedDb = installInMemoryIndexedDb(harness.window);
    let unmount: (() => void) | null = null;

    try {
      // 1. CommandHubApp:AppOverlays fault + Reload View recovery
      const disposeOverlaysFault = injectLazyModuleFault({
        kind: 'component',
        key: 'CommandHubApp:AppOverlays',
        error: new Error('Simulated AppOverlays chunk failure'),
        times: Infinity,
      });

      const { CommandHubApp } = await import('./CommandHubApp');
      const view = render(<CommandHubApp />);
      unmount = view.unmount;

      await act(async () => {
        await harness.flushMicrotasks(10);
      });

      // Open Save Library drawer from header to mount AppOverlays
      fireEvent.click(screen.getByRole('button', { name: /open Save Library/i }));

      await screen.findByText('Overlay could not load', undefined, { timeout: 5000 });

      disposeOverlaysFault();

      const overlayReload = await screen.findByRole('button', { name: /Reload View/i });
      await act(async () => {
        fireEvent.click(overlayReload);
      });

      await waitFor(
        () => {
          assert.equal(screen.queryByText('Overlay could not load'), null);
        },
        { timeout: 5000 },
      );

      // Close Save Library drawer
      fireEvent.keyDown(harness.window, { key: 'Escape' });

      // 2. CommandHubApp:PwaStatusBanners fault + Reload View recovery
      const disposeBannersFault = injectLazyModuleFault({
        kind: 'component',
        key: 'CommandHubApp:PwaStatusBanners',
        error: new Error('Simulated PwaStatusBanners chunk failure'),
        times: Infinity,
      });

      Object.defineProperty(harness.window.navigator, 'onLine', {
        value: false,
        configurable: true,
      });
      harness.window.dispatchEvent(new harness.window.Event('offline'));

      const bannerAlert = await screen.findByRole('alert', undefined, { timeout: 5000 });
      assert.match(
        bannerAlert.textContent ?? '',
        /Status banners encountered an unexpected data issue/,
      );

      disposeBannersFault();

      const bannerReload = await screen.findByRole('button', { name: /Reload View/i });
      await act(async () => {
        fireEvent.click(bannerReload);
      });

      await waitFor(
        () => {
          assert.equal(
            screen.queryByText(/Status banners encountered an unexpected data issue/),
            null,
          );
        },
        { timeout: 5000 },
      );
    } finally {
      if (unmount) {
        await act(async () => {
          unmount?.();
        });
      }
      resetLazyModuleFaults();
      console.error = originalConsoleError;
      restoreIndexedDb();
    }
  });
});
