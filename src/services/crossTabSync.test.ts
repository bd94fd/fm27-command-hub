import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CROSS_TAB_CHANNEL_NAME,
  CROSS_TAB_IDB_BEACON_KEYS,
  CROSS_TAB_STORAGE_KEY_TO_STORE_ID,
  getCrossTabId,
  publishCrossTabUpdate,
  resetCrossTabSyncForTests,
  subscribeCrossTabStore,
  type CrossTabSyncMessage,
} from './crossTabSync.ts';
import {
  clearPersistedFmState,
  FM27_HYDRATED_SAVE_KEY,
  FM27_STORAGE_KEY,
  FM27_STORAGE_META_KEY,
  FM27_TRACKED_TARGETS_KEY,
  loadPersistedFmState,
  loadPersistedFmStateFromIndexedDb,
  loadTrackedScoutTargets,
  migratePersistedState,
  readStoredCampaignRevision,
  readSyncRevision,
  savePersistedFmState,
  saveTrackedScoutTargets,
  validateStateSchema,
  type FmHubPersistedState,
  type SaveRevisionConflict,
} from './fmStorage.ts';
import { COMPANION_STORE_REGISTRY, replaceCompanionStores } from './companionStores.ts';
import { commitFmStateBackup } from './fmBackup.ts';
import { loadPlanMoves, savePlanMoves } from './transferPlan.ts';
import { readContractPlan, writeContractDecision } from './contractPlan.ts';
import { loadClubChatHistory, saveClubChatHistory } from './chatStorage.ts';
import {
  readPersonalPlaybookStore,
  subscribePersonalPlaybookUpdates,
  writePersonalPlaybookStore,
} from '../utils/personalPlaybook.ts';
import {
  readShortlistAgentQuotes,
  writeShortlistAgentQuotes,
} from '../utils/shortlistAgentQuotes.ts';
import { loadProgressionArchive, saveProgressionArchive } from '../utils/progressionDiff.ts';
import {
  loadMatchdayCompanionState,
  saveMatchdayCompanionState,
} from '../utils/matchdayCompanionState.ts';
import {
  useSavePersistence,
  type ExternalSyncInfo,
  type PersistableSnapshot,
} from '../hooks/useSavePersistence.ts';
import { PwaStatusBanners } from '../components/PwaStatusBanners.tsx';

function makeSnapshot(overrides: Partial<PersistableSnapshot> = {}): PersistableSnapshot {
  return {
    saveDate: '15/01/2027',
    nextFixture: 'vs Lommel',
    leagueStandingSub: '#4',
    wageSpend: '£10K',
    balance: '£500K',
    players: [{ id: 'p1', name: 'Keeper' }] as never,
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [{ id: 's1', name: 'Primary', playerIds: ['p1'] }] as never,
    hydratedFmSave: null,
    activeShape: '4-3-3 DM Wide',
    customSlots: [],
    ...overrides,
  };
}

interface MockChannelInstance {
  name: string;
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage: (data: unknown) => void;
  close: () => void;
  closed: boolean;
}

function createMockBroadcastHub() {
  const channels = new Set<MockChannelInstance>();
  const postedMessages: unknown[] = [];

  class MockBroadcastChannel implements MockChannelInstance {
    name: string;
    onmessage: ((event: MessageEvent) => void) | null = null;
    closed = false;

    constructor(name: string) {
      this.name = name;
      channels.add(this);
    }

    postMessage(data: unknown): void {
      postedMessages.push(data);
      for (const peer of [...channels]) {
        if (peer !== this && !peer.closed && peer.name === this.name) {
          peer.onmessage?.({ data } as MessageEvent);
        }
      }
    }

    close(): void {
      this.closed = true;
      channels.delete(this);
    }
  }

  const broadcastFromPeer = (data: unknown) => {
    for (const peer of [...channels]) {
      if (!peer.closed && peer.name === CROSS_TAB_CHANNEL_NAME) {
        peer.onmessage?.({ data } as MessageEvent);
      }
    }
  };

  return { MockBroadcastChannel, postedMessages, broadcastFromPeer, channels };
}

function createMockBrowserEnv(options: { withBroadcastChannel?: boolean; withIdb?: boolean } = {}) {
  const { withBroadcastChannel = true, withIdb = true } = options;
  const localMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const windowListeners = new Map<string, Set<(event: unknown) => void>>();
  const docListeners = new Map<string, Set<(event: unknown) => void>>();
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;
  let localWriteCount = 0;
  let idbPutCount = 0;

  const bcHub = createMockBroadcastHub();

  const addWinListener = (type: string, cb: (event: unknown) => void) => {
    let set = windowListeners.get(type);
    if (!set) {
      set = new Set();
      windowListeners.set(type, set);
    }
    set.add(cb);
  };
  const removeWinListener = (type: string, cb: (event: unknown) => void) => {
    windowListeners.get(type)?.delete(cb);
  };
  const dispatchWinEvent = (type: string, event: unknown) => {
    for (const cb of [...(windowListeners.get(type) ?? [])]) {
      cb(event);
    }
  };

  const addDocListener = (type: string, cb: (event: unknown) => void) => {
    let set = docListeners.get(type);
    if (!set) {
      set = new Set();
      docListeners.set(type, set);
    }
    set.add(cb);
  };
  const removeDocListener = (type: string, cb: (event: unknown) => void) => {
    docListeners.get(type)?.delete(cb);
  };
  const dispatchDocEvent = (type: string, event: unknown) => {
    for (const cb of [...(docListeners.get(type) ?? [])]) {
      cb(event);
    }
  };

  const mockDocument = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: addDocListener,
    removeEventListener: removeDocListener,
  };

  const mockIndexedDb = {
    open: () => {
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx: Record<string, unknown> = {
              objectStore: () => ({
                get: (key: string) => {
                  const getReq: Record<string, unknown> = {};
                  queueMicrotask(() => {
                    getReq.result = idbStore.get(key);
                    if (typeof getReq.onsuccess === 'function') {
                      (getReq.onsuccess as () => void)();
                    }
                  });
                  return getReq;
                },
                put: (val: unknown, key: string) => {
                  idbPutCount += 1;
                  idbStore.set(key, val);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
                delete: (key: string) => {
                  idbStore.delete(key);
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
                clear: () => {
                  queueMicrotask(() => {
                    if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                  });
                },
              }),
            };
            return tx;
          },
          close: () => {},
        },
      };
      queueMicrotask(() => {
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  const mockWindow: Record<string, unknown> = {
    setTimeout: (cb: () => void) => {
      const id = nextTimerId++;
      scheduledTimers.set(id, cb);
      return id;
    },
    clearTimeout: (id: number) => {
      scheduledTimers.delete(id);
    },
    addEventListener: addWinListener,
    removeEventListener: removeWinListener,
    dispatchEvent: (evt: { type?: string }) => {
      if (evt?.type) dispatchWinEvent(evt.type, evt);
      return true;
    },
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localWriteCount += 1;
        localMap.set(k, v);
      },
      removeItem: (k: string) => {
        localMap.delete(k);
      },
    },
    ...(withIdb ? { indexedDB: mockIndexedDb } : {}),
    ...(withBroadcastChannel ? { BroadcastChannel: bcHub.MockBroadcastChannel } : {}),
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { window?: unknown }).window = mockWindow;
  (globalThis as { document?: unknown }).document = mockDocument;
  resetCrossTabSyncForTests();

  const restore = () => {
    resetCrossTabSyncForTests();
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  };

  return {
    localMap,
    idbStore,
    scheduledTimers,
    bcHub,
    mockDocument,
    mockWindow,
    dispatchWinEvent,
    dispatchDocEvent,
    getCounts: () => ({ localWriteCount, idbPutCount }),
    resetCounts: () => {
      localWriteCount = 0;
      idbPutCount = 0;
    },
    restore,
  };
}

function createHookHarness() {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  const hooks: Array<
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; current: unknown }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] | null }
    | { kind: 'effect'; entry: EffectEntry }
  > = [];
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const renderHook = (props: Parameters<typeof useSavePersistence>[0]) => {
    let cursor = 0;
    const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
    const dispatcher = {
      useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
        const idx = cursor++;
        if (!hooks[idx]) {
          hooks[idx] = {
            kind: 'state',
            value: typeof initial === 'function' ? (initial as () => T)() : initial,
          };
        }
        const entry = hooks[idx] as { kind: 'state'; value: T };
        const setState = (next: T | ((prev: T) => T)) => {
          entry.value = typeof next === 'function' ? (next as (prev: T) => T)(entry.value) : next;
        };
        return [entry.value, setState];
      },
      useRef<T>(initial: T): { current: T } {
        const idx = cursor++;
        if (!hooks[idx]) hooks[idx] = { kind: 'ref', current: initial };
        return hooks[idx] as { current: T };
      },
      useCallback<T>(fn: T, deps?: readonly unknown[]): T {
        const idx = cursor++;
        const nextDeps = deps ? [...deps] : null;
        const existing = hooks[idx];
        if (existing?.kind === 'callback' && depsEqual(existing.deps, nextDeps)) {
          return existing.fn as T;
        }
        hooks[idx] = { kind: 'callback', fn, deps: nextDeps };
        return fn;
      },
      useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
        const idx = cursor++;
        const nextDeps = deps ? [...deps] : null;
        const existing = hooks[idx];
        if (!existing || existing.kind !== 'effect' || !depsEqual(existing.entry.deps, nextDeps)) {
          const entry: EffectEntry = { effect, deps: nextDeps };
          pendingEffects.push({ idx, entry });
        }
      },
    };
    const prev = internals.H;
    internals.H = dispatcher;
    try {
      return useSavePersistence(props);
    } finally {
      internals.H = prev;
      for (const { idx, entry } of pendingEffects) {
        const prevHook = hooks[idx];
        if (prevHook?.kind === 'effect' && typeof prevHook.entry.cleanup === 'function') {
          prevHook.entry.cleanup();
        }
        entry.cleanup = entry.effect();
        hooks[idx] = { kind: 'effect', entry };
      }
    }
  };

  const unmount = () => {
    for (const hook of hooks) {
      if (hook?.kind === 'effect' && typeof hook.entry.cleanup === 'function') {
        hook.entry.cleanup();
      }
    }
  };

  return { renderHook, unmount };
}

test('R272: coordinator key registry covers primary campaign, tracked targets, and all 10 companion stores', () => {
  assert.equal(CROSS_TAB_STORAGE_KEY_TO_STORE_ID[FM27_STORAGE_KEY], 'campaign');
  assert.equal(CROSS_TAB_STORAGE_KEY_TO_STORE_ID[FM27_TRACKED_TARGETS_KEY], 'trackedTargets');
  for (const entry of COMPANION_STORE_REGISTRY) {
    assert.equal(
      CROSS_TAB_STORAGE_KEY_TO_STORE_ID[entry.storageKey],
      entry.id,
      `missing coordinator key mapping for companion store ${entry.id}`,
    );
  }
  assert.equal(Object.keys(CROSS_TAB_STORAGE_KEY_TO_STORE_ID).length, 19);
});

test('R272: missing syncRevision in legacy v1/v2/v3 backups defaults to 0 and schema rejects invalid revisions', () => {
  assert.equal(readSyncRevision(null), 0);
  assert.equal(readSyncRevision({}), 0);
  assert.equal(readSyncRevision({ syncRevision: -1 }), 0);
  assert.equal(readSyncRevision({ syncRevision: 1.5 }), 0);
  assert.equal(readSyncRevision({ syncRevision: 7 }), 7);

  const migrated = migratePersistedState({
    version: 1,
    lastSyncedAt: '2026-12-01T00:00:00.000Z',
    players: [],
    matches: [],
  });
  assert.ok(migrated);
  assert.equal(readSyncRevision(migrated), 0);

  const invalid = validateStateSchema({
    players: [],
    matches: [],
    syncRevision: -3,
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((err) => err.includes('syncRevision')));
});

test('R272: savePersistedFmState stamps monotonic syncRevision and blocks stale writes before localStorage or IndexedDB', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  try {
    const firstOk = await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));
    assert.equal(firstOk, true);
    assert.equal(readStoredCampaignRevision().revision, 1);

    // Tab A writes revision 2 with updated formation and shortlist
    const tabAOk = await savePersistedFmState(
      makeSnapshot({
        activeShape: '4-2-3-1 DM AM Wide',
        shortlists: [{ id: 's-tab-a', name: 'Tab A Shortlist', playerIds: ['p1'] }] as never,
      }),
      { expectedRevision: 1 },
    );
    assert.equal(tabAOk, true);
    assert.equal(readStoredCampaignRevision().revision, 2);

    // Verify BroadcastChannel payload carries metadata only (no full campaign snapshot)
    const lastBroadcast = env.bcHub.postedMessages.at(-1) as Record<string, unknown>;
    assert.deepEqual(Object.keys(lastBroadcast).sort(), [
      'revision',
      'sourceTabId',
      'storeId',
      'syncedAt',
    ]);
    assert.equal(lastBroadcast.storeId, 'campaign');
    assert.equal(lastBroadcast.revision, 2);

    // Tab B still holds revision 1 and attempts to write stale state
    env.resetCounts();
    let conflictSeen: SaveRevisionConflict | null = null;
    const staleOk = await savePersistedFmState(
      makeSnapshot({
        activeShape: '4-4-2',
        shortlists: [{ id: 's-stale', name: 'Stale', playerIds: [] }] as never,
      }),
      {
        expectedRevision: 1,
        onConflict: (c) => {
          conflictSeen = c;
        },
      },
    );

    assert.equal(staleOk, false);
    assert.ok(conflictSeen);
    assert.equal((conflictSeen as SaveRevisionConflict).expectedRevision, 1);
    assert.equal((conflictSeen as SaveRevisionConflict).storedRevision, 2);
    assert.equal(env.getCounts().localWriteCount, 0, 'stale write must not touch localStorage');
    assert.equal(env.getCounts().idbPutCount, 0, 'stale write must not enqueue IndexedDB write');

    const persisted = loadPersistedFmState();
    assert.equal(persisted?.activeShape, '4-2-3-1 DM AM Wide');
    assert.equal(persisted?.shortlists?.[0]?.id, 's-tab-a');
  } finally {
    env.restore();
  }
});

test('R272: two-tab overwrite protection blocks stale pagehide and hidden visibilitychange flushes', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    // Seed initial revision 1
    await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));
    assert.equal(readStoredCampaignRevision().revision, 1);

    const conflicts: Array<SaveRevisionConflict | null> = [];
    const failures: string[] = [];
    let currentSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });

    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({
          activeShape: saved.activeShape,
          shortlists: saved.shortlists,
        });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onPersistFailed: (reason: string) => failures.push(reason),
      onConflict: (c: SaveRevisionConflict | null) => conflicts.push(c),
    };

    // Mount Tab B (loads rev 1)
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Tab B makes a local edit (debounced timer pending)
    currentSnapshot = makeSnapshot({ activeShape: '4-4-2' });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });

    // Meanwhile Tab A writes rev 2 directly into storage (without BC reaching Tab B yet)
    await savePersistedFmState(
      makeSnapshot({
        activeShape: '3-4-2-1',
        shortlists: [{ id: 's-tab-a', name: 'Tab A Targets', playerIds: ['p1'] }] as never,
      }),
      { force: true },
    );
    assert.equal(readStoredCampaignRevision().revision, 2);

    // Tab B hides -> visibilitychange triggers immediate flush -> MUST be blocked by rev 2
    env.resetCounts();
    env.mockDocument.visibilityState = 'hidden';
    env.dispatchDocEvent('visibilitychange', {});
    env.dispatchWinEvent('pagehide', {});
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(env.getCounts().localWriteCount, 0, 'hidden Tab B must not overwrite Tab A');
    assert.equal(env.getCounts().idbPutCount, 0, 'hidden Tab B must not overwrite IndexedDB');
    assert.equal(failures.length, 0, 'revision conflict must not fire storage-quota failure');
    assert.ok(conflicts.some((c) => c?.storedRevision === 2 && c?.expectedRevision === 1));
    assert.equal(loadPersistedFmState()?.activeShape, '3-4-2-1');
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R272: clean idle tab rehydrates external updates without echo writeback and ignores same-tab messages', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));

    const externalSyncs: ExternalSyncInfo[] = [];
    let currentSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({
          activeShape: saved.activeShape,
          nextFixture: saved.nextFixture,
        });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onExternalSync: (info: ExternalSyncInfo) => externalSyncs.push(info),
    };

    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Same-tab BroadcastChannel message is ignored
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 99,
      sourceTabId: getCrossTabId(),
      syncedAt: new Date().toISOString(),
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(externalSyncs.length, 0, 'same-tab message must be ignored');

    // Tab A writes revision 2 into storage + IDB and broadcasts with a different sourceTabId
    const tabASnapshot: FmHubPersistedState = {
      ...makeSnapshot({ activeShape: '3-4-2-1', nextFixture: 'vs Club Brugge' }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-16T15:00:00.000Z',
      syncRevision: 2,
    };
    env.localMap.set(FM27_STORAGE_KEY, JSON.stringify(tabASnapshot));
    env.idbStore.set(FM27_STORAGE_KEY, tabASnapshot);
    env.resetCounts();

    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 2,
      sourceTabId: 'tab-remote-a',
      syncedAt: tabASnapshot.lastSyncedAt,
    });
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(externalSyncs.length, 1);
    assert.equal(currentSnapshot.activeShape, '3-4-2-1');
    assert.equal(currentSnapshot.nextFixture, 'vs Club Brugge');

    // React commits the externally restored snapshot -> MUST NOT schedule an echo writeback
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    assert.equal(
      env.scheduledTimers.size,
      0,
      'external rehydration must not schedule echo autosave',
    );
    assert.equal(env.getCounts().localWriteCount, 0);
    assert.equal(env.getCounts().idbPutCount, 0);
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R272: dirty tab conflict recovery supports Load Latest and Keep Local with new monotonic revision', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));

    let activeConflict: SaveRevisionConflict | null = null;
    let currentSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({ activeShape: saved.activeShape });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: (c: SaveRevisionConflict | null) => {
        activeConflict = c;
      },
    };

    let api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Tab B starts an unsaved local edit
    currentSnapshot = makeSnapshot({ activeShape: '4-4-2' });
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    assert.equal(env.scheduledTimers.size, 1);

    // Tab A writes revision 2 and broadcasts
    const tabASnapshot: FmHubPersistedState = {
      ...makeSnapshot({ activeShape: '3-4-2-1' }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-16T15:05:00.000Z',
      syncRevision: 2,
    };
    env.localMap.set(FM27_STORAGE_KEY, JSON.stringify(tabASnapshot));
    env.idbStore.set(FM27_STORAGE_KEY, tabASnapshot);

    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 2,
      sourceTabId: 'tab-remote-a',
      syncedAt: tabASnapshot.lastSyncedAt,
    });

    assert.ok(activeConflict, 'dirty tab must raise conflict when external revision arrives');
    assert.equal(
      env.scheduledTimers.size,
      0,
      'pending debounce timer must be cancelled on conflict',
    );

    // Action 1: Load Latest restores Tab A's state and clears conflict without echo writeback
    env.resetCounts();
    const loaded = await api.loadLatestFromStorage();
    assert.equal(loaded, true);
    assert.equal(activeConflict, null);
    assert.equal(currentSnapshot.activeShape, '3-4-2-1');
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    assert.equal(env.scheduledTimers.size, 0);
    assert.equal(env.getCounts().localWriteCount, 0);

    // Trigger a second conflict and resolve via Action 2: Keep Local
    currentSnapshot = makeSnapshot({ activeShape: '4-2-3-1 DM AM Wide' });
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    const tabARev3: FmHubPersistedState = {
      ...makeSnapshot({ activeShape: '4-3-3 DM Wide' }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-16T15:10:00.000Z',
      syncRevision: 3,
    };
    env.localMap.set(FM27_STORAGE_KEY, JSON.stringify(tabARev3));
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 3,
      sourceTabId: 'tab-remote-a',
      syncedAt: tabARev3.lastSyncedAt,
    });
    assert.ok(activeConflict);

    const kept = await api.forceKeepLocal();
    assert.equal(kept, true);
    assert.equal(activeConflict, null);
    assert.equal(readStoredCampaignRevision().revision, 4);
    assert.equal(loadPersistedFmState()?.activeShape, '4-2-3-1 DM AM Wide');
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R272: PwaStatusBanners renders assertive StatusBanner for cross-tab conflict with Load Latest and Keep Local actions', () => {
  const html = renderToStaticMarkup(
    React.createElement(PwaStatusBanners, {
      isOnline: true,
      clubName: 'KVV Zelzate',
      hasLoadedSave: true,
      showCrossTabConflict: true,
      onLoadLatestTabState: () => {},
      onKeepLocalTabState: () => {},
      showUpdateBanner: false,
      onApplyUpdate: () => {},
      onDismissUpdate: () => {},
      showInstallBanner: false,
      canPromptInstall: false,
      isIosSafari: false,
      onPromptInstall: () => {},
      onDismissInstall: () => {},
    }),
  );

  assert.match(html, /data-testid="cross-tab-conflict-banner"/);
  assert.match(html, /role="alert"/);
  assert.match(html, /aria-live="assertive"/);
  assert.match(html, /aria-atomic="true"/);
  assert.match(html, /Autosave paused: another tab saved newer changes/);
  assert.match(html, />Load Latest</);
  assert.match(html, />Keep Local</);
});

test('R272: all 8 companion stores and tracked targets broadcast metadata-only updates and re-read on subscribers', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: false });
  const unsubs: Array<() => void> = [];
  try {
    const receivedByStore = new Map<string, CrossTabSyncMessage[]>();
    const recordMessage = (msg: CrossTabSyncMessage) => {
      const list = receivedByStore.get(msg.storeId) ?? [];
      list.push(msg);
      receivedByStore.set(msg.storeId, list);
    };
    unsubs.push(
      subscribeCrossTabStore('transferPlan', recordMessage),
      subscribeCrossTabStore('personalPlaybook', recordMessage),
    );

    // 1. Transfer plan
    assert.equal(
      savePlanMoves([
        {
          id: 'm1',
          kind: 'sign',
          playerId: null,
          playerName: 'Striker One',
          position: 'FWD',
          age: 22,
          wagePw: 5000,
          fee: 100000,
          note: null,
        },
      ]),
      true,
    );
    assert.equal(loadPlanMoves().length, 1);

    // 2. Contract plan
    const storage = env.mockWindow.localStorage as Storage;
    const contractWrite = writeContractDecision(storage, 'club:zelzate', 'player:p1', 'renew');
    assert.equal(contractWrite.ok, true);
    assert.deepEqual(readContractPlan(storage, 'club:zelzate'), { 'player:p1': 'renew' });

    // 3. Chat history
    assert.equal(
      saveClubChatHistory('club:zelzate', [{ id: 't1', role: 'user', userText: 'Press high' }]),
      true,
    );
    assert.equal(loadClubChatHistory('club:zelzate').length, 1);

    // 4. Personal playbook (also verify subscribePersonalPlaybookUpdates)
    let playbookEvents = 0;
    unsubs.push(
      subscribePersonalPlaybookUpdates(() => {
        playbookEvents += 1;
      }),
    );
    assert.equal(
      writePersonalPlaybookStore({ activePlaybookId: 'high-press-youth', customPlaybooks: [] }).ok,
      true,
    );
    assert.equal(readPersonalPlaybookStore().activePlaybookId, 'high-press-youth');
    assert.equal(playbookEvents, 1);

    // 5. Shortlist agent quotes
    assert.equal(
      writeShortlistAgentQuotes({
        '101': {
          targetUid: 101,
          interest: 'interested',
          dealType: 'free',
          quotedWagePw: 3000,
          quotedFee: 0,
          updatedAt: '2026-12-16',
        },
      }).ok,
      true,
    );
    assert.equal(readShortlistAgentQuotes()['101']?.interest, 'interested');

    // 6. Progression archive
    assert.equal(
      saveProgressionArchive([
        { saveDate: '15/01/2027', clubName: 'Zelzate', players: {} } as never,
      ]).ok,
      true,
    );
    assert.equal(loadProgressionArchive().length, 1);

    // 7. Matchday companion
    assert.equal(
      saveMatchdayCompanionState({
        checkedByFixture: { '15/01/2027::vs Lommel': { c1: true } },
        fixtureOrder: ['15/01/2027::vs Lommel'],
        wakeLockEnabled: true,
      }),
      true,
    );
    assert.equal(loadMatchdayCompanionState().wakeLockEnabled, true);

    // 8. Tracked scout targets
    assert.equal(saveTrackedScoutTargets([{ uid: 777, name: 'Target Alpha' } as never]), true);
    assert.equal(loadTrackedScoutTargets()[0]?.name, 'Target Alpha');

    // 9. Bulk replaceCompanionStores broadcasts all 8 including clubDnaWeights
    assert.equal(
      replaceCompanionStores({
        clubDnaWeights: {
          physicalIntensity: 40,
          technicalSecurity: 30,
          tacticalDiscipline: 20,
          aerialDominance: 10,
        },
      }),
      true,
    );

    await new Promise((resolve) => setTimeout(resolve, 0));

    const postedStoreIds = new Set(
      env.bcHub.postedMessages.map((m) => (m as CrossTabSyncMessage).storeId),
    );
    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.ok(postedStoreIds.has(entry.id), `expected BroadcastChannel post for ${entry.id}`);
    }
    assert.ok(
      postedStoreIds.has('trackedTargets'),
      'expected BroadcastChannel post for trackedTargets',
    );

    // Simulate external peer delivery for transferPlan + personalPlaybook
    env.bcHub.broadcastFromPeer({
      storeId: 'transferPlan',
      revision: 9,
      sourceTabId: 'tab-remote-peer',
      syncedAt: '2026-12-16T16:00:00.000Z',
    });
    env.bcHub.broadcastFromPeer({
      storeId: 'personalPlaybook',
      revision: 9,
      sourceTabId: 'tab-remote-peer',
      syncedAt: '2026-12-16T16:00:00.000Z',
    });
    assert.equal(receivedByStore.get('transferPlan')?.length, 1);
    assert.equal(receivedByStore.get('personalPlaybook')?.length, 1);
    assert.equal(playbookEvents, 2);
  } finally {
    for (const unsub of unsubs) unsub();
    env.restore();
  }
});

test('R272: BroadcastChannel-disabled fallback uses native window storage events for rehydration and companion updates', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: false, withIdb: true });
  const harness = createHookHarness();
  try {
    // Confirm BroadcastChannel is absent
    assert.equal('BroadcastChannel' in env.mockWindow, false);

    // Seed initial revision 1
    await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));
    assert.equal(readStoredCampaignRevision().revision, 1);

    let currentSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });
    const externalSyncs: ExternalSyncInfo[] = [];
    const companionHits: string[] = [];

    const unsubPlan = subscribeCrossTabStore('transferPlan', () =>
      companionHits.push('transferPlan'),
    );
    const unsubTracked = subscribeCrossTabStore('trackedTargets', () =>
      companionHits.push('trackedTargets'),
    );

    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({ activeShape: saved.activeShape });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onExternalSync: (info: ExternalSyncInfo) => externalSyncs.push(info),
    };

    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Another tab writes revision 2 into localStorage + IDB and browser fires `storage` event
    const remoteState: FmHubPersistedState = {
      ...makeSnapshot({ activeShape: '4-2-3-1 DM AM Wide' }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-16T17:00:00.000Z',
      syncRevision: 2,
    };
    const serialized = JSON.stringify(remoteState);
    env.localMap.set(FM27_STORAGE_KEY, serialized);
    env.idbStore.set(FM27_STORAGE_KEY, remoteState);
    env.idbStore.delete(FM27_HYDRATED_SAVE_KEY);
    env.resetCounts();

    env.dispatchWinEvent('storage', {
      key: FM27_STORAGE_KEY,
      newValue: serialized,
    });
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(
      externalSyncs.length,
      1,
      'storage event fallback must trigger campaign rehydration',
    );
    assert.equal(currentSnapshot.activeShape, '4-2-3-1 DM AM Wide');

    // No echo writeback on commit
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    assert.equal(env.scheduledTimers.size, 0);
    assert.equal(env.getCounts().localWriteCount, 0);

    // Companion & tracked target storage events also fire subscribers without BroadcastChannel
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_transfer_plan_v1',
      newValue: JSON.stringify({ version: 1, moves: [] }),
    });
    env.dispatchWinEvent('storage', {
      key: FM27_TRACKED_TARGETS_KEY,
      newValue: JSON.stringify([]),
    });
    assert.deepEqual(companionHits, ['transferPlan', 'trackedTargets']);

    // Publishing with BroadcastChannel disabled does not throw
    const msg = publishCrossTabUpdate('chatHistory');
    assert.equal(msg.storeId, 'chatHistory');

    unsubPlan();
    unsubTracked();
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R423: clearPersistedFmState emits explicit clear action and resets clean sibling tab without echo writeback or residual keys', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));
    assert.equal(readStoredCampaignRevision().revision, 1);

    let currentSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });
    let externalClearCalls = 0;
    const conflicts: Array<SaveRevisionConflict | null> = [];
    const emptySnapshot = (): PersistableSnapshot => ({
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      staff: [],
      recruitmentCases: [],
      shortlists: [],
      hydratedFmSave: null,
    });

    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({ activeShape: saved.activeShape });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: (c: SaveRevisionConflict | null) => conflicts.push(c),
      onExternalClear: () => {
        externalClearCalls += 1;
        currentSnapshot = emptySnapshot();
      },
    };

    // Mount clean sibling Tab A at revision 1
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Verify clearPersistedFmState wipes storage and emits explicit action: 'clear'
    env.bcHub.postedMessages.length = 0;
    await clearPersistedFmState();
    assert.equal(env.localMap.size, 0, 'localStorage must have zero residual keys after clear');
    assert.equal(env.idbStore.size, 0, 'IndexedDB must have zero residual keys after clear');

    const clearBroadcast = env.bcHub.postedMessages.find(
      (m) => (m as CrossTabSyncMessage).storeId === 'campaign',
    ) as CrossTabSyncMessage | undefined;
    assert.ok(clearBroadcast, 'clearPersistedFmState must broadcast campaign clear message');
    assert.equal(clearBroadcast.revision, 0);
    assert.equal(clearBroadcast.action, 'clear');

    // Deliver the peer clear broadcast to clean Tab A (and a duplicate clear from double teardown)
    env.resetCounts();
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 0,
      sourceTabId: 'tab-remote-b',
      syncedAt: new Date().toISOString(),
      action: 'clear',
    });
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 0,
      sourceTabId: 'tab-remote-b',
      syncedAt: new Date().toISOString(),
      action: 'clear',
    });
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(externalClearCalls, 1, 'clean sibling tab must invoke onExternalClear once');
    assert.equal(currentSnapshot.players.length, 0);
    assert.equal(
      conflicts.filter(Boolean).length,
      0,
      'clean tab clear must not raise conflict banner',
    );

    // Committing cleared empty state must trigger zero echo writes
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    assert.equal(env.scheduledTimers.size, 0);
    assert.equal(env.getCounts().localWriteCount, 0);
    assert.equal(env.getCounts().idbPutCount, 0);
    assert.equal(env.localMap.size, 0);

    // A brand-new campaign later in Tab A saves cleanly from revision 0 without false conflict
    currentSnapshot = makeSnapshot({ activeShape: '3-4-2-1' });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    assert.equal(env.scheduledTimers.size, 1);
    for (const cb of [...env.scheduledTimers.values()]) cb();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(conflicts.filter(Boolean).length, 0);
    assert.equal(readStoredCampaignRevision().revision, 1);
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R423: empty window storage events emit explicit clear action when BroadcastChannel is disabled', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: false, withIdb: true });
  const harness = createHookHarness();
  try {
    await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));

    const observedMessages: CrossTabSyncMessage[] = [];
    const unsubCampaign = subscribeCrossTabStore('campaign', (msg) => observedMessages.push(msg));

    let currentSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });
    let externalClearCalls = 0;
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({ activeShape: saved.activeShape });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onExternalClear: () => {
        externalClearCalls += 1;
        currentSnapshot = {
          ...currentSnapshot,
          players: [],
          matches: [],
          staff: [],
          recruitmentCases: [],
          shortlists: [],
        };
      },
    };

    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Another tab removes the campaign key -> browser fires storage event with newValue: null
    env.localMap.clear();
    env.idbStore.clear();
    env.dispatchWinEvent('storage', { key: FM27_STORAGE_KEY, newValue: null });
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(observedMessages.at(-1)?.action, 'clear');
    assert.equal(observedMessages.at(-1)?.revision, 0);
    assert.equal(externalClearCalls, 1);

    // localStorage.clear() (key: null) also emits action: 'clear'
    env.dispatchWinEvent('storage', { key: null, newValue: null });
    assert.equal(observedMessages.at(-1)?.action, 'clear');
    assert.equal(observedMessages.at(-1)?.revision, 0);

    unsubCampaign();
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R423: dirty sibling tab pauses on external clear, supports Load Latest on empty store and Keep Local with force', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));
    assert.equal(readStoredCampaignRevision().revision, 1);

    let activeConflict: SaveRevisionConflict | null = null;
    let externalClearCalls = 0;
    let currentSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({ activeShape: saved.activeShape });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: (c: SaveRevisionConflict | null) => {
        activeConflict = c;
      },
      onExternalClear: () => {
        externalClearCalls += 1;
        currentSnapshot = {
          ...currentSnapshot,
          players: [],
          matches: [],
          staff: [],
          recruitmentCases: [],
          shortlists: [],
        };
      },
    };

    let api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Dirty local edit schedules debounce timer
    currentSnapshot = makeSnapshot({ activeShape: '4-4-2' });
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    assert.equal(env.scheduledTimers.size, 1);

    // Tab B clears browser storage and broadcasts clear
    env.localMap.clear();
    env.idbStore.clear();
    env.resetCounts();
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 0,
      sourceTabId: 'tab-remote-b',
      syncedAt: new Date().toISOString(),
      action: 'clear',
    });

    assert.ok(activeConflict, 'dirty tab must raise conflict on external clear');
    assert.equal((activeConflict as SaveRevisionConflict).reason, 'storage_cleared');
    assert.equal((activeConflict as SaveRevisionConflict).expectedRevision, 1);
    assert.equal((activeConflict as SaveRevisionConflict).storedRevision, 0);
    assert.equal(env.scheduledTimers.size, 0, 'pending debounce timer must be cancelled');
    assert.equal(env.getCounts().localWriteCount, 0);
    assert.equal(externalClearCalls, 0, 'dirty tab must not auto-wipe before user chooses');

    // Verify PwaStatusBanners renders clear-specific conflict copy
    const clearBannerHtml = renderToStaticMarkup(
      React.createElement(PwaStatusBanners, {
        isOnline: true,
        clubName: 'KVV Zelzate',
        hasLoadedSave: true,
        showCrossTabConflict: true,
        crossTabConflictReason: 'storage_cleared',
        onLoadLatestTabState: () => {},
        onKeepLocalTabState: () => {},
        showUpdateBanner: false,
        onApplyUpdate: () => {},
        onDismissUpdate: () => {},
        showInstallBanner: false,
        canPromptInstall: false,
        isIosSafari: false,
        onPromptInstall: () => {},
        onDismissInstall: () => {},
      }),
    );
    assert.match(clearBannerHtml, /Autosave paused: saved data was cleared in another tab/);
    assert.match(clearBannerHtml, />Load Latest</);
    assert.match(clearBannerHtml, />Keep Local</);

    // Path 1: User chooses Load Latest on empty store -> clears in-memory state & prevents resurrection
    const loaded = await api.loadLatestFromStorage();
    assert.equal(loaded, false);
    assert.equal(activeConflict, null);
    assert.equal(externalClearCalls, 1);
    assert.equal(currentSnapshot.players.length, 0);
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    assert.equal(env.scheduledTimers.size, 0);
    assert.equal(env.localMap.size, 0);

    // Path 2: Re-populate rev 1, edit locally, clear externally, then choose Keep Local (force: true)
    await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }));
    api.syncKnownRevision(1);
    currentSnapshot = makeSnapshot({ activeShape: '4-2-3-1 DM AM Wide' });
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    env.localMap.clear();
    env.idbStore.clear();
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 0,
      sourceTabId: 'tab-remote-b',
      syncedAt: new Date().toISOString(),
      action: 'clear',
    });
    assert.equal((activeConflict as SaveRevisionConflict | null)?.reason, 'storage_cleared');

    const kept = await api.forceKeepLocal();
    assert.equal(kept, true);
    assert.equal(activeConflict, null);
    assert.equal(readStoredCampaignRevision().revision, 2);
    assert.equal(loadPersistedFmState()?.activeShape, '4-2-3-1 DM AM Wide');
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R423: missed-broadcast save with expectedRevision > 0 is rejected on empty store while expectedRevision === 0 saves cleanly', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    // 1. Direct savePersistedFmState rejection when expectedRevision: 5 meets empty localStorage
    let directConflict: SaveRevisionConflict | null = null;
    env.resetCounts();
    const blocked = await savePersistedFmState(makeSnapshot({ activeShape: '4-4-2' }), {
      expectedRevision: 5,
      onConflict: (c) => {
        directConflict = c;
      },
    });
    assert.equal(blocked, false);
    assert.ok(directConflict);
    assert.equal((directConflict as SaveRevisionConflict).expectedRevision, 5);
    assert.equal((directConflict as SaveRevisionConflict).storedRevision, 0);
    assert.equal((directConflict as SaveRevisionConflict).storedSyncedAt, null);
    assert.equal((directConflict as SaveRevisionConflict).reason, 'storage_cleared');
    assert.equal(
      env.getCounts().localWriteCount,
      0,
      'blocked save must write nothing to localStorage',
    );
    assert.equal(env.getCounts().idbPutCount, 0, 'blocked save must write nothing to IndexedDB');
    assert.equal(env.localMap.size, 0);

    // 2. Fresh tab (expectedRevision: 0) saves cleanly with no false conflict
    let freshConflict: SaveRevisionConflict | null = null;
    const freshSaved = await savePersistedFmState(makeSnapshot({ activeShape: '4-3-3 DM Wide' }), {
      expectedRevision: 0,
      onConflict: (c) => {
        freshConflict = c;
      },
    });
    assert.equal(freshSaved, true);
    assert.equal(freshConflict, null);
    assert.equal(readStoredCampaignRevision().revision, 1);

    // 3. Backgrounded tab misses broadcast, edits stale screen, and autosave flush is rejected
    let hookConflict: SaveRevisionConflict | null = null;
    const hookFailures: string[] = [];
    let currentSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({ activeShape: saved.activeShape });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onPersistFailed: (reason: string) => hookFailures.push(reason),
      onConflict: (c: SaveRevisionConflict | null) => {
        hookConflict = c;
      },
    };

    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Another tab wipes storage without delivering broadcast to Tab A
    env.localMap.clear();
    env.idbStore.clear();
    env.resetCounts();

    // Tab A edits stale screen and flushes
    currentSnapshot = makeSnapshot({ activeShape: '3-4-2-1' });
    harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    for (const cb of [...env.scheduledTimers.values()]) cb();
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(
      env.getCounts().localWriteCount,
      0,
      'missed-broadcast edit must not resurrect data',
    );
    assert.equal(env.getCounts().idbPutCount, 0);
    assert.equal(hookFailures.length, 0, 'conflict must not trigger quota failure toast');
    assert.equal((hookConflict as SaveRevisionConflict | null)?.reason, 'storage_cleared');
    assert.equal(env.localMap.size, 0);
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R423: Demo Mode stays isolated from cross-tab clear broadcasts', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    let externalClearCalls = 0;
    let conflictCalls = 0;
    const demoSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide' });
    const handlers = {
      isDemoMode: true,
      onRestore: () => {},
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: () => {
        conflictCalls += 1;
      },
      onExternalClear: () => {
        externalClearCalls += 1;
      },
    };

    harness.renderHook({ ...handlers, snapshot: demoSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 0,
      sourceTabId: 'tab-remote-b',
      syncedAt: new Date().toISOString(),
      action: 'clear',
    });
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(externalClearCalls, 0, 'Demo Mode must ignore cross-tab clear events');
    assert.equal(conflictCalls, 0, 'Demo Mode must not raise conflicts on cross-tab clear');
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R427: failed backup restore emits zero forward BroadcastChannel messages and publishes rollback invalidations that converge peer tabs within 100ms', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // Seed Club Alpha across campaign, trackedTargets, and a companion store
    assert.equal(
      await savePersistedFmState(
        makeSnapshot({ activeShape: '4-3-3 DM Wide', nextFixture: 'vs Alpha' }),
      ),
      true,
    );
    assert.equal(saveTrackedScoutTargets([{ uid: 1, name: 'Alpha Target' } as never]), true);
    assert.equal(
      replaceCompanionStores({
        clubDnaWeights: {
          physicalIntensity: 40,
          technicalSecurity: 30,
          tacticalDiscipline: 20,
          aerialDominance: 10,
        },
      }),
      true,
    );

    // Default callers without silentCrossTab must still broadcast
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(
      env.bcHub.postedMessages.length >= 2 + COMPANION_STORE_REGISTRY.length,
      'default writers must preserve BroadcastChannel notifications when silentCrossTab is omitted',
    );

    // Mount a clean peer tab synced to Club Alpha (rev 1)
    let peerSnapshot = makeSnapshot({ activeShape: '4-3-3 DM Wide', nextFixture: 'vs Alpha' });
    const peerExternalSyncs: ExternalSyncInfo[] = [];
    const peerCompanionHits: string[] = [];
    const unsubDna = subscribeCrossTabStore('clubDnaWeights', () => {
      peerCompanionHits.push('clubDnaWeights');
    });
    const unsubTracked = subscribeCrossTabStore('trackedTargets', () => {
      peerCompanionHits.push('trackedTargets');
    });
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        peerSnapshot = makeSnapshot({
          activeShape: saved.activeShape,
          nextFixture: saved.nextFixture,
        });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onExternalSync: (info: ExternalSyncInfo) => peerExternalSyncs.push(info),
    };
    harness.renderHook({ ...handlers, snapshot: peerSnapshot });
    harness.renderHook({ ...handlers, snapshot: peerSnapshot });
    await new Promise((r) => setTimeout(r, 25));

    // Clear posted messages and intercept companion store write to fail mid-restore
    env.bcHub.postedMessages.length = 0;
    const mockStorage = env.mockWindow.localStorage as Storage;
    const baseSetItem = mockStorage.setItem;
    let postedDuringForwardWrites = -1;
    let failCompanionWrite = true;
    mockStorage.setItem = (key: string, val: string) => {
      if (failCompanionWrite && key === 'fm27_club_dna_weights_v3') {
        // Capture how many BroadcastChannel messages were posted BEFORE the failure
        postedDuringForwardWrites = env.bcHub.postedMessages.length;
        failCompanionWrite = false;
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      baseSetItem(key, val);
    };

    const result = await commitFmStateBackup({
      state: {
        ...makeSnapshot({ activeShape: '3-4-2-1', nextFixture: 'vs Beta Rejected' }),
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2026-12-17T12:00:00.000Z',
      },
      trackedScoutTargets: [{ uid: 2, name: 'Beta Target' } as never],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: {
        clubDnaWeights: {
          physicalIntensity: 10,
          technicalSecurity: 10,
          tacticalDiscipline: 40,
          aerialDominance: 40,
        },
      },
      backupFormatVersion: 3,
    });

    assert.equal(result.ok, false);
    assert.equal(result.error, 'storage_write_failed');
    assert.equal(
      postedDuringForwardWrites,
      0,
      'failed restore must emit zero forward BroadcastChannel messages before failure',
    );

    // Rollback invalidations must be emitted for campaign, trackedTargets, and all 14 companion stores
    const posted = env.bcHub.postedMessages as CrossTabSyncMessage[];
    const postedIds = new Set(posted.map((m) => m.storeId));
    assert.equal(postedIds.has('campaign'), true);
    assert.equal(postedIds.has('trackedTargets'), true);
    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.equal(postedIds.has(entry.id), true, `rollback must invalidate ${entry.id}`);
    }
    const campaignRollbackMsg = posted.find((m) => m.storeId === 'campaign');
    assert.ok(campaignRollbackMsg);
    assert.equal(
      campaignRollbackMsg.action,
      'rollback',
      'rollback campaign invalidation must emit explicit rollback action',
    );
    assert.equal(
      campaignRollbackMsg.revision,
      1,
      'rollback campaign invalidation must carry the true restored previousCoreRevision',
    );

    // Simulate a peer tab that observed Club Beta mid-flight (rev 2), then receives the rollback
    // BroadcastChannel messages from the restoring tab within the 100ms window
    const midFlightBeta: FmHubPersistedState = {
      ...makeSnapshot({ activeShape: '3-4-2-1', nextFixture: 'vs Beta Rejected' }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-17T12:00:00.000Z',
      syncRevision: 2,
    };
    const alphaRaw = env.localMap.get(FM27_STORAGE_KEY)!;
    const alphaIdb = env.idbStore.get(FM27_STORAGE_KEY);
    // Briefly simulate peer reading mid-flight Beta at rev 2
    env.localMap.set(FM27_STORAGE_KEY, JSON.stringify(midFlightBeta));
    env.idbStore.set(FM27_STORAGE_KEY, midFlightBeta);
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 2,
      sourceTabId: 'tab-restorer',
      syncedAt: midFlightBeta.lastSyncedAt,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(peerSnapshot.nextFixture, 'vs Beta Rejected');

    // Now restore storage to rolled-back Alpha and deliver the rollback messages immediately (<100ms)
    env.localMap.set(FM27_STORAGE_KEY, alphaRaw);
    env.idbStore.set(FM27_STORAGE_KEY, alphaIdb);
    for (const msg of posted) {
      env.bcHub.broadcastFromPeer({ ...msg, sourceTabId: 'tab-restorer' });
    }
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(
      peerSnapshot.nextFixture,
      'vs Alpha',
      'peer tab must converge back to prior club after rollback invalidation even within 100ms',
    );
    assert.ok(peerCompanionHits.includes('trackedTargets'));
    assert.ok(peerCompanionHits.includes('clubDnaWeights'));

    unsubDna();
    unsubTracked();
  } finally {
    console.warn = originalWarn;
    harness.unmount();
    env.restore();
  }
});

test('R427: successful backup restore emits one coordinated cross-tab batch across campaign, trackedTargets, and all 14 companion stores only after all steps succeed', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  try {
    await savePersistedFmState(
      makeSnapshot({ activeShape: '4-3-3 DM Wide', nextFixture: 'vs Alpha' }),
    );
    env.bcHub.postedMessages.length = 0;

    let messagesPostedDuringWrites = 0;
    const mockStorage = env.mockWindow.localStorage as Storage;
    const baseSetItem = mockStorage.setItem;
    mockStorage.setItem = (key: string, val: string) => {
      if (env.bcHub.postedMessages.length > 0) {
        messagesPostedDuringWrites += 1;
      }
      baseSetItem(key, val);
    };

    const result = await commitFmStateBackup({
      state: {
        ...makeSnapshot({ activeShape: '4-2-3-1 DM AM Wide', nextFixture: 'vs Restored Club' }),
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2026-12-17T13:00:00.000Z',
      },
      trackedScoutTargets: [{ uid: 55, name: 'Restored Target' } as never],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: {
        clubDnaWeights: {
          physicalIntensity: 35,
          technicalSecurity: 25,
          tacticalDiscipline: 25,
          aerialDominance: 15,
        },
      },
      backupFormatVersion: 3,
    });

    assert.equal(result.ok, true);
    assert.equal(result.persisted, true);
    assert.equal(
      messagesPostedDuringWrites,
      0,
      'zero BroadcastChannel messages may be posted while localStorage writes are still in progress',
    );

    const posted = env.bcHub.postedMessages as CrossTabSyncMessage[];
    assert.equal(
      posted.length,
      4 + COMPANION_STORE_REGISTRY.length,
      'successful restore must broadcast exactly once per coordinated store (including IDB stores)',
    );
    const postedIds = new Set(posted.map((m) => m.storeId));
    assert.equal(postedIds.has('campaign'), true);
    assert.equal(postedIds.has('trackedTargets'), true);
    assert.equal(postedIds.has('snapshotHistory'), true);
    assert.equal(postedIds.has('chronicleChapters'), true);
    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.equal(postedIds.has(entry.id), true, `batch must include ${entry.id}`);
    }
    assert.equal(loadPersistedFmState()?.nextFixture, 'vs Restored Club');
    assert.deepEqual(
      loadTrackedScoutTargets().map((t) => t.name),
      ['Restored Target'],
    );
  } finally {
    env.restore();
  }
});

test('R469: storage event uses FM27_STORAGE_META_KEY fast path without parsing full campaign payload and falls back on mismatch', () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: false });
  try {
    const received: CrossTabSyncMessage[] = [];
    const unsubscribe = subscribeCrossTabStore('campaign', (msg) => received.push(msg));

    const payload = JSON.stringify({
      version: 1,
      syncRevision: 7,
      lastSyncedAt: '2026-12-17T14:00:00.000Z',
      saveDate: '17/12/2026',
      players: Array.from({ length: 10 }, (_, i) => ({ id: `p-${i}`, name: `Player ${i}` })),
    });
    const metaPayload = JSON.stringify({
      syncRevision: 7,
      lastSyncedAt: '2026-12-17T14:00:00.000Z',
      payloadLength: payload.length,
    });
    env.localMap.set(FM27_STORAGE_KEY, payload);
    env.localMap.set(FM27_STORAGE_META_KEY, metaPayload);

    const parsedInputs: string[] = [];
    const origParse = JSON.parse;
    JSON.parse = ((
      text: string,
      reviver?: (this: unknown, key: string, value: unknown) => unknown,
    ) => {
      parsedInputs.push(text);
      return origParse(text, reviver);
    }) as typeof JSON.parse;
    try {
      env.dispatchWinEvent('storage', { key: FM27_STORAGE_KEY, newValue: payload });
      assert.equal(received.length, 1);
      assert.equal(received[0].revision, 7);
      assert.equal(received[0].syncedAt, '2026-12-17T14:00:00.000Z');
      assert.deepEqual(
        parsedInputs,
        [metaPayload],
        'storage event fast path must parse only FM27_STORAGE_META_KEY',
      );
    } finally {
      JSON.parse = origParse;
    }

    // Mismatched payloadLength falls back to parsing event.newValue
    const newerPayload = JSON.stringify({
      version: 1,
      syncRevision: 8,
      lastSyncedAt: '2026-12-17T15:00:00.000Z',
      saveDate: '18/12/2026',
    });
    env.dispatchWinEvent('storage', { key: FM27_STORAGE_KEY, newValue: newerPayload });
    assert.equal(received.length, 2);
    assert.equal(received[1].revision, 8);
    assert.equal(received[1].syncedAt, '2026-12-17T15:00:00.000Z');

    unsubscribe();
  } finally {
    env.restore();
  }
});

test('R483: forceKeepLocal rewrites IndexedDB hydratedFmSave after external clear, after external import, and deletes it when kept local state has hydratedFmSave: null', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    const clubAHydrated = {
      saveDateLabel: '18/12/2026',
      updatedSquad: [{ id: 'p-a1', name: 'Club A Keeper' }],
      decodedPayload: { meta: { clubName: 'Club Alpha' } },
    } as unknown as PersistableSnapshot['hydratedFmSave'];

    const clubBHydrated = {
      saveDateLabel: '20/12/2026',
      updatedSquad: [{ id: 'p-b1', name: 'Club B Striker' }],
      decodedPayload: { meta: { clubName: 'Club Beta' } },
    } as unknown as PersistableSnapshot['hydratedFmSave'];

    // Seed Club Alpha in localStorage + IndexedDB
    assert.equal(
      await savePersistedFmState(
        makeSnapshot({
          clubName: 'Club Alpha',
          nextFixture: 'vs Alpha Opponent',
          hydratedFmSave: clubAHydrated,
        }),
      ),
      true,
    );

    const conflictState: { current: SaveRevisionConflict | null } = { current: null };
    const getConflict = () => conflictState.current;
    let currentSnapshot = makeSnapshot({
      clubName: 'Club Alpha',
      nextFixture: 'vs Alpha Opponent',
      hydratedFmSave: clubAHydrated,
    });
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        currentSnapshot = makeSnapshot({
          clubName: saved.clubName,
          nextFixture: saved.nextFixture,
          hydratedFmSave: saved.hydratedFmSave,
        });
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: (c: SaveRevisionConflict | null) => {
        conflictState.current = c;
      },
    };

    let api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    await new Promise((r) => setTimeout(r, 25));
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });

    // Tab A makes a local edit keeping the same hydratedFmSave object reference
    currentSnapshot = { ...currentSnapshot, nextFixture: 'vs Alpha Edited' };
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });

    // Case 1: Another tab externally clears storage (both localStorage and IndexedDB)
    env.localMap.clear();
    env.idbStore.clear();
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 0,
      action: 'clear',
      sourceTabId: 'tab-remote-clear',
      syncedAt: '2026-12-18T10:00:00.000Z',
    });
    assert.equal(getConflict()?.reason, 'storage_cleared');

    // User clicks Keep Local -> must rewrite FM27_HYDRATED_SAVE_KEY even though ref matches lastPersistedHydratedRef
    assert.equal(await api.forceKeepLocal(), true);
    assert.equal(getConflict(), null);
    const reloadedAfterClear = await loadPersistedFmStateFromIndexedDb();
    assert.equal(reloadedAfterClear?.clubName, 'Club Alpha');
    assert.equal(reloadedAfterClear?.nextFixture, 'vs Alpha Edited');
    assert.equal(
      (reloadedAfterClear?.hydratedFmSave?.decodedPayload as { meta?: { clubName?: string } })?.meta
        ?.clubName,
      'Club Alpha',
      'forceKeepLocal after external clear must restore Club Alpha hydratedFmSave in IndexedDB',
    );

    // Case 2: Another tab imports Club Beta (overwriting IndexedDB FM27_HYDRATED_SAVE_KEY)
    currentSnapshot = { ...currentSnapshot, nextFixture: 'vs Alpha Edited Again' };
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });
    const clubBRecord: FmHubPersistedState = {
      ...makeSnapshot({
        clubName: 'Club Beta',
        nextFixture: 'vs Beta Opponent',
        hydratedFmSave: null,
      }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-18T10:05:00.000Z',
      syncRevision: readStoredCampaignRevision().revision + 1,
      localStorageCompacted: true,
    };
    env.localMap.set(FM27_STORAGE_KEY, JSON.stringify(clubBRecord));
    env.idbStore.set(FM27_STORAGE_KEY, { ...clubBRecord, localStorageCompacted: undefined });
    env.idbStore.set(FM27_HYDRATED_SAVE_KEY, clubBHydrated);
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: clubBRecord.syncRevision!,
      sourceTabId: 'tab-remote-import',
      syncedAt: clubBRecord.lastSyncedAt,
    });
    assert.equal(getConflict()?.reason, 'newer_revision');

    // User clicks Keep Local -> must overwrite Club Beta's FM27_HYDRATED_SAVE_KEY with Club Alpha's
    assert.equal(await api.forceKeepLocal(), true);
    const reloadedAfterImport = await loadPersistedFmStateFromIndexedDb();
    assert.equal(reloadedAfterImport?.clubName, 'Club Alpha');
    assert.equal(
      (reloadedAfterImport?.hydratedFmSave?.decodedPayload as { meta?: { clubName?: string } })
        ?.meta?.clubName,
      'Club Alpha',
      'forceKeepLocal after external import must overwrite other club hydratedFmSave in IndexedDB',
    );

    // Case 3: Local tab has hydratedFmSave: null, another tab wrote Club Beta's hydratedFmSave
    currentSnapshot = makeSnapshot({
      clubName: 'Manual Club',
      nextFixture: 'vs Manual Opponent',
      hydratedFmSave: null,
    });
    assert.equal(await savePersistedFmState(currentSnapshot, { force: true }), true);
    api = harness.renderHook({ ...handlers, snapshot: currentSnapshot });

    // Simulate another tab putting Club Beta's hydratedFmSave into IndexedDB while this tab's lastPersistedHydratedRef is null
    env.idbStore.set(FM27_HYDRATED_SAVE_KEY, clubBHydrated);
    env.localMap.set(
      FM27_STORAGE_KEY,
      JSON.stringify({
        ...clubBRecord,
        syncRevision: readStoredCampaignRevision().revision + 1,
      }),
    );
    assert.equal(await api.forceKeepLocal(), true);
    assert.equal(
      env.idbStore.has(FM27_HYDRATED_SAVE_KEY),
      false,
      'forceKeepLocal with hydratedFmSave: null must delete FM27_HYDRATED_SAVE_KEY from IndexedDB',
    );
    const reloadedNullHydrated = await loadPersistedFmStateFromIndexedDb();
    assert.equal(reloadedNullHydrated?.clubName, 'Manual Club');
    assert.equal(reloadedNullHydrated?.hydratedFmSave, null);
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R487: clean sibling tab applies rev+1 and rev+2 saves after rollback while dirty sibling tab raises conflict banner', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const harness = createHookHarness();
  try {
    // Seed initial Campaign Alpha at rev 1
    const alphaSnapshot = makeSnapshot({
      clubName: 'Club Alpha',
      activeShape: '4-3-3 DM Wide',
      nextFixture: 'vs Alpha R1',
    });
    assert.equal(await savePersistedFmState(alphaSnapshot), true);
    assert.equal(readStoredCampaignRevision().revision, 1);

    let peerSnapshot = makeSnapshot({ nextFixture: 'vs Boot' });
    let lastConflict: SaveRevisionConflict | null = null;
    const handlers = {
      onRestore: (state: FmHubPersistedState) => {
        peerSnapshot = { ...peerSnapshot, nextFixture: state.nextFixture };
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: (c: SaveRevisionConflict | null) => {
        if (c) lastConflict = c;
      },
    };
    harness.renderHook({ ...handlers, snapshot: peerSnapshot });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(peerSnapshot.nextFixture, 'vs Alpha R1');

    // Peer briefly observes mid-flight Beta at rev 2, then Tab A rolls back to rev 1
    const alphaRaw = env.localMap.get(FM27_STORAGE_KEY)!;
    const alphaMeta = env.localMap.get('fm27_command_hub_state_meta_v1')!;
    const alphaIdb = env.idbStore.get(FM27_STORAGE_KEY);
    const midFlightBeta: FmHubPersistedState = {
      ...makeSnapshot({ nextFixture: 'vs Beta MidFlight' }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-18T10:00:00.000Z',
      syncRevision: 2,
    };
    env.localMap.set(FM27_STORAGE_KEY, JSON.stringify(midFlightBeta));
    env.idbStore.set(FM27_STORAGE_KEY, midFlightBeta);
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 2,
      sourceTabId: 'tab-restorer',
      syncedAt: midFlightBeta.lastSyncedAt,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(peerSnapshot.nextFixture, 'vs Beta MidFlight');

    // Roll storage back to rev 1 and broadcast explicit rollback action at rev 1
    env.localMap.set(FM27_STORAGE_KEY, alphaRaw);
    env.localMap.set('fm27_command_hub_state_meta_v1', alphaMeta);
    env.idbStore.set(FM27_STORAGE_KEY, alphaIdb);
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 1,
      sourceTabId: 'tab-restorer',
      syncedAt: '2026-12-18T10:01:00.000Z',
      action: 'rollback',
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(peerSnapshot.nextFixture, 'vs Alpha R1');

    // Next save at previousCoreRevision + 1 (rev 2) must apply immediately
    const saveRev2: FmHubPersistedState = {
      ...makeSnapshot({ nextFixture: 'vs Alpha R2' }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-18T10:02:00.000Z',
      syncRevision: 2,
    };
    env.localMap.set(FM27_STORAGE_KEY, JSON.stringify(saveRev2));
    env.localMap.set(
      'fm27_command_hub_state_meta_v1',
      JSON.stringify({
        syncRevision: 2,
        lastSyncedAt: saveRev2.lastSyncedAt,
        payloadLength: JSON.stringify(saveRev2).length,
      }),
    );
    env.idbStore.set(FM27_STORAGE_KEY, saveRev2);
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 2,
      sourceTabId: 'tab-restorer',
      syncedAt: saveRev2.lastSyncedAt,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(peerSnapshot.nextFixture, 'vs Alpha R2');

    // Next save at previousCoreRevision + 2 (rev 3) must also apply immediately
    const saveRev3: FmHubPersistedState = {
      ...makeSnapshot({ nextFixture: 'vs Alpha R3' }),
      version: 1,
      schemaVersion: 3,
      lastSyncedAt: '2026-12-18T10:03:00.000Z',
      syncRevision: 3,
    };
    env.localMap.set(FM27_STORAGE_KEY, JSON.stringify(saveRev3));
    env.localMap.set(
      'fm27_command_hub_state_meta_v1',
      JSON.stringify({
        syncRevision: 3,
        lastSyncedAt: saveRev3.lastSyncedAt,
        payloadLength: JSON.stringify(saveRev3).length,
      }),
    );
    env.idbStore.set(FM27_STORAGE_KEY, saveRev3);
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 3,
      sourceTabId: 'tab-restorer',
      syncedAt: saveRev3.lastSyncedAt,
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(peerSnapshot.nextFixture, 'vs Alpha R3');

    // Commit the restored R3 snapshot so pendingRestoreSkipRef clears (as React does on onRestore),
    // then render a dirty local edit and deliver a rollback message.
    harness.renderHook({ ...handlers, snapshot: peerSnapshot });
    peerSnapshot = { ...peerSnapshot, nextFixture: 'vs Local Unsaved Edit' };
    harness.renderHook({ ...handlers, snapshot: peerSnapshot });
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 1,
      sourceTabId: 'tab-restorer',
      syncedAt: '2026-12-18T10:04:00.000Z',
      action: 'rollback',
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(
      peerSnapshot.nextFixture,
      'vs Local Unsaved Edit',
      'dirty sibling tab must not overwrite local edits on rollback',
    );
    assert.ok(lastConflict, 'dirty sibling tab must surface conflict banner on rollback');
  } finally {
    harness.unmount();
    env.restore();
  }
});

test('R487: commitFmStateBackup frees newly written localStorage keys before restoring core, meta, trackedTargets, and companion keys', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // Seed Campaign A core + trackedTargets + chatHistory
    const alphaSnapshot = makeSnapshot({ clubName: 'Club Alpha', nextFixture: 'vs Alpha' });
    assert.equal(await savePersistedFmState(alphaSnapshot), true);
    env.localMap.set(FM27_TRACKED_TARGETS_KEY, JSON.stringify([{ uid: 1, name: 'Alpha Target' }]));
    env.localMap.set(
      'fm27_command_hub_chat_history_v1',
      JSON.stringify([{ id: 'a1', role: 'user', text: 'Alpha chat', timestamp: '10:00' }]),
    );
    const beforeSnapshot = new Map(env.localMap);

    // Track exact order of removeItem vs setItem once companion write triggers rollback
    const ops: Array<{ op: 'remove' | 'set'; key: string }> = [];
    let recordingRollback = false;
    let failCompanionOnce = true;
    const mockStorage = env.mockWindow.localStorage as Storage;
    const baseSetItem = mockStorage.setItem;
    const baseRemoveItem = mockStorage.removeItem;
    mockStorage.setItem = (key: string, val: string) => {
      if (failCompanionOnce && key === 'fm27_club_dna_weights_v3') {
        failCompanionOnce = false;
        recordingRollback = true;
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      if (recordingRollback) ops.push({ op: 'set', key });
      baseSetItem(key, val);
    };
    mockStorage.removeItem = (key: string) => {
      if (recordingRollback) ops.push({ op: 'remove', key });
      baseRemoveItem(key);
    };

    const res = await commitFmStateBackup({
      state: {
        ...makeSnapshot({ clubName: 'Club Beta', nextFixture: 'vs Beta' }),
        version: 1,
        schemaVersion: 3,
        lastSyncedAt: '2026-12-18T11:00:00.000Z',
      },
      trackedScoutTargets: [{ uid: 2, name: 'Beta Target' } as never],
      saveHistory: [],
      chronicleChapters: [],
      companionStores: {
        personalPlaybook: {
          activePlaybookId: 'pb-b',
          customPlaybooks: [],
        },
        clubDnaWeights: {
          physicalIntensity: 25,
          technicalSecurity: 25,
          tacticalDiscipline: 25,
          aerialDominance: 25,
        },
      },
      backupFormatVersion: 3,
    });

    assert.equal(res.ok, false);
    // In fmBackup's two-phase rollback (after replaceCompanionStores's own rollback),
    // FM27_STORAGE_KEY, FM27_STORAGE_META_KEY, and FM27_TRACKED_TARGETS_KEY must be removed
    // BEFORE any of them are written back via setItem.
    const firstCoreSetIdx = ops.findIndex(
      (entry) =>
        entry.op === 'set' &&
        (entry.key === FM27_STORAGE_KEY ||
          entry.key === 'fm27_command_hub_state_meta_v1' ||
          entry.key === FM27_TRACKED_TARGETS_KEY),
    );
    const coreRemoveIdx = ops.findIndex(
      (entry) => entry.op === 'remove' && entry.key === FM27_STORAGE_KEY,
    );
    const metaRemoveIdx = ops.findIndex(
      (entry) => entry.op === 'remove' && entry.key === 'fm27_command_hub_state_meta_v1',
    );
    const trackedRemoveIdx = ops.findIndex(
      (entry) => entry.op === 'remove' && entry.key === FM27_TRACKED_TARGETS_KEY,
    );
    assert.ok(coreRemoveIdx >= 0 && coreRemoveIdx < firstCoreSetIdx);
    assert.ok(metaRemoveIdx >= 0 && metaRemoveIdx < firstCoreSetIdx);
    assert.ok(trackedRemoveIdx >= 0 && trackedRemoveIdx < firstCoreSetIdx);
    assert.deepEqual(Object.fromEntries(env.localMap), Object.fromEntries(beforeSnapshot));
  } finally {
    console.warn = originalWarn;
    env.restore();
  }
});

test('R487: snapshotHistory and chronicleChapters support BroadcastChannel and localStorage beacon fallback without duplicate reloads', async () => {
  const { CROSS_TAB_IDB_BEACON_KEYS } = await import('./crossTabSync.ts');
  const env = createMockBrowserEnv({ withBroadcastChannel: false, withIdb: false });
  try {
    const receivedSnapshots: CrossTabSyncMessage[] = [];
    const receivedChronicle: CrossTabSyncMessage[] = [];
    const unsubSnap = subscribeCrossTabStore('snapshotHistory', (msg) =>
      receivedSnapshots.push(msg),
    );
    const unsubChron = subscribeCrossTabStore('chronicleChapters', (msg) =>
      receivedChronicle.push(msg),
    );

    // Without BroadcastChannel, publishing writes lightweight metadata-only beacons to localStorage
    const snapMsg = publishCrossTabUpdate('snapshotHistory');
    const chronMsg = publishCrossTabUpdate('chronicleChapters');
    const snapBeaconRaw = env.localMap.get(CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory);
    const chronBeaconRaw = env.localMap.get(CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters);
    assert.ok(snapBeaconRaw);
    assert.ok(chronBeaconRaw);
    assert.equal(JSON.parse(snapBeaconRaw).storeId, 'snapshotHistory');
    assert.equal(JSON.parse(chronBeaconRaw).storeId, 'chronicleChapters');

    // Simulate sibling tab receiving the storage beacon event (different sourceTabId)
    const externalSnap = JSON.stringify({ ...snapMsg, sourceTabId: 'tab-remote-a' });
    const externalChron = JSON.stringify({ ...chronMsg, sourceTabId: 'tab-remote-a' });
    env.dispatchWinEvent('storage', {
      key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
      newValue: externalSnap,
    });
    // Re-delivering the exact same beacon payload must deduplicate cleanly
    env.dispatchWinEvent('storage', {
      key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
      newValue: externalSnap,
    });
    env.dispatchWinEvent('storage', {
      key: CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters,
      newValue: externalChron,
    });

    assert.equal(receivedSnapshots.length, 1);
    assert.equal(receivedSnapshots[0]?.storeId, 'snapshotHistory');
    assert.equal(receivedChronicle.length, 1);
    assert.equal(receivedChronicle[0]?.storeId, 'chronicleChapters');

    unsubSnap();
    unsubChron();
  } finally {
    env.restore();
  }
});

test('R654: publishCrossTabUpdate evicts a broken BroadcastChannel when postMessage throws so the next publish opens a fresh channel', () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: false });
  const winRecord = (globalThis as unknown as { window: Record<string, unknown> }).window;
  const prevCtor = winRecord.BroadcastChannel;
  const createdChannels: Array<{
    onmessage: ((event: MessageEvent) => void) | null;
    closed: boolean;
    posted: unknown[];
  }> = [];

  class FlakyBroadcastChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    closed = false;
    posted: unknown[] = [];
    private readonly instanceIndex: number;
    constructor(_name: string) {
      this.instanceIndex = createdChannels.length;
      createdChannels.push(this);
    }
    postMessage(message: unknown) {
      if (this.instanceIndex === 0) {
        throw new Error('InvalidStateError: Channel is closed');
      }
      this.posted.push(message);
    }
    close() {
      this.closed = true;
    }
  }

  winRecord.BroadcastChannel = FlakyBroadcastChannel;
  resetCrossTabSyncForTests('tab-r654-channel-heal');

  try {
    const unsub = subscribeCrossTabStore('campaign', () => {});
    assert.equal(createdChannels.length, 1);

    // First publish throws on postMessage -> dead channel must be closed & evicted
    publishCrossTabUpdate('campaign', { revision: 1 });
    assert.equal(createdChannels[0]?.closed, true);

    // Second publish must construct a fresh BroadcastChannel and post successfully
    publishCrossTabUpdate('campaign', { revision: 2 });
    assert.equal(createdChannels.length, 2);
    assert.equal(createdChannels[1]?.closed, false);
    assert.equal(createdChannels[1]?.posted.length, 1);

    unsub();
  } finally {
    winRecord.BroadcastChannel = prevCtor;
    env.restore();
  }
});

test('R656: storage event fallback delivers campaign rollbacks via rollback beacon and downward revision detection', async () => {
  const { CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY } = await import('./crossTabSync.ts');
  const env = createMockBrowserEnv({ withBroadcastChannel: false, withIdb: false });
  try {
    const received: CrossTabSyncMessage[] = [];
    const unsub = subscribeCrossTabStore('campaign', (msg) => received.push(msg));

    // Seed revision 5, then publish a rollback to revision 3 without BroadcastChannel
    publishCrossTabUpdate('campaign', { revision: 5, syncedAt: '2027-10-05T10:00:00.000Z' });
    const rollbackMsg = publishCrossTabUpdate('campaign', {
      revision: 3,
      syncedAt: '2027-10-03T10:00:00.000Z',
      action: 'rollback',
    });
    const beaconRaw = env.localMap.get(CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY);
    assert.ok(
      beaconRaw,
      'expected campaign rollback beacon to be written when BroadcastChannel is unavailable',
    );
    const beaconParsed = JSON.parse(beaconRaw) as {
      storeId: string;
      action: string;
      revision: number;
      beaconSeq: number;
    };
    assert.equal(beaconParsed.storeId, 'campaign');
    assert.equal(beaconParsed.action, 'rollback');
    assert.equal(beaconParsed.revision, 3);
    assert.equal(beaconParsed.beaconSeq, 1);

    // Repeating rollback writes a strictly higher beaconSeq so storage events still fire
    publishCrossTabUpdate('campaign', {
      revision: 3,
      syncedAt: '2027-10-03T10:00:00.000Z',
      action: 'rollback',
    });
    const beaconParsed2 = JSON.parse(env.localMap.get(CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY)!) as {
      beaconSeq: number;
    };
    assert.equal(beaconParsed2.beaconSeq, 2);

    // Sibling tab receives the rollback beacon storage event
    env.dispatchWinEvent('storage', {
      key: CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY,
      newValue: JSON.stringify({
        ...rollbackMsg,
        sourceTabId: 'tab-remote-rollback',
        beaconSeq: 1,
      }),
    });
    assert.equal(received.length, 1);
    assert.equal(received[0]?.action, 'rollback');
    assert.equal(received[0]?.revision, 3);

    // Direct storage event with downward revision also infers action: 'rollback'
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_state_v1',
      newValue: JSON.stringify({ syncRevision: 2, lastSyncedAt: '2027-10-02T10:00:00.000Z' }),
    });
    assert.equal(received.length, 2);
    assert.equal(received[1]?.action, 'rollback');
    assert.equal(received[1]?.revision, 2);

    unsub();
  } finally {
    env.restore();
  }
});

test('R692: pre-dispatch invalidators run before regular subscribers regardless of registration order, isolate errors, and track transport lifecycle', () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: false });
  const prevWarn = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  try {
    const order: string[] = [];
    // Register regular UI subscriber FIRST, then pre-dispatch invalidators AFTER
    const unsubUi = subscribeCrossTabStore('snapshotHistory', () => {
      order.push('ui');
    });
    const unsubThrowingPre = subscribeCrossTabStore(
      'snapshotHistory',
      () => {
        order.push('pre-throw');
        throw new Error('pre-dispatch boom');
      },
      { phase: 'pre-dispatch' },
    );
    const unsubPre = subscribeCrossTabStore(
      'snapshotHistory',
      () => {
        order.push('pre-invalidate');
      },
      { phase: 'pre-dispatch' },
    );

    env.bcHub.broadcastFromPeer({
      storeId: 'snapshotHistory',
      revision: 1,
      sourceTabId: 'tab-remote-pre',
      syncedAt: '2027-10-10T10:00:00.000Z',
    });

    assert.deepEqual(order, ['pre-throw', 'pre-invalidate', 'ui']);
    assert.equal(warnings.length, 1);

    // Pre-dispatch-only subscriber keeps transport attached and receives localStorage.clear() (key === null)
    unsubUi();
    unsubThrowingPre();
    unsubPre();

    const clearedStores: string[] = [];
    const unsubCampaignPre = subscribeCrossTabStore(
      'campaign',
      (msg) => {
        if (msg.action === 'clear') clearedStores.push(msg.storeId);
      },
      { phase: 'pre-dispatch' },
    );
    env.dispatchWinEvent('storage', { key: null, newValue: null });
    assert.deepEqual(clearedStores, ['campaign']);

    // Unsubscribing last pre-dispatch listener tears down transport cleanly
    unsubCampaignPre();
    env.dispatchWinEvent('storage', { key: null, newValue: null });
    assert.deepEqual(clearedStores, ['campaign']);
  } finally {
    console.warn = prevWarn;
    env.restore();
  }
});

test('R692: dual-transport campaign rollback deduplicates trailing storage echoes while preserving rollback after normal delivery', async () => {
  const { CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY } = await import('./crossTabSync.ts');
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: false });
  const prevDateNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  try {
    const received: CrossTabSyncMessage[] = [];
    const unsub = subscribeCrossTabStore('campaign', (msg) => received.push(msg));

    // 1. BroadcastChannel rollback + immediate FM27_STORAGE_KEY storage event -> single rollback delivery
    const rollbackTs = '2027-10-03T10:00:00.000Z';
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 3,
      sourceTabId: 'tab-remote-restore-fail',
      syncedAt: rollbackTs,
      action: 'rollback',
    });
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_state_v1',
      newValue: JSON.stringify({ syncRevision: 3, lastSyncedAt: rollbackTs }),
    });
    assert.equal(received.length, 1);
    assert.equal(received[0]?.action, 'rollback');
    assert.equal(received[0]?.revision, 3);

    // 2. Trailing storage event arriving >100ms later with the same revision/syncedAt is still deduped
    fakeNow += 250;
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_state_v1',
      newValue: JSON.stringify({ syncRevision: 3, lastSyncedAt: rollbackTs }),
    });
    assert.equal(
      received.length,
      1,
      'delayed non-rollback storage echo matching rollback:<dedupeKey> must be dropped',
    );

    // 3. Rollback beacon + trailing storage event -> single rollback delivery
    fakeNow += 250;
    const beaconRollbackTs = '2027-10-02T10:00:00.000Z';
    env.dispatchWinEvent('storage', {
      key: CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY,
      newValue: JSON.stringify({
        storeId: 'campaign',
        revision: 2,
        sourceTabId: 'tab-remote-beacon',
        syncedAt: beaconRollbackTs,
        action: 'rollback',
        beaconSeq: 1,
      }),
    });
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_state_v1',
      newValue: JSON.stringify({ syncRevision: 2, lastSyncedAt: beaconRollbackTs }),
    });
    assert.equal(received.length, 2);
    assert.equal(received[1]?.action, 'rollback');
    assert.equal(received[1]?.revision, 2);

    // 4. A rollback arriving AFTER a normal message with the same revision/syncedAt IS still delivered
    fakeNow += 250;
    const sameTs = '2027-10-06T10:00:00.000Z';
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 6,
      sourceTabId: 'tab-remote-normal',
      syncedAt: sameTs,
    });
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 6,
      sourceTabId: 'tab-remote-rollback',
      syncedAt: sameTs,
      action: 'rollback',
    });
    assert.equal(received.length, 4);
    assert.equal(received[2]?.action, undefined);
    assert.equal(received[3]?.action, 'rollback');
    assert.equal(received[3]?.revision, 6);

    unsub();
  } finally {
    Date.now = prevDateNow;
    env.restore();
  }
});

test('R692: publishCrossTabUpdate reopens BroadcastChannel after postMessage error when listeners exist, tears down when publish-only, and degrades on throwing constructor', async () => {
  const { CROSS_TAB_IDB_BEACON_KEYS } = await import('./crossTabSync.ts');
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: false });
  const winRecord = (globalThis as unknown as { window: Record<string, unknown> }).window;
  const prevCtor = winRecord.BroadcastChannel;
  let throwOnConstruct = false;
  const createdChannels: Array<{
    onmessage: ((event: MessageEvent) => void) | null;
    closed: boolean;
    posted: unknown[];
  }> = [];

  class FlakyBroadcastChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    closed = false;
    posted: unknown[] = [];
    private readonly instanceIndex: number;
    constructor(_name: string) {
      if (throwOnConstruct) {
        throw new Error('SecurityError: BroadcastChannel blocked');
      }
      this.instanceIndex = createdChannels.length;
      createdChannels.push(this);
    }
    postMessage(message: unknown) {
      if (this.instanceIndex === 0 || this.instanceIndex === 2) {
        throw new Error('InvalidStateError: Channel is closed');
      }
      this.posted.push(message);
    }
    close() {
      this.closed = true;
    }
  }

  winRecord.BroadcastChannel = FlakyBroadcastChannel;
  resetCrossTabSyncForTests('tab-r692-reopen');

  try {
    const receivedSnapshots: CrossTabSyncMessage[] = [];
    const receivedCampaigns: CrossTabSyncMessage[] = [];
    const unsubSnap = subscribeCrossTabStore('snapshotHistory', (m) => receivedSnapshots.push(m));
    const unsubCamp = subscribeCrossTabStore('campaign', (m) => receivedCampaigns.push(m));
    assert.equal(createdChannels.length, 1);

    // First publish throws on postMessage -> channel 0 closed, channel 1 immediately reopened for listeners,
    // and fallback beacon still fires without retrying postMessage on channel 1.
    publishCrossTabUpdate('snapshotHistory', { revision: 1 });
    assert.equal(createdChannels[0]?.closed, true);
    assert.equal(createdChannels.length, 2, 'must immediately reopen channel for active listeners');
    assert.equal(createdChannels[1]?.closed, false);
    assert.equal(
      createdChannels[1]?.posted.length,
      0,
      'must not retry postMessage on reopened channel',
    );
    assert.ok(
      env.localMap.get(CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory),
      'fallback beacon must still fire when postMessage throws',
    );

    // Peer tabs deliver snapshotHistory and campaign rollback over BroadcastChannel WITHOUT a second local publish
    createdChannels[1]?.onmessage?.({
      data: {
        storeId: 'snapshotHistory',
        revision: 2,
        sourceTabId: 'tab-peer-healthy',
        syncedAt: '2027-10-12T10:00:00.000Z',
      },
    } as MessageEvent);
    createdChannels[1]?.onmessage?.({
      data: {
        storeId: 'campaign',
        revision: 4,
        sourceTabId: 'tab-peer-healthy',
        syncedAt: '2027-10-12T10:01:00.000Z',
        action: 'rollback',
      },
    } as MessageEvent);
    assert.equal(receivedSnapshots.length, 1);
    assert.equal(receivedSnapshots[0]?.revision, 2);
    assert.equal(receivedCampaigns.length, 1);
    assert.equal(receivedCampaigns[0]?.action, 'rollback');
    assert.equal(receivedCampaigns[0]?.revision, 4);

    // Publish-only tab (no active listeners) leaves zero open channels after a postMessage error
    unsubSnap();
    unsubCamp();
    assert.equal(createdChannels[1]?.closed, true);
    publishCrossTabUpdate('campaign', { revision: 5 });
    assert.equal(createdChannels.length, 3);
    assert.equal(
      createdChannels[2]?.closed,
      true,
      'publish-only tab must close channel and not reopen after postMessage error',
    );

    // Throwing BroadcastChannel constructor during reopen degrades cleanly without throwing
    resetCrossTabSyncForTests('tab-r692-reopen-throw');
    createdChannels.length = 0;
    const unsubThrowCase = subscribeCrossTabStore('campaign', () => {});
    assert.equal(createdChannels.length, 1);
    throwOnConstruct = true;
    assert.doesNotThrow(() => {
      publishCrossTabUpdate('campaign', { revision: 1 });
    });
    assert.equal(createdChannels[0]?.closed, true);
    assert.equal(createdChannels.length, 1);
    unsubThrowCase();
  } finally {
    winRecord.BroadcastChannel = prevCtor;
    env.restore();
  }
});

test('R754: rapid (<100ms) non-campaign null clears, higher-revision campaign updates, and rollback beacons dispatch while duplicate echoes stay suppressed', async () => {
  const { CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY } = await import('./crossTabSync.ts');
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: false });
  const prevDateNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  try {
    const targetEvents: CrossTabSyncMessage[] = [];
    const campaignEvents: CrossTabSyncMessage[] = [];
    const unsubTargets = subscribeCrossTabStore('trackedTargets', (msg) => targetEvents.push(msg));
    const unsubCampaign = subscribeCrossTabStore('campaign', (msg) => campaignEvents.push(msg));

    // 1. Non-campaign store: BroadcastChannel update followed within 100ms by:
    //    (a) duplicate non-null storage update echo -> suppressed
    //    (b) null storage clear -> MUST dispatch clear
    //    (c) BroadcastChannel clear followed within 100ms by null storage clear echo -> suppressed
    env.bcHub.broadcastFromPeer({
      storeId: 'trackedTargets',
      revision: 1,
      sourceTabId: 'tab-peer-a',
      syncedAt: '2027-11-01T10:00:00.000Z',
    });
    assert.equal(targetEvents.length, 1);

    fakeNow += 20;
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_tracked_targets_v1',
      newValue: JSON.stringify([{ uid: 1 }]),
    });
    assert.equal(
      targetEvents.length,
      1,
      'duplicate non-null storage echo within 100ms must stay suppressed',
    );

    fakeNow += 20;
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_tracked_targets_v1',
      newValue: null,
    });
    assert.equal(
      targetEvents.length,
      2,
      'rapid non-campaign null storage clear within 100ms of update must dispatch clear',
    );
    assert.equal(targetEvents[1]?.action, 'clear');

    fakeNow += 20;
    env.bcHub.broadcastFromPeer({
      storeId: 'trackedTargets',
      revision: 0,
      sourceTabId: 'tab-peer-a',
      syncedAt: '2027-11-01T10:00:01.000Z',
      action: 'clear',
    });
    assert.equal(targetEvents.length, 3);
    fakeNow += 10;
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_tracked_targets_v1',
      newValue: null,
    });
    assert.equal(
      targetEvents.length,
      3,
      'duplicate null storage clear echo within 100ms of BroadcastChannel clear must stay suppressed',
    );

    // 2. Campaign store: BroadcastChannel rev 4 followed within 100ms by:
    //    (a) identical rev 4 storage echo -> suppressed via lastDeliveredKeyByStore
    //    (b) legacy/malformed rev 0 storage write -> suppressed via wasRecent
    //    (c) higher rev 5 storage update -> MUST dispatch
    //    (d) rollback beacon -> MUST dispatch
    //    (e) duplicate rollback beacon -> suppressed via rollback:<rev>:<syncedAt>
    const rev4Ts = '2027-11-01T10:01:00.000Z';
    env.bcHub.broadcastFromPeer({
      storeId: 'campaign',
      revision: 4,
      sourceTabId: 'tab-peer-b',
      syncedAt: rev4Ts,
    });
    assert.equal(campaignEvents.length, 1);

    fakeNow += 15;
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_state_v1',
      newValue: JSON.stringify({ syncRevision: 4, lastSyncedAt: rev4Ts }),
    });
    assert.equal(
      campaignEvents.length,
      1,
      'identical campaign storage echo must stay deduplicated',
    );

    fakeNow += 15;
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_state_v1',
      newValue: '{not-valid-json',
    });
    assert.equal(
      campaignEvents.length,
      1,
      'legacy/malformed revision-0 storage event within 100ms must stay suppressed',
    );

    fakeNow += 15;
    const rev5Ts = '2027-11-01T10:01:01.000Z';
    env.dispatchWinEvent('storage', {
      key: 'fm27_command_hub_state_v1',
      newValue: JSON.stringify({ syncRevision: 5, lastSyncedAt: rev5Ts }),
    });
    assert.equal(
      campaignEvents.length,
      2,
      'higher-revision campaign storage update within 100ms must dispatch',
    );
    assert.equal(campaignEvents[1]?.revision, 5);
    assert.equal(campaignEvents[1]?.action, undefined);

    fakeNow += 15;
    const rollbackTs = '2027-11-01T10:01:02.000Z';
    const rollbackPayload = JSON.stringify({
      storeId: 'campaign',
      revision: 4,
      sourceTabId: 'tab-peer-b',
      syncedAt: rollbackTs,
      action: 'rollback',
      beaconSeq: 1,
    });
    env.dispatchWinEvent('storage', {
      key: CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY,
      newValue: rollbackPayload,
    });
    assert.equal(
      campaignEvents.length,
      3,
      'campaign rollback beacon within 100ms of BroadcastChannel delivery must dispatch',
    );
    assert.equal(campaignEvents[2]?.action, 'rollback');
    assert.equal(campaignEvents[2]?.revision, 4);

    // Duplicate rollback beacon with same revision & syncedAt stays deduplicated
    fakeNow += 10;
    env.dispatchWinEvent('storage', {
      key: CROSS_TAB_CAMPAIGN_ROLLBACK_BEACON_KEY,
      newValue: rollbackPayload,
    });
    assert.equal(
      campaignEvents.length,
      3,
      'duplicate campaign rollback beacon must stay deduplicated',
    );

    unsubTargets();
    unsubCampaign();
  } finally {
    Date.now = prevDateNow;
    env.restore();
  }
});

test('savedMatchTables and saveLibrary deliver cross-tab updates via BroadcastChannel and storage/beacon fallback', () => {
  // 1. BroadcastChannel delivery for savedMatchTables and saveLibrary
  const envBc = createMockBrowserEnv({ withBroadcastChannel: true });
  try {
    assert.equal(CROSS_TAB_STORAGE_KEY_TO_STORE_ID.fm27_saved_match_tables_v1, 'savedMatchTables');
    assert.equal(CROSS_TAB_IDB_BEACON_KEYS.saveLibrary, 'fm27_cross_tab_beacon_save_library_v1');

    const matchTableEvents: CrossTabSyncMessage[] = [];
    const saveLibraryEvents: CrossTabSyncMessage[] = [];
    const unsubTables = subscribeCrossTabStore('savedMatchTables', (msg) =>
      matchTableEvents.push(msg),
    );
    const unsubLib = subscribeCrossTabStore('saveLibrary', (msg) => saveLibraryEvents.push(msg));

    envBc.bcHub.broadcastFromPeer({
      storeId: 'savedMatchTables',
      revision: 1,
      sourceTabId: 'tab-remote-a',
      syncedAt: '2027-11-02T10:00:00.000Z',
    });
    envBc.bcHub.broadcastFromPeer({
      storeId: 'saveLibrary',
      revision: 1,
      sourceTabId: 'tab-remote-a',
      syncedAt: '2027-11-02T10:00:01.000Z',
    });
    envBc.bcHub.broadcastFromPeer({
      storeId: 'saveLibrary',
      revision: 0,
      sourceTabId: 'tab-remote-a',
      syncedAt: '2027-11-02T10:00:02.000Z',
      action: 'clear',
    });

    assert.equal(matchTableEvents.length, 1);
    assert.equal(matchTableEvents[0]?.storeId, 'savedMatchTables');
    assert.equal(saveLibraryEvents.length, 2);
    assert.equal(saveLibraryEvents[0]?.storeId, 'saveLibrary');
    assert.equal(saveLibraryEvents[1]?.action, 'clear');

    unsubTables();
    unsubLib();
  } finally {
    envBc.restore();
  }

  // 2. Storage-event & IDB beacon fallback when BroadcastChannel is unavailable
  const envStorage = createMockBrowserEnv({ withBroadcastChannel: false });
  try {
    const matchTableEvents: CrossTabSyncMessage[] = [];
    const saveLibraryEvents: CrossTabSyncMessage[] = [];
    const unsubTables = subscribeCrossTabStore('savedMatchTables', (msg) =>
      matchTableEvents.push(msg),
    );
    const unsubLib = subscribeCrossTabStore('saveLibrary', (msg) => saveLibraryEvents.push(msg));

    // Publishing saveLibrary without BroadcastChannel writes the saveLibrary beacon key
    publishCrossTabUpdate('saveLibrary');
    const writtenBeacon = envStorage.localMap.get(CROSS_TAB_IDB_BEACON_KEYS.saveLibrary);
    assert.ok(writtenBeacon, 'Expected saveLibrary beacon write when BroadcastChannel is absent');

    // Remote storage events for savedMatchTables (update + clear) and saveLibrary beacon
    envStorage.dispatchWinEvent('storage', {
      key: 'fm27_saved_match_tables_v1',
      newValue: '[]',
    });
    envStorage.dispatchWinEvent('storage', {
      key: 'fm27_saved_match_tables_v1',
      newValue: null,
    });
    envStorage.dispatchWinEvent('storage', {
      key: CROSS_TAB_IDB_BEACON_KEYS.saveLibrary,
      newValue: JSON.stringify({
        storeId: 'saveLibrary',
        revision: 2,
        sourceTabId: 'tab-remote-b',
        syncedAt: '2027-11-02T10:05:00.000Z',
      }),
    });

    assert.equal(matchTableEvents.length, 2);
    assert.equal(matchTableEvents[1]?.action, 'clear');
    assert.equal(saveLibraryEvents.length, 1);
    assert.equal(saveLibraryEvents[0]?.revision, 2);

    unsubTables();
    unsubLib();
  } finally {
    envStorage.restore();
  }
});

test('clearPersistedFmState broadcasts cross-tab clear events for campaign, trackedTargets, radarDismissals, savedMatchTables, and all registered companion stores', async () => {
  const env = createMockBrowserEnv({ withBroadcastChannel: true, withIdb: true });
  try {
    env.bcHub.postedMessages.length = 0;
    await clearPersistedFmState();

    const clearMessages = (env.bcHub.postedMessages as CrossTabSyncMessage[]).filter(
      (msg) => msg.action === 'clear' && msg.revision === 0,
    );
    const clearedStoreIds = new Set(clearMessages.map((msg) => msg.storeId));

    assert.ok(clearedStoreIds.has('campaign'));
    assert.ok(clearedStoreIds.has('trackedTargets'));
    assert.ok(clearedStoreIds.has('importedScoutingTargets'));
    assert.ok(clearedStoreIds.has('shortlistFilterPresets'));
    assert.ok(clearedStoreIds.has('radarDismissals'));
    assert.ok(clearedStoreIds.has('savedMatchTables'));
    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.ok(
        clearedStoreIds.has(entry.id),
        `Expected clearPersistedFmState to broadcast clear for companion store ${entry.id}`,
      );
    }
  } finally {
    env.restore();
  }
});
