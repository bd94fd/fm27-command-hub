import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { flushMicrotasks, yieldToEventLoop } from '../testUtils/asyncSync.ts';

async function flushAsync(): Promise<void> {
  await flushMicrotasks(12);
  await yieldToEventLoop();
  await flushMicrotasks(12);
}
import {
  DEFAULT_PERSIST_FAILED_REASON,
  hasPersistableContent,
  persistSnapshotWithFeedback,
  useSavePersistence,
  type CrossTabConflict,
  type PersistableSnapshot,
} from './useSavePersistence.ts';
import {
  FM27_HYDRATED_SAVE_KEY,
  FM27_STORAGE_KEY,
  readStoredCampaignRevision,
  type FmHubPersistedState,
} from '../services/fmStorage.ts';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache.ts';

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

  let pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
  const renderHook = (props: Parameters<typeof useSavePersistence>[0]) => {
    let cursor = 0;
    pendingEffects = [];
    const dispatcher = {
      useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
        const idx = cursor++;
        if (!hooks[idx]) {
          const value = typeof initial === 'function' ? (initial as () => T)() : initial;
          hooks[idx] = { kind: 'state', value };
        }
        const slot = hooks[idx] as { kind: 'state'; value: T };
        const setState = (next: T | ((prev: T) => T)) => {
          slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
        };
        return [slot.value, setState];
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
        if (k === FM27_STORAGE_KEY) {
          localWriteCount += 1;
        }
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
    await flushAsync();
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
    await flushAsync();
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

test('R420: useSavePersistence pagehide abort keeps rev 1 intact across reload and stranded compact shells recover via cold start and loadLatestFromStorage', async () => {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: void | (() => void);
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null) => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const createHookRunner = () => {
    const hooks: HookSlot[] = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const dispatcher = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
          },
          useRef<T>(initialValue: T) {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'ref') return existing.ref as { current: T };
            const ref = { current: initialValue };
            hooks[idx] = { kind: 'ref', ref };
            return ref;
          },
          useCallback<T>(fn: T, deps: readonly unknown[]): T {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
              return existing.fn as T;
            }
            hooks[idx] = { kind: 'callback', fn, deps };
            return fn;
          },
          useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
            const idx = cursor++;
            const nextDeps = deps ? [...deps] : null;
            const existing = hooks[idx];
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const hydratedSave = {
    saveDateLabel: '15/01/2027',
    updatedSquad: [{ id: 'p1', name: 'Keeper' }],
  };
  const rev1Record: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-15T12:00:00.000Z',
    syncRevision: 1,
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
  };

  const localMap = new Map<string, string>([
    [FM27_STORAGE_KEY, JSON.stringify({ ...rev1Record, localStorageCompacted: true })],
  ]);
  const idbStore = new Map<string, unknown>([
    [FM27_STORAGE_KEY, rev1Record],
    [FM27_HYDRATED_SAVE_KEY, hydratedSave],
  ]);
  const deletedIdbKeys: string[] = [];
  let abortIdbWrites = false;
  const pendingAborts: Array<() => void> = [];

  const makeMockEnv = () => {
    const windowListeners = new Map<string, Set<() => void>>();
    const scheduledTimers = new Map<number, () => void>();
    let nextTimerId = 1;
    const mockWindow = {
      setTimeout: (cb: () => void) => {
        const id = nextTimerId++;
        scheduledTimers.set(id, cb);
        return id;
      },
      clearTimeout: (id: number) => {
        scheduledTimers.delete(id);
      },
      addEventListener: (event: string, cb: () => void) => {
        const set = windowListeners.get(event) ?? new Set<() => void>();
        set.add(cb);
        windowListeners.set(event, set);
      },
      removeEventListener: (event: string, cb: () => void) => {
        windowListeners.get(event)?.delete(cb);
      },
      localStorage: {
        getItem: (k: string) => localMap.get(k) ?? null,
        setItem: (k: string, v: string) => localMap.set(k, v),
        removeItem: (k: string) => localMap.delete(k),
      },
      indexedDB: {
        open: () => {
          const req: Record<string, unknown> = {
            result: {
              objectStoreNames: { contains: () => true },
              close: () => {},
              transaction: (_storeNames?: string | string[], mode?: string) => {
                if (mode === 'readwrite') readwriteTxCount += 1;
                const staged: Array<[string, unknown]> = [];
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
                      staged.push([key, val]);
                      if (staged.length === 1) {
                        queueMicrotask(() => {
                          if (abortIdbWrites) {
                            pendingAborts.push(() => {
                              if (typeof tx.onabort === 'function') (tx.onabort as () => void)();
                            });
                            return;
                          }
                          for (const [k, v] of staged) idbStore.set(k, v);
                          if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                        });
                      }
                    },
                    delete: (key: string) => {
                      deletedIdbKeys.push(key);
                      idbStore.delete(key);
                      queueMicrotask(() => {
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    },
                  }),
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
      },
    };
    let readwriteTxCount = 0;
    let idbPutCount = 0;
    return {
      mockWindow,
      getReadwriteTxCount: () => readwriteTxCount,
      getIdbPutCount: () => idbPutCount,
      firePageHide: () => {
        for (const cb of windowListeners.get('pagehide') ?? []) cb();
      },
      flushTimers: () => {
        for (const [id, cb] of Array.from(scheduledTimers.entries())) {
          scheduledTimers.delete(id);
          cb();
        }
      },
    };
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const session1 = createHookRunner();
  const session2 = createHookRunner();
  const session3 = createHookRunner();

  try {
    // Session 1: boot from rev 1, edit tactics, then fire pagehide while IDB write aborts.
    const env1 = makeMockEnv();
    (globalThis as { window?: unknown }).window = env1.mockWindow;

    const restored1: FmHubPersistedState[] = [];
    const baseProps1 = {
      onRestore: (saved: FmHubPersistedState) => restored1.push(saved),
      onJourneyReport: () => {},
      onPersisted: () => {},
    };
    session1.render({ ...baseProps1, snapshot: empty() });
    await flushAsync();
    assert.equal(restored1.length, 2);
    const hydratedRestored = restored1[1];
    assert.ok(hydratedRestored?.hydratedFmSave);

    // Apply restored snapshot (skipped via pendingRestoreSkipRef), then make an edit.
    const { version: _v1, lastSyncedAt: _l1, syncRevision: _r1, ...editable1 } = hydratedRestored;
    session1.render({ ...baseProps1, snapshot: editable1 });
    abortIdbWrites = true;
    session1.render({
      ...baseProps1,
      snapshot: { ...editable1, nextFixture: 'vs Uncommitted Tab Close' },
    });
    const txBeforePageHide = env1.getReadwriteTxCount();
    const putBeforePageHide = env1.getIdbPutCount();
    env1.firePageHide();
    assert.equal(
      env1.getReadwriteTxCount(),
      txBeforePageHide + 1,
      'pagehide must open a readwrite IndexedDB transaction synchronously before returning',
    );
    await flushAsync();
    assert.ok(
      env1.getIdbPutCount() > putBeforePageHide,
      'pagehide must submit store.put inside the synchronously opened readwrite transaction after revision check',
    );

    // Unload aborted IDB: localStorage must STILL be at rev 1.
    const rawAfterPageHide = JSON.parse(
      localMap.get(FM27_STORAGE_KEY) || '{}',
    ) as FmHubPersistedState;
    assert.equal(rawAfterPageHide.syncRevision, 1);
    assert.equal(rawAfterPageHide.nextFixture, 'vs Lommel');

    // Snapshot on-disk storage at Session 1 tab termination, then drain Session 1's
    // aborted mock IDB transaction so the shared module write queue is idle for Session 2.
    const diskLocalAtTabClose = new Map(localMap);
    const diskIdbAtTabClose = new Map(idbStore);
    session1.unmount();
    while (pendingAborts.length > 0) pendingAborts.shift()?.();
    await flushAsync();

    // Session 2: reload in a fresh tab from the exact on-disk state captured at tab close.
    abortIdbWrites = false;
    localMap.clear();
    for (const [k, v] of diskLocalAtTabClose) localMap.set(k, v);
    idbStore.clear();
    for (const [k, v] of diskIdbAtTabClose) idbStore.set(k, v);
    const env2 = makeMockEnv();
    (globalThis as { window?: unknown }).window = env2.mockWindow;

    const restored2: FmHubPersistedState[] = [];
    const baseProps2 = {
      onRestore: (saved: FmHubPersistedState) => restored2.push(saved),
      onJourneyReport: () => {},
      onPersisted: () => {},
    };
    session2.render({ ...baseProps2, snapshot: empty() });
    await flushAsync();
    assert.equal(restored2.length, 2);
    assert.ok(restored2[1]?.hydratedFmSave, 'Session 2 must restore hydratedFmSave from rev 1');

    const { version: _v2, lastSyncedAt: _l2, syncRevision: _r2, ...editable2 } = restored2[1];
    session2.render({ ...baseProps2, snapshot: editable2 });
    session2.render({
      ...baseProps2,
      snapshot: { ...editable2, nextFixture: 'vs Committed Session 2' },
    });
    env2.flushTimers();
    await flushAsync();

    assert.equal(
      deletedIdbKeys.includes(FM27_HYDRATED_SAVE_KEY),
      false,
      'Session 2 edit must not delete FM27_HYDRATED_SAVE_KEY',
    );
    assert.equal(
      (JSON.parse(localMap.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState).syncRevision,
      2,
    );
    session2.unmount();

    // Session 3: simulate an already-stranded rev 5 compact shell in localStorage vs rev 2 in IDB.
    localMap.set(
      FM27_STORAGE_KEY,
      JSON.stringify({
        ...rev1Record,
        syncRevision: 5,
        lastSyncedAt: '2026-12-16T12:00:00.000Z',
        nextFixture: 'vs Stranded Rev 5',
        localStorageCompacted: true,
        hydratedFmSave: null,
      }),
    );
    const env3 = makeMockEnv();
    (globalThis as { window?: unknown }).window = env3.mockWindow;

    const restored3: FmHubPersistedState[] = [];
    const api3 = session3.render({
      snapshot: empty(),
      onRestore: (saved) => restored3.push(saved),
      onJourneyReport: () => {},
      onPersisted: () => {},
    });
    await flushAsync();
    assert.equal(
      restored3.length,
      2,
      'cold start must upgrade stranded rev 5 shell from rev 2 IDB',
    );
    assert.ok(restored3[1]?.hydratedFmSave);

    // loadLatestFromStorage (readLatestPersistedCampaign) must also prefer full IDB save.
    const loadedLatest = await api3.loadLatestFromStorage();
    assert.equal(loadedLatest, true);
    assert.ok(
      restored3[restored3.length - 1]?.hydratedFmSave,
      'readLatestPersistedCampaign must prefer full IndexedDB save over stranded compact shell',
    );
    session3.unmount();
  } finally {
    abortIdbWrites = false;
    while (pendingAborts.length > 0) pendingAborts.shift()?.();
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

test('R425: loadLatestFromStorage rehydrates saved campaign on Demo Mode exit, handles empty storage without external-clear side effects, and aborts on re-entry or real import', async () => {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: void | (() => void);
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null) => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const createHookRunner = () => {
    const hooks: HookSlot[] = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const dispatcher = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
          },
          useRef<T>(initialValue: T) {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'ref') return existing.ref as { current: T };
            const ref = { current: initialValue };
            hooks[idx] = { kind: 'ref', ref };
            return ref;
          },
          useCallback<T>(fn: T, deps: readonly unknown[]): T {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
              return existing.fn as T;
            }
            hooks[idx] = { kind: 'callback', fn, deps };
            return fn;
          },
          useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
            const idx = cursor++;
            const nextDeps = deps ? [...deps] : null;
            const existing = hooks[idx];
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const savedCampaign: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-16T10:00:00.000Z',
    syncRevision: 3,
    saveDate: '10/02/2027',
    nextFixture: 'vs Genk',
    leagueStandingSub: '#2',
    wageSpend: '£18K',
    balance: '£1.2M',
    players: [{ id: 'p-real', name: 'Real Captain' }] as never,
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
  };

  const localMap = new Map<string, string>([[FM27_STORAGE_KEY, JSON.stringify(savedCampaign)]]);
  const idbStore = new Map<string, unknown>([[FM27_STORAGE_KEY, savedCampaign]]);
  let deferIdbRead = false;
  const deferredIdbGets: Array<() => void> = [];
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;
  let localWriteCount = 0;

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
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
            close: () => {},
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    const deliver = () => {
                      getReq.result = idbStore.get(key);
                      if (typeof getReq.onsuccess === 'function') {
                        (getReq.onsuccess as () => void)();
                      }
                    };
                    if (deferIdbRead) {
                      deferredIdbGets.push(deliver);
                    } else {
                      queueMicrotask(deliver);
                    }
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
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
          },
        };
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req;
      },
    },
  };

  const runner = createHookRunner();
  try {
    const restored: FmHubPersistedState[] = [];
    let externalClearCalls = 0;
    let currentSnapshot: PersistableSnapshot = empty();
    const baseHandlers = {
      onRestore: (saved: FmHubPersistedState) => {
        restored.push(saved);
        currentSnapshot = {
          ...empty(),
          saveDate: saved.saveDate,
          nextFixture: saved.nextFixture,
          players: saved.players,
        };
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onExternalClear: () => {
        externalClearCalls += 1;
      },
    };

    // Cold start restores the saved campaign and opens autosaveGateRef.
    let api = runner.render({ ...baseHandlers, snapshot: currentSnapshot, isDemoMode: false });
    await flushAsync();
    api = runner.render({ ...baseHandlers, snapshot: currentSnapshot, isDemoMode: false });
    assert.equal(restored.length, 1);

    // 1. Enter Demo Mode (calls cancelPendingRestore), then exit Demo Mode with saved campaign.
    api.cancelPendingRestore();
    api = runner.render({
      ...baseHandlers,
      snapshot: { ...empty(), players: [{ id: 'demo', name: 'Demo Striker' }] as never },
      isDemoMode: true,
    });
    api.pauseAutosave();
    const exitWithSave = await api.loadLatestFromStorage({ fromDemoExit: true });
    assert.equal(exitWithSave, true, 'Demo Mode exit must rehydrate saved campaign');
    assert.equal(restored.length, 2);
    assert.equal(restored[1]?.nextFixture, 'vs Genk');
    assert.equal(externalClearCalls, 0);

    // Committing the restored snapshot skips echo writeback; a subsequent edit resumes autosave.
    api = runner.render({ ...baseHandlers, snapshot: currentSnapshot, isDemoMode: false });
    assert.equal(scheduledTimers.size, 0, 'restored commit must not echo-write back');
    api = runner.render({
      ...baseHandlers,
      snapshot: { ...currentSnapshot, nextFixture: 'vs Antwerp' },
      isDemoMode: false,
    });
    assert.equal(scheduledTimers.size, 1, 'autosave must resume after Demo Mode exit restore');
    scheduledTimers.clear();
    assert.equal(localWriteCount, 0);

    // 2. Demo Mode exit with empty storage resumes autosave and skips onExternalClear.
    localMap.clear();
    idbStore.clear();
    api.pauseAutosave();
    const exitEmpty = await api.loadLatestFromStorage({ fromDemoExit: true });
    assert.equal(exitEmpty, false);
    assert.equal(
      externalClearCalls,
      0,
      'Demo Mode exit with empty storage must not fire onExternalClear',
    );
    api = runner.render({
      ...baseHandlers,
      snapshot: { ...empty(), players: [{ id: 'p-new', name: 'Fresh Signing' }] as never },
      isDemoMode: false,
    });
    assert.equal(
      scheduledTimers.size,
      1,
      'autosave must resume cleanly after Demo Mode exit with empty storage',
    );
    scheduledTimers.clear();

    // Default loadLatestFromStorage() (cross-tab conflict recovery) still fires onExternalClear.
    const conflictEmpty = await api.loadLatestFromStorage();
    assert.equal(conflictEmpty, false);
    assert.equal(
      externalClearCalls,
      1,
      'R423 cross-tab empty load must still call onExternalClear',
    );

    // 3. Re-entering Demo Mode during in-flight async rehydration aborts without restoring or resuming autosave.
    localMap.set(FM27_STORAGE_KEY, JSON.stringify(savedCampaign));
    idbStore.set(FM27_STORAGE_KEY, savedCampaign);
    deferIdbRead = true;
    api.pauseAutosave();
    const pendingReentry = api.loadLatestFromStorage({ fromDemoExit: true });
    await flushAsync();
    // User re-enters Demo Mode while IndexedDB read is still pending.
    api = runner.render({
      ...baseHandlers,
      snapshot: { ...empty(), players: [{ id: 'demo-2', name: 'Demo Reentry' }] as never },
      isDemoMode: true,
    });
    while (deferredIdbGets.length > 0) deferredIdbGets.shift()?.();
    const reentryResult = await pendingReentry;
    assert.equal(reentryResult, false, 're-entering Demo Mode must abort stale rehydration');
    assert.equal(restored.length, 2, 'aborted rehydration must not invoke onRestore');
    assert.equal(externalClearCalls, 1);

    // 4. Real import calling cancelPendingRestore() during in-flight async rehydration aborts cleanly
    //    and leaves autosave paused until the import explicitly resumes it.
    api = runner.render({ ...baseHandlers, snapshot: empty(), isDemoMode: false });
    api.pauseAutosave();
    const pendingImportRace = api.loadLatestFromStorage({ fromDemoExit: true });
    await flushAsync();
    api.cancelPendingRestore();
    while (deferredIdbGets.length > 0) deferredIdbGets.shift()?.();
    const importRaceResult = await pendingImportRace;
    assert.equal(importRaceResult, false, 'cancelPendingRestore must abort stale rehydration');
    assert.equal(restored.length, 2, 'cancelled rehydration must not overwrite imported state');
    api = runner.render({
      ...baseHandlers,
      snapshot: { ...empty(), players: [{ id: 'p-imp', name: 'Imported Player' }] as never },
      isDemoMode: false,
    });
    assert.equal(
      scheduledTimers.size,
      0,
      'cancelled rehydration must not resume autosave while paused',
    );
  } finally {
    deferIdbRead = false;
    while (deferredIdbGets.length > 0) deferredIdbGets.shift()?.();
    runner.unmount();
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

test('R439: onColdStartSettled fires once per cold start across empty, dual-storage restore, and IndexedDB failure', async () => {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  const createRunner = () => {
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
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const prev = internals.H;
        internals.H = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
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
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
              pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
            }
          },
        };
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
      },
      unmount() {
        for (const hook of hooks) {
          if (hook?.kind === 'effect' && typeof hook.entry.cleanup === 'function') {
            hook.entry.cleanup();
          }
        }
      },
    };
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const localMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  let failIdbOpen = false;

  const mockIndexedDB = {
    open() {
      const req: Record<string, unknown> = { result: null, error: null };
      queueMicrotask(() => {
        if (failIdbOpen) {
          req.error = new Error('IDB unavailable');
          if (typeof req.onerror === 'function') (req.onerror as () => void)();
          return;
        }
        const db = {
          objectStoreNames: { contains: () => true },
          transaction: () => ({
            objectStore: () => ({
              get: (key: string) => {
                const getReq: Record<string, unknown> = {};
                queueMicrotask(() => {
                  getReq.result = idbStore.get(key);
                  if (typeof getReq.onsuccess === 'function') (getReq.onsuccess as () => void)();
                });
                return getReq;
              },
            }),
          }),
          close: () => {},
        };
        req.result = db;
        if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
      });
      return req;
    },
  };

  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => localMap.set(k, v),
      removeItem: (k: string) => localMap.delete(k),
    },
    indexedDB: mockIndexedDB,
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const savedCampaign: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-15T12:00:00.000Z',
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
  };

  try {
    // 1. Empty cold start -> settles once with false
    const emptyCalls: boolean[] = [];
    const emptyRunner = createRunner();
    emptyRunner.render({
      snapshot: empty(),
      onRestore: () => {},
      onColdStartSettled: (hasExisting) => emptyCalls.push(hasExisting),
      onJourneyReport: () => {},
      onPersisted: () => {},
      onPersistFailed: () => {},
    });
    await flushAsync();
    assert.deepEqual(emptyCalls, [false]);
    emptyRunner.unmount();

    // 2. Both localStorage and IndexedDB restore -> still settles once with true
    localMap.set(FM27_STORAGE_KEY, JSON.stringify(savedCampaign));
    idbStore.set(FM27_STORAGE_KEY, {
      ...savedCampaign,
      lastSyncedAt: '2026-12-16T12:00:00.000Z',
    });
    const dualCalls: boolean[] = [];
    let restoreCount = 0;
    const dualRunner = createRunner();
    dualRunner.render({
      snapshot: empty(),
      onRestore: () => {
        restoreCount += 1;
      },
      onColdStartSettled: (hasExisting) => dualCalls.push(hasExisting),
      onJourneyReport: () => {},
      onPersisted: () => {},
      onPersistFailed: () => {},
    });
    await flushAsync();
    assert.equal(restoreCount, 2, 'both localStorage and IndexedDB should restore');
    assert.deepEqual(dualCalls, [true], 'onColdStartSettled must fire once');
    dualRunner.unmount();

    // 3. IndexedDB failure on empty storage -> still settles once with false
    localMap.clear();
    idbStore.clear();
    failIdbOpen = true;
    const errCalls: boolean[] = [];
    const errRunner = createRunner();
    errRunner.render({
      snapshot: empty(),
      onRestore: () => {},
      onColdStartSettled: (hasExisting) => errCalls.push(hasExisting),
      onJourneyReport: () => {},
      onPersisted: () => {},
      onPersistFailed: () => {},
    });
    await flushAsync();
    assert.deepEqual(errCalls, [false]);
    errRunner.unmount();
  } finally {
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

test('R483: persistSnapshotWithFeedback invokes onRevisionCommitted on cancelled committed save without calling onPersisted', async () => {
  const snapshot = { ...empty(), players: [{ name: 'Keeper' }] } as PersistableSnapshot;
  const failureNotifiedRef = { current: false };
  let persistedCount = 0;
  let committedCount = 0;
  let failedCount = 0;
  let conflictCount = 0;

  const cancelledCommit = await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => {
      persistedCount += 1;
    },
    onRevisionCommitted: () => {
      committedCount += 1;
    },
    onPersistFailed: () => {
      failedCount += 1;
    },
    onConflict: () => {
      conflictCount += 1;
    },
    failureNotifiedRef,
    isCancelled: () => true,
    saveFn: async () => true,
  });

  assert.equal(cancelledCommit, true);
  assert.equal(committedCount, 1, 'cancelled committed save must still invoke onRevisionCommitted');
  assert.equal(persistedCount, 0, 'cancelled save must not invoke onPersisted');
  assert.equal(failedCount, 0);
  assert.equal(conflictCount, 0);

  // Cancelled failed save must NOT invoke onRevisionCommitted
  await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => {
      persistedCount += 1;
    },
    onRevisionCommitted: () => {
      committedCount += 1;
    },
    failureNotifiedRef,
    isCancelled: () => true,
    saveFn: async () => false,
  });
  assert.equal(committedCount, 1);

  // Cancelled conflicted save must NOT invoke onRevisionCommitted
  await persistSnapshotWithFeedback(snapshot, {
    onPersisted: () => {
      persistedCount += 1;
    },
    onRevisionCommitted: () => {
      committedCount += 1;
    },
    onConflict: () => {
      conflictCount += 1;
    },
    failureNotifiedRef,
    isCancelled: () => true,
    saveFn: async (_snap, opts) => {
      opts?.onConflict?.({
        expectedRevision: 1,
        storedRevision: 2,
        storedSyncedAt: '2026-12-18T10:00:00.000Z',
        reason: 'newer_revision',
      });
      return false;
    },
  });
  assert.equal(committedCount, 1);
  assert.equal(conflictCount, 0);
});

test('R483: rapid two-edit sequence with deferred IndexedDB write avoids false newer_revision conflict while preserving real cross-tab conflict detection', async () => {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const createRunner = () => {
    const hooks: HookSlot[] = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const dispatcher = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
          },
          useRef<T>(initialValue: T) {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'ref') return existing.ref as { current: T };
            const ref = { current: initialValue };
            hooks[idx] = { kind: 'ref', ref };
            return ref;
          },
          useCallback<T>(fn: T, deps: readonly unknown[]): T {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
              return existing.fn as T;
            }
            hooks[idx] = { kind: 'callback', fn, deps };
            return fn;
          },
          useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
            const idx = cursor++;
            const nextDeps = deps ? [...deps] : null;
            const existing = hooks[idx];
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const hydratedSave = {
    saveDateLabel: '18/12/2026',
    updatedSquad: [{ id: 'p1', name: 'Keeper' }],
  };
  const rev1Record: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-18T09:00:00.000Z',
    syncRevision: 1,
    saveDate: '18/12/2026',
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
  };

  const localMap = new Map<string, string>([
    [FM27_STORAGE_KEY, JSON.stringify({ ...rev1Record, localStorageCompacted: true })],
  ]);
  const idbStore = new Map<string, unknown>([
    [FM27_STORAGE_KEY, rev1Record],
    [FM27_HYDRATED_SAVE_KEY, hydratedSave],
  ]);
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;
  let deferNextIdbPut = false;
  let releaseDeferredPut: (() => void) | null = null;

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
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
      setItem: (k: string, v: string) => localMap.set(k, v),
      removeItem: (k: string) => localMap.delete(k),
    },
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const staged: Array<[string, unknown]> = [];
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
                    staged.push([key, val]);
                    if (staged.length === 1) {
                      const commit = () => {
                        for (const [k, v] of staged) idbStore.set(k, v);
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      };
                      if (deferNextIdbPut) {
                        deferNextIdbPut = false;
                        releaseDeferredPut = commit;
                      } else {
                        queueMicrotask(commit);
                      }
                    }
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
          },
        };
        queueMicrotask(() => {
          if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
        });
        return req;
      },
    },
  };

  const flushTimers = () => {
    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
  };

  const runner = createRunner();
  try {
    const conflicts: Array<CrossTabConflict | null> = [];
    let persistedCount = 0;
    let currentSnapshot: PersistableSnapshot = empty();
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
        currentSnapshot = rest;
      },
      onJourneyReport: () => {},
      onPersisted: () => {
        persistedCount += 1;
      },
      onConflict: (c: CrossTabConflict | null) => conflicts.push(c),
    };

    // Cold start from rev 1
    runner.render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();
    runner.render({ ...handlers, snapshot: currentSnapshot });
    assert.equal(scheduledTimers.size, 0);

    // Edit 1 starts flushing with a deferred IDB write (expectedRevision: 1)
    deferNextIdbPut = true;
    const edit1: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Edit 1' };
    runner.render({ ...handlers, snapshot: edit1 });
    flushTimers();
    await flushAsync();
    assert.ok(releaseDeferredPut, 'Edit 1 IDB write should be in flight');

    // Edit 2 arrives while Edit 1 is in flight -> cancels Edit 1's effect
    const edit2: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Edit 2' };
    runner.render({ ...handlers, snapshot: edit2 });
    assert.equal(scheduledTimers.size, 1, 'Edit 2 should have a pending debounce timer');

    // Edit 1's IDB write finishes and writes rev 2 to localStorage
    (releaseDeferredPut as () => void)();
    releaseDeferredPut = null;
    await flushAsync();

    assert.equal(readStoredCampaignRevision().revision, 2);
    assert.equal(persistedCount, 0, 'cancelled Edit 1 must not invoke onPersisted');
    assert.equal(conflicts.filter(Boolean).length, 0);

    // Edit 2 flushes -> knownRevisionRef was synced to 2, so rev 3 succeeds cleanly
    flushTimers();
    await flushAsync();
    assert.equal(readStoredCampaignRevision().revision, 3);
    assert.equal(persistedCount, 1);
    assert.equal(conflicts.filter(Boolean).length, 0);

    // Now verify real cross-tab conflict detection is preserved when another tab writes rev 5
    // while Edit 3 (expectedRevision: 3) is in flight and cancelled by Edit 4.
    deferNextIdbPut = true;
    const edit3: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Edit 3' };
    runner.render({ ...handlers, snapshot: edit3 });
    flushTimers();
    await flushAsync();
    assert.ok(releaseDeferredPut);

    const edit4: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Edit 4' };
    runner.render({ ...handlers, snapshot: edit4 });

    // Edit 3 commits rev 4
    (releaseDeferredPut as () => void)();
    releaseDeferredPut = null;
    await flushAsync();
    assert.equal(readStoredCampaignRevision().revision, 4);

    // Simulate another tab writing rev 5 before Edit 4 flushes (and before knownRevisionRef could advance past 4)
    localMap.set(
      FM27_STORAGE_KEY,
      JSON.stringify({
        ...rev1Record,
        syncRevision: 5,
        lastSyncedAt: '2026-12-18T09:10:00.000Z',
        nextFixture: 'vs Other Tab Rev 5',
      }),
    );
    localMap.delete('fm27_command_hub_state_meta_v1');

    // Edit 4 flushes with knownRevisionRef at 4 (flushExpectedRevision + 1), NOT 5
    flushTimers();
    await flushAsync();
    const detected = conflicts.filter((c): c is CrossTabConflict => c !== null);
    assert.equal(
      detected.length,
      1,
      'real concurrent rev 5 from another tab must trigger conflict',
    );
    assert.equal(detected[0].reason, 'newer_revision');
    assert.equal(detected[0].expectedRevision, 4);
    assert.equal(detected[0].storedRevision, 5);
  } finally {
    runner.unmount();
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

test('R495: isColdStartHydrated starts false, flips true on settle or cancelPendingRestore, and still fires onColdStartSettled once while blocking stale IndexedDB restore', async () => {
  const localMap = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => localMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      localMap.set(key, value);
    },
    removeItem: (key: string) => {
      localMap.delete(key);
    },
  };

  let releaseIdbGet: ((record: unknown) => void) | null = null;
  const mockIndexedDb = {
    open: () => {
      const openReq: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          transaction: () => ({
            objectStore: () => ({
              get: () => {
                const getReq: Record<string, unknown> = {};
                releaseIdbGet = (record: unknown) => {
                  getReq.result = record;
                  (getReq.onsuccess as (() => void) | undefined)?.();
                };
                return getReq;
              },
              put: () => {
                const putReq: Record<string, unknown> = {};
                queueMicrotask(() => (putReq.onsuccess as (() => void) | undefined)?.());
                return putReq;
              },
            }),
          }),
          close: () => {},
        },
      };
      queueMicrotask(() => (openReq.onsuccess as (() => void) | undefined)?.());
      return openReq;
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: mockLocalStorage,
    indexedDB: mockIndexedDb,
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null) =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  const createRunner = () => {
    const hooks: Array<
      | { kind: 'state'; value: unknown }
      | { kind: 'ref'; current: unknown }
      | { kind: 'callback'; fn: unknown; deps: readonly unknown[] | null }
      | { kind: 'effect'; entry: EffectEntry }
    > = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const prev = internals.H;
        internals.H = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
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
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
              pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
            }
          },
        };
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot?.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const runner = createRunner();
  try {
    const restored: FmHubPersistedState[] = [];
    const settledCalls: boolean[] = [];
    const baseProps: Parameters<typeof useSavePersistence>[0] = {
      snapshot: empty(),
      onRestore: (saved) => restored.push(saved),
      onJourneyReport: () => {},
      onPersisted: () => {},
      onColdStartSettled: (hasExistingSave) => settledCalls.push(hasExistingSave),
    };

    const initial = runner.render(baseProps);
    assert.equal(initial.isColdStartHydrated, false);
    assert.equal(settledCalls.length, 0);

    // User triggers an early action (e.g. Try Sample Club) before IndexedDB resolves
    initial.cancelPendingRestore();
    const afterCancel = runner.render(baseProps);
    assert.equal(afterCancel.isColdStartHydrated, true);
    assert.deepEqual(settledCalls, [false]);

    // Stale IndexedDB snapshot resolves afterward — must NOT apply over user action or double-fire settled
    await flushAsync();
    const finishIdbGet = releaseIdbGet as ((record: unknown) => void) | null;
    finishIdbGet?.({
      version: 1,
      lastSyncedAt: '2026-12-18T10:00:00.000Z',
      syncRevision: 2,
      saveDate: '18 Dec 2026',
      nextFixture: 'vs Rival',
      leagueStandingSub: '1st',
      wageSpend: '£100k',
      balance: '£5m',
      players: [{ name: 'Stale Player' }],
      matches: [],
      staff: [],
      recruitmentCases: [],
      shortlists: [],
      hydratedFmSave: null,
    });
    await flushAsync();

    assert.equal(restored.length, 0, 'cancelled restore must block stale IndexedDB apply');
    assert.deepEqual(settledCalls, [false], 'onColdStartSettled must still fire exactly once');
  } finally {
    runner.unmount();
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R496: persistSnapshotWithFeedback routes auto-save write failures and throws to captureException', async () => {
  const captured: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  const snapshot = empty();
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const falseRef = { current: false };
    const didSaveFalse = await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => {},
      failureNotifiedRef: falseRef,
      saveFn: async () => false,
      reportException: (error, context) => {
        captured.push({ error, context: context as Record<string, unknown> | undefined });
      },
    });
    assert.equal(didSaveFalse, false);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].context?.scope, 'save_persistence.autosave');
    assert.equal(captured[0].context?.stage, 'write_false');

    const throwRef = { current: false };
    const boom = new Error('IDBTransactionQuotaError');
    const didSaveThrow = await persistSnapshotWithFeedback(snapshot, {
      onPersisted: () => {},
      failureNotifiedRef: throwRef,
      saveFn: async () => {
        throw boom;
      },
      reportException: (error, context) => {
        captured.push({ error, context: context as Record<string, unknown> | undefined });
      },
    });
    assert.equal(didSaveThrow, false);
    assert.equal(captured.length, 2);
    assert.equal(captured[1].error, boom);
    assert.equal(captured[1].context?.scope, 'save_persistence.autosave');
    assert.equal(captured[1].context?.stage, 'write_throw');
  } finally {
    console.warn = originalWarn;
  }
});

test('cold-start cross-tab clear race: queued clear event and missed-event storage wipe both invoke onExternalClear after IDB settles', async () => {
  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync.ts');
  const prevWindow = (globalThis as { window?: unknown }).window;

  const makeSeededState = (): FmHubPersistedState => ({
    version: 1,
    lastSyncedAt: '2026-12-18T10:00:00.000Z',
    syncRevision: 1,
    saveDate: '18 Dec 2026',
    nextFixture: 'vs Chelsea',
    leagueStandingSub: '1st',
    wageSpend: '£200k',
    balance: '£40m',
    players: [{ name: 'Bukayo Saka' }] as unknown as FmHubPersistedState['players'],
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
  });

  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null) =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  const createRunner = () => {
    const hooks: Array<
      | { kind: 'state'; value: unknown }
      | { kind: 'ref'; current: unknown }
      | { kind: 'callback'; fn: unknown; deps: readonly unknown[] | null }
      | { kind: 'effect'; entry: EffectEntry }
    > = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const prev = internals.H;
        internals.H = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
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
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
              pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
            }
          },
        };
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot?.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const runScenario = async (emitStorageClearEvent: boolean) => {
    resetCrossTabSyncForTests();
    const localMap = new Map<string, string>([
      [FM27_STORAGE_KEY, JSON.stringify(makeSeededState())],
    ]);
    const storageListeners = new Set<(event: StorageEvent) => void>();
    const pendingIdbGets: Array<(record: unknown) => void> = [];

    const mockLocalStorage = {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localMap.set(k, v);
      },
      removeItem: (k: string) => {
        localMap.delete(k);
      },
      clear: () => {
        localMap.clear();
      },
      key: (i: number) => [...localMap.keys()][i] ?? null,
      get length() {
        return localMap.size;
      },
    };

    const mockIndexedDb = {
      open: () => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            transaction: () => ({
              objectStore: () => ({
                get: () => {
                  const getReq: Record<string, unknown> = {};
                  pendingIdbGets.push((record: unknown) => {
                    getReq.result = record;
                    (getReq.onsuccess as (() => void) | undefined)?.();
                  });
                  return getReq;
                },
              }),
            }),
            close: () => {},
          };
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    };

    (globalThis as { window?: unknown }).window = {
      localStorage: mockLocalStorage,
      indexedDB: mockIndexedDb,
      setTimeout: () => 1,
      clearTimeout: () => {},
      addEventListener: (type: string, fn: (event: StorageEvent) => void) => {
        if (type === 'storage') storageListeners.add(fn);
      },
      removeEventListener: (type: string, fn: (event: StorageEvent) => void) => {
        if (type === 'storage') storageListeners.delete(fn);
      },
    };

    const runner = createRunner();
    let currentSnapshot = empty();
    let externalClearCalls = 0;
    try {
      const renderProps = (): Parameters<typeof useSavePersistence>[0] => ({
        snapshot: currentSnapshot,
        onRestore: (saved) => {
          currentSnapshot = {
            saveDate: saved.saveDate,
            nextFixture: saved.nextFixture,
            leagueStandingSub: saved.leagueStandingSub,
            wageSpend: saved.wageSpend,
            balance: saved.balance,
            players: saved.players,
            matches: saved.matches,
            staff: saved.staff ?? [],
            recruitmentCases: saved.recruitmentCases ?? [],
            shortlists: saved.shortlists ?? [],
            hydratedFmSave: saved.hydratedFmSave ?? null,
          };
        },
        onJourneyReport: () => {},
        onPersisted: () => {},
        onExternalClear: () => {
          externalClearCalls += 1;
          currentSnapshot = empty();
        },
      });

      // 1. Mount restores localStorage synchronously while IDB cold-start is still pending.
      runner.render(renderProps());
      runner.render(renderProps());
      assert.equal(currentSnapshot.players.length, 1);

      // Let dynamic import('../services/crossTabSync') resolve while IDB get is still pending.
      await flushAsync();
      assert.ok(pendingIdbGets.length >= 1, 'cold-start IDB read should still be in flight');

      // 2. Peer tab wipes localStorage (and optionally delivers a storage clear event while gated).
      localMap.clear();
      if (emitStorageClearEvent) {
        for (const listener of storageListeners) {
          listener({ key: FM27_STORAGE_KEY, newValue: null } as StorageEvent);
        }
      }
      assert.equal(externalClearCalls, 0, 'clear should wait until cold-start gate opens');

      // 3. Release cold-start IDB reads (empty) and any follow-up reconciliation IDB reads.
      while (pendingIdbGets.length > 0) {
        pendingIdbGets.shift()?.(undefined);
        await flushAsync();
      }

      assert.equal(
        externalClearCalls,
        1,
        `expected onExternalClear once (emitStorageClearEvent=${emitStorageClearEvent})`,
      );
      assert.equal(currentSnapshot.players.length, 0);
    } finally {
      runner.unmount();
      resetCrossTabSyncForTests();
    }
  };

  try {
    await runScenario(true);
    await runScenario(false);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('R565: loadColdStartJourneyReport reports dynamic import and listSaveHistoryPoints rejections without unhandled promise rejections', async () => {
  const { loadColdStartJourneyReport } = await import('./useSavePersistence.ts');
  const captured: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const chunkErr = new Error('Failed to load saveCache chunk');
    await loadColdStartJourneyReport({
      loadModules: async () => {
        throw chunkErr;
      },
      isCancelled: () => false,
      matches: [],
      onJourneyReport: () => {},
      reportException: (error, context) => {
        captured.push({ error, context: context as Record<string, unknown> | undefined });
      },
    });

    const idbErr = new Error('IndexedDB history cursor aborted');
    await loadColdStartJourneyReport({
      loadModules: async () => ({
        listSaveHistoryPoints: async () => {
          throw idbErr;
        },
        buildDeepJourneyReport: () => null as never,
        selectJourneyPair: () => null,
      }),
      isCancelled: () => false,
      matches: [],
      onJourneyReport: () => {},
      reportException: (error, context) => {
        captured.push({ error, context: context as Record<string, unknown> | undefined });
      },
    });

    await flushAsync();
    assert.equal(unhandled.length, 0);
    assert.equal(captured.length, 2);
    assert.equal(captured[0].error, chunkErr);
    assert.equal(captured[0].context?.scope, 'save_persistence.history_load');
    assert.equal(captured[0].context?.stage, 'cold_start');
    assert.equal(captured[1].error, idbErr);
    assert.equal(captured[1].context?.scope, 'save_persistence.history_load');
    assert.equal(captured[1].context?.stage, 'cold_start');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('R574: overlapping single-tab flushes with hydratedFmSave=null and deferred IndexedDB put succeed without false newer_revision conflicts', async () => {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const createRunner = () => {
    const hooks: HookSlot[] = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const dispatcher = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
          },
          useRef<T>(initialValue: T) {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'ref') return existing.ref as { current: T };
            const ref = { current: initialValue };
            hooks[idx] = { kind: 'ref', ref };
            return ref;
          },
          useCallback<T>(fn: T, deps: readonly unknown[]): T {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
              return existing.fn as T;
            }
            hooks[idx] = { kind: 'callback', fn, deps };
            return fn;
          },
          useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
            const idx = cursor++;
            const nextDeps = deps ? [...deps] : null;
            const existing = hooks[idx];
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const rev1Record: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-18T09:00:00.000Z',
    syncRevision: 1,
    saveDate: '18/12/2026',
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
  };

  const localMap = new Map<string, string>([[FM27_STORAGE_KEY, JSON.stringify(rev1Record)]]);
  const idbStore = new Map<string, unknown>([[FM27_STORAGE_KEY, rev1Record]]);
  const scheduledTimers = new Map<number, () => void>();
  const visibilityListeners = new Set<() => void>();
  let nextTimerId = 1;
  let deferNextIdbPut = false;
  let releaseDeferredPut: (() => void) | null = null;
  let docVisibility: 'visible' | 'hidden' = 'visible';

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    get visibilityState() {
      return docVisibility;
    },
    addEventListener: (event: string, cb: () => void) => {
      if (event === 'visibilitychange') visibilityListeners.add(cb);
    },
    removeEventListener: (event: string, cb: () => void) => {
      if (event === 'visibilitychange') visibilityListeners.delete(cb);
    },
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
      setItem: (k: string, v: string) => localMap.set(k, v),
      removeItem: (k: string) => localMap.delete(k),
    },
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const staged: Array<[string, unknown]> = [];
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = idbStore.get(key);
                      if (typeof getReq.onsuccess === 'function')
                        (getReq.onsuccess as () => void)();
                    });
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
                    staged.push([key, val]);
                    if (staged.length === 1) {
                      const commit = () => {
                        for (const [k, v] of staged) idbStore.set(k, v);
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      };
                      if (deferNextIdbPut) {
                        deferNextIdbPut = false;
                        releaseDeferredPut = commit;
                      } else {
                        queueMicrotask(commit);
                      }
                    }
                  },
                  delete: (key: string) => {
                    idbStore.delete(key);
                  },
                }),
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
    },
  };

  const flushTimers = () => {
    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
  };

  const runner = createRunner();
  try {
    const conflicts: Array<CrossTabConflict | null> = [];
    let currentSnapshot: PersistableSnapshot = empty();
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
        currentSnapshot = rest;
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: (c: CrossTabConflict | null) => conflicts.push(c),
    };

    // Cold start from rev 1 (hydratedFmSave === null)
    runner.render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();
    runner.render({ ...handlers, snapshot: currentSnapshot });

    // Edit 1 starts flushing; non-hydrated branch commits rev 2 to localStorage synchronously before deferred IDB put finishes
    deferNextIdbPut = true;
    const edit1: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Edit 1' };
    runner.render({ ...handlers, snapshot: edit1 });
    flushTimers();
    await flushAsync();
    assert.ok(releaseDeferredPut, 'Edit 1 IDB put should still be pending');
    assert.equal(readStoredCampaignRevision().revision, 2);

    // Edit 2 arrives and immediately flushes via visibilitychange while Edit 1's IDB put is STILL in flight
    const edit2: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Edit 2' };
    runner.render({ ...handlers, snapshot: edit2 });
    docVisibility = 'hidden';
    for (const listener of visibilityListeners) listener();
    await flushAsync();

    // Release Edit 1's deferred IDB put and let Edit 2 drain
    (releaseDeferredPut as () => void)();
    releaseDeferredPut = null;
    await flushAsync();

    assert.equal(
      conflicts.filter(Boolean).length,
      0,
      'overlapping non-hydrated single-tab flushes must produce zero newer_revision conflicts',
    );
    assert.equal(readStoredCampaignRevision().revision, 3);
    const localSaved = JSON.parse(localMap.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState;
    const idbSaved = idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState;
    assert.equal(localSaved.nextFixture, 'vs Edit 2');
    assert.equal(localSaved.syncRevision, 3);
    assert.equal(idbSaved.nextFixture, 'vs Edit 2');
    assert.equal(idbSaved.syncRevision, 3);
  } finally {
    runner.unmount();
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

test('R574: IndexedDB-only autosave, forceKeepLocal, and cross-tab listener stay healthy under localStorage QuotaExceededError', async () => {
  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync');
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean => {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const createRunner = () => {
    const hooks: HookSlot[] = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const dispatcher = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
          },
          useRef<T>(initialValue: T) {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'ref') return existing.ref as { current: T };
            const ref = { current: initialValue };
            hooks[idx] = { kind: 'ref', ref };
            return ref;
          },
          useCallback<T>(fn: T, deps: readonly unknown[]): T {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
              return existing.fn as T;
            }
            hooks[idx] = { kind: 'callback', fn, deps };
            return fn;
          },
          useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
            const idx = cursor++;
            const nextDeps = deps ? [...deps] : null;
            const existing = hooks[idx];
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const rev1Record: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-18T09:00:00.000Z',
    syncRevision: 1,
    saveDate: '18/12/2026',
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
  };

  const idbStore = new Map<string, unknown>([[FM27_STORAGE_KEY, rev1Record]]);
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;
  const channels: Array<{ onmessage: ((ev: { data: unknown }) => void) | null }> = [];

  class FakeBroadcastChannel {
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    constructor() {
      channels.push(this);
    }
    postMessage() {}
    close() {}
  }

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { window?: unknown }).window = {
    BroadcastChannel: FakeBroadcastChannel,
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
      getItem: () => null,
      setItem: () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    },
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const staged: Array<[string, unknown]> = [];
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = idbStore.get(key);
                      if (typeof getReq.onsuccess === 'function')
                        (getReq.onsuccess as () => void)();
                    });
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
                    staged.push([key, val]);
                    if (staged.length === 1) {
                      queueMicrotask(() => {
                        for (const [k, v] of staged) idbStore.set(k, v);
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    }
                  },
                  delete: (key: string) => {
                    idbStore.delete(key);
                  },
                }),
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
    },
  };
  resetCrossTabSyncForTests('tab-idb-only-r574');

  const flushTimers = () => {
    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
  };

  const runner = createRunner();
  try {
    const conflicts: Array<CrossTabConflict | null> = [];
    let externalClearCount = 0;
    let currentSnapshot: PersistableSnapshot = empty();
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
        currentSnapshot = rest;
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: (c: CrossTabConflict | null) => conflicts.push(c),
      onExternalClear: () => {
        externalClearCount += 1;
      },
    };

    // Cold start hydrates rev 1 from IndexedDB while localStorage is empty/quota-full
    let api = runner.render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();
    api = runner.render({ ...handlers, snapshot: currentSnapshot });

    // Edit 1 saves cleanly to IndexedDB (rev 2) without storage_cleared
    const edit1: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs IDB Edit 1' };
    api = runner.render({ ...handlers, snapshot: edit1 });
    flushTimers();
    await flushAsync();
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 2);
    assert.equal(conflicts.filter(Boolean).length, 0);

    // Edit 2 also saves cleanly to IndexedDB (rev 3) because knownRevisionRef advanced to 2
    const edit2: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs IDB Edit 2' };
    api = runner.render({ ...handlers, snapshot: edit2 });
    flushTimers();
    await flushAsync();
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 3);
    assert.equal(conflicts.filter(Boolean).length, 0);

    // Cross-tab message with revision: 0 when IndexedDB still has rev 3 must NOT fire onExternalClear
    for (const ch of channels) {
      ch.onmessage?.({
        data: {
          senderId: 'other-tab',
          storeId: 'campaign',
          revision: 0,
          syncedAt: '2026-12-18T10:00:00.000Z',
          action: 'update',
        },
      });
    }
    await flushAsync();
    assert.equal(externalClearCount, 0);

    // forceKeepLocal advances IndexedDB to rev 4 and updates knownRevisionRef so Edit 3 saves at rev 5
    const forcedOk = await api.forceKeepLocal();
    assert.equal(forcedOk, true);
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 4);

    const edit3: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs IDB Edit 3' };
    runner.render({ ...handlers, snapshot: edit3 });
    flushTimers();
    await flushAsync();
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 5);
    assert.equal(conflicts.filter(Boolean).length, 0);
  } finally {
    runner.unmount();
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
  }
});

test('R576: early edits during cold-start hydration flush automatically after IDB settles or rejects, and cancelPendingRestore opens autosave immediately while blocking late IDB overwrite', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;

  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null) =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  const createRunner = () => {
    const hooks: Array<
      | { kind: 'state'; value: unknown }
      | { kind: 'ref'; current: unknown }
      | { kind: 'callback'; fn: unknown; deps: readonly unknown[] | null }
      | { kind: 'effect'; entry: EffectEntry }
    > = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const prev = internals.H;
        internals.H = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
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
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
              pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
            }
          },
        };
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot?.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const runLifecycleScenario = async (mode: 'resolve' | 'reject' | 'cancel') => {
    const localMap = new Map<string, string>();
    const scheduledTimers = new Map<number, () => void>();
    let nextTimerId = 1;
    let releaseIdb: ((outcome: { record?: unknown; fail?: boolean }) => void) | null = null;
    let persistedCount = 0;
    const restored: FmHubPersistedState[] = [];
    const settled: boolean[] = [];

    const mockLocalStorage = {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localMap.set(k, v);
      },
      removeItem: (k: string) => {
        localMap.delete(k);
      },
    };
    const mockIndexedDb = {
      open: () => {
        const req: Record<string, unknown> = {};
        queueMicrotask(() => {
          if (mode === 'reject' && !releaseIdb) {
            releaseIdb = () => {
              req.error = new Error('IDB unavailable');
              (req.onerror as (() => void) | undefined)?.();
            };
            return;
          }
          req.result = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => {},
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: () => {
                    const getReq: Record<string, unknown> = {};
                    if (!releaseIdb) {
                      releaseIdb = ({ record, fail }) => {
                        if (fail) {
                          getReq.error = new Error('IDB read failed');
                          (getReq.onerror as (() => void) | undefined)?.();
                        } else {
                          getReq.result = record;
                          (getReq.onsuccess as (() => void) | undefined)?.();
                        }
                      };
                    } else {
                      queueMicrotask(() => {
                        getReq.result = undefined;
                        (getReq.onsuccess as (() => void) | undefined)?.();
                      });
                    }
                    return getReq;
                  },
                  put: () => {
                    const putReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      (putReq.onsuccess as (() => void) | undefined)?.();
                      (tx.oncomplete as (() => void) | undefined)?.();
                    });
                    return putReq;
                  },
                  delete: () => {
                    const delReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      (delReq.onsuccess as (() => void) | undefined)?.();
                      (tx.oncomplete as (() => void) | undefined)?.();
                    });
                    return delReq;
                  },
                }),
              };
              return tx;
            },
            close: () => {},
          };
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    };

    (globalThis as { window?: unknown }).window = {
      localStorage: mockLocalStorage,
      indexedDB: mockIndexedDb,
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
    };
    (globalThis as { document?: unknown }).document = {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const runner = createRunner();
    const baseHandlers = {
      onRestore: (saved: FmHubPersistedState) => restored.push(saved),
      onJourneyReport: () => {},
      onPersisted: () => {
        persistedCount += 1;
      },
      onColdStartSettled: (hasExistingSave: boolean) => settled.push(hasExistingSave),
    };

    try {
      const mountApi = runner.render({ ...baseHandlers, snapshot: empty() });
      assert.equal(mountApi.isColdStartHydrated, false);

      // Early user edit committed while IndexedDB hydration is still pending
      const earlyEdit: PersistableSnapshot = {
        ...empty(),
        players: [
          { uid: 'e1', name: 'Early Edit' } as unknown as PersistableSnapshot['players'][0],
        ],
      };
      const duringHydration = runner.render({ ...baseHandlers, snapshot: earlyEdit });
      assert.equal(scheduledTimers.size, 0, 'autosave must wait while hydrating');

      await flushAsync();

      if (mode === 'cancel') {
        duringHydration.cancelPendingRestore();
        const afterCancel = runner.render({ ...baseHandlers, snapshot: earlyEdit });
        assert.equal(afterCancel.isColdStartHydrated, true);
        assert.equal(
          scheduledTimers.size,
          1,
          'cancelPendingRestore must open autosave and flush pending edit immediately',
        );
        // Late IDB snapshot resolving after cancel must be ignored
        (releaseIdb as ((o: { record?: unknown }) => void) | null)?.({
          record: {
            version: 1,
            lastSyncedAt: '2026-12-18T10:00:00.000Z',
            syncRevision: 3,
            saveDate: '18 Dec 2026',
            nextFixture: 'vs Stale',
            leagueStandingSub: '1st',
            wageSpend: '£100k',
            balance: '£5m',
            players: [{ uid: 'stale', name: 'Stale Player' }],
            matches: [],
            staff: [],
            recruitmentCases: [],
            shortlists: [],
            hydratedFmSave: null,
          },
        });
        await flushAsync();
        assert.equal(restored.length, 0, 'late IDB snapshot must not overwrite after cancel');
      } else {
        (releaseIdb as ((o: { record?: unknown; fail?: boolean }) => void) | null)?.({
          record: undefined,
          fail: mode === 'reject',
        });
        await flushAsync();
        const afterSettle = runner.render({ ...baseHandlers, snapshot: earlyEdit });
        assert.equal(afterSettle.isColdStartHydrated, true);
        assert.equal(
          scheduledTimers.size,
          1,
          `early edit must flush automatically after IDB ${mode}`,
        );
      }

      for (const cb of [...scheduledTimers.values()]) cb();
      scheduledTimers.clear();
      await flushAsync();
      assert.equal(persistedCount, 1, `early edit must persist in mode=${mode}`);
      assert.equal(settled.length, 1, `onColdStartSettled must fire once in mode=${mode}`);
    } finally {
      runner.unmount();
    }
  };

  try {
    await runLifecycleScenario('resolve');
    await runLifecycleScenario('reject');
    await runLifecycleScenario('cancel');
  } finally {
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

test('R576: cross-tab sync passes replaceNullableFields so sibling tabs clear stale hydratedFmSave and importedTrainingSchedule', async () => {
  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync.ts');
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;

  const localMap = new Map<string, string>();
  const channels: Array<{ onmessage: ((ev: { data: unknown }) => void) | null }> = [];
  class FakeBroadcastChannel {
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    constructor() {
      channels.push(this);
    }
    postMessage() {}
    close() {}
  }

  const initialPersisted: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2027-09-18T10:00:00.000Z',
    syncRevision: 1,
    saveDate: '18/09/2027',
    nextFixture: 'vs Alpha',
    leagueStandingSub: '1st',
    wageSpend: '£100k',
    balance: '£5m',
    players: [{ uid: 'p1', name: 'Player One' } as unknown as FmHubPersistedState['players'][0]],
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: {
      decodedPayload: { meta: { clubName: 'Old Club' } },
    } as unknown as FmHubPersistedState['hydratedFmSave'],
    importedTrainingSchedule: {
      sourceLabel: 'Preseason',
      days: [
        {
          dayIndex: 0,
          dayShort: 'Mon',
          dayFull: 'Monday',
          slots: [
            { label: 'General', category: 'tactics', intensity: 'medium' },
            { label: 'Attacking', category: 'attacking', intensity: 'medium' },
            { label: 'Rest', category: 'rest', intensity: 'rest' },
          ],
        },
      ],
    },
  };
  localMap.set(FM27_STORAGE_KEY, JSON.stringify(initialPersisted));

  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localMap.set(k, v);
      },
      removeItem: (k: string) => {
        localMap.delete(k);
      },
    },
    BroadcastChannel: FakeBroadcastChannel,
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetCrossTabSyncForTests('tab-r576-nullable');

  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null) =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));
  const hooks: Array<
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; current: unknown }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] | null }
    | { kind: 'effect'; entry: EffectEntry }
  > = [];
  const render = (props: Parameters<typeof useSavePersistence>[0]) => {
    let cursor = 0;
    const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
    const prev = internals.H;
    internals.H = {
      useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
        const idx = cursor++;
        if (!hooks[idx]) {
          const value = typeof initial === 'function' ? (initial as () => T)() : initial;
          hooks[idx] = { kind: 'state', value };
        }
        const slot = hooks[idx] as { kind: 'state'; value: T };
        return [
          slot.value,
          (next: T | ((prev: T) => T)) => {
            slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
          },
        ];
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
          pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
        }
      },
    };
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

  try {
    const restoreCalls: Array<{
      saved: FmHubPersistedState;
      options?: { replaceNullableFields?: boolean };
    }> = [];
    let currentSnapshot = empty();
    const handlers = {
      onRestore: (saved: FmHubPersistedState, options?: { replaceNullableFields?: boolean }) => {
        restoreCalls.push({ saved, options });
        currentSnapshot = {
          ...currentSnapshot,
          players: saved.players,
          hydratedFmSave: saved.hydratedFmSave,
          importedTrainingSchedule: saved.importedTrainingSchedule ?? null,
        };
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
    };

    render({ ...handlers, snapshot: currentSnapshot });
    render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();

    // Sibling tab writes rev 2 with cleared hydratedFmSave and importedTrainingSchedule
    const updatedPersisted: FmHubPersistedState = {
      ...initialPersisted,
      syncRevision: 2,
      lastSyncedAt: '2027-09-18T11:00:00.000Z',
      hydratedFmSave: null,
      importedTrainingSchedule: null,
    };
    localMap.set(FM27_STORAGE_KEY, JSON.stringify(updatedPersisted));
    for (const ch of channels) {
      ch.onmessage?.({
        data: {
          sourceTabId: 'sibling-tab',
          storeId: 'campaign',
          revision: 2,
          syncedAt: updatedPersisted.lastSyncedAt,
          action: 'update',
        },
      });
    }
    await flushAsync();

    const crossTabRestore = restoreCalls.at(-1);
    assert.ok(crossTabRestore, 'expected cross-tab onRestore call');
    assert.deepEqual(crossTabRestore.options, { replaceNullableFields: true });
    assert.equal(crossTabRestore.saved.hydratedFmSave, null);
    assert.equal(crossTabRestore.saved.importedTrainingSchedule, null);
  } finally {
    for (const slot of hooks) {
      if (slot?.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
        slot.entry.cleanup();
      }
    }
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
  }
});

test('R577: resumeAutosave({ flush: true }) schedules and persists the current snapshot without further edits', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const memStore = new Map<string, string>();
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;

  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, v);
      },
      removeItem: (k: string) => {
        memStore.delete(k);
      },
    },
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
  };
  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };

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
          const value = typeof initial === 'function' ? (initial as () => T)() : initial;
          hooks[idx] = { kind: 'state', value };
        }
        const slot = hooks[idx] as { kind: 'state'; value: T };
        const setState = (next: T | ((prev: T) => T)) => {
          slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
        };
        return [slot.value, setState];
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
          pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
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

  try {
    let persistedCount = 0;
    const handlers = {
      onRestore: () => {},
      onJourneyReport: () => {},
      onPersisted: () => {
        persistedCount += 1;
      },
    };

    // Cold start settles with empty storage
    let api = renderHook({ ...handlers, snapshot: empty() });
    await flushAsync();

    // Pause autosave and apply a partial recovery snapshot — nothing should be scheduled
    api.pauseAutosave();
    const keptSnapshot = {
      ...empty(),
      players: [{ id: 'p-kept', name: 'Bukayo Saka' }],
    } as unknown as PersistableSnapshot;
    api = renderHook({ ...handlers, snapshot: keptSnapshot });
    assert.equal(scheduledTimers.size, 0, 'paused autosave must not schedule a write');

    // Confirming partial recovery calls resumeAutosave({ flush: true }) without changing snapshot
    api.resumeAutosave({ flush: true });
    renderHook({ ...handlers, snapshot: keptSnapshot });
    assert.equal(scheduledTimers.size, 1, 'flush option must schedule debounced save');

    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
    await flushAsync();
    assert.equal(persistedCount, 1);
    const savedRaw = memStore.get(FM27_STORAGE_KEY);
    assert.ok(
      savedRaw && savedRaw.includes('Bukayo Saka'),
      'kept club must be persisted to storage',
    );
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

test('R624: early cold-start edit over a compacted shell merges idbSaved.hydratedFmSave without skipping autosave, survives immediate pagehide, and clears fallback on reset/cancel/reload', async () => {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  const createRunner = () => {
    const hooks: HookSlot[] = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const prev = internals.H;
        internals.H = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
          },
          useRef<T>(initialValue: T) {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'ref') return existing.ref as { current: T };
            const ref = { current: initialValue };
            hooks[idx] = { kind: 'ref', ref };
            return ref;
          },
          useCallback<T>(fn: T, deps: readonly unknown[]): T {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
              return existing.fn as T;
            }
            hooks[idx] = { kind: 'callback', fn, deps };
            return fn;
          },
          useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
            const idx = cursor++;
            const nextDeps = deps ? [...deps] : null;
            const existing = hooks[idx];
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
              pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
            }
          },
        };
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const hydratedSave = {
    sourceFileName: 'r623-cold-start.fm',
    clubName: 'KVV Zelzate',
    updatedSquad: [{ id: 'p1', name: 'Keeper' }],
    updatedMatches: [],
    updatedStaff: [],
    recruitmentTargets: [],
    decodedPayload: {
      meta: { clubName: 'KVV Zelzate', decodedAtIso: '2026-12-20T08:00:00.000Z' },
    },
  } as unknown as NonNullable<FmHubPersistedState['hydratedFmSave']>;

  const compactedLocalRecord: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-20T08:00:00.000Z',
    syncRevision: 1,
    saveDate: '20/12/2026',
    nextFixture: 'vs Lommel',
    leagueStandingSub: '#3',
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

  const runScenario = async (mode: 'merge_and_timer' | 'immediate_pagehide' | 'idb_read_fails') => {
    const localMap = new Map<string, string>([
      [FM27_STORAGE_KEY, JSON.stringify(compactedLocalRecord)],
    ]);
    const idbStore = new Map<string, unknown>([
      [FM27_STORAGE_KEY, { ...compactedLocalRecord, localStorageCompacted: undefined }],
      [FM27_HYDRATED_SAVE_KEY, hydratedSave],
    ]);
    const deletedKeys: string[] = [];
    const scheduledTimers = new Map<number, () => void>();
    const pageHideListeners = new Set<() => void>();
    let nextTimerId = 1;
    let releaseColdStartGet: (() => void) | null = null;
    let firstReadPending = true;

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
      addEventListener: (event: string, cb: () => void) => {
        if (event === 'pagehide') pageHideListeners.add(cb);
      },
      removeEventListener: (event: string, cb: () => void) => {
        if (event === 'pagehide') pageHideListeners.delete(cb);
      },
      localStorage: {
        getItem: (k: string) => localMap.get(k) ?? null,
        setItem: (k: string, v: string) => localMap.set(k, v),
        removeItem: (k: string) => localMap.delete(k),
      },
      indexedDB: {
        open: () => {
          const req: Record<string, unknown> = {
            result: {
              objectStoreNames: { contains: () => true },
              close: () => {},
              transaction: (_storeNames?: string | string[], txMode?: string) => {
                if (txMode === 'readwrite') readwriteTxCount += 1;
                const staged: Array<{ op: 'put' | 'delete'; key: string; value?: unknown }> = [];
                const tx: Record<string, unknown> = {
                  objectStore: () => ({
                    get: (key: string) => {
                      const getReq: Record<string, unknown> = {};
                      const deliver = () => {
                        if (mode === 'idb_read_fails' && firstReadPending) {
                          firstReadPending = false;
                          if (typeof getReq.onerror === 'function') {
                            (getReq.onerror as () => void)();
                          }
                          return;
                        }
                        getReq.result = idbStore.get(key);
                        if (typeof getReq.onsuccess === 'function') {
                          (getReq.onsuccess as () => void)();
                        }
                      };
                      if (
                        key === FM27_STORAGE_KEY &&
                        firstReadPending &&
                        mode !== 'idb_read_fails'
                      ) {
                        firstReadPending = false;
                        releaseColdStartGet = deliver;
                      } else {
                        queueMicrotask(deliver);
                      }
                      return getReq;
                    },
                    put: (value: unknown, key: string) => {
                      idbPutCount += 1;
                      staged.push({ op: 'put', key, value });
                      if (staged.length === 1) {
                        queueMicrotask(() => {
                          for (const item of staged) {
                            if (item.op === 'put') idbStore.set(item.key, item.value);
                            else {
                              deletedKeys.push(item.key);
                              idbStore.delete(item.key);
                            }
                          }
                          if (typeof tx.oncomplete === 'function') {
                            (tx.oncomplete as () => void)();
                          }
                        });
                      }
                    },
                    delete: (key: string) => {
                      staged.push({ op: 'delete', key });
                    },
                  }),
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
      },
    };

    let readwriteTxCount = 0;
    let idbPutCount = 0;
    const runner = createRunner();
    const restoredCalls: FmHubPersistedState[] = [];
    let currentSnapshot: PersistableSnapshot = empty();
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        restoredCalls.push(saved);
        if (mode !== 'immediate_pagehide' || restoredCalls.length === 1) {
          const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
          currentSnapshot = rest;
        }
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
    };

    try {
      // 1. Initial mount restores compacted localStorage shell synchronously.
      runner.render({ ...handlers, snapshot: currentSnapshot });
      runner.render({ ...handlers, snapshot: currentSnapshot });
      assert.equal(currentSnapshot.hydratedFmSave, null);

      // 2. User makes an early edit while cold-start IndexedDB hydration is still in flight.
      await flushAsync();
      const editedSnapshot: PersistableSnapshot = {
        ...currentSnapshot,
        nextFixture: 'vs Early Cold-Start Edit',
      };
      currentSnapshot = editedSnapshot;
      runner.render({ ...handlers, snapshot: currentSnapshot });

      if (mode !== 'idb_read_fails') {
        assert.ok(releaseColdStartGet, 'cold-start IndexedDB get must be paused before early edit');
        (releaseColdStartGet as () => void)();
        releaseColdStartGet = null;
      }
      await flushAsync();

      // Re-render after coldStartPhase transitions to 'ready'.
      const api = runner.render({ ...handlers, snapshot: currentSnapshot });

      if (mode === 'immediate_pagehide') {
        // React has NOT committed snapshot.hydratedFmSave yet, and pagehide fires immediately.
        assert.equal(currentSnapshot.hydratedFmSave, null);
        const txBefore = readwriteTxCount;
        const putBefore = idbPutCount;
        for (const listener of pageHideListeners) listener();
        assert.equal(
          readwriteTxCount,
          txBefore + 1,
          'immediate pagehide must open a readwrite IDB transaction synchronously',
        );
        await flushAsync();
        assert.ok(
          idbPutCount > putBefore,
          'immediate pagehide must submit store.put inside the readwrite transaction after revision check',
        );

        const idbState = idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState;
        assert.equal(idbState.nextFixture, 'vs Early Cold-Start Edit');
        assert.equal(deletedKeys.includes(FM27_HYDRATED_SAVE_KEY), false);
        assert.ok(
          idbStore.get(FM27_HYDRATED_SAVE_KEY),
          'immediate pagehide must persist fallback hydratedFmSave instead of deleting it',
        );

        // Calling cancelPendingRestore clears fallbackHydratedSaveRef so a new null-hydrated edit never revives the old save.
        api.cancelPendingRestore();
        const postCancelEdit: PersistableSnapshot = {
          ...empty(),
          players: [{ id: 'p-new', name: 'Fresh Club' }] as never,
          nextFixture: 'vs Fresh Club',
          hydratedFmSave: null,
        };
        runner.render({ ...handlers, snapshot: postCancelEdit });
        for (const [id, cb] of Array.from(scheduledTimers.entries())) {
          scheduledTimers.delete(id);
          cb();
        }
        await flushAsync();
        assert.equal(
          idbStore.has(FM27_HYDRATED_SAVE_KEY),
          false,
          'cancelPendingRestore must clear fallback ref so new save does not revive old hydratedFmSave',
        );
      } else {
        // Flush debounced autosave timer.
        for (const [id, cb] of Array.from(scheduledTimers.entries())) {
          scheduledTimers.delete(id);
          cb();
        }
        await flushAsync();

        const idbState = idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState;
        const localState = JSON.parse(
          localMap.get(FM27_STORAGE_KEY) || '{}',
        ) as FmHubPersistedState;
        assert.equal(idbState.nextFixture, 'vs Early Cold-Start Edit');
        assert.equal(localState.nextFixture, 'vs Early Cold-Start Edit');
        assert.equal(deletedKeys.includes(FM27_HYDRATED_SAVE_KEY), false);
        assert.ok(idbStore.has(FM27_HYDRATED_SAVE_KEY), 'FM27_HYDRATED_SAVE_KEY must stay intact');

        if (mode === 'merge_and_timer') {
          assert.equal(
            restoredCalls.length,
            2,
            'early edit must re-attach idbSaved.hydratedFmSave via onRestore',
          );
          assert.equal(restoredCalls[1].nextFixture, 'vs Early Cold-Start Edit');
          assert.ok(restoredCalls[1].hydratedFmSave);
        } else {
          assert.equal(
            localState.localStorageCompacted,
            true,
            'failed cold-start IDB read must keep localStorageCompacted=true on subsequent autosave',
          );
        }
      }
    } finally {
      runner.unmount();
    }
  };

  try {
    await runScenario('merge_and_timer');
    await runScenario('immediate_pagehide');
    await runScenario('idb_read_fails');
  } finally {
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

test('R624: overlapping single-tab hydrated flushes with deferred IndexedDB commits succeed without false newer_revision conflicts and preserve real cross-tab conflict detection', async () => {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  const createRunner = () => {
    const hooks: HookSlot[] = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const prev = internals.H;
        internals.H = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            const setState = (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            };
            return [slot.value, setState];
          },
          useRef<T>(initialValue: T) {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'ref') return existing.ref as { current: T };
            const ref = { current: initialValue };
            hooks[idx] = { kind: 'ref', ref };
            return ref;
          },
          useCallback<T>(fn: T, deps: readonly unknown[]): T {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
              return existing.fn as T;
            }
            hooks[idx] = { kind: 'callback', fn, deps };
            return fn;
          },
          useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
            const idx = cursor++;
            const nextDeps = deps ? [...deps] : null;
            const existing = hooks[idx];
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
              pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
            }
          },
        };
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const hydratedSave = {
    sourceFileName: 'r623-hydrated-overlap.fm',
    clubName: 'KVV Zelzate',
    updatedSquad: [{ id: 'p1', name: 'Keeper' }],
    updatedMatches: [],
    updatedStaff: [],
    recruitmentTargets: [],
    decodedPayload: {
      meta: { clubName: 'KVV Zelzate', decodedAtIso: '2026-12-20T09:00:00.000Z' },
    },
  } as unknown as NonNullable<FmHubPersistedState['hydratedFmSave']>;

  const rev1Local: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-20T09:00:00.000Z',
    syncRevision: 1,
    saveDate: '20/12/2026',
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

  const localMap = new Map<string, string>([[FM27_STORAGE_KEY, JSON.stringify(rev1Local)]]);
  const idbStore = new Map<string, unknown>([
    [FM27_STORAGE_KEY, { ...rev1Local, localStorageCompacted: undefined }],
    [FM27_HYDRATED_SAVE_KEY, hydratedSave],
  ]);
  const scheduledTimers = new Map<number, () => void>();
  const visibilityListeners = new Set<() => void>();
  let nextTimerId = 1;
  let deferNextIdbPut = false;
  let releaseDeferredPut: (() => void) | null = null;
  let docVisibility: 'visible' | 'hidden' = 'visible';

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    get visibilityState() {
      return docVisibility;
    },
    addEventListener: (event: string, cb: () => void) => {
      if (event === 'visibilitychange') visibilityListeners.add(cb);
    },
    removeEventListener: (event: string, cb: () => void) => {
      if (event === 'visibilitychange') visibilityListeners.delete(cb);
    },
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
      setItem: (k: string, v: string) => localMap.set(k, v),
      removeItem: (k: string) => localMap.delete(k),
    },
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => {
              const staged: Array<[string, unknown]> = [];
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
                    staged.push([key, val]);
                    if (staged.length === 1) {
                      const commit = () => {
                        for (const [k, v] of staged) idbStore.set(k, v);
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      };
                      if (deferNextIdbPut) {
                        deferNextIdbPut = false;
                        releaseDeferredPut = commit;
                      } else {
                        queueMicrotask(commit);
                      }
                    }
                  },
                  delete: (key: string) => {
                    idbStore.delete(key);
                  },
                }),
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
    },
  };

  const flushTimers = () => {
    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
  };

  const runner = createRunner();
  try {
    const conflicts: Array<CrossTabConflict | null> = [];
    let currentSnapshot: PersistableSnapshot = empty();
    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
        currentSnapshot = rest;
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onConflict: (c: CrossTabConflict | null) => conflicts.push(c),
    };

    // Cold start from rev 1 with non-null hydratedFmSave in IndexedDB
    runner.render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();
    runner.render({ ...handlers, snapshot: currentSnapshot });
    assert.ok(currentSnapshot.hydratedFmSave, 'cold start must restore hydratedFmSave');

    // Edit 1 starts flushing under useCompactShellOnly with a deferred IndexedDB commit
    deferNextIdbPut = true;
    const edit1: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Hydrated Edit 1' };
    runner.render({ ...handlers, snapshot: edit1 });
    flushTimers();
    await flushAsync();
    assert.ok(releaseDeferredPut, 'Edit 1 IDB put must still be pending');
    assert.equal(
      readStoredCampaignRevision().revision,
      1,
      'localStorage must not bump before IDB commits',
    );

    // Edit 2 arrives and immediately flushes via visibilitychange while Edit 1's IDB put is STILL in flight
    const edit2: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Hydrated Edit 2' };
    runner.render({ ...handlers, snapshot: edit2 });
    docVisibility = 'hidden';
    for (const listener of visibilityListeners) listener();
    await flushAsync();

    // Release Edit 1's deferred IDB put and let Edit 2 drain
    (releaseDeferredPut as () => void)();
    releaseDeferredPut = null;
    await flushAsync();

    assert.equal(
      conflicts.filter(Boolean).length,
      0,
      'overlapping hydrated single-tab flushes must produce zero newer_revision conflicts',
    );
    const localAfterOverlap = JSON.parse(
      localMap.get(FM27_STORAGE_KEY) || '{}',
    ) as FmHubPersistedState;
    const idbAfterOverlap = idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState;
    assert.equal(localAfterOverlap.nextFixture, 'vs Hydrated Edit 2');
    assert.equal(idbAfterOverlap.nextFixture, 'vs Hydrated Edit 2');
    assert.equal(localAfterOverlap.syncRevision, 3);
    assert.equal(idbAfterOverlap.syncRevision, 3);
    assert.equal(readStoredCampaignRevision().revision, 3);

    // Autosave must remain active: a subsequent Edit 3 succeeds cleanly at rev 4
    docVisibility = 'visible';
    const edit3: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Hydrated Edit 3' };
    runner.render({ ...handlers, snapshot: edit3 });
    flushTimers();
    await flushAsync();
    assert.equal(conflicts.filter(Boolean).length, 0);
    assert.equal(readStoredCampaignRevision().revision, 4);

    // Real cross-tab conflict detection remains intact when another tab commits rev 5
    const otherTabRev5 = { ...idbAfterOverlap, syncRevision: 5, nextFixture: 'vs Other Tab Rev 5' };
    idbStore.set(FM27_STORAGE_KEY, otherTabRev5);
    localMap.set(
      FM27_STORAGE_KEY,
      JSON.stringify({ ...otherTabRev5, localStorageCompacted: true }),
    );
    localMap.delete('fm27_command_hub_state_meta_v1');

    const edit4: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Stale Edit 4' };
    runner.render({ ...handlers, snapshot: edit4 });
    flushTimers();
    await flushAsync();

    const detected = conflicts.filter((c): c is CrossTabConflict => c !== null);
    assert.equal(detected.length, 1);
    assert.equal(detected[0].reason, 'newer_revision');
    assert.equal(detected[0].expectedRevision, 4);
    assert.equal(detected[0].storedRevision, 5);
  } finally {
    runner.unmount();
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

test('R625: superseded cross-tab rehydrateFromStorage rollback and empty-storage reads do not overwrite state, revert revision, or trigger false clears/conflicts', async () => {
  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync.ts');
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  const createRunner = () => {
    const hooks: HookSlot[] = [];
    return {
      render(props: Parameters<typeof useSavePersistence>[0]) {
        let cursor = 0;
        const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
        const prev = internals.H;
        internals.H = {
          useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
            const idx = cursor++;
            if (!hooks[idx]) {
              const value = typeof initial === 'function' ? (initial as () => T)() : initial;
              hooks[idx] = { kind: 'state', value };
            }
            const slot = hooks[idx] as { kind: 'state'; value: T };
            return [
              slot.value,
              (next: T | ((prev: T) => T)) => {
                slot.value =
                  typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
              },
            ];
          },
          useRef<T>(initialValue: T) {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'ref') return existing.ref as { current: T };
            const ref = { current: initialValue };
            hooks[idx] = { kind: 'ref', ref };
            return ref;
          },
          useCallback<T>(fn: T, deps: readonly unknown[]): T {
            const idx = cursor++;
            const existing = hooks[idx];
            if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
              return existing.fn as T;
            }
            hooks[idx] = { kind: 'callback', fn, deps };
            return fn;
          },
          useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
            const idx = cursor++;
            const nextDeps = deps ? [...deps] : null;
            const existing = hooks[idx];
            if (
              !existing ||
              existing.kind !== 'effect' ||
              !depsEqual(existing.entry.deps, nextDeps)
            ) {
              pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
            }
          },
        };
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
      },
      unmount() {
        for (const slot of hooks) {
          if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
            slot.entry.cleanup();
          }
        }
      },
    };
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const localMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const channels: Array<{ onmessage: ((ev: { data: unknown }) => void) | null }> = [];
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;

  class FakeBroadcastChannel {
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    constructor() {
      channels.push(this);
    }
    postMessage() {}
    close() {}
  }

  let deferStateGetCountdown: number | null = null;
  let deferredGetRelease: (() => void) | null = null;

  const makePersisted = (rev: number, fixture: string): FmHubPersistedState => ({
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: `2027-09-20T10:0${rev}:00.000Z`,
    syncRevision: rev,
    saveDate: '20/09/2027',
    nextFixture: fixture,
    leagueStandingSub: '1st',
    wageSpend: '£100k',
    balance: '£5m',
    players: [{ uid: 'p1', name: 'Player One' } as unknown as FmHubPersistedState['players'][0]],
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
  });

  const rev3 = makePersisted(3, 'vs Initial Rev 3');
  localMap.set(FM27_STORAGE_KEY, JSON.stringify(rev3));
  idbStore.set(FM27_STORAGE_KEY, rev3);

  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        localMap.set(k, v);
      },
      removeItem: (k: string) => {
        localMap.delete(k);
      },
    },
    BroadcastChannel: FakeBroadcastChannel,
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
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => {},
            transaction: () => {
              const staged: Array<[string, unknown]> = [];
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = {};
                    const snapshotVal = idbStore.get(key);
                    const finish = () => {
                      getReq.result = snapshotVal;
                      if (typeof getReq.onsuccess === 'function') {
                        (getReq.onsuccess as () => void)();
                      }
                    };
                    if (key === FM27_STORAGE_KEY && deferStateGetCountdown !== null) {
                      deferStateGetCountdown -= 1;
                      if (deferStateGetCountdown === 0) {
                        deferStateGetCountdown = null;
                        deferredGetRelease = finish;
                        return getReq;
                      }
                    }
                    queueMicrotask(finish);
                    return getReq;
                  },
                  put: (val: unknown, key: string) => {
                    staged.push([key, val]);
                    if (staged.length === 1) {
                      queueMicrotask(() => {
                        for (const [k, v] of staged) idbStore.set(k, v);
                        if (typeof tx.oncomplete === 'function') (tx.oncomplete as () => void)();
                      });
                    }
                  },
                  delete: (key: string) => {
                    idbStore.delete(key);
                  },
                }),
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
    },
  };
  resetCrossTabSyncForTests('tab-r625-rehydrate-guard');

  const flushTimers = () => {
    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
  };

  const runner = createRunner();
  try {
    let currentSnapshot: PersistableSnapshot = empty();
    const restoredFixtures: string[] = [];
    const externalSyncRevisions: number[] = [];
    const conflicts: Array<CrossTabConflict | null> = [];
    let externalClears = 0;

    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        restoredFixtures.push(saved.nextFixture);
        const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
        currentSnapshot = rest;
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onExternalSync: (meta: { revision: number; syncedAt: string }) => {
        externalSyncRevisions.push(meta.revision);
      },
      onExternalClear: () => {
        externalClears += 1;
      },
      onConflict: (c: CrossTabConflict | null) => {
        conflicts.push(c);
      },
    };

    let api = runner.render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();
    api = runner.render({ ...handlers, snapshot: currentSnapshot });
    assert.equal(currentSnapshot.nextFixture, 'vs Initial Rev 3');
    assert.ok(channels.length >= 1, 'cross-tab BroadcastChannel must be subscribed');

    const broadcastCampaign = (payload: Record<string, unknown>) => {
      for (const ch of channels) {
        ch.onmessage?.({
          data: {
            sourceTabId: 'other-tab',
            storeId: 'campaign',
            ...payload,
          },
        });
      }
    };

    // 1. Superseded rollback read: rollback message starts rehydrateFromStorage (deferred 2nd IDB get),
    // then a newer cross-tab save (rev 4) arrives before the rollback read resolves.
    const staleRollbackRev1 = makePersisted(1, 'vs Stale Rollback Rev 1');
    localMap.set(FM27_STORAGE_KEY, JSON.stringify(staleRollbackRev1));
    idbStore.set(FM27_STORAGE_KEY, staleRollbackRev1);
    deferStateGetCountdown = 2; // 1st get = readLatestStoredCampaignRevision, 2nd get = rehydrateFromStorage

    broadcastCampaign({
      action: 'rollback',
      revision: 1,
      syncedAt: staleRollbackRev1.lastSyncedAt,
    });
    await flushAsync();
    assert.ok(deferredGetRelease, 'rollback rehydrateFromStorage read must be deferred in flight');
    const releaseStaleRollback = deferredGetRelease;
    deferredGetRelease = null;

    // Newer save (rev 4) supersedes the in-flight rollback
    const newerRev4 = makePersisted(4, 'vs Newer Save Rev 4');
    localMap.set(FM27_STORAGE_KEY, JSON.stringify(newerRev4));
    idbStore.set(FM27_STORAGE_KEY, newerRev4);
    broadcastCampaign({ action: 'update', revision: 4, syncedAt: newerRev4.lastSyncedAt });
    await flushAsync();
    api = runner.render({ ...handlers, snapshot: currentSnapshot });
    assert.equal(currentSnapshot.nextFixture, 'vs Newer Save Rev 4');
    assert.deepEqual(externalSyncRevisions, [4]);

    // Now release the superseded rollback read: it must be ignored completely
    (releaseStaleRollback as () => void)();
    await flushAsync();
    assert.equal(
      currentSnapshot.nextFixture,
      'vs Newer Save Rev 4',
      'stale rollback read must not overwrite newer campaign state',
    );
    assert.deepEqual(
      externalSyncRevisions,
      [4],
      'stale rollback read must not emit onExternalSync',
    );
    assert.equal(
      restoredFixtures.includes('vs Stale Rollback Rev 1'),
      false,
      'stale rollback read must not invoke onRestore',
    );

    // Verify knownRevisionRef was NOT reverted to 1: a subsequent local edit commits at rev 5 cleanly
    const localEditRev5: PersistableSnapshot = {
      ...currentSnapshot,
      nextFixture: 'vs Local Edit Rev 5',
    };
    api = runner.render({ ...handlers, snapshot: localEditRev5 });
    flushTimers();
    await flushAsync();
    assert.equal(conflicts.filter(Boolean).length, 0);
    assert.equal(readStoredCampaignRevision().revision, 5);

    // 2. Superseded empty-storage read (clean tab): deferred null read is superseded by syncKnownRevision
    localMap.delete(FM27_STORAGE_KEY);
    localMap.delete('fm27_command_hub_state_meta_v1');
    idbStore.delete(FM27_STORAGE_KEY);
    deferStateGetCountdown = 2;

    broadcastCampaign({ revision: 0, syncedAt: null });
    await flushAsync();
    assert.ok(deferredGetRelease, 'empty-storage rehydrateFromStorage read must be deferred');
    const releaseStaleEmptyClean = deferredGetRelease;
    deferredGetRelease = null;

    const restoredRev6 = makePersisted(6, 'vs Synced Rev 6');
    localMap.set(FM27_STORAGE_KEY, JSON.stringify(restoredRev6));
    idbStore.set(FM27_STORAGE_KEY, restoredRev6);
    api.syncKnownRevision(6);

    (releaseStaleEmptyClean as () => void)();
    await flushAsync();
    assert.equal(externalClears, 0, 'stale empty read must not call applyExternalClear');
    assert.equal(conflicts.filter(Boolean).length, 0, 'stale empty read must not raise conflict');

    // 3. Superseded empty-storage read when local edits + forceKeepLocal arrive while read is in flight
    localMap.delete(FM27_STORAGE_KEY);
    localMap.delete('fm27_command_hub_state_meta_v1');
    idbStore.delete(FM27_STORAGE_KEY);
    deferStateGetCountdown = 2;

    broadcastCampaign({ revision: 0, syncedAt: null });
    await flushAsync();
    assert.ok(
      deferredGetRelease,
      'second empty-storage rehydrateFromStorage read must be deferred',
    );
    const releaseStaleEmptyDirty = deferredGetRelease;
    deferredGetRelease = null;

    const forcedEdit: PersistableSnapshot = {
      ...localEditRev5,
      nextFixture: 'vs Forced Keep Local Edit',
    };
    api = runner.render({ ...handlers, snapshot: forcedEdit });
    const forcedOk = await api.forceKeepLocal();
    assert.equal(forcedOk, true);

    (releaseStaleEmptyDirty as () => void)();
    await flushAsync();
    assert.equal(externalClears, 0, 'superseded empty read after forceKeepLocal must not clear');
    assert.equal(
      conflicts.filter(Boolean).length,
      0,
      'superseded empty read after forceKeepLocal must not raise storage_cleared conflict',
    );
  } finally {
    runner.unmount();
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
  }
});

test('R654: syncKnownRevision resets autosave failure alert latch so a new failure notifies again', async () => {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));

  const hooks: HookSlot[] = [];
  const render = (props: Parameters<typeof useSavePersistence>[0]) => {
    let cursor = 0;
    const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
    const prev = internals.H;
    internals.H = {
      useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
        const idx = cursor++;
        if (!hooks[idx]) {
          const value = typeof initial === 'function' ? (initial as () => T)() : initial;
          hooks[idx] = { kind: 'state', value };
        }
        const slot = hooks[idx] as { kind: 'state'; value: T };
        return [
          slot.value,
          (next: T | ((prev: T) => T)) => {
            slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
          },
        ];
      },
      useRef<T>(initialValue: T) {
        const idx = cursor++;
        const existing = hooks[idx];
        if (existing && existing.kind === 'ref') return existing.ref as { current: T };
        const ref = { current: initialValue };
        hooks[idx] = { kind: 'ref', ref };
        return ref;
      },
      useCallback<T>(fn: T, deps: readonly unknown[]): T {
        const idx = cursor++;
        const existing = hooks[idx];
        if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
          return existing.fn as T;
        }
        hooks[idx] = { kind: 'callback', fn, deps };
        return fn;
      },
      useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
        const idx = cursor++;
        const nextDeps = deps ? [...deps] : null;
        const existing = hooks[idx];
        if (!existing || existing.kind !== 'effect' || !depsEqual(existing.entry.deps, nextDeps)) {
          pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
        }
      },
    };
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
    localStorage: {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    },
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
  };

  const flushTimers = () => {
    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
  };

  const persistFailures: string[] = [];
  const handlers = {
    onRestore: () => {},
    onJourneyReport: () => {},
    onPersisted: () => {},
    onPersistFailed: (reason: string) => {
      persistFailures.push(reason);
    },
  };

  const makeSnap = (fixture: string): PersistableSnapshot => ({
    ...empty(),
    saveDate: '20/09/2027',
    nextFixture: fixture,
    players: [{ uid: 'p1', name: 'Player One' } as unknown as PersistableSnapshot['players'][0]],
  });

  const origWarn = console.warn;
  console.warn = () => {};
  try {
    let api = render({ ...handlers, snapshot: empty() });
    await flushAsync();
    api = render({ ...handlers, snapshot: empty() });

    // Failure 1 notifies once
    api = render({ ...handlers, snapshot: makeSnap('vs Fail 1') });
    flushTimers();
    await flushAsync();
    assert.equal(persistFailures.length, 1);

    // Consecutive failure 2 is deduplicated
    api = render({ ...handlers, snapshot: makeSnap('vs Fail 2') });
    flushTimers();
    await flushAsync();
    assert.equal(persistFailures.length, 1);

    // syncKnownRevision resets the latch so failure 3 notifies again
    api.syncKnownRevision(0);
    api = render({ ...handlers, snapshot: makeSnap('vs Fail 3') });
    flushTimers();
    await flushAsync();
    assert.equal(persistFailures.length, 2);
  } finally {
    console.warn = origWarn;
    for (const slot of hooks) {
      if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
        slot.entry.cleanup();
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

test('R656: cross-tab campaign rehydration resumes autosave when tab was paused after partial recovery', async () => {
  const { publishCrossTabUpdate, resetCrossTabSyncForTests } =
    await import('../services/crossTabSync.ts');
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const localMap = new Map<string, string>();
  const storageListeners = new Set<(event: StorageEvent) => void>();
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;

  const localStorage = {
    getItem: (k: string) => localMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      localMap.set(k, v);
    },
    removeItem: (k: string) => {
      localMap.delete(k);
    },
  };

  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { window?: unknown }).window = {
    localStorage,
    setTimeout: (cb: () => void) => {
      const id = nextTimerId++;
      scheduledTimers.set(id, cb);
      return id;
    },
    clearTimeout: (id: number) => {
      scheduledTimers.delete(id);
    },
    addEventListener: (type: string, fn: (e: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.add(fn);
    },
    removeEventListener: (type: string, fn: (e: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.delete(fn);
    },
  };

  const flushTimers = () => {
    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
  };

  resetCrossTabSyncForTests('tab-r656-local');

  type EffectEntry = {
    effect: () => void | (() => void);
    deps: readonly unknown[] | null;
    cleanup?: (() => void) | void;
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const depsEqual = (a: readonly unknown[] | null, b: readonly unknown[] | null): boolean =>
    Boolean(a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i])));
  const hooks: HookSlot[] = [];
  const runner = {
    render(props: Parameters<typeof useSavePersistence>[0]) {
      let cursor = 0;
      const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
      const prev = internals.H;
      internals.H = {
        useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
          const idx = cursor++;
          if (!hooks[idx]) {
            const value = typeof initial === 'function' ? (initial as () => T)() : initial;
            hooks[idx] = { kind: 'state', value };
          }
          const slot = hooks[idx] as { kind: 'state'; value: T };
          return [
            slot.value,
            (next: T | ((prev: T) => T)) => {
              slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
            },
          ];
        },
        useRef<T>(initialValue: T) {
          const idx = cursor++;
          const existing = hooks[idx];
          if (existing && existing.kind === 'ref') return existing.ref as { current: T };
          const ref = { current: initialValue };
          hooks[idx] = { kind: 'ref', ref };
          return ref;
        },
        useCallback<T>(fn: T, deps: readonly unknown[]): T {
          const idx = cursor++;
          const existing = hooks[idx];
          if (existing && existing.kind === 'callback' && depsEqual(existing.deps, deps)) {
            return existing.fn as T;
          }
          hooks[idx] = { kind: 'callback', fn, deps };
          return fn;
        },
        useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
          const idx = cursor++;
          const nextDeps = deps ? [...deps] : null;
          const existing = hooks[idx];
          if (
            !existing ||
            existing.kind !== 'effect' ||
            !depsEqual(existing.entry.deps, nextDeps)
          ) {
            pendingEffects.push({ idx, entry: { effect, deps: nextDeps } });
          }
        },
      };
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
    },
    unmount() {
      for (const slot of hooks) {
        if (slot.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
          slot.entry.cleanup();
        }
      }
    },
  };
  try {
    let externalSyncs = 0;
    let persistedCount = 0;
    let restored: FmHubPersistedState | null = null;
    const baseState: FmHubPersistedState = {
      ...empty(),
      version: 1,
      schemaVersion: 3,
      syncRevision: 2,
      lastSyncedAt: '2027-10-02T12:00:00.000Z',
      saveDate: '02/10/2027',
      nextFixture: 'vs Initial',
      players: [{ uid: 'p1', name: 'Player One' } as unknown as PersistableSnapshot['players'][0]],
    };
    localMap.set(FM27_STORAGE_KEY, JSON.stringify(baseState));
    localMap.set(
      'fm27_command_hub_state_meta_v1',
      JSON.stringify({
        syncRevision: 2,
        lastSyncedAt: baseState.lastSyncedAt,
        payloadLength: localMap.get(FM27_STORAGE_KEY)!.length,
      }),
    );

    const handlers = {
      onRestore: (saved: FmHubPersistedState) => {
        restored = saved;
      },
      onJourneyReport: () => {},
      onPersisted: () => {
        persistedCount += 1;
      },
      onExternalSync: () => {
        externalSyncs += 1;
      },
    };

    let api = runner.render({ ...handlers, snapshot: baseState });
    await flushAsync();
    api = runner.render({ ...handlers, snapshot: baseState });

    // Pause autosave as partial recovery does
    api.pauseAutosave();

    // Sibling tab writes revision 3 and fires storage event
    const rev3: FmHubPersistedState = {
      ...baseState,
      syncRevision: 3,
      lastSyncedAt: '2027-10-03T12:00:00.000Z',
      nextFixture: 'vs Remote Rev 3',
    };
    const rev3Raw = JSON.stringify(rev3);
    localMap.set(FM27_STORAGE_KEY, rev3Raw);
    localMap.set(
      'fm27_command_hub_state_meta_v1',
      JSON.stringify({
        syncRevision: 3,
        lastSyncedAt: rev3.lastSyncedAt,
        payloadLength: rev3Raw.length,
      }),
    );
    const ev = { key: FM27_STORAGE_KEY, newValue: rev3Raw } as StorageEvent;
    for (const fn of storageListeners) fn(ev);
    await flushAsync();
    assert.equal(externalSyncs, 1);
    assert.equal((restored as FmHubPersistedState | null)?.nextFixture, 'vs Remote Rev 3');

    // Render restored snapshot (consumes pendingRestoreSkipRef), then edit it
    api = runner.render({ ...handlers, snapshot: rev3 });
    const editedAfterSync: PersistableSnapshot = {
      ...rev3,
      nextFixture: 'vs Local Edit After Sync',
    };
    api = runner.render({ ...handlers, snapshot: editedAfterSync });
    flushTimers();
    await flushAsync();

    assert.equal(persistedCount, 1, 'autosave must resume after cross-tab rehydration');
    assert.equal(publishCrossTabUpdate('campaign', { revision: 4 }).revision, 4);
  } finally {
    runner.unmount();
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
  }
});

test('R671: cold-start hydration performs zero snapshot_history IndexedDB reads when Journey is not open', async () => {
  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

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
          const value = typeof initial === 'function' ? (initial as () => T)() : initial;
          hooks[idx] = { kind: 'state', value };
        }
        const slot = hooks[idx] as { kind: 'state'; value: T };
        const setState = (next: T | ((prev: T) => T)) => {
          slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value) : next;
        };
        return [slot.value, setState];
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

  let snapshotHistoryReads = 0;
  let journeyReportCalls = 0;
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const mockIndexedDb = {
    open: (dbName: string) => {
      if (dbName.includes('save_cache')) {
        snapshotHistoryReads += 1;
      }
      const req: Record<string, unknown> = {
        result: {
          objectStoreNames: { contains: () => true },
          close: () => {},
          transaction: (storeNames: string | string[]) => {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            if (names.includes('snapshot_history')) {
              snapshotHistoryReads += 1;
            }
            return {
              objectStore: (name: string) => {
                if (name === 'snapshot_history') {
                  snapshotHistoryReads += 1;
                }
                return {
                  get: () => {
                    const getReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getReq.result = undefined;
                      (getReq.onsuccess as (() => void) | null)?.();
                    });
                    return getReq;
                  },
                  getAll: () => {
                    const getAllReq: Record<string, unknown> = {};
                    queueMicrotask(() => {
                      getAllReq.result = [];
                      (getAllReq.onsuccess as (() => void) | null)?.();
                    });
                    return getAllReq;
                  },
                };
              },
            };
          },
        },
      };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDb;
  (globalThis as { window?: unknown }).window = {
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    indexedDB: mockIndexedDb,
  };

  try {
    renderHook({
      snapshot: empty(),
      onRestore: () => {},
      onJourneyReport: () => {
        journeyReportCalls += 1;
      },
      onPersisted: () => {},
    });
    await flushAsync();

    assert.equal(
      snapshotHistoryReads,
      0,
      'Cold-start hydration must not open save_cache or read snapshot_history on startup',
    );
    assert.equal(journeyReportCalls, 0);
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
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R692: stale non-rollback campaign message does not cancel in-flight rollback rehydration', async () => {
  const { FM27_STORAGE_KEY, FM27_STORAGE_META_KEY, readStoredCampaignRevision } =
    await import('../services/fmStorage.ts');
  const { resetCrossTabSyncForTests } = await import('../services/crossTabSync.ts');
  const { useSavePersistence } = await import('./useSavePersistence.ts');
  const React = await import('react');

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  const localMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const channels: Array<{ onmessage: ((ev: { data: unknown }) => void) | null }> = [];
  let deferStateGetCountdown = 0;
  let deferredGetRelease: (() => void) | null = null;

  const makeTestPlayer = (name: string) => ({
    uid: 101,
    name,
    age: 24,
    position: 'AM (R)',
    wage: '£180K/wk',
    contractEnd: '2029-06-30',
    attributes: {},
  });

  const makePersisted = (syncRevision: number, nextFixture: string) => ({
    version: 3,
    syncRevision,
    lastSyncedAt: `2027-10-0${syncRevision}T10:00:00.000Z`,
    clubName: 'KVV Zelzate',
    saveDate: '01/10/2027',
    nextFixture,
    players: [makeTestPlayer('Starter')],
    matches: [],
    tactics: [],
    squadOverrides: {},
  });

  const writePersisted = (record: ReturnType<typeof makePersisted>) => {
    const raw = JSON.stringify(record);
    localMap.set(FM27_STORAGE_KEY, raw);
    localMap.set(
      FM27_STORAGE_META_KEY,
      JSON.stringify({
        syncRevision: record.syncRevision,
        lastSyncedAt: record.lastSyncedAt,
        payloadLength: raw.length,
      }),
    );
    idbStore.set(FM27_STORAGE_KEY, record);
  };

  class MockBC {
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    constructor(_name: string) {
      channels.push(this);
    }
    postMessage(_msg: unknown) {}
    close() {}
  }

  const mockIndexedDb = {
    open: () => {
      const dbObj = {
        objectStoreNames: { contains: () => true },
        close: () => {},
        transaction: () => ({
          objectStore: () => ({
            get: (key: string) => {
              const req: Record<string, unknown> = { result: undefined, onsuccess: null };
              const finish = () => {
                req.result = idbStore.get(key);
                (req.onsuccess as (() => void) | null)?.();
              };
              if (key === FM27_STORAGE_KEY && deferStateGetCountdown > 0) {
                deferStateGetCountdown -= 1;
                if (deferStateGetCountdown === 0) {
                  deferredGetRelease = finish;
                  return req;
                }
              }
              queueMicrotask(finish);
              return req;
            },
          }),
        }),
      };
      const req: Record<string, unknown> = { result: dbObj, onsuccess: null };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDb;
  (globalThis as { window?: unknown }).window = {
    BroadcastChannel: MockBC,
    setTimeout,
    clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => localMap.set(k, v),
      removeItem: (k: string) => localMap.delete(k),
    },
    indexedDB: mockIndexedDb,
  };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const hooks: Array<
    | { kind: 'ref'; current: unknown }
    | { kind: 'state'; value: unknown }
    | { kind: 'memo'; value: unknown; deps?: unknown[] }
    | {
        kind: 'effect';
        entry: {
          effect: () => void | (() => void);
          deps?: unknown[];
          cleanup?: void | (() => void);
        };
      }
  > = [];

  const renderHook = (props: Parameters<typeof useSavePersistence>[0]) => {
    let cursor = 0;
    const pendingEffects: Array<{
      idx: number;
      entry: { effect: () => void | (() => void); deps?: unknown[]; cleanup?: void | (() => void) };
    }> = [];
    const dispatcher = {
      useRef: (initial: unknown) => {
        const idx = cursor++;
        if (!hooks[idx]) hooks[idx] = { kind: 'ref', current: initial };
        return hooks[idx];
      },
      useState: (initial: unknown) => {
        const idx = cursor++;
        if (!hooks[idx]) {
          hooks[idx] = {
            kind: 'state',
            value: typeof initial === 'function' ? (initial as () => unknown)() : initial,
          };
        }
        const setState = (next: unknown) => {
          const slot = hooks[idx] as { kind: 'state'; value: unknown };
          slot.value =
            typeof next === 'function' ? (next as (v: unknown) => unknown)(slot.value) : next;
        };
        return [(hooks[idx] as { kind: 'state'; value: unknown }).value, setState];
      },
      useCallback: (fn: unknown, deps?: unknown[]) => {
        const idx = cursor++;
        const prev = hooks[idx];
        if (
          !prev ||
          prev.kind !== 'memo' ||
          !deps ||
          !prev.deps ||
          deps.some((d, i) => !Object.is(d, prev.deps![i]))
        ) {
          hooks[idx] = { kind: 'memo', value: fn, deps };
        }
        return (hooks[idx] as { kind: 'memo'; value: unknown }).value;
      },
      useMemo: (factory: () => unknown, deps?: unknown[]) => {
        const idx = cursor++;
        const prev = hooks[idx];
        if (
          !prev ||
          prev.kind !== 'memo' ||
          !deps ||
          !prev.deps ||
          deps.some((d, i) => !Object.is(d, prev.deps![i]))
        ) {
          hooks[idx] = { kind: 'memo', value: factory(), deps };
        }
        return (hooks[idx] as { kind: 'memo'; value: unknown }).value;
      },
      useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
        const idx = cursor++;
        const prev = hooks[idx];
        if (
          !prev ||
          prev.kind !== 'effect' ||
          !deps ||
          !prev.entry.deps ||
          deps.some((d, i) => !Object.is(d, prev.entry.deps![i]))
        ) {
          pendingEffects.push({ idx, entry: { effect, deps } });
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

  try {
    resetCrossTabSyncForTests('tab-peer-r692');
    // Peer tab starts hydrated at rev 5
    writePersisted(makePersisted(5, 'vs Rev 5'));
    const restoredFixtures: string[] = [];
    const externalSyncRevisions: number[] = [];

    renderHook({
      snapshot: {
        ...empty(),
        clubName: 'KVV Zelzate',
        nextFixture: 'vs Rev 5',
        players: [makeTestPlayer('Starter') as never],
      },
      onRestore: (state) => {
        restoredFixtures.push(state.nextFixture);
      },
      onJourneyReport: () => {},
      onPersisted: () => {},
      onExternalSync: (info) => {
        externalSyncRevisions.push(info.revision);
      },
    });
    await flushAsync();
    assert.equal(readStoredCampaignRevision().revision, 5);

    // Other tab rolls back to rev 3; defer the rollback IndexedDB lookup in flight
    const rolledBack = makePersisted(3, 'vs Rolled Back Rev 3');
    writePersisted(rolledBack);
    deferStateGetCountdown = 1;
    for (const ch of channels) {
      ch.onmessage?.({
        data: {
          sourceTabId: 'tab-restoring',
          storeId: 'campaign',
          action: 'rollback',
          revision: 3,
          syncedAt: rolledBack.lastSyncedAt,
        },
      });
    }
    await flushAsync();
    assert.ok(deferredGetRelease, 'rollback lookup must be in flight');

    // A stale non-rollback message at rev 3 (different syncedAt to bypass dedupe) arrives while rollback is in flight
    for (const ch of channels) {
      ch.onmessage?.({
        data: {
          sourceTabId: 'tab-restoring',
          storeId: 'campaign',
          revision: 3,
          syncedAt: '2027-10-03T10:00:05.000Z',
        },
      });
    }

    // Release the in-flight rollback lookup -> must STILL complete and rehydrate rev 3!
    (deferredGetRelease as () => void)();
    await flushAsync();

    assert.ok(
      restoredFixtures.includes('vs Rolled Back Rev 3'),
      'stale non-rollback message must not cancel in-flight rollback rehydration',
    );
    assert.deepEqual(externalSyncRevisions, [3]);
  } finally {
    resetCrossTabSyncForTests();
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
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R692: cross-tab snapshotHistory Journey refresh uses full cached history for interleaved multi-career, 4-point timelines, and older re-imports', async () => {
  const { createSaveHistoryPoint, invalidateSaveHistoryPointsCache, SNAPSHOT_HISTORY_STORE } =
    await import('../services/saveCache.ts');
  const { CROSS_TAB_IDB_BEACON_KEYS, resetCrossTabSyncForTests } =
    await import('../services/crossTabSync.ts');
  const { useSavePersistence } = await import('./useSavePersistence.ts');
  const React = await import('react');

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;

  let seededSnapshots: Array<ReturnType<typeof createSaveHistoryPoint>> = [];
  const storageListeners = new Set<(ev: StorageEvent) => void>();

  const mockIndexedDb = {
    open: () => {
      const dbObj = {
        objectStoreNames: { contains: (name: string) => name === SNAPSHOT_HISTORY_STORE },
        close: () => {},
        transaction: () => ({
          objectStore: () => ({
            get: () => {
              const req: Record<string, unknown> = { result: undefined, onsuccess: null };
              queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
              return req;
            },
            getAll: () => {
              const req: Record<string, unknown> = {
                result: [...seededSnapshots],
                onsuccess: null,
              };
              queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
              return req;
            },
          }),
        }),
      };
      const req: Record<string, unknown> = { result: dbObj, onsuccess: null };
      queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
      return req;
    },
  };

  (globalThis as { document?: unknown }).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { indexedDB?: unknown }).indexedDB = mockIndexedDb;
  (globalThis as { window?: unknown }).window = {
    setTimeout,
    clearTimeout,
    addEventListener: (type: string, fn: (ev: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.add(fn);
    },
    removeEventListener: (type: string, fn: (ev: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.delete(fn);
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    indexedDB: mockIndexedDb,
  };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const hooks: Array<
    | { kind: 'ref'; current: unknown }
    | { kind: 'state'; value: unknown }
    | { kind: 'memo'; value: unknown; deps?: unknown[] }
    | {
        kind: 'effect';
        entry: {
          effect: () => void | (() => void);
          deps?: unknown[];
          cleanup?: void | (() => void);
        };
      }
  > = [];

  const renderHook = (props: Parameters<typeof useSavePersistence>[0]) => {
    let cursor = 0;
    const pendingEffects: Array<{
      idx: number;
      entry: { effect: () => void | (() => void); deps?: unknown[]; cleanup?: void | (() => void) };
    }> = [];
    const dispatcher = {
      useRef: (initial: unknown) => {
        const idx = cursor++;
        if (!hooks[idx]) hooks[idx] = { kind: 'ref', current: initial };
        return hooks[idx];
      },
      useState: (initial: unknown) => {
        const idx = cursor++;
        if (!hooks[idx]) {
          hooks[idx] = {
            kind: 'state',
            value: typeof initial === 'function' ? (initial as () => unknown)() : initial,
          };
        }
        const setState = (next: unknown) => {
          const slot = hooks[idx] as { kind: 'state'; value: unknown };
          slot.value =
            typeof next === 'function' ? (next as (v: unknown) => unknown)(slot.value) : next;
        };
        return [(hooks[idx] as { kind: 'state'; value: unknown }).value, setState];
      },
      useCallback: (fn: unknown, deps?: unknown[]) => {
        const idx = cursor++;
        const prev = hooks[idx];
        if (
          !prev ||
          prev.kind !== 'memo' ||
          !deps ||
          !prev.deps ||
          deps.some((d, i) => !Object.is(d, prev.deps![i]))
        ) {
          hooks[idx] = { kind: 'memo', value: fn, deps };
        }
        return (hooks[idx] as { kind: 'memo'; value: unknown }).value;
      },
      useMemo: (factory: () => unknown, deps?: unknown[]) => {
        const idx = cursor++;
        const prev = hooks[idx];
        if (
          !prev ||
          prev.kind !== 'memo' ||
          !deps ||
          !prev.deps ||
          deps.some((d, i) => !Object.is(d, prev.deps![i]))
        ) {
          hooks[idx] = { kind: 'memo', value: factory(), deps };
        }
        return (hooks[idx] as { kind: 'memo'; value: unknown }).value;
      },
      useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
        const idx = cursor++;
        const prev = hooks[idx];
        if (
          !prev ||
          prev.kind !== 'effect' ||
          !deps ||
          !prev.entry.deps ||
          deps.some((d, i) => !Object.is(d, prev.entry.deps![i]))
        ) {
          pendingEffects.push({ idx, entry: { effect, deps } });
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

  const makeTestPlayer = (name: string) =>
    ({
      uid: 101,
      name,
      age: 24,
      position: 'AM (R)',
      wage: '£180K/wk',
      contractEnd: '2029-06-30',
      attributes: {},
    }) as never;

  const makeSnap = (clubName: string, inGameDate: string, capturedAt: string, saveName: string) =>
    createSaveHistoryPoint({
      saveName,
      clubName,
      inGameDate,
      capturedAt,
      players: [makeTestPlayer('Bukayo Saka')],
    });

  const emitSnapshotRefresh = (rev: number) => {
    for (const listener of [...storageListeners]) {
      listener({
        key: CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
        newValue: JSON.stringify({
          storeId: 'snapshotHistory',
          revision: rev,
          sourceTabId: 'tab-remote-journey',
          syncedAt: new Date(Date.now() + rev * 1000).toISOString(),
        }),
      } as StorageEvent);
    }
  };

  try {
    resetCrossTabSyncForTests('tab-local-journey');
    invalidateSaveHistoryPointsCache();

    const reports: Array<{ fromDate?: string; toDate?: string; timeline: unknown[] } | null> = [];
    renderHook({
      snapshot: { ...empty(), clubName: 'Arsenal', players: [makeTestPlayer('Bukayo Saka')] },
      onRestore: () => {},
      onJourneyReport: (r) => {
        reports.push(r);
      },
      onPersisted: () => {},
    });
    await flushAsync();

    // 1. Interleaved multi-career history (Arsenal Sep, Barcelona Aug, Arsenal Aug)
    seededSnapshots = [
      makeSnap('Arsenal', '01/09/2026', '2026-09-01T10:00:00.000Z', 'ars-sep.fm'),
      makeSnap('Barcelona', '15/08/2026', '2026-08-20T10:00:00.000Z', 'barca-aug.fm'),
      makeSnap('Arsenal', '01/08/2026', '2026-08-01T10:00:00.000Z', 'ars-aug.fm'),
    ];
    emitSnapshotRefresh(1);
    await flushAsync();
    assert.equal(reports.length, 1);
    assert.ok(reports[0], 'Interleaved multi-career history must resolve Arsenal Journey report');
    assert.equal(reports[0]?.fromDate, '01/08/2026');
    assert.equal(reports[0]?.toDate, '01/09/2026');

    // 2. Four-save single career keeps all 4 points in report.timeline
    seededSnapshots = [
      makeSnap('Arsenal', '01/11/2026', '2026-11-01T10:00:00.000Z', 'ars-nov.fm'),
      makeSnap('Arsenal', '01/10/2026', '2026-10-01T10:00:00.000Z', 'ars-oct.fm'),
      makeSnap('Arsenal', '01/09/2026', '2026-09-01T10:00:00.000Z', 'ars-sep.fm'),
      makeSnap('Arsenal', '01/08/2026', '2026-08-01T10:00:00.000Z', 'ars-aug.fm'),
    ];
    emitSnapshotRefresh(2);
    await flushAsync();
    assert.equal(reports.length, 2);
    assert.equal(
      reports[1]?.timeline.length,
      4,
      'Four-save single career must retain all 4 timeline points',
    );
    assert.equal(reports[1]?.fromDate, '01/10/2026');
    assert.equal(reports[1]?.toDate, '01/11/2026');

    // 3. Re-imported older save (01/08/2026 captured AFTER 01/10/2026) pairs 01/09/2026 with 01/10/2026
    seededSnapshots = [
      makeSnap('Arsenal', '01/08/2026', '2026-10-05T10:00:00.000Z', 'ars-aug-reimport.fm'),
      makeSnap('Arsenal', '01/10/2026', '2026-10-01T10:00:00.000Z', 'ars-oct.fm'),
      makeSnap('Arsenal', '01/09/2026', '2026-09-01T10:00:00.000Z', 'ars-sep.fm'),
    ];
    emitSnapshotRefresh(3);
    await flushAsync();
    assert.equal(reports.length, 3);
    assert.equal(reports[2]?.fromDate, '01/09/2026');
    assert.equal(reports[2]?.toDate, '01/10/2026');
  } finally {
    invalidateSaveHistoryPointsCache();
    resetCrossTabSyncForTests();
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
    if (prevIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    } else {
      (globalThis as { indexedDB?: unknown }).indexedDB = prevIndexedDb;
    }
  }
});

test('R888: useSavePersistence handles crossTabSync dynamic import rejection silently with zero unhandled rejections', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; current: unknown }
    | { kind: 'callback'; fn: unknown; deps?: readonly unknown[] }
    | {
        kind: 'effect';
        entry: {
          effect: () => void | (() => void);
          deps?: readonly unknown[];
          cleanup?: void | (() => void);
        };
      };
  const hooks: HookSlot[] = [];

  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  (globalThis as { document?: unknown }).document = {
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    injectLazyModuleFault({
      kind: 'module',
      key: 'useSavePersistence:crossTabSync',
      error: new Error('Offline crossTabSync chunk failure'),
      times: 1,
    });

    const rec = React as unknown as Record<string, unknown>;
    const internals = rec.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as {
      H: unknown;
    };
    let cursor = 0;
    const pendingEffects: Array<{
      idx: number;
      entry: {
        effect: () => void | (() => void);
        deps?: readonly unknown[];
        cleanup?: void | (() => void);
      };
    }> = [];
    const dispatcher = {
      useState: <T>(initial: T | (() => T)) => {
        const idx = cursor++;
        const val = typeof initial === 'function' ? (initial as () => T)() : initial;
        hooks[idx] = { kind: 'state', value: val };
        return [val, () => {}] as const;
      },
      useRef: <T>(initial: T) => {
        const idx = cursor++;
        const ref = { current: initial };
        hooks[idx] = { kind: 'ref', current: initial };
        return ref;
      },
      useCallback: <T>(fn: T, deps?: readonly unknown[]) => {
        const idx = cursor++;
        hooks[idx] = { kind: 'callback', fn, deps };
        return fn;
      },
      useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor++;
        pendingEffects.push({ idx, entry: { effect, deps } });
      },
    };

    const prevH = internals.H;
    internals.H = dispatcher;
    let api: ReturnType<typeof useSavePersistence>;
    try {
      api = useSavePersistence({
        snapshot: empty(),
        onRestore: () => {},
        onJourneyReport: () => {},
        onPersisted: () => {},
      });
    } finally {
      internals.H = prevH;
      for (const { idx, entry } of pendingEffects) {
        entry.cleanup = entry.effect();
        hooks[idx] = { kind: 'effect', entry };
      }
    }

    await flushAsync();
    assert.equal(typeof api.syncKnownRevision, 'function');
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    resetLazyModuleFaults();
    for (const slot of hooks) {
      if (slot?.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
        slot.entry.cleanup();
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

function createPersistenceHookRunner() {
  type EffectEntry = {
    effect: () => void | (() => void);
    deps?: readonly unknown[];
    cleanup?: void | (() => void);
  };
  type HookSlot =
    | { kind: 'state'; value: unknown }
    | { kind: 'ref'; ref: { current: unknown } }
    | { kind: 'callback'; fn: unknown; deps?: readonly unknown[] }
    | { kind: 'effect'; entry: EffectEntry };

  const internals = (
    React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  const hooks: HookSlot[] = [];
  const render = (props: Parameters<typeof useSavePersistence>[0]) => {
    let cursor = 0;
    const pendingEffects: Array<{ idx: number; entry: EffectEntry }> = [];
    const dispatcher = {
      useState: (initial: unknown) => {
        const idx = cursor++;
        if (!hooks[idx]) {
          const val = typeof initial === 'function' ? (initial as () => unknown)() : initial;
          hooks[idx] = { kind: 'state', value: val };
        }
        const slot = hooks[idx] as { kind: 'state'; value: unknown };
        const setState = (next: unknown) => {
          slot.value =
            typeof next === 'function' ? (next as (prev: unknown) => unknown)(slot.value) : next;
        };
        return [slot.value, setState];
      },
      useRef: (initial: unknown) => {
        const idx = cursor++;
        if (!hooks[idx]) hooks[idx] = { kind: 'ref', ref: { current: initial } };
        return (hooks[idx] as { kind: 'ref'; ref: { current: unknown } }).ref;
      },
      useCallback: (fn: unknown, deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = hooks[idx] as
          { kind: 'callback'; fn: unknown; deps?: readonly unknown[] } | undefined;
        const same =
          prev &&
          prev.deps &&
          deps &&
          prev.deps.length === deps.length &&
          deps.every((d, i) => Object.is(d, prev.deps![i]));
        if (!same) hooks[idx] = { kind: 'callback', fn, deps };
        return (hooks[idx] as { kind: 'callback'; fn: unknown }).fn;
      },
      useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
        const idx = cursor++;
        const prev = hooks[idx] as { kind: 'effect'; entry: EffectEntry } | undefined;
        const same =
          prev &&
          prev.entry.deps &&
          deps &&
          prev.entry.deps.length === deps.length &&
          deps.every((d, i) => Object.is(d, prev.entry.deps![i]));
        if (!same) pendingEffects.push({ idx, entry: { effect, deps } });
      },
    };

    const prevH = internals.H;
    internals.H = dispatcher;
    let result: ReturnType<typeof useSavePersistence>;
    try {
      result = useSavePersistence(props);
    } finally {
      internals.H = prevH;
    }
    for (const { idx, entry } of pendingEffects) {
      const prev = hooks[idx] as { kind: 'effect'; entry: EffectEntry } | undefined;
      if (prev && typeof prev.entry.cleanup === 'function') prev.entry.cleanup();
      entry.cleanup = entry.effect();
      hooks[idx] = { kind: 'effect', entry };
    }
    return result;
  };
  const unmount = () => {
    for (const slot of hooks) {
      if (slot?.kind === 'effect' && typeof slot.entry.cleanup === 'function') {
        slot.entry.cleanup();
      }
    }
  };
  return { render, unmount };
}

test('R907: pagehide and visibilitychange flush non-hydrated localStorage and cached IDB readwrite tx synchronously, fall back on InvalidStateError, and keep debounced IDB conflict checks', async () => {
  const createRunner = createPersistenceHookRunner;

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;

  const localMap = new Map<string, string>();
  const idbStore = new Map<string, unknown>();
  const initialSaved: FmHubPersistedState = {
    ...empty(),
    version: 1,
    schemaVersion: 2,
    syncRevision: 1,
    lastSyncedAt: '2026-12-28T10:00:00.000Z',
    players: [{ id: 'p-1', name: 'Sync Player' }] as never,
    nextFixture: 'vs Baseline',
    hydratedFmSave: null,
  };
  localMap.set(FM27_STORAGE_KEY, JSON.stringify(initialSaved));
  idbStore.set(FM27_STORAGE_KEY, initialSaved);

  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;
  const pageHideListeners = new Set<() => void>();
  const visibilityListeners = new Set<() => void>();
  let docVisibility: 'visible' | 'hidden' = 'visible';

  let setItemCalls = 0;
  let openCalls = 0;
  let throwInvalidStateOnNextReadwrite = false;
  const txLog: Array<{ mode: string; keys: string[] }> = [];

  (globalThis as { document?: unknown }).document = {
    get visibilityState() {
      return docVisibility;
    },
    addEventListener: (ev: string, cb: () => void) => {
      if (ev === 'visibilitychange') visibilityListeners.add(cb);
    },
    removeEventListener: (ev: string, cb: () => void) => {
      if (ev === 'visibilitychange') visibilityListeners.delete(cb);
    },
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
    addEventListener: (ev: string, cb: () => void) => {
      if (ev === 'pagehide') pageHideListeners.add(cb);
    },
    removeEventListener: (ev: string, cb: () => void) => {
      if (ev === 'pagehide') pageHideListeners.delete(cb);
    },
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === FM27_STORAGE_KEY) setItemCalls += 1;
        localMap.set(k, v);
      },
      removeItem: (k: string) => localMap.delete(k),
    },
    indexedDB: {
      open: () => {
        openCalls += 1;
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: (_stores?: string | string[], mode = 'readonly') => {
              if (mode === 'readwrite' && throwInvalidStateOnNextReadwrite) {
                throwInvalidStateOnNextReadwrite = false;
                const err = new Error('The database connection is closing.');
                err.name = 'InvalidStateError';
                throw err;
              }
              const entry = { mode, keys: [] as string[] };
              txLog.push(entry);
              const staged: Array<{ op: 'put' | 'delete'; key: string; val?: unknown }> = [];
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
                    entry.keys.push(key);
                    staged.push({ op: 'put', key, val });
                    if (staged.length === 1) {
                      queueMicrotask(() => {
                        for (const item of staged) {
                          if (item.op === 'put') idbStore.set(item.key, item.val);
                          else idbStore.delete(item.key);
                        }
                        if (typeof tx.oncomplete === 'function') {
                          (tx.oncomplete as () => void)();
                        }
                      });
                    }
                  },
                  delete: (key: string) => {
                    staged.push({ op: 'delete', key });
                  },
                }),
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
    },
  };

  const runner = createRunner();
  const conflicts: Array<CrossTabConflict | null> = [];
  let currentSnapshot: PersistableSnapshot = empty();
  const handlers = {
    onRestore: (saved: FmHubPersistedState) => {
      const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
      currentSnapshot = rest;
    },
    onJourneyReport: () => {},
    onPersisted: () => {},
    onConflict: (c: CrossTabConflict | null) => conflicts.push(c),
  };

  try {
    // 1. Cold start opens and caches the IDB handle.
    runner.render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();
    runner.render({ ...handlers, snapshot: currentSnapshot });
    assert.equal(openCalls, 1);

    // 2. Non-hydrated guarded pagehide opens readwrite IDB tx synchronously on the cached handle
    //    and defers localStorage.setItem until the atomic IDB revision guard succeeds.
    const edit1: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Sync PageHide' };
    runner.render({ ...handlers, snapshot: edit1 });
    const setItemBefore = setItemCalls;
    const txCountBefore = txLog.length;
    for (const cb of pageHideListeners) cb();

    assert.equal(
      setItemCalls,
      setItemBefore,
      'guarded pagehide must defer localStorage.setItem until atomic IDB revision guard succeeds',
    );
    assert.equal(txLog.length, txCountBefore + 1, 'pagehide must open IDB tx synchronously');
    assert.equal(txLog[txCountBefore].mode, 'readwrite');
    assert.equal(openCalls, 1, 'pagehide must reuse cached IDB handle without reopening');
    await flushAsync();
    assert.ok(
      txLog[txCountBefore].keys.includes(FM27_STORAGE_KEY),
      'pagehide must call store.put inside the readwrite transaction after atomic revision check',
    );
    assert.equal(
      setItemCalls,
      setItemBefore + 1,
      'pagehide must commit localStorage.setItem after atomic IDB guard succeeds',
    );
    assert.equal(
      (JSON.parse(localMap.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState).nextFixture,
      'vs Sync PageHide',
    );

    // 3. pagehide with InvalidStateError on cached handle evicts and falls back cleanly without throwing.
    throwInvalidStateOnNextReadwrite = true;
    const edit2: PersistableSnapshot = {
      ...currentSnapshot,
      nextFixture: 'vs PageHide Fallback',
    };
    runner.render({ ...handlers, snapshot: edit2 });
    const setItemBeforeFallback = setItemCalls;
    assert.doesNotThrow(() => {
      for (const cb of pageHideListeners) cb();
    });
    assert.equal(
      setItemCalls,
      setItemBeforeFallback,
      'guarded pagehide must wait for reopened IDB guard before writing localStorage',
    );
    await flushAsync();
    assert.equal(openCalls, 2, 'stale handle must be evicted and reopened on fallback');
    assert.equal(
      (idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).nextFixture,
      'vs PageHide Fallback',
    );
    assert.equal(
      setItemCalls,
      setItemBeforeFallback + 1,
      'pagehide must commit localStorage after reopened IDB guard succeeds',
    );
    assert.equal(
      (JSON.parse(localMap.get(FM27_STORAGE_KEY) || '{}') as FmHubPersistedState).nextFixture,
      'vs PageHide Fallback',
    );

    // 4. Standard debounced timer flush (non-unload) still awaits readLatestStoredCampaignRevision and detects IDB-only conflict.
    docVisibility = 'visible';
    idbStore.set(FM27_STORAGE_KEY, {
      ...(idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState),
      syncRevision: 99,
      nextFixture: 'vs Other Tab IDB Only',
    });
    const edit3: PersistableSnapshot = {
      ...currentSnapshot,
      nextFixture: 'vs Stale Debounced Edit',
    };
    runner.render({ ...handlers, snapshot: edit3 });
    for (const [id, cb] of Array.from(scheduledTimers.entries())) {
      scheduledTimers.delete(id);
      cb();
    }
    await flushAsync();
    const detected = conflicts.filter(Boolean);
    assert.equal(
      detected.length,
      1,
      'normal debounced save must still detect IDB-only cross-tab conflict',
    );
    assert.equal(detected[0]?.storedRevision, 99);
    assert.equal(detected[0]?.reason, 'newer_revision');
  } finally {
    runner.unmount();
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

test('R922: visibilitychange (hidden) flushes without flushOnUnload while pagehide passes flushOnUnload and routes atomic IDB conflicts exclusively to onConflict', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;

  const empty = (): PersistableSnapshot => ({
    saveDate: '2026-12-29',
    nextFixture: 'vs Initial',
    leagueStandingSub: '1st',
    wageSpend: '£10k',
    balance: '£1m',
    players: [],
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
  });

  const seededIdb: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2026-12-29T10:00:00.000Z',
    syncRevision: 3,
    saveDate: '2026-12-29',
    nextFixture: 'vs Seeded IDB Only',
    leagueStandingSub: '1st',
    wageSpend: '£10k',
    balance: '£1m',
    players: [{ id: 'p-1', name: 'IDB Striker' }] as never,
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
  };

  // IndexedDB-only session: localStorage has no campaign key and rejects writes with QuotaExceededError.
  const idbStore = new Map<string, unknown>([[FM27_STORAGE_KEY, seededIdb]]);
  const pageHideListeners = new Set<() => void>();
  const visibilityListeners = new Set<() => void>();
  const txModes: string[] = [];
  let docVisibility = 'visible';

  const flushAsync = async () => {
    for (let i = 0; i < 16; i += 1) {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    }
  };

  (globalThis as { document?: unknown }).document = {
    get visibilityState() {
      return docVisibility;
    },
    addEventListener: (ev: string, cb: () => void) => {
      if (ev === 'visibilitychange') visibilityListeners.add(cb);
    },
    removeEventListener: (ev: string, cb: () => void) => {
      if (ev === 'visibilitychange') visibilityListeners.delete(cb);
    },
  };

  (globalThis as { window?: unknown }).window = {
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener: (ev: string, cb: () => void) => {
      if (ev === 'pagehide') pageHideListeners.add(cb);
    },
    removeEventListener: (ev: string, cb: () => void) => {
      if (ev === 'pagehide') pageHideListeners.delete(cb);
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    },
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: (_stores?: string | string[], mode = 'readonly') => {
              txModes.push(mode);
              const staged: Array<{ op: 'put' | 'delete'; key: string; val?: unknown }> = [];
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
                    staged.push({ op: 'put', key, val });
                    if (staged.length === 1) {
                      queueMicrotask(() => {
                        for (const item of staged) {
                          if (item.op === 'put') idbStore.set(item.key, item.val);
                          else idbStore.delete(item.key);
                        }
                        if (typeof tx.oncomplete === 'function') {
                          (tx.oncomplete as () => void)();
                        }
                      });
                    }
                  },
                  delete: (key: string) => {
                    staged.push({ op: 'delete', key });
                  },
                }),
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
    },
  };

  const runner = createPersistenceHookRunner();
  const conflicts: Array<CrossTabConflict | null> = [];
  const persistFailures: string[] = [];
  let currentSnapshot: PersistableSnapshot = empty();
  const handlers = {
    onRestore: (saved: FmHubPersistedState) => {
      const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
      currentSnapshot = rest;
    },
    onJourneyReport: () => {},
    onPersisted: () => {},
    onPersistFailed: (reason: string) => persistFailures.push(reason),
    onConflict: (c: CrossTabConflict | null) => conflicts.push(c),
  };

  try {
    // 1. Cold start hydrates from IndexedDB rev 3.
    runner.render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();
    runner.render({ ...handlers, snapshot: currentSnapshot });

    // 2. visibilitychange (hidden) uses async non-unload path (readonly revision check first, NOT sync readwrite).
    const edit1: PersistableSnapshot = { ...currentSnapshot, nextFixture: 'vs Tab Switch Edit' };
    runner.render({ ...handlers, snapshot: edit1 });
    const txBeforeVis = txModes.length;
    docVisibility = 'hidden';
    for (const cb of visibilityListeners) cb();
    assert.equal(
      txModes.slice(txBeforeVis).includes('readwrite'),
      false,
      'visibilitychange (hidden) must not start a synchronous flushOnUnload readwrite transaction',
    );
    await flushAsync();
    assert.equal(
      txModes[txBeforeVis],
      'readonly',
      'visibilitychange (hidden) must run full async readLatestStoredCampaignRevision before writing',
    );
    assert.equal(
      conflicts.filter(Boolean).length,
      0,
      'visibilitychange must not emit false conflict',
    );
    assert.equal(persistFailures.length, 0);
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 4);
    assert.equal(
      (idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).nextFixture,
      'vs Tab Switch Edit',
    );

    // 3. pagehide uses flushOnUnload (opens readwrite tx synchronously on cached handle) and succeeds in IDB-only mode.
    docVisibility = 'visible';
    const edit2: PersistableSnapshot = { ...edit1, nextFixture: 'vs PageHide IDB Only' };
    runner.render({ ...handlers, snapshot: edit2 });
    const txBeforePageHide = txModes.length;
    for (const cb of pageHideListeners) cb();
    assert.equal(
      txModes[txBeforePageHide],
      'readwrite',
      'pagehide must open a readwrite IndexedDB transaction synchronously via flushOnUnload',
    );
    await flushAsync();
    assert.equal(conflicts.filter(Boolean).length, 0);
    assert.equal(persistFailures.length, 0);
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 5);
    assert.equal(
      (idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).nextFixture,
      'vs PageHide IDB Only',
    );

    // 4. Stale tab pagehide when another tab wrote rev 9 to IndexedDB routes exclusively to onConflict (never onPersistFailed).
    idbStore.set(FM27_STORAGE_KEY, {
      ...(idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState),
      syncRevision: 9,
      nextFixture: 'vs Other Tab Rev 9',
    });
    const edit3: PersistableSnapshot = { ...edit2, nextFixture: 'vs Stale PageHide Edit' };
    runner.render({ ...handlers, snapshot: edit3 });
    for (const cb of pageHideListeners) cb();
    await flushAsync();
    const detected = conflicts.filter(Boolean);
    assert.equal(detected.length, 1);
    assert.equal(detected[0]?.reason, 'newer_revision');
    assert.equal(detected[0]?.storedRevision, 9);
    assert.equal(
      persistFailures.length,
      0,
      'atomic IndexedDB revision conflict on pagehide must never invoke onPersistFailed',
    );
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 9);
    assert.equal(
      (idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).nextFixture,
      'vs Other Tab Rev 9',
    );
  } finally {
    runner.unmount();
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

test('R969: pagehide escalates unsettled visibilitychange and debounce timer flushes to flushOnUnload and skips already settled flushes', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;

  const empty = (): PersistableSnapshot => ({
    saveDate: '2027-01-01',
    nextFixture: 'vs Initial',
    leagueStandingSub: '1st',
    wageSpend: '£10k',
    balance: '£1m',
    players: [],
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
  });

  const seededIdb: FmHubPersistedState = {
    version: 1,
    schemaVersion: 3,
    lastSyncedAt: '2027-01-01T10:00:00.000Z',
    syncRevision: 3,
    saveDate: '2027-01-01',
    nextFixture: 'vs Seeded IDB Only',
    leagueStandingSub: '1st',
    wageSpend: '£10k',
    balance: '£1m',
    players: [{ id: 'p-1', name: 'IDB Striker' }] as never,
    matches: [],
    staff: [],
    recruitmentCases: [],
    shortlists: [],
    hydratedFmSave: null,
  };

  const idbStore = new Map<string, unknown>([[FM27_STORAGE_KEY, seededIdb]]);
  const pageHideListeners = new Set<() => void>();
  const visibilityListeners = new Set<() => void>();
  const scheduledTimers = new Map<number, () => void>();
  let nextTimerId = 1;
  const txModes: string[] = [];
  let docVisibility = 'visible';

  const flushAsync = async () => {
    for (let i = 0; i < 20; i += 1) {
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    }
  };

  (globalThis as { document?: unknown }).document = {
    get visibilityState() {
      return docVisibility;
    },
    addEventListener: (ev: string, cb: () => void) => {
      if (ev === 'visibilitychange') visibilityListeners.add(cb);
    },
    removeEventListener: (ev: string, cb: () => void) => {
      if (ev === 'visibilitychange') visibilityListeners.delete(cb);
    },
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
    addEventListener: (ev: string, cb: () => void) => {
      if (ev === 'pagehide') pageHideListeners.add(cb);
    },
    removeEventListener: (ev: string, cb: () => void) => {
      if (ev === 'pagehide') pageHideListeners.delete(cb);
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      },
      removeItem: () => {},
    },
    indexedDB: {
      open: () => {
        const req: Record<string, unknown> = {
          result: {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: (_stores?: string | string[], mode = 'readonly') => {
              txModes.push(mode);
              const staged: Array<{ op: 'put' | 'delete'; key: string; val?: unknown }> = [];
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
                    staged.push({ op: 'put', key, val });
                    if (staged.length === 1) {
                      queueMicrotask(() => {
                        for (const item of staged) {
                          if (item.op === 'put') idbStore.set(item.key, item.val);
                          else idbStore.delete(item.key);
                        }
                        if (typeof tx.oncomplete === 'function') {
                          (tx.oncomplete as () => void)();
                        }
                      });
                    }
                  },
                  delete: (key: string) => {
                    staged.push({ op: 'delete', key });
                  },
                }),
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
    },
  };

  const runner = createPersistenceHookRunner();
  const conflicts: Array<CrossTabConflict | null> = [];
  const persistFailures: string[] = [];
  let persistedCount = 0;
  let currentSnapshot: PersistableSnapshot = empty();
  const handlers = {
    onRestore: (saved: FmHubPersistedState) => {
      const { version: _v, lastSyncedAt: _l, syncRevision: _r, ...rest } = saved;
      currentSnapshot = rest;
    },
    onJourneyReport: () => {},
    onPersisted: () => {
      persistedCount += 1;
    },
    onPersistFailed: (reason: string) => persistFailures.push(reason),
    onConflict: (c: CrossTabConflict | null) => conflicts.push(c),
  };

  try {
    // Cold start hydrates from IndexedDB rev 3 and caches the IDB handle.
    runner.render({ ...handlers, snapshot: currentSnapshot });
    await flushAsync();
    runner.render({ ...handlers, snapshot: currentSnapshot });

    // 1. visibilitychange (hidden) followed immediately by pagehide before settlement escalates synchronously.
    const edit1: PersistableSnapshot = {
      ...currentSnapshot,
      nextFixture: 'vs VisThenPageHide Edit',
    };
    runner.render({ ...handlers, snapshot: edit1 });
    const txBeforeVisPageHide = txModes.length;
    const persistedBefore1 = persistedCount;
    docVisibility = 'hidden';
    for (const cb of visibilityListeners) cb();
    assert.equal(
      txModes.slice(txBeforeVisPageHide).includes('readwrite'),
      false,
      'visibilitychange (hidden) alone must remain async without opening readwrite synchronously',
    );
    for (const cb of pageHideListeners) cb();
    assert.equal(
      txModes.slice(txBeforeVisPageHide).includes('readwrite'),
      true,
      'pagehide must escalate unsettled visibilitychange flush to a synchronous readwrite transaction',
    );
    await flushAsync();
    assert.equal(conflicts.filter(Boolean).length, 0);
    assert.equal(persistFailures.length, 0);
    assert.equal(
      persistedCount - persistedBefore1,
      1,
      'superseded attempt must not duplicate onPersisted',
    );
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 4);
    assert.equal(
      (idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).nextFixture,
      'vs VisThenPageHide Edit',
    );

    // 2. 180ms debounce timer flush followed immediately by pagehide before settlement escalates synchronously.
    docVisibility = 'visible';
    const edit2: PersistableSnapshot = { ...edit1, nextFixture: 'vs TimerThenPageHide Edit' };
    runner.render({ ...handlers, snapshot: edit2 });
    const txBeforeTimerPageHide = txModes.length;
    const persistedBefore2 = persistedCount;
    const timerCallbacks = Array.from(scheduledTimers.values());
    scheduledTimers.clear();
    assert.equal(timerCallbacks.length, 1, 'expected one pending 180ms debounce timer');
    timerCallbacks[0]!();
    assert.equal(
      txModes.slice(txBeforeTimerPageHide).includes('readwrite'),
      false,
      'debounce timer flush alone must remain async',
    );
    for (const cb of pageHideListeners) cb();
    assert.equal(
      txModes.slice(txBeforeTimerPageHide).includes('readwrite'),
      true,
      'pagehide must escalate unsettled debounce timer flush to a synchronous readwrite transaction',
    );
    await flushAsync();
    assert.equal(conflicts.filter(Boolean).length, 0);
    assert.equal(persistFailures.length, 0);
    assert.equal(persistedCount - persistedBefore2, 1);
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 5);
    assert.equal(
      (idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).nextFixture,
      'vs TimerThenPageHide Edit',
    );

    // 3. Settled visibilitychange (hidden) followed later by pagehide performs zero additional storage writes.
    const edit3: PersistableSnapshot = { ...edit2, nextFixture: 'vs SettledVisThenPageHide' };
    runner.render({ ...handlers, snapshot: edit3 });
    const persistedBefore3 = persistedCount;
    docVisibility = 'hidden';
    for (const cb of visibilityListeners) cb();
    await flushAsync();
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 6);
    assert.equal(persistedCount - persistedBefore3, 1);

    const txBeforeLatePageHide = txModes.length;
    for (const cb of pageHideListeners) cb();
    await flushAsync();
    assert.equal(
      txModes.length,
      txBeforeLatePageHide,
      'pagehide after settled visibilitychange must trigger zero additional IndexedDB transactions',
    );
    assert.equal((idbStore.get(FM27_STORAGE_KEY) as FmHubPersistedState).syncRevision, 6);
    assert.equal(persistedCount - persistedBefore3, 1);
  } finally {
    runner.unmount();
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
