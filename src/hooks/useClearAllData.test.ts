import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { clearAllBrowserStorage, runClearAllData } from './clearAllDataRuntime.ts';
import { useClearAllData } from './useClearAllData.ts';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
} from '../test/domTestHarness.ts';
import { COMPANION_STORE_REGISTRY } from '../services/companionStores.ts';
import { CROSS_TAB_IDB_BEACON_KEYS } from '../services/crossTabSync.ts';
import {
  clearCoreLocalStorageFallback,
  clearPersistedFmState,
  clearPersistedFmStateFromIndexedDb,
  FM27_STORAGE_KEY,
  FM27_TRACKED_TARGETS_KEY,
} from '../services/fmStorage.ts';
import { clearAllChatHistory } from '../services/chatStorage.ts';
import { clearAllSaveCache } from '../services/saveCache.ts';
import {
  FM27_DICTIONARY_STORAGE_KEY,
  createSeedFm27BinaryDictionary,
  loadFm27BinaryDictionary,
  upsertRoleDictionaryMapping,
} from '../utils/fm27BinaryDictionary.ts';
import {
  clearAllTacticRoleOverrides,
  clearTacticRoleOverrides,
  saveTacticRoleOverride,
} from '../utils/fm27TacticRoleInference.ts';
import { COLUMN_PREFS_STORAGE_KEY, savePersistedSquadColumns } from '../utils/squadViewHelpers.ts';
import {
  RECENT_VIEWS_KEY,
  VIEW_PREFS_KEY,
  writeRecentViews,
  writeViewPreference,
} from '../utils/viewPreferences.ts';
import { FM27_BUILD_MEMORY_STORAGE_KEY, saveFm27BuildMemory } from '../utils/fm27BuildMemory.ts';
import { DECODE_TARGET_STORAGE_KEY } from '../utils/decodeTarget.ts';
import {
  FM27_FIRST_TASKS_DISMISSED_KEY,
  persistFirstTasksDismissed,
} from '../utils/onboardingCopy.ts';
import { RETURN_SIGNAL_STORAGE_KEY, SESSION_STARTED_STORAGE_KEY } from '../utils/returnSignals.ts';
import {
  __resetFeedbackBusForTests,
  subscribeFeedback,
  type FeedbackMessage,
} from '../utils/feedbackBus.ts';

test('runClearAllData wipes all stores, notifies success, and resumes autosave', async () => {
  const events: string[] = [];
  const toasts: string[] = [];

  const ok = await runClearAllData(
    {
      pauseAutosave: () => events.push('pause'),
      cancelPendingRestore: () => events.push('cancelRestore'),
      resumeAutosave: () => events.push('resume'),
      onCleared: () => events.push('cleared'),
      onResetNonce: () => events.push('resetNonce'),
      showToast: (msg) => toasts.push(msg),
    },
    {
      clearPersisted: async () => {
        events.push('clearPersisted');
      },
      loadClearModules: async () => [
        { clearProgressionArchive: () => events.push('clearProgression') },
        {
          clearAllSaveCache: async () => {
            events.push('clearSaveCache');
          },
        },
        { clearAllChatHistory: () => events.push('clearChat') },
      ],
      scheduleResume: (fn) => fn(),
    },
  );

  assert.equal(ok, true);
  assert.deepEqual(events, [
    'pause',
    'cancelRestore',
    'clearPersisted',
    'clearProgression',
    'clearChat',
    'clearSaveCache',
    'clearPersisted',
    'cleared',
    'resetNonce',
    'resume',
  ]);
  assert.deepEqual(toasts, ['All saved data and cached snapshots cleared.']);
});

test('runClearAllData always resumes autosave and emits an error toast when clearing fails', async () => {
  __resetFeedbackBusForTests();
  const feedbackEvents: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => feedbackEvents.push(m));
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    let paused = false;
    let resumed = false;
    let cleared = false;
    let toastShown = false;

    const ok = await runClearAllData(
      {
        pauseAutosave: () => {
          paused = true;
        },
        cancelPendingRestore: () => {},
        resumeAutosave: () => {
          resumed = true;
        },
        onCleared: () => {
          cleared = true;
        },
        onResetNonce: () => {},
        showToast: () => {
          toastShown = true;
        },
      },
      {
        clearPersisted: async () => {
          throw new Error('IndexedDB transaction aborted');
        },
        scheduleResume: (fn) => fn(),
      },
    );

    assert.equal(ok, false);
    assert.equal(paused, true);
    assert.equal(resumed, true, 'resumeAutosave must always run in finally');
    assert.equal(cleared, false);
    assert.equal(toastShown, false);
    assert.equal(feedbackEvents.length, 1);
    assert.equal(feedbackEvents[0]?.tone, 'error');
    assert.match(feedbackEvents[0]?.text ?? '', /Could not clear saved data/i);
  } finally {
    console.warn = originalWarn;
    off();
  }
});

test('runClearAllData resumes autosave when dynamic module or saveCache wipe rejects', async () => {
  const errors: string[] = [];
  let resumed = false;
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    const ok = await runClearAllData(
      {
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {
          resumed = true;
        },
        onCleared: () => {},
        onResetNonce: () => {},
        showToast: () => {},
      },
      {
        clearPersisted: async () => {},
        loadClearModules: async () => [
          { clearProgressionArchive: () => {} },
          {
            clearAllSaveCache: async () => {
              throw new Error('Cache wipe failed');
            },
          },
          { clearAllChatHistory: () => {} },
        ],
        notifyError: (msg) => errors.push(msg),
        scheduleResume: (fn) => fn(),
      },
    );

    assert.equal(ok, false);
    assert.equal(resumed, true);
    assert.equal(errors.length, 1);
    assert.match(errors[0] ?? '', /Could not clear saved data/i);
  } finally {
    console.warn = originalWarn;
  }
});

test('runClearAllData wipes all canonical campaign, companion, override, and device-local view/build keys while preserving global device preferences', async () => {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };

  const tabStore = new Map<string, string>();
  const mockSessionStorage = {
    getItem: (key: string) => tabStore.get(key) ?? null,
    setItem: (key: string, value: string) => {
      tabStore.set(key, String(value));
    },
    removeItem: (key: string) => {
      tabStore.delete(key);
    },
    key: (index: number) => Array.from(tabStore.keys())[index] ?? null,
    get length() {
      return tabStore.size;
    },
  };

  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockLocalStorage, sessionStorage: mockSessionStorage },
    configurable: true,
    writable: true,
  });

  try {
    // 1. Seed all 3 core fmStorage keys
    const coreKeys = [
      FM27_STORAGE_KEY,
      'fm27_command_hub_prev_snapshot_v1',
      FM27_TRACKED_TARGETS_KEY,
    ];
    for (const key of coreKeys) {
      mockLocalStorage.setItem(key, JSON.stringify({ seeded: key }));
    }

    // 2. Seed all 14 companion stores from COMPANION_STORE_REGISTRY
    for (const entry of COMPANION_STORE_REGISTRY) {
      mockLocalStorage.setItem(entry.storageKey, JSON.stringify({ seeded: entry.id }));
    }

    // 3. Seed tactic role overrides, squad custom columns, and custom binary dictionary entry
    saveTacticRoleOverride({
      tacticKey: 'high_press#0',
      slotIndex: 9,
      phase: 'ip',
      roleName: 'Shadow Striker',
      positionCode: 'AMC',
      binaryFingerprint: 'fp-custom-9',
    });
    savePersistedSquadColumns({ overview: ['pos', 'age', 'rating'] }, mockLocalStorage);
    const dict = loadFm27BinaryDictionary();
    upsertRoleDictionaryMapping(dict, {
      positionCode: 'ST',
      phase: 'ip',
      roleBits: 'custom-role-bits-999',
      roleName: 'Channel Forward',
      provenance: 'user_confirmed',
    });
    assert.ok(mockLocalStorage.getItem('fm27_tactic_role_overrides_v1'));
    assert.ok(mockLocalStorage.getItem(COLUMN_PREFS_STORAGE_KEY));
    assert.ok(
      mockLocalStorage.getItem(FM27_DICTIONARY_STORAGE_KEY)?.includes('custom-role-bits-999'),
    );

    // 4. Seed the 3 device-local view/build keys (must be wiped on Clear All Data)
    writeViewPreference(mockLocalStorage, 'squadView', 'analytics');
    writeRecentViews(mockLocalStorage, [{ href: '?tab=tactics', label: 'Tactics', visitedAt: 1 }]);
    saveFm27BuildMemory(
      {
        schema: 'fm27-build-memory/v1',
        profiles: {},
      },
      mockLocalStorage,
    );
    assert.ok(mockLocalStorage.getItem(VIEW_PREFS_KEY));
    assert.ok(mockLocalStorage.getItem(RECENT_VIEWS_KEY));
    assert.ok(mockLocalStorage.getItem(FM27_BUILD_MEMORY_STORAGE_KEY));

    // 4b. Seed coarse return-signal, tab analytics sessionStorage, onboarding dismissal, and decode target keys (must be wiped)
    mockLocalStorage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-01|2026-12-10|3');
    mockSessionStorage.setItem(SESSION_STARTED_STORAGE_KEY, '1');
    mockSessionStorage.setItem('ph_phc_clear_test_posthog', '{"distinct_id":"anon-1"}');
    mockSessionStorage.setItem('__ph_opt_in_out_phc_clear_test', '1');
    mockSessionStorage.setItem('unrelated_tab_key', 'keep');
    persistFirstTasksDismissed(mockLocalStorage);
    mockLocalStorage.setItem(DECODE_TARGET_STORAGE_KEY, 'server');
    assert.ok(mockLocalStorage.getItem(RETURN_SIGNAL_STORAGE_KEY));
    assert.equal(mockLocalStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), '1');
    assert.equal(mockLocalStorage.getItem(DECODE_TARGET_STORAGE_KEY), 'server');

    // 5. Seed the 4 global device preference keys (must survive reset)
    const globalPrefs: Record<string, string> = {
      fm27_usage_signals_v1: '{"sessions":4}',
      fm27_developer_diagnostics_v1: 'true',
      fm27_pwa_install_dismissed_v1: '1',
      fm27_hub_access_token_v1: 'local-token-xyz',
    };
    for (const [key, value] of Object.entries(globalPrefs)) {
      mockLocalStorage.setItem(key, value);
    }

    const events: string[] = [];
    const toasts: string[] = [];

    const ok = await runClearAllData(
      {
        pauseAutosave: () => events.push('pause'),
        cancelPendingRestore: () => events.push('cancelRestore'),
        resumeAutosave: () => events.push('resume'),
        onCleared: () => events.push('cleared'),
        onResetNonce: () => events.push('resetNonce'),
        showToast: (msg) => toasts.push(msg),
      },
      {
        scheduleResume: (fn) => fn(),
      },
    );

    assert.equal(ok, true);
    assert.deepEqual(events, ['pause', 'cancelRestore', 'cleared', 'resetNonce', 'resume']);
    assert.deepEqual(toasts, ['All saved data and cached snapshots cleared.']);

    // All 3 core keys removed
    for (const key of coreKeys) {
      assert.equal(mockLocalStorage.getItem(key), null, `Expected core key ${key} to be cleared`);
    }

    // All companion store keys removed (including binary dictionary, tactic overrides & squad custom columns)
    for (const entry of COMPANION_STORE_REGISTRY) {
      assert.equal(
        mockLocalStorage.getItem(entry.storageKey),
        null,
        `Expected companion key ${entry.storageKey} to be cleared`,
      );
    }

    // Device-local view preferences, recent views, build memory, return signals, onboarding dismissal, and decode target removed
    assert.equal(mockLocalStorage.getItem(VIEW_PREFS_KEY), null);
    assert.equal(mockLocalStorage.getItem(RECENT_VIEWS_KEY), null);
    assert.equal(mockLocalStorage.getItem(FM27_BUILD_MEMORY_STORAGE_KEY), null);
    assert.equal(mockLocalStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    assert.equal(mockSessionStorage.getItem(SESSION_STARTED_STORAGE_KEY), null);
    assert.equal(mockSessionStorage.getItem('ph_phc_clear_test_posthog'), null);
    assert.equal(mockSessionStorage.getItem('__ph_opt_in_out_phc_clear_test'), null);
    assert.equal(mockSessionStorage.getItem('unrelated_tab_key'), 'keep');
    assert.equal(mockLocalStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), null);
    assert.equal(mockLocalStorage.getItem(DECODE_TARGET_STORAGE_KEY), null);

    // Binary dictionary key is deleted without rewriting; loadFm27BinaryDictionary falls back to seed
    assert.equal(mockLocalStorage.getItem(FM27_DICTIONARY_STORAGE_KEY), null);
    const resetDict = loadFm27BinaryDictionary();
    const seedDict = createSeedFm27BinaryDictionary();
    assert.equal(
      Object.keys(resetDict.roleMappings).length,
      Object.keys(seedDict.roleMappings).length,
    );
    assert.equal(
      Object.values(resetDict.roleMappings).some(
        (entry) => entry.roleBits === 'custom-role-bits-999',
      ),
      false,
    );

    // All 4 global device preference keys survived untouched
    for (const [key, expectedValue] of Object.entries(globalPrefs)) {
      assert.equal(
        mockLocalStorage.getItem(key),
        expectedValue,
        `Expected global preference ${key} to survive reset`,
      );
    }
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: previousWindow,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('runClearAllData resumes autosave and reports an error when companion/override module loading rejects', async () => {
  const errors: string[] = [];
  let resumed = false;
  const originalWarn = console.warn;
  console.warn = () => {};

  try {
    const ok = await runClearAllData(
      {
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {
          resumed = true;
        },
        onCleared: () => {},
        onResetNonce: () => {},
        showToast: () => {},
      },
      {
        clearPersisted: async () => {},
        clearProgression: () => {},
        clearChatHistory: () => {},
        clearSaveCache: async () => {},
        loadCompanionAndOverrideModules: async () => {
          throw new Error('Chunk load error');
        },
        notifyError: (msg) => errors.push(msg),
        scheduleResume: (fn) => fn(),
      },
    );

    assert.equal(ok, false);
    assert.equal(resumed, true);
    assert.equal(errors.length, 1);
    assert.match(errors[0] ?? '', /Could not clear saved data/i);
  } finally {
    console.warn = originalWarn;
  }
});

test('R485: runClearAllData performs no localStorage.setItem writes and emits no quota warning when storage is full or read-only', async () => {
  __resetFeedbackBusForTests();
  const feedbackEvents: FeedbackMessage[] = [];
  const off = subscribeFeedback((m) => feedbackEvents.push(m));

  const store = new Map<string, string>([
    [FM27_DICTIONARY_STORAGE_KEY, JSON.stringify(createSeedFm27BinaryDictionary())],
    [FM27_FIRST_TASKS_DISMISSED_KEY, '1'],
    [DECODE_TARGET_STORAGE_KEY, 'server'],
  ]);
  let setItemCalls = 0;
  const readOnlyFullStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: () => {
      setItemCalls += 1;
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };

  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: readOnlyFullStorage },
    configurable: true,
    writable: true,
  });

  try {
    const ok = await runClearAllData(
      {
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onCleared: () => {},
        onResetNonce: () => {},
        showToast: () => {},
      },
      {
        scheduleResume: (fn) => fn(),
      },
    );

    assert.equal(ok, true);
    assert.equal(setItemCalls, 0, 'clearAllBrowserStorage must not write to localStorage');
    assert.equal(
      feedbackEvents.length,
      0,
      'no quota warning toast should be emitted during a wipe',
    );
    assert.equal(readOnlyFullStorage.getItem(FM27_DICTIONARY_STORAGE_KEY), null);
    assert.equal(readOnlyFullStorage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY), null);
    assert.equal(readOnlyFullStorage.getItem(DECODE_TARGET_STORAGE_KEY), null);
  } finally {
    off();
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: previousWindow,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('R575: useClearAllData catches offline clearAllDataRuntime import failure without unhandled rejection and runs zero-import core fallback cleanup', async () => {
  const harness = createComponentTestHarness();
  try {
    harness.window.localStorage.setItem(FM27_STORAGE_KEY, '{"seeded":true}');
    harness.window.localStorage.setItem(FM27_TRACKED_TARGETS_KEY, '[{"name":"Player"}]');
    harness.window.localStorage.setItem(CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory, '{"ts":1}');

    const events: string[] = [];
    const toasts: Array<{ message: string; tone?: string }> = [];

    function Fixture() {
      const clear = useClearAllData({
        pauseAutosave: () => events.push('pause'),
        cancelPendingRestore: () => events.push('cancelRestore'),
        resumeAutosave: () => events.push('resume'),
        onCleared: () => events.push('cleared'),
        onResetNonce: () => events.push('resetNonce'),
        showToast: (message, tone) => toasts.push({ message, tone }),
        loadClearRuntime: async () => {
          throw new Error('Failed to fetch dynamically imported module offline');
        },
      });
      return React.createElement(
        'button',
        {
          type: 'button',
          'data-clearing': String(clear.isClearing),
          onClick: () => {
            void clear.requestClear();
          },
        },
        clear.confirmResetPending ? 'Confirm Clear' : 'Clear All',
      );
    }

    render(React.createElement(Fixture));
    fireEvent.click(screen.getByRole('button', { name: 'Clear All' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Clear' }));

    await waitFor(() => {
      assert.equal(toasts.length, 1);
      assert.equal(screen.getByRole('button').getAttribute('data-clearing'), 'false');
      assert.ok(events.includes('resume'));
    });

    assert.deepEqual(events, ['pause', 'cancelRestore', 'cleared', 'resetNonce', 'resume']);
    assert.equal(toasts[0]?.tone, 'error');
    assert.match(toasts[0]?.message ?? '', /Could not clear saved data/i);
    assert.equal(harness.window.localStorage.getItem(FM27_STORAGE_KEY), null);
    assert.equal(harness.window.localStorage.getItem(FM27_TRACKED_TARGETS_KEY), null);
    assert.equal(
      harness.window.localStorage.getItem(CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory),
      null,
    );
  } finally {
    harness.cleanup();
  }
});

test('R575: clearAllBrowserStorage isolates single-module import failures and still runs all remaining modules, local clears, beacon removals, and trailing clearPersisted', async () => {
  const store = new Map<string, string>([
    [FM27_STORAGE_KEY, '{"seeded":true}'],
    [RETURN_SIGNAL_STORAGE_KEY, '2026-12-01|2026-12-10|3'],
    [FM27_FIRST_TASKS_DISMISSED_KEY, '1'],
    [DECODE_TARGET_STORAGE_KEY, 'server'],
    [VIEW_PREFS_KEY, '{"squadView":"analytics"}'],
    [FM27_BUILD_MEMORY_STORAGE_KEY, '{"schema":"fm27-build-memory/v1","profiles":{}}'],
    [CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory, '{"action":"clear"}'],
    [CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters, '{"action":"clear"}'],
  ]);
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
  };
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockLocalStorage },
    configurable: true,
    writable: true,
  });

  let clearPersistedCalls = 0;
  try {
    await assert.rejects(
      () =>
        clearAllBrowserStorage({
          clearPersisted: async () => {
            clearPersistedCalls += 1;
          },
          loadModule: (index, fallback) => {
            if (index === 2 || index === 3) {
              return Promise.reject(new Error(`Offline chunk failure for module ${index}`));
            }
            return fallback();
          },
        }),
      /Offline chunk failure for module 2/,
    );

    assert.equal(clearPersistedCalls, 2, 'initial and trailing clearPersisted must both execute');
    assert.equal(store.has(RETURN_SIGNAL_STORAGE_KEY), false);
    assert.equal(store.has(FM27_FIRST_TASKS_DISMISSED_KEY), false);
    assert.equal(store.has(DECODE_TARGET_STORAGE_KEY), false);
    assert.equal(store.has(VIEW_PREFS_KEY), false);
    assert.equal(store.has(FM27_BUILD_MEMORY_STORAGE_KEY), false);
    assert.equal(store.has(CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory), false);
    assert.equal(store.has(CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters), false);
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: previousWindow,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('R575: runClearAllData removes CROSS_TAB_IDB_BEACON_KEYS when BroadcastChannel is unavailable and window.addEventListener is defined', async () => {
  const store = new Map<string, string>();
  const setKeys: string[] = [];
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      setKeys.push(key);
      store.set(key, String(value));
    },
    removeItem: (key: string) => void store.delete(key),
  };

  // Minimal fake IndexedDB so clearAllSaveCache() succeeds and publishes clear beacons
  const fakeDb = {
    objectStoreNames: {
      contains: () => true,
    },
    transaction: () => {
      const tx: {
        objectStore: () => { clear: () => void; delete: () => void };
        oncomplete: (() => void) | null;
        onerror: (() => void) | null;
        onabort: (() => void) | null;
      } = {
        objectStore: () => ({ clear: () => {}, delete: () => {} }),
        oncomplete: null,
        onerror: null,
        onabort: null,
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
    close: () => {},
  };
  const fakeIdb = {
    open: () => {
      const req: {
        result: typeof fakeDb;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onupgradeneeded: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: fakeDb,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        onblocked: null,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };

  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalBroadcastChannel = Object.getOwnPropertyDescriptor(globalThis, 'BroadcastChannel');
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: mockLocalStorage,
      indexedDB: fakeIdb,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });

  try {
    const ok = await runClearAllData(
      {
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onCleared: () => {},
        onResetNonce: () => {},
        showToast: () => {},
      },
      {
        scheduleResume: (fn) => fn(),
      },
    );

    assert.equal(ok, true);
    assert.ok(
      setKeys.includes(CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory),
      'expected clearAllSaveCache to publish fallback snapshotHistory beacon when BroadcastChannel is unavailable',
    );
    assert.ok(
      setKeys.includes(CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters),
      'expected clearAllSaveCache to publish fallback chronicleChapters beacon when BroadcastChannel is unavailable',
    );
    assert.equal(
      store.get(CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory) ?? null,
      null,
      'snapshotHistory beacon key must be removed after teardown',
    );
    assert.equal(
      store.get(CROSS_TAB_IDB_BEACON_KEYS.chronicleChapters) ?? null,
      null,
      'chronicleChapters beacon key must be removed after teardown',
    );
  } finally {
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
    if (originalBroadcastChannel) {
      Object.defineProperty(globalThis, 'BroadcastChannel', originalBroadcastChannel);
    } else {
      Reflect.deleteProperty(globalThis, 'BroadcastChannel');
    }
  }
});

test('R575: clearCoreLocalStorageFallback ignores throwing removeItem calls', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let attempts = 0;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {
          attempts += 1;
          throw new Error('Read-only storage');
        },
      },
    },
  });
  try {
    assert.doesNotThrow(() => clearCoreLocalStorageFallback());
    assert.ok(attempts >= 6);
  } finally {
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('R581: useClearAllData defers completion announcement until after runClearAllData resolves and announces failure when teardown returns false', async () => {
  const harness = createComponentTestHarness();
  try {
    let resolveRun!: (ok: boolean) => void;

    function DeferredFixture() {
      const clear = useClearAllData({
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onCleared: () => {},
        onResetNonce: () => {},
        showToast: () => {},
        loadClearRuntime: async () => ({
          runClearAllData: () =>
            new Promise<boolean>((resolve) => {
              resolveRun = resolve;
            }),
        }),
      });
      return React.createElement(
        'div',
        null,
        React.createElement(
          'button',
          {
            type: 'button',
            onClick: () => {
              void clear.requestClear();
            },
          },
          clear.confirmResetPending ? 'Confirm Clear' : 'Clear Saved Data',
        ),
        React.createElement('div', { role: 'status' }, clear.resetStatusMessage),
      );
    }

    const view = render(React.createElement(DeferredFixture));
    const status = screen.getByRole('status');

    // Step 1: Arm / open confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Clear Saved Data' }));
    assert.match(status.textContent ?? '', /Confirm clearing all saved data/i);

    // Step 2: Confirm while async teardown is still pending -> MUST NOT announce completion yet
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Clear' }));
    await waitFor(() => {
      assert.equal(typeof resolveRun, 'function');
    });
    assert.doesNotMatch(
      status.textContent ?? '',
      /All saved data cleared/i,
      'Must not announce completion before async teardown resolves',
    );

    // Step 3: Resolve teardown as success -> announces completion
    resolveRun(true);
    await waitFor(() => {
      assert.equal(status.textContent, 'All saved data cleared.');
    });

    // Step 4: Re-arm and resolve teardown as failure -> announces error instead of success
    fireEvent.click(screen.getByRole('button', { name: 'Clear Saved Data' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Clear' }));
    await waitFor(() => {
      assert.equal(typeof resolveRun, 'function');
    });
    resolveRun(false);
    await waitFor(() => {
      assert.equal(status.textContent, 'Could not clear saved data. Please try again.');
    });

    view.unmount();
  } finally {
    harness.cleanup();
  }
});

test('R723: useClearAllData guards re-entrancy, cancels armed state in Demo Mode, and supports default dynamic runtime import', async () => {
  const harness = createComponentTestHarness();
  try {
    let resolveRun: ((ok: boolean) => void) | null = null;
    let loadCalls = 0;
    let hookRef: ReturnType<typeof useClearAllData> | null = null;

    function ClearHarness({
      isDemoMode = false,
      useDefaultImport = false,
    }: {
      isDemoMode?: boolean;
      useDefaultImport?: boolean;
    }) {
      const clear = useClearAllData({
        isDemoMode,
        pauseAutosave: () => {},
        cancelPendingRestore: () => {},
        resumeAutosave: () => {},
        onCleared: () => {},
        onResetNonce: () => {},
        showToast: () => {},
        ...(useDefaultImport
          ? {}
          : {
              loadClearRuntime: async () => {
                loadCalls += 1;
                return {
                  runClearAllData: () =>
                    new Promise<boolean>((resolve) => {
                      resolveRun = resolve;
                    }),
                };
              },
            }),
      });
      hookRef = clear;
      return React.createElement(
        'div',
        null,
        React.createElement('span', { 'data-testid': 'armed' }, String(clear.confirmResetPending)),
        React.createElement('span', { 'data-testid': 'clearing' }, String(clear.isClearing)),
      );
    }

    const view = render(React.createElement(ClearHarness));
    assert.ok(hookRef);

    // 1. Re-entrancy guard on both confirmClear (executeClear) and requestClear while clear is in flight
    await act(async () => {
      await hookRef!.requestClear();
    });
    assert.equal(screen.getByTestId('armed').textContent, 'true');

    let firstClear!: Promise<void>;
    await act(async () => {
      firstClear = hookRef!.confirmClear();
      await Promise.resolve();
    });
    await waitFor(() => {
      assert.equal(loadCalls, 1);
      assert.equal(typeof resolveRun, 'function');
    });

    // Overlapping confirmClear and requestClear must be ignored while clearingRef.current is true
    await act(async () => {
      await hookRef!.confirmClear();
      await hookRef!.requestClear();
    });
    assert.equal(loadCalls, 1);

    await act(async () => {
      resolveRun!(true);
      await firstClear;
    });
    assert.equal(screen.getByTestId('clearing').textContent, 'false');

    // 2. Demo Mode armed-cancel guard on requestClear and confirmClear
    await act(async () => {
      await hookRef!.requestClear();
    });
    assert.equal(screen.getByTestId('armed').textContent, 'true');
    view.rerender(React.createElement(ClearHarness, { isDemoMode: true }));
    await act(async () => {
      await hookRef!.requestClear();
    });
    assert.equal(screen.getByTestId('armed').textContent, 'false');

    // Re-arm outside Demo Mode, then flip to Demo Mode and invoke confirmClear
    view.rerender(React.createElement(ClearHarness, { isDemoMode: false }));
    await act(async () => {
      await hookRef!.requestClear();
    });
    assert.equal(screen.getByTestId('armed').textContent, 'true');
    view.rerender(React.createElement(ClearHarness, { isDemoMode: true }));
    await act(async () => {
      await hookRef!.confirmClear();
    });
    assert.equal(screen.getByTestId('armed').textContent, 'false');
    assert.equal(loadCalls, 1);

    // 3. Default dynamic import path (omitting loadClearRuntime)
    view.rerender(React.createElement(ClearHarness, { isDemoMode: false, useDefaultImport: true }));
    await act(async () => {
      await hookRef!.confirmClear();
    });
    assert.equal(screen.getByTestId('clearing').textContent, 'false');

    view.unmount();
  } finally {
    harness.cleanup();
  }
});

test('R855: runClearAllData rejects false-returning clearers across IndexedDB and localStorage helpers while still executing remaining steps', async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const depFailureCases: Array<{
      name: string;
      deps: Parameters<typeof runClearAllData>[1];
    }> = [
      {
        name: 'clearAllSaveCache',
        deps: { clearSaveCache: async () => false },
      },
      {
        name: 'clearAllCompanionStores',
        deps: { clearCompanionStores: () => false },
      },
      {
        name: 'clearProgressionArchive',
        deps: { clearProgression: () => false },
      },
      {
        name: 'clearViewPreferences',
        deps: { clearViewPrefs: () => false },
      },
      {
        name: 'clearRecentViews',
        deps: { clearRecentViews: () => false },
      },
      {
        name: 'clearFm27BuildMemory',
        deps: { clearBuildMemory: () => false },
      },
      {
        name: 'clearAllChatHistory',
        deps: { clearChatHistory: () => false },
      },
      {
        name: 'clearAllTacticRoleOverrides',
        deps: { clearTacticOverrides: () => false },
      },
    ];

    for (const tc of depFailureCases) {
      let cleared = false;
      let resetNonce = false;
      let toastShown = false;
      let resumed = false;
      let persistedCalls = 0;
      const errors: string[] = [];

      const ok = await runClearAllData(
        {
          pauseAutosave: () => {},
          cancelPendingRestore: () => {},
          resumeAutosave: () => {
            resumed = true;
          },
          onCleared: () => {
            cleared = true;
          },
          onResetNonce: () => {
            resetNonce = true;
          },
          showToast: () => {
            toastShown = true;
          },
        },
        {
          clearPersisted: async () => {
            persistedCalls += 1;
            return true;
          },
          ...tc.deps,
          notifyError: (msg) => errors.push(msg),
          scheduleResume: (fn) => fn(),
        },
      );

      assert.equal(ok, false, `${tc.name} returning false must fail runClearAllData`);
      assert.equal(cleared, false, `${tc.name}: onCleared must not run`);
      assert.equal(resetNonce, false, `${tc.name}: onResetNonce must not run`);
      assert.equal(toastShown, false, `${tc.name}: success toast must not show`);
      assert.equal(resumed, true, `${tc.name}: resumeAutosave must run in finally`);
      assert.equal(persistedCalls, 2, `${tc.name}: trailing clearPersisted must still run`);
      assert.equal(errors.length, 1, `${tc.name}: error toast must be emitted`);
    }
  } finally {
    console.warn = originalWarn;
  }
});

test('R855: trailing localStorage clearers (returnSignals, firstTasksDismissed, decodeTarget) and beacon fallback failures reject clearAllBrowserStorage', async () => {
  const originalWarn = console.warn;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  console.warn = () => {};

  const failingKeys = [
    RETURN_SIGNAL_STORAGE_KEY,
    FM27_FIRST_TASKS_DISMISSED_KEY,
    DECODE_TARGET_STORAGE_KEY,
    CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory,
  ];

  try {
    for (const failingKey of failingKeys) {
      const store = new Map<string, string>([
        [RETURN_SIGNAL_STORAGE_KEY, '2026-12-01|2026-12-10|1'],
        [FM27_FIRST_TASKS_DISMISSED_KEY, '1'],
        [DECODE_TARGET_STORAGE_KEY, 'server'],
        [CROSS_TAB_IDB_BEACON_KEYS.snapshotHistory, '{"action":"clear"}'],
      ]);
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
          localStorage: {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => void store.set(key, String(value)),
            removeItem: (key: string) => {
              if (key === failingKey) throw new Error(`Blocked removeItem for ${key}`);
              store.delete(key);
            },
          },
        },
      });

      let cleared = false;
      let resumed = false;
      const errors: string[] = [];
      const ok = await runClearAllData(
        {
          pauseAutosave: () => {},
          cancelPendingRestore: () => {},
          resumeAutosave: () => {
            resumed = true;
          },
          onCleared: () => {
            cleared = true;
          },
          onResetNonce: () => {},
          showToast: () => {},
        },
        {
          clearPersisted: async () => true,
          notifyError: (msg) => errors.push(msg),
          scheduleResume: (fn) => fn(),
        },
      );

      assert.equal(ok, false, `removeItem failure on ${failingKey} must fail runClearAllData`);
      assert.equal(cleared, false);
      assert.equal(resumed, true);
      assert.equal(errors.length, 1);
    }
  } finally {
    console.warn = originalWarn;
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('R855: IndexedDB tx.onerror and tx.onabort in clearPersistedFmStateFromIndexedDb propagate false through clearPersistedFmState and runClearAllData', async () => {
  const originalWarn = console.warn;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  console.warn = () => {};

  const makeFailingIdb = (mode: 'error' | 'abort') => {
    const fakeDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        const tx: {
          objectStore: () => { clear: () => void; delete: () => void };
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: () => ({ clear: () => {}, delete: () => {} }),
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        queueMicrotask(() => {
          if (mode === 'error') tx.onerror?.();
          else tx.onabort?.();
        });
        return tx;
      },
      close: () => {},
    };
    return {
      open: () => {
        const req: {
          result: typeof fakeDb;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onupgradeneeded: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          result: fakeDb,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };
  };

  try {
    for (const mode of ['error', 'abort'] as const) {
      const store = new Map<string, string>();
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
          localStorage: {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => void store.set(key, String(value)),
            removeItem: (key: string) => void store.delete(key),
          },
          indexedDB: makeFailingIdb(mode),
        },
      });

      assert.equal(await clearPersistedFmStateFromIndexedDb(), false);
      assert.equal(await clearPersistedFmState(), false);

      let cleared = false;
      let toastShown = false;
      let resumed = false;
      const errors: string[] = [];
      const ok = await runClearAllData(
        {
          pauseAutosave: () => {},
          cancelPendingRestore: () => {},
          resumeAutosave: () => {
            resumed = true;
          },
          onCleared: () => {
            cleared = true;
          },
          onResetNonce: () => {},
          showToast: () => {
            toastShown = true;
          },
        },
        {
          clearSaveCache: async () => true,
          notifyError: (msg) => errors.push(msg),
          scheduleResume: (fn) => fn(),
        },
      );

      assert.equal(ok, false, `IDB tx.${mode} must fail runClearAllData`);
      assert.equal(cleared, false);
      assert.equal(toastShown, false);
      assert.equal(resumed, true);
      assert.equal(errors.length, 1);
    }
  } finally {
    console.warn = originalWarn;
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('R855: clearAllChatHistory, clearCoreLocalStorageFallback, clearAllTacticRoleOverrides, and clearAllSaveCache return accurate booleans and aggregate multiple failures', async () => {
  const originalWarn = console.warn;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  console.warn = () => {};

  const throwingStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {
      throw new Error('Read-only storage');
    },
  };

  try {
    // Unavailable storage APIs return true (not misclassified as clear failures)
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {},
    });
    assert.equal(clearAllChatHistory(null), true);
    assert.equal(clearCoreLocalStorageFallback(), true);
    assert.equal(clearAllTacticRoleOverrides(null), true);
    assert.equal(await clearAllSaveCache(), true);
    assert.equal(await clearPersistedFmStateFromIndexedDb(), true);

    // Throwing removeItem returns false while clearTacticRoleOverrides still returns StoredTacticRoleOverrides
    assert.equal(clearAllChatHistory(throwingStorage), false);
    assert.equal(clearAllTacticRoleOverrides(throwingStorage), false);
    assert.deepEqual(clearTacticRoleOverrides(undefined, throwingStorage), {
      bySlot: {},
      byFingerprint: {},
    });

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: throwingStorage },
    });
    assert.equal(clearCoreLocalStorageFallback(), false);

    // Multiple failures across clearers still execute all remaining steps and throw AggregateError
    const ran: string[] = [];
    let caught: unknown;
    try {
      await clearAllBrowserStorage({
        clearPersisted: async () => {
          ran.push('persisted');
          return true;
        },
        clearProgression: () => {
          ran.push('progression');
          return false;
        },
        clearChatHistory: () => {
          ran.push('chat');
          return clearAllChatHistory(throwingStorage);
        },
        clearSaveCache: async () => {
          ran.push('saveCache');
          return true;
        },
        clearCompanionStores: () => {
          ran.push('companion');
          return true;
        },
        clearTacticOverrides: () => {
          ran.push('overrides');
          return clearAllTacticRoleOverrides(throwingStorage);
        },
        clearViewPrefs: () => {
          ran.push('viewPrefs');
          return true;
        },
        clearRecentViews: () => {
          ran.push('recentViews');
          return true;
        },
        clearBuildMemory: () => {
          ran.push('buildMemory');
          return true;
        },
      });
    } catch (err) {
      caught = err;
    }

    assert.ok(
      caught instanceof AggregateError,
      'multiple teardown failures must throw AggregateError',
    );
    assert.ok(caught.errors.length >= 3);
    assert.deepEqual(ran, [
      'persisted',
      'progression',
      'chat',
      'saveCache',
      'companion',
      'overrides',
      'viewPrefs',
      'recentViews',
      'buildMemory',
      'persisted',
    ]);
  } finally {
    console.warn = originalWarn;
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
});

test('offline useClearAllData fallback awaits IndexedDB clear, resets workspace state before deferred resumeAutosave, and skips state reset when IDB clear fails', async () => {
  const harness = createComponentTestHarness();
  try {
    const deletedIdbKeys: string[] = [];
    let failIdbTx = false;

    const fakeDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        const tx: {
          objectStore: () => { delete: (key: string) => void };
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: () => ({
            delete: (key: string) => {
              deletedIdbKeys.push(key);
            },
          }),
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        queueMicrotask(() => {
          if (failIdbTx) {
            tx.onabort?.();
          } else {
            tx.oncomplete?.();
          }
        });
        return tx;
      },
      close: () => {},
    };
    const fakeIdb = {
      open: () => {
        const req: {
          result: typeof fakeDb;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onupgradeneeded: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          result: fakeDb,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };
    Object.defineProperty(harness.window, 'indexedDB', {
      configurable: true,
      writable: true,
      value: fakeIdb,
    });

    // Case 1: IDB clear succeeds -> deletes IDB keys, resets state, defers resumeAutosave
    harness.window.localStorage.setItem(FM27_STORAGE_KEY, '{"seeded":true}');
    harness.window.localStorage.setItem(VIEW_PREFS_KEY, '{"squadView":"analytics"}');

    const events: string[] = [];
    const toasts: Array<{ message: string; tone?: string }> = [];

    function OfflineFixture() {
      const clear = useClearAllData({
        pauseAutosave: () => events.push('pause'),
        cancelPendingRestore: () => events.push('cancelRestore'),
        resumeAutosave: () => events.push('resume'),
        onCleared: () => events.push('cleared'),
        onResetNonce: () => events.push('resetNonce'),
        showToast: (message, tone) => toasts.push({ message, tone }),
        loadClearRuntime: async () => {
          throw new Error('Stale chunk 404');
        },
      });
      return React.createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            void clear.requestClear();
          },
        },
        clear.confirmResetPending ? 'Confirm Offline Clear' : 'Offline Clear',
      );
    }

    const view = render(React.createElement(OfflineFixture));
    fireEvent.click(screen.getByRole('button', { name: 'Offline Clear' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Offline Clear' }));

    await waitFor(() => {
      assert.equal(toasts.length, 1);
      assert.ok(events.includes('resume'));
    });

    assert.deepEqual(events, ['pause', 'cancelRestore', 'cleared', 'resetNonce', 'resume']);
    assert.equal(toasts[0]?.tone, 'error');
    assert.equal(harness.window.localStorage.getItem(FM27_STORAGE_KEY), null);
    assert.equal(harness.window.localStorage.getItem(VIEW_PREFS_KEY), null);
    assert.ok(deletedIdbKeys.includes(FM27_STORAGE_KEY));
    assert.ok(deletedIdbKeys.includes('fm27_command_hub_hydrated_save_v1'));

    // Case 2: IDB clear fails -> skips onCleared/onResetNonce, reports error toast, still resumes autosave
    events.length = 0;
    toasts.length = 0;
    failIdbTx = true;

    fireEvent.click(screen.getByRole('button', { name: 'Offline Clear' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Offline Clear' }));

    await waitFor(() => {
      assert.equal(toasts.length, 1);
      assert.ok(events.includes('resume'));
    });

    assert.deepEqual(events, ['pause', 'cancelRestore', 'resume']);
    assert.equal(toasts[0]?.tone, 'error');
    assert.match(toasts[0]?.message ?? '', /Could not clear saved data/i);
    view.unmount();
  } finally {
    harness.cleanup();
  }
});

test('R923: offline useClearAllData fallback deletes fm27_command_hub_save_cache_v1, emits cross-tab clear beacons, handles blocked timeout, and respects Demo Mode', async () => {
  const {
    broadcastOfflineClearBeaconsFallback,
    clearOfflineSaveCacheAndBroadcastFallback,
    clearSaveCacheDatabaseFallback,
    SAVE_CACHE_DB_NAME,
  } = await import('../services/fmStorage.ts');
  const { activateDemoSessionStorage, createMemoryStorage, deactivateDemoSessionStorage } =
    await import('../utils/browserStorage.ts');

  const harness = createComponentTestHarness();
  try {
    const deletedDatabases: string[] = [];
    const writtenBeacons: Array<{ key: string; value: string }> = [];
    let deleteBehavior: 'success' | 'error' | 'blocked' = 'success';

    const baseStorage = harness.window.localStorage;
    Object.defineProperty(harness.window, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (key: string) => baseStorage.getItem(key),
        setItem: (key: string, value: string) => {
          if (Object.values(CROSS_TAB_IDB_BEACON_KEYS).includes(key as never)) {
            writtenBeacons.push({ key, value: String(value) });
          }
          baseStorage.setItem(key, value);
        },
        removeItem: (key: string) => baseStorage.removeItem(key),
        clear: () => baseStorage.clear(),
        key: (index: number) => baseStorage.key(index),
        get length() {
          return baseStorage.length;
        },
      },
    });

    const fakeDb = {
      objectStoreNames: { contains: () => true },
      transaction: () => {
        const tx: {
          objectStore: () => { delete: (key: string) => void };
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: () => ({ delete: () => {} }),
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        queueMicrotask(() => tx.oncomplete?.());
        return tx;
      },
      close: () => {},
    };
    const fakeIdb = {
      open: () => {
        const req: {
          result: typeof fakeDb;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onupgradeneeded: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          result: fakeDb,
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          onblocked: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
      deleteDatabase: (name: string) => {
        deletedDatabases.push(name);
        const req: {
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          if (deleteBehavior === 'success') {
            req.onsuccess?.();
          } else if (deleteBehavior === 'error') {
            req.onerror?.();
          } else {
            req.onblocked?.();
          }
        });
        return req;
      },
    };
    Object.defineProperty(harness.window, 'indexedDB', {
      configurable: true,
      writable: true,
      value: fakeIdb,
    });

    const events: string[] = [];
    const toasts: Array<{ message: string; tone?: string }> = [];

    function OfflineSaveCacheFixture() {
      const clear = useClearAllData({
        pauseAutosave: () => events.push('pause'),
        cancelPendingRestore: () => events.push('cancelRestore'),
        resumeAutosave: () => events.push('resume'),
        onCleared: () => events.push('cleared'),
        onResetNonce: () => events.push('resetNonce'),
        showToast: (message, tone) => toasts.push({ message, tone }),
        loadClearRuntime: async () => {
          throw new Error('Offline chunk load failed');
        },
      });
      return React.createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            void clear.requestClear();
          },
        },
        clear.confirmResetPending ? 'Confirm Offline Wipe' : 'Offline Wipe',
      );
    }

    const view = render(React.createElement(OfflineSaveCacheFixture));

    // Case 1: deleteDatabase succeeds -> deletes save-cache DB, broadcasts & cleans up beacons, resets state.
    fireEvent.click(screen.getByRole('button', { name: 'Offline Wipe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Offline Wipe' }));

    await waitFor(() => {
      assert.equal(toasts.length, 1);
      assert.ok(events.includes('resume'));
    });

    assert.deepEqual(events, ['pause', 'cancelRestore', 'cleared', 'resetNonce', 'resume']);
    assert.deepEqual(deletedDatabases, [SAVE_CACHE_DB_NAME]);
    assert.equal(writtenBeacons.length, Object.keys(CROSS_TAB_IDB_BEACON_KEYS).length);
    for (const [storeId, beaconKey] of Object.entries(CROSS_TAB_IDB_BEACON_KEYS)) {
      const match = writtenBeacons.find((entry) => entry.key === beaconKey);
      assert.ok(match, `expected offline clear beacon for ${storeId}`);
      const parsed = JSON.parse(match.value) as {
        storeId: string;
        action: string;
        revision: number;
      };
      assert.equal(parsed.storeId, storeId);
      assert.equal(parsed.action, 'clear');
      assert.equal(parsed.revision, 0);
      assert.equal(harness.window.localStorage.getItem(beaconKey), null);
    }

    // Case 2: deleteDatabase errors -> skips onCleared/onResetNonce while still broadcasting beacons.
    events.length = 0;
    toasts.length = 0;
    writtenBeacons.length = 0;
    deleteBehavior = 'error';

    fireEvent.click(screen.getByRole('button', { name: 'Offline Wipe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Offline Wipe' }));

    await waitFor(() => {
      assert.equal(toasts.length, 1);
      assert.ok(events.includes('resume'));
    });

    assert.deepEqual(events, ['pause', 'cancelRestore', 'resume']);
    assert.equal(writtenBeacons.length, Object.keys(CROSS_TAB_IDB_BEACON_KEYS).length);
    view.unmount();

    // Case 3: deleteDatabase onblocked settles via bounded timeout without hanging.
    deleteBehavior = 'blocked';
    const blockedResult = await clearSaveCacheDatabaseFallback({ timeoutMs: 25 });
    assert.equal(blockedResult, false);

    // Case 4: Demo Mode blocks save-cache deletion and cross-tab beacon broadcasts.
    deletedDatabases.length = 0;
    writtenBeacons.length = 0;
    const demoToken = Symbol('demo-guard');
    activateDemoSessionStorage(demoToken, createMemoryStorage());
    try {
      assert.equal(await clearSaveCacheDatabaseFallback({ isDemoMode: false }), true);
      assert.equal(broadcastOfflineClearBeaconsFallback({ isDemoMode: false }), true);
      assert.equal(await clearOfflineSaveCacheAndBroadcastFallback({ isDemoMode: false }), true);
      assert.equal(deletedDatabases.length, 0);
      assert.equal(writtenBeacons.length, 0);
    } finally {
      deactivateDemoSessionStorage(demoToken);
    }
    assert.equal(await clearOfflineSaveCacheAndBroadcastFallback({ isDemoMode: true }), true);
    assert.equal(deletedDatabases.length, 0);
    assert.equal(writtenBeacons.length, 0);
  } finally {
    harness.cleanup();
  }
});
