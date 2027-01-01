import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  RETURN_SIGNAL_STORAGE_KEY,
  SESSION_STARTED_STORAGE_KEY,
  USAGE_PREFERENCE_STORAGE_KEY,
  USAGE_QUEUE_LIMIT,
  buildUsageSignal,
  clearReturnSignals,
  clearTabAnalyticsStorage,
  flushUsageSignals,
  getCurrentUsageSection,
  hasPrivacyOptOutSignal,
  installUsageSignalLifecycle,
  isUsageEndpointUnavailable,
  isUsageSignalsEnabled,
  registerUsageSignalTelemetrySink,
  resetUsageSignalStateForTests,
  sendUsageSignals,
  setUsageSignalsEnabled,
  subscribeUsageSignalsPreference,
  takeQueuedUsageSignals,
  trackFeatureOpen,
  trackSectionView,
  type UsageSignalInput,
  type UsageSignalTelemetryEvent,
  type UsageSignalTelemetryProperties,
  type UsageStorage,
} from './usageSignals.ts';
import {
  activateDemoSessionStorage,
  createMemoryStorage,
  deactivateDemoSessionStorage,
} from './browserStorage.ts';
import {
  resetReturnSignalsStateForTests,
  trackFmSaveImported,
  trackSessionStarted,
} from './returnSignals.ts';
import { isUsageFeature, isUsageSection, type UsageSignal } from '../types/usageSignals.ts';

class FakeStorage implements UsageStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function installStorage(storage: FakeStorage): void {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
  });
}

function withoutStorage(): void {
  Reflect.deleteProperty(globalThis, 'localStorage');
}

function withNavigator<T>(value: Record<string, unknown>, run: () => T): T {
  const original = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true });
  try {
    return run();
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      value: original,
      configurable: true,
    });
  }
}

describe('usage signals', () => {
  let storage: FakeStorage;
  let originalWindow: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'window');
    storage = new FakeStorage();
    installStorage(storage);
    resetUsageSignalStateForTests();
  });

  afterEach(() => {
    resetUsageSignalStateForTests();
    withoutStorage();
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('builds an allow-listed event and drops unknown extra fields', () => {
    const signal = buildUsageSignal({
      name: 'feature_open',
      feature: 'save_import',
      transport: 'phone',
      clubName: 'Secret FC',
      player: 'John Smith',
      prompt: 'sell everyone',
    } as unknown as UsageSignalInput);

    assert.equal(signal.v, 1);
    assert.equal(signal.name, 'feature_open');
    assert.equal(signal.feature, 'save_import');
    assert.equal(signal.transport, 'phone');
    assert.equal('createdAtIso' in signal, false);
    assert.equal('clubName' in signal, false);
    assert.equal('player' in signal, false);
    assert.equal('prompt' in signal, false);
  });

  it('is on by default, off when stored off, and off without storage', () => {
    assert.equal(isUsageSignalsEnabled(), true);

    storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
    assert.equal(isUsageSignalsEnabled(), false);

    withoutStorage();
    assert.equal(isUsageSignalsEnabled(), false);
  });

  it('honours Do Not Track and Global Privacy Control', () => {
    withNavigator({ doNotTrack: '1' }, () => {
      assert.equal(hasPrivacyOptOutSignal(), true);
      assert.equal(isUsageSignalsEnabled(), false);
    });
    withNavigator({ globalPrivacyControl: true }, () => {
      assert.equal(hasPrivacyOptOutSignal(), true);
      assert.equal(isUsageSignalsEnabled(), false);
    });
    withNavigator({}, () => {
      assert.equal(hasPrivacyOptOutSignal(), false);
      assert.equal(isUsageSignalsEnabled(), true);
    });
  });

  it('dedupes the current section but records each feature open', () => {
    trackSectionView('squad');
    trackSectionView('squad');
    trackFeatureOpen('save_import', { transport: 'server' });
    trackFeatureOpen('save_import', { transport: 'server' });

    const queued = takeQueuedUsageSignals();
    assert.equal(queued.length, 3);
    assert.equal(queued[0].section, 'squad');
    assert.equal(queued[1].feature, 'save_import');
    assert.equal(queued[1].transport, 'server');
  });

  it('flushes a batch once and clears the queue', async () => {
    trackFeatureOpen('share_open');
    trackFeatureOpen('knowledge_base_open');

    let sent: UsageSignal[] = [];
    const ok = await flushUsageSignals(async (events) => {
      sent = events;
      return true;
    });

    assert.equal(ok, true);
    assert.equal(sent.length, 2);
    assert.equal(takeQueuedUsageSignals().length, 0);
  });

  it('sends nothing after an opt-out and clears what was waiting', async () => {
    trackFeatureOpen('share_open');
    setUsageSignalsEnabled(false);

    let calls = 0;
    const ok = await flushUsageSignals(async () => {
      calls += 1;
      return true;
    });

    assert.equal(ok, false);
    assert.equal(calls, 0);
    assert.equal(takeQueuedUsageSignals().length, 0);
  });

  it('notifies preference subscribers when the switch changes', () => {
    let changes = 0;
    const unsubscribe = subscribeUsageSignalsPreference(() => {
      changes += 1;
    });

    setUsageSignalsEnabled(false);
    setUsageSignalsEnabled(true);
    unsubscribe();
    setUsageSignalsEnabled(false);

    assert.equal(changes, 2);
  });

  it('treats a throwing localStorage getter as disabled without leaking an exception', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        const err = new Error('Storage blocked');
        err.name = 'SecurityError';
        throw err;
      },
    });

    assert.equal(isUsageSignalsEnabled(), false);
    assert.doesNotThrow(() => setUsageSignalsEnabled(true));
  });

  it('forwards only allowlisted fields to a registered telemetry sink and respects opt-out', () => {
    const forwarded: Array<{
      event: UsageSignalTelemetryEvent;
      properties: UsageSignalTelemetryProperties;
    }> = [];
    const unregister = registerUsageSignalTelemetrySink((event, properties) => {
      forwarded.push({ event, properties });
    });

    trackSectionView('hub');
    trackSectionView('hub'); // deduped
    trackFeatureOpen('squad_view_import');
    trackFeatureOpen('save_import', { transport: 'phone' });

    assert.equal(forwarded.length, 3);
    assert.deepEqual(Object.keys(forwarded[0].properties).sort(), ['app_version', 'section']);
    assert.equal(forwarded[0].event, 'section_viewed');
    assert.equal(forwarded[0].properties.section, 'hub');
    assert.equal(typeof forwarded[0].properties.app_version, 'string');

    assert.deepEqual(Object.keys(forwarded[1].properties).sort(), ['app_version', 'feature']);
    assert.equal(forwarded[1].event, 'feature_opened');
    assert.equal(forwarded[1].properties.feature, 'squad_view_import');

    assert.deepEqual(Object.keys(forwarded[2].properties).sort(), [
      'app_version',
      'feature',
      'transport',
    ]);
    assert.equal(forwarded[2].event, 'feature_opened');
    assert.equal(forwarded[2].properties.feature, 'save_import');
    assert.equal(forwarded[2].properties.transport, 'phone');

    // Stored opt-out blocks forwarding
    setUsageSignalsEnabled(false);
    trackSectionView('squad');
    trackFeatureOpen('squad_view_import');
    assert.equal(forwarded.length, 3);

    // DNT / GPC blocks forwarding even when storage is 'on'
    setUsageSignalsEnabled(true);
    withNavigator({ doNotTrack: '1' }, () => {
      trackSectionView('tactics');
      trackFeatureOpen('share_open');
    });
    withNavigator({ globalPrivacyControl: true }, () => {
      trackSectionView('matches');
      trackFeatureOpen('backup_export');
    });
    assert.equal(forwarded.length, 3);

    // Unregistering stops forwarding
    unregister();
    trackSectionView('transfers');
    trackFeatureOpen('command_palette_open');
    assert.equal(forwarded.length, 3);
  });

  it('isolates telemetry sink errors and drops non-allowlisted runtime values', () => {
    const received: Array<{ event: string; properties: Record<string, unknown> }> = [];
    registerUsageSignalTelemetrySink((event, properties) => {
      if (properties.section === 'squad') {
        throw new Error('sink exploded');
      }
      received.push({ event, properties });
    });

    assert.doesNotThrow(() => trackSectionView('squad'));
    assert.doesNotThrow(() =>
      trackSectionView('not_a_real_section' as unknown as 'hub', { force: true }),
    );
    assert.doesNotThrow(() =>
      trackFeatureOpen('not_a_real_feature' as unknown as 'save_import', {
        transport: 'invalid_transport' as unknown as 'phone',
      }),
    );
    assert.doesNotThrow(() =>
      trackFeatureOpen('squad_view_import', {
        transport: 'invalid_transport' as unknown as 'phone',
      }),
    );

    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'feature_opened');
    assert.equal(received[0].properties.feature, 'squad_view_import');
    assert.equal('transport' in received[0].properties, false);
  });

  it('R438: buffers pre-bridge usage signals up to USAGE_QUEUE_LIMIT and replays them in FIFO order on sink registration', () => {
    trackSectionView('hub');
    trackFeatureOpen('share_open');
    trackFeatureOpen('save_import', { transport: 'phone' });

    const replayed: Array<{
      event: UsageSignalTelemetryEvent;
      properties: UsageSignalTelemetryProperties;
    }> = [];
    const unregister = registerUsageSignalTelemetrySink((event, properties) => {
      replayed.push({ event, properties });
    });

    assert.equal(replayed.length, 3);
    assert.equal(replayed[0].event, 'section_viewed');
    assert.equal(replayed[0].properties.section, 'hub');
    assert.equal(replayed[1].event, 'feature_opened');
    assert.equal(replayed[1].properties.feature, 'share_open');
    assert.equal(replayed[2].event, 'feature_opened');
    assert.equal(replayed[2].properties.feature, 'save_import');
    assert.equal(replayed[2].properties.transport, 'phone');
    unregister();

    // Evicts oldest pre-bridge signals once buffer exceeds USAGE_QUEUE_LIMIT
    resetUsageSignalStateForTests();
    for (let i = 0; i < USAGE_QUEUE_LIMIT + 4; i += 1) {
      trackFeatureOpen(i === 0 ? 'share_open' : 'command_palette_open');
    }
    const capped: UsageSignalTelemetryProperties[] = [];
    registerUsageSignalTelemetrySink((_event, properties) => {
      capped.push(properties);
    });
    assert.equal(capped.length, USAGE_QUEUE_LIMIT);
    assert.equal(
      capped.some((p) => p.feature === 'share_open'),
      false,
    );
  });

  it('R438: clears pre-bridge replay buffer on opt-out and stops mid-replay if opted out', () => {
    trackSectionView('hub');
    setUsageSignalsEnabled(false);
    setUsageSignalsEnabled(true);

    const afterOptOut: UsageSignalTelemetryEvent[] = [];
    const unregister = registerUsageSignalTelemetrySink((event) => {
      afterOptOut.push(event);
    });
    assert.deepEqual(afterOptOut, []);
    unregister();

    // Mid-replay opt-out stops remaining buffered signals
    resetUsageSignalStateForTests();
    trackSectionView('hub');
    trackFeatureOpen('share_open');
    trackFeatureOpen('knowledge_base_open');

    const partial: UsageSignalTelemetryEvent[] = [];
    registerUsageSignalTelemetrySink((event) => {
      partial.push(event);
      if (partial.length === 1) {
        setUsageSignalsEnabled(false);
      }
    });
    assert.deepEqual(partial, ['section_viewed']);
  });

  it('R496: trips a session-scoped 404 circuit-breaker on /api/fm27/usage while keeping PostHog telemetry sink active', async () => {
    let fetchCalls = 0;
    Object.defineProperty(globalThis, 'window', {
      value: {
        fetch: async () => {
          fetchCalls += 1;
          return new Response('Not Found', { status: 404 });
        },
      },
      configurable: true,
      writable: true,
    });

    const forwarded: UsageSignalTelemetryEvent[] = [];
    const unregister = registerUsageSignalTelemetrySink((event) => {
      forwarded.push(event);
    });

    assert.equal(isUsageEndpointUnavailable(), false);
    const first = await sendUsageSignals([
      buildUsageSignal({ name: 'section_view', section: 'hub' }),
    ]);
    assert.equal(first, false);
    assert.equal(fetchCalls, 1);
    assert.equal(isUsageEndpointUnavailable(), true);

    // Subsequent sends short-circuit without additional fetch requests
    const second = await sendUsageSignals([
      buildUsageSignal({ name: 'section_view', section: 'squad' }),
    ]);
    assert.equal(second, false);
    assert.equal(fetchCalls, 1);

    // PostHog telemetry sink forwarding continues normally
    trackSectionView('tactics');
    trackFeatureOpen('share_open');
    assert.deepEqual(forwarded, ['section_viewed', 'feature_opened']);
    unregister();
  });

  it('R504: deletes fm27_return_signals_v1 immediately on opt-out and DNT/GPC without touching save or plan keys', () => {
    const saveKey = 'fm27_command_hub_state_v1';
    const transferPlanKey = 'fm27_command_hub_transfer_plan_v1';
    const contractPlanKey = 'fm27_contract_plan_v1';
    storage.setItem(saveKey, '{"club":"Arsenal"}');
    storage.setItem(transferPlanKey, '{"targets":[]}');
    storage.setItem(contractPlanKey, '{"decisions":[]}');
    storage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-01|2026-12-18|4');
    trackFeatureOpen('share_open');

    // Manual opt-out clears both queue and fm27_return_signals_v1 while preserving user data
    setUsageSignalsEnabled(false, storage);
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    assert.equal(storage.getItem(USAGE_PREFERENCE_STORAGE_KEY), 'off');
    assert.equal(storage.getItem(saveKey), '{"club":"Arsenal"}');
    assert.equal(storage.getItem(transferPlanKey), '{"targets":[]}');
    assert.equal(storage.getItem(contractPlanKey), '{"decisions":[]}');
    assert.equal(takeQueuedUsageSignals().length, 0);

    // Re-enabling then encountering browser DNT immediately clears stored return signals
    setUsageSignalsEnabled(true, storage);
    storage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-05|2026-12-18|2');
    withNavigator({ doNotTrack: '1' }, () => {
      assert.equal(isUsageSignalsEnabled(storage), false);
    });
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    assert.equal(storage.getItem(saveKey), '{"club":"Arsenal"}');

    // Browser GPC also clears stored return signals immediately
    storage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-06|2026-12-18|3');
    withNavigator({ globalPrivacyControl: true }, () => {
      assert.equal(isUsageSignalsEnabled(storage), false);
    });
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    assert.equal(storage.getItem(transferPlanKey), '{"targets":[]}');

    // clearReturnSignals distinguishes unavailable storage (true) from throwing storage (false)
    assert.equal(clearReturnSignals(null), true);
    const throwingStorage: UsageStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    assert.equal(clearReturnSignals(throwingStorage), false);
  });

  it('R504: installUsageSignalLifecycle clears fm27_return_signals_v1 when opted out on mount or via cross-tab storage event', () => {
    const windowListeners = new Map<string, Set<(event: unknown) => void>>();
    const docListeners = new Map<string, Set<(event: unknown) => void>>();
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

    try {
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          addEventListener: (type: string, fn: (event: unknown) => void) => {
            const set = windowListeners.get(type) ?? new Set();
            set.add(fn);
            windowListeners.set(type, set);
          },
          removeEventListener: (type: string, fn: (event: unknown) => void) => {
            windowListeners.get(type)?.delete(fn);
          },
        },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'document', {
        value: {
          visibilityState: 'visible',
          addEventListener: (type: string, fn: (event: unknown) => void) => {
            const set = docListeners.get(type) ?? new Set();
            set.add(fn);
            docListeners.set(type, set);
          },
          removeEventListener: (type: string, fn: (event: unknown) => void) => {
            docListeners.get(type)?.delete(fn);
          },
        },
        configurable: true,
        writable: true,
      });

      // Cross-tab storage opt-out clears fm27_return_signals_v1
      storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'on');
      storage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-01|2026-12-18|5');
      const uninstall = installUsageSignalLifecycle();
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-01|2026-12-18|5');

      storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
      for (const fn of windowListeners.get('storage') ?? []) {
        fn({ key: USAGE_PREFERENCE_STORAGE_KEY });
      }
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
      uninstall();

      // Opted-out on lifecycle mount clears stale fm27_return_signals_v1 immediately
      storage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-01|2026-12-18|6');
      const uninstall2 = installUsageSignalLifecycle();
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
      uninstall2();
    } finally {
      if (originalDocument) {
        Object.defineProperty(globalThis, 'document', originalDocument);
      } else {
        Reflect.deleteProperty(globalThis, 'document');
      }
    }
  });

  it('R626: preserves fm27_usage_signals_v1 across Demo Mode transitions, cross-tab opt-out, and return-signal checks', () => {
    const windowListeners = new Map<string, Set<(event: unknown) => void>>();
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const demoStorage = createMemoryStorage();
    const demoToken = Symbol('r626-usage-demo');

    // Pre-demo user opted out of usage signals
    storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
    storage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-01|2026-12-15|2');
    resetReturnSignalsStateForTests();

    activateDemoSessionStorage(demoToken, demoStorage);
    try {
      // Opt-out stays active during Demo Mode despite empty demo memory map
      assert.equal(isUsageSignalsEnabled(), false);
      trackSectionView('squad');
      assert.equal(takeQueuedUsageSignals().length, 0);

      // touchReturnSignals emits nothing and writes nothing when opted out in persistent storage
      assert.equal(trackSessionStarted({ hasExistingSave: false }), false);
      assert.equal(
        trackFmSaveImported({
          transport: 'phone',
          warningCount: 0,
          isCacheHit: false,
          fromDemo: true,
        }),
        false,
      );
      assert.equal(demoStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-01|2026-12-15|2');

      // Enabling usage signals during Demo Mode persists to real storage and return signals also route to persistent storage
      setUsageSignalsEnabled(true);
      assert.equal(storage.getItem(USAGE_PREFERENCE_STORAGE_KEY), 'on');
      assert.equal(demoStorage.getItem(USAGE_PREFERENCE_STORAGE_KEY), null);
      assert.equal(isUsageSignalsEnabled(), true);

      resetReturnSignalsStateForTests();
      const demoDay = new Date('2026-12-20T10:00:00.000Z');
      assert.equal(trackSessionStarted({ hasExistingSave: false, now: demoDay }), true);
      assert.equal(demoStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-01|2026-12-20|2');

      // Real import during Demo Mode increments persistent save-sync count (never lost to ephemeral demo memory)
      assert.equal(
        trackFmSaveImported({
          transport: 'phone',
          warningCount: 0,
          isCacheHit: false,
          fromDemo: true,
          now: demoDay,
        }),
        true,
      );
      assert.equal(demoStorage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-01|2026-12-20|3');

      // Cross-tab storage event opting out during Demo Mode reads persistent storage and clears queue, persistent return signals, and tab analytics storage
      const tabEntries = new Map<string, string>([
        [SESSION_STARTED_STORAGE_KEY, '1'],
        ['ph_phc_demo_posthog', '{"distinct_id":"tab-1"}'],
        ['__ph_opt_in_out_phc_demo', '1'],
        ['keep_tab_key', 'ok'],
      ]);
      const fakeTabStorage = {
        get length() {
          return tabEntries.size;
        },
        key: (index: number) => Array.from(tabEntries.keys())[index] ?? null,
        getItem: (key: string) => tabEntries.get(key) ?? null,
        setItem: (key: string, value: string) => {
          tabEntries.set(key, String(value));
        },
        removeItem: (key: string) => {
          tabEntries.delete(key);
        },
      };
      Object.defineProperty(globalThis, 'window', {
        value: {
          localStorage: storage,
          sessionStorage: fakeTabStorage,
          addEventListener: (type: string, fn: (event: unknown) => void) => {
            const set = windowListeners.get(type) ?? new Set();
            set.add(fn);
            windowListeners.set(type, set);
          },
          removeEventListener: (type: string, fn: (event: unknown) => void) => {
            windowListeners.get(type)?.delete(fn);
          },
        },
        configurable: true,
        writable: true,
      });
      Object.defineProperty(globalThis, 'document', {
        value: {
          visibilityState: 'visible',
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        configurable: true,
        writable: true,
      });

      const uninstall = installUsageSignalLifecycle();
      let notifications = 0;
      const unsubscribe = subscribeUsageSignalsPreference(() => {
        notifications += 1;
      });
      trackFeatureOpen('share_open');
      assert.equal(takeQueuedUsageSignals().length, 1);
      trackFeatureOpen('share_open');

      storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
      for (const fn of windowListeners.get('storage') ?? []) {
        fn({ key: USAGE_PREFERENCE_STORAGE_KEY });
      }
      assert.equal(isUsageSignalsEnabled(), false);
      assert.equal(takeQueuedUsageSignals().length, 0);
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
      assert.equal(tabEntries.has(SESSION_STARTED_STORAGE_KEY), false);
      assert.equal(tabEntries.has('ph_phc_demo_posthog'), false);
      assert.equal(tabEntries.has('__ph_opt_in_out_phc_demo'), false);
      assert.equal(tabEntries.get('keep_tab_key'), 'ok');
      assert.equal(notifications, 1);
      unsubscribe();
      uninstall();

      // Toggling back on then off during Demo Mode persists final state to real storage and clears persistent return signals + tab storage
      setUsageSignalsEnabled(true);
      storage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-20|2026-12-20|1');
      tabEntries.set(SESSION_STARTED_STORAGE_KEY, '1');
      tabEntries.set('ph_phc_demo_posthog', '{"distinct_id":"tab-2"}');
      setUsageSignalsEnabled(false);
      assert.equal(storage.getItem(USAGE_PREFERENCE_STORAGE_KEY), 'off');
      assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
      assert.equal(tabEntries.has(SESSION_STARTED_STORAGE_KEY), false);
      assert.equal(tabEntries.has('ph_phc_demo_posthog'), false);

      // clearTabAnalyticsStorage handles null and throwing tab storage cleanly
      clearTabAnalyticsStorage(null);
      clearTabAnalyticsStorage({
        getItem: () => '1',
        setItem: () => {},
        removeItem: () => {
          throw new Error('blocked');
        },
      });
    } finally {
      deactivateDemoSessionStorage(demoToken);
      resetReturnSignalsStateForTests();
      if (originalDocument) {
        Object.defineProperty(globalThis, 'document', originalDocument);
      } else {
        Reflect.deleteProperty(globalThis, 'document');
      }
    }

    // Opt-out toggled during Demo Mode survives Demo Mode deactivation
    assert.equal(isUsageSignalsEnabled(), false);
    assert.equal(storage.getItem(USAGE_PREFERENCE_STORAGE_KEY), 'off');
  });

  it('R835: blocks usage signal tracking, sink replay, sending, and flushing during ?share= sessions while keeping currentSection and persisted preference intact', async () => {
    const mockLocation = { pathname: '/', search: '' };
    let fetchCalls = 0;
    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: storage,
        location: mockLocation,
        fetch: async () => {
          fetchCalls += 1;
          return new Response('{}', { status: 200 });
        },
      },
      configurable: true,
      writable: true,
    });

    // Queue a signal before entering ?share= mode
    trackSectionView('hub');
    assert.equal(getCurrentUsageSection(), 'hub');

    // Enter ?share= mode: persisted preference stays true for Privacy UI, but all tracking/sink/send/flush are blocked
    mockLocation.search = '?share=readonly_share_token';
    assert.equal(isUsageSignalsEnabled(), true);

    const forwarded: UsageSignalTelemetryEvent[] = [];
    const unregister = registerUsageSignalTelemetrySink((event) => {
      forwarded.push(event);
    });
    assert.deepEqual(forwarded, []);

    // trackSectionView still updates currentSection for local error reports, but queues/forwards nothing
    trackSectionView('squad');
    assert.equal(getCurrentUsageSection(), 'squad');
    trackFeatureOpen('share_open', { immediate: true });
    assert.deepEqual(forwarded, []);

    // sendUsageSignals returns false with zero fetch calls
    assert.equal(
      await sendUsageSignals([buildUsageSignal({ name: 'feature_open', feature: 'share_open' })]),
      false,
    );
    assert.equal(fetchCalls, 0);

    // flushUsageSignals clears any previously queued signals and returns false without calling sender
    let senderCalls = 0;
    assert.equal(
      await flushUsageSignals(async () => {
        senderCalls += 1;
        return true;
      }),
      false,
    );
    assert.equal(senderCalls, 0);
    assert.equal(takeQueuedUsageSignals().length, 0);

    // shared_view_open is no longer in USAGE_FEATURES
    assert.equal(isUsageFeature('shared_view_open'), false);
    assert.equal(isUsageFeature('share_open'), true);
    unregister();
  });

  it('R836: accepts mobile_home as a valid section, tracks it, and forwards section_viewed', () => {
    const forwarded: Array<{
      event: UsageSignalTelemetryEvent;
      properties: Record<string, unknown>;
    }> = [];
    const unregister = registerUsageSignalTelemetrySink((event, properties) => {
      forwarded.push({ event, properties });
    });
    try {
      assert.equal(isUsageSection('mobile_home'), true);
      trackSectionView('mobile_home');
      assert.equal(getCurrentUsageSection(), 'mobile_home');
      const queued = takeQueuedUsageSignals();
      assert.equal(queued.length, 1);
      assert.equal(queued[0].name, 'section_view');
      assert.equal(queued[0].section, 'mobile_home');
      assert.deepEqual(
        forwarded.map((entry) => ({ event: entry.event, section: entry.properties.section })),
        [{ event: 'section_viewed', section: 'mobile_home' }],
      );

      // Consecutive duplicate mobile_home view is deduplicated, while moving to hub and back emits both
      trackSectionView('mobile_home');
      trackSectionView('hub');
      trackSectionView('mobile_home');
      assert.deepEqual(
        forwarded.map((entry) => entry.properties.section),
        ['mobile_home', 'hub', 'mobile_home'],
      );
    } finally {
      unregister();
    }
  });

  it('R849: accepts scout_target_detail_open and find_similar_replacements_open and forwards feature_opened', () => {
    const forwarded: Array<{
      event: UsageSignalTelemetryEvent;
      properties: Record<string, unknown>;
    }> = [];
    const unregister = registerUsageSignalTelemetrySink((event, properties) => {
      forwarded.push({ event, properties });
    });
    try {
      assert.equal(isUsageFeature('scout_target_detail_open'), true);
      assert.equal(isUsageFeature('find_similar_replacements_open'), true);
      trackFeatureOpen('scout_target_detail_open');
      trackFeatureOpen('find_similar_replacements_open');
      const queued = takeQueuedUsageSignals();
      assert.deepEqual(
        queued.map((signal) => signal.feature),
        ['scout_target_detail_open', 'find_similar_replacements_open'],
      );
      assert.deepEqual(
        forwarded.map((entry) => ({ event: entry.event, feature: entry.properties.feature })),
        [
          { event: 'feature_opened', feature: 'scout_target_detail_open' },
          { event: 'feature_opened', feature: 'find_similar_replacements_open' },
        ],
      );
    } finally {
      unregister();
    }
  });

  it('R982: accepts mobile_more_open and forwards feature_opened', () => {
    const forwarded: Array<{
      event: UsageSignalTelemetryEvent;
      properties: Record<string, unknown>;
    }> = [];
    const unregister = registerUsageSignalTelemetrySink((event, properties) => {
      forwarded.push({ event, properties });
    });
    try {
      assert.equal(isUsageFeature('mobile_more_open'), true);
      trackFeatureOpen('mobile_more_open');
      const queued = takeQueuedUsageSignals();
      assert.deepEqual(
        queued.map((signal) => signal.feature),
        ['mobile_more_open'],
      );
      assert.deepEqual(
        forwarded.map((entry) => ({ event: entry.event, feature: entry.properties.feature })),
        [{ event: 'feature_opened', feature: 'mobile_more_open' }],
      );
    } finally {
      unregister();
    }
  });
});
