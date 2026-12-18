import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  captureEvent,
  captureException,
  DEFAULT_POSTHOG_HOST,
  initClientTelemetry,
  initTelemetry,
  installUsageSignalTelemetryBridge,
  normalizeEnvValue,
  resetTelemetryStateForTests,
  SENTRY_QUEUE_LIMIT,
  type PostHogInitOptions,
  type SentryCaptureContext,
  type SentryInitOptions,
} from './telemetry.ts';
import {
  resetUsageSignalStateForTests,
  setUsageSignalsEnabled,
  trackFeatureOpen,
  trackSectionView,
  USAGE_PREFERENCE_STORAGE_KEY,
  USAGE_QUEUE_LIMIT,
  type UsageStorage,
} from './usageSignals.ts';
import {
  bucketDaysSince,
  bucketSaveSyncCount,
  clearReturnSignals,
  resetReturnSignalsStateForTests,
  RETURN_SIGNAL_STORAGE_KEY,
  trackFmSaveImported,
  trackSessionStarted,
} from './returnSignals.ts';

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

describe('telemetry', () => {
  let storage: FakeStorage;
  let originalWindow: PropertyDescriptor | undefined;
  let originalLocalStorage: PropertyDescriptor | undefined;
  let originalNavigator: PropertyDescriptor | undefined;

  function installStorage(next: UsageStorage | null): void {
    if (next) {
      Object.defineProperty(globalThis, 'localStorage', {
        value: next,
        configurable: true,
        writable: true,
      });
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }

  function setNavigator(value: Record<string, unknown>): void {
    Object.defineProperty(globalThis, 'navigator', {
      value,
      configurable: true,
      writable: true,
    });
  }

  beforeEach(() => {
    originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Reflect.deleteProperty(globalThis, 'window');
    setNavigator({});
    storage = new FakeStorage();
    installStorage(storage);
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    resetReturnSignalsStateForTests();
  });

  afterEach(() => {
    resetReturnSignalsStateForTests();
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (originalNavigator) {
      Object.defineProperty(globalThis, 'navigator', originalNavigator);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
    if (originalWindow) {
      Object.defineProperty(globalThis, 'window', originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('normalizeEnvValue trims valid strings and rejects empty or non-string values', () => {
    assert.equal(normalizeEnvValue(undefined), undefined);
    assert.equal(normalizeEnvValue(null), undefined);
    assert.equal(normalizeEnvValue(42), undefined);
    assert.equal(normalizeEnvValue(''), undefined);
    assert.equal(normalizeEnvValue('   \t\n '), undefined);
    assert.equal(normalizeEnvValue('  https://example.com  '), 'https://example.com');
  });

  test('initClientTelemetry is a clean no-op when env vars are unset', async () => {
    const result = await initClientTelemetry();
    assert.deepEqual(result, { sentry: false, posthog: false });
  });

  test('initTelemetry skips loading SDKs when env vars are missing or whitespace', async () => {
    let sentryLoads = 0;
    let posthogLoads = 0;

    const result = await initTelemetry(
      {
        sentryDsn: '   ',
        posthogKey: '',
      },
      {
        loadSentry: async () => {
          sentryLoads += 1;
          return { init: () => {} };
        },
        loadPostHog: async () => {
          posthogLoads += 1;
          return { init: () => {} };
        },
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: false });
    assert.equal(sentryLoads, 0);
    assert.equal(posthogLoads, 0);
  });

  test('initTelemetry initializes Sentry only when VITE_SENTRY_DSN is set', async () => {
    const sentryCalls: SentryInitOptions[] = [];
    let posthogLoads = 0;

    const result = await initTelemetry(
      {
        sentryDsn: ' https://public@o123.ingest.sentry.io/456 ',
        sentryEnvironment: 'production',
        sentryRelease: '1.0.0',
      },
      {
        loadSentry: async () => ({
          init: (options) => {
            sentryCalls.push(options);
          },
        }),
        loadPostHog: async () => {
          posthogLoads += 1;
          return { init: () => {} };
        },
      },
    );

    assert.deepEqual(result, { sentry: true, posthog: false });
    assert.equal(posthogLoads, 0);
    assert.equal(sentryCalls.length, 1);
    const [sentryOptions] = sentryCalls;
    assert.equal(sentryOptions.dsn, 'https://public@o123.ingest.sentry.io/456');
    assert.equal(sentryOptions.environment, 'production');
    assert.equal(sentryOptions.release, '1.0.0');
    assert.equal(sentryOptions.tracesSampleRate, 0.1);
    assert.equal(sentryOptions.sendDefaultPii, false);
    assert.ok(Array.isArray(sentryOptions.ignoreErrors));
    assert.ok(
      sentryOptions.ignoreErrors.some((pattern) =>
        pattern instanceof RegExp
          ? pattern.test('ResizeObserver loop completed with undelivered notifications.')
          : pattern === 'ResizeObserver loop completed with undelivered notifications.',
      ),
    );
    assert.ok(
      sentryOptions.ignoreErrors.some((pattern) =>
        pattern instanceof RegExp
          ? pattern.test('ResizeObserver loop limit exceeded')
          : pattern === 'ResizeObserver loop limit exceeded',
      ),
    );
    assert.equal(typeof sentryOptions.beforeSend, 'function');
    assert.equal(typeof sentryOptions.beforeSendTransaction, 'function');
  });

  test('initTelemetry initializes PostHog as analytics-only with cookieless memory-only options and before_send privacy guard', async () => {
    const posthogCalls: Array<{ key: string; options?: PostHogInitOptions }> = [];
    let sentryLoads = 0;

    const result = await initTelemetry(
      {
        posthogKey: ' phc_test_key_123 ',
      },
      {
        loadSentry: async () => {
          sentryLoads += 1;
          return { init: () => {} };
        },
        loadPostHog: async () => ({
          init: (key, options) => {
            posthogCalls.push({ key, options });
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.equal(sentryLoads, 0);
    assert.equal(posthogCalls.length, 1);
    const [call] = posthogCalls;
    assert.equal(call.key, 'phc_test_key_123');
    assert.ok(call.options);
    assert.equal(call.options.api_host, DEFAULT_POSTHOG_HOST);
    assert.equal(call.options.autocapture, false);
    assert.equal(call.options.capture_pageview, false);
    assert.equal(call.options.capture_pageleave, false);
    assert.equal(call.options.enable_heatmaps, false);
    assert.equal(call.options.disable_session_recording, true);
    assert.equal(call.options.persistence, 'memory');
    assert.equal(call.options.person_profiles, 'never');
    assert.equal(call.options.capture_exceptions, false);
    assert.equal(typeof call.options.before_send, 'function');
  });

  test('R436: PostHog before_send drops events when usage signals are disabled and sanitizes $current_url', async () => {
    let capturedOptions: PostHogInitOptions | undefined;

    const result = await initTelemetry(
      { posthogKey: 'phc_before_send_key' },
      {
        loadPostHog: async () => ({
          init: (_key, options) => {
            capturedOptions = options;
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.ok(capturedOptions?.before_send);

    const rawEvent = {
      event: 'section_viewed',
      properties: {
        section: 'squad',
        $current_url:
          'https://hub.example.com/Users/alice/auto_save.fm/?tab=squad&token=supersecret123#section',
      },
    };

    // Enabled -> strips query/hash and redacts sensitive path segments on $current_url
    const sanitized = capturedOptions.before_send(rawEvent);
    assert.ok(sanitized);
    assert.equal(sanitized.event, 'section_viewed');
    assert.equal(sanitized.properties?.section, 'squad');
    const sanitizedUrl = String(sanitized.properties?.$current_url ?? '');
    assert.doesNotMatch(sanitizedUrl, /\?tab=squad/);
    assert.doesNotMatch(sanitizedUrl, /supersecret123/);
    assert.doesNotMatch(sanitizedUrl, /#section/);
    assert.doesNotMatch(sanitizedUrl, /\/Users\/alice/);
    assert.doesNotMatch(sanitizedUrl, /auto_save\.fm/);
    assert.equal(sanitizedUrl, 'https://hub.example.com/<user>/<save-file>/');

    // Event without $current_url passes through untouched
    const cleanEvent = { event: 'feature_opened', properties: { feature: 'save_import' } };
    assert.equal(capturedOptions.before_send(cleanEvent), cleanEvent);

    // Stored opt-out -> drops event
    setUsageSignalsEnabled(false);
    assert.equal(capturedOptions.before_send(rawEvent), null);

    // Re-enabled + GPC -> drops event
    setUsageSignalsEnabled(true);
    setNavigator({ globalPrivacyControl: true });
    assert.equal(capturedOptions.before_send(rawEvent), null);

    // DNT -> drops event
    setNavigator({ doNotTrack: '1' });
    assert.equal(capturedOptions.before_send(rawEvent), null);

    // Clear DNT -> resumes
    setNavigator({});
    assert.ok(capturedOptions.before_send(cleanEvent));
  });

  test('initTelemetry skips Sentry loading and initialization when usage signals are disabled or DNT/GPC is active', async () => {
    let sentryLoads = 0;
    let sentryInitCalls = 0;
    const loadSentry = async () => {
      sentryLoads += 1;
      return {
        init: () => {
          sentryInitCalls += 1;
        },
      };
    };

    // Stored opt-out
    storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
    const storedOptOut = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      { loadSentry },
    );
    assert.deepEqual(storedOptOut, { sentry: false, posthog: false });
    assert.equal(sentryLoads, 0);
    assert.equal(sentryInitCalls, 0);

    // Browser Do Not Track
    resetTelemetryStateForTests();
    storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'on');
    setNavigator({ doNotTrack: '1' });
    const dntResult = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      { loadSentry },
    );
    assert.deepEqual(dntResult, { sentry: false, posthog: false });
    assert.equal(sentryLoads, 0);

    // Browser Global Privacy Control
    resetTelemetryStateForTests();
    setNavigator({ globalPrivacyControl: true });
    const gpcResult = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      { loadSentry },
    );
    assert.deepEqual(gpcResult, { sentry: false, posthog: false });
    assert.equal(sentryLoads, 0);

    // Opting back in lazily initializes Sentry once DNT/GPC is clear
    setNavigator({});
    setUsageSignalsEnabled(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(sentryLoads, 1);
    assert.equal(sentryInitCalls, 1);
  });

  test('initTelemetry initializes both Sentry and PostHog with custom host and stays idempotent', async () => {
    let sentryInitCount = 0;
    const posthogHosts: string[] = [];

    const loaders = {
      loadSentry: async () => ({
        init: () => {
          sentryInitCount += 1;
        },
      }),
      loadPostHog: async () => ({
        init: (_key: string, options?: PostHogInitOptions) => {
          if (options?.api_host) posthogHosts.push(options.api_host);
        },
      }),
    };

    const config = {
      sentryDsn: 'https://public@o123.ingest.sentry.io/456',
      posthogKey: 'phc_eu_key',
      posthogHost: 'https://eu.i.posthog.com',
    };

    const first = await initTelemetry(config, loaders);
    const second = await initTelemetry(config, loaders);

    assert.deepEqual(first, { sentry: true, posthog: true });
    assert.deepEqual(second, { sentry: false, posthog: false });
    assert.equal(sentryInitCount, 1);
    assert.deepEqual(posthogHosts, ['https://eu.i.posthog.com']);
  });

  test('initTelemetry isolates loader or init failures without breaking the other provider', async () => {
    let posthogInitCount = 0;

    const result = await initTelemetry(
      {
        sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        posthogKey: 'phc_ok_key',
      },
      {
        loadSentry: async () => {
          throw new Error('blocked by extension');
        },
        loadPostHog: async () => ({
          init: () => {
            posthogInitCount += 1;
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.equal(posthogInitCount, 1);

    resetTelemetryStateForTests();
    const posthogFail = await initTelemetry(
      {
        posthogKey: 'phc_fail_key',
      },
      {
        loadPostHog: async () => ({
          init: () => {
            throw new Error('init error');
          },
        }),
      },
    );
    assert.deepEqual(posthogFail, { sentry: false, posthog: false });
  });

  test('PostHog honors stored privacy opt-out and browser DNT/GPC signals at init time', async () => {
    let posthogLoads = 0;
    const loadPostHog = async () => {
      posthogLoads += 1;
      return { init: () => {}, capture: () => {} };
    };

    // Stored opt-out
    storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
    const storedOptOut = await initTelemetry({ posthogKey: 'phc_test' }, { loadPostHog });
    assert.deepEqual(storedOptOut, { sentry: false, posthog: false });
    assert.equal(posthogLoads, 0);
    assert.doesNotThrow(() => captureEvent('fm_save_imported', { transport: 'phone' }));

    // Browser Do Not Track
    resetTelemetryStateForTests();
    storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'on');
    setNavigator({ doNotTrack: '1' });
    const dntResult = await initTelemetry({ posthogKey: 'phc_test' }, { loadPostHog });
    assert.deepEqual(dntResult, { sentry: false, posthog: false });
    assert.equal(posthogLoads, 0);

    // Browser Global Privacy Control
    resetTelemetryStateForTests();
    setNavigator({ globalPrivacyControl: true });
    const gpcResult = await initTelemetry({ posthogKey: 'phc_test' }, { loadPostHog });
    assert.deepEqual(gpcResult, { sentry: false, posthog: false });
    assert.equal(posthogLoads, 0);

    // Unavailable storage treated as opt-out
    resetTelemetryStateForTests();
    setNavigator({});
    installStorage(null);
    const noStorageResult = await initTelemetry({ posthogKey: 'phc_test' }, { loadPostHog });
    assert.deepEqual(noStorageResult, { sentry: false, posthog: false });
    assert.equal(posthogLoads, 0);
  });

  test('runtime privacy toggle opts PostHog out immediately and resumes cleanly on opt-in without session recording calls', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    let optOutCalls = 0;
    let optInCalls = 0;

    const initResult = await initTelemetry(
      { posthogKey: 'phc_runtime_key', posthogHost: 'https://eu.i.posthog.com' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
          opt_out_capturing: () => {
            optOutCalls += 1;
          },
          opt_in_capturing: () => {
            optInCalls += 1;
          },
        }),
      },
    );

    assert.deepEqual(initResult, { sentry: false, posthog: true });

    captureEvent('match_logged', { source: 'MANUAL' });
    assert.equal(captured.length, 1);

    // Toggle OFF at runtime
    setUsageSignalsEnabled(false);
    assert.equal(optOutCalls, 1);

    captureEvent('all_data_cleared');
    assert.equal(captured.length, 1);

    // Toggle back ON at runtime
    setUsageSignalsEnabled(true);
    assert.equal(optInCalls, 1);

    captureEvent('campaign_backup_exported');
    assert.equal(captured.length, 2);
    assert.deepEqual(captured[1], { event: 'campaign_backup_exported', properties: undefined });
  });

  test('runtime opt-in lazily initializes PostHog when user started opted out, unless DNT/GPC is active', async () => {
    let initCalls = 0;
    const captured: string[] = [];

    storage.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
    const initial = await initTelemetry(
      { posthogKey: 'phc_lazy_key' },
      {
        loadPostHog: async () => ({
          init: () => {
            initCalls += 1;
          },
          capture: (event) => {
            captured.push(event);
          },
        }),
      },
    );
    assert.deepEqual(initial, { sentry: false, posthog: false });
    assert.equal(initCalls, 0);

    // While DNT is active, toggling preference on must NOT initialize PostHog
    setNavigator({ doNotTrack: '1' });
    setUsageSignalsEnabled(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(initCalls, 0);

    // Clear DNT and toggle on -> PostHog initializes lazily
    setNavigator({});
    setUsageSignalsEnabled(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(initCalls, 1);

    captureEvent('report_exported', { report_kind: 'squad', format: 'csv' });
    assert.deepEqual(captured, ['report_exported']);
  });

  test('captureEvent swallows SDK capture errors without throwing', async () => {
    await initTelemetry(
      { posthogKey: 'phc_throw_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: () => {
            throw new Error('capture failed');
          },
        }),
      },
    );

    assert.doesNotThrow(() => captureEvent('fm_save_imported', { transport: 'phone' }));
  });

  test('captureEvent buffers pre-init events and flushes them in FIFO order once PostHog initializes', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    captureEvent('fm_save_imported', { transport: 'phone' });
    captureEvent('match_logged', { source: 'MANUAL' });
    captureEvent('campaign_backup_exported');

    const result = await initTelemetry(
      { posthogKey: 'phc_buffer_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.deepEqual(captured, [
      { event: 'fm_save_imported', properties: { transport: 'phone' } },
      { event: 'match_logged', properties: { source: 'MANUAL' } },
      { event: 'campaign_backup_exported', properties: undefined },
    ]);
  });

  test('captureEvent evicts oldest pre-init events once the queue exceeds USAGE_QUEUE_LIMIT', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const totalEvents = USAGE_QUEUE_LIMIT + 5;

    for (let i = 1; i <= totalEvents; i += 1) {
      captureEvent(`early_event_${i}`, { index: i });
    }

    const result = await initTelemetry(
      { posthogKey: 'phc_cap_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.equal(captured.length, USAGE_QUEUE_LIMIT);
    assert.deepEqual(captured[0], { event: 'early_event_6', properties: { index: 6 } });
    assert.deepEqual(captured[USAGE_QUEUE_LIMIT - 1], {
      event: `early_event_${totalEvents}`,
      properties: { index: totalEvents },
    });
  });

  test('pre-init opt-out clears buffered PostHog events immediately and does not queue while opted out', async () => {
    const captured: string[] = [];

    captureEvent('early_before_opt_out', { step: 1 });
    setUsageSignalsEnabled(false);
    captureEvent('while_opted_out', { step: 2 });

    // Re-enabling later must not resurrect events queued before opting out
    setUsageSignalsEnabled(true);
    captureEvent('after_re_opt_in', { step: 3 });

    const result = await initTelemetry(
      { posthogKey: 'phc_optout_clear_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event) => {
            captured.push(event);
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.deepEqual(captured, ['after_re_opt_in']);
  });

  test('unconfigured PostHog clears buffered events and stops queuing further pre-init events', async () => {
    const captured: string[] = [];

    captureEvent('before_unconfigured_client_init');
    const clientResult = await initClientTelemetry();
    assert.deepEqual(clientResult, { sentry: false, posthog: false });

    // Further events after PostHog was marked unavailable must not be buffered
    captureEvent('after_unconfigured_client_init');

    const initResult = await initTelemetry(
      { posthogKey: 'phc_later_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event) => {
            captured.push(event);
          },
        }),
      },
    );

    assert.deepEqual(initResult, { sentry: false, posthog: true });
    assert.deepEqual(captured, []);

    // Also verify initTelemetry without a posthogKey clears and disables pre-init buffering
    resetTelemetryStateForTests();
    const capturedAfterSentryOnly: string[] = [];
    captureEvent('before_sentry_only_init');
    const sentryOnly = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      { loadSentry: async () => ({ init: () => {} }) },
    );
    assert.deepEqual(sentryOnly, { sentry: true, posthog: false });
    captureEvent('after_sentry_only_init');

    const laterPostHog = await initTelemetry(
      { posthogKey: 'phc_after_sentry_only' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event) => {
            capturedAfterSentryOnly.push(event);
          },
        }),
      },
    );
    assert.deepEqual(laterPostHog, { sentry: false, posthog: true });
    assert.deepEqual(capturedAfterSentryOnly, []);
  });

  test('pre-init flush isolates throwing events and stops immediately if usage signals turn off mid-flush', async () => {
    const captured: string[] = [];

    captureEvent('first_event');
    captureEvent('throwing_event');
    captureEvent('third_event');
    captureEvent('fourth_event');

    const result = await initTelemetry(
      { posthogKey: 'phc_resilient_flush' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event) => {
            if (event === 'throwing_event') {
              throw new Error('flush error');
            }
            captured.push(event);
            if (event === 'third_event') {
              setUsageSignalsEnabled(false);
            }
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.deepEqual(captured, ['first_event', 'third_event']);
  });

  test('Sentry beforeSend and beforeSendTransaction drop events on runtime opt-out and resume on opt-in', async () => {
    let capturedOptions: SentryInitOptions | undefined;

    const result = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: (options) => {
            capturedOptions = options;
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: true, posthog: false });
    assert.ok(capturedOptions?.beforeSend);
    assert.ok(capturedOptions?.beforeSendTransaction);

    const errorEvent = { message: 'Unexpected error' };
    const txEvent = { transaction: '/hub' };

    // Enabled initially
    assert.equal(capturedOptions.beforeSend(errorEvent), errorEvent);
    assert.equal(capturedOptions.beforeSendTransaction(txEvent), txEvent);

    // Toggle OFF at runtime -> drop both errors and transactions immediately
    setUsageSignalsEnabled(false);
    assert.equal(capturedOptions.beforeSend(errorEvent), null);
    assert.equal(capturedOptions.beforeSendTransaction(txEvent), null);

    // Toggle back ON at runtime -> resume sending
    setUsageSignalsEnabled(true);
    assert.equal(capturedOptions.beforeSend(errorEvent), errorEvent);
    assert.equal(capturedOptions.beforeSendTransaction(txEvent), txEvent);

    // Active browser DNT/GPC also drops events at runtime
    setNavigator({ globalPrivacyControl: true });
    assert.equal(capturedOptions.beforeSend(errorEvent), null);
    assert.equal(capturedOptions.beforeSendTransaction(txEvent), null);

    setNavigator({});
    assert.equal(capturedOptions.beforeSend(errorEvent), errorEvent);
    assert.equal(capturedOptions.beforeSendTransaction(txEvent), txEvent);
  });

  test('telemetry uses dynamic imports (no-external PostHog by default) and main.tsx defers initClientTelemetry and SpeedInsights after createRoot', () => {
    const telemetrySource = readFileSync(new URL('./telemetry.ts', import.meta.url), 'utf8');
    const mainSource = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');
    const speedInsightsGateSource = readFileSync(
      new URL('../components/GatedSpeedInsights.tsx', import.meta.url),
      'utf8',
    );

    assert.doesNotMatch(telemetrySource, /^import\s+.*['"]@sentry\/react['"]/m);
    assert.doesNotMatch(telemetrySource, /^import\s+.*['"]posthog-js/m);
    assert.doesNotMatch(telemetrySource, /startSessionRecording|stopSessionRecording/);
    assert.match(telemetrySource, /import\(['"]@sentry\/react['"]\)/);
    assert.match(telemetrySource, /captureException:\s*sentryCaptureException/);
    assert.match(telemetrySource, /import\(['"]posthog-js\/dist\/module\.no-external['"]\)/);

    assert.doesNotMatch(mainSource, /@vercel\/analytics/);
    assert.doesNotMatch(mainSource, /<Analytics\b/);
    assert.doesNotMatch(mainSource, /^import\s+.*['"]@vercel\/speed-insights\/react['"]/m);
    assert.match(mainSource, /<GatedSpeedInsights\s*\/>/);
    assert.doesNotMatch(
      speedInsightsGateSource,
      /^import\s+.*['"]@vercel\/speed-insights\/react['"]/m,
    );
    assert.match(speedInsightsGateSource, /import\(['"]@vercel\/speed-insights\/react['"]\)/);
    assert.match(speedInsightsGateSource, /isUsageSignalsEnabled/);
    assert.match(speedInsightsGateSource, /subscribeUsageSignalsPreference/);
    assert.match(mainSource, /initClientTelemetry\(\)/);
    assert.match(mainSource, /requestAnimationFrame/);
    assert.match(mainSource, /requestIdleCallback/);
    assert.match(mainSource, /setTimeout\([^,]+,\s*2000\)/);
    assert.ok(
      mainSource.indexOf('createRoot(') < mainSource.indexOf('initClientTelemetry()'),
      'initClientTelemetry() must be deferred after createRoot().render()',
    );
  });

  test('captureException forwards sanitized errors, allowlisted tags, and redacted componentStack when Sentry is initialized', async () => {
    const captured: Array<{ exception: unknown; context?: SentryCaptureContext }> = [];

    const result = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (exception, context) => {
            captured.push({ exception, context });
          },
        }),
      },
    );
    assert.deepEqual(result, { sentry: true, posthog: false });

    const rawError = new TypeError(
      'Failed loading auto_save.fm and squad_view.csv for club "KVV Zelzate" and player "John Smith" with GEMINI_API_KEY=AIzaSyDummyKeyThatShouldNeverAppear123456',
    );
    captureException(rawError, {
      scope: 'Tactical War Room',
      mode: 'inline',
      component: 'AppErrorBoundary',
      transport: 'phone',
      stage: 'decode',
      fileType: 'fm',
      clubName: 'KVV Zelzate',
      playerName: 'John Smith',
      componentStack:
        '\n    at SquadPanel (/Users/alice/app/src/SquadPanel.tsx:12:4)\n    at player "John Smith" view for auto_save.fm',
    });

    assert.equal(captured.length, 1);
    const entry = captured[0];
    assert.ok(entry.exception instanceof Error);
    assert.equal(entry.exception.name, 'TypeError');
    assert.doesNotMatch(entry.exception.message, /auto_save\.fm/);
    assert.doesNotMatch(entry.exception.message, /squad_view\.csv/);
    assert.doesNotMatch(entry.exception.message, /KVV Zelzate/);
    assert.doesNotMatch(entry.exception.message, /John Smith/);
    assert.doesNotMatch(entry.exception.message, /AIzaSy/);
    assert.match(entry.exception.message, /<save-file>/);
    assert.match(entry.exception.message, /<export-file>/);

    assert.deepEqual(entry.context?.tags, {
      scope: 'Tactical War Room',
      mode: 'inline',
      component: 'AppErrorBoundary',
      transport: 'phone',
      stage: 'decode',
      fileType: 'fm',
    });
    assert.equal(
      Object.prototype.hasOwnProperty.call(entry.context?.tags ?? {}, 'clubName'),
      false,
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(entry.context?.tags ?? {}, 'playerName'),
      false,
    );
    const componentStack = String(entry.context?.extra?.componentStack ?? '');
    assert.doesNotMatch(componentStack, /\/Users\/alice/);
    assert.doesNotMatch(componentStack, /John Smith/);
    assert.doesNotMatch(componentStack, /auto_save\.fm/);
    assert.match(componentStack, /\/<user>\/app\/src\/SquadPanel\.tsx:12:4/);
  });

  test('captureException is a no-op when opted out, DNT/GPC active, or VITE_SENTRY_DSN unset', async () => {
    const captured: unknown[] = [];

    // 1. Unconfigured Sentry via initClientTelemetry
    captureException(new Error('before unconfigured init'), { scope: 'Hub' });
    const unconfigured = await initClientTelemetry();
    assert.deepEqual(unconfigured, { sentry: false, posthog: false });
    captureException(new Error('after unconfigured init'), { scope: 'Hub' });

    const laterInit = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (ex) => {
            captured.push(ex);
          },
        }),
      },
    );
    assert.deepEqual(laterInit, { sentry: true, posthog: false });
    assert.equal(captured.length, 0);

    // 2. Stored opt-out
    setUsageSignalsEnabled(false);
    captureException(new Error('opted out'), { scope: 'Hub' });
    assert.equal(captured.length, 0);

    // 3. Browser Do Not Track
    setUsageSignalsEnabled(true);
    setNavigator({ doNotTrack: '1' });
    captureException(new Error('dnt active'), { scope: 'Hub' });
    assert.equal(captured.length, 0);

    // 4. Browser Global Privacy Control
    setNavigator({ globalPrivacyControl: true });
    captureException(new Error('gpc active'), { scope: 'Hub' });
    assert.equal(captured.length, 0);
  });

  test('captureException buffers up to 10 startup exceptions, flushes FIFO on Sentry init, and clears on opt-out', async () => {
    const captured: Array<{ message: string; tags?: Record<string, string> }> = [];
    const total = SENTRY_QUEUE_LIMIT + 3;

    for (let i = 1; i <= total; i += 1) {
      captureException(new Error(`startup crash ${i} on career.fm`), {
        scope: `Panel ${i}`,
        stage: 'render',
      });
    }

    const result = await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (ex, ctx) => {
            captured.push({
              message: ex instanceof Error ? ex.message : String(ex),
              tags: ctx?.tags,
            });
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: true, posthog: false });
    assert.equal(captured.length, SENTRY_QUEUE_LIMIT);
    assert.equal(captured[0].message, 'startup crash 4 on <save-file>');
    assert.equal(captured[0].tags?.scope, 'Panel 4');
    assert.equal(captured[SENTRY_QUEUE_LIMIT - 1].message, `startup crash ${total} on <save-file>`);

    // Verify pre-init opt-out clears buffered exceptions immediately
    resetTelemetryStateForTests();
    const afterOptOut: unknown[] = [];
    captureException(new Error('early before opt-out'), { scope: 'Hub' });
    setUsageSignalsEnabled(false);
    captureException(new Error('while opted out'), { scope: 'Hub' });
    setUsageSignalsEnabled(true);
    captureException(new Error('after re-opt-in'), { scope: 'Hub' });

    await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (ex) => {
            afterOptOut.push(ex instanceof Error ? ex.message : String(ex));
          },
        }),
      },
    );
    assert.deepEqual(afterOptOut, ['after re-opt-in']);
  });

  test('captureException swallows SDK errors and isolates throwing exceptions during pre-init flush', async () => {
    const flushed: string[] = [];

    captureException(new Error('first'));
    captureException(new Error('throws'));
    captureException(new Error('third'));
    captureException(new Error('fourth'));

    await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: () => {},
          captureException: (ex) => {
            const msg = ex instanceof Error ? ex.message : String(ex);
            if (msg === 'throws') {
              throw new Error('sentry transport boom');
            }
            flushed.push(msg);
            if (msg === 'third') {
              setUsageSignalsEnabled(false);
            }
          },
        }),
      },
    );

    assert.deepEqual(flushed, ['first', 'third']);

    // Direct call when SDK throws must not throw
    setUsageSignalsEnabled(true);
    assert.doesNotThrow(() => captureException(new Error('throws')));
  });

  test('Sentry beforeSend scrubs sensitive data across message, exception, tags, extra, breadcrumbs, request, and removes user', async () => {
    let capturedOptions: SentryInitOptions | undefined;

    await initTelemetry(
      { sentryDsn: 'https://public@o123.ingest.sentry.io/456' },
      {
        loadSentry: async () => ({
          init: (options) => {
            capturedOptions = options;
          },
        }),
      },
    );

    assert.ok(capturedOptions?.beforeSend);

    const rawEvent = {
      message: 'Failed on auto_save.fm and export.html for club "KVV Zelzate"',
      user: { id: 'user-123', email: 'manager@example.com' },
      exception: {
        values: [
          {
            type: 'Error',
            value:
              'player "John Smith" failed in squad.rtf with sk-secretkey1234567890abcdef and notes.txt',
            stacktrace: {
              frames: [
                {
                  filename: '/Users/bob/project/src/App.tsx',
                  abs_path: '/home/alice/project/src/App.tsx',
                  function: 'parse squad.csv',
                },
              ],
            },
          },
        ],
      },
      tags: {
        scope: 'club "KVV Zelzate" panel',
      },
      extra: {
        clubName: 'KVV Zelzate',
        apiKey: 'AIzaSyDummyKeyThatShouldNeverAppear123456',
        detail: 'failed reading export.htm',
      },
      breadcrumbs: [
        {
          message: 'opened auto_save.fm for club=Wrexham',
          data: { saveFile: 'auto_save.fm', stage: 'decode' },
        },
      ],
      request: {
        url: 'https://hub.example.com/squad?player=John%20Smith#top',
        headers: { Authorization: 'Bearer supersecrettoken12345' },
        cookies: 'session=abc',
      },
    };

    const scrubbed = capturedOptions.beforeSend(rawEvent);
    assert.equal(scrubbed, rawEvent);
    const serialized = JSON.stringify(scrubbed);
    assert.doesNotMatch(serialized, /auto_save\.fm/);
    assert.doesNotMatch(serialized, /export\.html/);
    assert.doesNotMatch(serialized, /export\.htm/);
    assert.doesNotMatch(serialized, /squad\.rtf/);
    assert.doesNotMatch(serialized, /notes\.txt/);
    assert.doesNotMatch(serialized, /squad\.csv/);
    assert.doesNotMatch(serialized, /KVV Zelzate/);
    assert.doesNotMatch(serialized, /Wrexham/);
    assert.doesNotMatch(serialized, /John Smith/);
    assert.doesNotMatch(serialized, /AIzaSy/);
    assert.doesNotMatch(serialized, /sk-secretkey/);
    assert.doesNotMatch(serialized, /supersecrettoken/);
    assert.doesNotMatch(serialized, /manager@example\.com/);
    assert.doesNotMatch(serialized, /\/Users\/bob/);
    assert.doesNotMatch(serialized, /\/home\/alice/);
    assert.equal('user' in (scrubbed as Record<string, unknown>), false);
    assert.equal(scrubbed.request.url, 'https://hub.example.com/squad');
    assert.equal('headers' in scrubbed.request, false);
    assert.equal('cookies' in scrubbed.request, false);
  });

  test('R297: installUsageSignalTelemetryBridge buffers pre-init section_viewed and feature_opened events and flushes them in order on PostHog init', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const unregister = installUsageSignalTelemetryBridge();
    // Calling twice stays idempotent
    installUsageSignalTelemetryBridge();

    trackSectionView('hub');
    trackFeatureOpen('squad_view_import');
    trackFeatureOpen('save_import', { transport: 'phone' });

    const result = await initTelemetry(
      { posthogKey: 'phc_bridge_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.equal(captured.length, 3);
    assert.equal(captured[0].event, 'section_viewed');
    assert.equal(captured[0].properties?.section, 'hub');
    assert.equal(typeof captured[0].properties?.app_version, 'string');
    assert.equal(captured[1].event, 'feature_opened');
    assert.equal(captured[1].properties?.feature, 'squad_view_import');
    assert.equal(captured[2].event, 'feature_opened');
    assert.equal(captured[2].properties?.feature, 'save_import');
    assert.equal(captured[2].properties?.transport, 'phone');

    unregister();
    trackSectionView('squad');
    assert.equal(captured.length, 3);
  });

  test('R438: trackSectionView before installUsageSignalTelemetryBridge replays on bridge attach and drops on prior opt-out', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    // Startup race: initial section view fires before the async bridge registers
    trackSectionView('hub');
    trackFeatureOpen('share_open');

    const unregister = installUsageSignalTelemetryBridge();

    const result = await initTelemetry(
      { posthogKey: 'phc_r438_replay_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    assert.deepEqual(result, { sentry: false, posthog: true });
    assert.equal(captured.length, 2);
    assert.equal(captured[0].event, 'section_viewed');
    assert.equal(captured[0].properties?.section, 'hub');
    assert.equal(captured[1].event, 'feature_opened');
    assert.equal(captured[1].properties?.feature, 'share_open');
    unregister();

    // Opt-out before bridge registers must drop buffered pre-bridge signals permanently
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    const afterOptOut: Array<{ event: string; properties?: Record<string, unknown> }> = [];

    trackSectionView('tactics');
    setUsageSignalsEnabled(false);
    setUsageSignalsEnabled(true);

    const unregisterAfterOptOut = installUsageSignalTelemetryBridge();
    await initTelemetry(
      { posthogKey: 'phc_r438_optout_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            afterOptOut.push({ event, properties });
          },
        }),
      },
    );

    assert.deepEqual(afterOptOut, []);
    unregisterAfterOptOut();
  });

  test('R297: usageSignals.ts does not import telemetry.ts and main.tsx installs the bridge inside activateHubRuntime', () => {
    const usageSignalsSource = readFileSync(new URL('./usageSignals.ts', import.meta.url), 'utf8');
    const mainSource = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8');

    assert.doesNotMatch(usageSignalsSource, /from\s+['"]\.\/telemetry/);
    assert.match(mainSource, /installUsageSignalTelemetryBridge\(\);/);
    const topLevelBeforeRoot = mainSource.slice(0, mainSource.indexOf('function RootEntry'));
    assert.doesNotMatch(topLevelBeforeRoot, /installUsageSignalTelemetryBridge\(\)/);
  });

  test('R439: bucketDaysSince and bucketSaveSyncCount map inputs to bounded categorical buckets', () => {
    assert.equal(bucketDaysSince(null), 'first_visit');
    assert.equal(bucketDaysSince(-5), '0d');
    assert.equal(bucketDaysSince(0), '0d');
    assert.equal(bucketDaysSince(1), '1d');
    assert.equal(bucketDaysSince(2), '2_3d');
    assert.equal(bucketDaysSince(3), '2_3d');
    assert.equal(bucketDaysSince(4), '4_7d');
    assert.equal(bucketDaysSince(7), '4_7d');
    assert.equal(bucketDaysSince(8), '8_14d');
    assert.equal(bucketDaysSince(14), '8_14d');
    assert.equal(bucketDaysSince(15), '15_30d');
    assert.equal(bucketDaysSince(30), '15_30d');
    assert.equal(bucketDaysSince(31), '31d_plus');

    assert.equal(bucketSaveSyncCount(0), '0');
    assert.equal(bucketSaveSyncCount(1), '1');
    assert.equal(bucketSaveSyncCount(2), '2_3');
    assert.equal(bucketSaveSyncCount(3), '2_3');
    assert.equal(bucketSaveSyncCount(4), '4_9');
    assert.equal(bucketSaveSyncCount(9), '4_9');
    assert.equal(bucketSaveSyncCount(10), '10_plus');
    assert.equal(bucketSaveSyncCount(42), '10_plus');
  });

  test('R439: trackSessionStarted emits coarse return buckets once per page load and updates local date-only record', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r439_return_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    const day1 = new Date('2026-12-01T14:35:00.000Z');
    assert.equal(trackSessionStarted({ hasExistingSave: false, now: day1, storage }), true);
    // Duplicate call in same page load is suppressed
    assert.equal(trackSessionStarted({ hasExistingSave: true, now: day1, storage }), false);

    assert.equal(captured.length, 1);
    assert.deepEqual(captured[0], {
      event: 'session_started',
      properties: {
        is_returning_user: false,
        has_existing_save: false,
        days_since_last_visit_bucket: 'first_visit',
        days_since_first_visit_bucket: '0d',
        save_sync_count_bucket: '0',
      },
    });
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-01|2026-12-01|0');

    // Record two save imports on day 1 and day 4
    assert.equal(
      trackFmSaveImported({
        transport: 'phone',
        warningCount: 0,
        isCacheHit: false,
        fromDemo: true,
        now: day1,
        storage,
      }),
      true,
    );
    assert.equal(
      trackFmSaveImported({
        transport: 'server',
        warningCount: 2,
        isCacheHit: false,
        fromDemo: false,
        now: new Date('2026-12-05T09:00:00.000Z'),
        storage,
      }),
      true,
    );
    assert.deepEqual(captured[1], {
      event: 'fm_save_imported',
      properties: {
        transport: 'phone',
        warning_count: 0,
        is_repeat_sync: false,
        is_cache_hit: false,
        from_demo: true,
      },
    });
    assert.deepEqual(captured[2], {
      event: 'fm_save_imported',
      properties: {
        transport: 'server',
        warning_count: 2,
        is_repeat_sync: true,
        is_cache_hit: false,
        from_demo: false,
      },
    });

    // Simulate a new page load 5 days after the last visit (9 days after first visit)
    resetReturnSignalsStateForTests();
    assert.equal(
      trackSessionStarted({
        hasExistingSave: true,
        now: new Date('2026-12-10T18:00:00.000Z'),
        storage,
      }),
      true,
    );
    assert.deepEqual(captured[3], {
      event: 'session_started',
      properties: {
        is_returning_user: true,
        has_existing_save: true,
        days_since_last_visit_bucket: '4_7d',
        days_since_first_visit_bucket: '8_14d',
        save_sync_count_bucket: '2_3',
      },
    });
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), '2026-12-01|2026-12-10|2');

    // Clock skew (stored dates in the future) clamps safely to 0d and malformed storage resets cleanly
    resetReturnSignalsStateForTests();
    storage.setItem(RETURN_SIGNAL_STORAGE_KEY, '2026-12-20|2026-12-25|4');
    assert.equal(
      trackSessionStarted({
        hasExistingSave: true,
        now: new Date('2026-12-10T18:00:00.000Z'),
        storage,
      }),
      true,
    );
    assert.equal(captured[4].properties?.days_since_last_visit_bucket, '0d');
    assert.equal(captured[4].properties?.days_since_first_visit_bucket, '0d');
    assert.equal(captured[4].properties?.save_sync_count_bucket, '4_9');

    // Clear resets stored bucket state so next load starts fresh
    assert.equal(clearReturnSignals(storage), true);
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    resetReturnSignalsStateForTests();
    assert.equal(
      trackSessionStarted({
        hasExistingSave: false,
        now: new Date('2026-12-11T10:00:00.000Z'),
        storage,
      }),
      true,
    );
    assert.equal(captured[5].properties?.is_returning_user, false);
    assert.equal(captured[5].properties?.days_since_last_visit_bucket, 'first_visit');
  });

  test('R439: return signals perform zero storage writes and emit zero events when opted out, DNT/GPC enabled, or ?share= active', async () => {
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_r439_privacy_key' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    // 1. Manual opt-out
    setUsageSignalsEnabled(false, storage);
    assert.equal(trackSessionStarted({ hasExistingSave: true, storage }), false);
    assert.equal(
      trackFmSaveImported({
        transport: 'phone',
        warningCount: 0,
        isCacheHit: true,
        fromDemo: false,
        storage,
      }),
      false,
    );
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    assert.deepEqual(captured, []);

    // 2. DNT enabled
    setUsageSignalsEnabled(true, storage);
    setNavigator({ doNotTrack: '1' });
    assert.equal(trackSessionStarted({ hasExistingSave: true, storage }), false);
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    assert.deepEqual(captured, []);

    // 3. GPC enabled
    setNavigator({ globalPrivacyControl: true });
    assert.equal(trackSessionStarted({ hasExistingSave: true, storage }), false);
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    assert.deepEqual(captured, []);

    // 4. ?share= active
    setNavigator({});
    Object.defineProperty(globalThis, 'window', {
      value: { location: { search: '?share=encoded-snapshot' }, localStorage: storage },
      configurable: true,
      writable: true,
    });
    assert.equal(trackSessionStarted({ hasExistingSave: true, storage }), false);
    assert.equal(
      trackFmSaveImported({
        transport: 'server',
        warningCount: 0,
        isCacheHit: false,
        fromDemo: false,
        storage,
      }),
      false,
    );
    assert.equal(storage.getItem(RETURN_SIGNAL_STORAGE_KEY), null);
    assert.deepEqual(captured, []);
  });
});
