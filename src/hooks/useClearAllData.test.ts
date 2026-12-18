import assert from 'node:assert/strict';
import test from 'node:test';
import { runClearAllData } from './clearAllDataRuntime.ts';
import { COMPANION_STORE_REGISTRY } from '../services/companionStores.ts';
import { FM27_STORAGE_KEY, FM27_TRACKED_TARGETS_KEY } from '../services/fmStorage.ts';
import {
  FM27_DICTIONARY_STORAGE_KEY,
  createSeedFm27BinaryDictionary,
  loadFm27BinaryDictionary,
  upsertRoleDictionaryMapping,
} from '../utils/fm27BinaryDictionary.ts';
import { saveTacticRoleOverride } from '../utils/fm27TacticRoleInference.ts';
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
import { RETURN_SIGNAL_STORAGE_KEY } from '../utils/returnSignals.ts';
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

  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockLocalStorage },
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

    // 4b. Seed coarse return-signal, onboarding dismissal, and decode target keys (must be wiped)
    mockLocalStorage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-01|2026-12-10|3');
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
