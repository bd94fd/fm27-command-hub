/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, createComponentTestHarness, render } from '../test/domTestHarness';
import {
  matchActiveSaveLibraryKey,
  useSaveLibrary,
  type SaveLibraryRuntimeDeps,
  type UseSaveLibraryOptions,
} from './useSaveLibrary';
import type { SaveLibraryEntry } from '../services/saveCache';
import type { DecodedFmSavePayload } from '../utils/fmSaveHydrator';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests, setUsageSignalsEnabled } from '../utils/usageSignals';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { resetCrossTabSyncForTests } from '../services/crossTabSync';

const ARSENAL_ENTRY: SaveLibraryEntry = {
  id: 'save-arsenal',
  cacheKey: 'save-arsenal',
  clubName: 'Arsenal FC',
  divisionName: 'Premier League',
  inGameDate: '14 Mar 2027',
  saveFileName: 'arsenal_2027.fm',
  fileSizeBytes: 88_000_000,
  syncMode: 'full',
  lastOpenedAt: '2027-03-14T12:00:00.000Z',
  cachedAt: '2027-03-14T11:00:00.000Z',
};

const WREXHAM_ENTRY: SaveLibraryEntry = {
  id: 'save-wrexham',
  cacheKey: 'save-wrexham',
  clubName: 'Wrexham AFC',
  divisionName: 'Championship',
  inGameDate: '02 Nov 2026',
  saveFileName: 'wrexham_rtg.fm',
  fileSizeBytes: 64_000_000,
  syncMode: 'fast',
  lastOpenedAt: '2027-03-10T09:00:00.000Z',
  cachedAt: '2027-03-10T08:00:00.000Z',
};

function mountUseSaveLibrary(options: UseSaveLibraryOptions) {
  let latest!: ReturnType<typeof useSaveLibrary>;
  function Harness({ opts }: { opts: UseSaveLibraryOptions }) {
    latest = useSaveLibrary(opts);
    return null;
  }
  const rendered = render(React.createElement(Harness, { opts: options }));
  return {
    get current() {
      return latest;
    },
    rerender(nextOptions: UseSaveLibraryOptions) {
      rendered.rerender(React.createElement(Harness, { opts: nextOptions }));
    },
  };
}

test('R604: matchActiveSaveLibraryKey resolves exact key, club+date, club fallback, and empty default', () => {
  const entries = [ARSENAL_ENTRY, WREXHAM_ENTRY];
  assert.equal(
    matchActiveSaveLibraryKey(entries, 'save-wrexham', 'Wrexham AFC', '02 Nov 2026'),
    'save-wrexham',
  );
  assert.equal(
    matchActiveSaveLibraryKey(entries, 'save-wrexham', 'Arsenal FC', '14 Mar 2027'),
    'save-arsenal',
  );
  assert.equal(
    matchActiveSaveLibraryKey(entries, null, 'Arsenal FC', '14 Mar 2027'),
    'save-arsenal',
  );
  assert.equal(matchActiveSaveLibraryKey(entries, null, 'Wrexham AFC', 'unknown'), 'save-wrexham');
  assert.equal(matchActiveSaveLibraryKey(entries, null, 'FM27 Command Hub', '--'), null);
});

test('R604: useSaveLibrary switches saves, handles missing payloads, and enforces Demo Mode isolation', async () => {
  const harness = createComponentTestHarness();
  try {
    const toasts: Array<{ msg: string; tone?: string }> = [];
    const applied: Array<{ key?: string; isLibrarySwitch?: boolean }> = [];
    let drawerOpen = false;
    let importRequests = 0;

    let libraryEntries = [ARSENAL_ENTRY, WREXHAM_ENTRY];
    const payloads = new Map<string, unknown>([
      ['save-wrexham', { meta: { clubName: 'Wrexham AFC' }, players: [] }],
    ]);

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => [...libraryEntries],
      loadCachedSaveByKey: async (key) => payloads.get(key) ?? null,
      deleteSaveLibraryEntry: async (key) => {
        libraryEntries = libraryEntries.filter((e) => e.cacheKey !== key);
        payloads.delete(key);
        return true;
      },
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {},
    };

    const baseOpts: UseSaveLibraryOptions = {
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      setShowSaveLibrary: (open) => {
        drawerOpen = open;
      },
      applyDecodedSave: async (_payload, opts) => {
        applied.push({ key: opts?.saveLibraryKey, isLibrarySwitch: opts?.isLibrarySwitch });
      },
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      onImportNewSaveRequested: () => {
        importRequests += 1;
      },
      showGlobalToast: (msg, tone) => {
        toasts.push({ msg, tone });
      },
      loadDeps: async () => deps,
    };

    const hook = mountUseSaveLibrary(baseOpts);

    // 1. Opening drawer refreshes entries
    await act(async () => {
      hook.current.openDrawer();
      await Promise.resolve();
    });
    assert.equal(drawerOpen, true);
    assert.equal(hook.current.entries.length, 2);
    assert.equal(hook.current.activeKey, 'save-arsenal');

    // 2. Switching to Wrexham hydrates via applyDecodedSave with isLibrarySwitch: true
    await act(async () => {
      await hook.current.openEntry(WREXHAM_ENTRY);
    });
    assert.equal(applied.length, 1);
    assert.deepEqual(applied[0], { key: 'save-wrexham', isLibrarySwitch: true });
    assert.equal(drawerOpen, false);

    // 3. Missing cached payload prunes orphaned index entry and shows error toast instead of crashing
    await act(async () => {
      await hook.current.openEntry(ARSENAL_ENTRY);
    });
    assert.equal(toasts.at(-1)?.tone, 'error');
    assert.match(toasts.at(-1)?.msg ?? '', /no longer in local browser storage/i);
    assert.equal(libraryEntries.length, 1);
    assert.equal(libraryEntries[0]?.cacheKey, 'save-wrexham');
    assert.equal(hook.current.entries.length, 1);

    // 4. Import New Save closes drawer and invokes picker callback
    await act(async () => {
      hook.current.importNewSave();
    });
    assert.equal(importRequests, 1);

    // 5. Demo Mode disables open/delete mutations and clears activeKey
    hook.rerender({ ...baseOpts, isDemoMode: true });
    assert.equal(hook.current.activeKey, null);
    await act(async () => {
      await hook.current.openEntry(WREXHAM_ENTRY);
      await hook.current.deleteEntry(WREXHAM_ENTRY);
    });
    assert.equal(applied.length, 1);
    assert.equal(libraryEntries.length, 1);
  } finally {
    harness.cleanup();
  }
});

test('R604: useSaveLibrary deleting active save switches to next most recent or returns cleanly to awaiting-save state', async () => {
  const harness = createComponentTestHarness();
  try {
    const toasts: Array<{ msg: string; tone?: string }> = [];
    const applied: Array<{ key?: string; isLibrarySwitch?: boolean }> = [];
    let clearedPersisted = 0;
    let resetWorkspace = 0;
    let resetTransient = 0;
    let paused = 0;
    let resumed = 0;
    let syncedRevision: number | undefined;

    let libraryEntries = [ARSENAL_ENTRY, WREXHAM_ENTRY];
    const payloads = new Map<string, unknown>([
      ['save-arsenal', { meta: { clubName: 'Arsenal FC' }, players: [] }],
      ['save-wrexham', { meta: { clubName: 'Wrexham AFC' }, players: [] }],
    ]);

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => [...libraryEntries],
      loadCachedSaveByKey: async (key) => payloads.get(key) ?? null,
      deleteSaveLibraryEntry: async (key) => {
        libraryEntries = libraryEntries.filter((e) => e.cacheKey !== key);
        payloads.delete(key);
        return true;
      },
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {
        clearedPersisted += 1;
      },
    };

    const opts: UseSaveLibraryOptions = {
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      setShowSaveLibrary: () => {},
      applyDecodedSave: async (_payload, applyOpts) => {
        applied.push({
          key: applyOpts?.saveLibraryKey,
          isLibrarySwitch: applyOpts?.isLibrarySwitch,
        });
      },
      pauseAutosave: () => {
        paused += 1;
      },
      cancelPendingRestore: () => {},
      resumeAutosave: () => {
        resumed += 1;
      },
      syncKnownRevision: (rev) => {
        syncedRevision = rev;
      },
      resetWorkspaceForClear: () => {
        resetWorkspace += 1;
      },
      resetTransientWorkspaceState: () => {
        resetTransient += 1;
      },
      onImportNewSaveRequested: () => {},
      showGlobalToast: (msg, tone) => {
        toasts.push({ msg, tone });
      },
      loadDeps: async () => deps,
    };

    const hook = mountUseSaveLibrary(opts);
    await act(async () => {
      await hook.current.refreshLibrary();
    });

    // 1. Deleting active Arsenal FC switches directly to next most recent (Wrexham AFC)
    await act(async () => {
      await hook.current.deleteEntry(ARSENAL_ENTRY);
    });
    assert.equal(applied.length, 1);
    assert.deepEqual(applied[0], { key: 'save-wrexham', isLibrarySwitch: true });
    assert.match(toasts.at(-1)?.msg ?? '', /Removed Arsenal FC and switched to Wrexham AFC/i);
    assert.equal(clearedPersisted, 0);

    // 2. Deleting the last remaining active career returns cleanly to awaiting-save state
    hook.rerender({ ...opts, clubName: 'Wrexham AFC', saveDate: '02 Nov 2026' });
    await act(async () => {
      await hook.current.deleteEntry(WREXHAM_ENTRY);
    });
    assert.equal(clearedPersisted, 1);
    assert.equal(resetWorkspace, 1);
    assert.equal(resetTransient, 1);
    assert.equal(paused, 1);
    assert.equal(resumed, 1);
    assert.equal(syncedRevision, 0);
    assert.match(toasts.at(-1)?.msg ?? '', /workspace ready for a new save/i);
  } finally {
    harness.cleanup();
  }
});

test('R604: saveLibraryRuntime default deps loader, non-active removal, and error recovery branches', async () => {
  const { loadDefaultSaveLibraryDeps, openSaveLibraryEntryRuntime, deleteSaveLibraryEntryRuntime } =
    await import('./saveLibraryRuntime');

  const defaultDeps = await loadDefaultSaveLibraryDeps();
  assert.equal(typeof defaultDeps.listSaveLibraryEntries, 'function');
  assert.equal(typeof defaultDeps.loadCachedSaveByKey, 'function');
  assert.equal(typeof defaultDeps.deleteSaveLibraryEntry, 'function');
  assert.equal(typeof defaultDeps.assertValidDecodedFmSavePayload, 'function');
  assert.equal(typeof defaultDeps.clearPersistedFmState, 'function');

  const toasts: Array<{ msg: string; tone?: string }> = [];
  const noop = () => {};

  // 1. openSaveLibraryEntryRuntime error branch
  await openSaveLibraryEntryRuntime({
    entry: ARSENAL_ENTRY,
    loadDeps: async () => {
      throw new Error('idb read failed');
    },
    applyDecodedSave: async () => {},
    setShowSaveLibrary: noop,
    refreshLibrary: async () => [],
    showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
  });
  assert.equal(toasts.at(-1)?.tone, 'error');
  assert.match(toasts.at(-1)?.msg ?? '', /Could not open Arsenal FC/i);

  // 2. deleteSaveLibraryEntryRuntime non-active entry branch
  await deleteSaveLibraryEntryRuntime({
    entry: WREXHAM_ENTRY,
    wasActive: false,
    loadDeps: async () => ({
      listSaveLibraryEntries: async () => [ARSENAL_ENTRY],
      loadCachedSaveByKey: async () => null,
      deleteSaveLibraryEntry: async () => true,
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {},
    }),
    setEntries: noop,
    setActiveKey: noop,
    applyDecodedSave: async () => {},
    pauseAutosave: noop,
    cancelPendingRestore: noop,
    resumeAutosave: noop,
    syncKnownRevision: noop,
    resetWorkspaceForClear: noop,
    resetTransientWorkspaceState: noop,
    showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
  });
  assert.match(toasts.at(-1)?.msg ?? '', /Removed Wrexham AFC from Save Library/i);

  // 3. deleteSaveLibraryEntryRuntime active entry where next save fails validation -> clean reset
  let cleared = 0;
  await deleteSaveLibraryEntryRuntime({
    entry: ARSENAL_ENTRY,
    wasActive: true,
    loadDeps: async () => ({
      listSaveLibraryEntries: async () => [WREXHAM_ENTRY],
      loadCachedSaveByKey: async () => ({ corrupt: true }),
      deleteSaveLibraryEntry: async () => true,
      assertValidDecodedFmSavePayload: () => {
        throw new Error('corrupt payload');
      },
      clearPersistedFmState: async () => {
        cleared += 1;
      },
    }),
    setEntries: noop,
    setActiveKey: noop,
    applyDecodedSave: async () => {},
    pauseAutosave: noop,
    cancelPendingRestore: noop,
    resumeAutosave: noop,
    syncKnownRevision: noop,
    resetWorkspaceForClear: noop,
    resetTransientWorkspaceState: noop,
    showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
  });
  assert.equal(cleared, 1);
  assert.match(toasts.at(-1)?.msg ?? '', /workspace ready for a new save/i);

  // 4. deleteSaveLibraryEntryRuntime error branch
  await deleteSaveLibraryEntryRuntime({
    entry: ARSENAL_ENTRY,
    wasActive: false,
    loadDeps: async () => {
      throw new Error('delete failed');
    },
    setEntries: noop,
    setActiveKey: noop,
    applyDecodedSave: async () => {},
    pauseAutosave: noop,
    cancelPendingRestore: noop,
    resumeAutosave: noop,
    syncKnownRevision: noop,
    resetWorkspaceForClear: noop,
    resetTransientWorkspaceState: noop,
    showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
  });
  assert.equal(toasts.at(-1)?.tone, 'error');
  assert.match(toasts.at(-1)?.msg ?? '', /Could not remove Arsenal FC/i);
});

test('R652: useSaveLibrary refreshIfLoaded skips cold-start load, refreshes after load, and clearEntries resets without loading deps', async () => {
  const harness = createComponentTestHarness();
  const noop = () => {};
  let listCalls = 0;
  let listData: SaveLibraryEntry[] = [ARSENAL_ENTRY];

  try {
    const handle = mountUseSaveLibrary({
      clubName: 'Arsenal FC',
      saveDate: '14/03/2027',
      isDemoMode: false,
      setShowSaveLibrary: noop,
      applyDecodedSave: async () => {},
      pauseAutosave: noop,
      cancelPendingRestore: noop,
      resumeAutosave: noop,
      syncKnownRevision: noop,
      resetWorkspaceForClear: noop,
      resetTransientWorkspaceState: noop,
      showGlobalToast: noop,
      loadDeps: async () => ({
        listSaveLibraryEntries: async () => {
          listCalls += 1;
          return listData;
        },
        loadCachedSaveByKey: async () => null,
        deleteSaveLibraryEntry: async () => true,
        assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
        clearPersistedFmState: async () => {},
      }),
    });

    // Before first drawer open, refreshIfLoaded must NOT call loadDeps/listSaveLibraryEntries.
    await act(async () => {
      handle.current.refreshIfLoaded();
      await Promise.resolve();
    });
    assert.equal(listCalls, 0);
    assert.deepEqual(handle.current.entries, []);

    // First load populates entries and enables refreshIfLoaded.
    await act(async () => {
      await handle.current.refreshLibrary();
    });
    assert.equal(listCalls, 1);
    assert.equal(handle.current.entries.length, 1);

    // Subsequent refreshIfLoaded picks up newly imported entries.
    listData = [ARSENAL_ENTRY, WREXHAM_ENTRY];
    await act(async () => {
      handle.current.refreshIfLoaded();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(listCalls, 2);
    assert.equal(handle.current.entries.length, 2);

    // clearEntries empties entries and resets loaded state without calling loadDeps.
    await act(async () => {
      handle.current.clearEntries();
      handle.current.refreshIfLoaded();
      await Promise.resolve();
    });
    assert.equal(listCalls, 2);
    assert.deepEqual(handle.current.entries, []);
  } finally {
    harness.cleanup();
  }
});

test('R654: deleteSaveLibraryEntryRuntime skips and prunes broken entries before switching to next healthy save', async () => {
  const { deleteSaveLibraryEntryRuntime } = await import('./saveLibraryRuntime');
  const toasts: Array<{ msg: string; tone?: string }> = [];
  const applied: Array<{ key?: string; isLibrarySwitch?: boolean }> = [];
  let clearedPersisted = 0;
  let resetWorkspace = 0;
  const noop = () => {};

  const ORPHAN_ENTRY: SaveLibraryEntry = {
    ...WREXHAM_ENTRY,
    id: 'save-orphan',
    cacheKey: 'save-orphan',
    clubName: 'Orphan FC',
  };
  const CORRUPT_ENTRY: SaveLibraryEntry = {
    ...WREXHAM_ENTRY,
    id: 'save-corrupt',
    cacheKey: 'save-corrupt',
    clubName: 'Corrupt FC',
  };

  let libraryEntries: SaveLibraryEntry[] = [
    ARSENAL_ENTRY,
    ORPHAN_ENTRY,
    CORRUPT_ENTRY,
    WREXHAM_ENTRY,
  ];
  const payloads = new Map<string, unknown>([
    ['save-corrupt', { broken: true }],
    ['save-wrexham', { meta: { clubName: 'Wrexham AFC' }, players: [] }],
  ]);

  let currentEntries: SaveLibraryEntry[] = [...libraryEntries];
  const deps: SaveLibraryRuntimeDeps = {
    listSaveLibraryEntries: async () => [...libraryEntries],
    loadCachedSaveByKey: async (key) => payloads.get(key) ?? null,
    deleteSaveLibraryEntry: async (key) => {
      libraryEntries = libraryEntries.filter((e) => e.cacheKey !== key);
      payloads.delete(key);
      return true;
    },
    assertValidDecodedFmSavePayload: (raw) => {
      if ((raw as { broken?: boolean })?.broken) {
        throw new Error('Invalid decoded payload');
      }
      return raw as DecodedFmSavePayload;
    },
    clearPersistedFmState: async () => {
      clearedPersisted += 1;
    },
  };

  const origWarn = console.warn;
  console.warn = noop;
  try {
    await deleteSaveLibraryEntryRuntime({
      entry: ARSENAL_ENTRY,
      wasActive: true,
      loadDeps: async () => deps,
      setEntries: (next) => {
        currentEntries = next;
      },
      setActiveKey: noop,
      applyDecodedSave: async (_payload, opts) => {
        applied.push({ key: opts?.saveLibraryKey, isLibrarySwitch: opts?.isLibrarySwitch });
      },
      pauseAutosave: noop,
      cancelPendingRestore: noop,
      resumeAutosave: noop,
      syncKnownRevision: noop,
      resetWorkspaceForClear: () => {
        resetWorkspace += 1;
      },
      resetTransientWorkspaceState: noop,
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });
  } finally {
    console.warn = origWarn;
  }

  assert.equal(clearedPersisted, 0);
  assert.equal(resetWorkspace, 0);
  assert.deepEqual(applied, [{ key: 'save-wrexham', isLibrarySwitch: true }]);
  assert.equal(
    currentEntries.some((e) => e.cacheKey === 'save-orphan'),
    false,
    'missing payload entry should be pruned',
  );
  assert.equal(
    currentEntries.some((e) => e.cacheKey === 'save-wrexham'),
    true,
  );
  assert.match(toasts.at(-1)?.msg ?? '', /Removed Arsenal FC and switched to Wrexham AFC/i);
});

test('R668: Save Library emits allow-listed telemetry, reports failures via Sentry, and protects active workspace on false delete', async () => {
  const harness = createComponentTestHarness();
  const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
  const capturedExceptions: Array<{ error: unknown; tags?: Record<string, unknown> }> = [];
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    await initTelemetry(
      {
        posthogKey: 'phc_r668_save_library_key',
        sentryDsn: 'https://public@o1.ingest.sentry.io/1',
      },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
        loadSentry: async () => ({
          init: () => {},
          captureException: (error, context) => {
            capturedExceptions.push({ error, tags: context?.tags });
          },
        }),
      },
    );

    const { deleteSaveLibraryEntryRuntime, openSaveLibraryEntryRuntime } =
      await import('./saveLibraryRuntime');

    const toasts: Array<{ msg: string; tone?: string }> = [];
    let shouldFailList = false;
    let shouldFailDelete = false;
    let deleteResult = true;
    let libraryEntries = [ARSENAL_ENTRY, WREXHAM_ENTRY];
    const payloads = new Map<string, unknown>([
      ['save-arsenal', { meta: { clubName: 'Arsenal FC' }, players: [] }],
      ['save-wrexham', { meta: { clubName: 'Wrexham AFC' }, players: [] }],
    ]);

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => {
        if (shouldFailList) throw new Error('IndexedDB read blocked');
        return [...libraryEntries];
      },
      loadCachedSaveByKey: async (key) => payloads.get(key) ?? null,
      deleteSaveLibraryEntry: async (key) => {
        if (shouldFailDelete) throw new Error('IndexedDB transaction aborted');
        if (!deleteResult) return false;
        libraryEntries = libraryEntries.filter((e) => e.cacheKey !== key);
        payloads.delete(key);
        return true;
      },
      assertValidDecodedFmSavePayload: (raw) => {
        if ((raw as { invalid?: boolean })?.invalid) {
          throw new Error('Corrupt cached payload');
        }
        return raw as DecodedFmSavePayload;
      },
      clearPersistedFmState: async () => {},
    };

    const baseOpts: UseSaveLibraryOptions = {
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      setShowSaveLibrary: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
      loadDeps: async () => deps,
    };

    const hook = mountUseSaveLibrary(baseOpts);

    // 1. Opening drawer outside demo mode emits save_library_opened with entry_count
    await act(async () => {
      hook.current.openDrawer();
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.deepEqual(
      capturedEvents.filter((e) => e.event === 'save_library_opened'),
      [{ event: 'save_library_opened', properties: { app_version: '1.0.0', entry_count: 2 } }],
    );

    // 2. Demo mode suppresses save_library_opened
    hook.rerender({ ...baseOpts, isDemoMode: true });
    await act(async () => {
      hook.current.openDrawer();
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(capturedEvents.filter((e) => e.event === 'save_library_opened').length, 1);

    // 3. refreshLibrary IndexedDB failure reports to Sentry and shows error toast
    hook.rerender(baseOpts);
    shouldFailList = true;
    await act(async () => {
      await hook.current.refreshLibrary();
    });
    shouldFailList = false;
    assert.equal(toasts.at(-1)?.tone, 'error');
    assert.ok(
      capturedExceptions.some(
        (ex) => ex.tags?.scope === 'save_library.storage' && ex.tags?.stage === 'list_entries',
      ),
    );

    // 4. openSaveLibraryEntryRuntime: success emits save_library_switched
    await openSaveLibraryEntryRuntime({
      entry: WREXHAM_ENTRY,
      loadDeps: async () => deps,
      applyDecodedSave: async () => {},
      setShowSaveLibrary: () => {},
      refreshLibrary: async () => [...libraryEntries],
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });
    assert.equal(capturedEvents.filter((e) => e.event === 'save_library_switched').length, 1);

    // 5. openSaveLibraryEntryRuntime: missing payload reports workflow failure + save_library_switch_failed
    payloads.delete('save-wrexham');
    await openSaveLibraryEntryRuntime({
      entry: WREXHAM_ENTRY,
      loadDeps: async () => deps,
      applyDecodedSave: async () => {},
      setShowSaveLibrary: () => {},
      refreshLibrary: async () => [...libraryEntries],
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });
    assert.ok(
      capturedExceptions.some(
        (ex) =>
          ex.tags?.scope === 'save_library.switch' && ex.tags?.stage === 'missing_cached_payload',
      ),
    );
    assert.equal(capturedEvents.filter((e) => e.event === 'save_library_switch_failed').length, 1);

    // 6. openSaveLibraryEntryRuntime: validation failure reports workflow failure + save_library_switch_failed
    payloads.set('save-arsenal', { invalid: true });
    await openSaveLibraryEntryRuntime({
      entry: ARSENAL_ENTRY,
      loadDeps: async () => deps,
      applyDecodedSave: async () => {},
      setShowSaveLibrary: () => {},
      refreshLibrary: async () => [...libraryEntries],
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });
    assert.ok(
      capturedExceptions.some(
        (ex) =>
          ex.tags?.scope === 'save_library.switch' && ex.tags?.stage === 'hydrate_cached_save',
      ),
    );
    assert.equal(capturedEvents.filter((e) => e.event === 'save_library_switch_failed').length, 2);

    // 7. deleteSaveLibraryEntryRuntime: false return emits storage_write_failed, shows error toast, leaves active workspace untouched, does NOT emit save_library_deleted
    libraryEntries = [ARSENAL_ENTRY];
    deleteResult = false;
    let clearedWorkspace = 0;
    let activeKeySetCalls = 0;
    await deleteSaveLibraryEntryRuntime({
      entry: ARSENAL_ENTRY,
      wasActive: true,
      loadDeps: async () => deps,
      setEntries: () => {},
      setActiveKey: () => {
        activeKeySetCalls += 1;
      },
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {
        clearedWorkspace += 1;
      },
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });
    assert.equal(clearedWorkspace, 0, 'failed delete must not reset active workspace');
    assert.equal(activeKeySetCalls, 0, 'failed delete must not clear activeKey');
    assert.equal(toasts.at(-1)?.tone, 'error');
    assert.equal(capturedEvents.filter((e) => e.event === 'save_library_deleted').length, 0);
    assert.ok(
      capturedEvents.some(
        (e) =>
          e.event === 'storage_write_failed' &&
          e.properties?.store === 'save_library' &&
          e.properties?.operation === 'delete',
      ),
    );
    assert.ok(
      capturedExceptions.some(
        (ex) => ex.tags?.scope === 'save_library.storage' && ex.tags?.stage === 'delete_entry',
      ),
    );

    // 8. deleteSaveLibraryEntryRuntime: unexpected throw reports via reportWorkflowFailure
    deleteResult = true;
    shouldFailDelete = true;
    await deleteSaveLibraryEntryRuntime({
      entry: ARSENAL_ENTRY,
      wasActive: false,
      loadDeps: async () => deps,
      setEntries: () => {},
      setActiveKey: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });
    shouldFailDelete = false;
    assert.ok(
      capturedExceptions.some(
        (ex) => ex.tags?.scope === 'save_library.delete' && ex.tags?.stage === 'delete_entry',
      ),
    );

    // 9. deleteSaveLibraryEntryRuntime: successful deletion emits save_library_deleted
    await deleteSaveLibraryEntryRuntime({
      entry: ARSENAL_ENTRY,
      wasActive: false,
      loadDeps: async () => deps,
      setEntries: () => {},
      setActiveKey: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });
    assert.equal(capturedEvents.filter((e) => e.event === 'save_library_deleted').length, 1);

    // 10. Opt-out suppresses subsequent Save Library events
    const countBeforeOptOut = capturedEvents.length;
    setUsageSignalsEnabled(false);
    await act(async () => {
      hook.current.openDrawer();
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(capturedEvents.length, countBeforeOptOut);
  } finally {
    console.warn = origWarn;
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  }
});

test('R693: matchActiveSaveLibraryKey rejects stale club/date keys and deleteEntry protects uncached active careers', async () => {
  const entries = [ARSENAL_ENTRY, WREXHAM_ENTRY];
  assert.equal(
    matchActiveSaveLibraryKey(entries, 'save-arsenal', 'Liverpool FC', '20 Mar 2027'),
    null,
    'stale activeSaveKey for a different club must return null',
  );
  assert.equal(
    matchActiveSaveLibraryKey(entries, 'save-arsenal', 'Arsenal FC', '28 Mar 2027'),
    null,
    'stale activeSaveKey for a different non-placeholder save date must return null',
  );
  assert.equal(
    matchActiveSaveLibraryKey(entries, 'save-arsenal', 'Arsenal FC', '--'),
    'save-arsenal',
    'placeholder save date still matches same club activeSaveKey',
  );

  const harness = createComponentTestHarness();
  try {
    let libraryEntries = [ARSENAL_ENTRY, WREXHAM_ENTRY];
    let clearedPersisted = 0;
    let resetWorkspace = 0;
    let appliedCalls = 0;
    const toasts: Array<{ msg: string; tone?: string }> = [];

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => [...libraryEntries],
      loadCachedSaveByKey: async () => ({ meta: { clubName: 'Wrexham AFC' }, players: [] }),
      deleteSaveLibraryEntry: async (key) => {
        libraryEntries = libraryEntries.filter((e) => e.cacheKey !== key);
        return true;
      },
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {
        clearedPersisted += 1;
      },
    };

    const hook = mountUseSaveLibrary({
      clubName: 'Liverpool FC',
      saveDate: '28 Mar 2027',
      isDemoMode: false,
      activeKey: 'save-arsenal',
      setShowSaveLibrary: () => {},
      applyDecodedSave: async () => {
        appliedCalls += 1;
      },
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {
        resetWorkspace += 1;
      },
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
      loadDeps: async () => deps,
    });

    await act(async () => {
      await hook.current.refreshLibrary();
    });
    assert.equal(hook.current.activeKey, null);

    await act(async () => {
      await hook.current.deleteEntry(ARSENAL_ENTRY);
    });

    assert.equal(clearedPersisted, 0, 'deleting stale cached entry must not clear persisted state');
    assert.equal(resetWorkspace, 0, 'deleting stale cached entry must not reset workspace');
    assert.equal(appliedCalls, 0, 'deleting stale cached entry must not switch careers');
    assert.equal(hook.current.entries.length, 1);
    assert.match(toasts.at(-1)?.msg ?? '', /Removed Arsenal FC from Save Library/);
  } finally {
    harness.cleanup();
  }
});

test('R693: useSaveLibrary sequence and import-epoch guards abort overlapping opens, deletes, and workspace clears', async () => {
  const harness = createComponentTestHarness();
  try {
    let importEpoch = 1;
    let drawerOpen = true;
    const applied: Array<{ key?: string; expectedImportEpoch?: number }> = [];
    const toasts: Array<{ msg: string; tone?: string }> = [];
    let libraryEntries = [ARSENAL_ENTRY, WREXHAM_ENTRY];

    const resolvers = new Map<string, (value: unknown | null) => void>();
    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => [...libraryEntries],
      loadCachedSaveByKey: (key) =>
        new Promise((resolve) => {
          resolvers.set(key, resolve);
        }),
      deleteSaveLibraryEntry: async (key) => {
        libraryEntries = libraryEntries.filter((e) => e.cacheKey !== key);
        return true;
      },
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {},
    };

    const hook = mountUseSaveLibrary({
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      getImportEpoch: () => importEpoch,
      setShowSaveLibrary: (open) => {
        drawerOpen = open;
      },
      applyDecodedSave: async (_payload, opts) => {
        applied.push({
          key: opts?.saveLibraryKey,
          expectedImportEpoch: opts?.expectedImportEpoch,
        });
        // Real applyDecodedSave increments importEpochRef on commit.
        importEpoch += 1;
      },
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
      loadDeps: async () => deps,
    });

    // 1. Overlapping openEntry(Arsenal) superseded by openEntry(Wrexham)
    let firstOpen!: Promise<void>;
    let secondOpen!: Promise<void>;
    await act(async () => {
      firstOpen = hook.current.openEntry(ARSENAL_ENTRY);
      await Promise.resolve();
      await Promise.resolve();
      secondOpen = hook.current.openEntry(WREXHAM_ENTRY);
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(hook.current.busyKey, 'save-wrexham');

    await act(async () => {
      resolvers.get('save-wrexham')?.({ meta: { clubName: 'Wrexham AFC' }, players: [] });
      await secondOpen;
    });
    assert.equal(applied.length, 1);
    assert.deepEqual(applied[0], { key: 'save-wrexham', expectedImportEpoch: 1 });
    assert.equal(drawerOpen, false, 'valid switch closes drawer despite post-apply epoch bump');
    assert.equal(hook.current.busyKey, null);

    // Resolving the superseded first open must be a complete no-op
    drawerOpen = true;
    await act(async () => {
      resolvers.get('save-arsenal')?.({ meta: { clubName: 'Arsenal FC' }, players: [] });
      await firstOpen;
    });
    assert.equal(applied.length, 1, 'stale open must not call applyDecodedSave');
    assert.equal(drawerOpen, true, 'stale open must not close drawer');

    // 2. deleteEntry supersedes an in-flight openEntry
    resolvers.clear();
    let openBeforeDelete!: Promise<void>;
    await act(async () => {
      openBeforeDelete = hook.current.openEntry(ARSENAL_ENTRY);
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await hook.current.deleteEntry(WREXHAM_ENTRY);
    });
    await act(async () => {
      resolvers.get('save-arsenal')?.({ meta: { clubName: 'Arsenal FC' }, players: [] });
      await openBeforeDelete;
    });
    assert.equal(applied.length, 1, 'open superseded by deleteEntry must not apply');

    // 3. clearEntries during an in-flight IndexedDB read aborts openEntry
    resolvers.clear();
    libraryEntries = [ARSENAL_ENTRY];
    let openBeforeClear!: Promise<void>;
    await act(async () => {
      openBeforeClear = hook.current.openEntry(ARSENAL_ENTRY);
      await Promise.resolve();
      await Promise.resolve();
      hook.current.clearEntries();
    });
    assert.equal(hook.current.busyKey, null);
    await act(async () => {
      resolvers.get('save-arsenal')?.({ meta: { clubName: 'Arsenal FC' }, players: [] });
      await openBeforeClear;
    });
    assert.equal(applied.length, 1, 'open superseded by clearEntries must not apply');

    // 4. External import epoch bump during IndexedDB read aborts openEntry
    resolvers.clear();
    let openBeforeExternalReset!: Promise<void>;
    await act(async () => {
      openBeforeExternalReset = hook.current.openEntry(ARSENAL_ENTRY);
      await Promise.resolve();
      await Promise.resolve();
      importEpoch += 1;
      resolvers.get('save-arsenal')?.({ meta: { clubName: 'Arsenal FC' }, players: [] });
      await openBeforeExternalReset;
    });
    assert.equal(applied.length, 1, 'open superseded by external import epoch bump must not apply');
  } finally {
    harness.cleanup();
  }
});

test('R693: saveLibraryRuntime aborts cleanly when stale across async boundaries', async () => {
  const { openSaveLibraryEntryRuntime, deleteSaveLibraryEntryRuntime } =
    await import('./saveLibraryRuntime');
  const toasts: string[] = [];
  let drawerChanges = 0;
  let appliedCount = 0;
  let entriesUpdates = 0;
  let workspaceResets = 0;

  const baseDeps = (overrides?: Partial<SaveLibraryRuntimeDeps>): SaveLibraryRuntimeDeps => ({
    listSaveLibraryEntries: async () => [WREXHAM_ENTRY],
    loadCachedSaveByKey: async () => ({ meta: { clubName: 'Arsenal FC' }, players: [] }),
    deleteSaveLibraryEntry: async () => true,
    assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
    clearPersistedFmState: async () => {},
    ...overrides,
  });

  // 1. openSaveLibraryEntryRuntime: stale after loadDeps, missing payload cleanup, post-apply, post-refresh, and catch
  await openSaveLibraryEntryRuntime({
    entry: ARSENAL_ENTRY,
    loadDeps: async () => baseDeps(),
    applyDecodedSave: async () => {
      appliedCount += 1;
    },
    setShowSaveLibrary: () => {
      drawerChanges += 1;
    },
    refreshLibrary: async () => [],
    showGlobalToast: (msg) => toasts.push(msg),
    isStale: () => true,
  });

  let staleNow = false;
  await openSaveLibraryEntryRuntime({
    entry: ARSENAL_ENTRY,
    loadDeps: async () =>
      baseDeps({
        loadCachedSaveByKey: async () => null,
        deleteSaveLibraryEntry: async () => {
          staleNow = true;
          return true;
        },
      }),
    applyDecodedSave: async () => {
      appliedCount += 1;
    },
    setShowSaveLibrary: () => {
      drawerChanges += 1;
    },
    refreshLibrary: async () => [],
    showGlobalToast: (msg) => toasts.push(msg),
    isStale: () => staleNow,
  });

  staleNow = false;
  await openSaveLibraryEntryRuntime({
    entry: ARSENAL_ENTRY,
    loadDeps: async () => baseDeps(),
    applyDecodedSave: async () => {
      staleNow = true;
    },
    setShowSaveLibrary: () => {
      drawerChanges += 1;
    },
    refreshLibrary: async () => [],
    showGlobalToast: (msg) => toasts.push(msg),
    isStale: () => false,
    isPostApplyStale: () => staleNow,
  });

  staleNow = false;
  await openSaveLibraryEntryRuntime({
    entry: ARSENAL_ENTRY,
    loadDeps: async () => baseDeps(),
    applyDecodedSave: async () => {},
    setShowSaveLibrary: () => {},
    refreshLibrary: async () => {
      staleNow = true;
      return [];
    },
    showGlobalToast: (msg) => toasts.push(msg),
    isStale: () => false,
    isPostApplyStale: () => staleNow,
  });

  await openSaveLibraryEntryRuntime({
    entry: ARSENAL_ENTRY,
    loadDeps: async () => {
      throw new Error('boom');
    },
    applyDecodedSave: async () => {},
    setShowSaveLibrary: () => {},
    refreshLibrary: async () => [],
    showGlobalToast: (msg) => toasts.push(msg),
    isPostApplyStale: () => true,
  });

  // 2. deleteSaveLibraryEntryRuntime: stale across loadDeps, delete, false-delete refresh, list, fallback switch, clearPersistedFmState, and catch
  const deleteBase = (
    deps: SaveLibraryRuntimeDeps,
    overrides: Partial<Parameters<typeof deleteSaveLibraryEntryRuntime>[0]>,
  ) =>
    deleteSaveLibraryEntryRuntime({
      entry: ARSENAL_ENTRY,
      wasActive: true,
      loadDeps: async () => deps,
      setEntries: () => {
        entriesUpdates += 1;
      },
      setActiveKey: () => {},
      applyDecodedSave: async () => {
        appliedCount += 1;
      },
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {
        workspaceResets += 1;
      },
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg) => toasts.push(msg),
      ...overrides,
    });

  await deleteBase(baseDeps(), { isStale: () => true });

  staleNow = false;
  await deleteBase(
    baseDeps({
      deleteSaveLibraryEntry: async () => {
        staleNow = true;
        return true;
      },
    }),
    { isStale: () => staleNow },
  );

  staleNow = false;
  await deleteBase(
    baseDeps({
      deleteSaveLibraryEntry: async () => false,
      listSaveLibraryEntries: async () => {
        staleNow = true;
        return [];
      },
    }),
    { isStale: () => staleNow },
  );

  staleNow = false;
  await deleteBase(
    baseDeps({
      listSaveLibraryEntries: async () => {
        staleNow = true;
        return [WREXHAM_ENTRY];
      },
    }),
    { isStale: () => staleNow },
  );

  staleNow = false;
  await deleteBase(
    baseDeps({
      loadCachedSaveByKey: async () => {
        staleNow = true;
        return { meta: { clubName: 'Wrexham AFC' }, players: [] };
      },
    }),
    { isStale: () => staleNow },
  );

  staleNow = false;
  await deleteBase(
    baseDeps({
      loadCachedSaveByKey: async () => null,
      deleteSaveLibraryEntry: async (key) => {
        if (key === WREXHAM_ENTRY.cacheKey) staleNow = true;
        return true;
      },
    }),
    { isStale: () => staleNow },
  );

  staleNow = false;
  await deleteBase(baseDeps(), {
    applyDecodedSave: async () => {
      staleNow = true;
    },
    isStale: () => false,
    isPostApplyStale: () => staleNow,
  });

  staleNow = false;
  let listCalls = 0;
  await deleteBase(
    baseDeps({
      listSaveLibraryEntries: async () => {
        listCalls += 1;
        if (listCalls >= 2) staleNow = true;
        return [WREXHAM_ENTRY];
      },
    }),
    {
      applyDecodedSave: async () => {},
      isStale: () => false,
      isPostApplyStale: () => staleNow,
    },
  );

  staleNow = false;
  await deleteBase(baseDeps(), {
    applyDecodedSave: async () => {
      staleNow = true;
      throw new Error('switch fail');
    },
    isStale: () => staleNow,
  });

  staleNow = false;
  await deleteBase(
    baseDeps({
      listSaveLibraryEntries: async () => [],
      clearPersistedFmState: async () => {
        staleNow = true;
      },
    }),
    { isStale: () => staleNow },
  );

  await deleteBase(baseDeps(), {
    loadDeps: async () => {
      throw new Error('delete boom');
    },
    isPostApplyStale: () => true,
  });

  assert.equal(appliedCount, 0);
  assert.equal(drawerChanges, 0);
  assert.equal(workspaceResets, 0);
  assert.deepEqual(toasts, []);
  assert.ok(entriesUpdates >= 1);
});

test('R755: deleting last active save still emits save_library_deleted telemetry and toast when resetWorkspaceForClear clears entries and bumps importEpoch', async () => {
  const harness = createComponentTestHarness();
  const capturedEvents: Array<{ name: string; props?: Record<string, unknown> }> = [];
  const toasts: Array<{ msg: string; tone?: string }> = [];
  let importEpoch = 1;
  let resetWorkspaceCalls = 0;
  let resetTransientCalls = 0;

  try {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);
    await initTelemetry(
      {
        posthogKey: 'phc_r755_delete_key',
        sentryDsn: 'https://public@o1.ingest.sentry.io/1',
      },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (eventName: string, props?: Record<string, unknown>) => {
            capturedEvents.push({ name: eventName, props });
          },
        }),
        loadSentry: async () => ({
          init: () => {},
          captureException: () => {},
        }),
      },
    );

    let libraryEntries: SaveLibraryEntry[] = [ARSENAL_ENTRY];
    let hookRef!: ReturnType<typeof mountUseSaveLibrary>;

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => [...libraryEntries],
      loadCachedSaveByKey: async () => null,
      deleteSaveLibraryEntry: async (key) => {
        libraryEntries = libraryEntries.filter((e) => e.cacheKey !== key);
        return true;
      },
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {},
    };

    hookRef = mountUseSaveLibrary({
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      setShowSaveLibrary: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      getImportEpoch: () => importEpoch,
      resetWorkspaceForClear: () => {
        resetWorkspaceCalls += 1;
        // Mirrors CommandHubApp.resetWorkspaceForClear: clears library entries AND bumps importEpoch
        hookRef.current.clearEntries();
        importEpoch += 1;
      },
      resetTransientWorkspaceState: () => {
        resetTransientCalls += 1;
      },
      showGlobalToast: (msg, tone) => {
        toasts.push({ msg, tone });
      },
      loadDeps: async () => deps,
    });

    await act(async () => {
      await hookRef.current.refreshLibrary();
    });
    assert.equal(hookRef.current.activeKey, 'save-arsenal');

    await act(async () => {
      await hookRef.current.deleteEntry(ARSENAL_ENTRY);
    });

    assert.equal(resetWorkspaceCalls, 1);
    assert.equal(resetTransientCalls, 1);
    assert.deepEqual(hookRef.current.entries, []);
    assert.equal(hookRef.current.busyKey, null);
    assert.ok(
      capturedEvents.some((ev) => ev.name === 'save_library_deleted'),
      'Expected save_library_deleted telemetry event after last active save deletion',
    );
    assert.match(toasts.at(-1)?.msg ?? '', /Removed Arsenal FC — workspace ready for a new save/i);
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  }
});

test('R755: loadEntries guards against clearEntries, deleteEntry, overlapping loads, and preserves openEntry refresh telemetry', async () => {
  const harness = createComponentTestHarness();
  const capturedEvents: Array<{ name: string; props?: Record<string, unknown> }> = [];
  const toasts: Array<{ msg: string; tone?: string }> = [];

  try {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);
    await initTelemetry(
      {
        posthogKey: 'phc_r755_staleness_key',
        sentryDsn: 'https://public@o1.ingest.sentry.io/1',
      },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (eventName: string, props?: Record<string, unknown>) => {
            capturedEvents.push({ name: eventName, props });
          },
        }),
        loadSentry: async () => ({
          init: () => {},
          captureException: () => {},
        }),
      },
    );

    const listResolvers: Array<(entries: SaveLibraryEntry[]) => void> = [];
    const listRejectors: Array<(err: Error) => void> = [];
    let libraryEntries: SaveLibraryEntry[] = [ARSENAL_ENTRY, WREXHAM_ENTRY];

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: () =>
        new Promise<SaveLibraryEntry[]>((resolve, reject) => {
          listResolvers.push(resolve);
          listRejectors.push(reject);
        }),
      loadCachedSaveByKey: async (key) =>
        key === WREXHAM_ENTRY.cacheKey ? { meta: { clubName: 'Wrexham AFC' }, players: [] } : null,
      deleteSaveLibraryEntry: async (key) => {
        libraryEntries = libraryEntries.filter((e) => e.cacheKey !== key);
        return true;
      },
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {},
    };

    const hook = mountUseSaveLibrary({
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      setShowSaveLibrary: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => {
        toasts.push({ msg, tone });
      },
      loadDeps: async () => deps,
    });

    // 1. Slow loadEntries interrupted by clearEntries: stale read must not restore entries or emit save_library_opened
    let load1Promise!: Promise<SaveLibraryEntry[]>;
    await act(async () => {
      hook.current.openDrawer();
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(hook.current.loading, true);
    assert.equal(listResolvers.length, 1);

    await act(async () => {
      hook.current.clearEntries();
    });
    assert.equal(hook.current.loading, false);
    assert.deepEqual(hook.current.entries, []);

    await act(async () => {
      listResolvers[0]([ARSENAL_ENTRY, WREXHAM_ENTRY]);
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.deepEqual(hook.current.entries, []);
    assert.equal(hook.current.loading, false);
    assert.equal(capturedEvents.filter((ev) => ev.name === 'save_library_opened').length, 0);

    // 2. Overlapping loadEntries: out-of-order first read must not overwrite second read, and stale error skips error toast
    let secondPromise!: Promise<SaveLibraryEntry[]>;
    await act(async () => {
      load1Promise = hook.current.refreshLibrary();
      await new Promise((resolve) => setTimeout(resolve, 0));
      secondPromise = hook.current.refreshLibrary();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    assert.equal(listResolvers.length, 3);

    await act(async () => {
      listResolvers[2]([WREXHAM_ENTRY]);
      await secondPromise;
    });
    assert.deepEqual(hook.current.entries, [WREXHAM_ENTRY]);
    assert.equal(hook.current.loading, false);

    await act(async () => {
      listRejectors[1](new Error('stale read failed'));
      await load1Promise;
    });
    assert.deepEqual(hook.current.entries, [WREXHAM_ENTRY]);
    assert.equal(toasts.length, 0);

    // 3. Slow loadEntries interrupted by deleteEntry: stale read skips entries update, but finally still clears loading
    let staleLoadDuringDelete!: Promise<SaveLibraryEntry[]>;
    await act(async () => {
      staleLoadDuringDelete = hook.current.refreshLibrary();
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(hook.current.loading, true);
    const staleIdx = listResolvers.length - 1;

    let deletePromise!: Promise<void>;
    await act(async () => {
      deletePromise = hook.current.deleteEntry(WREXHAM_ENTRY);
      await Promise.resolve();
      await Promise.resolve();
    });
    const deleteListIdx = listResolvers.length - 1;
    await act(async () => {
      listResolvers[deleteListIdx]([ARSENAL_ENTRY]);
      await deletePromise;
    });
    assert.deepEqual(hook.current.entries, [ARSENAL_ENTRY]);

    await act(async () => {
      listResolvers[staleIdx]([ARSENAL_ENTRY, WREXHAM_ENTRY]);
      await staleLoadDuringDelete;
    });
    assert.deepEqual(hook.current.entries, [ARSENAL_ENTRY]);
    assert.equal(hook.current.loading, false);

    // 4. openEntry calls refreshLibrary() without incrementing actionSeqRef -> save_library_switched still fires
    let openPromise!: Promise<void>;
    await act(async () => {
      openPromise = hook.current.openEntry(WREXHAM_ENTRY);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const openRefreshIdx = listResolvers.length - 1;
    await act(async () => {
      listResolvers[openRefreshIdx]([WREXHAM_ENTRY]);
      await openPromise;
    });
    assert.ok(
      capturedEvents.some((ev) => ev.name === 'save_library_switched'),
      'Expected save_library_switched telemetry after openEntry refreshes library',
    );
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  }
});

test('R795: useSaveLibrary handles rejected runtime import, retries cleanly, and clears busyKey on open/delete failure', async () => {
  const harness = createComponentTestHarness();
  try {
    const toasts: Array<{ msg: string; tone?: string }> = [];
    let runtimeAttempts = 0;
    let shouldFailRuntime = true;
    let shouldFailList = false;

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => {
        if (shouldFailList) {
          throw new Error('IndexedDB unavailable');
        }
        return [ARSENAL_ENTRY, WREXHAM_ENTRY];
      },
      loadCachedSaveByKey: async () => null,
      deleteSaveLibraryEntry: async () => true,
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {},
    };

    const loadRuntime = async () => {
      runtimeAttempts += 1;
      if (shouldFailRuntime) {
        throw new Error('ChunkLoadError: saveLibraryRuntime failed');
      }
      return import('./saveLibraryRuntime');
    };

    const baseOpts: UseSaveLibraryOptions = {
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      setShowSaveLibrary: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => {
        toasts.push({ msg, tone });
      },
      loadDeps: async () => deps,
      loadRuntime,
    };

    const hook = mountUseSaveLibrary(baseOpts);

    // 1. Initial load fails when runtime chunk rejects -> sets loadError, stops loading, no unhandled rejection
    await act(async () => {
      await hook.current.refreshLibrary();
    });
    assert.equal(runtimeAttempts, 1);
    assert.equal(hook.current.loading, false);
    assert.equal(hook.current.entries.length, 0);
    assert.ok(hook.current.loadError, 'Expected loadError when saveLibraryRuntime import rejects');
    assert.equal(toasts[toasts.length - 1]?.tone, 'error');

    // 2. openEntry and deleteEntry fail cleanly when runtime chunk rejects -> busyKey cleared, error toast shown
    await act(async () => {
      await hook.current.openEntry(WREXHAM_ENTRY);
    });
    assert.equal(hook.current.busyKey, null);
    assert.match(toasts[toasts.length - 1]?.msg ?? '', /Could not open Wrexham AFC/i);

    await act(async () => {
      await hook.current.deleteEntry(WREXHAM_ENTRY);
    });
    assert.equal(hook.current.busyKey, null);
    assert.match(toasts[toasts.length - 1]?.msg ?? '', /Could not remove Wrexham AFC/i);

    // 3. Retry succeeds once runtime chunk recovers (createLazyModuleLoader evicted rejected promise)
    shouldFailRuntime = false;
    await act(async () => {
      await hook.current.refreshLibrary();
    });
    assert.equal(hook.current.loadError, null);
    assert.equal(hook.current.entries.length, 2);

    // 4. Subsequent IndexedDB failure during refresh preserves already-loaded entries and sets loadError
    shouldFailList = true;
    await act(async () => {
      await hook.current.refreshLibrary();
    });
    assert.equal(
      hook.current.entries.length,
      2,
      'Existing entries must remain visible on refresh failure',
    );
    assert.ok(hook.current.loadError, 'Expected loadError on IndexedDB read failure');
    assert.equal(toasts[toasts.length - 1]?.tone, 'error');
  } finally {
    harness.cleanup();
  }
});

test('R836: Save Library storage list errors emit save_library_load_failed without save_library_opened and all switch failures emit stage', async () => {
  const harness = createComponentTestHarness();
  try {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ tags?: Record<string, string> }> = [];

    await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_r836_save_library_test',
      },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (_err, ctx) => {
            capturedExceptions.push({ tags: ctx?.tags });
          },
        }),
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            capturedEvents.push({ event, properties });
          },
        }),
      },
    );

    const payloads = new Map<string, unknown>();
    const toasts: Array<{ msg: string; tone?: string }> = [];
    let shouldFailList = true;
    let shouldFailRuntime = false;

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => {
        if (shouldFailList) throw new Error('IDB list failed');
        return [ARSENAL_ENTRY, WREXHAM_ENTRY];
      },
      loadCachedSaveByKey: async (key) => payloads.get(key) ?? null,
      deleteSaveLibraryEntry: async () => true,
      assertValidDecodedFmSavePayload: (raw) => {
        if (!raw || typeof raw !== 'object' || 'invalid' in (raw as Record<string, unknown>)) {
          throw new Error('Corrupt cached payload');
        }
        return raw as DecodedFmSavePayload;
      },
      clearPersistedFmState: async () => {},
    };

    const baseOpts: UseSaveLibraryOptions = {
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      setShowSaveLibrary: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
      loadDeps: async () => deps,
      loadRuntime: async () => {
        if (shouldFailRuntime) throw new Error('ChunkLoadError: saveLibraryRuntime');
        return import('./saveLibraryRuntime');
      },
    };

    const hook = mountUseSaveLibrary(baseOpts);

    // 1. Opening drawer when storage listing fails emits save_library_load_failed and NEVER save_library_opened
    await act(async () => {
      hook.current.openDrawer();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    assert.equal(
      capturedEvents.filter((e) => e.event === 'save_library_opened').length,
      0,
      'Storage list error must not emit save_library_opened with entry_count: 0',
    );
    assert.equal(
      capturedEvents.filter((e) => e.event === 'save_library_load_failed').length,
      1,
      'Storage list error must emit save_library_load_failed',
    );

    // 2. Switch failure: missing_cached_payload
    shouldFailList = false;
    const { openSaveLibraryEntryRuntime } = await import('./saveLibraryRuntime');
    await openSaveLibraryEntryRuntime({
      entry: WREXHAM_ENTRY,
      loadDeps: async () => deps,
      applyDecodedSave: async () => {},
      setShowSaveLibrary: () => {},
      refreshLibrary: async () => [ARSENAL_ENTRY],
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });

    // 3. Switch failure: hydrate_cached_save
    payloads.set('save-arsenal', { invalid: true });
    await openSaveLibraryEntryRuntime({
      entry: ARSENAL_ENTRY,
      loadDeps: async () => deps,
      applyDecodedSave: async () => {},
      setShowSaveLibrary: () => {},
      refreshLibrary: async () => [ARSENAL_ENTRY],
      showGlobalToast: (msg, tone) => toasts.push({ msg, tone }),
    });

    // 4. Switch failure: load_runtime (fresh hook so lazy runtime loader rejects)
    shouldFailRuntime = true;
    const failingRuntimeHook = mountUseSaveLibrary(baseOpts);
    await act(async () => {
      await failingRuntimeHook.current.openEntry(WREXHAM_ENTRY);
    });

    const switchFailureStages = capturedEvents
      .filter((e) => e.event === 'save_library_switch_failed')
      .map((e) => e.properties?.stage);
    assert.deepEqual(switchFailureStages, [
      'missing_cached_payload',
      'hydrate_cached_save',
      'load_runtime',
    ]);
    assert.ok(
      capturedExceptions.some(
        (ex) => ex.tags?.scope === 'save_library.switch' && ex.tags?.stage === 'load_runtime',
      ),
    );
  } finally {
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    harness.cleanup();
  }
});

test('useSaveLibrary reacts to remote saveLibrary cross-tab updates, clears on clear action, and suppresses reactions in Demo Mode', async () => {
  const harness = createComponentTestHarness();
  const prevBroadcastChannel = (window as unknown as { BroadcastChannel?: unknown })
    .BroadcastChannel;
  const channels = new Set<MockBc>();
  class MockBc {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor(public readonly name: string) {
      channels.add(this);
    }
    postMessage(_msg: unknown) {}
    close() {
      channels.delete(this);
    }
  }
  (window as unknown as { BroadcastChannel: unknown }).BroadcastChannel = MockBc;
  resetCrossTabSyncForTests('tab-save-lib-hook');

  const deliverRemote = (action?: 'clear') => {
    const msg = {
      storeId: 'saveLibrary',
      revision: action === 'clear' ? 0 : 1,
      sourceTabId: 'tab-remote-peer',
      syncedAt: new Date().toISOString(),
      ...(action ? { action } : {}),
    };
    for (const ch of [...channels]) {
      ch.onmessage?.({ data: msg } as MessageEvent);
    }
  };

  try {
    let libraryEntries: SaveLibraryEntry[] = [ARSENAL_ENTRY];
    let listCalls = 0;

    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => {
        listCalls += 1;
        return [...libraryEntries];
      },
      loadCachedSaveByKey: async () => null,
      deleteSaveLibraryEntry: async () => true,
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {},
    };

    const makeOpts = (isDemoMode: boolean): UseSaveLibraryOptions => ({
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode,
      setShowSaveLibrary: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: () => {},
      loadDeps: async () => deps,
    });

    const hook = mountUseSaveLibrary(makeOpts(false));

    // Allow lazy crossTabSync import to attach its subscription
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 10));
    });

    // 1. Before drawer is opened, remote update increments syncRevision without eagerly loading entries
    assert.equal(hook.current.syncRevision, 0);
    await act(async () => {
      deliverRemote();
      await Promise.resolve();
    });
    assert.equal(hook.current.syncRevision, 1);
    assert.equal(listCalls, 0, 'Unopened tab must not eagerly load Save Library runtime');

    // 2. Open drawer to load entries, then remote update refreshes entries
    await act(async () => {
      hook.current.openDrawer();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(hook.current.entries.length, 1);
    assert.equal(listCalls, 1);

    libraryEntries = [ARSENAL_ENTRY, WREXHAM_ENTRY];
    await act(async () => {
      deliverRemote();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(hook.current.syncRevision, 2);
    assert.equal(hook.current.entries.length, 2);
    assert.equal(listCalls, 2);

    // 3. Remote clear action clears entries immediately and bumps syncRevision
    await act(async () => {
      deliverRemote('clear');
      await Promise.resolve();
    });
    assert.equal(hook.current.syncRevision, 3);
    assert.equal(hook.current.entries.length, 0);

    // 4. Demo Mode suppresses remote cross-tab reactions completely
    await act(async () => {
      hook.rerender(makeOpts(true));
      await Promise.resolve();
    });
    await act(async () => {
      deliverRemote();
      await Promise.resolve();
    });
    assert.equal(hook.current.syncRevision, 3, 'Demo Mode must suppress saveLibrary syncRevision');
    assert.equal(listCalls, 2);
  } finally {
    resetCrossTabSyncForTests();
    if (prevBroadcastChannel === undefined) {
      delete (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel;
    } else {
      (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel = prevBroadcastChannel;
    }
    harness.cleanup();
  }
});

test('R959: injectLazyModuleFault intercepts useSaveLibrary:saveLibraryRuntime and useSaveLibrary:crossTabSync and recovers on retry', async () => {
  const harness = createComponentTestHarness();
  const originalWarn = console.warn;
  console.warn = () => {};
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const deps: SaveLibraryRuntimeDeps = {
      listSaveLibraryEntries: async () => [ARSENAL_ENTRY],
      loadCachedSaveByKey: async () => null,
      deleteSaveLibraryEntry: async () => true,
      assertValidDecodedFmSavePayload: (raw) => raw as DecodedFmSavePayload,
      clearPersistedFmState: async () => {},
    };

    const opts: UseSaveLibraryOptions = {
      clubName: 'Arsenal FC',
      saveDate: '14 Mar 2027',
      isDemoMode: false,
      setShowSaveLibrary: () => {},
      applyDecodedSave: async () => {},
      pauseAutosave: () => {},
      cancelPendingRestore: () => {},
      resumeAutosave: () => {},
      syncKnownRevision: () => {},
      resetWorkspaceForClear: () => {},
      resetTransientWorkspaceState: () => {},
      showGlobalToast: () => {},
      loadDeps: async () => deps,
    };

    // 1. Cross-tab sync fault on mount is caught silently without unhandled rejections
    injectLazyModuleFault({
      kind: 'module',
      key: 'useSaveLibrary:crossTabSync',
      error: new Error('Simulated crossTabSync chunk failure'),
      times: 1,
    });

    const hook = mountUseSaveLibrary(opts);
    await act(async () => {
      await harness.flushMicrotasks(6);
    });
    assert.deepEqual(unhandled, []);

    // 2. saveLibraryRuntime fault surfaces loadError and recovers cleanly on retry
    injectLazyModuleFault({
      kind: 'module',
      key: 'useSaveLibrary:saveLibraryRuntime',
      error: new Error('Simulated saveLibraryRuntime chunk failure'),
      times: 1,
    });

    await act(async () => {
      await hook.current.refreshLibrary();
    });
    assert.match(hook.current.loadError ?? '', /Could not load your Save Library right now/i);
    assert.equal(hook.current.entries.length, 0);

    // Retry after 1-shot fault expires succeeds cleanly
    await act(async () => {
      await hook.current.refreshLibrary();
    });
    assert.equal(hook.current.loadError, null);
    assert.equal(hook.current.entries.length, 1);
    assert.equal(hook.current.entries[0]?.clubName, 'Arsenal FC');
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    resetLazyModuleFaults();
    console.warn = originalWarn;
    harness.cleanup();
  }
});
