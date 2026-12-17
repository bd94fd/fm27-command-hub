import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  USAGE_PREFERENCE_STORAGE_KEY,
  buildUsageSignal,
  flushUsageSignals,
  hasPrivacyOptOutSignal,
  isUsageSignalsEnabled,
  registerUsageSignalTelemetrySink,
  resetUsageSignalStateForTests,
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
import type { UsageSignal } from '../types/usageSignals.ts';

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
});
