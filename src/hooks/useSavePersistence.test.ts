import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {
  DEFAULT_PERSIST_FAILED_REASON,
  hasPersistableContent,
  persistSnapshotWithFeedback,
  useSavePersistence,
  type PersistableSnapshot,
} from './useSavePersistence.ts';
import {
  FM27_HYDRATED_SAVE_KEY,
  FM27_STORAGE_KEY,
  type FmHubPersistedState,
} from '../services/fmStorage.ts';

const empty = (): PersistableSnapshot => ({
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

test('an empty hub is not written to storage', () => {
  assert.equal(hasPersistableContent(empty()), false);
});

test('any user-owned list makes the snapshot worth writing', () => {
  const withPlayer = { ...empty(), players: [{ name: 'Keeper' }] } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withPlayer), true);

  const withMatch = { ...empty(), matches: [{ id: 'm1' }] } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withMatch), true);

  const withStaff = { ...empty(), staff: [{ name: 'Coach' }] } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withStaff), true);

  const withCase = {
    ...empty(),
    recruitmentCases: [{ id: 'c1' }],
  } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withCase), true);

  const withShortlist = {
    ...empty(),
    shortlists: [{ id: 's1' }],
  } as PersistableSnapshot;
  assert.equal(hasPersistableContent(withShortlist), true);
});

test('a decoded save alone does not trigger the list-based autosave', () => {
  const decodedOnly = {
    ...empty(),
    hydratedFmSave: { decodedPayload: { meta: { clubName: 'KVV Zelzate' } } },
  } as unknown as PersistableSnapshot;
  assert.equal(hasPersistableContent(decodedOnly), false);
});

test('persistSnapshotWithFeedback surfaces didSave === false once per failure streak and resets after success', async () => {
  const snapshot = { ...empty(), players: [{ name: 'Keeper' }] } as PersistableSnapshot;
  const failureNotifiedRef = { current: false };
  const persistedCalls: number[] = [];
  const failureReasons: string[] = [];

  const firstFail = await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => persistedCalls.push(1),
    onPersistFailed: (reason) => failureReasons.push(reason),
    failureNotifiedRef,
    saveFn: async () => false,
  });
  assert.equal(firstFail, false);
  assert.deepEqual(failureReasons, [DEFAULT_PERSIST_FAILED_REASON]);
  assert.equal(persistedCalls.length, 0);

  // Second consecutive failure is throttled
  const secondFail = await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => persistedCalls.push(1),
    onPersistFailed: (reason) => failureReasons.push(reason),
    failureNotifiedRef,
    saveFn: async () => false,
  });
  assert.equal(secondFail, false);
  assert.equal(failureReasons.length, 1);

  // Successful save resets the failure streak
  const recovered = await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => persistedCalls.push(1),
    onPersistFailed: (reason) => failureReasons.push(reason),
    failureNotifiedRef,
    saveFn: async () => true,
  });
  assert.equal(recovered, true);
  assert.equal(persistedCalls.length, 1);
  assert.equal(failureNotifiedRef.current, false);

  // Next failure notifies again
  await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => persistedCalls.push(1),
    onPersistFailed: (reason) => failureReasons.push(reason),
    failureNotifiedRef,
    saveFn: async () => false,
  });
  assert.equal(failureReasons.length, 2);
});

test('persistSnapshotWithFeedback surfaces rejected storage writes and ignores cancelled flushes', async () => {
  const snapshot = { ...empty(), players: [{ name: 'Keeper' }] } as PersistableSnapshot;
  const failureNotifiedRef = { current: false };
  const failureReasons: string[] = [];

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const failed = await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => {},
      onPersistFailed: (reason) => failureReasons.push(reason),
      failureNotifiedRef,
      saveFn: async () => {
        throw new Error('QuotaExceededError');
      },
    });
    assert.equal(failed, false);
    assert.deepEqual(failureReasons, [DEFAULT_PERSIST_FAILED_REASON]);

    // Second consecutive rejection is throttled
    await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => {},
      onPersistFailed: (reason) => failureReasons.push(reason),
      failureNotifiedRef,
      saveFn: async () => {
        throw new Error('Second error in streak');
      },
    });
    assert.equal(failureReasons.length, 1);

    // Cancelled flush does not notify even on a fresh failure streak
    const freshRef = { current: false };
    await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => {},
      onPersistFailed: (reason) => failureReasons.push(reason),
      failureNotifiedRef: freshRef,
      isCancelled: () => true,
      saveFn: async () => false,
    });
    assert.equal(failureReasons.length, 1);
  } finally {
    console.warn = originalWarn;
  }
});

test('R228: cold-start IndexedDB restore over compacted localStorage triggers zero writebacks until a user edit changes snapshot', async () => {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  const hooks: Array<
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

  let pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
  const renderHook = (props: Parameters<typeof useSavePersistence>[0]) => {
    let cursor = 0;
    pendingEffects = [];
    const dispatcher = {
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

  const syncedAt = '2026-12-15T12:00:00.000Z';
  const hydratedSave = {
    saveDateLabel: '15/01/2027',
    updatedSquad: [{ id: 'p1', name: 'Keeper' }],
  };
  const compactedLocal: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: syncedAt,
    saveDate: '15/01/2027',
    nextFixture: 'vs Lommel',
    leagueStandingSub: '#4',
    wageSpend: '£10K',
    balance: '£500K',
    players: [{ id: 'p1', name: 'Keeper' }] as never,
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
    localStorageCompacted: true,
  };
  const idbStateRecord: FmHubPersistedState = {
    ...compactedLocal,
    localStorageCompacted: undefined,
  };

  const localMap = new Map<string, string>([[FM27_STORAGE_KEY, JSON.stringify(compactedLocal)]]);
  const idbStore = new Map<string, unknown>([
    [FM27_STORAGE_KEY, idbStateRecord],
    [FM27_HYDRATED_SAVE_KEY, hydratedSave],
  ]);
  let localWriteCount = 0;
  let idbPutCount = 0;

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;

  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { window?: unknown }).window = {
    setTimeout: (cb: () => void) => {
      const id = nextTimerId++;
      scheduledTimers.set(id, cb);
      return id;
    },
    clearTimeout: (id: number) => {
      scheduledTimers.delete(id);
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localWriteCount += 1;
        localMap.set(k, v);
      },
      removeItem: (k: string) => localMap.delete(k),
    },
    indexedDB: {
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
    },
  };

  try {
    const restoredSnapshots: FmHubPersistedState[] = [];
    let currentSnapshot: PersistableSnapshot = empty();
    const baseHandlers = {
      onRestore: (saved: FmHubPersistedState) => {
        restoredSnapshots.push(saved);
        currentSnapshot = {
          ...currentSnapshot,
          saveDate: saved.saveDate,
          players: saved.players,
          hydratedFmSave: saved.hydratedFmSave,
        };
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
    };

    // 1. Mount: synchronously restores compacted localStorage shell and kicks off IDB read.
    renderHook({ ...baseHandlers, snapshot: currentSnapshot });
    // Commit localStorage restore while autosave gate is still closed.
    renderHook({ ...baseHandlers, snapshot: currentSnapshot });

    // Wait for IDB restore + gate unlock microtasks to settle.
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(restoredSnapshots.length, 2, 'should restore localStorage then upgrade from IDB');
    assert.ok(currentSnapshot.hydratedFmSave, 'restored snapshot must include IDB hydratedFmSave');

    // 2. React commits the IDB-restored snapshot after autosaveGateRef opened.
    renderHook({ ...baseHandlers, snapshot: currentSnapshot });
    assert.equal(
      scheduledTimers.size,
      0,
      'restored IndexedDB commit must not schedule a redundant autosave timer',
    );
    assert.equal(localWriteCount, 0);
    assert.equal(idbPutCount, 0);

    // 3. A real user edit after restore DOES schedule and flush autosave.
    const editedSnapshot: PersistableSnapshot = {
      ...currentSnapshot,
      nextFixture: 'vs Beerschot',
    };
    renderHook({ ...baseHandlers, snapshot: editedSnapshot });
    assert.equal(scheduledTimers.size, 1, 'real user edit must schedule autosave');
    for (const cb of scheduledTimers.values()) cb();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(localWriteCount, 1);
    assert.equal(idbPutCount, 1, 'unchanged hydratedFmSave ref must only write FM27_STORAGE_KEY');
  } finally {
    for (const hook of hooks) {
      if (hook?.kind === 'effect' && typeof hook.entry.cleanup === 'function') {
        hook.entry.cleanup();
      }
    }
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
  }
});

test('R270: persistSnapshotWithFeedback fires onPersistFailed on double quota failure and onPersisted when hydrated localStorage fallback succeeds', async () => {
  const localMap = new Map<string, string>();
  let maxLocalChars = 0;

  const failingOpenIdb = {
    open: () => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        if (typeof req.onerror === 'function') (req.onerror as () => void)();
      });
      return req;
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (v.length > maxLocalChars) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        localMap.set(k, v);
      },
      removeItem: (k: string) => localMap.delete(k),
    },
    indexedDB: failingOpenIdb,
  };

  const snapshot = {
    ...empty(),
    saveDate: '15/01/2027',
    players: [{ id: 'p1', name: 'Keeper' }],
    hydratedFmSave: {
      saveDateLabel: '15/01/2027',
      updatedSquad: [{ id: 'p1', name: 'Keeper' }],
      updatedMatches: [],
      updatedStaff: [],
      recruitmentTargets: Array.from({ length: 50 }, (_, i) => ({
        uid: 500 + i,
        name: `Target ${i}`,
      })),
      analystPromptContext: 'x'.repeat(2_000),
      decodedPayload: { meta: { clubName: 'KVV Zelzate' } },
    },
  } as unknown as PersistableSnapshot;

  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const persistedCalls: number[] = [];
    const failureReasons: string[] = [];
    const failureNotifiedRef = { current: false };

    // 1. Tight quota fits only the compact shell, not any hydrated fallback tier -> must fail and roll back.
    maxLocalChars = 450;
    const failed = await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => persistedCalls.push(1),
      onPersistFailed: (reason) => failureReasons.push(reason),
      failureNotifiedRef,
    });
    assert.equal(failed, false);
    assert.equal(persistedCalls.length, 0);
    assert.deepEqual(failureReasons, [DEFAULT_PERSIST_FAILED_REASON]);
    assert.equal(
      localMap.has(FM27_STORAGE_KEY),
      false,
      'orphaned compact shell must be removed after double quota failure',
    );

    // 2. When localStorage has space for hydrated fallback, persistSnapshotWithFeedback recovers and calls onPersisted.
    maxLocalChars = Number.POSITIVE_INFINITY;
    const recovered = await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => persistedCalls.push(1),
      onPersistFailed: (reason) => failureReasons.push(reason),
      failureNotifiedRef,
    });
    assert.equal(recovered, true);
    assert.equal(persistedCalls.length, 1);
    assert.equal(failureNotifiedRef.current, false);
    assert.ok(localMap.has(FM27_STORAGE_KEY));
  } finally {
    console.warn = originalWarn;
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});
