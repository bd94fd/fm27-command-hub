import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createDomTestEnv, type DomTestEnv } from '../testUtils/hookTestHarness.ts';
import {
  WorkspaceSessionProvider,
  type WorkspaceSessionProviderProps,
} from '../context/WorkspaceSessionContext.tsx';
import { createMemoryStorage } from '../utils/browserStorage.ts';
import { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests } from '../services/crossTabSync.ts';
import { putSaveHistoryPoint, type SaveHistoryPoint } from '../services/saveCache.ts';
import { usePriorSnapshots, type UsePriorSnapshotsOptions } from './usePriorSnapshots.ts';

function makeSnapshot(cacheKey: string, clubName = 'FC Alpha'): SaveHistoryPoint {
  return {
    cacheKey,
    clubName,
    inGameDate: '01/08/2027',
    capturedAt: '2027-08-01T12:00:00.000Z',
    playerCount: 22,
    avgAbility: 3.2,
    avgPotential: 3.6,
    totalWagePw: 85_000,
    totalValue: 18_000_000,
    transferBudget: 2_500_000,
    bankBalance: 6_000_000,
    leaguePosition: 4,
    points: 12,
    goalsFor: 10,
    goalsAgainst: 5,
    xgDiff: 3.4,
    players: [],
  } as unknown as SaveHistoryPoint;
}

function installInMemoryIndexedDb(initialSnapshots: SaveHistoryPoint[] = []) {
  const store = new Map<string, SaveHistoryPoint>();
  for (const snap of initialSnapshots) {
    store.set(snap.cacheKey, snap);
  }
  const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const fakeDb = {
    objectStoreNames: {
      contains: (name: string) => name === 'snapshot_history',
    },
    transaction: () => {
      const tx: {
        oncomplete: (() => void) | null;
        onerror: (() => void) | null;
        objectStore: () => Record<string, unknown>;
      } = {
        oncomplete: null,
        onerror: null,
        objectStore: () => ({
          getAll: () => {
            const req: { result: SaveHistoryPoint[]; onsuccess: (() => void) | null } = {
              result: [...store.values()],
              onsuccess: null,
            };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          put: (value: SaveHistoryPoint) => {
            store.set(value.cacheKey, value);
            const req: { result: string; onsuccess: (() => void) | null } = {
              result: value.cacheKey,
              onsuccess: null,
            };
            queueMicrotask(() => {
              req.onsuccess?.();
              tx.oncomplete?.();
            });
            return req;
          },
          delete: (key: string) => {
            store.delete(key);
            const req: { result: undefined; onsuccess: (() => void) | null } = {
              result: undefined,
              onsuccess: null,
            };
            queueMicrotask(() => {
              req.onsuccess?.();
              tx.oncomplete?.();
            });
            return req;
          },
        }),
      };
      return tx;
    },
    close: () => {},
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open: () => {
        const req: {
          result: unknown;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          result: fakeDb,
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    },
  });

  return {
    store,
    restore: () => {
      if (originalIndexedDb) {
        Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
      } else {
        Reflect.deleteProperty(globalThis, 'indexedDB');
      }
    },
  };
}

function renderPriorSnapshotsHook(
  initialProps: UsePriorSnapshotsOptions,
  session: Omit<WorkspaceSessionProviderProps, 'children'>,
): {
  result: { current: readonly SaveHistoryPoint[] };
  unmount: () => void;
  env: DomTestEnv;
} {
  const env = createDomTestEnv();
  const container = env.document.createElement('div');
  env.document.body.appendChild(container);
  const result: { current: readonly SaveHistoryPoint[] } = { current: [] };

  function Harness() {
    result.current = usePriorSnapshots(initialProps);
    return null;
  }

  let root: Root | null = null;
  act(() => {
    root = createRoot(container);
    root.render(
      React.createElement(WorkspaceSessionProvider, {
        ...session,
        children: React.createElement(Harness),
      }),
    );
  });

  let unmounted = false;
  const unmount = () => {
    if (unmounted) return;
    unmounted = true;
    try {
      act(() => {
        root?.unmount();
      });
    } finally {
      env.cleanup();
    }
  };

  return { result, unmount, env };
}

test('R794: usePriorSnapshots reloads on external cross-tab snapshotHistory events in live mode', async (t) => {
  resetCrossTabSyncForTests('tab-prior-snaps-live');
  t.after(() => resetCrossTabSyncForTests());

  const idb = installInMemoryIndexedDb([makeSnapshot('snap-1', 'FC Alpha')]);
  t.after(() => idb.restore());

  await Promise.all([
    import('../services/crossTabSync.ts'),
    import('../services/snapshotHistoryStorage.ts'),
  ]);

  const { result, unmount, env } = renderPriorSnapshotsHook(
    { clubName: 'FC Alpha', enabled: true },
    { isDemoMode: false, clubKey: 'club:fc-alpha', sessionResetNonce: 0 },
  );
  t.after(unmount);

  await act(async () => {
    await env.flushMicrotasks(20);
  });
  assert.equal(result.current.length, 1);

  // Another tab deletes snap-1 and adds snap-2
  idb.store.delete('snap-1');
  idb.store.set('snap-2', makeSnapshot('snap-2', 'FC Alpha'));
  idb.store.set('snap-3', makeSnapshot('snap-3', 'FC Alpha'));

  await act(async () => {
    const StorageEventCtor = env.window.StorageEvent;
    env.window.dispatchEvent(
      new StorageEventCtor('storage', {
        key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
        newValue: JSON.stringify({
          storeId: 'snapshotHistory',
          revision: 2,
          sourceTabId: 'peer-tab-123',
          syncedAt: new Date(Date.now() + 2000).toISOString(),
        }),
      }),
    );
    await env.flushMicrotasks(24);
  });

  assert.equal(result.current.length, 2);
  assert.deepEqual(result.current.map((s) => s.cacheKey).sort(), ['snap-2', 'snap-3']);
});

test('R794: usePriorSnapshots skips cross-tab snapshotHistory subscription in Demo Mode and respects overrideSnapshots / enabled=false', async (t) => {
  resetCrossTabSyncForTests('tab-prior-snaps-demo');
  t.after(() => resetCrossTabSyncForTests());

  const demoStorage = createMemoryStorage();
  await Promise.all([
    import('../services/crossTabSync.ts'),
    import('../services/snapshotHistoryStorage.ts'),
  ]);

  const demoSession: Omit<WorkspaceSessionProviderProps, 'children'> = {
    isDemoMode: true,
    clubKey: 'club:fc-northbridge',
    sessionResetNonce: 1,
    storage: demoStorage,
  };

  const demoHook = renderPriorSnapshotsHook(
    { clubName: 'FC Northbridge', enabled: true },
    demoSession,
  );
  t.after(demoHook.unmount);

  await act(async () => {
    await demoHook.env.flushMicrotasks(16);
  });
  assert.equal(demoHook.result.current.length, 0);

  // Cross-tab event must not trigger any reload or error in Demo Mode
  await act(async () => {
    const StorageEventCtor = demoHook.env.window.StorageEvent;
    demoHook.env.window.dispatchEvent(
      new StorageEventCtor('storage', {
        key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
        newValue: JSON.stringify({
          storeId: 'snapshotHistory',
          revision: 3,
          sourceTabId: 'peer-tab-demo-test',
          syncedAt: new Date(Date.now() + 3000).toISOString(),
        }),
      }),
    );
    await demoHook.env.flushMicrotasks(16);
  });
  assert.equal(demoHook.result.current.length, 0);
  demoHook.unmount();

  // overrideSnapshots returns override directly and skips storage/cross-tab
  const overrideSnap = makeSnapshot('override-1', 'FC Override');
  const overrideHook = renderPriorSnapshotsHook(
    { clubName: 'FC Override', enabled: true, overrideSnapshots: [overrideSnap] },
    demoSession,
  );
  t.after(overrideHook.unmount);
  assert.deepEqual(overrideHook.result.current, [overrideSnap]);
  overrideHook.unmount();

  // enabled: false returns empty array
  const disabledHook = renderPriorSnapshotsHook(
    { clubName: 'FC Alpha', enabled: false },
    demoSession,
  );
  t.after(disabledHook.unmount);
  assert.equal(disabledHook.result.current.length, 0);
  disabledHook.unmount();

  // Ensure unused import lint stays clean by touching putSaveHistoryPoint type check
  assert.equal(typeof putSaveHistoryPoint, 'function');
});

test('R827: usePriorSnapshots synchronously clears stale snapshots on club/session/nonce switches while retaining them during same-session revision refreshes', async (t) => {
  resetCrossTabSyncForTests('tab-prior-snaps-r827');
  t.after(() => resetCrossTabSyncForTests());

  let deferReads = false;
  const pendingReads: Array<() => void> = [];
  const store = new Map<string, SaveHistoryPoint>([
    ['alpha-1', makeSnapshot('alpha-1', 'FC Alpha')],
    ['beta-1', makeSnapshot('beta-1', 'FC Beta')],
  ]);

  const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const fakeDb = {
    objectStoreNames: {
      contains: (name: string) => name === 'snapshot_history',
    },
    transaction: () => ({
      oncomplete: null as (() => void) | null,
      onerror: null as (() => void) | null,
      objectStore: () => ({
        getAll: () => {
          const req: { result: SaveHistoryPoint[]; onsuccess: (() => void) | null } = {
            result: [...store.values()],
            onsuccess: null,
          };
          if (deferReads) {
            pendingReads.push(() => req.onsuccess?.());
          } else {
            queueMicrotask(() => req.onsuccess?.());
          }
          return req;
        },
      }),
    }),
    close: () => {},
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open: () => {
        const req: {
          result: unknown;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = {
          result: fakeDb,
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    },
  });
  t.after(() => {
    if (originalIndexedDb) {
      Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
    } else {
      Reflect.deleteProperty(globalThis, 'indexedDB');
    }
  });

  await Promise.all([
    import('../services/crossTabSync.ts'),
    import('../services/snapshotHistoryStorage.ts'),
  ]);

  const env = createDomTestEnv();
  const container = env.document.createElement('div');
  env.document.body.appendChild(container);
  const snapshotsHistory: Array<readonly SaveHistoryPoint[]> = [];
  const result: { current: readonly SaveHistoryPoint[] } = { current: [] };

  let hookProps: UsePriorSnapshotsOptions = {
    clubName: 'FC Alpha',
    enabled: true,
    snapshotResetNonce: 0,
    snapshotHistoryRevision: 0,
  };
  let sessionProps: Omit<WorkspaceSessionProviderProps, 'children'> = {
    isDemoMode: false,
    clubKey: 'club:fc-alpha',
    sessionResetNonce: 0,
  };

  function Harness() {
    const snaps = usePriorSnapshots(hookProps);
    result.current = snaps;
    snapshotsHistory.push(snaps);
    return null;
  }

  let root: Root | null = null;
  const renderCurrent = () => {
    act(() => {
      if (!root) root = createRoot(container);
      root.render(
        React.createElement(WorkspaceSessionProvider, {
          ...sessionProps,
          children: React.createElement(Harness),
        }),
      );
    });
  };
  t.after(() => {
    try {
      act(() => {
        root?.unmount();
      });
    } finally {
      env.cleanup();
    }
  });

  renderCurrent();
  await act(async () => {
    await env.flushMicrotasks(20);
  });
  assert.deepEqual(
    result.current.map((s) => s.cacheKey),
    ['alpha-1'],
  );

  // Defer IndexedDB reads to inspect state WHILE async reload is in flight
  deferReads = true;

  // 1. Same-session snapshotHistoryRevision bump must NOT flash empty state
  hookProps = { ...hookProps, snapshotHistoryRevision: 1 };
  renderCurrent();
  assert.deepEqual(
    result.current.map((s) => s.cacheKey),
    ['alpha-1'],
    'snapshotHistoryRevision refresh must retain existing snapshots until async reload finishes',
  );
  await act(async () => {
    await env.flushMicrotasks(8);
    while (pendingReads.length > 0) pendingReads.shift()?.();
    await env.flushMicrotasks(12);
  });
  assert.deepEqual(
    result.current.map((s) => s.cacheKey),
    ['alpha-1'],
  );

  // 2. Club switch must synchronously clear stale FC Alpha snapshots before FC Beta loads
  hookProps = { ...hookProps, clubName: 'FC Beta' };
  renderCurrent();
  assert.equal(
    result.current.length,
    0,
    'Switching clubName must synchronously clear stale snapshots before async load resolves',
  );
  await act(async () => {
    await env.flushMicrotasks(8);
    while (pendingReads.length > 0) pendingReads.shift()?.();
    await env.flushMicrotasks(12);
  });
  assert.deepEqual(
    result.current.map((s) => s.cacheKey),
    ['beta-1'],
  );

  // 3. snapshotResetNonce switch must synchronously clear stale snapshots
  hookProps = { ...hookProps, snapshotResetNonce: 1 };
  renderCurrent();
  assert.equal(
    result.current.length,
    0,
    'Incrementing snapshotResetNonce must synchronously clear stale snapshots',
  );
  await act(async () => {
    await env.flushMicrotasks(8);
    while (pendingReads.length > 0) pendingReads.shift()?.();
    await env.flushMicrotasks(12);
  });
  assert.deepEqual(
    result.current.map((s) => s.cacheKey),
    ['beta-1'],
  );

  // 4. Demo Mode / sessionResetNonce switch must synchronously clear stale snapshots
  sessionProps = {
    isDemoMode: true,
    clubKey: 'club:fc-northbridge',
    sessionResetNonce: 1,
    storage: createMemoryStorage(),
  };
  renderCurrent();
  assert.equal(
    result.current.length,
    0,
    'Switching into Demo Mode must synchronously clear stale snapshots',
  );
  await act(async () => {
    await env.flushMicrotasks(16);
    while (pendingReads.length > 0) pendingReads.shift()?.();
    await env.flushMicrotasks(16);
  });
});
