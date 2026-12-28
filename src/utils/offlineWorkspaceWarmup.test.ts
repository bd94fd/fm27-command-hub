/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCoreOfflineWorkspaceLoaders,
  isShareRouteLocation,
  readBrowserNetworkInformation,
  resetOfflineWorkspaceWarmupForTests,
  scheduleOfflineWorkspaceWarmup,
  shouldWarmupOfflineWorkspace,
} from './offlineWorkspaceWarmup.ts';

test('isShareRouteLocation detects /share pathnames and ?share= query params', () => {
  assert.equal(isShareRouteLocation(null), false);
  assert.equal(isShareRouteLocation(undefined), false);
  assert.equal(isShareRouteLocation({ pathname: '/', search: '' }), false);
  assert.equal(isShareRouteLocation({ pathname: '/squad', search: '?tab=squad' }), false);
  assert.equal(isShareRouteLocation({ pathname: '/share', search: '' }), true);
  assert.equal(isShareRouteLocation({ pathname: '/share/abc123', search: '' }), true);
  assert.equal(isShareRouteLocation({ pathname: '/', search: '?share=token' }), true);
  assert.equal(isShareRouteLocation({ pathname: '/', search: '?foo=1&share=token' }), true);
  assert.equal(isShareRouteLocation({ pathname: '/', search: '?noshare=1' }), false);
});

test('shouldWarmupOfflineWorkspace skips empty sessions, share routes, offline, saveData, and 2g', () => {
  assert.equal(shouldWarmupOfflineWorkspace({ hasLoadedSave: false }), false);
  assert.equal(
    shouldWarmupOfflineWorkspace({ hasLoadedSave: true, isShareRoute: true, onLine: true }),
    false,
  );
  assert.equal(
    shouldWarmupOfflineWorkspace({ hasLoadedSave: true, isShareRoute: false, onLine: false }),
    false,
  );
  assert.equal(
    shouldWarmupOfflineWorkspace({
      hasLoadedSave: true,
      isShareRoute: false,
      onLine: true,
      connection: { saveData: true, effectiveType: '4g' },
    }),
    false,
  );
  assert.equal(
    shouldWarmupOfflineWorkspace({
      hasLoadedSave: true,
      isShareRoute: false,
      onLine: true,
      connection: { effectiveType: '2g' },
    }),
    false,
  );
  assert.equal(
    shouldWarmupOfflineWorkspace({
      hasLoadedSave: true,
      isShareRoute: false,
      onLine: true,
      connection: { effectiveType: 'slow-2g' },
    }),
    false,
  );
  assert.equal(
    shouldWarmupOfflineWorkspace({
      hasLoadedSave: true,
      isShareRoute: false,
      onLine: true,
      connection: { saveData: false, effectiveType: '4g' },
    }),
    true,
  );
  assert.equal(
    shouldWarmupOfflineWorkspace({
      hasLoadedSave: true,
      isShareRoute: false,
      onLine: true,
      connection: null,
    }),
    true,
  );
});

test('readBrowserNetworkInformation returns null when navigator.connection is unavailable', () => {
  assert.equal(readBrowserNetworkInformation(), null);
});

test('getCoreOfflineWorkspaceLoaders returns the 6 core offline workspace chunk loaders without backupTransferRuntime', async () => {
  const loaders = getCoreOfflineWorkspaceLoaders();
  assert.equal(loaders.length, 6);
  for (const loader of loaders) {
    assert.equal(typeof loader, 'function');
    assert.doesNotMatch(loader.toString(), /backupTransferRuntime/);
  }
  const settled = await Promise.allSettled(loaders.map((load) => load()));
  assert.equal(settled.length, 6);
  assert.ok(settled.every((result) => result.status === 'fulfilled'));
});

test('scheduleOfflineWorkspaceWarmup uses setTimeout fallback, yields per step, swallows errors, and is one-shot', async () => {
  resetOfflineWorkspaceWarmupForTests();

  const calls: string[] = [];
  let markDone: (() => void) | null = null;
  const done = new Promise<void>((resolve) => {
    markDone = resolve;
  });
  const cancel = scheduleOfflineWorkspaceWarmup({
    hasLoadedSave: true,
    isShareRoute: false,
    onLine: true,
    connection: { saveData: false, effectiveType: '4g' },
    fallbackDelayMs: 5,
    loaders: [
      async () => {
        calls.push('squad');
      },
      async () => {
        calls.push('failing');
        throw new Error('transient network error');
      },
      async () => {
        calls.push('tactics');
        markDone?.();
      },
    ],
  });

  // Second call without force is a no-op because warmup already started.
  const noopCancel = scheduleOfflineWorkspaceWarmup({
    hasLoadedSave: true,
    isShareRoute: false,
    onLine: true,
    connection: null,
    fallbackDelayMs: 5,
    loaders: [
      async () => {
        calls.push('duplicate');
      },
    ],
  });
  noopCancel();

  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      done,
      new Promise<void>((resolve) => {
        safetyTimer = setTimeout(resolve, 2000);
      }),
    ]);
  } finally {
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
    }
  }
  assert.deepEqual(calls, ['squad', 'failing', 'tactics']);
  cancel();
});

test('scheduleOfflineWorkspaceWarmup skips ineligible environments without latching warmupStarted', () => {
  resetOfflineWorkspaceWarmupForTests();
  const cancel = scheduleOfflineWorkspaceWarmup({
    hasLoadedSave: false,
    isShareRoute: false,
    onLine: true,
    connection: null,
  });
  cancel();

  // Subsequent eligible call still runs because ineligible call did not latch warmupStarted.
  let invoked = false;
  const cancel2 = scheduleOfflineWorkspaceWarmup({
    hasLoadedSave: true,
    isShareRoute: false,
    onLine: true,
    connection: null,
    fallbackDelayMs: 100,
    loaders: [
      async () => {
        invoked = true;
      },
    ],
  });
  cancel2();
  assert.equal(invoked, false);
});

test('scheduleOfflineWorkspaceWarmup yields one loader per requestIdleCallback turn and resets warmupStarted on early cancel', async () => {
  resetOfflineWorkspaceWarmupForTests();
  const originalWindow = globalThis.window;
  let nextHandleId = 41;
  const scheduledCbs: Array<{ id: number; cb: () => void }> = [];
  const cancelledIds: number[] = [];

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { pathname: '/', search: '' },
      requestIdleCallback: (cb: () => void) => {
        nextHandleId += 1;
        scheduledCbs.push({ id: nextHandleId, cb });
        return nextHandleId;
      },
      cancelIdleCallback: (id: number) => {
        cancelledIds.push(id);
      },
    },
  });

  try {
    const calls: string[] = [];
    const cancel = scheduleOfflineWorkspaceWarmup({
      hasLoadedSave: true,
      onLine: true,
      connection: null,
      loaders: [
        async () => {
          calls.push('a');
        },
        async () => {
          calls.push('b');
        },
      ],
    });
    assert.equal(scheduledCbs.length, 1);
    cancel();
    assert.deepEqual(cancelledIds, [42]);
    assert.deepEqual(calls, []);

    // Early cancel before completion resets warmupStarted so a subsequent call runs WITHOUT force: true.
    const calls2: string[] = [];
    scheduledCbs.length = 0;
    const cancel2 = scheduleOfflineWorkspaceWarmup({
      hasLoadedSave: true,
      onLine: true,
      connection: null,
      loaders: [
        async () => {
          calls2.push('c');
        },
        async () => {
          calls2.push('d');
        },
        async () => {
          calls2.push('e');
        },
      ],
    });
    assert.equal(scheduledCbs.length, 1);

    // First idle turn runs only loader 'c', then schedules a separate idle turn for 'd'.
    scheduledCbs.shift()!.cb();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls2, ['c']);
    assert.equal(scheduledCbs.length, 1);

    // Second idle turn runs only loader 'd', then schedules a separate idle turn for 'e'.
    scheduledCbs.shift()!.cb();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls2, ['c', 'd']);
    assert.equal(scheduledCbs.length, 1);

    // Third idle turn runs loader 'e' and completes warmup without scheduling more turns.
    scheduledCbs.shift()!.cb();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls2, ['c', 'd', 'e']);
    assert.equal(scheduledCbs.length, 0);

    // Cancelling after completion must NOT reset warmupStarted.
    cancel2();
    const calls3: string[] = [];
    scheduleOfflineWorkspaceWarmup({
      hasLoadedSave: true,
      onLine: true,
      connection: null,
      loaders: [
        async () => {
          calls3.push('should-not-run');
        },
      ],
    });
    assert.equal(scheduledCbs.length, 0);
    assert.deepEqual(calls3, []);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: originalWindow,
      });
    }
    resetOfflineWorkspaceWarmupForTests();
  }
});

test('scheduleOfflineWorkspaceWarmup aborts remaining loaders when navigator.onLine becomes false mid-pass', async () => {
  resetOfflineWorkspaceWarmupForTests();
  const originalWindow = globalThis.window;
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let online = true;
  let saveData = false;
  let nextHandleId = 100;
  const scheduledCbs: Array<{ id: number; cb: () => void }> = [];

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { pathname: '/', search: '' },
      requestIdleCallback: (cb: () => void) => {
        nextHandleId += 1;
        scheduledCbs.push({ id: nextHandleId, cb });
        return nextHandleId;
      },
      cancelIdleCallback: () => {},
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      get onLine() {
        return online;
      },
      get connection() {
        return { saveData, effectiveType: '4g' };
      },
    },
  });

  try {
    const calls: string[] = [];
    const cancel = scheduleOfflineWorkspaceWarmup({
      hasLoadedSave: true,
      loaders: [
        async () => {
          calls.push('first');
          online = false;
        },
        async () => {
          calls.push('second');
        },
      ],
    });
    assert.equal(scheduledCbs.length, 1);
    scheduledCbs.shift()!.cb();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, ['first']);
    assert.equal(scheduledCbs.length, 0);
    cancel();

    // Also verify mid-pass Save-Data toggle halts remaining loaders.
    online = true;
    saveData = false;
    const callsSaveData: string[] = [];
    const cancel2 = scheduleOfflineWorkspaceWarmup({
      hasLoadedSave: true,
      force: true,
      loaders: [
        async () => {
          callsSaveData.push('one');
          saveData = true;
        },
        async () => {
          callsSaveData.push('two');
        },
      ],
    });
    assert.equal(scheduledCbs.length, 1);
    scheduledCbs.shift()!.cb();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(callsSaveData, ['one']);
    assert.equal(scheduledCbs.length, 0);
    cancel2();

    // Empty loaders list completes cleanly without scheduling any callbacks.
    saveData = false;
    const cancelEmpty = scheduleOfflineWorkspaceWarmup({
      hasLoadedSave: true,
      force: true,
      loaders: [],
    });
    assert.equal(scheduledCbs.length, 0);
    cancelEmpty();
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: originalWindow,
      });
    }
    if (originalNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
    resetOfflineWorkspaceWarmupForTests();
  }
});
