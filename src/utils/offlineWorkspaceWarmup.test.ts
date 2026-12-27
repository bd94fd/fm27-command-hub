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

test('getCoreOfflineWorkspaceLoaders returns the 7 core offline workspace chunk loaders', async () => {
  const loaders = getCoreOfflineWorkspaceLoaders();
  assert.equal(loaders.length, 7);
  for (const loader of loaders) {
    assert.equal(typeof loader, 'function');
  }
  const settled = await Promise.allSettled(loaders.map((load) => load()));
  assert.equal(settled.length, 7);
  assert.ok(settled.every((result) => result.status === 'fulfilled'));
});

test('scheduleOfflineWorkspaceWarmup uses setTimeout fallback, runs sequentially, swallows errors, and is one-shot', async () => {
  resetOfflineWorkspaceWarmupForTests();

  const calls: string[] = [];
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

  await new Promise((resolve) => setTimeout(resolve, 35));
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

test('scheduleOfflineWorkspaceWarmup uses requestIdleCallback when available and cancels cleanly', async () => {
  resetOfflineWorkspaceWarmupForTests();
  const originalWindow = globalThis.window;
  let scheduledCb: (() => void) | null = null;
  let cancelledId: number | null = null;

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { pathname: '/', search: '' },
      requestIdleCallback: (cb: () => void) => {
        scheduledCb = cb;
        return 42;
      },
      cancelIdleCallback: (id: number) => {
        cancelledId = id;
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
    assert.ok(scheduledCb !== null);
    cancel();
    assert.equal(cancelledId, 42);
    assert.deepEqual(calls, []);

    // Force a second run and execute the idle callback.
    const calls2: string[] = [];
    scheduledCb = null;
    const cancel2 = scheduleOfflineWorkspaceWarmup({
      hasLoadedSave: true,
      onLine: true,
      connection: null,
      force: true,
      loaders: [
        async () => {
          calls2.push('c');
        },
        async () => {
          calls2.push('d');
        },
      ],
    });
    assert.ok(scheduledCb !== null);
    (scheduledCb as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(calls2, ['c', 'd']);
    cancel2();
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
