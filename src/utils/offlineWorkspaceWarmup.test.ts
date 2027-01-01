/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { flushMicrotasks, waitForCondition, yieldToEventLoop } from '../testUtils/asyncSync.ts';
import {
  getCoreOfflineWorkspaceLoaders,
  getOfflineShellWarmupLoaders,
  getOfflineWorkspaceWarmupState,
  isShareRouteLocation,
  readBrowserNetworkInformation,
  resetOfflineWorkspaceWarmupForTests,
  scheduleOfflineWorkspaceWarmup,
  shouldWarmupOfflineShell,
  shouldWarmupOfflineWorkspace,
} from './offlineWorkspaceWarmup.ts';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function withMockedGlobals<T>(
  overrides: { window?: unknown; navigator?: unknown },
  fn: () => Promise<T> | T,
): Promise<T> {
  const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  if ('window' in overrides) {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: overrides.window,
    });
  }
  if ('navigator' in overrides) {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: overrides.navigator,
    });
  }

  return Promise.resolve()
    .then(() => fn())
    .finally(() => {
      if (originalWindowDesc) {
        Object.defineProperty(globalThis, 'window', originalWindowDesc);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
      if (originalNavigatorDesc) {
        Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
      } else {
        Reflect.deleteProperty(globalThis, 'navigator');
      }
      resetOfflineWorkspaceWarmupForTests();
    });
}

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

test('shouldWarmupOfflineShell runs without a loaded save while skipping share routes, offline, saveData, and 2g', () => {
  assert.equal(
    shouldWarmupOfflineShell({ hasLoadedSave: false, isShareRoute: false, onLine: true }),
    true,
  );
  assert.equal(shouldWarmupOfflineShell({ isShareRoute: true, onLine: true }), false);
  assert.equal(shouldWarmupOfflineShell({ isShareRoute: false, onLine: false }), false);
  assert.equal(
    shouldWarmupOfflineShell({
      isShareRoute: false,
      onLine: true,
      connection: { saveData: true, effectiveType: '4g' },
    }),
    false,
  );
  assert.equal(
    shouldWarmupOfflineShell({
      isShareRoute: false,
      onLine: true,
      connection: { effectiveType: '2g' },
    }),
    false,
  );
  assert.equal(
    shouldWarmupOfflineShell({
      isShareRoute: false,
      onLine: true,
      connection: { effectiveType: 'slow-2g' },
    }),
    false,
  );
  assert.equal(
    shouldWarmupOfflineShell({
      isShareRoute: false,
      onLine: true,
      connection: { saveData: false, effectiveType: '4g' },
    }),
    true,
  );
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

test('getOfflineShellWarmupLoaders returns the 10 pre-save landing, overlay, backup runtime, and save-import chunk loaders', async () => {
  const loaders = getOfflineShellWarmupLoaders();
  assert.equal(loaders.length, 10);
  const sources = loaders.map((load) => load.toString()).join('\n');
  for (const modName of [
    'AutoSyncWorkspace',
    'MobileClubHome',
    'AppOverlays',
    'PwaStatusBanners',
    'SaveLibraryDrawer',
    'BackupRestoreConfirmModal',
    'backupTransferRuntime',
    'MobileMoreSheet',
    'fmSaveImportRuntime',
    'FmUploadProgressCard',
  ]) {
    assert.match(sources, new RegExp(modName));
  }
  const settled = await Promise.allSettled(loaders.map((load) => load()));
  assert.equal(settled.length, 10);
  assert.ok(settled.every((result) => result.status === 'fulfilled'));
});

test('getCoreOfflineWorkspaceLoaders returns the 22 post-save workspace, default-tab child, briefing dependency, and nested panel loaders', async () => {
  const { getOfflineBriefingDependencyLoaders } = await import('./offlineBriefingAsync.ts');
  const briefingDepLoaders = getOfflineBriefingDependencyLoaders();
  assert.equal(briefingDepLoaders.length, 5);

  const loaders = getCoreOfflineWorkspaceLoaders();
  assert.equal(loaders.length, 22);
  const sources = loaders.map((load) => load.toString()).join('\n');
  for (const loader of loaders) {
    assert.equal(typeof loader, 'function');
  }
  assert.match(sources, /PlayVsInstructionsCard/);
  assert.match(sources, /recruitment\/ContractExpiryCentre/);
  assert.match(sources, /recruitment\/ShortlistView/);
  assert.match(sources, /reportExport/);
  assert.match(sources, /charts\/WageValueAndPulseCharts/);
  assert.match(sources, /charts\/RollingXgTrendChart/);
  assert.match(sources, /PlayerDetailModal/);
  assert.match(sources, /scoutTargetFromPlayer/);
  assert.match(sources, /player-detail\/AttributesTab/);
  assert.match(sources, /StaffDetailModal/);
  assert.match(sources, /analyst\/AnalystChatFeed/);
  assert.doesNotMatch(sources, /backupTransferRuntime/);
  const briefingDepSlots = loaders.filter((load) =>
    /getOfflineBriefingDependencyLoaders/.test(load.toString()),
  );
  assert.equal(briefingDepSlots.length, briefingDepLoaders.length);
  const settled = await Promise.allSettled(loaders.map((load) => load()));
  assert.equal(settled.length, 22);
  assert.ok(settled.every((result) => result.status === 'fulfilled'));
});

test('offline warmup contract keeps RecruitmentWorkspace paired with ContractExpiryCentre, ShortlistView, and reportExport in workspace tier', () => {
  const workspaceSources = getCoreOfflineWorkspaceLoaders()
    .map((load) => load.toString())
    .join('\n');
  assert.match(workspaceSources, /RecruitmentWorkspace/);
  assert.match(
    workspaceSources,
    /recruitment\/ContractExpiryCentre/,
    'RecruitmentWorkspace must be paired with recruitment/ContractExpiryCentre in getCoreOfflineWorkspaceLoaders',
  );
  assert.match(
    workspaceSources,
    /recruitment\/ShortlistView/,
    'RecruitmentWorkspace must be paired with recruitment/ShortlistView in getCoreOfflineWorkspaceLoaders',
  );
  assert.match(
    workspaceSources,
    /reportExport/,
    'reportExport must stay in getCoreOfflineWorkspaceLoaders so offline CSV exports remain warmed after ShortlistView dynamic imports',
  );
});

test('offline warmup contract keeps BackupRestoreConfirmModal paired with backupTransferRuntime in shell tier', () => {
  const shellSources = getOfflineShellWarmupLoaders()
    .map((load) => load.toString())
    .join('\n');
  assert.match(shellSources, /BackupRestoreConfirmModal/);
  assert.match(
    shellSources,
    /backupTransferRuntime/,
    'BackupRestoreConfirmModal must be paired with backupTransferRuntime in getOfflineShellWarmupLoaders',
  );
});

test('offline warmup contract keeps PlayerDetailModal paired with scoutTargetFromPlayer in workspace tier', () => {
  const workspaceSources = getCoreOfflineWorkspaceLoaders()
    .map((load) => load.toString())
    .join('\n');
  assert.match(workspaceSources, /PlayerDetailModal/);
  assert.match(
    workspaceSources,
    /scoutTargetFromPlayer/,
    'PlayerDetailModal must be paired with scoutTargetFromPlayer in getCoreOfflineWorkspaceLoaders',
  );
});

test('offline warmup contract warms default Tactics/Matches child chunks and gates collapsed mobile PlayVsInstructionsCard mount', () => {
  const workspaceSources = getCoreOfflineWorkspaceLoaders()
    .map((load) => load.toString())
    .join('\n');
  assert.match(workspaceSources, /PlayVsInstructionsCard/);
  assert.match(workspaceSources, /charts\/WageValueAndPulseCharts/);
  assert.match(workspaceSources, /charts\/RollingXgTrendChart/);

  const tacticalWarRoomSource = readFileSync(
    path.join(repoRoot, 'src', 'components', 'TacticalWarRoom.tsx'),
    'utf8',
  );
  assert.match(tacticalWarRoomSource, /useIsMobileViewport\(['"]compact['"]\)/);
  assert.match(
    tacticalWarRoomSource,
    /\(!isMobileViewport \|\| showMobilePlayCheck\)[\s\S]*?<PlayVsInstructionsCard/,
    'TacticalWarRoom must gate collapsed mobile PlayVsInstructionsCard mount behind !isMobileViewport || showMobilePlayCheck',
  );
});

test('scheduleOfflineWorkspaceWarmup uses setTimeout fallback, yields per step, resets failed tier to idle for non-forced retry, and prevents duplicates', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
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
  assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');

  // Second call without force is a no-op because workspace warmup is already scheduled.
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

  for (let i = 0; i < 6 && getOfflineWorkspaceWarmupState('workspace') !== 'idle'; i += 1) {
    t.mock.timers.tick(10);
    await flushMicrotasks(6);
  }
  await done;
  await flushMicrotasks(6);
  assert.deepEqual(calls, ['squad', 'failing', 'tactics']);
  assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');
  cancel();
  assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');

  // Subsequent non-forced call retries and reaches completed once all loaders succeed.
  const retryCalls: string[] = [];
  let markRetryDone: (() => void) | null = null;
  const retryDone = new Promise<void>((resolve) => {
    markRetryDone = resolve;
  });
  const cancelRetry = scheduleOfflineWorkspaceWarmup({
    hasLoadedSave: true,
    isShareRoute: false,
    onLine: true,
    connection: { saveData: false, effectiveType: '4g' },
    fallbackDelayMs: 5,
    loaders: [
      async () => {
        retryCalls.push('retry-ok');
        markRetryDone?.();
      },
    ],
  });
  assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');

  for (let i = 0; i < 4 && getOfflineWorkspaceWarmupState('workspace') !== 'completed'; i += 1) {
    t.mock.timers.tick(10);
    await flushMicrotasks(6);
  }
  await retryDone;
  await flushMicrotasks(6);
  assert.deepEqual(retryCalls, ['retry-ok']);
  assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
  cancelRetry();
  assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
});

test('scheduleOfflineWorkspaceWarmup runs pre-save shell tier when hasLoadedSave is false and skips /share, offline, and saveData', async () => {
  resetOfflineWorkspaceWarmupForTests();
  const scheduledCbs: Array<() => void> = [];

  await withMockedGlobals(
    {
      window: {
        location: { pathname: '/', search: '' },
        requestIdleCallback: (cb: () => void) => {
          scheduledCbs.push(cb);
          return scheduledCbs.length;
        },
        cancelIdleCallback: () => {},
      },
    },
    async () => {
      // Share route, offline, and Save-Data never schedule or latch either tier.
      scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: false,
        isShareRoute: true,
        onLine: true,
        loaders: [async () => {}],
      })();
      scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: false,
        isShareRoute: false,
        onLine: false,
        loaders: [async () => {}],
      })();
      scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: false,
        isShareRoute: false,
        onLine: true,
        connection: { saveData: true },
        loaders: [async () => {}],
      })();
      assert.equal(scheduledCbs.length, 0);
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'idle');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');

      // Pre-save online non-share session warms the shell tier without touching workspace tier.
      const shellCalls: string[] = [];
      const cancelShell = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: false,
        isShareRoute: false,
        onLine: true,
        connection: null,
        loaders: [
          async () => {
            shellCalls.push('shell-a');
          },
          async () => {
            shellCalls.push('shell-b');
          },
        ],
      });
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'scheduled');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');
      assert.equal(scheduledCbs.length, 1);

      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(shellCalls, ['shell-a', 'shell-b']);
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'completed');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');
      cancelShell();

      // Once a save loads, workspace tier schedules and completes independently.
      const wsCalls: string[] = [];
      const cancelWs = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        isShareRoute: false,
        onLine: true,
        connection: null,
        loaders: [
          async () => {
            wsCalls.push('ws-a');
          },
        ],
      });
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');
      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(wsCalls, ['ws-a']);
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
      cancelWs();
    },
  );
});

test('scheduleOfflineWorkspaceWarmup yields one loader per requestIdleCallback turn and resets state on early cancel without force', async () => {
  resetOfflineWorkspaceWarmupForTests();
  let nextHandleId = 41;
  const scheduledCbs: Array<{ id: number; cb: () => void }> = [];
  const cancelledIds: number[] = [];

  await withMockedGlobals(
    {
      window: {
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
    },
    async () => {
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
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');
      cancel();
      assert.deepEqual(cancelledIds, [42]);
      assert.deepEqual(calls, []);
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');

      // Early cancel before completion resets state so a subsequent call runs WITHOUT force: true.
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

      scheduledCbs.shift()!.cb();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(calls2, ['c']);
      assert.equal(scheduledCbs.length, 1);

      scheduledCbs.shift()!.cb();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(calls2, ['c', 'd']);
      assert.equal(scheduledCbs.length, 1);

      scheduledCbs.shift()!.cb();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(calls2, ['c', 'd', 'e']);
      assert.equal(scheduledCbs.length, 0);
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');

      // Cancelling after completion must NOT reset state.
      cancel2();
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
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
    },
  );
});

test('scheduleOfflineWorkspaceWarmup waits for navigator.serviceWorker.controller via controllerchange, cleans up on cancel, and honors fallback timeout', async (t) => {
  resetOfflineWorkspaceWarmupForTests();
  const scheduledCbs: Array<() => void> = [];
  const listeners = new Set<() => void>();
  let swController: object | null = null;

  const serviceWorker = {
    get controller() {
      return swController;
    },
    addEventListener: (event: string, listener: () => void) => {
      if (event === 'controllerchange') {
        listeners.add(listener);
      }
    },
    removeEventListener: (event: string, listener: () => void) => {
      if (event === 'controllerchange') {
        listeners.delete(listener);
      }
    },
  };

  await withMockedGlobals(
    {
      window: {
        location: { pathname: '/', search: '' },
        requestIdleCallback: (cb: () => void) => {
          scheduledCbs.push(cb);
          return scheduledCbs.length;
        },
        cancelIdleCallback: () => {},
      },
      navigator: {
        onLine: true,
        serviceWorker,
      },
    },
    async () => {
      // 1) Waiting for controllerchange delays scheduling; cancelling cleans up listener & timer and resets to idle.
      const cancelledCalls: string[] = [];
      const cancelWaiting = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: false,
        swControllerTimeoutMs: 5000,
        loaders: [
          async () => {
            cancelledCalls.push('never');
          },
        ],
      });
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'waiting');
      assert.equal(listeners.size, 1);
      assert.equal(scheduledCbs.length, 0);

      // Duplicate call while waiting is ignored.
      const dupCancel = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: false,
        swControllerTimeoutMs: 5000,
        loaders: [
          async () => {
            cancelledCalls.push('dup');
          },
        ],
      });
      assert.equal(listeners.size, 1);
      dupCancel();
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'waiting');

      cancelWaiting();
      assert.equal(listeners.size, 0);
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'idle');
      assert.deepEqual(cancelledCalls, []);

      // 2) controllerchange event activates scheduling and runs loaders without force: true.
      const controlledCalls: string[] = [];
      const cancelControlled = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: false,
        swControllerTimeoutMs: 5000,
        loaders: [
          async () => {
            controlledCalls.push('controlled-shell');
          },
        ],
      });
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'waiting');
      assert.equal(listeners.size, 1);
      assert.equal(scheduledCbs.length, 0);

      swController = {};
      for (const listener of [...listeners]) {
        listeners.delete(listener);
        listener();
      }
      assert.equal(listeners.size, 0);
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'scheduled');
      assert.equal(scheduledCbs.length, 1);

      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(controlledCalls, ['controlled-shell']);
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'completed');
      cancelControlled();

      // 3) Bounded fallback timeout proceeds if controllerchange never fires.
      swController = null;
      const fallbackCalls: string[] = [];
      const cancelFallback = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        tier: 'workspace',
        swControllerTimeoutMs: 15,
        loaders: [
          async () => {
            fallbackCalls.push('fallback-ws');
          },
        ],
      });
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'waiting');
      assert.equal(listeners.size, 1);
      // Enable mock timers only around the SW controller fallback timeout.
      t.mock.timers.enable({ apis: ['setTimeout'] });
      try {
        cancelFallback();
        resetOfflineWorkspaceWarmupForTests();
        const cancelTimedFallback = scheduleOfflineWorkspaceWarmup({
          hasLoadedSave: true,
          tier: 'workspace',
          swControllerTimeoutMs: 15,
          loaders: [
            async () => {
              fallbackCalls.push('fallback-ws');
            },
          ],
        });
        assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'waiting');
        assert.equal(listeners.size, 1);
        t.mock.timers.tick(20);
        assert.equal(listeners.size, 0);
        assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');
        assert.equal(scheduledCbs.length, 1);

        scheduledCbs.shift()!();
        await flushMicrotasks(6);
        assert.deepEqual(fallbackCalls, ['fallback-ws']);
        assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
        cancelTimedFallback();
      } finally {
        t.mock.timers.reset();
      }
    },
  );
});

test('scheduleOfflineWorkspaceWarmup aborts remaining loaders and resets to idle when offline or Save-Data toggles mid-pass', async () => {
  resetOfflineWorkspaceWarmupForTests();
  let online = true;
  let saveData = false;
  let nextHandleId = 100;
  const scheduledCbs: Array<{ id: number; cb: () => void }> = [];

  await withMockedGlobals(
    {
      window: {
        location: { pathname: '/', search: '' },
        requestIdleCallback: (cb: () => void) => {
          nextHandleId += 1;
          scheduledCbs.push({ id: nextHandleId, cb });
          return nextHandleId;
        },
        cancelIdleCallback: () => {},
      },
      navigator: {
        get onLine() {
          return online;
        },
        get connection() {
          return { saveData, effectiveType: '4g' };
        },
      },
    },
    async () => {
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
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');
      cancel();

      // Reconnecting retries without force: true because mid-pass abort reset state to idle.
      online = true;
      saveData = false;
      const callsSaveData: string[] = [];
      const cancel2 = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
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
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');
      cancel2();

      // Empty loaders list completes cleanly without scheduling any callbacks.
      saveData = false;
      const cancelEmpty = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        loaders: [],
      });
      assert.equal(scheduledCbs.length, 0);
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
      cancelEmpty();
    },
  );
});

test('scheduleOfflineWorkspaceWarmup runs default two-tier warmup on direct loaded boot and skips completed loaders on retry', async () => {
  resetOfflineWorkspaceWarmupForTests();
  const scheduledCbs: Array<() => void> = [];

  await withMockedGlobals(
    {
      window: {
        location: { pathname: '/', search: '' },
        requestIdleCallback: (cb: () => void) => {
          scheduledCbs.push(cb);
          return scheduledCbs.length;
        },
        cancelIdleCallback: () => {},
      },
      navigator: {
        onLine: true,
        serviceWorker: { controller: {} },
      },
    },
    async () => {
      // Start pre-save shell tier, let 1 default loader settle, then cancel (e.g. save loaded).
      const cancelPreSave = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: false,
        onLine: true,
      });
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'scheduled');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');
      assert.equal(scheduledCbs.length, 1);

      scheduledCbs.shift()!();
      await waitForCondition(() => scheduledCbs.length > 0, {
        message: 'Expected first default shell loader to finish and schedule next step',
      });
      cancelPreSave();
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'idle');

      // Direct loaded-save schedule finishes remaining 9 shell loaders + 22 workspace loaders = 31 turns.
      scheduledCbs.length = 0;
      const cancelLoaded = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        onLine: true,
      });
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'scheduled');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');

      let turns = 0;
      while (
        (getOfflineWorkspaceWarmupState('shell') !== 'completed' ||
          getOfflineWorkspaceWarmupState('workspace') !== 'completed') &&
        turns < 40
      ) {
        if (scheduledCbs.length === 0) {
          await waitForCondition(
            () =>
              scheduledCbs.length > 0 ||
              (getOfflineWorkspaceWarmupState('shell') === 'completed' &&
                getOfflineWorkspaceWarmupState('workspace') === 'completed'),
            { message: 'Expected next warmup step or completion' },
          );
          if (scheduledCbs.length === 0) break;
        }
        turns += 1;
        scheduledCbs.shift()!();
        await yieldToEventLoop();
      }
      assert.equal(turns, 31);
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'completed');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
      cancelLoaded();
    },
  );
});

test('scheduleOfflineWorkspaceWarmup keeps failed shell tier idle while workspace succeeds and deduplicates completed loaders on retry', async () => {
  resetOfflineWorkspaceWarmupForTests();
  const scheduledCbs: Array<() => void> = [];

  await withMockedGlobals(
    {
      window: {
        location: { pathname: '/', search: '' },
        requestIdleCallback: (cb: () => void) => {
          scheduledCbs.push(cb);
          return scheduledCbs.length;
        },
        cancelIdleCallback: () => {},
      },
      navigator: {
        onLine: true,
        serviceWorker: { controller: {} },
      },
    },
    async () => {
      const calls: string[] = [];
      let failShellSecond = true;

      const shellLoaders = [
        async () => {
          calls.push('shell-0');
        },
        async () => {
          calls.push('shell-1');
          if (failShellSecond) {
            throw new Error('shell transient chunk error');
          }
        },
      ];
      const workspaceLoaders = [
        async () => {
          calls.push('workspace-0');
        },
        async () => {
          calls.push('workspace-1');
        },
      ];

      const cancelFirst = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        onLine: true,
        trackCompletion: true,
        loadersByTier: {
          shell: shellLoaders,
          workspace: workspaceLoaders,
        },
      });
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'scheduled');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');

      // Step 1: shell-0 succeeds.
      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'scheduled');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');

      // Step 2: shell-1 rejects -> shell finishes in 'idle' and must NOT revert to 'scheduled' while workspace continues.
      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'idle');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');

      // Step 3: workspace-0 succeeds -> shell stays 'idle', workspace stays 'scheduled'.
      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'idle');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');

      // Step 4: workspace-1 succeeds -> workspace reaches 'completed', shell remains 'idle'.
      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(scheduledCbs.length, 0);
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'idle');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
      assert.deepEqual(calls, ['shell-0', 'shell-1', 'workspace-0', 'workspace-1']);
      cancelFirst();

      // Reconnect retry without force: workspace is skipped (already completed), shell-0 is skipped
      // via completedLoaderIndices, and only shell-1 runs before shell transitions to 'completed'.
      failShellSecond = false;
      calls.length = 0;
      const cancelRetry = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        onLine: true,
        trackCompletion: true,
        loadersByTier: {
          shell: shellLoaders,
          workspace: workspaceLoaders,
        },
      });
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'scheduled');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
      assert.equal(scheduledCbs.length, 1);

      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(scheduledCbs.length, 0);
      assert.deepEqual(calls, ['shell-1']);
      assert.equal(getOfflineWorkspaceWarmupState('shell'), 'completed');
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
      cancelRetry();
    },
  );
});

test('CommandHubApp schedules pre-save warmup outside Demo Mode and retries on pwa.isOnline reconnect', () => {
  const appSrc = readFileSync(path.join(repoRoot, 'src/CommandHubApp.tsx'), 'utf8');
  assert.match(
    appSrc,
    /if\s*\(\s*isDemoMode\s*\|\|\s*!pwa\.isOnline\s*\)\s*return;[\s\S]*?scheduleOfflineWorkspaceWarmup\(\{\s*hasLoadedSave,\s*onLine:\s*pwa\.isOnline,\s*\}\)[\s\S]*?\[hasLoadedSave,\s*isDemoMode,\s*pwa\.isOnline\]/,
    'CommandHubApp warmup effect must guard on isDemoMode || !pwa.isOnline, pass onLine: pwa.isOnline, and depend on [hasLoadedSave, isDemoMode, pwa.isOnline]',
  );

  const autoSyncSrc = readFileSync(
    path.join(repoRoot, 'src/components/AutoSyncWorkspace.tsx'),
    'utf8',
  );
  assert.match(
    autoSyncSrc,
    /import\(['"]\.\/FmUploadProgressCard['"]\)[\s\S]*?import\(['"]\.\.\/hooks\/fmSaveImportRuntime['"]\)[\s\S]*?fmSaveReaderLoader\s*\.load\(\)/,
    'AutoSyncWorkspace decoder prewarm must also prewarm FmUploadProgressCard and fmSaveImportRuntime',
  );
});

test('shouldWarmupOfflineShell and readBrowserNetworkInformation handle undefined browser globals and default state getter', async () => {
  resetOfflineWorkspaceWarmupForTests();
  assert.equal(getOfflineWorkspaceWarmupState(), 'idle');

  await withMockedGlobals({ window: undefined, navigator: undefined }, () => {
    assert.equal(readBrowserNetworkInformation(), null);
    assert.equal(shouldWarmupOfflineShell(), true);
  });

  await withMockedGlobals(
    {
      window: { location: { pathname: '/share/abc', search: '' } },
      navigator: { onLine: true, connection: { saveData: false, effectiveType: '4g' } },
    },
    () => {
      assert.deepEqual(readBrowserNetworkInformation(), { saveData: false, effectiveType: '4g' });
      assert.equal(shouldWarmupOfflineShell(), false);
    },
  );
});

test('scheduleOfflineWorkspaceWarmup supports force retries, setTimeout cancel, pre-step eligibility loss, and in-flight cancellation', async () => {
  resetOfflineWorkspaceWarmupForTests();

  // 1) Cancelling a pending setTimeout fallback clears timerHandle and resets to idle.
  const timerCalls: string[] = [];
  const cancelTimer = scheduleOfflineWorkspaceWarmup({
    hasLoadedSave: true,
    onLine: true,
    connection: null,
    fallbackDelayMs: 5000,
    loaders: [
      async () => {
        timerCalls.push('should-not-run');
      },
    ],
  });
  assert.equal(getOfflineWorkspaceWarmupState(), 'scheduled');
  cancelTimer();
  assert.equal(getOfflineWorkspaceWarmupState(), 'idle');
  assert.deepEqual(timerCalls, []);

  // 2) Eligibility loss before runNextStep executes aborts cleanly without invoking the loader.
  let online = true;
  const scheduledCbs: Array<() => void> = [];
  await withMockedGlobals(
    {
      window: {
        location: { pathname: '/', search: '' },
        requestIdleCallback: (cb: () => void) => {
          scheduledCbs.push(cb);
          return scheduledCbs.length;
        },
        cancelIdleCallback: () => {},
      },
      navigator: {
        get onLine() {
          return online;
        },
      },
    },
    async () => {
      const preStepCalls: string[] = [];
      const cancelPreStep = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        loaders: [
          async () => {
            preStepCalls.push('skipped');
          },
        ],
      });
      assert.equal(scheduledCbs.length, 1);
      online = false;
      scheduledCbs.shift()!();
      assert.deepEqual(preStepCalls, []);
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');
      cancelPreStep();

      // 3) Cancelling while a loader promise is in-flight prevents follow-up turns or completion.
      online = true;
      const inFlightDeferred: { resolve: (() => void) | null } = { resolve: null };
      const inFlightCalls: string[] = [];
      const cancelInFlight = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        trackCompletion: true,
        loaders: [
          () =>
            new Promise<void>((resolve) => {
              inFlightCalls.push('first');
              inFlightDeferred.resolve = resolve;
            }),
          async () => {
            inFlightCalls.push('second');
          },
        ],
      });
      assert.equal(scheduledCbs.length, 1);
      scheduledCbs.shift()!();
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'running');
      cancelInFlight();
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');
      inFlightDeferred.resolve?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(inFlightCalls, ['first']);
      assert.equal(scheduledCbs.length, 0);
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'idle');

      // 4) force: true clears completedLoaderIndices and re-runs all tracked loaders even after completion.
      const forcedCalls: string[] = [];
      const forcedLoaders = [
        async () => {
          forcedCalls.push('run-0');
        },
      ];
      const cancelFirst = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        trackCompletion: true,
        loaders: forcedLoaders,
      });
      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(forcedCalls, ['run-0']);
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
      cancelFirst();

      const cancelForced = scheduleOfflineWorkspaceWarmup({
        hasLoadedSave: true,
        trackCompletion: true,
        force: true,
        loaders: forcedLoaders,
      });
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'scheduled');
      scheduledCbs.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(forcedCalls, ['run-0', 'run-0']);
      assert.equal(getOfflineWorkspaceWarmupState('workspace'), 'completed');
      cancelForced();
    },
  );
});
