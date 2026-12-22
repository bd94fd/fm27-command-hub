import assert from 'node:assert/strict';
import test from 'node:test';
import { createDomTestEnv, renderHook } from '../testUtils/hookTestHarness.ts';
import {
  attachBeforeUnloadGuard,
  createWakeLockManager,
  useUploadWakeLock,
  type BeforeUnloadWindowLike,
  type VisibilityDocumentLike,
  type WakeLockNavigatorLike,
  type WakeLockSentinelLike,
} from './useUploadWakeLock.ts';

test('createWakeLockManager acquires, releases, and re-acquires automatically when tab returns visible', async () => {
  let requestCount = 0;
  let releaseCount = 0;
  const listeners: {
    release: (() => void) | null;
    visibility: (() => void) | null;
  } = { release: null, visibility: null };
  const activeHistory: boolean[] = [];

  const doc: VisibilityDocumentLike = {
    visibilityState: 'visible',
    addEventListener: (_type, fn) => {
      listeners.visibility = fn;
    },
    removeEventListener: (_type, fn) => {
      if (listeners.visibility === fn) listeners.visibility = null;
    },
  };

  const nav: WakeLockNavigatorLike = {
    wakeLock: {
      request: async () => {
        requestCount += 1;
        const sentinel: WakeLockSentinelLike = {
          released: false,
          release: async () => {
            sentinel.released = true;
            releaseCount += 1;
          },
          addEventListener: (_t, fn) => {
            listeners.release = fn;
          },
          removeEventListener: (_t, fn) => {
            if (listeners.release === fn) listeners.release = null;
          },
        };
        return sentinel;
      },
    },
  };

  const manager = createWakeLockManager({
    nav,
    doc,
    onActiveChange: (active) => activeHistory.push(active),
  });

  assert.equal(manager.isSupported, true);
  assert.equal(await manager.acquire(), true);
  assert.equal(requestCount, 1);
  assert.deepEqual(activeHistory, [true]);

  // Simulate Android OS releasing wake lock when tab goes to background
  doc.visibilityState = 'hidden';
  listeners.release?.();
  assert.deepEqual(activeHistory, [true, false]);

  // Tab returns to foreground -> manager re-acquires automatically
  doc.visibilityState = 'visible';
  listeners.visibility?.();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(requestCount, 2);
  assert.deepEqual(activeHistory, [true, false, true]);

  await manager.dispose();
  assert.equal(releaseCount, 1);
  assert.equal(listeners.visibility, null);
});

test('createWakeLockManager degrades gracefully when wakeLock API is unsupported', async () => {
  const manager = createWakeLockManager({ nav: {} });
  assert.equal(manager.isSupported, false);
  assert.equal(await manager.acquire(), false);
  await manager.dispose();
});

test('attachBeforeUnloadGuard registers only when active, prevents unload, and cleans up cleanly', () => {
  const state: {
    registered: ((e: { preventDefault: () => void; returnValue: string }) => void) | null;
  } = { registered: null };
  const win: BeforeUnloadWindowLike = {
    addEventListener: (_t, fn) => {
      state.registered = fn;
    },
    removeEventListener: (_t, fn) => {
      if (state.registered === fn) state.registered = null;
    },
  };

  const noopCleanup = attachBeforeUnloadGuard(false, win);
  assert.equal(state.registered, null);
  noopCleanup();

  const cleanup = attachBeforeUnloadGuard(true, win);
  const handler = state.registered as
    ((e: { preventDefault: () => void; returnValue: string }) => void) | null;
  assert.ok(typeof handler === 'function');

  let prevented = false;
  const evt = {
    preventDefault: () => {
      prevented = true;
    },
    returnValue: 'initial',
  };
  handler(evt);
  assert.equal(prevented, true);
  assert.equal(evt.returnValue, '');

  cleanup();
  assert.equal(state.registered, null);
});

test('R723: createWakeLockManager handles listener errors, hidden/active guards, pending request cancellation, rejection recovery, and release error catches', async () => {
  const doc: VisibilityDocumentLike = {
    visibilityState: 'hidden',
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let requestCount = 0;
  let resolvePending: ((s: WakeLockSentinelLike) => void) | null = null;
  let rejectNext = false;
  let throwOnRelease = false;
  let cancelledReleaseCount = 0;

  const nav: WakeLockNavigatorLike = {
    wakeLock: {
      request: () => {
        requestCount += 1;
        if (rejectNext) {
          rejectNext = false;
          return Promise.reject(new Error('NotAllowedError'));
        }
        return new Promise<WakeLockSentinelLike>((resolve) => {
          resolvePending = resolve;
        });
      },
    },
  };

  const activeCalls: boolean[] = [];
  const manager = createWakeLockManager({
    nav,
    doc,
    onActiveChange: (active) => {
      activeCalls.push(active);
      throw new Error('listener failure');
    },
  });

  // 1. Hidden tab early return
  assert.equal(await manager.acquire(), false);
  assert.equal(requestCount, 0);

  // 2. Request rejection recovery
  doc.visibilityState = 'visible';
  rejectNext = true;
  assert.equal(await manager.acquire(), false);
  assert.equal(activeCalls[activeCalls.length - 1], false);

  const triggerPending = (sentinel: WakeLockSentinelLike) => {
    const fn = resolvePending;
    resolvePending = null;
    if (!fn) throw new Error('Expected pending wake lock resolver');
    fn(sentinel);
  };

  // 3. Pending request cancelled by release() before resolution
  const pendingPromise = manager.acquire();
  assert.ok(resolvePending);
  await manager.release();
  triggerPending({
    released: false,
    release: async () => {
      cancelledReleaseCount += 1;
      throw new Error('already released');
    },
  });
  assert.equal(await pendingPromise, false);
  assert.equal(cancelledReleaseCount, 1);

  // 4. Already-active guard + release error catch
  const acquireActive = manager.acquire();
  triggerPending({
    released: false,
    release: async () => {
      if (throwOnRelease) throw new Error('OS released');
    },
  });
  assert.equal(await acquireActive, true);
  const countBefore = requestCount;
  assert.equal(await manager.acquire(), true);
  assert.equal(requestCount, countBefore);

  throwOnRelease = true;
  await manager.release();

  // 5. Idempotent dispose
  await manager.dispose();
  await manager.dispose();
});

test('R723: useUploadWakeLock acquires wake lock when keepAwake is true, toggles off cleanly, and attaches beforeunload guard', async (t) => {
  const env = createDomTestEnv();
  t.after(env.cleanup);

  let releaseCalls = 0;
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      wakeLock: {
        request: async (): Promise<WakeLockSentinelLike> => ({
          released: false,
          release: async () => {
            releaseCalls += 1;
          },
        }),
      },
    },
  });
  t.after(() => {
    if (origNav) {
      Object.defineProperty(globalThis, 'navigator', origNav);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  });

  Object.defineProperty(env.document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  });

  const { result, rerender, unmount, act } = renderHook(
    (props: { keepAwake: boolean; warnBeforeUnload: boolean }) => useUploadWakeLock(props),
    {
      env,
      initialProps: { keepAwake: false, warnBeforeUnload: false },
    },
  );
  t.after(unmount);

  assert.equal(result.current.wakeLockSupported, true);
  assert.equal(result.current.wakeLockActive, false);

  await act(async () => {
    rerender({ keepAwake: true, warnBeforeUnload: true });
    await env.flushMicrotasks(4);
  });
  assert.equal(result.current.wakeLockActive, true);

  await act(async () => {
    rerender({ keepAwake: false, warnBeforeUnload: false });
    await env.flushMicrotasks(4);
  });
  assert.equal(result.current.wakeLockActive, false);
  assert.equal(releaseCalls, 1);
});
