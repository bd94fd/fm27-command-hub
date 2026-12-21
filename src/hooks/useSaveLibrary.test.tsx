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
    matchActiveSaveLibraryKey(entries, 'save-wrexham', 'Arsenal FC', '14 Mar 2027'),
    'save-wrexham',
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
      [{ event: 'save_library_opened', properties: { entry_count: 2 } }],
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
